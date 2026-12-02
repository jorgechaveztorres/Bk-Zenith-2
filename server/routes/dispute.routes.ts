import { Router, Request, Response } from 'express';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { DisputeService } from '../services/dispute.service';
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
    console.error('[DISPUTE] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

router.use(requireSession);

router.post('/:rideId/disputes', requireAppRole(['passenger', 'driver']), handle(async (req) => ({
  dispute: await DisputeService.file(req.params.rideId, uid(req), req.body?.category, req.body?.description, req.body?.proposedAdjustment),
}), 201));

router.get('/disputes/mine', requireAppRole(['passenger', 'driver']), handle(async (req) => ({
  disputes: await DisputeService.listMine(uid(req)),
})));

router.get('/disputes/:id', requireAppRole(['passenger', 'driver', 'admin']), handle(async (req) => ({
  dispute: await DisputeService.get(req.params.id, uid(req), isAdmin(req)),
})));

router.post('/disputes/:id/appeal', requireAppRole(['passenger', 'driver']), handle(async (req) => ({
  appeal: await DisputeService.appeal(req.params.id, uid(req), req.body?.reason),
}), 201));

router.get('/disputes/:id/appeals', requireAppRole(['passenger', 'driver', 'admin']), handle(async (req) => {
  const dispute = await DisputeService.get(req.params.id, uid(req), isAdmin(req));
  return { dispute, appeals: await DisputeService.listAppeals(req.params.id) };
}));

export default router;
