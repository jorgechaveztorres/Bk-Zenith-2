/**
 * ZÉNITH — PROPINAS + REPUTACIÓN DEL CLIENTE
 *
 * El cliente propinea al motorizado/taxista al terminar el pedido (junto con la
 * calificación). Propina directa (efectivo/Yape directo) o en custodia (pagada por
 * app, ZÉNITH la retiene y la deposita el lunes): ambas dan los mismos puntos.
 *
 * Puntos: monto x 10 (S/1=10, S/2=20, S/5=50, cualquier monto = monto x 10).
 * Niveles: Cliente Bueno (0-99) -> Cliente Estrella (100-299) -> Cliente Solidario (300+).
 * Al cruzar 300 puntos por primera vez se otorga 1 viaje gratis (free_ride_credits).
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { HttpError } from './http-error';
import { notify, PendingNotice } from '../realtime/bus';
import { DriverRewardsService } from './driver-rewards.service';
import { getNumberSetting } from './settings.service';

export type TipCustody = 'DIRECT' | 'CUSTODY';
export type TipLevel = 'BUENO' | 'ESTRELLA' | 'SOLIDARIO';

const money = (n: number): number => Math.round(n * 100) / 100;
const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

const LEVEL_LABEL: Record<TipLevel, string> = {
  BUENO: 'Cliente Bueno',
  ESTRELLA: 'Cliente Estrella',
  SOLIDARIO: 'Cliente Solidario',
};

const levelFor = (points: number): TipLevel => (points >= 300 ? 'SOLIDARIO' : points >= 100 ? 'ESTRELLA' : 'BUENO');

export interface TipBenefit {
  title: string;
  description: string;
  minLevel: TipLevel;
}

const BENEFITS: TipBenefit[] = [
  { title: '1 viaje gratis', description: 'Al llegar a 300 puntos (Cliente Solidario), ganas 1 viaje gratis.', minLevel: 'SOLIDARIO' },
  { title: 'Descuentos especiales', description: 'Promociones exclusivas en encomiendas y taxi.', minLevel: 'ESTRELLA' },
  { title: 'Ofertas de restaurantes', description: '2x1, viernes de descuento y liquidaciones en restaurantes aliados.', minLevel: 'ESTRELLA' },
];

const LEVEL_RANK: Record<TipLevel, number> = { BUENO: 0, ESTRELLA: 1, SOLIDARIO: 2 };

export interface ReputationView {
  points: number;
  level: TipLevel;
  levelLabel: string;
  freeRideCredits: number;
  nextLevelAt: number | null;
  benefits: TipBenefit[];
}

export interface TipView {
  id: string;
  rideId: string;
  passengerId: string;
  driverId: string;
  amount: number;
  custody: TipCustody;
  points: number;
  thanked: boolean;
  createdAt: string;
}

const newTipId = (): string => `tip_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
const newRedeemId = (): string => `trb_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

const reputationFor = (points: number, freeRideCredits: number): ReputationView => {
  const level = levelFor(points);
  const nextLevelAt = level === 'BUENO' ? 100 : level === 'ESTRELLA' ? 300 : null;
  return {
    points,
    level,
    levelLabel: LEVEL_LABEL[level],
    freeRideCredits,
    nextLevelAt,
    benefits: BENEFITS.filter((b) => LEVEL_RANK[level] >= LEVEL_RANK[b.minLevel]),
  };
};

const toTipView = (r: RowDataPacket): TipView => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  passengerId: String(r.passenger_id),
  driverId: String(r.driver_id),
  amount: money(Number(r.amount)),
  custody: r.custody,
  points: Number(r.points),
  thanked: r.thanked === 1 || r.thanked === true,
  createdAt: toIso(r.created_at) || '',
});

/** Suma puntos de cliente (y el viaje gratis al cruzar 300). Bloquea la fila del cliente. */
const addPassengerPoints = async (conn: PoolConnection, passengerId: string, points: number): Promise<ReputationView> => {
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT tip_points, free_ride_credits FROM users WHERE id = ? FOR UPDATE', [passengerId]
  );
  const u = rows[0];
  if (!u) throw new HttpError(404, 'Cuenta no encontrada.');
  const prevPoints = Number(u.tip_points);
  const newPoints = prevPoints + points;
  const crossedFreeRide = prevPoints < 300 && newPoints >= 300;
  const newFreeRideCredits = Number(u.free_ride_credits) + (crossedFreeRide ? 1 : 0);
  await conn.execute(
    'UPDATE users SET tip_points = ?, tip_level = ?, free_ride_credits = ? WHERE id = ?',
    [newPoints, levelFor(newPoints), newFreeRideCredits, passengerId]
  );
  return reputationFor(newPoints, newFreeRideCredits);
};

const currentReputation = async (conn: PoolConnection, passengerId: string): Promise<ReputationView> => {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT tip_points, free_ride_credits FROM users WHERE id = ?', [passengerId]);
  return reputationFor(Number(rows[0]?.tip_points || 0), Number(rows[0]?.free_ride_credits || 0));
};

export class TipService {
  /** El cliente deja propina al terminar el pedido (encomienda/comida/taxi). */
  static async giveTip(rideId: string, passengerId: string, amount: number, custody: TipCustody): Promise<{ tip: TipView; reputation: ReputationView }> {
    if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'Monto de propina inválido.');
    if (custody !== 'DIRECT' && custody !== 'CUSTODY') throw new HttpError(400, 'Forma de propina inválida.');
    // Tope por propina (app_settings.tip_max_amount, S/ 50 si no está). Antes no había ninguno: se aceptaba S/ 5,000.
    const maxTip = await getNumberSetting('tip_max_amount', 50);
    if (amount > maxTip) throw new HttpError(400, `La propina máxima es S/ ${maxTip.toFixed(2)}.`);
    // Mínimo por propina (app_settings.tip_min_amount, S/ 1 si no está): antes S/ 0.01 le daba al motorizado
    // los mismos +10 puntos de premio que cualquier propina.
    const minTip = await getNumberSetting('tip_min_amount', 1);
    if (amount < minTip) throw new HttpError(400, `La propina mínima es S/ ${minTip.toFixed(2)}.`);
    // La propina "por la app" se suma a lo que Zénith le deposita al motorizado el lunes, pero hoy no hay
    // ningún cobro al cliente: Zénith la pagaría de su bolsillo. Queda apagada hasta que exista el cobro
    // (app_settings.tip_custody_enabled = 1 la vuelve a encender).
    if (custody === 'CUSTODY' && (await getNumberSetting('tip_custody_enabled', 0)) !== 1) {
      throw new HttpError(400, 'Por ahora la propina se da en mano (efectivo, Yape o Plin) directamente al motorizado.');
    }
    const points = Math.round(amount * 10);

    const notices: PendingNotice[] = [];
    const result = await withTransaction(async (conn) => {
      const [rideRows] = await conn.query<RowDataPacket[]>(
        'SELECT id, status, passenger_id, driver_id FROM rides WHERE id = ? FOR UPDATE', [rideId]
      );
      const ride = rideRows[0];
      if (!ride) throw new HttpError(404, 'Pedido no encontrado.');
      if (ride.passenger_id !== passengerId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.status !== 'COMPLETED') throw new HttpError(400, 'Solo puedes dejar propina en un pedido ya entregado.');
      if (!ride.driver_id) throw new HttpError(400, 'Este pedido no tiene motorizado asignado.');

      const [existing] = await conn.query<RowDataPacket[]>('SELECT id FROM tips WHERE ride_id = ?', [rideId]);
      if (existing[0]) throw new HttpError(409, 'Ya dejaste propina en este pedido.');

      const [userRows] = await conn.query<RowDataPacket[]>('SELECT full_name FROM users WHERE id = ?', [passengerId]);
      const user = userRows[0];
      if (!user) throw new HttpError(404, 'Cuenta no encontrada.');
      // Propina en mano: nadie la ve pasar, así que el cliente recibe sus puntos cuando el motorizado confirma
      // que la recibió (botón "Agradecer"). Antes se daban al instante: una propina "en mano" de S/ 30 que
      // nunca se pagó regalaba 300 puntos y un viaje gratis. La propina por la app sí suma al instante.
      const reputation = custody === 'CUSTODY'
        ? await addPassengerPoints(conn, passengerId, points)
        : await currentReputation(conn, passengerId);

      const tipId = newTipId();
      await conn.execute(
        `INSERT INTO tips (id, ride_id, passenger_id, driver_id, amount, custody, points) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [tipId, rideId, passengerId, ride.driver_id, money(amount), custody, points]
      );
      await DriverRewardsService.recordTipReceived(conn, String(ride.driver_id), rideId);

      await conn.execute('INSERT IGNORE INTO wallets (driver_id) VALUES (?)', [ride.driver_id]);
      if (custody === 'CUSTODY') {
        await conn.execute('UPDATE wallets SET tip_custody_pending = tip_custody_pending + ? WHERE driver_id = ?', [money(amount), ride.driver_id]);
        const [w] = await conn.query<RowDataPacket[]>('SELECT tip_custody_pending FROM wallets WHERE driver_id = ?', [ride.driver_id]);
        await conn.execute(
          `INSERT INTO wallet_movements (id, driver_id, type, amount, balance_after, description, ride_id)
           VALUES (?, ?, 'tip_custody_pending', ?, ?, ?, ?)`,
          [`wm_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`, ride.driver_id, money(amount),
            money(Number(w[0].tip_custody_pending)), `Propina en custodia (se deposita el lunes) pedido #${rideId.slice(0, 8)}`, rideId]
        );
      } else {
        const [wallet] = await conn.query<RowDataPacket[]>('SELECT cash_debt FROM wallets WHERE driver_id = ?', [ride.driver_id]);
        await conn.execute(
          `INSERT INTO wallet_movements (id, driver_id, type, amount, balance_after, description, ride_id)
           VALUES (?, ?, 'tip_direct', ?, ?, ?, ?)`,
          [`wm_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`, ride.driver_id, money(amount),
            money(Number(wallet[0].cash_debt)), `Propina directa (efectivo/Yape) pedido #${rideId.slice(0, 8)}`, rideId]
        );
      }

      notices.push({
        userId: String(ride.driver_id),
        event: { type: 'tip', rideId, tipId, amount: money(amount), passengerName: String(user.full_name) },
      });

      const [tipRows] = await conn.query<RowDataPacket[]>('SELECT * FROM tips WHERE id = ?', [tipId]);
      return { tip: toTipView(tipRows[0]), reputation };
    });
    notify(notices);
    return result;
  }

  /** El motorizado agradece la propina; el cliente recibe un aviso. */
  static async thankTip(tipId: string, driverId: string): Promise<void> {
    const notices: PendingNotice[] = [];
    await withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM tips WHERE id = ? FOR UPDATE', [tipId]);
      const tip = rows[0];
      if (!tip) throw new HttpError(404, 'Propina no encontrada.');
      if (tip.driver_id !== driverId) throw new HttpError(403, 'Esta propina no es tuya.');
      if (tip.thanked) return;
      await conn.execute('UPDATE tips SET thanked = 1, thanked_at = NOW(3) WHERE id = ?', [tipId]);
      // Agradecer una propina en mano es confirmar que llegó: recién ahí el cliente suma sus puntos.
      if (tip.custody === 'DIRECT') await addPassengerPoints(conn, String(tip.passenger_id), Number(tip.points));
      notices.push({ userId: String(tip.passenger_id), event: { type: 'tip.thanks', rideId: String(tip.ride_id) } });
    });
    notify(notices);
  }

  static async getReputation(userId: string): Promise<ReputationView> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      'SELECT tip_points, free_ride_credits FROM users WHERE id = ?', [userId]
    );
    const u = rows[0];
    if (!u) throw new HttpError(404, 'Cuenta no encontrada.');
    return reputationFor(Number(u.tip_points), Number(u.free_ride_credits));
  }

  /** Canjea 1 viaje gratis (consume un crédito). Queda registrado en el historial. */
  static async redeemFreeRide(userId: string): Promise<ReputationView> {
    return withTransaction(async (conn: PoolConnection) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT tip_points, free_ride_credits FROM users WHERE id = ? FOR UPDATE', [userId]
      );
      const u = rows[0];
      if (!u) throw new HttpError(404, 'Cuenta no encontrada.');
      if (Number(u.free_ride_credits) <= 0) throw new HttpError(400, 'No tienes viajes gratis disponibles.');
      await conn.execute('UPDATE users SET free_ride_credits = free_ride_credits - 1 WHERE id = ?', [userId]);
      await conn.execute(
        `INSERT INTO tip_benefits_redeemed (id, user_id, benefit_type) VALUES (?, ?, 'FREE_RIDE')`,
        [newRedeemId(), userId]
      );
      return reputationFor(Number(u.tip_points), Number(u.free_ride_credits) - 1);
    });
  }

  /** Admin: liquida (depósito del lunes) las propinas en custodia acumuladas del motorizado. */
  static async settleCustodyTips(driverId: string, adminId: string): Promise<number> {
    return withTransaction(async (conn) => {
      await conn.execute('INSERT IGNORE INTO wallets (driver_id) VALUES (?)', [driverId]);
      const [rows] = await conn.query<RowDataPacket[]>('SELECT tip_custody_pending FROM wallets WHERE driver_id = ? FOR UPDATE', [driverId]);
      const pending = money(Number(rows[0]?.tip_custody_pending || 0));
      if (pending <= 0) throw new HttpError(400, 'No hay propinas en custodia pendientes de depósito.');
      await conn.execute('UPDATE wallets SET tip_custody_pending = 0 WHERE driver_id = ?', [driverId]);
      await conn.execute(
        `INSERT INTO wallet_movements (id, driver_id, type, amount, balance_after, description, created_by)
         VALUES (?, ?, 'tip_custody_payout', ?, 0, 'Depósito de propinas en custodia (lunes)', ?)`,
        [`wm_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`, driverId, pending, adminId]
      );
      return pending;
    });
  }

  static async getMyTips(driverId: string, limit = 50): Promise<TipView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      'SELECT * FROM tips WHERE driver_id = ? ORDER BY created_at DESC LIMIT ?', [driverId, limit]
    );
    return rows.map(toTipView);
  }
}
