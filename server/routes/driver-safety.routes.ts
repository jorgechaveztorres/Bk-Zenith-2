import { Router, Request, Response } from 'express';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { DriverSafetyService, IncidentStatus } from '../services/driver-safety.service';
import { HttpError } from '../services/http-error';

const router = Router();
const uid = (req: Request) => (req as SessionRequest).session?.sub || '';

const handle = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[DRIVER_SAFETY] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

router.use(requireSession);

/** Un cliente denuncia a un motorizado (opcionalmente ligado a un pedido). */
router.post('/incidents', requireAppRole(['passenger']), handle(async (req) => ({
  incident: await DriverSafetyService.fileIncident(uid(req), 'SOLICITANTE', req.body?.driverId, req.body?.category, req.body?.description, req.body?.rideId),
}), 201));

/** El motorizado ve su propio historial y responde (derecho de respuesta). */
router.get('/incidents/mine', requireAppRole(['driver']), handle(async (req) => ({
  incidents: await DriverSafetyService.listForDriver(uid(req)),
})));

router.post('/incidents/:id/respond', requireAppRole(['driver']), handle(async (req) => ({
  incident: await DriverSafetyService.respond(req.params.id, uid(req), req.body?.response),
})));

/** ---- Soporte / admin ---- */
router.get('/admin/incidents', requireAppRole(['admin']), handle(async (req) => ({
  incidents: await DriverSafetyService.list(req.query.status as IncidentStatus | undefined),
})));

router.get('/admin/drivers/:driverId/incidents', requireAppRole(['admin']), handle(async (req) => ({
  incidents: await DriverSafetyService.listForDriver(req.params.driverId),
})));

router.get('/admin/drivers/:driverId/restrictions', requireAppRole(['admin']), handle(async (req) => ({
  restrictions: await DriverSafetyService.listRestrictions(req.params.driverId),
})));

/** SOS pasajero en TAXI (Fase 2): reportes "me pidió cancelar" y puntos de conducta. */
router.get('/admin/drivers/:driverId/pressured-cancel-reports', requireAppRole(['admin']), handle(async (req) =>
  DriverSafetyService.pressuredCancelReports(req.params.driverId)
));

router.post('/admin/incidents/:id/decide', requireAppRole(['admin']), handle(async (req) => ({
  incident: await DriverSafetyService.decide(req.params.id, uid(req), req.body?.decision, req.body?.note, req.body?.action),
})));

router.post('/admin/drivers/:driverId/restrict', requireAppRole(['admin']), handle(async (req) => ({
  restriction: await DriverSafetyService.applyRestriction(req.params.driverId, uid(req), req.body?.hours, req.body?.reason),
}), 201));

router.post('/admin/restrictions/:id/extend', requireAppRole(['admin']), handle(async (req) => ({
  restriction: await DriverSafetyService.extendRestriction(req.params.id, uid(req), req.body?.extraHours, req.body?.reason),
})));

router.post('/admin/restrictions/:id/lift', requireAppRole(['admin']), handle(async (req) => ({
  restriction: await DriverSafetyService.liftRestriction(req.params.id, uid(req)),
})));

router.post('/admin/drivers/:driverId/suspend', requireAppRole(['admin']), handle(async (req) => {
  await DriverSafetyService.suspend(req.params.driverId, uid(req), req.body?.reason);
  return {};
}));

router.post('/admin/drivers/:driverId/lift-suspension', requireAppRole(['admin']), handle(async (req) => {
  await DriverSafetyService.liftSuspension(req.params.driverId, uid(req));
  return {};
}));

router.post('/admin/drivers/:driverId/expel', requireAppRole(['admin']), handle(async (req) => {
  await DriverSafetyService.expel(req.params.driverId, uid(req), req.body?.reason);
  return {};
}));

export default router;
