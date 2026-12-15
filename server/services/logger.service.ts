/**
 * ZÉNITH — Logging estructurado (una sola línea JSON por evento, a stdout/stderr).
 *
 * No es un reemplazo de los `console.error('[TAG] ...')` ya existentes en cada
 * servicio (eso seguiría funcionando igual); esto es la capa nueva para los
 * puntos transversales: petición HTTP, error no controlado y arranque del proceso.
 *
 * Nunca registra contraseñas, tokens, claves ni datos sensibles: cualquier campo
 * del "meta" cuyo nombre coincida con REDACT_KEYS se reemplaza por "[REDACTADO]"
 * antes de serializar, recursivamente.
 */

export type LogLevel = 'info' | 'warn' | 'error';

// phone/email/correo/teléfono/celular: un dato de contacto nunca va completo al log.
const REDACT_KEYS = /pass|contrase|token|secret|clave|authorization|dni|otp|pin\b|tarjeta|card|cvv|cvc|hmac|hash|phone|email|correo|tel[eé]fono|celular/i;

const redact = (value: unknown, depth = 0): unknown => {
  if (value == null || depth > 5) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = REDACT_KEYS.test(k) ? '[REDACTADO]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
};

const write = (level: LogLevel, message: string, meta?: Record<string, unknown>) => {
  const entry = {
    ts: new Date().toISOString(),
    level,
    message,
    ...(meta ? (redact(meta) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
};

export const logger = {
  info: (message: string, meta?: Record<string, unknown>) => write('info', message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => write('warn', message, meta),
  error: (message: string, meta?: Record<string, unknown>) => write('error', message, meta),
  /** Expuesto solo para pruebas (verificar la redacción sin depender de console.*). */
  _redactForTest: redact,
};
