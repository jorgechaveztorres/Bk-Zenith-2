import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { requireSession, SessionRequest } from '../middlewares/session.middleware';
import { EntrepreneurService, UPLOAD_ROOT } from '../services/entrepreneur.service';
import { HttpError } from '../services/http-error';
import { getPool } from '../config/mysql';
import type { RowDataPacket } from 'mysql2/promise';

const router = Router();
const uid = (req: Request) => (req as SessionRequest).session?.sub || '';

const handle = (fn: (req: Request) => Promise<unknown>, okStatus = 200) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[ENTREPRENEUR] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXT_BY_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(UPLOAD_ROOT, uid(req));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const ext = EXT_BY_MIME[file.mimetype] || 'bin';
      cb(null, `qr_${crypto.randomBytes(4).toString('hex')}.${ext}`);
    },
  }),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) return cb(new Error('Solo se aceptan imágenes JPG, PNG o WEBP.'));
    cb(null, true);
  },
});

router.use(requireSession);

router.get('/qr', handle(async (req) => ({ qr: await EntrepreneurService.getQr(uid(req)) })));

router.post('/qr', (req, res, next) => upload.single('qr')(req, res, (err) => {
  if (err) return res.status(400).json({ success: false, message: err.message || 'No se pudo subir el QR.' });
  next();
}), handle(async (req) => {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  if (!file) throw new HttpError(400, 'Falta la imagen del QR.');
  const driverId = uid(req);
  const qr = await EntrepreneurService.setQr(driverId, req.body?.provider, `${driverId}/${file.filename}`);
  return { qr };
}));

/** El propio emprendedor, o el motorizado con un pedido activo de Envío Emprendedor asignado de ese pasajero. */
router.get('/qr/:userId/file', async (req: Request, res: Response) => {
  try {
    const session = (req as SessionRequest).session;
    const { userId } = req.params;
    if (!session) return res.status(401).json({ success: false, message: 'Debes iniciar sesión.' });
    const isOwner = session.sub === userId;
    let isAssignedDriver = false;
    if (!isOwner && session.role === 'driver') {
      const [rows] = await getPool().query<RowDataPacket[]>(
        `SELECT id FROM rides WHERE driver_id = ? AND passenger_id = ? AND is_entrepreneur_delivery = 1
         AND status IN ('DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP', 'IN_PROGRESS') LIMIT 1`,
        [session.sub, userId]
      );
      isAssignedDriver = rows.length > 0;
    }
    if (!isOwner && !isAssignedDriver) return res.status(403).json({ success: false, message: 'No tienes permiso para ver este QR.' });
    const full = await EntrepreneurService.resolveQrPath(userId);
    res.sendFile(full);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[ENTREPRENEUR] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
});

export default router;
