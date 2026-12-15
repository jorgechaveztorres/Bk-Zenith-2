/**
 * ZÉNITH — Solicitudes de cancelación posteriores al recojo (IN_PROGRESS).
 *
 * Antes del recojo, la cancelación directa ya existe en ride.service.ts (cancelRide)
 * y no se toca aquí. Después del recojo, ninguna de las partes puede cancelar
 * directamente (cancelRide ya lo rechaza con 400); lo único que pueden hacer es
 * pedir que soporte revise el caso. Este servicio es ese "buzón": registra la
 * solicitud y permite que soporte (panel admin existente, rol 'admin') la resuelva.
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { withTransaction, getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { recordRideStatus } from './ride-history.service';

export type CancellationRequestStatus = 'PENDING' | 'RESOLVED_CONTINUE' | 'RESOLVED_CANCELLED' | 'RESOLVED_OTHER';
export type CancellationResolution = 'CONTINUE' | 'CANCEL' | 'OTHER';

export interface CancellationRequestView {
  id: string;
  rideId: string;
  requestedBy: string;
  requesterRole: 'SOLICITANTE' | 'MOTORIZADO';
  reason: string | null;
  status: CancellationRequestStatus;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

const toView = (r: RowDataPacket): CancellationRequestView => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  requestedBy: String(r.requested_by),
  requesterRole: r.requester_role as 'SOLICITANTE' | 'MOTORIZADO',
  reason: r.reason ?? null,
  status: r.status as CancellationRequestStatus,
  resolutionNote: r.resolution_note ?? null,
  resolvedBy: r.resolved_by ?? null,
  resolvedAt: toIso(r.resolved_at),
  createdAt: toIso(r.created_at) || '',
});

const cleanText = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** Auditoría de ride (misma tabla que usa ride.service.ts). */
const rideEvent = async (
  conn: PoolConnection, rideId: string, actorRole: 'SOLICITANTE' | 'MOTORIZADO' | 'ADMIN',
  actorId: string, action: string, result = 'OK'
) => {
  await conn.execute(
    'INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)',
    [rideId, actorRole, actorId, action, result]
  );
};

/** Auditoría admin (misma tabla que usa admin.service.ts para aprobar/rechazar motorizados). */
const adminAudit = async (
  conn: PoolConnection, adminId: string, action: string, targetId: string, details: Record<string, unknown>
) => {
  await conn.execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [adminId, 'ADMIN', action, 'cancellation_request', targetId, JSON.stringify(details)]
  );
};

export class CancellationService {
  /**
   * El cliente o el motorizado piden que soporte revise la cancelación de un pedido
   * ya recogido (IN_PROGRESS). No cancela nada por sí sola: solo dentro de esa
   * ventana; antes del recojo se usa la cancelación normal (RideService.cancelRide).
   * Bloquea duplicados: solo una solicitud PENDING por pedido a la vez.
   */
  static async request(rideId: string, userId: string, reason?: unknown): Promise<CancellationRequestView> {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT id, passenger_id, driver_id, status FROM rides WHERE id = ? FOR UPDATE', [rideId]
      );
      const ride = rows[0];
      if (!ride) throw new HttpError(404, 'Pedido no encontrado.');
      const isPassenger = ride.passenger_id === userId;
      const isDriver = ride.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, 'No puedes solicitar la cancelación de este pedido.');
      if (ride.status !== 'IN_PROGRESS') {
        throw new HttpError(400, 'Esta solicitud es solo para pedidos ya recogidos. Para cancelar antes del recojo, usa la cancelación normal.');
      }

      const [existing] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM cancellation_requests WHERE ride_id = ? AND status = 'PENDING' FOR UPDATE`, [rideId]
      );
      if (existing[0]) throw new HttpError(409, 'Ya hay una solicitud de cancelación pendiente de revisión para este pedido.');

      const id = crypto.randomUUID();
      const requesterRole: 'SOLICITANTE' | 'MOTORIZADO' = isPassenger ? 'SOLICITANTE' : 'MOTORIZADO';
      await conn.execute(
        `INSERT INTO cancellation_requests (id, ride_id, requested_by, requester_role, reason) VALUES (?, ?, ?, ?, ?)`,
        [id, rideId, userId, requesterRole, cleanText(reason, 500) ?? null]
      );
      await rideEvent(conn, rideId, requesterRole, userId, 'CANCELLATION_REVIEW_REQUESTED', 'PENDING');

      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM cancellation_requests WHERE id = ?', [id]);
      return toView(r2[0]);
    });
  }

  /** Para el panel admin: lista solicitudes, opcionalmente filtradas por estado. */
  static async list(status?: CancellationRequestStatus): Promise<CancellationRequestView[]> {
    const pool = getPool();
    const [rows] = status
      ? await pool.query<RowDataPacket[]>('SELECT * FROM cancellation_requests WHERE status = ? ORDER BY created_at ASC', [status])
      : await pool.query<RowDataPacket[]>(
          `SELECT * FROM cancellation_requests ORDER BY FIELD(status,'PENDING','RESOLVED_CONTINUE','RESOLVED_CANCELLED','RESOLVED_OTHER'), created_at ASC`
        );
    return rows.map(toView);
  }

  /**
   * Soporte resuelve: CONTINUE (el pedido sigue igual), CANCEL (se cancela el
   * pedido ahora, sin tocar wallet/comisión ni despacho más de lo que ya hace la
   * liberación del motorizado) u OTHER (solución operativa que no cambia el
   * estado del pedido desde aquí; queda documentada).
   */
  static async resolve(
    requestId: string, adminId: string, resolution: unknown, note?: unknown
  ): Promise<CancellationRequestView> {
    if (!['CONTINUE', 'CANCEL', 'OTHER'].includes(String(resolution))) {
      throw new HttpError(400, 'Resolución inválida. Usa CONTINUE, CANCEL u OTHER.');
    }
    const res = resolution as CancellationResolution;

    const view = await withTransaction(async (conn) => {
      const [reqRows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM cancellation_requests WHERE id = ? FOR UPDATE', [requestId]
      );
      const reqRow = reqRows[0];
      if (!reqRow) throw new HttpError(404, 'Solicitud no encontrada.');
      if (reqRow.status !== 'PENDING') throw new HttpError(409, 'Esta solicitud ya fue resuelta.');

      const rideId = String(reqRow.ride_id);
      const [rideRows] = await conn.query<RowDataPacket[]>('SELECT id, driver_id, status FROM rides WHERE id = ? FOR UPDATE', [rideId]);
      const ride = rideRows[0];
      if (!ride) throw new HttpError(404, 'El pedido de esta solicitud ya no existe.');

      const newStatus: CancellationRequestStatus =
        res === 'CONTINUE' ? 'RESOLVED_CONTINUE' : res === 'CANCEL' ? 'RESOLVED_CANCELLED' : 'RESOLVED_OTHER';
      const cleanNote = cleanText(note, 500) ?? null;

      if (res === 'CANCEL') {
        if (ride.status !== 'IN_PROGRESS') {
          throw new HttpError(409, 'El pedido ya cambió de estado (probablemente se completó) antes de resolver esta solicitud.');
        }
        await conn.execute(
          `UPDATE rides SET status = 'CANCELLED', solicitude_status = 'CANCELLED', cancelled_by = ?, cancel_reason = ?,
             cancelled_at = NOW(3) WHERE id = ?`,
          [adminId, cleanNote ?? 'Cancelado por soporte tras revisión post-recojo', rideId]
        );
        await recordRideStatus(conn, rideId, String(ride.status), 'CANCELLED', 'admin', adminId, 'SUPPORT_CANCEL');
        if (ride.driver_id) {
          await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [ride.driver_id]);
        }
        await rideEvent(conn, rideId, 'ADMIN', adminId, 'RIDE_CANCELLED_BY_SUPPORT', 'OK');
      }

      await conn.execute(
        `UPDATE cancellation_requests SET status = ?, resolution_note = ?, resolved_by = ?, resolved_at = NOW(3) WHERE id = ?`,
        [newStatus, cleanNote, adminId, requestId]
      );
      await rideEvent(conn, rideId, 'ADMIN', adminId, 'CANCELLATION_REVIEW_RESOLVED', newStatus);
      await adminAudit(conn, adminId, 'CANCELLATION_REQUEST_RESOLVED', requestId, { rideId, resolution: res, note: cleanNote });

      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM cancellation_requests WHERE id = ?', [requestId]);
      return toView(r2[0]);
    });
    return view;
  }
}
