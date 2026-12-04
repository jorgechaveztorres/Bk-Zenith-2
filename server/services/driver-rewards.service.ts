/**
 * ZÉNITH — SISTEMA DE RECOMPENSAS (motorizados y taxistas)
 *
 * Puntos: viaje/entrega completada (+10), 5 estrellas (+5), propina recibida (+10),
 * Ruta ZÉNITH de 4 paradas (+30), semana completa sin cancelar (+50),
 * cancelación por el conductor (-20). Los puntos nunca vencen, se acumulan sin tope
 * y no se compran, solo se ganan trabajando.
 *
 * 6 premios fijos, cada uno canjeable UNA SOLA VEZ para siempre (no hay ciclos).
 * Al canjear, los puntos NO se descuentan: solo se marca el premio como reclamado,
 * para que el conductor siga acumulando y desbloqueando los siguientes.
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { HttpError } from './http-error';

export type RewardReason =
  | 'RIDE_COMPLETED' | 'FIVE_STAR' | 'TIP_RECEIVED'
  | 'ZENITH_ROUTE_4_STOPS' | 'WEEKLY_NO_CANCEL' | 'DRIVER_CANCELLATION';

export interface RewardLevel {
  level: number;
  threshold: number;
  name: string;
}

export const REWARD_LADDER: RewardLevel[] = [
  { level: 1, threshold: 200, name: 'Bandana ZÉNITH' },
  { level: 2, threshold: 400, name: 'Guantes de reparto' },
  { level: 3, threshold: 600, name: 'Gorra ZÉNITH' },
  { level: 4, threshold: 1000, name: '1 litro de aceite Motul' },
  { level: 5, threshold: 1500, name: 'Mantenimiento completo gratis (S/ 40): cambio de aceite + revisión + ajuste' },
  { level: 6, threshold: 2500, name: 'Kit completo: casco o mochila ZÉNITH' },
];

const levelInfo = (level: number): RewardLevel => {
  const l = REWARD_LADDER.find((x) => x.level === level);
  if (!l) throw new HttpError(500, 'Nivel de recompensa inválido.');
  return l;
};

const newId = (prefix: string): string => `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

export interface DriverRewardLadderItem {
  level: number;
  name: string;
  threshold: number;
  claimed: boolean;
  claimedAt: string | null;
}

export interface DriverRewardStatus {
  points: number;
  nextRewardLevel: number | null;
  nextRewardName: string | null;
  nextRewardThreshold: number | null;
  pointsRemaining: number;
  progressRatio: number;
  canRedeemNext: boolean;
  ladder: DriverRewardLadderItem[];
}

export interface RewardRedemptionView {
  id: string;
  driverId: string;
  level: number;
  rewardName: string;
  pointsAtRedeem: number;
  status: 'PENDING' | 'DELIVERED';
  redeemedAt: string;
  deliveredAt: string | null;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

const toRedemptionView = (r: RowDataPacket): RewardRedemptionView => ({
  id: String(r.id),
  driverId: String(r.driver_id),
  level: Number(r.level),
  rewardName: String(r.reward_name),
  pointsAtRedeem: Number(r.points_at_redeem),
  status: r.status,
  redeemedAt: toIso(r.redeemed_at)!,
  deliveredAt: toIso(r.delivered_at),
});

export class DriverRewardsService {
  /** Suma (o resta) puntos dentro de una transacción ya abierta por otro servicio. Nunca deja los puntos en negativo. */
  static async addPoints(
    conn: PoolConnection, driverId: string, delta: number, reason: RewardReason,
    opts?: { rideId?: string; routeId?: string }
  ): Promise<void> {
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT reward_points FROM driver_profiles WHERE user_id = ? FOR UPDATE', [driverId]
    );
    const row = rows[0];
    if (!row) return; // no es un conductor con perfil (no debería pasar en los hooks reales)
    const pointsAfter = Math.max(0, Number(row.reward_points) + delta);
    await conn.execute('UPDATE driver_profiles SET reward_points = ? WHERE user_id = ?', [pointsAfter, driverId]);
    await conn.execute(
      `INSERT INTO driver_reward_points_log (id, driver_id, delta, reason, ride_id, route_id, points_after)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [newId('rwl'), driverId, delta, reason, opts?.rideId ?? null, opts?.routeId ?? null, pointsAfter]
    );
  }

  static async recordRideCompleted(conn: PoolConnection, driverId: string, rideId: string): Promise<void> {
    await DriverRewardsService.addPoints(conn, driverId, 10, 'RIDE_COMPLETED', { rideId });
  }

  static async recordFiveStarRating(conn: PoolConnection, driverId: string, rideId: string): Promise<void> {
    await DriverRewardsService.addPoints(conn, driverId, 5, 'FIVE_STAR', { rideId });
  }

  static async recordTipReceived(conn: PoolConnection, driverId: string, rideId: string): Promise<void> {
    await DriverRewardsService.addPoints(conn, driverId, 10, 'TIP_RECEIVED', { rideId });
  }

  static async recordZenithRoute4Stops(conn: PoolConnection, driverId: string, routeId: string): Promise<void> {
    await DriverRewardsService.addPoints(conn, driverId, 30, 'ZENITH_ROUTE_4_STOPS', { routeId });
  }

  static async recordDriverCancellation(conn: PoolConnection, driverId: string, rideId: string): Promise<void> {
    await DriverRewardsService.addPoints(conn, driverId, -20, 'DRIVER_CANCELLATION', { rideId });
  }

  private static buildStatus(points: number, claimedLevels: Set<number>): DriverRewardStatus {
    const ladder: DriverRewardLadderItem[] = REWARD_LADDER.map((l) => ({
      level: l.level, name: l.name, threshold: l.threshold, claimed: claimedLevels.has(l.level), claimedAt: null,
    }));
    const next = REWARD_LADDER.find((l) => !claimedLevels.has(l.level)) ?? null;
    const prevThreshold = next ? (REWARD_LADDER.find((l) => l.level === next.level - 1)?.threshold ?? 0) : 0;
    const span = next ? Math.max(1, next.threshold - prevThreshold) : 1;
    const progressRatio = next ? Math.max(0, Math.min(1, (points - prevThreshold) / span)) : 1;
    return {
      points,
      nextRewardLevel: next?.level ?? null,
      nextRewardName: next?.name ?? null,
      nextRewardThreshold: next?.threshold ?? null,
      pointsRemaining: next ? Math.max(0, next.threshold - points) : 0,
      progressRatio,
      canRedeemNext: next ? points >= next.threshold : false,
      ladder,
    };
  }

  /** Estado actual del conductor para su perfil (puntos, siguiente premio, barra de progreso). */
  static async getStatus(driverId: string): Promise<DriverRewardStatus> {
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>('SELECT reward_points FROM driver_profiles WHERE user_id = ?', [driverId]);
    if (!rows[0]) throw new HttpError(404, 'Perfil de conductor no encontrado.');
    const [claimedRows] = await pool.query<RowDataPacket[]>(
      'SELECT level, redeemed_at FROM driver_reward_redemptions WHERE driver_id = ?', [driverId]
    );
    const claimedLevels = new Set(claimedRows.map((r) => Number(r.level)));
    const status = DriverRewardsService.buildStatus(Number(rows[0].reward_points), claimedLevels);
    for (const item of status.ladder) {
      const row = claimedRows.find((r) => Number(r.level) === item.level);
      if (row) item.claimedAt = toIso(row.redeemed_at);
    }
    return status;
  }

  static async listMyRedemptions(driverId: string): Promise<RewardRedemptionView[]> {
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT * FROM driver_reward_redemptions WHERE driver_id = ? ORDER BY redeemed_at DESC', [driverId]
    );
    return rows.map(toRedemptionView);
  }

  /**
   * Canjea el premio de menor puntaje que aún no ha reclamado y cuyo umbral ya alcanzó.
   * Los puntos NO se tocan: solo queda marcado como reclamado para siempre (no hay ciclos).
   */
  static async redeemNext(driverId: string): Promise<{ status: DriverRewardStatus; redemption: RewardRedemptionView }> {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT reward_points FROM driver_profiles WHERE user_id = ? FOR UPDATE', [driverId]
      );
      const row = rows[0];
      if (!row) throw new HttpError(404, 'Perfil de conductor no encontrado.');
      const points = Number(row.reward_points);

      const [claimedRows] = await conn.query<RowDataPacket[]>(
        'SELECT level FROM driver_reward_redemptions WHERE driver_id = ? FOR UPDATE', [driverId]
      );
      const claimedLevels = new Set(claimedRows.map((r) => Number(r.level)));
      const next = REWARD_LADDER.find((l) => !claimedLevels.has(l.level));
      if (!next) throw new HttpError(400, 'Ya reclamaste las 6 recompensas disponibles.');
      if (points < next.threshold) {
        throw new HttpError(400, `Aún no alcanzas los ${next.threshold} puntos para "${next.name}". Te faltan ${next.threshold - points}.`);
      }

      const redemptionId = newId('rwr');
      await conn.execute(
        `INSERT INTO driver_reward_redemptions (id, driver_id, level, reward_name, points_at_redeem, status)
         VALUES (?, ?, ?, ?, ?, 'PENDING')`,
        [redemptionId, driverId, next.level, next.name, points]
      );

      const [redemptionRow] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_reward_redemptions WHERE id = ?', [redemptionId]);
      const status = DriverRewardsService.buildStatus(points, new Set([...claimedLevels, next.level]));
      return { status, redemption: toRedemptionView(redemptionRow[0]) };
    });
  }

  // ------------------------------------------------------------ Panel admin
  static async listPendingRedemptions(): Promise<(RewardRedemptionView & { driverName: string | null; driverPhone: string | null })[]> {
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT r.*, u.full_name AS driver_name, u.phone AS driver_phone
       FROM driver_reward_redemptions r JOIN users u ON u.id = r.driver_id
       WHERE r.status = 'PENDING' ORDER BY r.redeemed_at ASC`
    );
    return rows.map((r) => ({ ...toRedemptionView(r), driverName: r.driver_name ?? null, driverPhone: r.driver_phone ?? null }));
  }

  static async markDelivered(redemptionId: string, adminId: string): Promise<RewardRedemptionView> {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_reward_redemptions WHERE id = ? FOR UPDATE', [redemptionId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, 'Canje no encontrado.');
      if (row.status === 'DELIVERED') throw new HttpError(409, 'Este canje ya fue marcado como entregado.');
      await conn.execute(
        `UPDATE driver_reward_redemptions SET status = 'DELIVERED', delivered_at = NOW(3), delivered_by = ? WHERE id = ?`,
        [adminId, redemptionId]
      );
      const [after] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_reward_redemptions WHERE id = ?', [redemptionId]);
      return toRedemptionView(after[0]);
    });
  }

  // ------------------------------------------------------------ Barrido semanal (sin cancelar -> +50)
  /**
   * Por cada conductor aprobado, revisa la última semana ISO (lunes-domingo) ya cerrada
   * que todavía no fue procesada. Si completó al menos 1 viaje/entrega esa semana y no
   * canceló ninguno, otorga +50 puntos. Un conductor inactivo esa semana no gana nada
   * (evita abuso de cuentas sin actividad).
   */
  static async sweepWeeklyNoCancelBonus(): Promise<number> {
    const pool = getPool();
    const [drivers] = await pool.query<RowDataPacket[]>(
      `SELECT user_id, reward_last_week_processed FROM driver_profiles WHERE status = 'APPROVED'`
    );
    let awarded = 0;
    for (const d of drivers) {
      try {
        const didAward = await DriverRewardsService.processDriverWeeklyBonus(String(d.user_id), d.reward_last_week_processed);
        if (didAward) awarded++;
      } catch (err) {
        console.error('[DRIVER_REWARDS] Barrido semanal falló para', d.user_id, (err as Error).message);
      }
    }
    return awarded;
  }

  private static async processDriverWeeklyBonus(driverId: string, lastProcessed: unknown): Promise<boolean> {
    const pool = getPool();
    // Lunes de la semana ISO actual (si hoy es domingo, el lunes anterior).
    const now = new Date();
    const dow = (now.getUTCDay() + 6) % 7; // 0 = lunes
    const thisMonday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dow));
    // La última semana ya cerrada es la anterior a la actual.
    const closedWeekMonday = new Date(thisMonday);
    closedWeekMonday.setUTCDate(closedWeekMonday.getUTCDate() - 7);
    const closedWeekSunday = new Date(closedWeekMonday);
    closedWeekSunday.setUTCDate(closedWeekSunday.getUTCDate() + 6);
    const closedWeekStr = closedWeekMonday.toISOString().slice(0, 10);

    const lastStr = lastProcessed instanceof Date
      ? lastProcessed.toISOString().slice(0, 10)
      : (lastProcessed ? String(lastProcessed).slice(0, 10) : null);
    if (lastStr && lastStr >= closedWeekStr) return false; // ya procesada

    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT reward_last_week_processed FROM driver_profiles WHERE user_id = ? FOR UPDATE', [driverId]
      );
      const current = rows[0]?.reward_last_week_processed;
      const currentStr = current instanceof Date ? current.toISOString().slice(0, 10) : (current ? String(current).slice(0, 10) : null);
      if (currentStr && currentStr >= closedWeekStr) return false; // otro proceso ya la marcó

      const weekStartSql = `${closedWeekStr} 00:00:00`;
      const weekEndSql = `${closedWeekSunday.toISOString().slice(0, 10)} 23:59:59`;

      const [completedRows] = await conn.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM rides WHERE driver_id = ? AND status = 'COMPLETED' AND completed_at BETWEEN ? AND ?`,
        [driverId, weekStartSql, weekEndSql]
      );
      const [cancelledRows] = await conn.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS c FROM rides WHERE driver_id = ? AND status = 'CANCELLED' AND cancelled_by = ? AND updated_at BETWEEN ? AND ?`,
        [driverId, driverId, weekStartSql, weekEndSql]
      );
      const completed = Number(completedRows[0].c);
      const cancelled = Number(cancelledRows[0].c);

      await conn.execute('UPDATE driver_profiles SET reward_last_week_processed = ? WHERE user_id = ?', [closedWeekStr, driverId]);

      if (completed > 0 && cancelled === 0) {
        await DriverRewardsService.addPoints(conn, driverId, 50, 'WEEKLY_NO_CANCEL');
        return true;
      }
      return false;
    });
  }

  private static timer: NodeJS.Timeout | null = null;

  /** Igual patrón que DispatchService/WaitEscalationService: barrido automático en el servidor real. */
  static startSweeper(intervalMs = 60 * 60 * 1000) {
    if (DriverRewardsService.timer) return;
    let running = false;
    DriverRewardsService.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await DriverRewardsService.sweepWeeklyNoCancelBonus();
      } catch (err) {
        console.error('[DRIVER_REWARDS] Barrido falló:', (err as Error).message);
      } finally {
        running = false;
      }
    }, intervalMs);
    DriverRewardsService.timer.unref();
  }

  static stopSweeper() {
    if (DriverRewardsService.timer) clearInterval(DriverRewardsService.timer);
    DriverRewardsService.timer = null;
  }
}
