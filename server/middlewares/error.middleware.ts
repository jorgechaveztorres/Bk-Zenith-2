/**
 * ZÉNITH — Middleware global de errores Express.
 *
 * notFoundHandler: 404 en JSON (mismo formato {success:false,message} que ya usan
 * todos los routers) para cualquier /api/* no reconocido. Refleja el mismo criterio
 * que ya existía para producción en server.ts (req.path.includes('/api/')).
 *
 * errorHandler: red de seguridad final. Si el error es un HttpError (ya pensado
 * para mostrarse al usuario, ver server/services/http-error.ts) se respeta su
 * código y mensaje; cualquier otro error se responde como 500 genérico (nunca se
 * expone el stack ni detalles internos al cliente) y se registra completo en el
 * log del servidor con el requestId para poder rastrearlo.
 */
import { Request, Response, NextFunction } from 'express';
import { HttpError } from '../services/http-error';
import { logger } from '../services/logger.service';
import { RequestWithId } from './observability.middleware';

export const notFoundHandler = (req: Request, res: Response) => {
  res.status(404).json({ success: false, message: 'Ruta no encontrada.' });
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const errorHandler = (err: unknown, req: RequestWithId, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);

  // Errores del lector de JSON de Express (body-parser): cuerpo roto o demasiado grande. Son culpa del
  // envío, no del servidor: se responden 400/413 con un mensaje claro en vez de "Error del servidor".
  const parserType = (err as { type?: unknown })?.type;
  if (parserType === 'entity.parse.failed' || parserType === 'entity.too.large' || parserType === 'encoding.unsupported') {
    const code = parserType === 'entity.too.large' ? 413 : 400;
    const msg = parserType === 'entity.too.large' ? 'Los datos enviados son demasiado grandes.' : 'Los datos enviados no tienen un formato válido.';
    logger.warn('bad_request_body', { requestId: req.id, method: req.method, path: req.path, status: code, type: parserType });
    return res.status(code).json({ success: false, message: msg });
  }

  const isHttpError = err instanceof HttpError;
  const statusCode = isHttpError ? err.statusCode : 500;
  const message = isHttpError ? err.message : 'Error del servidor. Intenta de nuevo.';

  logger.error('unhandled_route_error', {
    requestId: req.id,
    method: req.method,
    path: req.path,
    status: statusCode,
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });

  res.status(statusCode).json({ success: false, message });
};
