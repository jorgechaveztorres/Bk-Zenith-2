/**
 * ZÉNITH — RUTA ZÉNITH MULTIPUNTOS
 * 1 recojo + hasta 4 entregas, 1 motorizado, precio cerrado por fórmula fija antes de aceptar.
 * Tabla aparte de `rides`: no reutiliza RideService/DispatchService, para no tocar el flujo normal.
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { HttpError } from './http-error';
import { getNumberSetting } from './settings.service';
import { notify, PendingNotice } from '../realtime/bus';
import { WalletService } from './wallet.service';
import { DriverRewardsService } from './driver-rewards.service';

const KM_PER_DEG_LAT = 111.32;
const BASE_PRICE = 5.00;
const BASE_KM_INCLUDED = 2;
const EXTRA_KM_PRICE = 1.20;
const EXTRA_STOP_PRICE = 1.00;
const WAIT_FREE_SECONDS = 180; // 3 min
const WAIT_MAX_SECONDS = 300; // 5 min tope
const WAIT_PRICE_PER_MIN = 0.50;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Igual que en un pedido normal: para llegar o cerrar una parada hay que estar a menos de 150 m de ella. */
const STOP_RADIUS_KM = 0.15;

const haversineKm = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.asin(Math.sqrt(a));
};

export interface RouteStopInput {
  address: string;
  lat: number;
  lng: number;
}

export interface RoutePriceBreakdown {
  totalKm: number;
  stopsCount: number;
  basePrice: number;
  extraKmPrice: number;
  extraStopsPrice: number;
  quotedPrice: number;
  commissionRate: number;
  driverNetEstimate: number;
}

export interface RequestRouteInput {
  requesterId: string;
  pickup: RouteStopInput;
  dropoffs: RouteStopInput[];
}

export interface RouteStopView {
  seq: number;
  kind: 'PICKUP' | 'DROPOFF' | 'RETURN';
  address: string;
  lat: number;
  lng: number;
  status: 'PENDING' | 'ARRIVED' | 'WAITING' | 'DELIVERED' | 'NOT_DELIVERED';
  waitSeconds: number;
  evidencePhotoPath: string | null;
  deliveredAt: string | null;
}

export interface RouteView {
  id: string;
  requesterId: string;
  driverId: string | null;
  status: 'SEARCHING_DRIVER' | 'OFFERED' | 'DRIVER_ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'NO_DRIVER';
  totalKm: number;
  stopsCount: number;
  basePrice: number;
  extraKmPrice: number;
  extraStopsPrice: number;
  waitPrice: number;
  returnPrice: number;
  quotedPrice: number;
  totalPrice: number;
  commissionRate: number;
  driverNet: number;
  currentStopSeq: number;
  offeredDriverId: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  stops: RouteStopView[];
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const toNum = (v: unknown): number => Number(v);

const calcBase = (totalKm: number, stopsCount: number) => {
  const extraKmPrice = round2(Math.max(0, totalKm - BASE_KM_INCLUDED) * EXTRA_KM_PRICE);
  const extraStopsPrice = round2(Math.max(0, stopsCount - 1) * EXTRA_STOP_PRICE);
  const quotedPrice = round2(BASE_PRICE + extraKmPrice + extraStopsPrice);
  return { basePrice: BASE_PRICE, extraKmPrice, extraStopsPrice, quotedPrice };
};

const calcWaitCharge = (waitSeconds: number): number => {
  const capped = Math.min(waitSeconds, WAIT_MAX_SECONDS);
  const billableMinutes = Math.max(0, Math.ceil((capped - WAIT_FREE_SECONDS) / 60));
  const cappedMinutes = Math.min(billableMinutes, 2); // min 4 y 5 => 2 min facturables máx
  return round2(cappedMinutes * WAIT_PRICE_PER_MIN);
};

const routeTotalKm = (pickup: RouteStopInput, dropoffs: RouteStopInput[]): number => {
  let km = 0;
  let prev = pickup;
  for (const d of dropoffs) {
    km += haversineKm(prev.lat, prev.lng, d.lat, d.lng);
    prev = d;
  }
  return km;
};

const toStopView = (r: RowDataPacket): RouteStopView => ({
  seq: Number(r.seq_order),
  kind: r.kind,
  address: String(r.address),
  lat: toNum(r.lat),
  lng: toNum(r.lng),
  status: r.status,
  waitSeconds: Number(r.wait_seconds || 0),
  evidencePhotoPath: r.evidence_photo_path ?? null,
  deliveredAt: toIso(r.delivered_at),
});

const toRouteView = (r: RowDataPacket, stops: RowDataPacket[]): RouteView => ({
  id: String(r.id),
  requesterId: String(r.requester_id),
  driverId: r.driver_id ?? null,
  status: r.status,
  totalKm: toNum(r.total_km),
  stopsCount: Number(r.stops_count),
  basePrice: toNum(r.base_price),
  extraKmPrice: toNum(r.extra_km_price),
  extraStopsPrice: toNum(r.extra_stops_price),
  waitPrice: toNum(r.wait_price),
  returnPrice: toNum(r.return_price),
  quotedPrice: toNum(r.quoted_price),
  totalPrice: toNum(r.total_price),
  commissionRate: toNum(r.commission_rate),
  driverNet: toNum(r.driver_net),
  currentStopSeq: Number(r.current_stop_seq),
  offeredDriverId: r.offered_driver_id ?? null,
  createdAt: toIso(r.created_at) || '',
  startedAt: toIso(r.started_at),
  completedAt: toIso(r.completed_at),
  stops: stops.map(toStopView),
});

const loadStops = async (conn: PoolConnection, routeId: string): Promise<RowDataPacket[]> => {
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT * FROM zenith_route_stops WHERE route_id = ? ORDER BY seq_order ASC', [routeId]
  );
  return rows;
};

const lockRoute = async (conn: PoolConnection, routeId: string): Promise<RowDataPacket> => {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM zenith_routes WHERE id = ? FOR UPDATE', [routeId]);
  if (!rows[0]) throw new HttpError(404, 'Ruta no encontrada.');
  return rows[0];
};

/** Bloquea la parada; 404 si no existe (antes la parada 99 respondía 200). */
const lockStop = async (conn: PoolConnection, routeId: string, seq: number): Promise<RowDataPacket> => {
  if (!Number.isInteger(seq) || seq < 0) throw new HttpError(404, 'Parada no encontrada.');
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT * FROM zenith_route_stops WHERE route_id = ? AND seq_order = ? FOR UPDATE', [routeId, seq]
  );
  if (!rows[0]) throw new HttpError(404, 'Parada no encontrada.');
  return rows[0];
};

/** Candado GPS de la parada: usa la última ubicación del motorizado (drivers_online). */
const assertAtStop = async (conn: PoolConnection, driverId: string, stop: RowDataPacket): Promise<void> => {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT lat, lng FROM drivers_online WHERE driver_id = ?', [driverId]);
  const d = rows[0];
  if (!d || d.lat === null || d.lng === null) {
    throw new HttpError(400, 'No tenemos tu ubicación GPS. Activa el GPS y espera unos segundos antes de confirmar la parada.');
  }
  const km = haversineKm(Number(d.lat), Number(d.lng), Number(stop.lat), Number(stop.lng));
  if (km > STOP_RADIUS_KM) {
    throw new HttpError(400, `Estás a ${Math.round(km * 1000)} m de la parada. Acércate a menos de 150 m para confirmar.`);
  }
};

export class ZenithRouteService {
  /** Precio cerrado antes de aceptar, sin crear nada todavía. */
  static quote(pickup: RouteStopInput, dropoffs: RouteStopInput[]): RoutePriceBreakdown {
    if (!pickup) throw new HttpError(400, 'Falta el punto de recojo.');
    if (!Array.isArray(dropoffs) || dropoffs.length < 1) throw new HttpError(400, 'Debes indicar al menos 1 entrega.');
    if (dropoffs.length > 4) throw new HttpError(400, 'Máximo 4 entregas por ruta.');
    const totalKm = round2(routeTotalKm(pickup, dropoffs));
    const { basePrice, extraKmPrice, extraStopsPrice, quotedPrice } = calcBase(totalKm, dropoffs.length);
    const commissionRate = 0.10;
    return {
      totalKm, stopsCount: dropoffs.length, basePrice, extraKmPrice, extraStopsPrice, quotedPrice,
      commissionRate, driverNetEstimate: round2(quotedPrice * (1 - commissionRate)),
    };
  }

  /** Intenta ofrecer la ruta al motorizado disponible más cercano al recojo. */
  private static async offerNext(conn: PoolConnection, routeId: string): Promise<{ offered: boolean; driverId?: string }> {
    const offerSeconds = await getNumberSetting('offer_timeout_seconds', 15);
    const maxKm = await getNumberSetting('dispatch_max_km', 6);
    const freshSeconds = await getNumberSetting('driver_fresh_seconds', 120);
    const debtLimit = await getNumberSetting('wallet_debt_limit', 2);

    const [routes] = await conn.query<RowDataPacket[]>(
      'SELECT requester_id, origin_lat, origin_lng, rejected_driver_ids FROM (SELECT id, requester_id, ' +
      '(SELECT lat FROM zenith_route_stops WHERE route_id = zenith_routes.id AND kind = "PICKUP" LIMIT 1) AS origin_lat, ' +
      '(SELECT lng FROM zenith_route_stops WHERE route_id = zenith_routes.id AND kind = "PICKUP" LIMIT 1) AS origin_lng, ' +
      'rejected_driver_ids FROM zenith_routes WHERE id = ?) t', [routeId]
    );
    const route = routes[0];
    const lat = Number(route.origin_lat);
    const lng = Number(route.origin_lng);
    const rejected: string[] = route.rejected_driver_ids ? JSON.parse(route.rejected_driver_ids) : [];

    const dLat = maxKm / KM_PER_DEG_LAT;
    const dLng = maxKm / (KM_PER_DEG_LAT * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
    const exclusion = rejected.length ? rejected : ['__none__'];
    const [cands] = await conn.query<RowDataPacket[]>(
      `SELECT d.driver_id,
              6371 * 2 * ASIN(SQRT(POW(SIN(RADIANS(d.lat - ?) / 2), 2) +
                COS(RADIANS(?)) * COS(RADIANS(d.lat)) * POW(SIN(RADIANS(d.lng - ?) / 2), 2))) AS km
       FROM drivers_online d
       JOIN users u ON u.id = d.driver_id AND u.is_blocked = 0
       JOIN driver_profiles p ON p.user_id = d.driver_id AND p.status = 'APPROVED'
            AND (p.suspended_until IS NULL OR p.suspended_until < NOW(3))
       WHERE d.status = 'AVAILABLE'
         AND d.last_active > NOW(3) - INTERVAL ? SECOND
         AND d.lat BETWEEN ? AND ? AND d.lng BETWEEN ? AND ?
         AND d.driver_id NOT IN (?)
         AND d.driver_id <> ?  -- nunca a quien pidió la ruta
         -- igual que el despacho normal: con deuda sobre el límite no recibe ofertas
         AND NOT EXISTS (SELECT 1 FROM wallets w WHERE w.driver_id = d.driver_id AND w.cash_debt > ?)
         AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.driver_id = d.driver_id AND a.status = 'OFFERED' AND a.expires_at > NOW(3))
         AND NOT EXISTS (SELECT 1 FROM zenith_routes zr WHERE zr.offered_driver_id = d.driver_id AND zr.status = 'OFFERED')
       HAVING km <= ?
       ORDER BY km ASC
       LIMIT 1`,
      [lat, lat, lng, freshSeconds, lat - dLat, lat + dLat, lng - dLng, lng + dLng, exclusion, String(route.requester_id), debtLimit, maxKm]
    );
    const best = cands[0];
    if (!best) {
      await conn.execute(`UPDATE zenith_routes SET status = 'NO_DRIVER', offered_driver_id = NULL WHERE id = ?`, [routeId]);
      return { offered: false };
    }
    await conn.execute(
      `UPDATE zenith_routes SET status = 'OFFERED', offered_driver_id = ?, offer_expires_at = NOW(3) + INTERVAL ? SECOND WHERE id = ?`,
      [best.driver_id, offerSeconds, routeId]
    );
    return { offered: true, driverId: String(best.driver_id) };
  }

  /** Si la oferta vigente venció sin respuesta, se trata como rechazo silencioso y se reintenta. */
  private static async expireIfNeeded(conn: PoolConnection, routeId: string): Promise<void> {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, offered_driver_id, rejected_driver_ids FROM zenith_routes
       WHERE id = ? AND status = 'OFFERED' AND offer_expires_at IS NOT NULL AND offer_expires_at <= NOW(3) FOR UPDATE`,
      [routeId]
    );
    const r = rows[0];
    if (!r) return;
    const rejected: string[] = r.rejected_driver_ids ? JSON.parse(r.rejected_driver_ids) : [];
    if (r.offered_driver_id) rejected.push(String(r.offered_driver_id));
    await conn.execute(`UPDATE zenith_routes SET rejected_driver_ids = ? WHERE id = ?`, [JSON.stringify(rejected), routeId]);
    await ZenithRouteService.offerNext(conn, routeId);
  }

  static async requestRoute(input: RequestRouteInput): Promise<RouteView> {
    const { basePrice, extraKmPrice, extraStopsPrice, quotedPrice } = (() => {
      const q = ZenithRouteService.quote(input.pickup, input.dropoffs);
      return q;
    })();
    const totalKm = round2(routeTotalKm(input.pickup, input.dropoffs));
    const commissionRate = 0.10;
    const driverNet = round2(quotedPrice * (1 - commissionRate));
    const routeId = crypto.randomUUID();

    const notices: PendingNotice[] = [];
    const result = await withTransaction(async (conn) => {
      const [active] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM zenith_routes WHERE requester_id = ?
         AND status IN ('SEARCHING_DRIVER','OFFERED','DRIVER_ASSIGNED','IN_PROGRESS') LIMIT 1`,
        [input.requesterId]
      );
      if (active[0]) throw new HttpError(409, 'Ya tienes una Ruta ZÉNITH en curso.');

      await conn.execute(
        `INSERT INTO zenith_routes (id, requester_id, status, total_km, stops_count, base_price, extra_km_price,
           extra_stops_price, wait_price, return_price, quoted_price, total_price, commission_rate, driver_net)
         VALUES (?, ?, 'SEARCHING_DRIVER', ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)`,
        [routeId, input.requesterId, totalKm, input.dropoffs.length, basePrice, extraKmPrice, extraStopsPrice,
          quotedPrice, quotedPrice, commissionRate, driverNet]
      );
      await conn.execute(
        `INSERT INTO zenith_route_stops (route_id, seq_order, kind, address, lat, lng) VALUES (?, 0, 'PICKUP', ?, ?, ?)`,
        [routeId, input.pickup.address.slice(0, 255), input.pickup.lat, input.pickup.lng]
      );
      for (let i = 0; i < input.dropoffs.length; i++) {
        const d = input.dropoffs[i];
        await conn.execute(
          `INSERT INTO zenith_route_stops (route_id, seq_order, kind, address, lat, lng) VALUES (?, ?, 'DROPOFF', ?, ?, ?)`,
          [routeId, i + 1, d.address.slice(0, 255), d.lat, d.lng]
        );
      }
      const offer = await ZenithRouteService.offerNext(conn, routeId);
      if (offer.offered && offer.driverId) {
        notices.push({ userId: offer.driverId, event: { type: 'zenith-route.offer', routeId } });
      }
      const route = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(route, stops);
    });
    notify(notices);
    return result;
  }

  static async accept(routeId: string, driverId: string): Promise<RouteView> {
    const notices: PendingNotice[] = [];
    const result = await withTransaction(async (conn) => {
      await ZenithRouteService.expireIfNeeded(conn, routeId);
      const route = await lockRoute(conn, routeId);
      if (route.status !== 'OFFERED' || route.offered_driver_id !== driverId) {
        throw new HttpError(409, 'Esta ruta ya no está disponible para ti.');
      }
      await conn.execute(
        `UPDATE zenith_routes SET status = 'DRIVER_ASSIGNED', driver_id = ?, offered_driver_id = NULL, offer_expires_at = NULL WHERE id = ?`,
        [driverId, routeId]
      );
      // Igual que un pedido normal: mientras lleva esta ruta, no debe entrar a despacho de TAXI/DELIVERY/FOOD.
      await conn.execute(`UPDATE drivers_online SET status = 'BUSY', current_ride_id = ? WHERE driver_id = ?`, [routeId, driverId]);
      notices.push({ userId: String(route.requester_id), event: { type: 'zenith-route', routeId, status: 'DRIVER_ASSIGNED' } });
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
    notify(notices);
    return result;
  }

  static async reject(routeId: string, driverId: string): Promise<void> {
    const notices: PendingNotice[] = [];
    await withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.status !== 'OFFERED' || route.offered_driver_id !== driverId) {
        throw new HttpError(409, 'Esta oferta ya no está vigente.');
      }
      const rejected: string[] = route.rejected_driver_ids ? JSON.parse(route.rejected_driver_ids) : [];
      rejected.push(driverId);
      await conn.execute(`UPDATE zenith_routes SET rejected_driver_ids = ? WHERE id = ?`, [JSON.stringify(rejected), routeId]);
      const offer = await ZenithRouteService.offerNext(conn, routeId);
      if (offer.offered && offer.driverId) {
        notices.push({ userId: offer.driverId, event: { type: 'zenith-route.offer', routeId } });
      }
    });
    notify(notices);
  }

  static async start(routeId: string, driverId: string): Promise<RouteView> {
    return withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.driver_id !== driverId) throw new HttpError(403, 'Esta ruta no es tuya.');
      if (route.status !== 'DRIVER_ASSIGNED') throw new HttpError(400, 'La ruta no está lista para iniciar.');
      await conn.execute(
        `UPDATE zenith_routes SET status = 'IN_PROGRESS', started_at = NOW(3), current_stop_seq = 0 WHERE id = ?`,
        [routeId]
      );
      // El recojo no es una "entrega" que el motorizado deba cerrar aparte: queda
      // resuelto al iniciar la ruta (el motorizado ya recogió el pedido del emprendedor).
      await conn.execute(
        `UPDATE zenith_route_stops SET status = 'DELIVERED', delivered_at = NOW(3) WHERE route_id = ? AND kind = 'PICKUP'`,
        [routeId]
      );
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
  }

  /** El motorizado llega a una parada: empieza a correr el tiempo de espera. */
  static async arrive(routeId: string, driverId: string, seq: number): Promise<RouteView> {
    return withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.driver_id !== driverId) throw new HttpError(403, 'Esta ruta no es tuya.');
      if (route.status !== 'IN_PROGRESS') throw new HttpError(400, 'La ruta no está en curso.');
      const stop = await lockStop(conn, routeId, seq);
      if (stop.kind === 'PICKUP') throw new HttpError(400, 'El recojo ya quedó listo al iniciar la ruta.');
      if (stop.status === 'DELIVERED' || stop.status === 'NOT_DELIVERED') throw new HttpError(409, 'Esta parada ya está cerrada.');
      if (stop.status === 'PENDING') {
        await assertAtStop(conn, driverId, stop);
        // Solo la primera llegada pone en marcha el reloj de espera (un segundo toque no lo reinicia).
        await conn.execute(
          `UPDATE zenith_route_stops SET status = 'WAITING', wait_started_at = NOW(3) WHERE route_id = ? AND seq_order = ?`,
          [routeId, seq]
        );
      }
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
  }

  /** Cierra la ruta: calcula espera total, retorno si aplica, y cobra comisión. */
  private static async maybeComplete(conn: PoolConnection, routeId: string): Promise<void> {
    const stops = await loadStops(conn, routeId);
    const pending = stops.filter((s) => s.kind !== 'RETURN' && s.status !== 'DELIVERED' && s.status !== 'NOT_DELIVERED');
    if (pending.length > 0) return; // faltan paradas por resolver

    const hadReturn = stops.some((s) => s.kind === 'RETURN');
    const anyNotDelivered = stops.some((s) => s.kind !== 'RETURN' && s.status === 'NOT_DELIVERED');
    if (anyNotDelivered && !hadReturn) {
      const pickup = stops.find((s) => s.kind === 'PICKUP')!;
      const nextSeq = Math.max(...stops.map((s) => Number(s.seq_order))) + 1;
      await conn.execute(
        `INSERT INTO zenith_route_stops (route_id, seq_order, kind, address, lat, lng) VALUES (?, ?, 'RETURN', ?, ?, ?)`,
        [routeId, nextSeq, pickup.address, pickup.lat, pickup.lng]
      );
      const route = await lockRoute(conn, routeId);
      await conn.execute(
        `UPDATE zenith_routes SET return_price = ?, total_price = total_price + ? WHERE id = ?`,
        [EXTRA_STOP_PRICE, EXTRA_STOP_PRICE, routeId]
      );
      return; // sigue en curso: falta la parada de retorno
    }

    const route = await lockRoute(conn, routeId);
    const grossAmount = Number(route.total_price);
    await conn.execute(
      `UPDATE zenith_routes SET status = 'COMPLETED', completed_at = NOW(3), driver_net = ? WHERE id = ?`,
      [round2(grossAmount * (1 - Number(route.commission_rate))), routeId]
    );
    if (route.driver_id) {
      await WalletService.chargeRideCommission(conn, routeId, String(route.driver_id), grossAmount, 'ZENITH_ROUTE');
      await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [route.driver_id]);
      if (Number(route.stops_count) === 4) {
        await DriverRewardsService.recordZenithRoute4Stops(conn, String(route.driver_id), routeId);
      }
    }
  }

  static async delivered(routeId: string, driverId: string, seq: number): Promise<RouteView> {
    const result = await withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.driver_id !== driverId) throw new HttpError(403, 'Esta ruta no es tuya.');
      if (route.status !== 'IN_PROGRESS') throw new HttpError(400, 'La ruta no está en curso.');
      const stop = await lockStop(conn, routeId, seq);
      // Una parada ya cerrada no se vuelve a cerrar: antes un segundo "entregado" cobraba la espera otra vez.
      if (stop.status === 'DELIVERED' || stop.status === 'NOT_DELIVERED') throw new HttpError(409, 'Esta parada ya está cerrada.');
      await assertAtStop(conn, driverId, stop);
      const waitSeconds = stop.wait_started_at
        ? Math.max(0, Math.floor((Date.now() - new Date(stop.wait_started_at).getTime()) / 1000))
        : 0;
      const waitCharge = calcWaitCharge(waitSeconds);
      await conn.execute(
        `UPDATE zenith_route_stops SET status = 'DELIVERED', wait_seconds = ?, delivered_at = NOW(3) WHERE route_id = ? AND seq_order = ?`,
        [Math.min(waitSeconds, WAIT_MAX_SECONDS), routeId, seq]
      );
      if (waitCharge > 0) {
        await conn.execute(
          `UPDATE zenith_routes SET wait_price = wait_price + ?, total_price = total_price + ?, current_stop_seq = ? WHERE id = ?`,
          [waitCharge, waitCharge, seq, routeId]
        );
      } else {
        await conn.execute(`UPDATE zenith_routes SET current_stop_seq = ? WHERE id = ?`, [seq, routeId]);
      }
      await ZenithRouteService.maybeComplete(conn, routeId);
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
    return result;
  }

  /** "Cliente no salió": tope 5 min, queda como no entregado, con foto de evidencia, y sigue. */
  static async notDelivered(routeId: string, driverId: string, seq: number, evidencePhotoPath: string): Promise<RouteView> {
    const result = await withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.driver_id !== driverId) throw new HttpError(403, 'Esta ruta no es tuya.');
      if (route.status !== 'IN_PROGRESS') throw new HttpError(400, 'La ruta no está en curso.');
      const stop = await lockStop(conn, routeId, seq);
      if (stop.status === 'DELIVERED' || stop.status === 'NOT_DELIVERED') throw new HttpError(409, 'Esta parada ya está cerrada.');
      // "Cliente no salió" solo después de llegar: antes, sin haber llegado, se cobraba la espera máxima (5 min).
      if (!stop.wait_started_at) throw new HttpError(400, 'Primero marca que llegaste a la parada y espera al cliente.');
      await assertAtStop(conn, driverId, stop);
      const waitSeconds = Math.max(0, Math.floor((Date.now() - new Date(stop.wait_started_at).getTime()) / 1000));
      const waitCharge = calcWaitCharge(waitSeconds);
      await conn.execute(
        `UPDATE zenith_route_stops SET status = 'NOT_DELIVERED', wait_seconds = ?, evidence_photo_path = ? WHERE route_id = ? AND seq_order = ?`,
        [Math.min(waitSeconds, WAIT_MAX_SECONDS), evidencePhotoPath, routeId, seq]
      );
      await conn.execute(
        `UPDATE zenith_routes SET wait_price = wait_price + ?, total_price = total_price + ?, current_stop_seq = ? WHERE id = ?`,
        [waitCharge, waitCharge, seq, routeId]
      );
      await ZenithRouteService.maybeComplete(conn, routeId);
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
    return result;
  }

  static async getRoute(routeId: string, userId: string, isAdmin = false): Promise<RouteView> {
    return withTransaction(async (conn) => {
      await ZenithRouteService.expireIfNeeded(conn, routeId);
      const route = await lockRoute(conn, routeId);
      if (route.requester_id !== userId && route.driver_id !== userId && route.offered_driver_id !== userId && !isAdmin) {
        throw new HttpError(403, 'No tienes acceso a esta ruta.');
      }
      const stops = await loadStops(conn, routeId);
      return toRouteView(route, stops);
    });
  }

  static async getMine(userId: string): Promise<RouteView[]> {
    const [routes] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM zenith_routes WHERE requester_id = ? OR driver_id = ? ORDER BY created_at DESC LIMIT 20`,
      [userId, userId]
    );
    const out: RouteView[] = [];
    for (const r of routes) {
      const [stops] = await getPool().query<RowDataPacket[]>(
        'SELECT * FROM zenith_route_stops WHERE route_id = ? ORDER BY seq_order ASC', [r.id]
      );
      out.push(toRouteView(r, stops));
    }
    return out;
  }
}
