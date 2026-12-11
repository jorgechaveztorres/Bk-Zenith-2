import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import {
  AuthError, startRegistration, completeRegistration, login, refreshSession,
  logout, startPasswordReset, completePasswordReset, getUserById, switchRole,
  setEmergencyContactPhone, startPhoneRegistration, completePhoneRegistration,
  startPhonePasswordReset, completePhonePasswordReset,
} from '../services/auth.service';
import { HttpError } from '../services/http-error';
import { requireSession, SessionRequest } from '../middlewares/session.middleware';

const router = Router();

// Freno contra ataques de fuerza bruta (por IP).
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Demasiados intentos. Espera unos minutos.' },
});
router.use(authLimiter);

const device = (req: Request) => String(req.headers['user-agent'] || '').slice(0, 255);

const handle = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.json({ success: true, ...(data && typeof data === 'object' ? data : {}) });
  } catch (err) {
    if (err instanceof AuthError || err instanceof HttpError) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    console.error('[AUTH] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

// Registro (2 pasos)
router.post('/register/start', handle(async (req) => {
  await startRegistration(req.body?.email);
  return { message: 'Te enviamos un código por correo.' };
}));

router.post('/register/verify', handle((req) => completeRegistration({
  email: req.body?.email,
  code: req.body?.code,
  password: req.body?.password,
  fullName: req.body?.fullName,
  role: req.body?.role,
  phone: req.body?.phone,
  deviceInfo: device(req),
})));

// Registro con DNI + celular verificado por WhatsApp (migración 031)
router.post('/register/phone/start', handle(async (req) => {
  await startPhoneRegistration(req.body?.phone);
  return { message: 'Te enviamos un código por WhatsApp.' };
}));

router.post('/register/phone/verify', handle((req) => completePhoneRegistration({
  dni: req.body?.dni,
  phone: req.body?.phone,
  code: req.body?.code,
  fullName: req.body?.fullName,
  password: req.body?.password,
  role: req.body?.role,
  email: req.body?.email,
  deviceInfo: device(req),
})));

// Entrar con celular + clave (o correo + clave en cuentas antiguas)
router.post('/login', handle((req) => login({
  identifier: req.body?.phone ?? req.body?.identifier ?? req.body?.email,
  password: req.body?.password,
  deviceInfo: device(req),
})));

// Renovar sesión / salir
router.post('/refresh', handle((req) => refreshSession(req.body?.refreshToken)));
router.post('/logout', handle(async (req) => {
  await logout(req.body?.refreshToken);
  return {};
}));

// Olvidé mi clave por WhatsApp (2 pasos)
router.post('/password/phone/forgot', handle(async (req) => {
  await startPhonePasswordReset(req.body?.phone);
  return { message: 'Si el celular está registrado, te llegará un código por WhatsApp.' };
}));

router.post('/password/phone/reset', handle((req) => completePhonePasswordReset({
  phone: req.body?.phone,
  code: req.body?.code,
  newPassword: req.body?.newPassword,
  deviceInfo: device(req),
})));

// Olvidé mi clave por correo (solo cuentas antiguas, 2 pasos)
router.post('/password/forgot', handle(async (req) => {
  await startPasswordReset(req.body?.email);
  return { message: 'Si el correo está registrado, te llegará un código.' };
}));

router.post('/password/reset', handle((req) => completePasswordReset({
  email: req.body?.email,
  code: req.body?.code,
  newPassword: req.body?.newPassword,
  deviceInfo: device(req),
})));

// Quién soy
router.get('/me', requireSession, handle(async (req) => {
  const sub = (req as SessionRequest).session?.sub;
  const user = sub ? await getUserById(sub) : null;
  if (!user) throw new AuthError(404, 'Cuenta no encontrada.');
  return { user };
}));

// Cambio de rol cliente <-> motorizado (misma cuenta). Emite sesión nueva (rol va en el JWT).
router.post('/switch-role', requireSession, handle(async (req) => {
  const sub = (req as SessionRequest).session?.sub;
  if (!sub) throw new AuthError(401, 'Debes iniciar sesión.');
  return switchRole(sub, device(req));
}));

// Contacto de emergencia (SOS "amenazada" en TAXI).
router.post('/emergency-contact', requireSession, handle(async (req) => {
  const sub = (req as SessionRequest).session?.sub;
  if (!sub) throw new AuthError(401, 'Debes iniciar sesión.');
  return { user: await setEmergencyContactPhone(sub, req.body?.phone) };
}));

export default router;
