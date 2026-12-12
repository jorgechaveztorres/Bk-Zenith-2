import helmet from 'helmet';
import cors from 'cors';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { Express, Request, Response, NextFunction, RequestHandler } from 'express';
import { verifyAccessToken } from '../services/auth.service';

// Aplica el límite también cuando la app vive bajo una subcarpeta (BASE_PATH), ej. /zenith-api/api/...
const onPath = (segment: string, handler: RequestHandler) =>
  (req: Request, res: Response, next: NextFunction) =>
    req.path.includes(segment) ? handler(req, res, next) : next();

export const configureSecurity = (app: Express) => {
  // 1. HTTP Security Headers
  // Frameguard and COOP/COEP must be disabled so the applet renders in the AI Studio iframe preview
  app.use(helmet({
    contentSecurityPolicy: false,
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
  }));

  // 2. CORS
  // Restrict to known origins in production
  // FRONTEND_URL admite varias direcciones separadas por coma. La app Android (Capacitor)
  // llama desde https://localhost, así que ese origen se acepta siempre.
  const allowed = (process.env.FRONTEND_URL || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origins = allowed.length ? [...allowed, 'https://localhost', 'capacitor://localhost', 'http://localhost'] : '*';
  app.use(cors({
    origin: process.env.NODE_ENV === 'production' ? origins : '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }));

  // 3. Rate Limiting (General)
  // Antes: 100 llamadas por IP cada 15 min para TODO /api. Un motorizado con pedido manda el GPS
  // cada 2.5 s (DriverHome.tsx), así que quedaba bloqueado a los ~4 min y no podía marcar "llegué"
  // ni dar los códigos (lo encontró el simulador, escena 6). Además, varios celulares pueden salir
  // por la misma IP (datos móviles), y gastaban el mismo límite.
  // Ahora: con sesión válida se cuenta por usuario; sin sesión, por IP (protege registro y login).
  const sessionUser = (req: Request): string | null => {
    const h = req.headers.authorization;
    if (!h || !h.startsWith('Bearer ')) return null;
    try { return verifyAccessToken(h.slice(7)).sub; } catch { return null; }
  };
  const isPresence = (req: Request) => req.path.endsWith('/rides/driver/presence');
  const limitKey = (req: Request) => {
    const user = sessionUser(req);
    return user ? `u:${user}` : `ip:${ipKeyGenerator(req.ip || '')}`;
  };
  const tooMany = { success: false, message: 'Demasiadas solicitudes, intente de nuevo más tarde.' };

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    // Sin sesión: 100 por IP (igual que antes). Con sesión: 600 por usuario
    // (cubre la consulta de respaldo cada 4-5 s si se cae el WebSocket).
    limit: (req: Request) => (sessionUser(req) ? 600 : 100),
    keyGenerator: limitKey,
    skip: isPresence, // el GPS del motorizado tiene su propio límite (abajo)
    standardHeaders: true,
    legacyHeaders: false,
    message: tooMany,
  });
  app.use(onPath('/api/', limiter));

  // GPS del motorizado: hasta 1 envío por segundo sostenido (900 en 15 min) más margen.
  const presenceLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: (req: Request) => (sessionUser(req) ? 1200 : 100),
    keyGenerator: limitKey,
    standardHeaders: true,
    legacyHeaders: false,
    message: tooMany,
  });
  app.use(onPath('/rides/driver/presence', presenceLimiter));

  // Specific stricter rate limiter for sensitive endpoints like payments
  const paymentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: { success: false, message: 'Límite de intentos de pago excedido.' }
  });
  app.use(onPath('/api/payments', paymentLimiter));
  app.use(onPath('/api/settlements', paymentLimiter));
};
