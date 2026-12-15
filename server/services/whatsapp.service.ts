/**
 * ZÉNITH — Códigos de verificación por WhatsApp (Cloud API de Meta).
 *
 * Plantilla de categoría AUTENTICACIÓN: Meta fija el texto
 *   "1234 es tu código de verificación. Por tu seguridad, no lo compartas."
 * (no se puede personalizar). Solo se manda el código como parámetro.
 *
 * Variables de entorno (las pega el dueño en cPanel):
 *   WHATSAPP_TOKEN            token permanente de Meta
 *   WHATSAPP_PHONE_NUMBER_ID  id del número de ZÉNITH en WhatsApp Business
 *   WHATSAPP_TEMPLATE_NAME    nombre de la plantilla de autenticación aprobada
 *   WHATSAPP_TEMPLATE_LANG    idioma de la plantilla (por defecto "es")
 *   WHATSAPP_PROVIDER=console solo para desarrollo: escribe el código en el log.
 *                             En producción (NODE_ENV=production) NUNCA se acepta.
 */
import crypto from 'crypto';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { isProduction, maskPhone } from './mask';
import { jwtSecret } from './auth.service';

export type WhatsappPurpose = 'REGISTER' | 'RESET_PASSWORD' | 'VERIFY_PHONE';

export const WA_CODE_LENGTH = 4;
const CODE_TTL_MIN = 10;
/** Intentos con código equivocado antes de bloquear 1 hora. */
const MAX_ATTEMPTS = 3;
/** 1 envío + 3 reenvíos por hora; el siguiente pedido bloquea 1 hora. */
const MAX_SENDS_PER_HOUR = 4;
const LOCK_MINUTES = 60;

const GRAPH_URL = process.env.WHATSAPP_GRAPH_URL || 'https://graph.facebook.com/v21.0';

export interface WhatsappSender {
  sendCode(phoneE164: string, code: string): Promise<void>;
}

class CloudApiSender implements WhatsappSender {
  constructor(
    private readonly token: string,
    private readonly phoneNumberId: string,
    private readonly template: string,
    private readonly lang: string,
  ) {}

  async sendCode(phoneE164: string, code: string): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${GRAPH_URL}/${encodeURIComponent(this.phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phoneE164.replace(/^\+/, ''),
          type: 'template',
          template: {
            name: this.template,
            language: { code: this.lang },
            components: [
              { type: 'body', parameters: [{ type: 'text', text: code }] },
              // Botón "Copiar código" de la plantilla de autenticación.
              { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
            ],
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new HttpError(502, 'No se pudo enviar el código por WhatsApp. Intenta de nuevo.');
    }
    if (!res.ok) {
      // Error completo de Meta para diagnosticar; nunca el número del cliente ni el código de verificación.
      const body = (await res.json().catch(() => null)) as {
        error?: { code?: number; error_subcode?: number; type?: string; message?: string; fbtrace_id?: string;
          error_data?: { details?: string } };
      } | null;
      const e = body?.error;
      const clean = (s: unknown) => String(s ?? '').replace(/\d{6,}/g, '[num]').slice(0, 300);
      console.error(
        `[WHATSAPP] Meta respondió ${res.status} (error ${e?.code ?? '?'}` +
        `${e?.error_subcode ? `/${e.error_subcode}` : ''}) tipo=${e?.type ?? '?'} ` +
        `mensaje="${clean(e?.message)}" detalle="${clean(e?.error_data?.details)}" fbtrace=${e?.fbtrace_id ?? '?'} ` +
        `plantilla=${this.template} idioma=${this.lang}`
      );
      throw new HttpError(502, 'No se pudo enviar el código por WhatsApp. Revisa que el número tenga WhatsApp.');
    }
  }
}

class ConsoleSender implements WhatsappSender {
  async sendCode(phoneE164: string, code: string): Promise<void> {
    // Doble candado: aunque alguien la cree a mano, en producción nunca escribe el código.
    if (isProduction()) throw new HttpError(503, 'La verificación por WhatsApp aún no está disponible. Intenta más tarde.');
    console.error(`[WHATSAPP-PRUEBA] a ${maskPhone(phoneE164)}: ${code} es tu código de verificación.`);
  }
}

let override: WhatsappSender | null = null;
/** Solo para pruebas. */
export const setWhatsappSender = (s: WhatsappSender | null): void => {
  override = s;
};

export const getWhatsappSender = (): WhatsappSender => {
  if (override) return override;
  // Se limpian espacios y saltos de línea: al pegar en cPanel es fácil dejar uno al final,
  // y Meta trata "123 " como otro objeto (error 100/33).
  const env = (k: string) => (process.env[k] || '').trim();
  const token = env('WHATSAPP_TOKEN');
  const phoneNumberId = env('WHATSAPP_PHONE_NUMBER_ID');
  const template = env('WHATSAPP_TEMPLATE_NAME');
  if (token && phoneNumberId && template) {
    return new CloudApiSender(token, phoneNumberId, template, env('WHATSAPP_TEMPLATE_LANG') || 'es');
  }
  if (process.env.WHATSAPP_PROVIDER === 'console' && !isProduction()) return new ConsoleSender();
  throw new HttpError(503, 'La verificación por WhatsApp aún no está disponible. Intenta más tarde.');
};

const hashCode = (phone: string, purpose: WhatsappPurpose, code: string) =>
  crypto.createHash('sha256').update(`${jwtSecret()}|wa|${phone}|${purpose}|${code}`).digest('hex');

type Exec = Pick<PoolConnection, 'query' | 'execute'>;

const assertNotLocked = async (exec: Exec, phone: string): Promise<void> => {
  const [rows] = await exec.query<RowDataPacket[]>(
    'SELECT TIMESTAMPDIFF(MINUTE, NOW(3), locked_until) AS mins FROM whatsapp_otp_locks WHERE phone = ? AND locked_until > NOW(3)',
    [phone]
  );
  if (rows[0]) {
    const mins = Math.max(1, Number(rows[0].mins) + 1);
    throw new HttpError(429, `Por seguridad, este número está bloqueado ${mins} min. Intenta después.`);
  }
};

const lock = async (exec: Exec, phone: string, reason: 'ATTEMPTS' | 'RESENDS'): Promise<void> => {
  await exec.execute(
    `INSERT INTO whatsapp_otp_locks (phone, locked_until, reason) VALUES (?, NOW(3) + INTERVAL ${LOCK_MINUTES} MINUTE, ?)
     ON DUPLICATE KEY UPDATE locked_until = VALUES(locked_until), reason = VALUES(reason)`,
    [phone, reason]
  );
};

/** Genera y envía un código de 4 dígitos por WhatsApp. */
export const sendWhatsappCode = async (phone: string, purpose: WhatsappPurpose): Promise<void> => {
  const pool = getPool();
  await assertNotLocked(pool, phone);
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT COUNT(*) AS n FROM whatsapp_otps WHERE phone = ? AND created_at > NOW(3) - INTERVAL 1 HOUR',
    [phone]
  );
  if (Number(rows[0]?.n || 0) >= MAX_SENDS_PER_HOUR) {
    await lock(pool, phone, 'RESENDS');
    throw new HttpError(429, `Pediste demasiados códigos. Este número queda bloqueado ${LOCK_MINUTES} min.`);
  }
  const sender = getWhatsappSender(); // falla antes de guardar nada si WhatsApp no está configurado
  const code = crypto.randomInt(0, 10 ** WA_CODE_LENGTH).toString().padStart(WA_CODE_LENGTH, '0');
  // Un código nuevo invalida los anteriores del mismo propósito.
  await pool.execute('UPDATE whatsapp_otps SET used_at = NOW(3) WHERE phone = ? AND purpose = ? AND used_at IS NULL', [phone, purpose]);
  await pool.execute(
    `INSERT INTO whatsapp_otps (phone, purpose, code_hash, expires_at) VALUES (?, ?, ?, NOW(3) + INTERVAL ${CODE_TTL_MIN} MINUTE)`,
    [phone, purpose, hashCode(phone, purpose, code)]
  );
  await sender.sendCode(phone, code);
};

/**
 * Verifica y CONSUME el código (sirve una sola vez). Llamar dentro de la transacción
 * que crea/actualiza la cuenta. Un intento fallido se guarda aparte (fuera de la
 * transacción) para que no se deshaga al lanzar el error.
 */
export const consumeWhatsappCode = async (
  conn: PoolConnection, phone: string, purpose: WhatsappPurpose, code: unknown,
): Promise<void> => {
  if (typeof code !== 'string' || !new RegExp(`^\\d{${WA_CODE_LENGTH}}$`).test(code)) {
    throw new HttpError(400, `El código tiene ${WA_CODE_LENGTH} números.`);
  }
  await assertNotLocked(conn, phone);
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT id, code_hash, attempts FROM whatsapp_otps
     WHERE phone = ? AND purpose = ? AND used_at IS NULL AND expires_at > NOW(3)
     ORDER BY id DESC LIMIT 1`,
    [phone, purpose]
  );
  const otp = rows[0];
  if (!otp) throw new HttpError(400, 'El código venció o no existe. Pide uno nuevo.');

  const ok = crypto.timingSafeEqual(Buffer.from(String(otp.code_hash), 'hex'), Buffer.from(hashCode(phone, purpose, code), 'hex'));
  if (!ok) {
    const pool = getPool();
    const attempts = Number(otp.attempts) + 1;
    await pool.execute('UPDATE whatsapp_otps SET attempts = ? WHERE id = ?', [attempts, otp.id]);
    if (attempts >= MAX_ATTEMPTS) {
      await pool.execute('UPDATE whatsapp_otps SET used_at = NOW(3) WHERE id = ?', [otp.id]);
      await lock(pool, phone, 'ATTEMPTS');
      throw new HttpError(429, `Código incorrecto ${MAX_ATTEMPTS} veces. Este número queda bloqueado ${LOCK_MINUTES} min.`);
    }
    throw new HttpError(400, `Código incorrecto. Te quedan ${MAX_ATTEMPTS - attempts} intento(s).`);
  }
  // Marcar como usado solo si nadie lo usó antes (evita usar el mismo código dos veces a la vez).
  const [upd] = await conn.execute<ResultSetHeader>('UPDATE whatsapp_otps SET used_at = NOW(3) WHERE id = ? AND used_at IS NULL', [otp.id]);
  if (upd.affectedRows !== 1) throw new HttpError(400, 'El código ya se usó. Pide uno nuevo.');
};
