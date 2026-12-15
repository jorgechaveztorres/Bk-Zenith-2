/**
 * ZÉNITH — Errores que reporta la app desde el celular.
 *
 * La app manda: tipo, mensaje, pila (stack), pantalla, versión y plataforma.
 * Antes de guardar se limpia todo texto: sin correos, teléfonos, coordenadas,
 * tokens ni parámetros de URL. Nunca se guardan nombres ni rutas del viaje.
 */
import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import { HttpError } from './http-error';

export const CLIENT_ERROR_KINDS = ['crash', 'js_error', 'unhandled', 'api'] as const;
export type ClientErrorKind = typeof CLIENT_ERROR_KINDS[number];

const RETENTION_DAYS = 30;

/** Quita datos personales y secretos de un texto libre. */
export const scrubText = (raw: unknown, max: number): string => {
  let s = String(raw ?? '');
  s = s
    .replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+\.[a-z]{2,}/gi, '[correo]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [token]')
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"')]*/gi, '$1')
    .replace(/-?\d{1,3}\.\d{4,}/g, '[coord]')
    .replace(/\+?\d[\d\s-]{6,}\d/g, '[num]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[clave]');
  return s.slice(0, max);
};

/** "/rides/3f2a.../track?x=1" -> "/rides/:id/track". */
export const scrubScreen = (raw: unknown): string | null => {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const path = s.replace(/^[a-z]+:\/\/[^/]+/i, '').split(/[?]/)[0];
  return path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\d{3,}/g, ':n')
    .slice(0, 120);
};

const short = (raw: unknown, max: number): string | null => {
  const s = String(raw ?? '').replace(/[^\w.\- ]/g, '').trim().slice(0, max);
  return s || null;
};

export interface ClientErrorInput {
  kind?: unknown;
  message?: unknown;
  stack?: unknown;
  screen?: unknown;
  appVersion?: unknown;
  platform?: unknown;
}

export interface ClientErrorSession {
  sub?: string;
  role?: string;
  adm?: boolean;
}

export const ClientErrorService = {
  async record(input: ClientErrorInput, session?: ClientErrorSession | null): Promise<void> {
    const kind = CLIENT_ERROR_KINDS.includes(input.kind as ClientErrorKind) ? (input.kind as ClientErrorKind) : null;
    if (!kind) throw new HttpError(400, 'Tipo de error inválido.');
    const message = scrubText(input.message, 500).trim();
    if (!message) throw new HttpError(400, 'Falta el mensaje del error.');
    const stack = input.stack ? scrubText(input.stack, 4000) : null;
    const screen = scrubScreen(input.screen);
    // Misma huella para el mismo error en la misma pantalla: sirve para agrupar.
    const firstFrame = (stack || '').split('\n').find((l) => /at |@/.test(l))?.trim() || '';
    const fingerprint = crypto.createHash('sha1').update(`${kind}|${message.replace(/\d+/g, '0')}|${firstFrame}|${screen ?? ''}`).digest('hex');
    const role = session ? (session.adm ? 'admin' : short(session.role, 16)) : null;

    const pool = getPool();
    await pool.execute(
      `INSERT INTO client_errors (fingerprint, kind, role, user_id, app_version, platform, screen, message, stack)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [fingerprint, kind, role, session?.sub ? String(session.sub).slice(0, 64) : null,
        short(input.appVersion, 32), short(input.platform, 16), screen, message, stack],
    );
    // Limpieza barata: 1 de cada 50 reportes borra lo que pasó los 30 días.
    if (Math.random() < 0.02) {
      await pool.execute(`DELETE FROM client_errors WHERE created_at < (NOW() - INTERVAL ${RETENTION_DAYS} DAY) LIMIT 1000`);
    }
  },

  /** Resumen para el admin: errores agrupados, el más reciente primero. */
  async summary(days = 7, limit = 50) {
    const d = Math.min(Math.max(Math.floor(days) || 7, 1), RETENTION_DAYS);
    const l = Math.min(Math.max(Math.floor(limit) || 50, 1), 200);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT fingerprint, kind, screen,
              MAX(message) AS message, COUNT(*) AS total, COUNT(DISTINCT user_id) AS users,
              GROUP_CONCAT(DISTINCT role) AS roles, GROUP_CONCAT(DISTINCT app_version) AS versions,
              MIN(created_at) AS first_seen, MAX(created_at) AS last_seen
         FROM client_errors
        WHERE created_at >= (NOW() - INTERVAL ? DAY)
        GROUP BY fingerprint, kind, screen
        ORDER BY last_seen DESC
        LIMIT ?`,
      [d, l],
    );
    return rows.map((r) => ({
      fingerprint: r.fingerprint as string,
      kind: r.kind as string,
      screen: (r.screen as string | null) ?? null,
      message: r.message as string,
      total: Number(r.total),
      users: Number(r.users),
      roles: r.roles ? String(r.roles).split(',') : [],
      versions: r.versions ? String(r.versions).split(',') : [],
      firstSeen: r.first_seen,
      lastSeen: r.last_seen,
    }));
  },

  /** Último caso completo (con pila) de un grupo, para depurar. */
  async latest(fingerprint: string) {
    if (!/^[0-9a-f]{40}$/.test(fingerprint)) throw new HttpError(400, 'Huella inválida.');
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT created_at, kind, role, app_version, platform, screen, message, stack
         FROM client_errors WHERE fingerprint = ? ORDER BY id DESC LIMIT 1`,
      [fingerprint],
    );
    if (!rows[0]) throw new HttpError(404, 'No hay errores con esa huella.');
    return rows[0];
  },
};
