/**
 * ZÉNITH — DESPACHO (MySQL)
 *
 * Cómo se reparte un pedido:
 *  1. El pedido queda en SEARCHING_DRIVER.
 *  2. Se busca al motorizado DISPONIBLE más cercano al recojo, con GPS reciente,
 *     dentro de dispatch_max_km, que no haya rechazado/dejado vencer este pedido
 *     y que no tenga otra oferta abierta.
 *  3. Se le ofrece por offer_timeout_seconds (15 s).
 *  4. Si rechaza o se vence, pasa al siguiente. Si nadie acepta en
 *     search_timeout_seconds, el pedido queda EXPIRED.
 *
 * sweep() revisa ofertas vencidas y pedidos sin oferta; lo llama un temporizador
 * del servidor y también cada consulta del motorizado (por si el proceso estuvo dormido).
 */
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { getNumberSetting } from './settings.service';
import { notify, PendingNotice } from '../realtime/bus';
import { recordRideStatus } from './ride-history.service';

export interface DispatchCycleResult {
  dispatched: boolean;
  rideId: string;
  status: 'OFFERED' | 'NO_DRIVERS' | 'EXPIRED' | 'NOT_SEARCHING';
  assignedDriverId?: string;
  attemptNumber?: number;
}

const KM_PER_DEG_LAT = 111.32;

const logDispatch = async (
  conn: PoolConnection,
  rideId: string,
  event: string,
  details: string,
  extra: { driverId?: string; assignmentId?: string; attempt?: number; distanceKm?: number } = {}
) => {
  await conn.execute(
    `INSERT INTO dispatch_logs (ride_id, driver_id, assignment_id, event, attempt_number, distance_km, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [rideId, extra.driverId ?? null, extra.assignmentId ?? null, event, extra.attempt ?? null, extra.distanceKm ?? null, details.slice(0, 500)]
  );
};

export class DispatchService {
  /** Intenta ofrecer el pedido al siguiente motorizado. Seguro de llamar varias veces. */
  static async runDispatchCycle(rideId: string): Promise<DispatchCycleResult> {
    const offerSeconds = await getNumberSetting('offer_timeout_seconds', 15);
    const maxKmDelivery = await getNumberSetting('dispatch_max_km', 6);
    const maxKmTaxi = await getNumberSetting('dispatch_max_km_taxi', 8);
    const freshSeconds = await getNumberSetting('driver_fresh_seconds', 120);
    const debtLimit = await getNumberSetting('wallet_debt_limit', 2);

    const notices: PendingNotice[] = [];
    const result = await withTransaction(async (conn): Promise<DispatchCycleResult> => {
      notices.length = 0; // si la transacción se reintenta, no duplicar avisos
      const [rides] = await conn.query<RowDataPacket[]>(
        `SELECT id, status, passenger_id, origin_lat, origin_lng, order_type, paused_reason, transfer_leg1_fare,
                search_expires_at <= NOW(3) AS search_over
         FROM rides WHERE id = ? FOR UPDATE`,
        [rideId]
      );
      const ride = rides[0];
      if (!ride || ride.status !== 'SEARCHING_DRIVER') {
        return { dispatched: false, rideId, status: 'NOT_SEARCHING' };
      }

      // Flota exigida según el tipo de pedido: TAXI solo a conductores de AUTO,
      // DELIVERY/FOOD solo a motorizados (MOTO). Nunca se cruzan.
      const requiredVehicle: 'MOTO' | 'AUTO' = ride.order_type === 'TAXI' ? 'AUTO' : 'MOTO';
      const maxKm = requiredVehicle === 'AUTO' ? maxKmTaxi : maxKmDelivery;

      // TAXI: si a un conductor AUTO ya aprobado se le venció el SOAT o la revisión
      // técnica, queda SUSPENDED automáticamente (no entra a despacho). No afecta MOTO.
      if (requiredVehicle === 'AUTO') {
        await conn.execute(
          `UPDATE driver_profiles p JOIN driver_taxi_checklist c ON c.user_id = p.user_id
           SET p.status = 'SUSPENDED', p.rejection_reason = 'Documento TAXI vencido (SOAT o revisión técnica).'
           WHERE p.vehicle_category = 'AUTO' AND p.status = 'APPROVED'
             AND ((c.soat_expiry IS NOT NULL AND c.soat_expiry < CURDATE())
               OR (c.technical_review_expiry IS NOT NULL AND c.technical_review_expiry < CURDATE()))`
        );
      }

      // Vencer la oferta abierta si ya pasó su tiempo; si sigue vigente, no hacer nada.
      const [open] = await conn.query<RowDataPacket[]>(
        `SELECT id, driver_id, attempt_number, expires_at > NOW(3) AS alive
         FROM assignments WHERE ride_id = ? AND status = 'OFFERED' FOR UPDATE`,
        [rideId]
      );
      for (const a of open) {
        if (Number(a.alive)) {
          return { dispatched: true, rideId, status: 'OFFERED', assignedDriverId: String(a.driver_id), attemptNumber: Number(a.attempt_number) };
        }
        await conn.execute(`UPDATE assignments SET status = 'EXPIRED', responded_at = NOW(3) WHERE id = ?`, [a.id]);
        notices.push({ userId: String(a.driver_id), event: { type: 'offer.closed', assignmentId: String(a.id), reason: 'EXPIRED' } });
        await logDispatch(conn, rideId, 'ASSIGNMENT_EXPIRED', 'El motorizado no respondió a tiempo.', { driverId: String(a.driver_id), assignmentId: String(a.id) });
      }

      if (Number(ride.search_over)) {
        // Caso especial: este pedido no es una búsqueda nueva, es un trasbordo por
        // avería (Fase 3 SOS conductor) — nadie lo tomó a tiempo, así que no puede
        // quedar EXPIRED (eso es gratis). Se cierra como ENDED_EARLY cobrando solo
        // lo que ya se le cobró/pagó al primer motorizado (transfer_leg1_fare).
        if (String(ride.paused_reason) === 'BREAKDOWN_TRANSFER') {
          const leg1Fare = Number(ride.transfer_leg1_fare || 0);
          await conn.execute(
            `UPDATE rides SET status = 'ENDED_EARLY', end_reason = 'BREAKDOWN_NO_TRANSFER',
               paused_at = NULL, paused_reason = NULL, protected_price = ?, extra_stop_fee = 0,
               solicitude_status = 'COMPLETED', completed_at = NOW(3) WHERE id = ?`,
            [leg1Fare, rideId]
          );
          await recordRideStatus(conn, rideId, String(ride.status), 'ENDED_EARLY', 'system', null, 'BREAKDOWN_NO_TRANSFER');
          await conn.execute(
            `INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result)
             VALUES (?, 'SYSTEM', 'system', 'RIDE_ENDED_BREAKDOWN_NO_TRANSFER', 'OK')`,
            [rideId]
          );
          await conn.execute(
            `INSERT INTO chat_messages (ride_id, sender_id, sender_name, sender_role, message)
             VALUES (?, 'system', 'ZÉNITH', 'SYSTEM', 'No encontramos otro motorizado a tiempo. Tu viaje quedó cerrado cobrando solo lo ya recorrido; lo sentimos mucho.')`,
            [rideId]
          );
          await logDispatch(conn, rideId, 'SEARCH_EXPIRED', 'Trasbordo por avería sin motorizado disponible; viaje cerrado prorrateado.');
          notices.push({ userId: String(ride.passenger_id), event: { type: 'ride', rideId, status: 'ENDED_EARLY' } });
          return { dispatched: false, rideId, status: 'EXPIRED' };
        }
        await conn.execute(`UPDATE rides SET status = 'EXPIRED', solicitude_status = 'CLOSED' WHERE id = ?`, [rideId]);
        await recordRideStatus(conn, rideId, String(ride.status), 'EXPIRED', 'system', null, 'SEARCH_TIMEOUT');
        await logDispatch(conn, rideId, 'SEARCH_EXPIRED', 'Nadie aceptó el pedido dentro del tiempo de búsqueda.');
        notices.push({ userId: String(ride.passenger_id), event: { type: 'ride', rideId, status: 'EXPIRED' } });
        return { dispatched: false, rideId, status: 'EXPIRED' };
      }

      const [cnt] = await conn.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM assignments WHERE ride_id = ?', [rideId]);
      const attempt = Number(cnt[0]?.n || 0) + 1;

      // Candidatos: caja geográfica para usar índice + distancia real (Haversine) en SQL.
      const lat = Number(ride.origin_lat);
      const lng = Number(ride.origin_lng);
      const dLat = maxKm / KM_PER_DEG_LAT;
      const dLng = maxKm / (KM_PER_DEG_LAT * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
      // TAXI exige además el checklist documental completo y vigente (migración 020);
      // DELIVERY/MOTO no se toca: su consulta queda exactamente igual que antes.
      const taxiChecklistJoin = requiredVehicle === 'AUTO'
        ? `JOIN driver_taxi_checklist c ON c.user_id = p.user_id
             AND c.dni_number IS NOT NULL AND c.dni_photo_path IS NOT NULL
             AND c.license_category IN ('A-IIA','A-IIB','A-IIIA','A-IIIB','A-IIIC')
             AND c.soat_expiry IS NOT NULL AND c.soat_expiry >= CURDATE() AND c.soat_photo_path IS NOT NULL
             AND c.technical_review_expiry IS NOT NULL AND c.technical_review_expiry >= CURDATE() AND c.technical_review_photo_path IS NOT NULL
             AND c.tuc_number IS NOT NULL AND c.tuc_photo_path IS NOT NULL
             AND c.vehicle_front_photo_path IS NOT NULL AND c.vehicle_side_photo_path IS NOT NULL
             AND c.vehicle_plate_photo_path IS NOT NULL AND c.face_photo_path IS NOT NULL`
        : '';
      const [cands] = await conn.query<RowDataPacket[]>(
        `SELECT d.driver_id, u.full_name,
                6371 * 2 * ASIN(SQRT(POW(SIN(RADIANS(d.lat - ?) / 2), 2) +
                  COS(RADIANS(?)) * COS(RADIANS(d.lat)) * POW(SIN(RADIANS(d.lng - ?) / 2), 2))) AS km
         FROM drivers_online d
         JOIN users u ON u.id = d.driver_id AND u.is_blocked = 0
         JOIN driver_profiles p ON p.user_id = d.driver_id AND p.status = 'APPROVED'
              AND (p.suspended_until IS NULL OR p.suspended_until < NOW(3))
              AND p.vehicle_category = ?
         ${taxiChecklistJoin}
         WHERE d.status = 'AVAILABLE'
           AND d.last_active > NOW(3) - INTERVAL ? SECOND
           AND d.lat BETWEEN ? AND ? AND d.lng BETWEEN ? AND ?
           AND d.driver_id <> ?  -- nunca ofrecerle a un motorizado su propio pedido (ganaba puntos por entregarse a sí mismo)
           AND d.driver_id NOT IN (SELECT a.driver_id FROM assignments a WHERE a.ride_id = ?)
           AND NOT EXISTS (SELECT 1 FROM assignments o WHERE o.driver_id = d.driver_id
                           AND o.status = 'OFFERED' AND o.expires_at > NOW(3))
           AND NOT EXISTS (SELECT 1 FROM wallets w WHERE w.driver_id = d.driver_id AND w.cash_debt > ?)
         HAVING km <= ?
         ORDER BY km ASC
         LIMIT 5`,
        [lat, lat, lng, requiredVehicle, freshSeconds, lat - dLat, lat + dLat, lng - dLng, lng + dLng, String(ride.passenger_id), rideId, debtLimit, maxKm]
      );
      // Con varios pedidos a la vez, dos despachos podían elegir al mismo motorizado (la consulta de arriba
      // no ve la oferta que el otro aún no confirma) y le llegaban dos ofertas juntas. Ahora se bloquea la
      // fila del motorizado y se vuelve a mirar si ya tiene una oferta viva; si la tiene, se pasa al siguiente.
      let best: RowDataPacket | undefined;
      for (const cand of cands) {
        const [lock] = await conn.query<RowDataPacket[]>(
          `SELECT driver_id FROM drivers_online WHERE driver_id = ? AND status = 'AVAILABLE' FOR UPDATE`, [cand.driver_id]
        );
        if (!lock[0]) continue;
        const [live] = await conn.query<RowDataPacket[]>(
          `SELECT 1 FROM assignments WHERE driver_id = ? AND status = 'OFFERED' AND expires_at > NOW(3) LIMIT 1`, [cand.driver_id]
        );
        if (live[0]) continue;
        best = cand;
        break;
      }
      if (!best) {
        await logDispatch(conn, rideId, 'NO_DRIVERS_AVAILABLE', 'No hay motorizados disponibles cerca.', { attempt });
        return { dispatched: false, rideId, status: 'NO_DRIVERS', attemptNumber: attempt };
      }

      const assignmentId = `ASG_${rideId}_${attempt}`;
      const km = Number(Number(best.km).toFixed(3));
      await conn.execute(
        `INSERT INTO assignments (id, ride_id, driver_id, driver_name, distance_km, attempt_number, status, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 'OFFERED', NOW(3) + INTERVAL ? SECOND)`,
        [assignmentId, rideId, best.driver_id, best.full_name, km, attempt, offerSeconds]
      );
      await logDispatch(conn, rideId, 'ASSIGNMENT_OFFERED', `Ofrecido a motorizado a ${km.toFixed(2)} km`, {
        driverId: String(best.driver_id), assignmentId, attempt, distanceKm: km,
      });
      notices.push({ userId: String(best.driver_id), event: { type: 'offer', rideId, assignmentId } });
      return { dispatched: true, rideId, status: 'OFFERED', assignedDriverId: String(best.driver_id), attemptNumber: attempt };
    }, { isolation: 'READ COMMITTED' }); // para que la revisión de arriba vea ofertas recién confirmadas por otro despacho
    notify(notices);
    return result;
  }

  /** Revisa todos los pedidos que buscan motorizado y sin oferta vigente. */
  static async sweep(): Promise<number> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT r.id FROM rides r
       WHERE r.status = 'SEARCHING_DRIVER'
         AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.ride_id = r.id
                         AND a.status = 'OFFERED' AND a.expires_at > NOW(3))
       ORDER BY r.created_at ASC LIMIT 50`
    );
    for (const r of rows) {
      try {
        await DispatchService.runDispatchCycle(String(r.id));
      } catch (err) {
        console.error('[DISPATCH] Error en barrido:', (err as Error).message);
      }
    }
    return rows.length;
  }

  private static timer: NodeJS.Timeout | null = null;

  /** Barrido automático cada pocos segundos (se activa al arrancar el servidor). */
  static startSweeper(intervalMs = 4000) {
    if (DispatchService.timer) return;
    let running = false;
    DispatchService.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await DispatchService.sweep();
      } catch (err) {
        console.error('[DISPATCH] Barrido falló:', (err as Error).message);
      } finally {
        running = false;
      }
    }, intervalMs);
    DispatchService.timer.unref();
  }

  static stopSweeper() {
    if (DispatchService.timer) clearInterval(DispatchService.timer);
    DispatchService.timer = null;
  }
}
