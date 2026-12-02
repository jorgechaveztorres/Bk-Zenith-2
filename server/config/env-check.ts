/**
 * ZÉNITH — Validación de variables de entorno al arranque.
 *
 * Reutiliza la validación que cada servicio ya hacía de forma perezosa (al primer
 * uso), para no duplicar reglas: jwtSecret() en auth.service.ts, otpSecret() en
 * ride.service.ts y getPricingSecret() en pricing.service.ts. Aquí solo se llaman
 * una vez, antes de levantar el servidor, para fallar rápido con un mensaje claro
 * en vez de que el primer usuario real reciba un error 500 a medianoche.
 *
 * Nunca se registra ni se expone el VALOR de ninguna variable, solo su nombre.
 */
import { jwtSecret } from '../services/auth.service';
import { otpSecret } from '../services/ride.service';
import { getPricingSecret } from '../services/pricing.service';

export interface EnvIssue {
  name: string;
  message: string;
  fatal: boolean;
}

export const checkEnv = (): EnvIssue[] => {
  const issues: EnvIssue[] = [];
  const isProd = process.env.NODE_ENV === 'production';

  // Base de datos: sin esto ningún endpoint real puede funcionar.
  for (const name of ['DB_USER', 'DB_PASSWORD', 'DB_NAME']) {
    if (!process.env[name]) {
      issues.push({ name, message: `Falta ${name} para conectar a MySQL.`, fatal: isProd });
    }
  }

  // Secretos criptográficos: se reutiliza la validación ya existente en cada servicio.
  try {
    jwtSecret();
  } catch (err) {
    issues.push({ name: 'JWT_SECRET', message: (err as Error).message, fatal: true });
  }
  try {
    otpSecret();
  } catch (err) {
    issues.push({ name: 'OTP_SECRET', message: (err as Error).message, fatal: isProd });
  }
  try {
    getPricingSecret();
  } catch (err) {
    issues.push({ name: 'PRICING_HMAC_SECRET', message: (err as Error).message, fatal: isProd });
  }

  // Dependencias entre configuraciones (no fatales: funcionalidad degradada conocida).
  if ((process.env.ROUTE_PROVIDER || '').toLowerCase() === 'google') {
    if (!process.env.GOOGLE_MAPS_PLATFORM_KEY && !process.env.GOOGLE_MAPS_API_KEY) {
      issues.push({
        name: 'GOOGLE_MAPS_PLATFORM_KEY',
        message: 'ROUTE_PROVIDER=google pero falta la clave; las cotizaciones de ruta fallarán con 502.',
        fatal: isProd,
      });
    }
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    issues.push({ name: 'VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY', message: 'Las notificaciones push quedarán deshabilitadas (degradado, no fatal).', fatal: false });
  }
  if (isProd && !process.env.FRONTEND_URL) {
    issues.push({ name: 'FRONTEND_URL', message: 'CORS quedará abierto a cualquier origen (*) en producción.', fatal: false });
  }

  return issues;
};

/**
 * Llamar una sola vez, antes de app.listen(). Si falta algo obligatorio, imprime
 * los NOMBRES (nunca valores) de las variables faltantes y termina el proceso
 * con código de salida 1, en vez de arrancar en un estado a medias.
 */
export const assertEnvOrExit = (log: (level: 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void): void => {
  const issues = checkEnv();
  for (const issue of issues) {
    log(issue.fatal ? 'error' : 'warn', `[ENV] ${issue.name}: ${issue.message}`, { variable: issue.name, fatal: issue.fatal });
  }
  const fatal = issues.filter((i) => i.fatal);
  if (fatal.length > 0) {
    console.error(
      `No se puede iniciar ZÉNITH: faltan variables de entorno obligatorias: ${fatal.map((f) => f.name).join(', ')}.`
    );
    process.exit(1);
  }
};
