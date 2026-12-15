/**
 * POST /client-errors — la app del celular reporta un error.
 * Funciona con o sin sesión (un error puede pasar antes del login); si hay
 * token válido se guarda el rol y el id interno, nunca nombre ni teléfono.
 */
import { Router, Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { verifyAccessToken } from '../services/auth.service';
import { ClientErrorService } from '../services/client-error.service';
import { HttpError } from '../services/http-error';

const router = Router();

const sessionOf = (req: Request) => {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return null;
  try { return verifyAccessToken(h.slice(7)); } catch { return null; }
};

// Un celular con un error en bucle no debe llenar la tabla: 30 reportes cada 15 min.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  keyGenerator: (req: Request) => sessionOf(req)?.sub || ipKeyGenerator(req.ip || ''),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Demasiados reportes.' },
});

router.post('/', limiter, async (req: Request, res: Response) => {
  try {
    await ClientErrorService.record(req.body ?? {}, sessionOf(req));
    res.status(201).json({ success: true });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    // Nunca se reenvía el cuerpo al log: puede traer datos que no pasaron la limpieza.
    console.error('[CLIENT-ERRORS] No se pudo guardar un reporte:', (err as Error).message);
    res.status(500).json({ success: false, message: 'Error del servidor.' });
  }
});

export default router;
