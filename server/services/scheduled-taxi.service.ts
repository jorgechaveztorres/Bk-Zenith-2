/**
 * ZÉNITH — FASE 2A: viajes TAXI programados.
 *
 * No duplica motores: a T-45 (45 min antes de la hora reservada) genera una
 * cotización TAXI real y llama a RideService.requestRide() exactamente como lo
 * hace /api/taxi/request — el pedido resultante entra al MISMO ciclo de
 * despacho/ofertas de siempre (dispatch.service.ts), con el MISMO filtro
 * TAXI+AUTO+APPROVED+checklist. El conductor nunca se muestra al pasajero
 * hasta que una oferta es aceptada de verdad (igual que cualquier pedido).
 *
 * El precio mostrado al reservar es el MÁXIMO posible (tarifa base × el tope
 * de surge de 1.30, el mismo que ya usa pricing.service.ts): como la tarifa
 * real al confirmar usa la misma fórmula con un multiplicador que nunca pasa
 * de 1.30, el cobro real jamás puede superar ese máximo.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { calculateServerQuote, calculateTaxiFare, taxiDistanceProblem, isTaxiDynamicEnabled } from './pricing.service';
import { getRouteProvider } from './routes.service';
import { coverageProblem, taxiLeavesCity } from './geo.service';
import { RideService } from './ride.service';
import { localTaxiDemandSupply } from '../routes/taxi.routes';
import { notify } from '../realtime/bus';

const MIN_LEAD_MINUTES = 50; // debe alcanzar el intento de T-45 antes de la hora reservada
const MAX_SURGE_MULTIPLIER = 1.30; // igual al tope de getMultiplierFromPressure() en pricing.service.ts
const MAX_ACTIVE_RESERVATIONS = 2;

export interface ReserveTaxiInput {
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  originAddress: string;
  destAddress: string;
  scheduledAt: string; // ISO
}

export interface ScheduledRideView {
  id: string;
  status: 'pending' | 'active' | 'cancelled' | 'no_driver';
  scheduledAt: string;
  maxPrice: number;
  rideId: string | null;
  originAddress: string;
  destAddress: string;
}

const toView = (r: RowDataPacket): ScheduledRideView => {
  const origin = typeof r.origin === 'string' ? JSON.parse(r.origin) : r.origin;
  const destination = typeof r.destination === 'string' ? JSON.parse(r.destination) : r.destination;
  return {
    id: String(r.id),
    status: r.status,
    scheduledAt: new Date(r.scheduled_at).toISOString(),
    maxPrice: Number(r.price),
    rideId: r.ride_id ?? null,
    originAddress: origin?.address ?? '',
    destAddress: destination?.address ?? '',
  };
};

export class ScheduledTaxiService {
  static async reserve(passengerId: string, input: ReserveTaxiInput): Promise<ScheduledRideView> {
    const scheduledAt = new Date(input.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) throw new HttpError(400, 'Fecha/hora inválida.');
    if (scheduledAt.getTime() < Date.now() + MIN_LEAD_MINUTES * 60 * 1000) {
      throw new HttpError(400, `La reserva debe hacerse con al menos ${MIN_LEAD_MINUTES} minutos de anticipación.`);
    }
    // Llegan del celular: pueden venir como texto o fuera de rango (latitud 999). Se validan antes de usarlas.
    const nums = [input.originLat, input.originLng, input.destLat, input.destLng].map(Number);
    const [oLat, oLng, dLat, dLng] = nums;
    if (nums.some((n) => !Number.isFinite(n)) || Math.abs(oLat) > 90 || Math.abs(dLat) > 90 || Math.abs(oLng) > 180 || Math.abs(dLng) > 180) {
      throw new HttpError(400, 'Ubicaciones inválidas.');
    }
    input = { ...input, originLat: oLat, originLng: oLng, destLat: dLat, destLng: dLng };
    if (typeof input.originAddress !== 'string' || typeof input.destAddress !== 'string') {
      throw new HttpError(400, 'Escribe la dirección de recojo y de destino.');
    }
    const outside = coverageProblem('TAXI', input.originLat, input.originLng, input.destLat, input.destLng);
    if (outside) throw new HttpError(400, outside);
    if (!input.originAddress?.trim() || !input.destAddress?.trim()) {
      throw new HttpError(400, 'Escribe la dirección de recojo y de destino.');
    }

    const pool = getPool();
    const [cnt] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM scheduled_rides WHERE passenger_id = ? AND status IN ('pending','active')`,
      [passengerId]
    );
    if (Number(cnt[0]?.n || 0) >= MAX_ACTIVE_RESERVATIONS) {
      throw new HttpError(409, `Ya tienes ${MAX_ACTIVE_RESERVATIONS} reservas activas. Cancela una para crear otra.`);
    }

    // Precio MÁXIMO: misma tarifa TAXI, con el multiplicador tope (nunca baja la tarifa, nunca la sube luego).
    const route = await getRouteProvider().computeRoute(
      { lat: input.originLat, lng: input.originLng },
      { lat: input.destLat, lng: input.destLng }
    );
    const leaves = taxiLeavesCity(input.originLat, input.originLng, input.destLat, input.destLng).leaves;
    if (leaves) {
      const tooFar = await taxiDistanceProblem(route.distanceKm);
      if (tooFar) throw new HttpError(400, tooFar);
    }
    const baseFare = await calculateTaxiFare(route.distanceKm, route.durationMinutes, leaves);
    // Con el dinámico del taxi apagado (taxi_dynamic_enabled = 0) el precio no sube: el máximo es la tarifa base.
    const surgeCap = (await isTaxiDynamicEnabled()) ? MAX_SURGE_MULTIPLIER : 1.00;
    const maxPrice = Number((baseFare * surgeCap).toFixed(2));

    const id = `sched_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    await pool.execute(
      `INSERT INTO scheduled_rides (id, passenger_id, order_type, origin, destination, price, scheduled_at, status)
       VALUES (?, ?, 'TAXI', ?, ?, ?, ?, 'pending')`,
      [
        id, passengerId,
        JSON.stringify({ lat: input.originLat, lng: input.originLng, address: input.originAddress.trim().slice(0, 255) }),
        JSON.stringify({ lat: input.destLat, lng: input.destLng, address: input.destAddress.trim().slice(0, 255) }),
        maxPrice, scheduledAt,
      ]
    );
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ?', [id]);
    return toView(rows[0]);
  }

  static async listMine(passengerId: string): Promise<ScheduledRideView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM scheduled_rides WHERE passenger_id = ? ORDER BY scheduled_at DESC LIMIT 50`, [passengerId]
    );
    return rows.map(toView);
  }

  static async cancel(passengerId: string, id: string): Promise<ScheduledRideView> {
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ? AND passenger_id = ?', [id, passengerId]);
    const row = rows[0];
    if (!row) throw new HttpError(404, 'Reserva no encontrada.');
    if (row.status === 'cancelled') return toView(row);
    if (row.status === 'active' && row.ride_id) {
      // Sin costo: aún no hay cobro posible en una reserva (TAXI se paga en efectivo al completar).
      try { await RideService.cancelRide(String(row.ride_id), passengerId, 'Reserva cancelada por el pasajero'); } catch { /* si ya avanzó, se deja como está */ }
    }
    await pool.execute(`UPDATE scheduled_rides SET status = 'cancelled' WHERE id = ?`, [id]);
    const [after] = await pool.query<RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ?', [id]);
    return toView(after[0]);
  }

  static async reschedule(passengerId: string, id: string, newScheduledAt: string): Promise<ScheduledRideView> {
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ? AND passenger_id = ?', [id, passengerId]);
    const row = rows[0];
    if (!row) throw new HttpError(404, 'Reserva no encontrada.');
    if (row.status !== 'no_driver' && row.status !== 'pending') throw new HttpError(400, 'Esta reserva ya no se puede reprogramar.');
    const at = new Date(newScheduledAt);
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + MIN_LEAD_MINUTES * 60 * 1000) {
      throw new HttpError(400, `La nueva hora debe tener al menos ${MIN_LEAD_MINUTES} minutos de anticipación.`);
    }
    await pool.execute(
      `UPDATE scheduled_rides SET scheduled_at = ?, status = 'pending', ride_id = NULL, assign_attempted_at = NULL, notified_no_driver_at = NULL WHERE id = ?`,
      [at, id]
    );
    const [after] = await pool.query<RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ?', [id]);
    return toView(after[0]);
  }

  /** "Pedir inmediato": intenta ahora mismo, sin esperar la ventana T-45. */
  static async requestNow(passengerId: string, id: string): Promise<ScheduledRideView> {
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ? AND passenger_id = ?', [id, passengerId]);
    const row = rows[0];
    if (!row) throw new HttpError(404, 'Reserva no encontrada.');
    if (row.status === 'active' || row.status === 'cancelled') throw new HttpError(400, 'Esta reserva no se puede pedir ahora.');
    await ScheduledTaxiService.attemptOne(row);
    const [after] = await pool.query<RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ?', [id]);
    return toView(after[0]);
  }

  /** Intenta crear el pedido TAXI real para una reserva (mismo flujo que /api/taxi/request). */
  private static async attemptOne(row: RowDataPacket): Promise<void> {
    const pool = getPool();
    const origin = typeof row.origin === 'string' ? JSON.parse(row.origin) : row.origin;
    const destination = typeof row.destination === 'string' ? JSON.parse(row.destination) : row.destination;
    try {
      const { pendingOrders, availableDrivers } = await localTaxiDemandSupply(origin.lat, origin.lng);
      const quote = await calculateServerQuote({
        originLat: origin.lat, originLng: origin.lng, destLat: destination.lat, destLng: destination.lng,
        originAddress: origin.address, destAddress: destination.address,
        pendingOrders, availableDrivers, serviceType: 'TAXI',
      });
      // Nunca sube sobre el máximo mostrado al reservar (en la práctica nunca ocurre: ver cabecera del archivo).
      if (quote.totalFare > Number(row.price)) quote.totalFare = Number(row.price);
      const result = await RideService.requestRide({
        quote, passengerId: String(row.passenger_id), paymentMethod: 'cash',
        idempotencyKey: `sched-${row.id}`, orderType: 'TAXI',
      });
      await pool.execute(
        `UPDATE scheduled_rides SET ride_id = ?, assign_attempted_at = NOW(3) WHERE id = ?`,
        [result.ride.id, row.id]
      );
    } catch (err) {
      // No se pudo ni crear el pedido (p.ej. el pasajero ya tiene otro activo): se deja para el aviso de T-30.
      await pool.execute(`UPDATE scheduled_rides SET assign_attempted_at = NOW(3) WHERE id = ?`, [row.id]);
      console.error('[SCHEDULED_TAXI] No se pudo intentar la asignación:', (err as Error).message);
    }
  }

  /** Barrido periódico: intento a T-45, confirmación/alerta a T-30. Seguro de llamar varias veces. */
  static async sweep(): Promise<void> {
    const pool = getPool();

    // 1) T-45: primer intento de asignación (una sola vez por reserva).
    const [toAttempt] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM scheduled_rides WHERE status = 'pending' AND assign_attempted_at IS NULL
         AND scheduled_at <= NOW(3) + INTERVAL 45 MINUTE`
    );
    for (const row of toAttempt) {
      await ScheduledTaxiService.attemptOne(row);
    }

    // 2) Confirmar como "active" en cuanto el pedido real ya tenga conductor aceptado.
    await pool.execute(
      `UPDATE scheduled_rides s JOIN rides r ON r.id = s.ride_id
       SET s.status = 'active'
       WHERE s.status = 'pending' AND s.ride_id IS NOT NULL
         AND r.status IN ('DRIVER_ASSIGNED','DRIVER_ARRIVING','WAITING_FOR_OTP','IN_PROGRESS','COMPLETED')`
    );

    // 3) T-30: si sigue sin conductor real, avisar "No pudimos asignar" y dejar la reserva en no_driver.
    const [toNotify] = await pool.query<RowDataPacket[]>(
      `SELECT s.id, s.passenger_id, s.ride_id, r.status AS ride_status
       FROM scheduled_rides s LEFT JOIN rides r ON r.id = s.ride_id
       WHERE s.status = 'pending' AND s.assign_attempted_at IS NOT NULL AND s.notified_no_driver_at IS NULL
         AND s.scheduled_at <= NOW(3) + INTERVAL 30 MINUTE
         AND (s.ride_id IS NULL OR r.status NOT IN ('DRIVER_ASSIGNED','DRIVER_ARRIVING','WAITING_FOR_OTP','IN_PROGRESS','COMPLETED'))`
    );
    for (const row of toNotify) {
      await pool.execute(`UPDATE scheduled_rides SET status = 'no_driver', notified_no_driver_at = NOW(3) WHERE id = ?`, [row.id]);
      notify([{ userId: String(row.passenger_id), event: { type: 'scheduled_no_driver', scheduledRideId: String(row.id) } }]);
    }
  }

  private static timer: NodeJS.Timeout | null = null;

  /** Barrido automático (se activa al arrancar el servidor), igual patrón que DispatchService.startSweeper. */
  static startSweeper(intervalMs = 60000) {
    if (ScheduledTaxiService.timer) return;
    let running = false;
    ScheduledTaxiService.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await ScheduledTaxiService.sweep();
      } catch (err) {
        console.error('[SCHEDULED_TAXI] Barrido falló:', (err as Error).message);
      } finally {
        running = false;
      }
    }, intervalMs);
    ScheduledTaxiService.timer.unref();
  }

  static stopSweeper() {
    if (ScheduledTaxiService.timer) clearInterval(ScheduledTaxiService.timer);
    ScheduledTaxiService.timer = null;
  }
}
