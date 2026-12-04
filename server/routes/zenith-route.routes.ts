import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { ZenithRouteService, RouteStopInput } from '../services/zenith-route.service';
import { HttpError } from '../services/http-error';

const router = Router();
const uid = (req: Request) => (req as SessionRequest).session?.sub || '';
const isAdmin = (req: Request) => !!(req as SessionRequest).session?.adm;

const handle = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[ZENITH-ROUTE] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

const EVIDENCE_ROOT = path.join(process.cwd(), 'uploads', 'zenith-route-evidence');
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXT_BY_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(EVIDENCE_ROOT, req.params.id);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const ext = EXT_BY_MIME[file.mimetype] || 'bin';
      cb(null, `evidencia_${crypto.randomBytes(4).toString('hex')}.${ext}`);
    },
  }),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) return cb(new Error('Solo se aceptan imágenes JPG, PNG o WEBP.'));
    cb(null, true);
  },
});

const parseStop = (v: unknown): RouteStopInput => {
  const o = v as { address?: unknown; lat?: unknown; lng?: unknown };
  const address = typeof o?.address === 'string' ? o.address.trim() : '';
  const lat = Number(o?.lat);
  const lng = Number(o?.lng);
  if (!address || !Number.isFinite(lat) || !Number.isFinite(lng)) throw new HttpError(400, 'Parada inválida: falta dirección o coordenadas.');
  return { address, lat, lng };
};

router.use(requireSession);

router.post('/quote', handle(async (req) => {
  const pickup = parseStop(req.body?.pickup);
  const dropoffs = Array.isArray(req.body?.dropoffs) ? req.body.dropoffs.map(parseStop) : [];
  return { quote: ZenithRouteService.quote(pickup, dropoffs) };
}));

router.post('/request', handle(async (req) => {
  const pickup = parseStop(req.body?.pickup);
  const dropoffs = Array.isArray(req.body?.dropoffs) ? req.body.dropoffs.map(parseStop) : [];
  return { route: await ZenithRouteService.requestRoute({ requesterId: uid(req), pickup, dropoffs }) };
}, 201));

router.get('/mine', handle(async (req) => ({ routes: await ZenithRouteService.getMine(uid(req)) })));

router.get('/:id', handle(async (req) => ({ route: await ZenithRouteService.getRoute(req.params.id, uid(req), isAdmin(req)) })));

router.post('/:id/accept', requireAppRole(['driver']), handle(async (req) => ({ route: await ZenithRouteService.accept(req.params.id, uid(req)) })));

router.post('/:id/reject', requireAppRole(['driver']), handle(async (req) => {
  await ZenithRouteService.reject(req.params.id, uid(req));
  return {};
}));

router.post('/:id/start', requireAppRole(['driver']), handle(async (req) => ({ route: await ZenithRouteService.start(req.params.id, uid(req)) })));

router.post('/:id/stops/:seq/arrive', requireAppRole(['driver']), handle(async (req) => ({
  route: await ZenithRouteService.arrive(req.params.id, uid(req), Number(req.params.seq)),
})));

router.post('/:id/stops/:seq/delivered', requireAppRole(['driver']), handle(async (req) => ({
  route: await ZenithRouteService.delivered(req.params.id, uid(req), Number(req.params.seq)),
})));

router.post('/:id/stops/:seq/not-delivered', requireAppRole(['driver']),
  (req, res, next) => upload.single('evidence')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'No se pudo subir la evidencia.' });
    next();
  }),
  handle(async (req) => {
    const file = (req as Request & { file?: Express.Multer.File }).file;
    if (!file) throw new HttpError(400, 'Falta la foto de evidencia.');
    const relPath = `${req.params.id}/${file.filename}`;
    return { route: await ZenithRouteService.notDelivered(req.params.id, uid(req), Number(req.params.seq), relPath) };
  })
);

export default router;
