import { Router, Request, Response } from 'express';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { TipService } from '../services/tip.service';
import { HttpError } from '../services/http-error';

const router = Router();
const uid = (req: Request) => (req as SessionRequest).session?.sub || '';

const handle = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[TIPS] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

router.use(requireSession);

/** El cliente deja propina al terminar el pedido (junto con la calificación). */
router.post('/rides/:id/tip', requireAppRole(['passenger']), handle(async (req) => ({
  ...(await TipService.giveTip(req.params.id, uid(req), Number(req.body?.amount), req.body?.custody)),
}), 201));

/** El motorizado agradece la propina recién recibida. */
router.post('/:tipId/thank', requireAppRole(['driver']), handle(async (req) => {
  await TipService.thankTip(req.params.tipId, uid(req));
  return {};
}));

/** Reputación del cliente: puntos, nivel, viajes gratis disponibles, beneficios. */
router.get('/reputation/me', handle(async (req) => ({ reputation: await TipService.getReputation(uid(req)) })));

/** Canjea 1 viaje gratis (consume un crédito ganado al llegar a Cliente Solidario). */
router.post('/reputation/redeem-free-ride', requireAppRole(['passenger']), handle(async (req) => ({
  reputation: await TipService.redeemFreeRide(uid(req)),
})));

/** Historial de propinas recibidas por el motorizado. */
router.get('/mine', requireAppRole(['driver']), handle(async (req) => ({ tips: await TipService.getMyTips(uid(req)) })));

export default router;
