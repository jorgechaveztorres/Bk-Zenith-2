/**
 * ZÉNITH — Historial de estados del viaje (taxi y delivery).
 *
 * Cada cambio de estado deja una fila: de qué estado a cuál, cuándo, y quién lo
 * hizo (rol + id interno). Se escribe dentro de la misma transacción que cambia
 * el pedido, así que si el cambio se deshace, el historial también.
 * Nunca guarda nombres, teléfonos, direcciones, coordenadas ni texto libre:
 * el motivo es solo un código corto (p. ej. NO_SHOW, EN_ROUTE, SEARCH_TIMEOUT).
 */
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';

export type HistoryActor = 'passenger' | 'driver' | 'admin' | 'system';

const reasonCode = (reason: unknown): string | null => {
  if (reason === null || reason === undefined || reason === '') return null;
  const code = String(reason).toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/_+/g, '_').slice(0, 40);
  return code || null;
};

export const recordRideStatus = async (
  conn: Pick<PoolConnection, 'execute'>,
  rideId: string,
  fromStatus: string | null,
  toStatus: string,
  actor: HistoryActor,
  actorId?: string | null,
  reason?: string | null,
): Promise<void> => {
  if (fromStatus === toStatus) return;
  await conn.execute(
    `INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_role, actor_id, reason_code)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [rideId, fromStatus, toStatus, actor, actor === 'system' ? null : (actorId ?? null), reasonCode(reason)],
  );
};

export interface RideHistoryEntry {
  at: string;
  fromStatus: string | null;
  toStatus: string;
  actor: HistoryActor;
  actorId: string | null;
  reason: string | null;
  /** Segundos desde el cambio anterior (null en el primero). */
  secondsSincePrevious: number | null;
}

export const getRideHistory = async (rideId: string): Promise<RideHistoryEntry[]> => {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT created_at, from_status, to_status, actor_role, actor_id, reason_code
       FROM ride_status_history WHERE ride_id = ? ORDER BY id ASC`,
    [rideId],
  );
  let prev: number | null = null;
  return rows.map((r) => {
    const t = new Date(r.created_at).getTime();
    const entry: RideHistoryEntry = {
      at: new Date(t).toISOString(),
      fromStatus: (r.from_status as string | null) ?? null,
      toStatus: String(r.to_status),
      actor: r.actor_role as HistoryActor,
      actorId: (r.actor_id as string | null) ?? null,
      reason: (r.reason_code as string | null) ?? null,
      secondsSincePrevious: prev === null ? null : Math.round((t - prev) / 1000),
    };
    prev = t;
    return entry;
  });
};
