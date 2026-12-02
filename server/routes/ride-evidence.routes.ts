import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { requireSession, SessionRequest } from '../middlewares/session.middleware';
import { RideEvidenceService, EVIDENCE_UPLOAD_ROOT } from '../services/ride-evidence.service';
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
    console.error('[RIDE_EVIDENCE] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXT_BY_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const rideId = req.params.rideId;
    const dir = path.join(EVIDENCE_UPLOAD_ROOT, rideId);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => cb(null, RideEvidenceService.randomName(EXT_BY_MIME[file.mimetype] || 'bin')),
});

const upload = multer({
  storage,
  limits: { fileSize: 6 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) return cb(new Error('Solo se aceptan fotos JPG, PNG o WEBP.'));
    cb(null, true);
  },
});

router.use(requireSession);

router.get('/:rideId/evidence', handle(async (req) => ({
  evidence: await RideEvidenceService.list(req.params.rideId, uid(req), isAdmin(req)),
})));

router.get('/:rideId/evidence-recommended', handle(async (req) => ({
  recommended: await RideEvidenceService.evidenceRecommended(req.params.rideId),
})));

router.post(
  '/:rideId/evidence',
  (req, res, next) => upload.single('photo')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'No se pudo subir la foto.' });
    next();
  }),
  handle(async (req) => {
    const file = (req as Request & { file?: Express.Multer.File }).file;
    if (!file) throw new HttpError(400, 'Falta la foto.');
    const rideId = req.params.rideId;
    const evidence = await RideEvidenceService.upload(
      rideId, uid(req), req.body?.stage, `${rideId}/${file.filename}`, req.body?.lat, req.body?.lng
    );
    return { evidence };
  }, 201)
);

/** Foto: solo las partes del pedido o un admin. */
router.get('/evidence/:evidenceId/file', async (req: Request, res: Response) => {
  try {
    const full = await RideEvidenceService.resolvePath(req.params.evidenceId, uid(req), isAdmin(req));
    res.sendFile(full);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[RIDE_EVIDENCE] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
});

export default router;
