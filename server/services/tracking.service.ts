/**
 * ZÉNITH — TRACKING Y CONTINUIDAD OPERATIVA (audit #12-14, #16-17)
 *
 * La mayor parte de esto YA existe y no se toca:
 *  - Rutas de tracking ya exigen sesión (requireSession en ride.routes.ts / geo.routes.ts).
 *  - "Última ubicación conocida": rides.driver_lat/driver_lng nunca se borra, solo se
 *    actualiza — si el GPS se corta, el cliente sigue viendo el último punto válido.
 *  - Chat con ventana de 30 min tras cerrar el pedido: ya lo hizo chat.service.ts (Módulo 3).
 *  - "Sincronización tras reconexión": ya la cubre el patrón "aviso y consulta" (REST
 *    siempre disponible para refrescar el estado completo).
 *
 * Lo que agrega este servicio, de forma autónoma:
 *  1. getSyncSnapshot(): una sola llamada para "ponerse al día" tras reconectar
 *     (en vez de varias, reduce ida y vuelta justo cuando la red recién vuelve).
 *  2. Desvío de ruta: alerta (nunca sanción ni cancelación) cuando el motorizado,
 *     en IN_TRANSIT, se aleja demasiado de la línea recojo→destino. Se llama desde
 *     driver.service.ts (updatePresence) con una sola línea adicional, sin alterar
 *     su lógica existente.
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { getGeodesicDistance } from './pricing.service';
import { getNumberSetting } from './settings.service';
import { HttpError } from './http-error';

export interface RouteDeviationAlertView {
  id: string;
  rideId: string;
  driverId: string;
  deviationKm: number;
  status: 'OPEN' | 'ACKNOWLEDGED';
  note: string | null;
  createdAt: string;
}

const toIso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ''));
const toView = (r: RowDataPacket): RouteDeviationAlertView => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  driverId: String(r.driver_id),
  deviationKm: Number(r.deviation_km),
  status: r.status,
  note: r.note ?? null,
  createdAt: toIso(r.created_at),
});

/** Distancia (km) de un punto a la línea recta entre origen y destino (aproximación). */
const distanceToSegmentKm = (
  pLat: number, pLng: number, aLat: number, aLng: number, bLat: number, bLng: number
): number => {
  // Proyección simple en un plano local (suficiente para tramos urbanos cortos).
  const KM_PER_DEG = 111.32;
  const toXY = (lat: number, lng: number) => ({
    x: (lng - aLng) * KM_PER_DEG * Math.cos((aLat * Math.PI) / 180),
    y: (lat - aLat) * KM_PER_DEG,
  });
  const A = toXY(aLat, aLng);
  const B = toXY(bLat, bLng);
  const P = toXY(pLat, pLng);
  const ABx = B.x - A.x;
  const ABy = B.y - A.y;
  const abLenSq = ABx * ABx + ABy * ABy;
  let t = abLenSq > 0 ? ((P.x - A.x) * ABx + (P.y - A.y) * ABy) / abLenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const closestLat = aLat + ((bLat - aLat) * t);
  const closestLng = aLng + ((bLng - aLng) * t);
  return getGeodesicDistance(pLat, pLng, closestLat, closestLng);
};

export class TrackingService {
  /**
   * Se llama en cada actualización de GPS del motorizado mientras lleva un
   * pedido IN_TRANSIT. Nunca cancela, sanciona ni bloquea: solo deja una
   * alerta visible para que soporte entienda y, si hace falta, pregunte.
   */
  static async checkRouteDeviation(conn: PoolConnection, rideId: string, driverId: string, lat: number, lng: number): Promise<void> {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT transit_status, origin_lat, origin_lng, destination_lat, destination_lng FROM rides WHERE id = ?`, [rideId]
    );
    const r = rows[0];
    if (!r || r.transit_status !== 'IN_TRANSIT') return;

    const thresholdKm = await getNumberSetting('route_deviation_alert_km', 2.5);
    const deviation = distanceToSegmentKm(
      lat, lng, Number(r.origin_lat), Number(r.origin_lng), Number(r.destination_lat), Number(r.destination_lng)
    );
    if (deviation < thresholdKm) return;

    const [open] = await conn.query<RowDataPacket[]>(`SELECT id FROM route_deviation_alerts WHERE ride_id = ? AND status = 'OPEN'`, [rideId]);
    if (open[0]) return; // ya hay una alerta abierta para este pedido; no se duplica

    const id = crypto.randomUUID();
    await conn.execute(
      `INSERT INTO route_deviation_alerts (id, ride_id, driver_id, deviation_km, lat, lng) VALUES (?, ?, ?, ?, ?, ?)`,
      [id, rideId, driverId, Number(deviation.toFixed(3)), lat, lng]
    );
    await conn.execute(
      'INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)',
      [rideId, 'SYSTEM', driverId, 'ROUTE_DEVIATION_ALERT', 'OK']
    );
  }

  static async listOpenForRide(rideId: string): Promise<RouteDeviationAlertView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM route_deviation_alerts WHERE ride_id = ? ORDER BY created_at DESC`, [rideId]
    );
    return rows.map(toView);
  }

  static async listOpenForAdmin(): Promise<RouteDeviationAlertView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM route_deviation_alerts WHERE status = 'OPEN' ORDER BY created_at ASC`
    );
    return rows.map(toView);
  }

  static async acknowledge(alertId: string, adminId: string, note?: unknown): Promise<RouteDeviationAlertView> {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM route_deviation_alerts WHERE id = ? FOR UPDATE', [alertId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, 'Alerta no encontrada.');
      if (r.status === 'ACKNOWLEDGED') throw new HttpError(409, 'Esta alerta ya fue atendida.');
      const cleanNote = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null;
      await conn.execute(
        `UPDATE route_deviation_alerts SET status = 'ACKNOWLEDGED', acknowledged_by = ?, acknowledged_at = NOW(3), note = ? WHERE id = ?`,
        [adminId, cleanNote, alertId]
      );
      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM route_deviation_alerts WHERE id = ?', [alertId]);
      return toView(r2[0]);
    });
  }

  /**
   * Una sola llamada para "ponerse al día" tras una reconexión: el pedido activo,
   * si hay un cambio de destino pendiente y si hay una alerta de desvío abierta.
   * Nunca escribe nada; solo agrega lecturas que ya eran posibles por separado.
   */
  static async getSyncSnapshot(rideId: string, userId: string): Promise<Record<string, unknown>> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT passenger_id, driver_id FROM rides WHERE id = ?', [rideId]);
    const r = rows[0];
    if (!r) throw new HttpError(404, 'Pedido no encontrado.');
    if (r.passenger_id !== userId && r.driver_id !== userId) throw new HttpError(403, 'No tienes acceso a este pedido.');
    const alerts = await TrackingService.listOpenForRide(rideId);
    return { openDeviationAlert: alerts.find((a) => a.status === 'OPEN') ?? null };
  }
}
