/**
 * ZÉNITH — Identidad verificada (cliente y motorizado).
 *
 * Regla: las dos partes están verificadas. Sin verificación no hay pedido.
 *   Cliente:    DNI + celular verificado por WhatsApp + foto DNI adelante + selfie con DNI.
 *   Motorizado: lo mismo + DNI atrás + foto de la moto con placa (además de sus
 *               documentos de siempre: brevete, vehículo, etc. en driver-documents).
 *
 * Privacidad (Ley 29733): las fotos solo las ve el admin; nunca se muestran en la app,
 * nunca se escriben en el log, y el DNI/celular solo salen enmascarados fuera del admin.
 */
import fs from 'fs';
import path from 'path';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { HttpError } from './http-error';
import { consumeWhatsappCode, sendWhatsappCode } from './whatsapp.service';

export const IDENTITY_UPLOAD_ROOT = path.join(process.cwd(), 'uploads', 'identity');

export type IdentityDocKind = 'DNI_FRONT' | 'DNI_BACK' | 'SELFIE_DNI' | 'PLATE';
export const ALL_DOC_KINDS: IdentityDocKind[] = ['DNI_FRONT', 'DNI_BACK', 'SELFIE_DNI', 'PLATE'];
export type IdentityStatus = 'INCOMPLETE' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';

export const requiredDocs = (role: string): IdentityDocKind[] =>
  role === 'driver' ? ['DNI_FRONT', 'DNI_BACK', 'SELFIE_DNI', 'PLATE'] : ['DNI_FRONT', 'SELFIE_DNI'];

type Exec = Pick<PoolConnection, 'query' | 'execute'>;

// ---------------------------------------------------------------- Validación

export const normalizeDni = (raw: unknown): string => {
  const d = typeof raw === 'string' || typeof raw === 'number' ? String(raw).replace(/\D/g, '') : '';
  if (!/^\d{8}$/.test(d)) throw new HttpError(400, 'El DNI debe tener 8 dígitos.');
  return d;
};

export const maskDni = (dni: string | null | undefined): string | null => (dni ? `****${dni.slice(-4)}` : null);
export const maskPhone = (phone: string | null | undefined): string | null =>
  phone ? `${phone.slice(0, 3)} *** ${phone.slice(-3)}` : null;

export const isBlacklisted = async (exec: Exec, kind: 'DNI' | 'PHONE', value: string): Promise<boolean> => {
  const [rows] = await exec.query<RowDataPacket[]>('SELECT 1 FROM identity_blacklist WHERE kind = ? AND value = ? LIMIT 1', [kind, value]);
  return Boolean(rows[0]);
};

/** DNI libre y fuera de lista negra. `exceptUserId`: el propio usuario (para no chocar consigo mismo). */
export const assertDniAvailable = async (exec: Exec, dni: string, exceptUserId?: string): Promise<void> => {
  if (await isBlacklisted(exec, 'DNI', dni)) throw new HttpError(403, 'Este DNI no puede registrarse en ZÉNITH. Escribe a soporte.');
  const [rows] = await exec.query<RowDataPacket[]>('SELECT id FROM users WHERE dni = ? LIMIT 1', [dni]);
  if (rows[0] && rows[0].id !== exceptUserId) throw new HttpError(409, 'Este DNI ya tiene una cuenta.');
};

export const assertPhoneAvailable = async (exec: Exec, phone: string, exceptUserId?: string): Promise<void> => {
  if (await isBlacklisted(exec, 'PHONE', phone)) throw new HttpError(403, 'Este celular no puede registrarse en ZÉNITH. Escribe a soporte.');
  const [rows] = await exec.query<RowDataPacket[]>('SELECT id FROM users WHERE phone = ? LIMIT 1', [phone]);
  if (rows[0] && rows[0].id !== exceptUserId) throw new HttpError(409, 'Este celular ya tiene una cuenta.');
};

// ---------------------------------------------------------------- Estado

export interface IdentityView {
  role: string;
  dniMasked: string | null;
  hasDni: boolean;
  phoneMasked: string | null;
  phoneVerified: boolean;
  requiredDocs: IdentityDocKind[];
  uploadedDocs: IdentityDocKind[];
  status: IdentityStatus;
  rejectionReason: string | null;
  /** Ya puede pedir (cliente) o enviar sus documentos para aprobación (motorizado). */
  complete: boolean;
}

const loadUser = async (exec: Exec, userId: string, lock = false): Promise<RowDataPacket> => {
  const [rows] = await exec.query<RowDataPacket[]>(
    `SELECT id, role, dni, phone, phone_verified, identity_status, identity_rejection_reason, is_blocked
     FROM users WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [userId]
  );
  if (!rows[0]) throw new HttpError(404, 'Cuenta no encontrada.');
  return rows[0];
};

const uploadedKinds = async (exec: Exec, userId: string): Promise<IdentityDocKind[]> => {
  const [rows] = await exec.query<RowDataPacket[]>('SELECT kind FROM identity_documents WHERE user_id = ?', [userId]);
  return rows.map((r) => r.kind as IdentityDocKind);
};

const buildView = (u: RowDataPacket, uploaded: IdentityDocKind[]): IdentityView => {
  const req = requiredDocs(String(u.role));
  const status = u.identity_status as IdentityStatus;
  const docsOk = req.every((k) => uploaded.includes(k));
  return {
    role: String(u.role),
    dniMasked: maskDni(u.dni),
    hasDni: Boolean(u.dni),
    phoneMasked: maskPhone(u.phone),
    phoneVerified: Number(u.phone_verified) === 1,
    requiredDocs: req,
    uploadedDocs: uploaded,
    status,
    rejectionReason: status === 'REJECTED' ? (u.identity_rejection_reason ?? null) : null,
    complete: Boolean(u.dni) && Number(u.phone_verified) === 1 && docsOk && (status === 'SUBMITTED' || status === 'APPROVED'),
  };
};

export const getIdentity = async (userId: string): Promise<IdentityView> => {
  const pool = getPool();
  const u = await loadUser(pool, userId);
  return buildView(u, await uploadedKinds(pool, userId));
};

/**
 * Recalcula el estado tras un cambio. Con todo completo pasa a SUBMITTED (para revisión
 * del admin); un APPROVED se mantiene salvo que falte algo.
 */
const refreshStatus = async (conn: Exec, userId: string): Promise<void> => {
  const u = await loadUser(conn, userId, true);
  const uploaded = await uploadedKinds(conn, userId);
  const ready = Boolean(u.dni) && Number(u.phone_verified) === 1 && requiredDocs(String(u.role)).every((k) => uploaded.includes(k));
  const current = u.identity_status as IdentityStatus;
  let next: IdentityStatus = current;
  if (!ready) next = current === 'REJECTED' ? 'REJECTED' : 'INCOMPLETE';
  else if (current === 'INCOMPLETE' || current === 'REJECTED') next = 'SUBMITTED';
  if (next !== current) {
    await conn.execute(
      `UPDATE users SET identity_status = ?, identity_submitted_at = IF(? = 'SUBMITTED', NOW(3), identity_submitted_at) WHERE id = ?`,
      [next, next, userId]
    );
  }
};

// ---------------------------------------------------------------- Cuentas que ya existían

/** Cuenta antigua: manda el código de WhatsApp al celular que quiere verificar. */
export const startPhoneVerification = async (userId: string, phone: string): Promise<void> => {
  await assertPhoneAvailable(getPool(), phone, userId);
  await sendWhatsappCode(phone, 'VERIFY_PHONE');
};

/** Cuenta antigua: guarda DNI + celular verificado (una sola vez). */
export const completeDniAndPhone = async (userId: string, rawDni: unknown, phone: string, code: unknown): Promise<IdentityView> => {
  const dni = normalizeDni(rawDni);
  await withTransaction(async (conn) => {
    const u = await loadUser(conn, userId, true);
    if (u.dni && u.dni !== dni) throw new HttpError(409, 'Tu cuenta ya tiene otro DNI registrado. Escribe a soporte.');
    await assertDniAvailable(conn, dni, userId);
    await assertPhoneAvailable(conn, phone, userId);
    await consumeWhatsappCode(conn, phone, 'VERIFY_PHONE', code);
    await conn.execute(
      'UPDATE users SET dni = ?, phone = ?, phone_verified = 1, phone_verified_at = NOW(3) WHERE id = ?',
      [dni, phone, userId]
    );
    await conn.execute(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id) VALUES (?, ?, 'IDENTITY_PHONE_VERIFIED', 'user', ?)`,
      [userId, String(u.role), userId]
    );
    await refreshStatus(conn, userId);
  });
  return getIdentity(userId);
};

// ---------------------------------------------------------------- Fotos (privadas)

const safeUnlink = (rel: string) => {
  const full = path.join(IDENTITY_UPLOAD_ROOT, rel);
  if (full.startsWith(IDENTITY_UPLOAD_ROOT)) fs.promises.unlink(full).catch(() => undefined);
};

/** Guarda las fotos recibidas (ya escritas en disco por multer). Reemplaza la anterior del mismo tipo. */
export const saveIdentityPhotos = async (userId: string, files: Partial<Record<IdentityDocKind, string>>): Promise<IdentityView> => {
  const entries = Object.entries(files).filter(([, rel]) => Boolean(rel)) as [IdentityDocKind, string][];
  const u0 = await loadUser(getPool(), userId);
  const allowed = requiredDocs(String(u0.role));
  for (const [kind, rel] of entries) {
    if (!allowed.includes(kind)) {
      safeUnlink(rel);
      throw new HttpError(400, 'Esa foto no corresponde a tu tipo de cuenta.');
    }
  }
  if (entries.length === 0) throw new HttpError(400, 'Sube al menos una foto.');
  const replaced: string[] = [];
  await withTransaction(async (conn) => {
    const u = await loadUser(conn, userId, true);
    if (u.identity_status === 'APPROVED') throw new HttpError(409, 'Tu identidad ya está aprobada. Para cambiar una foto escribe a soporte.');
    for (const [kind, rel] of entries) {
      const [old] = await conn.query<RowDataPacket[]>('SELECT file_path FROM identity_documents WHERE user_id = ? AND kind = ?', [userId, kind]);
      if (old[0]) replaced.push(String(old[0].file_path));
      await conn.execute(
        `INSERT INTO identity_documents (user_id, kind, file_path) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE file_path = VALUES(file_path), uploaded_at = NOW(3)`,
        [userId, kind, rel]
      );
    }
    await refreshStatus(conn, userId);
  });
  replaced.forEach(safeUnlink); // la foto vieja no se guarda (minimizar datos personales)
  return getIdentity(userId);
};

/** Ruta en disco de una foto. Solo la llama la ruta de admin. */
export const resolveIdentityPhoto = async (userId: string, kind: string): Promise<string> => {
  if (!/^[a-zA-Z0-9_-]+$/.test(userId)) throw new HttpError(400, 'Id inválido.');
  if (!ALL_DOC_KINDS.includes(kind as IdentityDocKind)) throw new HttpError(400, 'Documento inválido.');
  const [rows] = await getPool().query<RowDataPacket[]>('SELECT file_path FROM identity_documents WHERE user_id = ? AND kind = ?', [userId, kind]);
  if (!rows[0]) throw new HttpError(404, 'Esa foto no existe.');
  const full = path.join(IDENTITY_UPLOAD_ROOT, String(rows[0].file_path));
  if (!full.startsWith(IDENTITY_UPLOAD_ROOT) || !fs.existsSync(full)) throw new HttpError(404, 'Archivo no encontrado.');
  return full;
};

// ---------------------------------------------------------------- Reglas de uso

/** Cliente: sin identidad completa no puede pedir. Se llama dentro de la transacción de createRide. */
export const assertCanOrder = async (conn: Exec, userId: string): Promise<void> => {
  const u = await loadUser(conn, userId);
  if (!u.dni || Number(u.phone_verified) !== 1) {
    throw new HttpError(403, 'Antes de pedir, verifica tu DNI y tu celular. Ve a "Verificar mi identidad".');
  }
  if (u.identity_status === 'REJECTED') {
    throw new HttpError(403, `Tu verificación fue rechazada${u.identity_rejection_reason ? `: ${u.identity_rejection_reason}` : ''}. Vuelve a subir tus fotos.`);
  }
  if (u.identity_status === 'SUBMITTED') {
    throw new HttpError(403, IN_REVIEW_ORDER);
  }
  if (u.identity_status !== 'APPROVED') {
    throw new HttpError(403, 'Antes de pedir, sube tu foto de DNI y tu selfie con el DNI.');
  }
};

/** Mensajes cuando las fotos ya llegaron pero el admin aún no aprueba. */
export const IN_REVIEW_ORDER = 'Tu identidad está en revisión. Podrás pedir cuando el administrador la apruebe.';
const IN_REVIEW_ONLINE = 'Tu identidad está en revisión. Podrás conectarte cuando el administrador la apruebe.';

/**
 * Motorizado: sin identidad completa no puede enviar documentos.
 * Para conectarse (requireApproved) además la identidad debe estar APROBADA por el admin.
 */
export const assertDriverIdentity = async (
  exec: Exec, driverId: string, opts: { requireApproved?: boolean } = {}
): Promise<void> => {
  const u = await loadUser(exec, driverId);
  const uploaded = await uploadedKinds(exec, driverId);
  if (!u.dni || Number(u.phone_verified) !== 1) {
    throw new HttpError(403, 'Primero verifica tu DNI y tu celular en "Verificar mi identidad".');
  }
  if (!requiredDocs('driver').every((k) => uploaded.includes(k))) {
    throw new HttpError(403, 'Primero sube tus fotos de verificación: DNI adelante y atrás, selfie con DNI y moto con placa.');
  }
  if (u.identity_status === 'REJECTED') throw new HttpError(403, 'Tu verificación de identidad fue rechazada. Vuelve a subir tus fotos.');
  if (opts.requireApproved && u.identity_status !== 'APPROVED') throw new HttpError(403, IN_REVIEW_ONLINE);
};

// ---------------------------------------------------------------- Bloqueo definitivo (lista negra)

/** Bloquea la cuenta para siempre y pone su DNI y celular en lista negra. Dentro de una transacción. */
export const banUser = async (conn: Exec, userId: string, reason: string, actorId: string | null): Promise<void> => {
  const u = await loadUser(conn, userId, true);
  await conn.execute('UPDATE users SET is_blocked = 1 WHERE id = ?', [userId]);
  if (u.dni) {
    await conn.execute(
      'INSERT IGNORE INTO identity_blacklist (kind, value, reason, source_user_id, created_by) VALUES (\'DNI\', ?, ?, ?, ?)',
      [u.dni, reason.slice(0, 255), userId, actorId]
    );
  }
  if (u.phone) {
    await conn.execute(
      'INSERT IGNORE INTO identity_blacklist (kind, value, reason, source_user_id, created_by) VALUES (\'PHONE\', ?, ?, ?, ?)',
      [u.phone, reason.slice(0, 255), userId, actorId]
    );
  }
  await conn.execute('UPDATE refresh_tokens SET revoked_at = NOW(3) WHERE user_id = ? AND revoked_at IS NULL', [userId]);
  await conn.execute(
    `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, 'USER_BANNED', 'user', ?, ?)`,
    [actorId ?? 'SYSTEM', actorId ? 'ADMIN' : 'SYSTEM', userId, JSON.stringify({ reason })]
  );
};

// ---------------------------------------------------------------- Admin

export interface IdentityReviewItem {
  userId: string;
  fullName: string;
  role: string;
  dni: string | null;
  phone: string | null;
  phoneVerified: boolean;
  status: IdentityStatus;
  uploadedDocs: IdentityDocKind[];
  submittedAt: string | null;
}

export const listIdentityForAdmin = async (status: unknown): Promise<IdentityReviewItem[]> => {
  const st = typeof status === 'string' && ['INCOMPLETE', 'SUBMITTED', 'APPROVED', 'REJECTED'].includes(status) ? status : 'SUBMITTED';
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT u.id, u.full_name, u.role, u.dni, u.phone, u.phone_verified, u.identity_status, u.identity_submitted_at,
            GROUP_CONCAT(d.kind) AS kinds
     FROM users u LEFT JOIN identity_documents d ON d.user_id = u.id
     WHERE u.identity_status = ? AND u.is_admin = 0
     GROUP BY u.id ORDER BY u.identity_submitted_at ASC LIMIT 200`, [st]
  );
  return rows.map((r) => ({
    userId: String(r.id),
    fullName: String(r.full_name),
    role: String(r.role),
    dni: r.dni ?? null,
    phone: r.phone ?? null,
    phoneVerified: Number(r.phone_verified) === 1,
    status: r.identity_status as IdentityStatus,
    uploadedDocs: r.kinds ? (String(r.kinds).split(',') as IdentityDocKind[]) : [],
    submittedAt: r.identity_submitted_at ? new Date(r.identity_submitted_at).toISOString() : null,
  }));
};

export const reviewIdentity = async (userId: string, adminId: string, approve: unknown, reason: unknown): Promise<void> => {
  const ok = approve === true;
  const why = typeof reason === 'string' ? reason.trim().slice(0, 255) : '';
  if (!ok && why.length < 5) throw new HttpError(400, 'Escribe el motivo del rechazo (se le mostrará al usuario).');
  await withTransaction(async (conn) => {
    const u = await loadUser(conn, userId, true);
    if (u.identity_status !== 'SUBMITTED' && u.identity_status !== 'APPROVED') {
      throw new HttpError(409, 'Esta cuenta todavía no envió su verificación completa.');
    }
    await conn.execute(
      `UPDATE users SET identity_status = ?, identity_rejection_reason = ?, identity_reviewed_by = ?, identity_reviewed_at = NOW(3) WHERE id = ?`,
      [ok ? 'APPROVED' : 'REJECTED', ok ? null : why, adminId, userId]
    );
    await conn.execute(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, 'ADMIN', ?, 'user', ?, ?)`,
      [adminId, ok ? 'IDENTITY_APPROVED' : 'IDENTITY_REJECTED', userId, JSON.stringify(ok ? {} : { reason: why })]
    );
  });
};
