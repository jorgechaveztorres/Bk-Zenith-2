import { Router, Request, Response } from 'express';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { DestinationChangeService } from '../services/destination-change.service';
import { HttpError } from '../services/http-error';

const router = Router();
const uid = (req: Request) => (req as SessionRequest).session?.sub || '';
const isAdmin = (req: Request) => Boolean((req as SessionRequest).session?.adm);

const handle = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[DESTINATION_CHANGE] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

router.use(requireSession);

router.get('/:rideId/destination-change', requireAppRole(['passenger', 'driver']), handle(async (req) => ({
  request: await DestinationChangeService.getPendingForRide(req.params.rideId, uid(req)),
})));

router.post('/:rideId/destination-change', requireAppRole(['passenger', 'driver']), handle(async (req) => ({
  request: await DestinationChangeService.request(req.params.rideId, uid(req), req.body?.address, req.body?.lat, req.body?.lng),
}), 201));

router.post('/destination-change/:id/respond', requireAppRole(['passenger', 'driver']), handle(async (req) => ({
  request: await DestinationChangeService.respond(req.params.id, uid(req), req.body?.accept !== false),
})));

export default router;
