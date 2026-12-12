/**
 * ZÉNITH — MOTORIZADO EN LÍNEA (MySQL)
 * Conectarse/desconectarse, enviar GPS y ver la oferta que le toca.
 */
import { assertDriverIdentity } from './identity.service';
import type { RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { DispatchService } from './dispatch.service';
import { WalletService } from './wallet.service';
import { TrackingService } from './tracking.service';
import { HttpError } from './http-error';
import { notify, PendingNotice } from '../realtime/bus';
import { getGeodesicDistance } from './pricing.service';
import { getNumberSetting } from './settings.service';
import { taxiLeavesCity } from './geo.service';

/** Umbrales de cercanía que se avisan al cliente, de más lejos a más cerca. */
const PROXIMITY_THRESHOLDS_M = [1000, 500, 100] as const;
type ProximityMeters = (typeof PROXIMITY_THRESHOLDS_M)[number];

/** El umbral más grande que corresponde avisar ahora (o null si ninguno nuevo). */
const nextProximityToNotify = (alreadyNotified: number | null, distanceM: number): ProximityMeters | null => {
  for (const t of PROXIMITY_THRESHOLDS_M) {
    if (distanceM <= t && (alreadyNotified === null || alreadyNotified > t)) return t;
  }
  return null;
};

export interface OfferView {
  assignmentId: string;
  rideId: string;
  expiresInSeconds: number;
  distanceToPickupKm: number;
  price: number;
  origin: { address: string; lat: number; lng: number };
  destination: { address: string; lat: number; lng: number };
  tripDistanceKm: number | null;
  paymentMethod: string;
  passengerReputation: 'BUENO' | 'REGULAR' | 'TIRANO';
  /** Taxi cuyo destino queda fuera de la ciudad del recojo: el conductor lo ve ANTES de aceptar. */
  outOfCity: boolean;
  /** Aviso listo para mostrar en la oferta (null si el viaje no sale de la ciudad). */
  outOfCityNotice: string | null;
}

const validCoord = (lat: unknown, lng: unknown): { lat: number; lng: number } => {
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < -90 || a > 90 || b < -180 || b > 180) {
    throw new HttpError(400, 'Ubicación GPS inválida.');
  }
  return { lat: a, lng: b };
};

export class DriverService {
  /**
   * Conectarse (AVAILABLE), seguir conectado con GPS nuevo, o desconectarse (OFFLINE).
   * Solo motorizados aprobados y no suspendidos pueden conectarse.
   */
  static async updatePresence(driverId: string, input: { lat: unknown; lng: unknown; online: unknown; heading?: unknown; speedKmh?: unknown }) {
    const { lat, lng } = validCoord(input.lat, input.lng);
    const wantsOnline = input.online !== false;
    const heading = Number.isFinite(Number(input.heading)) ? Math.round(Number(input.heading)) : null;
    const speed = Number.isFinite(Number(input.speedKmh)) ? Number(Number(input.speedKmh).toFixed(1)) : null;

    // GPS falso: un salto de varios km en segundos es imposible en moto. Se compara con la última
    // posición guardada y el tiempo que pasó desde entonces. Saltos cortos (ruido normal del GPS) no cuentan.
    const maxSpeedKmh = await getNumberSetting('gps_max_speed_kmh', 180);
    const minJumpKm = await getNumberSetting('gps_min_jump_km', 1);

    const notices: PendingNotice[] = [];
    const out = await withTransaction(async (conn) => {
      notices.length = 0;
      const [prof] = await conn.query<RowDataPacket[]>(
        `SELECT p.status, p.suspended_until > NOW(3) AS suspended, u.is_blocked
         FROM driver_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?`, [driverId]
      );
      const p = prof[0];
      if (!p) throw new HttpError(403, 'Tu cuenta no es de motorizado.');

      const [cur] = await conn.query<RowDataPacket[]>(
        `SELECT status, current_ride_id, last_active, lat, lng,
                TIMESTAMPDIFF(MICROSECOND, last_active, NOW(3)) / 1000000 AS secs
         FROM drivers_online WHERE driver_id = ? FOR UPDATE`, [driverId]
      );
      const busy = cur[0]?.status === 'BUSY';
      if (cur[0] && cur[0].lat != null && cur[0].lng != null && cur[0].secs != null) {
        const jumpKm = getGeodesicDistance(Number(cur[0].lat), Number(cur[0].lng), lat, lng);
        const hours = Math.max(Number(cur[0].secs), 1) / 3600;
        if (jumpKm >= minJumpKm && jumpKm / hours > maxSpeedKmh) {
          throw new HttpError(400, `Tu ubicación saltó ${jumpKm.toFixed(1)} km en ${Math.round(hours * 3600)} segundos. Revisa tu GPS; no se permiten apps de ubicación falsa.`);
        }
      }
      // Con un pedido en curso, su GPS se acepta aunque lo suspendan o bloqueen a mitad
      // del pedido: el cliente debe seguir viéndolo y él debe poder terminar la entrega.
      // Las restricciones se aplican al conectarse para recibir pedidos nuevos.
      if (wantsOnline && !busy) {
        if (p.is_blocked) throw new HttpError(403, 'Tu cuenta está bloqueada.');
        if (p.status !== 'APPROVED') throw new HttpError(403, 'Tus documentos aún no están aprobados.');
        await assertDriverIdentity(conn, driverId, { requireApproved: true });
        if (Number(p.suspended)) throw new HttpError(403, 'Tu cuenta está suspendida temporalmente.');
        if (await WalletService.isBlockedByDebt(conn, driverId)) {
          throw new HttpError(403, 'Tienes una deuda de comisión pendiente. Recarga por Yape para seguir conectado.');
        }
        // Tras un robo/accidente con el paquete o una emergencia médica, la app sigue mandando
        // su GPS sola: no debe volver a recibir pedidos hasta que él mismo se desconecte y se
        // vuelva a conectar (eso actualiza last_active después de la emergencia).
        const [emg] = await conn.query<RowDataPacket[]>(
          `SELECT 1 FROM rides WHERE driver_id = ? AND status = 'ENDED_EARLY'
             AND end_reason IN ('DRIVER_MEDICAL_EMERGENCY','PACKAGE_LOST_OR_DAMAGED')
             AND completed_at > COALESCE(?, '1970-01-01') LIMIT 1`,
          [driverId, cur[0]?.last_active ?? null]
        );
        if (emg[0]) {
          throw new HttpError(409, 'Tuviste una emergencia en tu último pedido. Desconéctate y vuelve a conectarte cuando estés listo.');
        }
      }

      if (!wantsOnline && busy) throw new HttpError(409, 'Termina tu pedido antes de desconectarte.');
      const status = busy ? 'BUSY' : wantsOnline ? 'AVAILABLE' : 'OFFLINE';

      await conn.execute(
        `INSERT INTO drivers_online (driver_id, status, lat, lng, heading, speed_kmh, last_active)
         VALUES (?, ?, ?, ?, ?, ?, NOW(3))
         ON DUPLICATE KEY UPDATE status = VALUES(status), lat = VALUES(lat), lng = VALUES(lng),
           heading = VALUES(heading), speed_kmh = VALUES(speed_kmh), last_active = NOW(3)`,
        [driverId, status, lat, lng, heading, speed]
      );
      await conn.execute('UPDATE driver_profiles SET availability = ?, last_connection = NOW(3) WHERE user_id = ?', [status === 'OFFLINE' ? 0 : 1, driverId]);
      // Si lleva un pedido, el cliente ve su ubicación.
      if (busy && cur[0]?.current_ride_id) {
        const rideId = String(cur[0].current_ride_id);
        await conn.execute('UPDATE rides SET driver_lat = ?, driver_lng = ? WHERE id = ? AND driver_id = ?', [lat, lng, rideId, driverId]);
        const [pr] = await conn.query<RowDataPacket[]>(
          `SELECT passenger_id, status, origin_lat, origin_lng, destination_lat, destination_lng,
                  pickup_proximity_notified_m, destination_proximity_notified_m
           FROM rides WHERE id = ?`, [rideId]
        );
        const r = pr[0];
        if (r) {
          notices.push({ userId: String(r.passenger_id), event: { type: 'ride.location', rideId, lat, lng, heading } });

          // Aviso "se está acercando" al cliente: 1 km -> 500 m -> 100 m, una vez cada uno.
          const leg: 'PICKUP' | 'DESTINATION' | null =
            r.status === 'DRIVER_ASSIGNED' || r.status === 'DRIVER_ARRIVING' ? 'PICKUP'
            : r.status === 'IN_PROGRESS' ? 'DESTINATION'
            : null;
          if (leg) {
            const target = leg === 'PICKUP'
              ? { lat: Number(r.origin_lat), lng: Number(r.origin_lng) }
              : { lat: Number(r.destination_lat), lng: Number(r.destination_lng) };
            const notifiedCol = leg === 'PICKUP' ? 'pickup_proximity_notified_m' : 'destination_proximity_notified_m';
            const alreadyNotified = r[notifiedCol] === null || r[notifiedCol] === undefined ? null : Number(r[notifiedCol]);
            const distanceM = Math.round(getGeodesicDistance(lat, lng, target.lat, target.lng) * 1000);
            const toFire = nextProximityToNotify(alreadyNotified, distanceM);
            if (toFire !== null) {
              await conn.execute(`UPDATE rides SET ${notifiedCol} = ? WHERE id = ?`, [toFire, rideId]);
              notices.push({ userId: String(r.passenger_id), event: { type: 'ride.proximity', rideId, leg, meters: toFire } });
            }
          }
        }
        // Alerta (nunca sanción) si se aleja demasiado de la ruta esperada mientras va en camino.
        await TrackingService.checkRouteDeviation(conn, rideId, driverId, lat, lng);
      }
      return { status };
    });
    notify(notices);
    return out;
  }

  /** La oferta vigente para este motorizado (o null). También empuja el despacho por si el temporizador durmió. */
  static async getCurrentOffer(driverId: string): Promise<OfferView | null> {
    await DispatchService.sweep();
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT a.id AS assignment_id, a.ride_id, a.distance_km,
              GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(3), a.expires_at)) AS secs,
              r.protected_price, r.origin_address, r.origin_lat, r.origin_lng,
              r.destination_address, r.destination_lat, r.destination_lng, r.distance_km AS trip_km, r.payment_method,
              r.order_type, u.passenger_reputation
       FROM assignments a JOIN rides r ON r.id = a.ride_id JOIN users u ON u.id = r.passenger_id
       WHERE a.driver_id = ? AND a.status = 'OFFERED' AND a.expires_at > NOW(3) AND r.status = 'SEARCHING_DRIVER'
       ORDER BY a.assigned_at DESC LIMIT 1`,
      [driverId]
    );
    const r = rows[0];
    if (!r) return null;
    // La moto nunca sale de la ciudad (lo impide la cobertura); el taxi sí puede, y se avisa antes de aceptar.
    const leaves = String(r.order_type) === 'TAXI'
      ? taxiLeavesCity(Number(r.origin_lat), Number(r.origin_lng), Number(r.destination_lat), Number(r.destination_lng))
      : { leaves: false, cityName: null };
    const tripKm = r.trip_km !== null ? Number(r.trip_km) : null;
    const outOfCityNotice = leaves.leaves
      ? `Viaje fuera de ${leaves.cityName || 'la ciudad'}${tripKm !== null ? ` (${Math.round(tripKm)} km)` : ''}: el destino es ${String(r.destination_address)}. Revisa si puedes hacerlo antes de aceptar.`
      : null;
    return {
      assignmentId: String(r.assignment_id),
      rideId: String(r.ride_id),
      expiresInSeconds: Number(r.secs),
      distanceToPickupKm: Number(r.distance_km),
      price: Number(r.protected_price),
      origin: { address: String(r.origin_address), lat: Number(r.origin_lat), lng: Number(r.origin_lng) },
      destination: { address: String(r.destination_address), lat: Number(r.destination_lat), lng: Number(r.destination_lng) },
      tripDistanceKm: r.trip_km !== null ? Number(r.trip_km) : null,
      paymentMethod: String(r.payment_method),
      passengerReputation: (r.passenger_reputation as 'BUENO' | 'REGULAR' | 'TIRANO') || 'BUENO',
      outOfCity: leaves.leaves,
      outOfCityNotice,
    };
  }
}
