/**
 * ZÉNITH — Verificación de identidad (migración 031).
 * Las fotos son privadas: el propio usuario las sube, pero solo el admin las puede ver.
 */
import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { HttpError } from '../services/http-error';
import { AuthError, normalizePhone } from '../services/auth.service';
import {
  IDENTITY_UPLOAD_ROOT, IdentityDocKind, getIdentity, startPhoneVerification, completeDniAndPhone,
  saveIdentityPhotos, resolveIdentityPhoto, listIdentityForAdmin, reviewIdentity, banUser,
} from '../services/identity.service';
import { withTransaction } from '../config/mysql';

const router = Router();
const uid = (req: Request) => (req as SessionRequest).session?.sub || '';

const handle = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof HttpError || err instanceof AuthError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[IDENTITY] Error inesperado:', err instanceof Error ? err.message : 'desconocido');
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

const codeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Demasiados intentos. Espera unos minutos.' },
});

// Campo del formulario -> tipo de foto.
const FIELDS: Record<string, IdentityDocKind> = {
  dniFront: 'DNI_FRONT',
  dniBack: 'DNI_BACK',
  selfieDni: 'SELFIE_DNI',
  plate: 'PLATE',
};
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXT_BY_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(IDENTITY_UPLOAD_ROOT, uid(req));
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      cb(null, dir);
    },
    // Nombre aleatorio: no revela el DNI ni el tipo de foto en el disco.
    filename: (_req, file, cb) => cb(null, `${crypto.randomBytes(12).toString('hex')}.${EXT_BY_MIME[file.mimetype] || 'bin'}`),
  }),
  limits: { fileSize: 6 * 1024 * 1024, files: 4 },
  fileFilter: (_req, file, cb) => {
    if (!FIELDS[file.fieldname]) return cb(new Error('Foto no reconocida.'));
    if (!ALLOWED_MIME.has(file.mimetype)) return cb(new Error('Solo se aceptan fotos JPG, PNG o WEBP.'));
    cb(null, true);
  },
});

router.use(requireSession);

/** Estado de mi verificación (DNI y celular enmascarados, qué fotos faltan). */
router.get('/status', handle(async (req) => ({ identity: await getIdentity(uid(req)) })));

/** Cuentas antiguas: código por WhatsApp para verificar el celular. */
router.post('/phone/start', codeLimiter, handle(async (req) => {
  await startPhoneVerification(uid(req), normalizePhone(req.body?.phone));
  return { message: 'Te enviamos un código por WhatsApp.' };
}));

/** Cuentas antiguas: DNI + celular + código (una sola vez). */
router.post('/phone/verify', codeLimiter, handle(async (req) => ({
  identity: await completeDniAndPhone(uid(req), req.body?.dni, normalizePhone(req.body?.phone), req.body?.code),
})));

/** Subir fotos de verificación (privadas). */
router.post(
  '/photos',
  (req, res, next) => upload.fields(Object.keys(FIELDS).map((name) => ({ name, maxCount: 1 })))(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'No se pudo subir la foto.' });
    next();
  }),
  handle(async (req) => {
    const files = (req as Request & { files?: Record<string, Express.Multer.File[]> }).files || {};
    const userId = uid(req);
    const byKind: Partial<Record<IdentityDocKind, string>> = {};
    for (const [field, kind] of Object.entries(FIELDS)) {
      const f = files[field]?.[0];
      if (f) byKind[kind] = `${userId}/${f.filename}`;
    }
    return { identity: await saveIdentityPhotos(userId, byKind) };
  })
);

// ---------------------------------------------------------------- Solo admin

router.get('/admin/list', requireAppRole(['admin']), handle(async (req) => ({
  items: await listIdentityForAdmin(req.query.status),
})));

/** La foto se entrega solo al admin, sin caché del navegador. */
router.get('/admin/:userId/photo/:kind', requireAppRole(['admin']), async (req: Request, res: Response) => {
  try {
    const full = await resolveIdentityPhoto(req.params.userId, req.params.kind);
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(full);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
});

router.post('/admin/:userId/review', requireAppRole(['admin']), handle(async (req) => {
  await reviewIdentity(req.params.userId, uid(req), req.body?.approve, req.body?.reason);
  return {};
}));

/** Bloqueo definitivo manual: DNI y celular a lista negra. */
router.post('/admin/:userId/ban', requireAppRole(['admin']), handle(async (req) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 5) throw new HttpError(400, 'Escribe el motivo del bloqueo.');
  await withTransaction((conn) => banUser(conn, req.params.userId, reason, uid(req)));
  return {};
}));

export default router;
