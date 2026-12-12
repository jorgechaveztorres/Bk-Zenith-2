/**
 * ZÉNITH — Chat del pedido, persistido en MySQL (antes escribía a Firestore y soporte
 * no podía verlo: App.tsx ya es "versión MySQL/cPanel, sin Firebase" y Chat.tsx quedó
 * huérfano, sin montarse en ningún lado). Este servicio es autónomo: no toca
 * ride.service.ts, solo lee el pedido para decidir autorización y ventana de vida.
 */
import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { withTransaction, getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { notify } from '../realtime/bus';
import type { PendingNotice } from '../realtime/bus';

export interface ChatMessageView {
  id: string;
  rideId: string;
  senderId: string;
  senderName: string | null;
  senderRole: 'SOLICITANTE' | 'MOTORIZADO' | 'SYSTEM';
  message: string;
  createdAt: string;
}

// Estados en los que el pedido ya tiene a ambas partes en contacto.
const ACTIVE_CHAT_STATUSES = ['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP', 'IN_PROGRESS'];
// Tras cerrar el pedido, el chat sigue abierto un rato por si hay un reclamo que coordinar.
const POST_CLOSE_GRACE_MINUTES = 30;

const toIso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ''));

const toView = (r: RowDataPacket): ChatMessageView => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  senderId: String(r.sender_id),
  senderName: r.sender_name ?? null,
  senderRole: r.sender_role as 'SOLICITANTE' | 'MOTORIZADO' | 'SYSTEM',
  message: String(r.message),
  createdAt: toIso(r.created_at),
});

const cleanText = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

interface RideParties {
  passengerId: string;
  driverId: string | null;
  status: string;
  completedAt: Date | null;
  updatedAt: Date | null;
}

const loadRideParties = async (rideId: string): Promise<RideParties> => {
  const pool = getPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT passenger_id, driver_id, status, completed_at, updated_at FROM rides WHERE id = ?', [rideId]
  );
  const r = rows[0];
  if (!r) throw new HttpError(404, 'Pedido no encontrado.');
  return {
    passengerId: String(r.passenger_id),
    driverId: r.driver_id ? String(r.driver_id) : null,
    status: String(r.status),
    completedAt: r.completed_at ?? null,
    updatedAt: r.updated_at ?? null,
  };
};

/** ¿Hasta cuándo se puede seguir escribiendo en este chat? null = ya nunca más (y nunca empezó). */
const chatWindowState = (ride: RideParties): { canSend: boolean; closesAt: string | null } => {
  if (ACTIVE_CHAT_STATUSES.includes(ride.status)) return { canSend: true, closesAt: null };
  if (ride.status === 'COMPLETED' || ride.status === 'CANCELLED') {
    const endedAt = ride.completedAt ?? ride.updatedAt;
    if (!endedAt) return { canSend: false, closesAt: null };
    const closesAt = new Date(endedAt.getTime() + POST_CLOSE_GRACE_MINUTES * 60_000);
    return { canSend: Date.now() < closesAt.getTime(), closesAt: closesAt.toISOString() };
  }
  // REQUESTED / SEARCHING_DRIVER / EXPIRED: todavía no hay contraparte asignada.
  return { canSend: false, closesAt: null };
};

export class ChatService {
  static async send(
    rideId: string, userId: string, message: unknown, idempotencyKey?: unknown
  ): Promise<ChatMessageView> {
    const text = cleanText(message, 1000);
    if (!text) throw new HttpError(400, 'Escribe un mensaje.');

    const idemKey = cleanText(idempotencyKey, 120);
    const payloadHash = crypto.createHash('sha256').update(`${userId}:${rideId}:${text}`).digest('hex');

    let notice: PendingNotice | null = null;
    const view = await withTransaction(async (conn) => {
      // Primero el candado de la fila del pedido (los mensajes de un mismo pedido van en fila) y luego una
      // lectura simple de idempotency_keys. Antes era al revés, con FOR UPDATE sobre una clave inexistente:
      // eso toma un candado de hueco y dos mensajes a la vez se trababan (ER_LOCK_DEADLOCK -> 500).
      const [rideRows] = await conn.query<RowDataPacket[]>(
        'SELECT passenger_id, driver_id, status, completed_at, updated_at FROM rides WHERE id = ? FOR UPDATE', [rideId]
      );
      const r = rideRows[0];
      if (!r) throw new HttpError(404, 'Pedido no encontrado.');

      if (idemKey) {
        const [idem] = await conn.query<RowDataPacket[]>(
          'SELECT resource_id, payload_hash FROM idempotency_keys WHERE idem_key = ?', [idemKey]
        );
        if (idem[0]) {
          if (idem[0].payload_hash !== payloadHash) throw new HttpError(409, 'Esta solicitud ya se usó para otro mensaje.');
          const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM chat_messages WHERE id = ?', [idem[0].resource_id]);
          if (rows[0]) return toView(rows[0]);
        }
      }
      const ride: RideParties = {
        passengerId: String(r.passenger_id), driverId: r.driver_id ? String(r.driver_id) : null,
        status: String(r.status), completedAt: r.completed_at ?? null, updatedAt: r.updated_at ?? null,
      };
      const isPassenger = ride.passengerId === userId;
      const isDriver = ride.driverId === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, 'No puedes escribir en el chat de este pedido.');

      const { canSend, closesAt } = chatWindowState(ride);
      if (!canSend) {
        throw new HttpError(400, closesAt
          ? `El chat de este pedido ya cerró (${POST_CLOSE_GRACE_MINUTES} min después de finalizar). Si necesitas algo, contacta a soporte.`
          : 'El chat de este pedido todavía no está disponible.');
      }

      const [userRows] = await conn.query<RowDataPacket[]>('SELECT full_name FROM users WHERE id = ?', [userId]);
      const senderName = userRows[0]?.full_name ?? null;
      const senderRole: 'SOLICITANTE' | 'MOTORIZADO' = isPassenger ? 'SOLICITANTE' : 'MOTORIZADO';

      const [ins] = await conn.execute(
        'INSERT INTO chat_messages (ride_id, sender_id, sender_name, sender_role, message) VALUES (?, ?, ?, ?, ?)',
        [rideId, userId, senderName, senderRole, text]
      );
      const insertId = (ins as { insertId: number }).insertId;

      if (idemKey) {
        try {
          await conn.execute(
            `INSERT INTO idempotency_keys (idem_key, user_id, scope, resource_id, payload_hash) VALUES (?, ?, 'CHAT_MESSAGE', ?, ?)`,
            [idemKey, userId, String(insertId), payloadHash]
          );
        } catch (err) {
          if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Esta solicitud ya se usó para otro mensaje.');
          throw err;
        }
      }

      const counterpartId = isPassenger ? ride.driverId : ride.passengerId;
      if (counterpartId) notice = { userId: counterpartId, event: { type: 'chat', rideId } };

      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM chat_messages WHERE id = ?', [insertId]);
      return toView(rows[0]);
    });
    if (notice) notify([notice]);
    return view;
  }

  /** Lista de pedidos con chat activo (o recién cerrado, dentro de la gracia) para que soporte entre sin saber el ID. */
  static async listActiveThreads(): Promise<{
    rideId: string; status: string; passengerName: string | null; driverName: string | null;
    messageCount: number; lastMessage: string | null; lastMessageAt: string | null;
  }[]> {
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT r.id, r.status, r.passenger_name, r.driver_name,
              (SELECT COUNT(*) FROM chat_messages c WHERE c.ride_id = r.id) AS msg_count,
              (SELECT message FROM chat_messages c WHERE c.ride_id = r.id ORDER BY c.created_at DESC LIMIT 1) AS last_message,
              (SELECT created_at FROM chat_messages c WHERE c.ride_id = r.id ORDER BY c.created_at DESC LIMIT 1) AS last_message_at
       FROM rides r
       WHERE r.status IN (${ACTIVE_CHAT_STATUSES.map(() => '?').join(',')})
          OR (r.status IN ('COMPLETED','CANCELLED','ENDED_EARLY') AND r.updated_at > NOW(3) - INTERVAL ${POST_CLOSE_GRACE_MINUTES} MINUTE)
       HAVING msg_count > 0
       ORDER BY last_message_at DESC
       LIMIT 100`,
      ACTIVE_CHAT_STATUSES
    );
    return rows.map((r) => ({
      rideId: String(r.id),
      status: String(r.status),
      passengerName: r.passenger_name ?? null,
      driverName: r.driver_name ?? null,
      messageCount: Number(r.msg_count ?? 0),
      lastMessage: r.last_message ?? null,
      lastMessageAt: r.last_message_at ? toIso(r.last_message_at) : null,
    }));
  }

  /** `isAdmin=true` (soporte, vía panel admin) puede leer el historial sin ser parte del pedido. */
  static async list(rideId: string, userId: string, isAdmin: boolean): Promise<{ messages: ChatMessageView[]; canSend: boolean; closesAt: string | null }> {
    const ride = await loadRideParties(rideId);
    if (!isAdmin) {
      const isPassenger = ride.passengerId === userId;
      const isDriver = ride.driverId === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, 'No puedes ver el chat de este pedido.');
    }
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT * FROM chat_messages WHERE ride_id = ? ORDER BY created_at ASC, id ASC', [rideId]
    );
    const { canSend, closesAt } = isAdmin ? { canSend: false, closesAt: null } : chatWindowState(ride);
    return { messages: rows.map(toView), canSend, closesAt };
  }
}
