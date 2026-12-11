/**
 * ZÉNITH — Reglas de cancelación (migración 031). Cuentan TODAS las cancelaciones,
 * con o sin penalidad, y cada una queda registrada (quién, cuándo, por qué).
 *
 * Cliente (valores en app_settings):
 *   2 en un día  -> alerta: "Has cancelado 2 pedidos hoy. Si cancelas uno más, bloqueo 24h."
 *   3 en un día  -> bloqueo automático 24 h.
 *   5 en 7 días  -> bloqueo definitivo; DNI y celular a lista negra.
 * Motorizado:
 *   2 cancelaciones de pedidos ya aceptados en un día -> alerta (al motorizado y al admin).
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getNumberSetting } from './settings.service';
import { banUser } from './identity.service';

export type CancelActor = 'SOLICITANTE' | 'MOTORIZADO';

export const recordCancellation = async (
  conn: PoolConnection,
  input: { rideId: string; userId: string; actor: CancelActor; statusBefore: string; reason: string | null; fee: number },
): Promise<void> => {
  await conn.execute(
    `INSERT INTO cancellation_events (id, ride_id, user_id, actor_role, status_before, reason, fee) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), input.rideId, input.userId, input.actor, input.statusBefore.slice(0, 30), input.reason ? input.reason.slice(0, 255) : null, input.fee]
  );
};

const countSince = async (conn: PoolConnection, userId: string, actor: CancelActor, sinceSql: string): Promise<number> => {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n FROM cancellation_events WHERE user_id = ? AND actor_role = ? AND created_at >= ${sinceSql}`,
    [userId, actor]
  );
  return Number(rows[0]?.n || 0);
};

/** Aplica las reglas al cliente después de registrar su cancelación. Devuelve el aviso a mostrar, si hay. */
export const applyClientCancelPolicy = async (conn: PoolConnection, passengerId: string): Promise<string | null> => {
  const alertAt = await getNumberSetting('client_cancel_alert_per_day', 2);
  const blockAt = await getNumberSetting('client_cancel_block_per_day', 3);
  const banAt = await getNumberSetting('client_cancel_ban_per_week', 5);
  const today = await countSince(conn, passengerId, 'SOLICITANTE', 'CURDATE()');
  const week = await countSince(conn, passengerId, 'SOLICITANTE', 'NOW(3) - INTERVAL 7 DAY');

  const reputation = today >= blockAt ? 'TIRANO' : today >= alertAt ? 'REGULAR' : 'BUENO';
  await conn.execute(
    'UPDATE users SET cancel_count_today = ?, last_cancel_date = CURDATE(), passenger_reputation = ? WHERE id = ?',
    [today, reputation, passengerId]
  );

  if (week >= banAt) {
    await banUser(conn, passengerId, `${week} cancelaciones en 7 días`, null);
    return `Cancelaste ${week} pedidos esta semana. Tu cuenta fue bloqueada de forma definitiva.`;
  }
  if (today >= blockAt) {
    await conn.execute('UPDATE users SET blocked_until = NOW(3) + INTERVAL 24 HOUR WHERE id = ?', [passengerId]);
    return `Cancelaste ${today} pedidos hoy. Tu cuenta queda bloqueada 24 horas.`;
  }
  if (today >= alertAt) {
    return `Has cancelado ${today} pedidos hoy. Si cancelas uno más, bloqueo 24h.`;
  }
  return null;
};

/** Motorizado: alerta al cancelar pedidos ya aceptados. Devuelve el aviso a mostrar, si hay. */
export const applyDriverCancelPolicy = async (conn: PoolConnection, driverId: string): Promise<string | null> => {
  const alertAt = await getNumberSetting('driver_cancel_alert_per_day', 2);
  const today = await countSince(conn, driverId, 'MOTORIZADO', 'CURDATE()');
  if (today < alertAt) return null;
  await conn.execute(
    `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES ('SYSTEM', 'SYSTEM', 'DRIVER_CANCEL_ALERT', 'user', ?, ?)`,
    [driverId, JSON.stringify({ cancellationsToday: today })]
  );
  return `Llevas ${today} pedidos aceptados cancelados hoy. Soporte revisará tu cuenta si sigues cancelando.`;
};
