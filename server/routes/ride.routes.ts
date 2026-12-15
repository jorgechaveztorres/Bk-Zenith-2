import { Router, Request, Response } from 'express';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { RideService } from '../services/ride.service';
import { DriverService } from '../services/driver.service';
import { CancellationService } from '../services/cancellation.service';
import { ChatService } from '../services/chat.service';
import { SosService } from '../services/sos.service';
import { WaitEscalationService } from '../services/wait-escalation.service';
import { TrackingService } from '../services/tracking.service';
import { EntrepreneurService } from '../services/entrepreneur.service';
import { HttpError } from '../services/http-error';
import type { ServerQuoteResult } from '../services/pricing.service';

const router = Router();
router.use(requireSession);

const uid = (req: Request) => (req as SessionRequest).session?.sub || '';
const isAdmin = (req: Request) => (req as SessionRequest).session?.adm === true;

const handle = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[RIDES] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

// ---------------------------------------------------------------- Cliente
router.post('/request', requireAppRole(['passenger', 'driver']), handle(async (req) => {
  const r = await RideService.requestRide({
    quote: req.body?.quote as ServerQuoteResult,
    passengerId: uid(req),
    paymentMethod: req.body?.paymentMethod,
    idempotencyKey: req.body?.idempotencyKey,
    delivery: req.body?.delivery,
    isEntrepreneurDelivery: req.body?.isEntrepreneurDelivery,
    addressDetails: req.body?.addressDetails,
  });
  return { ride: r.ride, otpCode: r.otpCode, idempotent: r.idempotent };
}, 201));

// ---------------------------------------------------------------- Envío Emprendedor
router.post('/:id/entrepreneur/announce', requireAppRole(['driver']), handle(async (req) => {
  await EntrepreneurService.announcePayment(req.params.id, uid(req));
  return { ride: await RideService.getRide(req.params.id, uid(req), isAdmin(req)) };
}));

router.post('/:id/entrepreneur/confirm', requireAppRole(['passenger', 'driver']), handle(async (req) => {
  await EntrepreneurService.confirmPayment(req.params.id, uid(req));
  return { ride: await RideService.getRide(req.params.id, uid(req), isAdmin(req)) };
}));

router.get('/active', handle(async (req) => ({ ride: await RideService.getActiveRide(uid(req)) })));

router.get('/history', handle(async (req) => RideService.getHistory(
  uid(req),
  Number(req.query.page) || 1,
  Number(req.query.pageSize) || 20,
)));

// ---------------------------------------------------------------- Motorizado
router.post('/driver/presence', requireAppRole(['driver']), handle((req) => DriverService.updatePresence(uid(req), {
  lat: req.body?.lat, lng: req.body?.lng, online: req.body?.online, heading: req.body?.heading, speedKmh: req.body?.speedKmh,
})));

router.get('/driver/offer', requireAppRole(['driver']), handle(async (req) => ({ offer: await DriverService.getCurrentOffer(uid(req)) })));

router.post('/driver/offers/:assignmentId/accept', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.acceptOffer(req.params.assignmentId, uid(req)),
})));

router.post('/driver/offers/:assignmentId/reject', requireAppRole(['driver']), handle(async (req) => {
  await RideService.rejectOffer(req.params.assignmentId, uid(req));
  return {};
}));

router.post('/:rideId/status', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.updateStatus(req.params.rideId, uid(req), String(req.body?.status || '')),
})));

router.post('/:rideId/verify-otp', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.verifyOtp(req.params.rideId, uid(req), req.body?.code),
})));

router.post('/:rideId/verify-delivery-otp', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.verifyDeliveryOtp(req.params.rideId, uid(req), req.body?.code),
})));

// ---------------------------------------------------------------- Ambos
router.get('/:rideId', handle(async (req) => ({ ride: await RideService.getRide(req.params.rideId, uid(req), isAdmin(req)) })));

router.post('/:rideId/cancel', handle(async (req) => ({
  ride: await RideService.cancelRide(req.params.rideId, uid(req), req.body?.reason),
})));

/** El motorizado marca "cliente no salió" tras esperar el mínimo y subir una foto del lugar. */
router.post('/:rideId/report-no-show', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.reportNoShow(req.params.rideId, uid(req)),
})));

// Pedido ya recogido (IN_PROGRESS): no se puede cancelar directo (ver cancelRide), se
// pide revisión a soporte. Lo resuelve el panel admin (POST /admin/cancellation-requests/:id/resolve).
router.post('/:rideId/request-cancellation-review', handle(async (req) => ({
  request: await CancellationService.request(req.params.rideId, uid(req), req.body?.reason),
}), 201));

router.post('/:rideId/rate', requireAppRole(['passenger', 'driver']), handle(async (req) => ({
  ride: await RideService.rateRide(req.params.rideId, uid(req), req.body?.rating, req.body?.feedback),
})));

// ------------------------------------------------- SOS del pasajero en TAXI (Fase 2)
/** "Tengo una emergencia": termina el viaje donde esté, cobra solo lo recorrido. */
router.post('/:rideId/sos/emergency-end', requireAppRole(['passenger']), handle(async (req) => ({
  ride: await RideService.passengerEmergencyEnd(req.params.rideId, uid(req), req.body?.comment),
})));

/** "Me olvidé algo": pausa el viaje y le avisa al conductor (el aviso se manda por chat aparte). */
router.post('/:rideId/forgot-item', requireAppRole(['passenger']), handle(async (req) => ({
  ride: await RideService.requestForgotItem(req.params.rideId, uid(req)),
})));

/** El conductor acepta (regresa, +S/1.00) o rechaza (se termina el viaje ahí mismo). */
router.post('/:rideId/forgot-item/respond', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.respondForgotItem(req.params.rideId, uid(req), req.body?.accept),
})));

/** El pasajero reporta que el conductor le pidió cancelar (-20 puntos de conducta). */
router.post('/:rideId/report-pressured-cancel', requireAppRole(['passenger']), handle(async (req) =>
  RideService.reportPressuredCancel(req.params.rideId, uid(req))
, 201));

// -------------------------------------------------- SOS del conductor en TAXI (Fase 3)
/** "Avería/trasbordo": pausa el viaje y lo reasigna a otro motorizado sin perder al pasajero. */
router.post('/:rideId/sos/breakdown-transfer', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.requestBreakdownTransfer(req.params.rideId, uid(req)),
})));

/** Emergencia de salud del conductor: termina el viaje donde esté, cobra solo lo recorrido. */
router.post('/:rideId/sos/driver-medical-emergency', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.driverMedicalEmergencyEnd(req.params.rideId, uid(req), req.body?.comment),
})));

/** El pasajero se niega a pagar: termina el viaje donde esté; la deuda queda del pasajero. */
router.post('/:rideId/sos/payment-refusal', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.reportPaymentRefusal(req.params.rideId, uid(req), req.body?.comment),
})));

// ------------------------------------------- SOS del conductor en DELIVERY (Fase 4)
/** Robo o accidente que pierde/daña el paquete: no cobra nada, queda para que soporte lo revise. */
router.post('/:rideId/sos/package-incident', requireAppRole(['driver']), handle(async (req) => ({
  ride: await RideService.reportPackageIncident(req.params.rideId, uid(req), req.body?.emergencyType, req.body?.comment),
})));

// --------------------------------------------------------- Chat del pedido
router.get('/:rideId/chat/messages', requireAppRole(['passenger', 'driver']), handle(async (req) =>
  ChatService.list(req.params.rideId, uid(req), false)
));

router.post('/:rideId/chat/messages', requireAppRole(['passenger', 'driver']), handle(async (req) => ({
  message: await ChatService.send(req.params.rideId, uid(req), req.body?.message, req.body?.idempotencyKey),
}), 201));

// --------------------------------------------------------- Espera en el recojo (10 min)
router.get('/:rideId/wait-status', requireAppRole(['passenger', 'driver']), handle(async (req) =>
  WaitEscalationService.status(req.params.rideId, uid(req))
));

// --------------------------------------------- Sincronización tras reconexión
router.get('/:rideId/sync', requireAppRole(['passenger', 'driver']), handle(async (req) =>
  TrackingService.getSyncSnapshot(req.params.rideId, uid(req))
));

// --------------------------------------------------------- SOS / emergencia
router.post('/sos', requireAppRole(['passenger', 'driver']), handle(async (req) => ({
  event: await SosService.report(
    uid(req), req.body?.rideId, req.body?.emergencyType,
    req.body?.lat, req.body?.lng, req.body?.address, req.body?.comment, req.body?.idempotencyKey,
  ),
}), 201));

export default router;
