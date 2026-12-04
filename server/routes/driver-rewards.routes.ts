import { Router, Request, Response } from 'express';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { DriverRewardsService } from '../services/driver-rewards.service';
import { HttpError } from '../services/http-error';

const router = Router();
const uid = (req: Request) => (req as SessionRequest).session?.sub || '';

const handle = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[DRIVER_REWARDS] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

router.use(requireSession, requireAppRole(['driver']));

/** Puntos actuales, siguiente premio, barra de progreso, ciclo actual. */
router.get('/me', handle(async (req) => ({ reward: await DriverRewardsService.getStatus(uid(req)) })));

/** Canjea el siguiente premio de la escalera (nunca otro, nunca repetido en el mismo ciclo). */
router.post('/redeem', handle(async (req) => {
  const { status, redemption } = await DriverRewardsService.redeemNext(uid(req));
  return { reward: status, redemption };
}, 201));

/** Historial de canjes del motorizado (pendientes y entregados). */
router.get('/mine', handle(async (req) => ({ redemptions: await DriverRewardsService.listMyRedemptions(uid(req)) })));

export default router;
