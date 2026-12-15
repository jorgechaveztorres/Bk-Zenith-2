/**
 * ZÉNITH — TAXI (autos convencionales).
 * Mismo patrón que restaurants.routes.ts: un router propio que arma el pedido y lo
 * entrega a RideService.requestRide() con orderType:'TAXI'. Todo lo demás (despacho,
 * tracking, chat, SOS, espera, wallet, push) se activa solo por rideId, sin cambios.
 */
import { Router, Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { getPool } from '../config/mysql';
import { calculateServerQuote, verifyQuoteSignature, ServerQuoteResult, taxiDistanceProblem } from '../services/pricing.service';
import { getNumberSetting } from '../services/settings.service';
import { RideService } from '../services/ride.service';
import { HttpError } from '../services/http-error';
import { coverageProblem } from '../services/geo.service';
import { ScheduledTaxiService } from '../services/scheduled-taxi.service';

const router = Router();
router.use(requireSession);

const uid = (req: Request) => (req as SessionRequest).session?.sub || '';

const handle = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[TAXI] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

const KM_PER_DEG_LAT = 111.32;

/** Pedidos TAXI esperando y autos libres cerca del recojo (para el multiplicador dinámico).
 *  Separado del cálculo de DELIVERY/FOOD: no mezcla flota de motos con la de autos. */
export const localTaxiDemandSupply = async (lat: number, lng: number): Promise<{ pendingOrders: number; availableDrivers: number }> => {
  const radiusKm = await getNumberSetting('dispatch_max_km_taxi', 8);
  const freshSeconds = await getNumberSetting('driver_fresh_seconds', 120);
  const dLat = radiusKm / KM_PER_DEG_LAT;
  const dLng = radiusKm / (KM_PER_DEG_LAT * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  const box = [lat - dLat, lat + dLat, lng - dLng, lng + dLng];
  const [demand] = await getPool().query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n FROM rides WHERE status = 'SEARCHING_DRIVER' AND order_type = 'TAXI'
     AND origin_lat BETWEEN ? AND ? AND origin_lng BETWEEN ? AND ?`, box
  );
  const [supply] = await getPool().query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n FROM drivers_online d
     JOIN driver_profiles p ON p.user_id = d.driver_id AND p.vehicle_category = 'AUTO'
     WHERE d.status = 'AVAILABLE' AND d.last_active > NOW(3) - INTERVAL ? SECOND
     AND d.lat BETWEEN ? AND ? AND d.lng BETWEEN ? AND ?`, [freshSeconds, ...box]
  );
  // +1 cuenta el pedido que se está cotizando.
  return { pendingOrders: Number(demand[0]?.n || 0) + 1, availableDrivers: Number(supply[0]?.n || 0) };
};

/**
 * POST /api/taxi/quote — precio TAXI oficial firmado por el servidor (válido 10 min).
 * Body: originLat, originLng, destLat, destLng, originAddress, destAddress
 */
router.post('/quote', handle(async (req) => {
  const b = req.body || {};
  const nums = [b.originLat, b.originLng, b.destLat, b.destLng].map(Number);
  const [oLat, oLng, dLat, dLng] = nums;
  if (nums.some((n) => !Number.isFinite(n)) || Math.abs(oLat) > 90 || Math.abs(dLat) > 90 || Math.abs(oLng) > 180 || Math.abs(dLng) > 180) {
    throw new HttpError(400, 'Ubicaciones inválidas.');
  }
  if (typeof b.originAddress !== 'string' || !b.originAddress.trim() || typeof b.destAddress !== 'string' || !b.destAddress.trim()) {
    throw new HttpError(400, 'Escribe la dirección de recojo y de destino.');
  }
  const outside = coverageProblem('TAXI', oLat, oLng, dLat, dLng);
  if (outside) throw new HttpError(400, outside);
  const { pendingOrders, availableDrivers } = await localTaxiDemandSupply(oLat, oLng);
  const quote = await calculateServerQuote({
    originLat: oLat, originLng: oLng, destLat: dLat, destLng: dLng,
    originAddress: b.originAddress.trim().slice(0, 255),
    destAddress: b.destAddress.trim().slice(0, 255),
    pendingOrders, availableDrivers,
    serviceType: 'TAXI',
  });
  if (quote.outOfCity) {
    const tooFar = await taxiDistanceProblem(quote.distance);
    if (tooFar) throw new HttpError(400, tooFar);
  }
  return { quote };
}));

/** POST /api/taxi/verify — comprueba que una cotización TAXI no fue alterada ni venció. */
router.post('/verify', handle(async (req) => {
  const quote = req.body?.quote as ServerQuoteResult | undefined;
  if (!quote) throw new HttpError(400, 'Falta la cotización.');
  const v = verifyQuoteSignature(quote);
  if (!v.valid) throw new HttpError(400, v.reason || 'Cotización inválida.');
  return { valid: true };
}));

/**
 * POST /api/taxi/request — solicita un viaje TAXI (pasajero, sin paquete que custodiar).
 * Body: { quote (del mismo /api/taxi/quote), paymentMethod, idempotencyKey }
 */
router.post('/request', requireAppRole(['passenger', 'driver']), handle(async (req) => {
  const r = await RideService.requestRide({
    quote: req.body?.quote as ServerQuoteResult,
    passengerId: uid(req),
    paymentMethod: req.body?.paymentMethod,
    idempotencyKey: req.body?.idempotencyKey,
    orderType: 'TAXI',
    addressDetails: req.body?.addressDetails,
  });
  return { ride: r.ride, otpCode: r.otpCode, idempotent: r.idempotent };
}, 201));

// --- FASE 2A: reservas TAXI programadas (T-45 asignación / T-30 aviso) ---

/** POST /api/taxi/schedule — reserva un TAXI para más adelante. Precio = máximo (nunca sube). */
router.post('/schedule', requireAppRole(['passenger']), handle(async (req) => ({
  reservation: await ScheduledTaxiService.reserve(uid(req), req.body || {}),
}), 201));

/** GET /api/taxi/schedule — mis reservas. */
router.get('/schedule', requireAppRole(['passenger']), handle(async (req) => ({
  reservations: await ScheduledTaxiService.listMine(uid(req)),
})));

/** POST /api/taxi/schedule/:id/cancel — sin costo (TAXI se cobra en efectivo al completar). */
router.post('/schedule/:id/cancel', requireAppRole(['passenger']), handle(async (req) => ({
  reservation: await ScheduledTaxiService.cancel(uid(req), req.params.id),
})));

/** POST /api/taxi/schedule/:id/reschedule — body: { scheduledAt }. Solo si quedó sin conductor. */
router.post('/schedule/:id/reschedule', requireAppRole(['passenger']), handle(async (req) => ({
  reservation: await ScheduledTaxiService.reschedule(uid(req), req.params.id, req.body?.scheduledAt),
})));

/** POST /api/taxi/schedule/:id/request-now — pide un TAXI inmediato en vez de esperar la hora reservada. */
router.post('/schedule/:id/request-now', requireAppRole(['passenger']), handle(async (req) => ({
  reservation: await ScheduledTaxiService.requestNow(uid(req), req.params.id),
})));

export default router;
