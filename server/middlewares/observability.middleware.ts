/**
 * ZÉNITH — Contexto de petición: un identificador único por request (X-Request-Id)
 * y un log de acceso estructurado (método, ruta, status, duración). Nunca registra
 * el cuerpo ni los encabezados de la petición (ahí viajan contraseñas y tokens).
 */
import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { logger } from '../services/logger.service';

export interface RequestWithId extends Request {
  id?: string;
}

export const requestContext = (req: RequestWithId, res: Response, next: NextFunction) => {
  const id = crypto.randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  const startedAt = Date.now();
  res.on('finish', () => {
    logger.info('http_request', {
      requestId: id,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - startedAt,
    });
  });
  next();
};
