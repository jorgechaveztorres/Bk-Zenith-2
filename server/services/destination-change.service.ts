/**
 * ZÉNITH — CAMBIO DE DESTINO DURANTE UN PEDIDO ACTIVO (audit #7, #8)
 *
 * Servicio autónomo: no modifica el motor de precios (pricing.service.ts),
 * solo reutiliza sus funciones puras (getGeodesicDistance/calculateNormalFare)
 * para recalcular distancia/costo con el MISMO multiplicador ya fijado en el
 * pedido. No toca ride.service.ts salvo el UPDATE final, acotado a las
 * columnas de destino/precio, y solo cuando YA hay aceptación de ambas partes.
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { withTransaction, getPool } from '../config/mysql';
import { getGeodesicDistance, calculateNormalFare } from './pricing.service';
import { HttpError } from './http-error';
import { notify, PendingNotice } from '../realtime/bus';

const ACTIVE_STATUSES = ['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP', 'IN_PROGRESS'];

export interface DestinationChangeView {
  id: string;
  rideId: string;
  requestedBy: string;
  requesterRole: 'SOLICITANTE' | 'MOTORIZADO';
  originalDestination: { address: string; lat: number; lng: number };
  newDestination: { address: string; lat: number; lng: number };
  newDistanceKm: number | null;
  newPrice: number | null;
  passengerAccepted: boolean | null;
  driverAccepted: boolean | null;
  status: 'PENDING' | 'APPLIED' | 'REJECTED_ESCALATED' | 'CANCELLED';
  createdAt: string;
}

const toIso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ''));
const cleanText = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

const toView = (r: RowDataPacket): DestinationChangeView => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  requestedBy: String(r.requested_by),
  requesterRole: r.requester_role,
  originalDestination: { address: String(r.original_destination_address), lat: Number(r.original_destination_lat), lng: Number(r.original_destination_lng) },
  newDestination: { address: String(r.new_destination_address), lat: Number(r.new_destination_lat), lng: Number(r.new_destination_lng) },
  newDistanceKm: r.new_distance_km !== null ? Number(r.new_distance_km) : null,
  newPrice: r.new_price !== null ? Number(r.new_price) : null,
  passengerAccepted: r.passenger_accepted === null ? null : Boolean(r.passenger_accepted),
  driverAccepted: r.driver_accepted === null ? null : Boolean(r.driver_accepted),
  status: r.status,
  createdAt: toIso(r.created_at),
});

const ride = (v: DestinationChangeView): PendingNotice['event'] => ({ type: 'destination_change', rideId: v.rideId });

const event = async (conn: PoolConnection, rideId: string, actorRole: 'SOLICITANTE' | 'MOTORIZADO' | 'SYSTEM', actorId: string, action: string) => {
  await conn.execute('INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)', [rideId, actorRole, actorId, action, 'OK']);
};

export class DestinationChangeService {
  static async request(
    rideId: string, userId: string, newAddress: unknown, newLat: unknown, newLng: unknown
  ): Promise<DestinationChangeView> {
    const addr = cleanText(newAddress, 255);
    const lat = Number(newLat);
    const lng = Number(newLng);
    if (!addr) throw new HttpError(400, 'Escribe la nueva dirección de destino.');
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      throw new HttpError(400, 'Ubicación del nuevo destino inválida.');
    }

    const notices: PendingNotice[] = [];
    const view = await withTransaction(async (conn) => {
      notices.length = 0;
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ? FOR UPDATE', [rideId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, 'Pedido no encontrado.');
      const isPassenger = r.passenger_id === userId;
      const isDriver = r.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, 'No puedes cambiar el destino de este pedido.');
      if (!ACTIVE_STATUSES.includes(String(r.status))) throw new HttpError(400, 'Este pedido ya no admite cambios de destino.');

      const [existing] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM destination_change_requests WHERE ride_id = ? AND status = 'PENDING' FOR UPDATE`, [rideId]
      );
      if (existing[0]) throw new HttpError(409, 'Ya hay una solicitud de cambio de destino pendiente para este pedido.');

      const distanceKm = Number(getGeodesicDistance(Number(r.origin_lat), Number(r.origin_lng), lat, lng).toFixed(3));
      const newPrice = Number((calculateNormalFare(distanceKm) * Number(r.multiplier || 1)).toFixed(2));

      const id = crypto.randomUUID();
      const requesterRole: 'SOLICITANTE' | 'MOTORIZADO' = isPassenger ? 'SOLICITANTE' : 'MOTORIZADO';
      await conn.execute(
        `INSERT INTO destination_change_requests (
           id, ride_id, requested_by, requester_role,
           original_destination_address, original_destination_lat, original_destination_lng,
           new_destination_address, new_destination_lat, new_destination_lng,
           new_distance_km, new_price, passenger_accepted, driver_accepted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, rideId, userId, requesterRole,
          r.destination_address, r.destination_lat, r.destination_lng,
          addr, lat, lng, distanceKm, newPrice,
          isPassenger ? 1 : null, isDriver ? 1 : null,
        ]
      );
      await event(conn, rideId, requesterRole, userId, 'DESTINATION_CHANGE_REQUESTED');
      notices.push({ userId: String(r.passenger_id), event: { type: 'destination_change', rideId } });
      if (r.driver_id) notices.push({ userId: String(r.driver_id), event: { type: 'destination_change', rideId } });

      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM destination_change_requests WHERE id = ?', [id]);
      return toView(r2[0]);
    });
    notify(notices);
    return view;
  }

  /** La otra parte acepta o rechaza. Si ambas aceptan, se aplica al pedido de inmediato. */
  static async respond(requestId: string, userId: string, accept: boolean): Promise<DestinationChangeView> {
    const notices: PendingNotice[] = [];
    const view = await withTransaction(async (conn) => {
      notices.length = 0;
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM destination_change_requests WHERE id = ? FOR UPDATE', [requestId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, 'Solicitud no encontrada.');
      if (row.status !== 'PENDING') throw new HttpError(409, 'Esta solicitud ya fue resuelta.');

      const [rideRows] = await conn.query<RowDataPacket[]>('SELECT passenger_id, driver_id, status FROM rides WHERE id = ? FOR UPDATE', [row.ride_id]);
      const r = rideRows[0];
      if (!r) throw new HttpError(404, 'Pedido no encontrado.');
      const isPassenger = r.passenger_id === userId;
      const isDriver = r.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, 'No puedes responder esta solicitud.');

      if (isPassenger && row.passenger_accepted !== null) throw new HttpError(409, 'Ya respondiste esta solicitud.');
      if (isDriver && row.driver_accepted !== null) throw new HttpError(409, 'Ya respondiste esta solicitud.');

      const passengerAccepted = isPassenger ? accept : row.passenger_accepted !== null ? Boolean(row.passenger_accepted) : null;
      const driverAccepted = isDriver ? accept : row.driver_accepted !== null ? Boolean(row.driver_accepted) : null;

      if (!accept) {
        await conn.execute(`UPDATE destination_change_requests SET status = 'REJECTED_ESCALATED', resolved_at = NOW(3) WHERE id = ?`, [requestId]);
        await event(conn, String(row.ride_id), isPassenger ? 'SOLICITANTE' : 'MOTORIZADO', userId, 'DESTINATION_CHANGE_REJECTED_ESCALATED');
      } else if (passengerAccepted && driverAccepted) {
        await conn.execute(
          `UPDATE rides SET destination_address = ?, destination_lat = ?, destination_lng = ?, distance_km = ?, protected_price = ?,
             destination_proximity_notified_m = NULL WHERE id = ?`,
          [row.new_destination_address, row.new_destination_lat, row.new_destination_lng, row.new_distance_km, row.new_price, row.ride_id]
        );
        await conn.execute(`UPDATE destination_change_requests SET passenger_accepted = ?, driver_accepted = ?, status = 'APPLIED', resolved_at = NOW(3) WHERE id = ?`,
          [passengerAccepted ? 1 : 0, driverAccepted ? 1 : 0, requestId]);
        await event(conn, String(row.ride_id), isPassenger ? 'SOLICITANTE' : 'MOTORIZADO', userId, 'DESTINATION_CHANGE_APPLIED');
        notices.push({ userId: String(r.passenger_id), event: { type: 'ride', rideId: String(row.ride_id), status: String(r.status) } });
        if (r.driver_id) notices.push({ userId: String(r.driver_id), event: { type: 'ride', rideId: String(row.ride_id), status: String(r.status) } });
      } else {
        await conn.execute(`UPDATE destination_change_requests SET passenger_accepted = ?, driver_accepted = ? WHERE id = ?`,
          [passengerAccepted === null ? null : passengerAccepted ? 1 : 0, driverAccepted === null ? null : driverAccepted ? 1 : 0, requestId]);
      }
      notices.push({ userId: String(r.passenger_id), event: { type: 'destination_change', rideId: String(row.ride_id) } });
      if (r.driver_id) notices.push({ userId: String(r.driver_id), event: { type: 'destination_change', rideId: String(row.ride_id) } });

      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM destination_change_requests WHERE id = ?', [requestId]);
      return toView(r2[0]);
    });
    notify(notices);
    return view;
  }

  static async getPendingForRide(rideId: string, userId: string, isAdmin = false): Promise<DestinationChangeView | null> {
    const pool = getPool();
    const [rideRows] = await pool.query<RowDataPacket[]>('SELECT passenger_id, driver_id FROM rides WHERE id = ?', [rideId]);
    const r = rideRows[0];
    if (!r) throw new HttpError(404, 'Pedido no encontrado.');
    if (!isAdmin && r.passenger_id !== userId && r.driver_id !== userId) throw new HttpError(403, 'No tienes acceso a este pedido.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM destination_change_requests WHERE ride_id = ? ORDER BY created_at DESC LIMIT 1`, [rideId]
    );
    return rows[0] ? toView(rows[0]) : null;
  }

  static async listEscalated(): Promise<DestinationChangeView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM destination_change_requests WHERE status = 'REJECTED_ESCALATED' ORDER BY created_at ASC`
    );
    return rows.map(toView);
  }

  static async resolveEscalated(requestId: string, adminId: string, note: unknown): Promise<DestinationChangeView> {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM destination_change_requests WHERE id = ? FOR UPDATE', [requestId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, 'Solicitud no encontrada.');
      if (row.status !== 'REJECTED_ESCALATED') throw new HttpError(409, 'Esta solicitud no está escalada a soporte.');
      await conn.execute(`UPDATE destination_change_requests SET status = 'CANCELLED', resolved_by = ?, resolution_note = ?, resolved_at = NOW(3) WHERE id = ?`,
        [adminId, cleanText(note, 500) ?? null, requestId]);
      await conn.execute(
        'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
        [adminId, 'ADMIN', 'DESTINATION_CHANGE_RESOLVED', 'destination_change', requestId, JSON.stringify({ rideId: row.ride_id })]
      );
      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM destination_change_requests WHERE id = ?', [requestId]);
      return toView(r2[0]);
    });
  }
}
