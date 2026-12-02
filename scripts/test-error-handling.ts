/**
 * ZÉNITH — Pruebas del cierre de seguridad operativa del backend:
 *  - middleware global de errores (errorHandler/notFoundHandler)
 *  - request-id + log de acceso (X-Request-Id)
 *  - validación de variables de entorno al arranque (checkEnv)
 *  - redacción de datos sensibles en el logger estructurado
 * No requiere MySQL: solo usa rutas que no tocan la base de datos (health y 404).
 * Uso: npx tsx scripts/test-error-handling.ts
 */
import type { AddressInfo } from 'net';
import type { Response } from 'express';
import { createApp } from '../server/app';
import { errorHandler, notFoundHandler } from '../server/middlewares/error.middleware';
import { HttpError } from '../server/services/http-error';
import { logger } from '../server/services/logger.service';
import { checkEnv } from '../server/config/env-check';

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

// ---------------------------------------------------------------- utilidades
const withEnv = (vars: Record<string, string | undefined>, fn: () => void) => {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) prev[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

/** res falso que captura status()/json() sin levantar un servidor HTTP real. */
const fakeRes = () => {
  const calls: { status?: number; body?: unknown } = {};
  const res = {
    headersSent: false,
    status(code: number) { calls.status = code; return res; },
    json(body: unknown) { calls.body = body; return res; },
  } as unknown as Response;
  return { res, calls };
};

const main = async () => {
  // ================================================================
  console.log('Validación de entorno (checkEnv) — unit');
  withEnv({ DB_USER: undefined, DB_PASSWORD: undefined, DB_NAME: undefined, NODE_ENV: 'production' }, () => {
    const issues = checkEnv();
    check('detecta DB_USER/DB_PASSWORD/DB_NAME faltantes como fatales en producción',
      ['DB_USER', 'DB_PASSWORD', 'DB_NAME'].every((n) => issues.some((i) => i.name === n && i.fatal)), issues);
  });

  withEnv({ DB_USER: 'u', DB_PASSWORD: 'p', DB_NAME: 'd', NODE_ENV: 'production' }, () => {
    const issues = checkEnv();
    check('con DB_* presentes, ya no aparecen como faltantes', !issues.some((i) => ['DB_USER', 'DB_PASSWORD', 'DB_NAME'].includes(i.name)), issues);
  });

  withEnv({ JWT_SECRET: undefined, JWT_SECRET_FILE: undefined }, () => {
    const issues = checkEnv();
    check('JWT_SECRET ausente siempre es fatal (sin JWT_SECRET_FILE)', issues.some((i) => i.name === 'JWT_SECRET' && i.fatal), issues);
  });

  withEnv({ JWT_SECRET: 'a'.repeat(32) }, () => {
    const issues = checkEnv();
    check('JWT_SECRET válido (>=32 chars) no genera incidencia', !issues.some((i) => i.name === 'JWT_SECRET'), issues);
  });

  withEnv({ PRICING_HMAC_SECRET: undefined, NODE_ENV: 'production' }, () => {
    const issues = checkEnv();
    check('PRICING_HMAC_SECRET ausente es fatal en producción', issues.some((i) => i.name === 'PRICING_HMAC_SECRET' && i.fatal), issues);
  });
  withEnv({ PRICING_HMAC_SECRET: undefined, NODE_ENV: 'development' }, () => {
    // En desarrollo getPricingSecret() no lanza (usa un valor de respaldo con console.warn propio),
    // así que checkEnv() no debe reportarlo como incidencia fatal ni bloquear el arranque.
    const issues = checkEnv();
    check('PRICING_HMAC_SECRET ausente en desarrollo nunca es fatal', !issues.some((i) => i.name === 'PRICING_HMAC_SECRET' && i.fatal), issues);
  });

  withEnv({ ROUTE_PROVIDER: 'google', GOOGLE_MAPS_PLATFORM_KEY: undefined, GOOGLE_MAPS_API_KEY: undefined, NODE_ENV: 'production' }, () => {
    const issues = checkEnv();
    check('ROUTE_PROVIDER=google sin clave de Google es fatal en producción', issues.some((i) => i.name === 'GOOGLE_MAPS_PLATFORM_KEY' && i.fatal), issues);
  });
  withEnv({ ROUTE_PROVIDER: '', VAPID_PUBLIC_KEY: undefined, VAPID_PRIVATE_KEY: undefined }, () => {
    const issues = checkEnv();
    check('sin ROUTE_PROVIDER=google, la falta de clave de Google no se reporta', !issues.some((i) => i.name === 'GOOGLE_MAPS_PLATFORM_KEY'), issues);
    check('VAPID ausente es advertencia no fatal (push degradado, no bloquea arranque)', issues.some((i) => i.name.includes('VAPID') && !i.fatal), issues);
  });

  // ================================================================
  console.log('Redacción de datos sensibles en el logger');
  const originalError = console.error;
  let captured = '';
  console.error = (line: string) => { captured = String(line); };
  try {
    logger.error('prueba_redaccion', { password: 'clave123', token: 'secreto-abc', authorization: 'Bearer xyz', nombre: 'Kike' });
  } finally {
    console.error = originalError;
  }
  check('el valor de password no aparece en el log', !captured.includes('clave123'), captured);
  check('el valor de token no aparece en el log', !captured.includes('secreto-abc'), captured);
  check('el valor de authorization no aparece en el log', !captured.includes('Bearer xyz'), captured);
  check('los campos sensibles se marcan como [REDACTADO]', captured.includes('[REDACTADO]'), captured);
  check('un campo no sensible sí se conserva (nombre)', captured.includes('Kike'), captured);

  // ================================================================
  console.log('errorHandler / notFoundHandler — unit (sin servidor HTTP)');
  {
    const { res, calls } = fakeRes();
    errorHandler(new HttpError(403, 'No tienes permiso para esto.'), { id: 'req-1', method: 'POST', path: '/api/x' } as any, res, (() => {}) as any);
    check('HttpError respeta su código de estado', calls.status === 403, calls);
    check('HttpError expone su mensaje (pensado para el usuario)', (calls.body as any)?.message === 'No tienes permiso para esto.', calls);
    check('la forma de la respuesta es {success:false,message} (igual que el resto de la API)', (calls.body as any)?.success === false, calls);
  }
  {
    const { res, calls } = fakeRes();
    errorHandler(new Error('detalle interno: SELECT * FROM users falló'), { id: 'req-2', method: 'GET', path: '/api/y' } as any, res, (() => {}) as any);
    check('un error inesperado siempre responde 500', calls.status === 500, calls);
    check('nunca se expone el mensaje interno del error al cliente', !JSON.stringify(calls.body).includes('SELECT * FROM users'), calls);
  }
  {
    const { res, calls } = fakeRes();
    notFoundHandler({ path: '/api/no-existe' } as any, res);
    check('notFoundHandler responde 404 en JSON', calls.status === 404 && (calls.body as any)?.success === false, calls);
  }

  // ================================================================
  console.log('Integración HTTP real (sin MySQL: solo rutas que no tocan la base de datos)');
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const health = await fetch(`${base}/api/health`);
    check('GET /api/health responde 200', health.status === 200);
    check('toda respuesta trae X-Request-Id', !!health.headers.get('x-request-id'), health.headers.get('x-request-id'));

    const notFound = await fetch(`${base}/api/esto-no-existe-xyz`);
    const notFoundBody = await notFound.json();
    check('una ruta /api desconocida responde 404 en JSON (no HTML)', notFound.status === 404 && notFoundBody.success === false, notFoundBody);
    check('también trae X-Request-Id', !!notFound.headers.get('x-request-id'));

    const r1 = await fetch(`${base}/api/health`);
    const r2 = await fetch(`${base}/api/health`);
    check('cada petición recibe un X-Request-Id distinto', r1.headers.get('x-request-id') !== r2.headers.get('x-request-id'));
  } finally {
    server.close();
  }

  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
