import { Router, Request, Response } from 'express';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { AdminService, DriverReviewStatus, VehicleCategory } from '../services/admin.service';
import { CancellationService, CancellationRequestStatus } from '../services/cancellation.service';
import { ChatService } from '../services/chat.service';
import { SosService } from '../services/sos.service';
import { WaitEscalationService } from '../services/wait-escalation.service';
import { DestinationChangeService } from '../services/destination-change.service';
import { DisputeService } from '../services/dispute.service';
import { TrackingService } from '../services/tracking.service';
import { TipService } from '../services/tip.service';
import { DriverRewardsService } from '../services/driver-rewards.service';
import { HttpError } from '../services/http-error';

const router = Router();
router.use(requireSession);
router.use(requireAppRole(['admin']));

const uid = (req: Request) => (req as SessionRequest).session?.sub || '';

const handle = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[ADMIN] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

const VALID_STATUS: DriverReviewStatus[] = ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED'];

const VALID_VEHICLE: VehicleCategory[] = ['MOTO', 'AUTO'];

router.get('/drivers', handle(async (req) => {
  const status = typeof req.query.status === 'string' && VALID_STATUS.includes(req.query.status as DriverReviewStatus)
    ? (req.query.status as DriverReviewStatus) : undefined;
  const vehicleCategory = typeof req.query.vehicleCategory === 'string' && VALID_VEHICLE.includes(req.query.vehicleCategory as VehicleCategory)
    ? (req.query.vehicleCategory as VehicleCategory) : undefined;
  return { drivers: await AdminService.listDrivers(status, vehicleCategory) };
}));

router.post('/drivers/:id/approve', handle(async (req) => ({
  driver: await AdminService.approve(req.params.id, uid(req)),
})));

router.post('/drivers/:id/reject', handle(async (req) => ({
  driver: await AdminService.reject(req.params.id, uid(req), String(req.body?.reason || '')),
})));

/** Depósito del lunes: liquida las propinas en custodia acumuladas del motorizado. */
router.post('/tips/:driverId/settle-custody', handle(async (req) => ({
  amount: await TipService.settleCustodyTips(req.params.driverId, uid(req)),
})));

/** Canjes de la escalera de recompensas pendientes de entregar. */
router.get('/driver-rewards/pending', handle(async () => ({
  redemptions: await DriverRewardsService.listPendingRedemptions(),
})));

/** Marca un canje como entregado (bandana, guantes, gorra, aceite, mantenimiento, kit). */
router.post('/driver-rewards/:redemptionId/deliver', handle(async (req) => ({
  redemption: await DriverRewardsService.markDelivered(req.params.redemptionId, uid(req)),
})));

const VALID_CX_STATUS: CancellationRequestStatus[] = ['PENDING', 'RESOLVED_CONTINUE', 'RESOLVED_CANCELLED', 'RESOLVED_OTHER'];

router.get('/cancellation-requests', handle(async (req) => {
  const status = typeof req.query.status === 'string' && VALID_CX_STATUS.includes(req.query.status as CancellationRequestStatus)
    ? (req.query.status as CancellationRequestStatus) : undefined;
  return { requests: await CancellationService.list(status) };
}));

router.post('/cancellation-requests/:id/resolve', handle(async (req) => ({
  request: await CancellationService.resolve(req.params.id, uid(req), req.body?.resolution, req.body?.note),
})));

// --------------------------------------------------- Chat (lectura de soporte)
router.get('/rides/:rideId/chat-messages', handle(async (req) =>
  ChatService.list(req.params.rideId, uid(req), true)
));

// --------------------------------------------------- SOS / emergencias
router.get('/sos-events', handle(async (req) => {
  const resolved = req.query.status === 'RESOLVED' ? true : req.query.status === 'PENDING' ? false : undefined;
  return { events: await SosService.list(resolved) };
}));

router.post('/sos-events/:id/resolve', handle(async (req) => ({
  event: await SosService.resolve(req.params.id, uid(req), req.body?.note),
})));

// --------------------------------------------------- Escalamientos por espera (10 min)
router.get('/wait-escalations', handle(async (req) => {
  const status = req.query.status === 'RESOLVED' ? 'RESOLVED' : req.query.status === 'PENDING' ? 'PENDING' : undefined;
  return { escalations: await WaitEscalationService.list(status) };
}));

router.post('/wait-escalations/:id/resolve', handle(async (req) => ({
  escalation: await WaitEscalationService.resolve(req.params.id, uid(req), req.body?.note),
})));

// --------------------------------------------- Cambios de destino escalados
router.get('/destination-changes', handle(async () => ({
  requests: await DestinationChangeService.listEscalated(),
})));

router.post('/destination-changes/:id/resolve', handle(async (req) => ({
  request: await DestinationChangeService.resolveEscalated(req.params.id, uid(req), req.body?.note),
})));

// --------------------------------------------------------------- Disputas
router.get('/disputes', handle(async (req) => ({
  disputes: await DisputeService.listForAdmin(req.query.status as string | undefined),
})));

router.get('/disputes/:id/investigation', handle(async (req) => ({
  investigation: await DisputeService.investigate(req.params.id),
})));

router.post('/disputes/:id/decide', handle(async (req) => ({
  dispute: await DisputeService.decide(req.params.id, uid(req), req.body?.decision),
})));

router.post('/disputes/appeals/:appealId/decide', handle(async (req) => ({
  appeal: await DisputeService.decideAppeal(req.params.appealId, uid(req), req.body?.decision),
})));

// ------------------------------------------------- Alertas de desvío de ruta
router.get('/route-deviations', handle(async () => ({
  alerts: await TrackingService.listOpenForAdmin(),
})));

router.post('/route-deviations/:id/acknowledge', handle(async (req) => ({
  alert: await TrackingService.acknowledge(req.params.id, uid(req), req.body?.note),
})));

export default router;
