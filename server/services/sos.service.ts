/**
 * ZÉNITH — Botón de emergencia (SOS), persistido en MySQL para que soporte lo vea
 * en el panel admin existente. Antes `SOSButton.tsx` escribía a Firestore y la tabla
 * MySQL `emergency_events` (pensada para esto) no la leía nadie. Servicio autónomo:
 * no toca ride.service.ts, solo lee el pedido (si se indica uno) para autorizar.
 */
import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { withTransaction, getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { notify } from '../realtime/bus';
import { AdminService } from './admin.service';

export type EmergencyType =
  | 'ACCIDENTE' | 'ROBO_ASALTO' | 'ACOSO' | 'AVERIA_VEHICULO'
  | 'PROBLEMA_CON_CLIENTE' | 'PROBLEMA_CON_MOTORIZADO' | 'OTRO'
  // SOS del pasajero en TAXI (Fase 2): "no me siento segura" y "me siento amenazada".
  | 'INSEGURIDAD' | 'AMENAZA' | 'EMERGENCIA_PASAJERO'
  // SOS del conductor en TAXI (Fase 3): emergencia de salud del motorizado.
  | 'EMERGENCIA_MEDICA';

const VALID_TYPES: EmergencyType[] = [
  'ACCIDENTE', 'ROBO_ASALTO', 'ACOSO', 'AVERIA_VEHICULO',
  'PROBLEMA_CON_CLIENTE', 'PROBLEMA_CON_MOTORIZADO', 'OTRO',
  'INSEGURIDAD', 'AMENAZA', 'EMERGENCIA_PASAJERO', 'EMERGENCIA_MEDICA',
];

export interface SosEventView {
  id: string;
  rideId: string | null;
  userId: string;
  userRole: 'SOLICITANTE' | 'MOTORIZADO';
  emergencyType: EmergencyType;
  lat: number;
  lng: number;
  address: string | null;
  comment: string | null;
  resolved: boolean;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

const toView = (r: RowDataPacket): SosEventView => ({
  id: String(r.id),
  rideId: r.ride_id ? String(r.ride_id) : null,
  userId: String(r.user_id),
  userRole: r.user_role as 'SOLICITANTE' | 'MOTORIZADO',
  emergencyType: (r.emergency_type as EmergencyType) || 'OTRO',
  lat: Number(r.lat),
  lng: Number(r.lng),
  address: r.address ?? null,
  comment: r.comment ?? null,
  resolved: !!r.resolved,
  resolutionNote: r.resolution_note ?? null,
  resolvedBy: r.resolved_by ?? null,
  resolvedAt: toIso(r.resolved_at),
  createdAt: toIso(r.created_at) || '',
});

const cleanText = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** Auditoría de ride (misma tabla que usa ride.service.ts / cancellation.service.ts). */
const rideEvent = async (
  conn: import('mysql2/promise').PoolConnection, rideId: string,
  actorRole: 'SOLICITANTE' | 'MOTORIZADO' | 'ADMIN', actorId: string, action: string, result = 'OK'
) => {
  await conn.execute(
    'INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)',
    [rideId, actorRole, actorId, action, result]
  );
};

/** Auditoría admin (misma tabla que usa admin.service.ts / cancellation.service.ts). */
const adminAudit = async (
  conn: import('mysql2/promise').PoolConnection, adminId: string, action: string, targetId: string, details: Record<string, unknown>
) => {
  await conn.execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [adminId, 'ADMIN', action, 'emergency_event', targetId, JSON.stringify(details)]
  );
};

export class SosService {
  static async report(
    userId: string, rideId: unknown, emergencyType: unknown,
    lat: unknown, lng: unknown, address: unknown, comment: unknown, idempotencyKey: unknown
  ): Promise<SosEventView> {
    const type = VALID_TYPES.includes(emergencyType as EmergencyType) ? (emergencyType as EmergencyType) : undefined;
    if (!type) throw new HttpError(400, `Tipo de emergencia inválido. Usa uno de: ${VALID_TYPES.join(', ')}.`);
    const latNum = Number(lat);
    const lngNum = Number(lng);
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) throw new HttpError(400, 'Falta la ubicación (lat/lng).');
    const rideIdStr = typeof rideId === 'string' && rideId.trim() ? rideId.trim() : null;

    const idemKey = cleanText(idempotencyKey, 120);
    const payloadHash = crypto.createHash('sha256').update(`${userId}:${rideIdStr ?? ''}:${type}:${latNum}:${lngNum}`).digest('hex');

    let isNewReport = false;
    const view = await withTransaction(async (conn) => {
      if (idemKey) {
        // Candado en la fila del usuario y lectura simple de la clave (sin FOR UPDATE sobre una clave
        // inexistente, que toma un candado de hueco y traba reportes simultáneos).
        await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
        const [idem] = await conn.query<RowDataPacket[]>(
          'SELECT resource_id, payload_hash FROM idempotency_keys WHERE idem_key = ?', [idemKey]
        );
        if (idem[0]) {
          if (idem[0].payload_hash !== payloadHash) throw new HttpError(409, 'Esta solicitud ya se usó para otro reporte.');
          const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM emergency_events WHERE id = ?', [idem[0].resource_id]);
          if (rows[0]) return toView(rows[0]); // reintento idempotente: no es un reporte nuevo, no se vuelve a avisar
        }
      }

      let userRole: 'SOLICITANTE' | 'MOTORIZADO' = 'SOLICITANTE';
      if (rideIdStr) {
        const [rideRows] = await conn.query<RowDataPacket[]>(
          'SELECT passenger_id, driver_id FROM rides WHERE id = ?', [rideIdStr]
        );
        const ride = rideRows[0];
        if (!ride) throw new HttpError(404, 'Pedido no encontrado.');
        const isPassenger = ride.passenger_id === userId;
        const isDriver = ride.driver_id === userId;
        if (!isPassenger && !isDriver) throw new HttpError(403, 'No puedes reportar una emergencia para un pedido que no es tuyo.');
        userRole = isPassenger ? 'SOLICITANTE' : 'MOTORIZADO';
      } else {
        const [userRows] = await conn.query<RowDataPacket[]>('SELECT role FROM users WHERE id = ?', [userId]);
        userRole = userRows[0]?.role === 'driver' ? 'MOTORIZADO' : 'SOLICITANTE';
      }

      const [ins] = await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, address, comment)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [rideIdStr, userId, userRole, type, latNum, lngNum, cleanText(address, 255) ?? null, cleanText(comment, 500) ?? null]
      );
      const insertId = (ins as { insertId: number }).insertId;

      if (idemKey) {
        try {
          await conn.execute(
            `INSERT INTO idempotency_keys (idem_key, user_id, scope, resource_id, payload_hash) VALUES (?, ?, 'SOS_EVENT', ?, ?)`,
            [idemKey, userId, String(insertId), payloadHash]
          );
        } catch (err) {
          if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Esta solicitud ya se usó para otro reporte.');
          throw err;
        }
      }
      if (rideIdStr) await rideEvent(conn, rideIdStr, userRole, userId, `SOS_${type}`);

      isNewReport = true;
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM emergency_events WHERE id = ?', [insertId]);
      return toView(rows[0]);
    });

    // Avisar a soporte DESPUÉS de confirmar en la base, y solo si es un reporte nuevo
    // (un reintento idempotente del mismo botón no debe generar un segundo aviso).
    if (isNewReport) {
      const adminIds = await AdminService.listAdminIds();
      notify(adminIds.map((adminId) => ({ userId: adminId, event: { type: 'sos' as const, eventId: view.id, emergencyType: view.emergencyType } })));
    }
    return view;
  }

  static async list(resolved?: boolean): Promise<SosEventView[]> {
    const pool = getPool();
    const [rows] = typeof resolved === 'boolean'
      ? await pool.query<RowDataPacket[]>('SELECT * FROM emergency_events WHERE resolved = ? ORDER BY created_at DESC', [resolved ? 1 : 0])
      : await pool.query<RowDataPacket[]>('SELECT * FROM emergency_events ORDER BY resolved ASC, created_at DESC');
    return rows.map(toView);
  }

  static async resolve(eventId: string, adminId: string, note: unknown): Promise<SosEventView> {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM emergency_events WHERE id = ? FOR UPDATE', [eventId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, 'Evento no encontrado.');
      if (row.resolved) throw new HttpError(409, 'Este evento ya fue atendido.');

      const cleanNote = cleanText(note, 500) ?? null;
      await conn.execute(
        `UPDATE emergency_events SET resolved = 1, resolved_by = ?, resolved_at = NOW(3), resolution_note = ? WHERE id = ?`,
        [adminId, cleanNote, eventId]
      );
      await adminAudit(conn, adminId, 'SOS_EVENT_RESOLVED', eventId, { rideId: row.ride_id, emergencyType: row.emergency_type, note: cleanNote });
      if (row.ride_id) await rideEvent(conn, String(row.ride_id), 'ADMIN', adminId, 'SOS_RESOLVED_BY_SUPPORT');

      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM emergency_events WHERE id = ?', [eventId]);
      return toView(r2[0]);
    });
  }
}
