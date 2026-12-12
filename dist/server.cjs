var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// server.ts
var import_express23 = __toESM(require("express"), 1);
var import_path11 = __toESM(require("path"), 1);

// server/app.ts
var import_express22 = __toESM(require("express"), 1);

// server/middlewares/security.middleware.ts
var import_helmet = __toESM(require("helmet"), 1);
var import_cors = __toESM(require("cors"), 1);
var import_express_rate_limit = __toESM(require("express-rate-limit"), 1);

// server/services/auth.service.ts
var import_crypto2 = __toESM(require("crypto"), 1);
var import_fs2 = __toESM(require("fs"), 1);
var import_path2 = __toESM(require("path"), 1);
var import_bcryptjs = __toESM(require("bcryptjs"), 1);
var import_jsonwebtoken = __toESM(require("jsonwebtoken"), 1);

// server/config/mysql.ts
var import_promise = __toESM(require("mysql2/promise"), 1);
var pool = null;
var getPool = () => {
  if (pool) return pool;
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  if (!DB_USER || !DB_PASSWORD || !DB_NAME) {
    throw new Error("Faltan variables DB_USER, DB_PASSWORD o DB_NAME para conectar a MySQL.");
  }
  pool = import_promise.default.createPool({
    host: DB_HOST || "localhost",
    port: DB_PORT ? parseInt(DB_PORT, 10) : 3306,
    user: DB_USER,
    password: DB_PASSWORD,
    database: DB_NAME,
    waitForConnections: true,
    connectionLimit: 8,
    timezone: "Z",
    charset: "utf8mb4",
    dateStrings: false
  });
  pool.on("connection", (conn) => {
    conn.query("SET time_zone = '+00:00'");
  });
  return pool;
};
var withTransaction = async (fn) => {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
};
var closePool = async () => {
  if (pool) {
    await pool.end();
    pool = null;
  }
};

// server/services/email.service.ts
var ConsoleEmail = class {
  async send(to, subject, text) {
    console.error(`[EMAIL-PRUEBA] a ${to} | ${subject}: ${text}`);
  }
};
var SmtpEmail = class {
  constructor() {
    this.transport_ = null;
    const from = process.env.EMAIL_FROM;
    if (!from) throw new Error("Configura EMAIL_FROM (remitente) para enviar correos.");
    this.from = from;
  }
  transport() {
    if (!this.transport_) {
      const host = process.env.SMTP_HOST;
      const port = Number(process.env.SMTP_PORT || 587);
      const user = process.env.SMTP_USER;
      const pass = process.env.SMTP_PASS;
      if (!host || !user || !pass) {
        throw new Error("Configura SMTP_HOST, SMTP_USER y SMTP_PASS para enviar correos.");
      }
      const nodemailer = require("nodemailer");
      this.transport_ = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } });
    }
    return this.transport_;
  }
  async send(to, subject, text) {
    const transport = this.transport();
    try {
      await transport.sendMail({ from: this.from, to, subject, text });
    } catch (err) {
      console.error(`[EMAIL-SMTP] No se pudo enviar a ${to}:`, err.message);
      throw new Error("No se pudo enviar el correo. Intenta de nuevo en un momento.");
    }
  }
};
var sender = null;
var getEmailSender = () => {
  if (sender) return sender;
  const provider = (process.env.EMAIL_PROVIDER || "console").toLowerCase();
  switch (provider) {
    case "console":
      sender = new ConsoleEmail();
      break;
    case "smtp":
      sender = new SmtpEmail();
      break;
    default:
      throw new Error(`Proveedor de correo no soportado: ${provider}`);
  }
  return sender;
};

// server/services/whatsapp.service.ts
var import_crypto = __toESM(require("crypto"), 1);

// server/services/http-error.ts
var HttpError = class extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
};

// server/services/whatsapp.service.ts
var WA_CODE_LENGTH = 4;
var CODE_TTL_MIN = 10;
var MAX_ATTEMPTS = 3;
var MAX_SENDS_PER_HOUR = 4;
var LOCK_MINUTES = 60;
var GRAPH_URL = process.env.WHATSAPP_GRAPH_URL || "https://graph.facebook.com/v21.0";
var CloudApiSender = class {
  constructor(token, phoneNumberId, template, lang) {
    this.token = token;
    this.phoneNumberId = phoneNumberId;
    this.template = template;
    this.lang = lang;
  }
  async sendCode(phoneE164, code) {
    let res;
    try {
      res = await fetch(`${GRAPH_URL}/${encodeURIComponent(this.phoneNumberId)}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: phoneE164.replace(/^\+/, ""),
          type: "template",
          template: {
            name: this.template,
            language: { code: this.lang },
            components: [
              { type: "body", parameters: [{ type: "text", text: code }] },
              // Botón "Copiar código" de la plantilla de autenticación.
              { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] }
            ]
          }
        }),
        signal: AbortSignal.timeout(1e4)
      });
    } catch {
      throw new HttpError(502, "No se pudo enviar el c\xF3digo por WhatsApp. Intenta de nuevo.");
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      const e = body?.error;
      const clean = (s) => String(s ?? "").replace(/\d{6,}/g, "[num]").slice(0, 300);
      console.error(
        `[WHATSAPP] Meta respondi\xF3 ${res.status} (error ${e?.code ?? "?"}${e?.error_subcode ? `/${e.error_subcode}` : ""}) tipo=${e?.type ?? "?"} mensaje="${clean(e?.message)}" detalle="${clean(e?.error_data?.details)}" fbtrace=${e?.fbtrace_id ?? "?"} plantilla=${this.template} idioma=${this.lang}`
      );
      throw new HttpError(502, "No se pudo enviar el c\xF3digo por WhatsApp. Revisa que el n\xFAmero tenga WhatsApp.");
    }
  }
};
var ConsoleSender = class {
  async sendCode(phoneE164, code) {
    console.error(`[WHATSAPP-PRUEBA] a ${phoneE164}: ${code} es tu c\xF3digo de verificaci\xF3n.`);
  }
};
var override = null;
var getWhatsappSender = () => {
  if (override) return override;
  const env = (k) => (process.env[k] || "").trim();
  const token = env("WHATSAPP_TOKEN");
  const phoneNumberId = env("WHATSAPP_PHONE_NUMBER_ID");
  const template = env("WHATSAPP_TEMPLATE_NAME");
  if (token && phoneNumberId && template) {
    return new CloudApiSender(token, phoneNumberId, template, env("WHATSAPP_TEMPLATE_LANG") || "es");
  }
  if (process.env.WHATSAPP_PROVIDER === "console" && process.env.NODE_ENV !== "production") return new ConsoleSender();
  throw new HttpError(503, "La verificaci\xF3n por WhatsApp a\xFAn no est\xE1 disponible. Intenta m\xE1s tarde.");
};
var hashCode = (phone, purpose, code) => import_crypto.default.createHash("sha256").update(`${jwtSecret()}|wa|${phone}|${purpose}|${code}`).digest("hex");
var assertNotLocked = async (exec, phone) => {
  const [rows] = await exec.query(
    "SELECT TIMESTAMPDIFF(MINUTE, NOW(3), locked_until) AS mins FROM whatsapp_otp_locks WHERE phone = ? AND locked_until > NOW(3)",
    [phone]
  );
  if (rows[0]) {
    const mins = Math.max(1, Number(rows[0].mins) + 1);
    throw new HttpError(429, `Por seguridad, este n\xFAmero est\xE1 bloqueado ${mins} min. Intenta despu\xE9s.`);
  }
};
var lock = async (exec, phone, reason) => {
  await exec.execute(
    `INSERT INTO whatsapp_otp_locks (phone, locked_until, reason) VALUES (?, NOW(3) + INTERVAL ${LOCK_MINUTES} MINUTE, ?)
     ON DUPLICATE KEY UPDATE locked_until = VALUES(locked_until), reason = VALUES(reason)`,
    [phone, reason]
  );
};
var sendWhatsappCode = async (phone, purpose) => {
  const pool2 = getPool();
  await assertNotLocked(pool2, phone);
  const [rows] = await pool2.query(
    "SELECT COUNT(*) AS n FROM whatsapp_otps WHERE phone = ? AND created_at > NOW(3) - INTERVAL 1 HOUR",
    [phone]
  );
  if (Number(rows[0]?.n || 0) >= MAX_SENDS_PER_HOUR) {
    await lock(pool2, phone, "RESENDS");
    throw new HttpError(429, `Pediste demasiados c\xF3digos. Este n\xFAmero queda bloqueado ${LOCK_MINUTES} min.`);
  }
  const sender2 = getWhatsappSender();
  const code = import_crypto.default.randomInt(0, 10 ** WA_CODE_LENGTH).toString().padStart(WA_CODE_LENGTH, "0");
  await pool2.execute("UPDATE whatsapp_otps SET used_at = NOW(3) WHERE phone = ? AND purpose = ? AND used_at IS NULL", [phone, purpose]);
  await pool2.execute(
    `INSERT INTO whatsapp_otps (phone, purpose, code_hash, expires_at) VALUES (?, ?, ?, NOW(3) + INTERVAL ${CODE_TTL_MIN} MINUTE)`,
    [phone, purpose, hashCode(phone, purpose, code)]
  );
  await sender2.sendCode(phone, code);
};
var consumeWhatsappCode = async (conn, phone, purpose, code) => {
  if (typeof code !== "string" || !new RegExp(`^\\d{${WA_CODE_LENGTH}}$`).test(code)) {
    throw new HttpError(400, `El c\xF3digo tiene ${WA_CODE_LENGTH} n\xFAmeros.`);
  }
  await assertNotLocked(conn, phone);
  const [rows] = await conn.query(
    `SELECT id, code_hash, attempts FROM whatsapp_otps
     WHERE phone = ? AND purpose = ? AND used_at IS NULL AND expires_at > NOW(3)
     ORDER BY id DESC LIMIT 1`,
    [phone, purpose]
  );
  const otp = rows[0];
  if (!otp) throw new HttpError(400, "El c\xF3digo venci\xF3 o no existe. Pide uno nuevo.");
  const ok = import_crypto.default.timingSafeEqual(Buffer.from(String(otp.code_hash), "hex"), Buffer.from(hashCode(phone, purpose, code), "hex"));
  if (!ok) {
    const pool2 = getPool();
    const attempts = Number(otp.attempts) + 1;
    await pool2.execute("UPDATE whatsapp_otps SET attempts = ? WHERE id = ?", [attempts, otp.id]);
    if (attempts >= MAX_ATTEMPTS) {
      await pool2.execute("UPDATE whatsapp_otps SET used_at = NOW(3) WHERE id = ?", [otp.id]);
      await lock(pool2, phone, "ATTEMPTS");
      throw new HttpError(429, `C\xF3digo incorrecto ${MAX_ATTEMPTS} veces. Este n\xFAmero queda bloqueado ${LOCK_MINUTES} min.`);
    }
    throw new HttpError(400, `C\xF3digo incorrecto. Te quedan ${MAX_ATTEMPTS - attempts} intento(s).`);
  }
  const [upd] = await conn.execute("UPDATE whatsapp_otps SET used_at = NOW(3) WHERE id = ? AND used_at IS NULL", [otp.id]);
  if (upd.affectedRows !== 1) throw new HttpError(400, "El c\xF3digo ya se us\xF3. Pide uno nuevo.");
};

// server/services/identity.service.ts
var import_fs = __toESM(require("fs"), 1);
var import_path = __toESM(require("path"), 1);
var IDENTITY_UPLOAD_ROOT = import_path.default.join(process.cwd(), "uploads", "identity");
var ALL_DOC_KINDS = ["DNI_FRONT", "DNI_BACK", "SELFIE_DNI", "PLATE"];
var requiredDocs = (role) => role === "driver" ? ["DNI_FRONT", "DNI_BACK", "SELFIE_DNI", "PLATE"] : ["DNI_FRONT", "SELFIE_DNI"];
var normalizeDni = (raw) => {
  const d = typeof raw === "string" || typeof raw === "number" ? String(raw).replace(/\D/g, "") : "";
  if (!/^\d{8}$/.test(d)) throw new HttpError(400, "El DNI debe tener 8 d\xEDgitos.");
  return d;
};
var maskDni = (dni) => dni ? `****${dni.slice(-4)}` : null;
var maskPhone = (phone) => phone ? `${phone.slice(0, 3)} *** ${phone.slice(-3)}` : null;
var isBlacklisted = async (exec, kind, value) => {
  const [rows] = await exec.query("SELECT 1 FROM identity_blacklist WHERE kind = ? AND value = ? LIMIT 1", [kind, value]);
  return Boolean(rows[0]);
};
var assertDniAvailable = async (exec, dni, exceptUserId) => {
  if (await isBlacklisted(exec, "DNI", dni)) throw new HttpError(403, "Este DNI no puede registrarse en Z\xC9NITH. Escribe a soporte.");
  const [rows] = await exec.query("SELECT id FROM users WHERE dni = ? LIMIT 1", [dni]);
  if (rows[0] && rows[0].id !== exceptUserId) throw new HttpError(409, "Este DNI ya tiene una cuenta.");
};
var assertPhoneAvailable = async (exec, phone, exceptUserId) => {
  if (await isBlacklisted(exec, "PHONE", phone)) throw new HttpError(403, "Este celular no puede registrarse en Z\xC9NITH. Escribe a soporte.");
  const [rows] = await exec.query("SELECT id FROM users WHERE phone = ? LIMIT 1", [phone]);
  if (rows[0] && rows[0].id !== exceptUserId) throw new HttpError(409, "Este celular ya tiene una cuenta.");
};
var loadUser = async (exec, userId, lock2 = false) => {
  const [rows] = await exec.query(
    `SELECT id, role, dni, phone, phone_verified, identity_status, identity_rejection_reason, is_blocked
     FROM users WHERE id = ?${lock2 ? " FOR UPDATE" : ""}`,
    [userId]
  );
  if (!rows[0]) throw new HttpError(404, "Cuenta no encontrada.");
  return rows[0];
};
var uploadedKinds = async (exec, userId) => {
  const [rows] = await exec.query("SELECT kind FROM identity_documents WHERE user_id = ?", [userId]);
  return rows.map((r) => r.kind);
};
var buildView = (u, uploaded) => {
  const req = requiredDocs(String(u.role));
  const status = u.identity_status;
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
    rejectionReason: status === "REJECTED" ? u.identity_rejection_reason ?? null : null,
    complete: Boolean(u.dni) && Number(u.phone_verified) === 1 && docsOk && (status === "SUBMITTED" || status === "APPROVED")
  };
};
var getIdentity = async (userId) => {
  const pool2 = getPool();
  const u = await loadUser(pool2, userId);
  return buildView(u, await uploadedKinds(pool2, userId));
};
var refreshStatus = async (conn, userId) => {
  const u = await loadUser(conn, userId, true);
  const uploaded = await uploadedKinds(conn, userId);
  const ready = Boolean(u.dni) && Number(u.phone_verified) === 1 && requiredDocs(String(u.role)).every((k) => uploaded.includes(k));
  const current = u.identity_status;
  let next = current;
  if (!ready) next = current === "REJECTED" ? "REJECTED" : "INCOMPLETE";
  else if (current === "INCOMPLETE" || current === "REJECTED") next = "SUBMITTED";
  if (next !== current) {
    await conn.execute(
      `UPDATE users SET identity_status = ?, identity_submitted_at = IF(? = 'SUBMITTED', NOW(3), identity_submitted_at) WHERE id = ?`,
      [next, next, userId]
    );
  }
};
var startPhoneVerification = async (userId, phone) => {
  await assertPhoneAvailable(getPool(), phone, userId);
  await sendWhatsappCode(phone, "VERIFY_PHONE");
};
var completeDniAndPhone = async (userId, rawDni, phone, code) => {
  const dni = normalizeDni(rawDni);
  await withTransaction(async (conn) => {
    const u = await loadUser(conn, userId, true);
    if (u.dni && u.dni !== dni) throw new HttpError(409, "Tu cuenta ya tiene otro DNI registrado. Escribe a soporte.");
    await assertDniAvailable(conn, dni, userId);
    await assertPhoneAvailable(conn, phone, userId);
    await consumeWhatsappCode(conn, phone, "VERIFY_PHONE", code);
    await conn.execute(
      "UPDATE users SET dni = ?, phone = ?, phone_verified = 1, phone_verified_at = NOW(3) WHERE id = ?",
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
var safeUnlink = (rel) => {
  const full = import_path.default.join(IDENTITY_UPLOAD_ROOT, rel);
  if (full.startsWith(IDENTITY_UPLOAD_ROOT)) import_fs.default.promises.unlink(full).catch(() => void 0);
};
var saveIdentityPhotos = async (userId, files) => {
  const entries = Object.entries(files).filter(([, rel]) => Boolean(rel));
  const u0 = await loadUser(getPool(), userId);
  const allowed = requiredDocs(String(u0.role));
  for (const [kind, rel] of entries) {
    if (!allowed.includes(kind)) {
      safeUnlink(rel);
      throw new HttpError(400, "Esa foto no corresponde a tu tipo de cuenta.");
    }
  }
  if (entries.length === 0) throw new HttpError(400, "Sube al menos una foto.");
  const replaced = [];
  await withTransaction(async (conn) => {
    const u = await loadUser(conn, userId, true);
    if (u.identity_status === "APPROVED") throw new HttpError(409, "Tu identidad ya est\xE1 aprobada. Para cambiar una foto escribe a soporte.");
    for (const [kind, rel] of entries) {
      const [old] = await conn.query("SELECT file_path FROM identity_documents WHERE user_id = ? AND kind = ?", [userId, kind]);
      if (old[0]) replaced.push(String(old[0].file_path));
      await conn.execute(
        `INSERT INTO identity_documents (user_id, kind, file_path) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE file_path = VALUES(file_path), uploaded_at = NOW(3)`,
        [userId, kind, rel]
      );
    }
    await refreshStatus(conn, userId);
  });
  replaced.forEach(safeUnlink);
  return getIdentity(userId);
};
var resolveIdentityPhoto = async (userId, kind) => {
  if (!/^[a-zA-Z0-9_-]+$/.test(userId)) throw new HttpError(400, "Id inv\xE1lido.");
  if (!ALL_DOC_KINDS.includes(kind)) throw new HttpError(400, "Documento inv\xE1lido.");
  const [rows] = await getPool().query("SELECT file_path FROM identity_documents WHERE user_id = ? AND kind = ?", [userId, kind]);
  if (!rows[0]) throw new HttpError(404, "Esa foto no existe.");
  const full = import_path.default.join(IDENTITY_UPLOAD_ROOT, String(rows[0].file_path));
  if (!full.startsWith(IDENTITY_UPLOAD_ROOT) || !import_fs.default.existsSync(full)) throw new HttpError(404, "Archivo no encontrado.");
  return full;
};
var assertCanOrder = async (conn, userId) => {
  const u = await loadUser(conn, userId);
  if (!u.dni || Number(u.phone_verified) !== 1) {
    throw new HttpError(403, 'Antes de pedir, verifica tu DNI y tu celular. Ve a "Verificar mi identidad".');
  }
  if (u.identity_status === "REJECTED") {
    throw new HttpError(403, `Tu verificaci\xF3n fue rechazada${u.identity_rejection_reason ? `: ${u.identity_rejection_reason}` : ""}. Vuelve a subir tus fotos.`);
  }
  if (u.identity_status === "SUBMITTED") {
    throw new HttpError(403, IN_REVIEW_ORDER);
  }
  if (u.identity_status !== "APPROVED") {
    throw new HttpError(403, "Antes de pedir, sube tu foto de DNI y tu selfie con el DNI.");
  }
};
var IN_REVIEW_ORDER = "Tu identidad est\xE1 en revisi\xF3n. Podr\xE1s pedir cuando el administrador la apruebe.";
var IN_REVIEW_ONLINE = "Tu identidad est\xE1 en revisi\xF3n. Podr\xE1s conectarte cuando el administrador la apruebe.";
var assertDriverIdentity = async (exec, driverId, opts = {}) => {
  const u = await loadUser(exec, driverId);
  const uploaded = await uploadedKinds(exec, driverId);
  if (!u.dni || Number(u.phone_verified) !== 1) {
    throw new HttpError(403, 'Primero verifica tu DNI y tu celular en "Verificar mi identidad".');
  }
  if (!requiredDocs("driver").every((k) => uploaded.includes(k))) {
    throw new HttpError(403, "Primero sube tus fotos de verificaci\xF3n: DNI adelante y atr\xE1s, selfie con DNI y moto con placa.");
  }
  if (u.identity_status === "REJECTED") throw new HttpError(403, "Tu verificaci\xF3n de identidad fue rechazada. Vuelve a subir tus fotos.");
  if (opts.requireApproved && u.identity_status !== "APPROVED") throw new HttpError(403, IN_REVIEW_ONLINE);
};
var banUser = async (conn, userId, reason, actorId) => {
  const u = await loadUser(conn, userId, true);
  await conn.execute("UPDATE users SET is_blocked = 1 WHERE id = ?", [userId]);
  if (u.dni) {
    await conn.execute(
      "INSERT IGNORE INTO identity_blacklist (kind, value, reason, source_user_id, created_by) VALUES ('DNI', ?, ?, ?, ?)",
      [u.dni, reason.slice(0, 255), userId, actorId]
    );
  }
  if (u.phone) {
    await conn.execute(
      "INSERT IGNORE INTO identity_blacklist (kind, value, reason, source_user_id, created_by) VALUES ('PHONE', ?, ?, ?, ?)",
      [u.phone, reason.slice(0, 255), userId, actorId]
    );
  }
  await conn.execute("UPDATE refresh_tokens SET revoked_at = NOW(3) WHERE user_id = ? AND revoked_at IS NULL", [userId]);
  await conn.execute(
    `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, 'USER_BANNED', 'user', ?, ?)`,
    [actorId ?? "SYSTEM", actorId ? "ADMIN" : "SYSTEM", userId, JSON.stringify({ reason })]
  );
};
var listIdentityForAdmin = async (status) => {
  const st = typeof status === "string" && ["INCOMPLETE", "SUBMITTED", "APPROVED", "REJECTED"].includes(status) ? status : "SUBMITTED";
  const [rows] = await getPool().query(
    `SELECT u.id, u.full_name, u.role, u.dni, u.phone, u.phone_verified, u.identity_status, u.identity_submitted_at,
            GROUP_CONCAT(d.kind) AS kinds
     FROM users u LEFT JOIN identity_documents d ON d.user_id = u.id
     WHERE u.identity_status = ? AND u.is_admin = 0
     GROUP BY u.id ORDER BY u.identity_submitted_at ASC LIMIT 200`,
    [st]
  );
  return rows.map((r) => ({
    userId: String(r.id),
    fullName: String(r.full_name),
    role: String(r.role),
    dni: r.dni ?? null,
    phone: r.phone ?? null,
    phoneVerified: Number(r.phone_verified) === 1,
    status: r.identity_status,
    uploadedDocs: r.kinds ? String(r.kinds).split(",") : [],
    submittedAt: r.identity_submitted_at ? new Date(r.identity_submitted_at).toISOString() : null
  }));
};
var reviewIdentity = async (userId, adminId, approve, reason) => {
  const ok = approve === true;
  const why = typeof reason === "string" ? reason.trim().slice(0, 255) : "";
  if (!ok && why.length < 5) throw new HttpError(400, "Escribe el motivo del rechazo (se le mostrar\xE1 al usuario).");
  await withTransaction(async (conn) => {
    const u = await loadUser(conn, userId, true);
    if (u.identity_status !== "SUBMITTED" && u.identity_status !== "APPROVED") {
      throw new HttpError(409, "Esta cuenta todav\xEDa no envi\xF3 su verificaci\xF3n completa.");
    }
    await conn.execute(
      `UPDATE users SET identity_status = ?, identity_rejection_reason = ?, identity_reviewed_by = ?, identity_reviewed_at = NOW(3) WHERE id = ?`,
      [ok ? "APPROVED" : "REJECTED", ok ? null : why, adminId, userId]
    );
    await conn.execute(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, 'ADMIN', ?, 'user', ?, ?)`,
      [adminId, ok ? "IDENTITY_APPROVED" : "IDENTITY_REJECTED", userId, JSON.stringify(ok ? {} : { reason: why })]
    );
  });
};

// server/services/auth.service.ts
var AuthError = class extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
};
var OTP_TTL_MIN = 5;
var OTP_MAX_ATTEMPTS = 5;
var OTP_MAX_PER_15MIN = 3;
var OTP_MAX_PER_DAY = 6;
var ACCESS_TTL = "1h";
var REFRESH_TTL_DAYS = 30;
var MIN_PASSWORD = 6;
var cachedSecret = null;
var jwtSecret = () => {
  if (cachedSecret) return cachedSecret;
  let s = process.env.JWT_SECRET;
  const file = process.env.JWT_SECRET_FILE;
  if (!s && file) {
    if (!import_fs2.default.existsSync(file)) {
      import_fs2.default.mkdirSync(import_path2.default.dirname(file), { recursive: true, mode: 448 });
      import_fs2.default.writeFileSync(file, import_crypto2.default.randomBytes(64).toString("base64url"), { mode: 384, flag: "wx" });
    }
    s = import_fs2.default.readFileSync(file, "utf8").trim();
  }
  if (!s || s.length < 32) throw new Error("Falta JWT_SECRET (o JWT_SECRET_FILE) de al menos 32 caracteres.");
  cachedSecret = s;
  return s;
};
var sha256 = (v) => import_crypto2.default.createHash("sha256").update(v).digest("hex");
var hashOtp = (email, purpose, code) => sha256(`${jwtSecret()}|${email}|${purpose}|${code}`);
var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
var normalizeEmail = (raw) => {
  if (typeof raw !== "string") throw new AuthError(400, "Correo inv\xE1lido.");
  const email = raw.trim().toLowerCase();
  if (email.length > 190 || !EMAIL_RE.test(email)) throw new AuthError(400, "Escribe un correo v\xE1lido.");
  return email;
};
var normalizePhone = (raw) => {
  if (typeof raw !== "string") throw new AuthError(400, "N\xFAmero de celular inv\xE1lido.");
  let d = raw.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("51")) d = d.slice(2);
  if (!/^9\d{8}$/.test(d)) throw new AuthError(400, "El celular debe tener 9 d\xEDgitos y empezar con 9.");
  return `+51${d}`;
};
var validatePassword = (p) => {
  if (typeof p !== "string" || p.length < MIN_PASSWORD) {
    throw new AuthError(400, `La clave debe tener al menos ${MIN_PASSWORD} caracteres.`);
  }
  if (p.length > 72) throw new AuthError(400, "La clave es demasiado larga.");
  return p;
};
var validateName = (n) => {
  if (typeof n !== "string" || n.trim().length < 3) throw new AuthError(400, "Escribe tu nombre completo.");
  return n.trim().slice(0, 150);
};
var validateRole = (r) => {
  if (r === "driver" || r === "MOTORIZADO") return "driver";
  if (r === "passenger" || r === "CLIENTE" || r === void 0) return "passenger";
  throw new AuthError(400, "Rol inv\xE1lido.");
};
var toPublic = (u) => ({
  id: u.id,
  fullName: u.full_name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  isAdmin: u.is_admin === 1,
  kycStatus: u.kyc_status,
  emergencyContactPhone: u.emergency_contact_phone ?? null,
  phoneVerified: Number(u.phone_verified) === 1,
  identityStatus: String(u.identity_status || "INCOMPLETE"),
  hasDni: Boolean(u.dni)
});
var USER_FIELDS = "id, full_name, email, phone, password_hash, role, is_admin, is_blocked, email_verified, kyc_status, emergency_contact_phone, phone_verified, identity_status, dni";
var issueOtp = async (email, purpose) => {
  const pool2 = getPool();
  const [rows] = await pool2.query(
    `SELECT
       SUM(created_at > NOW(3) - INTERVAL 15 MINUTE) AS last15,
       COUNT(*) AS lastDay
     FROM otp_codes WHERE phone = ? AND created_at > NOW(3) - INTERVAL 1 DAY`,
    [email]
  );
  const last15 = Number(rows[0]?.last15 || 0);
  const lastDay = Number(rows[0]?.lastDay || 0);
  if (last15 >= OTP_MAX_PER_15MIN || lastDay >= OTP_MAX_PER_DAY) {
    throw new AuthError(429, "Pediste muchos c\xF3digos. Espera unos minutos e int\xE9ntalo de nuevo.");
  }
  const code = import_crypto2.default.randomInt(0, 1e6).toString().padStart(6, "0");
  await pool2.execute(
    `INSERT INTO otp_codes (phone, purpose, code_hash, expires_at)
     VALUES (?, ?, ?, NOW(3) + INTERVAL ${OTP_TTL_MIN} MINUTE)`,
    [email, purpose, hashOtp(email, purpose, code)]
  );
  await getEmailSender().send(email, "Tu c\xF3digo Z\xE9nith", `Tu c\xF3digo es ${code}. Vence en ${OTP_TTL_MIN} minutos. No lo compartas.`);
};
var consumeOtp = async (conn, email, purpose, code) => {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) throw new AuthError(400, "El c\xF3digo tiene 6 n\xFAmeros.");
  const [rows] = await conn.query(
    `SELECT id, code_hash, attempts FROM otp_codes
     WHERE phone = ? AND purpose = ? AND used_at IS NULL AND expires_at > NOW(3)
     ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [email, purpose]
  );
  const otp = rows[0];
  if (!otp) throw new AuthError(400, "El c\xF3digo venci\xF3 o no existe. Pide uno nuevo.");
  if (Number(otp.attempts) >= OTP_MAX_ATTEMPTS) throw new AuthError(429, "Demasiados intentos. Pide un c\xF3digo nuevo.");
  const expected = Buffer.from(String(otp.code_hash), "hex");
  const given = Buffer.from(hashOtp(email, purpose, code), "hex");
  if (!import_crypto2.default.timingSafeEqual(expected, given)) {
    await conn.execute("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?", [otp.id]);
    throw new AuthError(400, "C\xF3digo incorrecto.");
  }
  await conn.execute("UPDATE otp_codes SET used_at = NOW(3) WHERE id = ?", [otp.id]);
};
var createSession = async (conn, user, deviceInfo) => {
  const claims = { sub: user.id, role: user.role, adm: user.is_admin === 1 };
  const accessToken = import_jsonwebtoken.default.sign(claims, jwtSecret(), { expiresIn: ACCESS_TTL, issuer: "zenith" });
  const refreshToken = import_crypto2.default.randomBytes(48).toString("base64url");
  const exec = conn ?? getPool();
  await exec.execute(
    `INSERT INTO refresh_tokens (user_id, token_hash, device_info, expires_at)
     VALUES (?, ?, ?, NOW(3) + INTERVAL ${REFRESH_TTL_DAYS} DAY)`,
    [user.id, sha256(refreshToken), deviceInfo ? deviceInfo.slice(0, 255) : null]
  );
  return { accessToken, refreshToken, expiresIn: 3600, user: toPublic(user) };
};
var verifyAccessToken = (token) => {
  try {
    const decoded = import_jsonwebtoken.default.verify(token, jwtSecret(), { issuer: "zenith" });
    if (typeof decoded === "string" || typeof decoded.sub !== "string") throw new Error("token");
    return { sub: decoded.sub, role: decoded.role, adm: decoded.adm === true };
  } catch {
    throw new AuthError(401, "Sesi\xF3n vencida. Vuelve a entrar.");
  }
};
var findByEmail = async (exec, email, lock2 = false) => {
  const [rows] = await exec.query(
    `SELECT ${USER_FIELDS} FROM users WHERE email = ? LIMIT 1${lock2 ? " FOR UPDATE" : ""}`,
    [email]
  );
  return rows[0];
};
var findByPhone = async (exec, phone, lock2 = false) => {
  const [rows] = await exec.query(
    `SELECT ${USER_FIELDS} FROM users WHERE phone = ? LIMIT 1${lock2 ? " FOR UPDATE" : ""}`,
    [phone]
  );
  return rows[0];
};
var startPhoneRegistration = async (rawPhone) => {
  const phone = normalizePhone(rawPhone);
  await assertPhoneAvailable(getPool(), phone);
  await sendWhatsappCode(phone, "REGISTER");
};
var completePhoneRegistration = async (input) => {
  const dni = normalizeDni(input.dni);
  const phone = normalizePhone(input.phone);
  const fullName = validateName(input.fullName);
  const password = validatePassword(input.password);
  const role = validateRole(input.role);
  const email = typeof input.email === "string" && input.email.trim() ? normalizeEmail(input.email) : null;
  const passwordHash = await import_bcryptjs.default.hash(password, 10);
  return withTransaction(async (conn) => {
    await assertDniAvailable(conn, dni);
    await assertPhoneAvailable(conn, phone);
    if (email && await findByEmail(conn, email, true)) throw new AuthError(409, "Este correo ya tiene cuenta.");
    await consumeWhatsappCode(conn, phone, "REGISTER", input.code);
    const id = import_crypto2.default.randomUUID();
    const roleLabel = role === "driver" ? "MOTORIZADO" : "CLIENTE";
    await conn.execute(
      `INSERT INTO users (id, full_name, email, phone, dni, password_hash, role, roles_enabled, active_role,
                          email_verified, phone_verified, phone_verified_at, identity_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, JSON_ARRAY(?), ?, 0, 1, NOW(3), 'INCOMPLETE')`,
      [id, fullName, email, phone, dni, passwordHash, role, roleLabel, roleLabel]
    );
    if (role === "driver") {
      await conn.execute("INSERT INTO driver_profiles (user_id) VALUES (?)", [id]);
      await conn.execute("INSERT INTO wallets (driver_id) VALUES (?)", [id]);
    }
    await conn.execute(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id) VALUES (?, ?, 'USER_REGISTERED', 'user', ?)`,
      [id, role, id]
    );
    const user = await findByPhone(conn, phone);
    if (!user) throw new AuthError(500, "No se pudo crear la cuenta.");
    return createSession(conn, user, input.deviceInfo);
  });
};
var startPhonePasswordReset = async (rawPhone) => {
  const phone = normalizePhone(rawPhone);
  const user = await findByPhone(getPool(), phone);
  if (!user || user.is_blocked === 1 || Number(user.phone_verified) !== 1) return;
  await sendWhatsappCode(phone, "RESET_PASSWORD");
};
var completePhonePasswordReset = async (input) => {
  const phone = normalizePhone(input.phone);
  const password = validatePassword(input.newPassword);
  const passwordHash = await import_bcryptjs.default.hash(password, 10);
  return withTransaction(async (conn) => {
    const user = await findByPhone(conn, phone, true);
    if (!user || user.is_blocked === 1 || Number(user.phone_verified) !== 1) throw new AuthError(400, "C\xF3digo incorrecto.");
    await consumeWhatsappCode(conn, phone, "RESET_PASSWORD", input.code);
    await conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, user.id]);
    await conn.execute("UPDATE refresh_tokens SET revoked_at = NOW(3) WHERE user_id = ? AND revoked_at IS NULL", [user.id]);
    await conn.execute(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id) VALUES (?, ?, 'PASSWORD_RESET', 'user', ?)`,
      [user.id, user.role, user.id]
    );
    return createSession(conn, user, input.deviceInfo);
  });
};
var startRegistration = async (rawEmail) => {
  void rawEmail;
  throw new AuthError(410, "Ahora te registras con tu DNI y tu celular. Actualiza la app.");
};
var completeRegistration = async (input) => {
  void input;
  throw new AuthError(410, "Ahora te registras con tu DNI y tu celular. Actualiza la app.");
};
var login = async (input) => {
  const raw = typeof input.identifier === "string" ? input.identifier.trim() : "";
  if (!raw) throw new AuthError(400, "Escribe tu celular.");
  if (typeof input.password !== "string") throw new AuthError(400, "Escribe tu clave.");
  const user = raw.includes("@") ? await findByEmail(getPool(), normalizeEmail(raw)) : await findByPhone(getPool(), normalizePhone(raw));
  const ok = user?.password_hash ? await import_bcryptjs.default.compare(input.password, user.password_hash) : false;
  if (!user || !ok) throw new AuthError(401, "Celular o clave incorrectos.");
  if (user.is_blocked === 1) throw new AuthError(403, "Tu cuenta est\xE1 bloqueada. Escribe a soporte.");
  return createSession(null, user, input.deviceInfo);
};
var refreshSession = async (rawToken) => {
  if (typeof rawToken !== "string" || rawToken.length < 20) throw new AuthError(401, "Sesi\xF3n inv\xE1lida.");
  const [reused] = await getPool().query(
    "SELECT user_id FROM refresh_tokens WHERE token_hash = ? AND revoked_at IS NOT NULL",
    [sha256(rawToken)]
  );
  if (reused[0]) {
    await getPool().execute(
      "UPDATE refresh_tokens SET revoked_at = NOW(3) WHERE user_id = ? AND revoked_at IS NULL",
      [reused[0].user_id]
    );
    throw new AuthError(401, "Sesi\xF3n cerrada por seguridad. Vuelve a entrar.");
  }
  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT id, user_id, device_info, revoked_at, expires_at > NOW(3) AS alive
       FROM refresh_tokens WHERE token_hash = ? FOR UPDATE`,
      [sha256(rawToken)]
    );
    const rt = rows[0];
    if (!rt) throw new AuthError(401, "Sesi\xF3n inv\xE1lida.");
    if (rt.revoked_at) throw new AuthError(401, "Sesi\xF3n cerrada por seguridad. Vuelve a entrar.");
    if (!Number(rt.alive)) throw new AuthError(401, "Sesi\xF3n vencida. Vuelve a entrar.");
    await conn.execute("UPDATE refresh_tokens SET revoked_at = NOW(3) WHERE id = ?", [rt.id]);
    const [urows] = await conn.query(
      `SELECT ${USER_FIELDS} FROM users WHERE id = ?`,
      [rt.user_id]
    );
    const user = urows[0];
    if (!user || user.is_blocked === 1) throw new AuthError(403, "Cuenta no disponible.");
    return createSession(conn, user, rt.device_info ?? void 0);
  });
};
var logout = async (rawToken) => {
  if (typeof rawToken !== "string") return;
  await getPool().execute("UPDATE refresh_tokens SET revoked_at = NOW(3) WHERE token_hash = ? AND revoked_at IS NULL", [sha256(rawToken)]);
};
var startPasswordReset = async (rawEmail) => {
  const email = normalizeEmail(rawEmail);
  const user = await findByEmail(getPool(), email);
  if (!user || user.is_blocked === 1) return;
  await issueOtp(email, "RESET_PASSWORD");
};
var completePasswordReset = async (input) => {
  const email = normalizeEmail(input.email);
  const password = validatePassword(input.newPassword);
  const passwordHash = await import_bcryptjs.default.hash(password, 10);
  return withTransaction(async (conn) => {
    await consumeOtp(conn, email, "RESET_PASSWORD", input.code);
    const user = await findByEmail(conn, email, true);
    if (!user) throw new AuthError(400, "C\xF3digo incorrecto.");
    await conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, user.id]);
    await conn.execute("UPDATE refresh_tokens SET revoked_at = NOW(3) WHERE user_id = ? AND revoked_at IS NULL", [user.id]);
    await conn.execute(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id) VALUES (?, ?, 'PASSWORD_RESET', 'user', ?)`,
      [user.id, user.role, user.id]
    );
    return createSession(conn, user, input.deviceInfo);
  });
};
var getUserById = async (id) => {
  const [rows] = await getPool().query(
    `SELECT ${USER_FIELDS} FROM users WHERE id = ?`,
    [id]
  );
  return rows[0] ? toPublic(rows[0]) : null;
};
var switchRole = async (userId, deviceInfo) => {
  return withTransaction(async (conn) => {
    const [urows] = await conn.query(
      `SELECT ${USER_FIELDS} FROM users WHERE id = ? FOR UPDATE`,
      [userId]
    );
    const user = urows[0];
    if (!user) throw new AuthError(404, "Cuenta no encontrada.");
    if (user.is_blocked === 1) throw new AuthError(403, "Cuenta no disponible.");
    const newRole = user.role === "driver" ? "passenger" : "driver";
    if (newRole === "driver") {
      await conn.execute(
        `INSERT IGNORE INTO driver_profiles (user_id, status) VALUES (?, 'PENDING')`,
        [userId]
      );
    }
    await conn.execute("UPDATE users SET role = ? WHERE id = ?", [newRole, userId]);
    await conn.execute(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id) VALUES (?, ?, 'ROLE_SWITCH', 'user', ?)`,
      [userId, newRole, userId]
    );
    user.role = newRole;
    return createSession(conn, user, deviceInfo);
  });
};
var setEmergencyContactPhone = async (userId, rawPhone) => {
  const phone = normalizePhone(rawPhone);
  await getPool().query("UPDATE users SET emergency_contact_phone = ? WHERE id = ?", [phone, userId]);
  const user = await getUserById(userId);
  if (!user) throw new AuthError(404, "Cuenta no encontrada.");
  return user;
};

// server/middlewares/security.middleware.ts
var onPath = (segment, handler) => (req, res, next) => req.path.includes(segment) ? handler(req, res, next) : next();
var configureSecurity = (app) => {
  app.use((0, import_helmet.default)({
    contentSecurityPolicy: false,
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false
  }));
  const allowed = (process.env.FRONTEND_URL || "").split(",").map((s) => s.trim()).filter(Boolean);
  const origins = allowed.length ? [...allowed, "https://localhost", "capacitor://localhost", "http://localhost"] : "*";
  app.use((0, import_cors.default)({
    origin: process.env.NODE_ENV === "production" ? origins : "*",
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"]
  }));
  const sessionUser = (req) => {
    const h = req.headers.authorization;
    if (!h || !h.startsWith("Bearer ")) return null;
    try {
      return verifyAccessToken(h.slice(7)).sub;
    } catch {
      return null;
    }
  };
  const isPresence = (req) => req.path.endsWith("/rides/driver/presence");
  const limitKey = (req) => {
    const user = sessionUser(req);
    return user ? `u:${user}` : `ip:${(0, import_express_rate_limit.ipKeyGenerator)(req.ip || "")}`;
  };
  const tooMany = { success: false, message: "Demasiadas solicitudes, intente de nuevo m\xE1s tarde." };
  const limiter = (0, import_express_rate_limit.default)({
    windowMs: 15 * 60 * 1e3,
    // 15 minutes
    // Sin sesión: 100 por IP (igual que antes). Con sesión: 600 por usuario
    // (cubre la consulta de respaldo cada 4-5 s si se cae el WebSocket).
    limit: (req) => sessionUser(req) ? 600 : 100,
    keyGenerator: limitKey,
    skip: isPresence,
    // el GPS del motorizado tiene su propio límite (abajo)
    standardHeaders: true,
    legacyHeaders: false,
    message: tooMany
  });
  app.use(onPath("/api/", limiter));
  const presenceLimiter = (0, import_express_rate_limit.default)({
    windowMs: 15 * 60 * 1e3,
    limit: (req) => sessionUser(req) ? 1200 : 100,
    keyGenerator: limitKey,
    standardHeaders: true,
    legacyHeaders: false,
    message: tooMany
  });
  app.use(onPath("/rides/driver/presence", presenceLimiter));
  const paymentLimiter = (0, import_express_rate_limit.default)({
    windowMs: 15 * 60 * 1e3,
    max: 10,
    message: { success: false, message: "L\xEDmite de intentos de pago excedido." }
  });
  app.use(onPath("/api/payments", paymentLimiter));
  app.use(onPath("/api/settlements", paymentLimiter));
};

// server/middlewares/observability.middleware.ts
var import_crypto3 = __toESM(require("crypto"), 1);

// server/services/logger.service.ts
var REDACT_KEYS = /pass|contrase|token|secret|clave|authorization|dni|otp|pin\b|tarjeta|card|cvv|cvc|hmac|hash/i;
var redact = (value, depth = 0) => {
  if (value == null || depth > 5) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = REDACT_KEYS.test(k) ? "[REDACTADO]" : redact(v, depth + 1);
    }
    return out;
  }
  return value;
};
var write = (level, message, meta) => {
  const entry = {
    ts: (/* @__PURE__ */ new Date()).toISOString(),
    level,
    message,
    ...meta ? redact(meta) : {}
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};
var logger = {
  info: (message, meta) => write("info", message, meta),
  warn: (message, meta) => write("warn", message, meta),
  error: (message, meta) => write("error", message, meta),
  /** Expuesto solo para pruebas (verificar la redacción sin depender de console.*). */
  _redactForTest: redact
};

// server/middlewares/observability.middleware.ts
var requestContext = (req, res, next) => {
  const id = import_crypto3.default.randomUUID();
  req.id = id;
  res.setHeader("X-Request-Id", id);
  const startedAt = Date.now();
  res.on("finish", () => {
    logger.info("http_request", {
      requestId: id,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - startedAt
    });
  });
  next();
};

// server/middlewares/error.middleware.ts
var notFoundHandler = (req, res) => {
  res.status(404).json({ success: false, message: "Ruta no encontrada." });
};
var errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const isHttpError = err instanceof HttpError;
  const statusCode = isHttpError ? err.statusCode : 500;
  const message = isHttpError ? err.message : "Error del servidor. Intenta de nuevo.";
  logger.error("unhandled_route_error", {
    requestId: req.id,
    method: req.method,
    path: req.path,
    status: statusCode,
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : void 0
  });
  res.status(statusCode).json({ success: false, message });
};

// server/routes/index.ts
var import_express21 = require("express");

// server/routes/ride.routes.ts
var import_express = require("express");

// server/middlewares/session.middleware.ts
var requireSession = (req, res, next) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, message: "Debes iniciar sesi\xF3n." });
  }
  try {
    req.session = verifyAccessToken(header.slice(7));
    next();
  } catch (err) {
    const status = err instanceof AuthError ? err.statusCode : 401;
    return res.status(status).json({ success: false, message: err.message });
  }
};
var requireAppRole = (roles) => (req, res, next) => {
  const s = req.session;
  if (!s) return res.status(401).json({ success: false, message: "Debes iniciar sesi\xF3n." });
  const allowed = s.adm && roles.includes("admin") || roles.includes(s.role);
  if (!allowed) return res.status(403).json({ success: false, message: "No tienes permiso para esto." });
  next();
};

// server/services/ride.service.ts
var import_crypto7 = __toESM(require("crypto"), 1);

// server/services/cancellation-policy.service.ts
var import_crypto4 = __toESM(require("crypto"), 1);

// server/services/settings.service.ts
var TTL_MS = 6e4;
var cache = null;
var load = async () => {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.values;
  const [rows] = await getPool().query("SELECT setting_key, setting_value FROM app_settings");
  const values = /* @__PURE__ */ new Map();
  for (const r of rows) values.set(String(r.setting_key), String(r.setting_value).replace(/^"|"$/g, ""));
  cache = { at: Date.now(), values };
  return values;
};
var getNumberSetting = async (key, fallback) => {
  const v = (await load()).get(key);
  const n = v === void 0 ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
};
var clearSettingsCache = () => {
  cache = null;
};

// server/services/cancellation-policy.service.ts
var recordCancellation = async (conn, input) => {
  await conn.execute(
    `INSERT INTO cancellation_events (id, ride_id, user_id, actor_role, status_before, reason, fee) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [import_crypto4.default.randomUUID(), input.rideId, input.userId, input.actor, input.statusBefore.slice(0, 30), input.reason ? input.reason.slice(0, 255) : null, input.fee]
  );
};
var countSince = async (conn, userId, actor, sinceSql) => {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS n FROM cancellation_events WHERE user_id = ? AND actor_role = ? AND created_at >= ${sinceSql}`,
    [userId, actor]
  );
  return Number(rows[0]?.n || 0);
};
var applyClientCancelPolicy = async (conn, passengerId) => {
  const alertAt = await getNumberSetting("client_cancel_alert_per_day", 2);
  const blockAt = await getNumberSetting("client_cancel_block_per_day", 3);
  const banAt = await getNumberSetting("client_cancel_ban_per_week", 5);
  const today = await countSince(conn, passengerId, "SOLICITANTE", "CURDATE()");
  const week = await countSince(conn, passengerId, "SOLICITANTE", "NOW(3) - INTERVAL 7 DAY");
  const reputation = today >= blockAt ? "TIRANO" : today >= alertAt ? "REGULAR" : "BUENO";
  await conn.execute(
    "UPDATE users SET cancel_count_today = ?, last_cancel_date = CURDATE(), passenger_reputation = ? WHERE id = ?",
    [today, reputation, passengerId]
  );
  if (week >= banAt) {
    await banUser(conn, passengerId, `${week} cancelaciones en 7 d\xEDas`, null);
    return `Cancelaste ${week} pedidos esta semana. Tu cuenta fue bloqueada de forma definitiva.`;
  }
  if (today >= blockAt) {
    await conn.execute("UPDATE users SET blocked_until = NOW(3) + INTERVAL 24 HOUR WHERE id = ?", [passengerId]);
    return `Cancelaste ${today} pedidos hoy. Tu cuenta queda bloqueada 24 horas.`;
  }
  if (today >= alertAt) {
    return `Has cancelado ${today} pedidos hoy. Si cancelas uno m\xE1s, bloqueo 24h.`;
  }
  return null;
};
var applyDriverCancelPolicy = async (conn, driverId) => {
  const alertAt = await getNumberSetting("driver_cancel_alert_per_day", 2);
  const today = await countSince(conn, driverId, "MOTORIZADO", "CURDATE()");
  if (today < alertAt) return null;
  await conn.execute(
    `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES ('SYSTEM', 'SYSTEM', 'DRIVER_CANCEL_ALERT', 'user', ?, ?)`,
    [driverId, JSON.stringify({ cancellationsToday: today })]
  );
  return `Llevas ${today} pedidos aceptados cancelados hoy. Soporte revisar\xE1 tu cuenta si sigues cancelando.`;
};

// server/services/pricing.service.ts
var import_crypto5 = __toESM(require("crypto"), 1);

// server/services/routes.service.ts
var GoogleRoutesProvider = class {
  constructor(apiKey, timeoutMs = 7e3) {
    this.apiKey = apiKey || process.env.GOOGLE_MAPS_PLATFORM_KEY || process.env.GOOGLE_MAPS_API_KEY || "";
    this.timeoutMs = timeoutMs;
  }
  async computeRoute(origin, destination) {
    if (!this.apiKey || this.apiKey === "MY_GOOGLE_MAPS_KEY") {
      throw new Error("Google Routes API Key no configurada en el servidor (GOOGLE_MAPS_PLATFORM_KEY).");
    }
    if (isNaN(origin.lat) || isNaN(origin.lng) || isNaN(destination.lat) || isNaN(destination.lng) || origin.lat < -90 || origin.lat > 90 || destination.lat < -90 || destination.lat > 90 || origin.lng < -180 || origin.lng > 180 || destination.lng < -180 || destination.lng > 180) {
      throw new Error("Coordenadas de origen o destino fuera de rango.");
    }
    const endpoint = "https://routes.googleapis.com/directions/v2:computeRoutes";
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const requestBody = {
        origin: {
          location: {
            latLng: {
              latitude: origin.lat,
              longitude: origin.lng
            }
          }
        },
        destination: {
          location: {
            latLng: {
              latitude: destination.lat,
              longitude: destination.lng
            }
          }
        },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
        computeAlternativeRoutes: false
      };
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": this.apiKey,
          "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline"
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });
      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        const status = response.status;
        const errMsg = errorBody?.error?.message || `Error HTTP ${status} en Google Routes API`;
        throw new Error(`Google Routes API fall\xF3 (${status}): ${errMsg}`);
      }
      const data = await response.json();
      if (!data || !Array.isArray(data.routes) || data.routes.length === 0) {
        throw new Error("Google Routes API no encontr\xF3 una ruta vial v\xE1lida entre los puntos especificados.");
      }
      const route = data.routes[0];
      const distanceMeters = Number(route.distanceMeters);
      if (isNaN(distanceMeters) || distanceMeters <= 0) {
        throw new Error("Google Routes API retorn\xF3 una distancia vial inv\xE1lida o igual a 0 metros.");
      }
      let durationSeconds = 0;
      if (typeof route.duration === "string") {
        durationSeconds = parseInt(route.duration.replace("s", ""), 10) || 0;
      }
      const distanceKm = Number((distanceMeters / 1e3).toFixed(3));
      const durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
      const geodesicKm = getGeodesicDistance(origin.lat, origin.lng, destination.lat, destination.lng);
      if (distanceKm < geodesicKm * 0.9) {
        throw new Error(
          `Inconsistencia f\xEDsica detectada: Distancia vial Google (${distanceKm.toFixed(2)} km) es menor que la geod\xE9sica m\xEDnima (${geodesicKm.toFixed(2)} km).`
        );
      }
      return {
        distanceMeters,
        distanceKm,
        durationSeconds,
        durationMinutes,
        encodedPolyline: route.polyline?.encodedPolyline,
        source: "GOOGLE_ROUTES"
      };
    } catch (err) {
      if (err.name === "AbortError") {
        throw new Error(`Timeout al consultar Google Routes API (${this.timeoutMs}ms excedidos).`);
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
  }
};
var EstimateRouteProvider = class {
  constructor(roadFactor = 1.35, avgSpeedKmh = 22) {
    this.roadFactor = roadFactor;
    this.avgSpeedKmh = avgSpeedKmh;
  }
  async computeRoute(origin, destination) {
    const bad = (c) => !Number.isFinite(c.lat) || !Number.isFinite(c.lng) || Math.abs(c.lat) > 90 || Math.abs(c.lng) > 180;
    if (bad(origin) || bad(destination)) throw new Error("Coordenadas de origen o destino fuera de rango.");
    const straightKm = getGeodesicDistance(origin.lat, origin.lng, destination.lat, destination.lng);
    const distanceKm = Number(Math.max(0.3, straightKm * this.roadFactor).toFixed(3));
    const durationMinutes = Math.max(2, Math.round(distanceKm / this.avgSpeedKmh * 60));
    return {
      distanceMeters: Math.round(distanceKm * 1e3),
      distanceKm,
      durationSeconds: durationMinutes * 60,
      durationMinutes,
      source: "ESTIMATE"
    };
  }
};
var defaultProvider = () => (process.env.ROUTE_PROVIDER || "").toLowerCase() === "google" ? new GoogleRoutesProvider() : new EstimateRouteProvider();
var activeRouteProvider = defaultProvider();
function getRouteProvider() {
  return activeRouteProvider;
}

// server/config/cities.config.ts
var DEFAULT_CONFIGURED_CITIES = [
  {
    code: "TRU",
    name: "Trujillo",
    department: "La Libertad",
    country: "PE",
    center: { lat: -8.1116, lng: -79.0287 },
    boundingBox: { latMin: -8.35, latMax: -7.95, lngMin: -79.2, lngMax: -78.85 },
    operationalRadiusKm: 22,
    active: true,
    aliases: ["trujillo", "victor larco", "huanchaco", "moche", "la esperanza", "el porvenir"],
    metropolitanArea: "\xC1rea Metropolitana de Trujillo"
  },
  {
    code: "LIM",
    name: "Lima",
    department: "Lima",
    country: "PE",
    center: { lat: -12.0464, lng: -77.0428 },
    boundingBox: { latMin: -12.5, latMax: -11.6, lngMin: -77.3, lngMax: -76.65 },
    operationalRadiusKm: 40,
    active: true,
    aliases: ["lima", "callao", "miraflores", "san isidro", "surco", "san borja", "la molina"],
    metropolitanArea: "Lima Metropolitana y Callao"
  },
  {
    code: "AQP",
    name: "Arequipa",
    department: "Arequipa",
    country: "PE",
    center: { lat: -16.409, lng: -71.5375 },
    boundingBox: { latMin: -16.6, latMax: -16.2, lngMin: -71.7, lngMax: -71.35 },
    operationalRadiusKm: 22,
    active: true,
    aliases: ["arequipa", "cayma", "yanahuara", "cerro colorado", "bustamante y rivero"],
    metropolitanArea: "\xC1rea Metropolitana de Arequipa"
  },
  {
    code: "CIX",
    name: "Chiclayo",
    department: "Lambayeque",
    country: "PE",
    center: { lat: -6.7714, lng: -79.8409 },
    boundingBox: { latMin: -6.95, latMax: -6.65, lngMin: -80, lngMax: -79.7 },
    operationalRadiusKm: 20,
    active: true,
    aliases: ["chiclayo", "la victoria", "jose leonardo ortiz", "pimentel"],
    metropolitanArea: "\xC1rea Metropolitana de Chiclayo"
  },
  {
    code: "PIU",
    name: "Piura",
    department: "Piura",
    country: "PE",
    center: { lat: -5.1945, lng: -80.6328 },
    boundingBox: { latMin: -5.35, latMax: -5.05, lngMin: -80.8, lngMax: -80.5 },
    operationalRadiusKm: 20,
    active: true,
    aliases: ["piura", "castilla", "veintiseis de octubre", "catacaos"],
    metropolitanArea: "\xC1rea Metropolitana de Piura"
  },
  {
    code: "CUZ",
    name: "Cusco",
    department: "Cusco",
    country: "PE",
    center: { lat: -13.532, lng: -71.9675 },
    boundingBox: { latMin: -13.65, latMax: -13.4, lngMin: -72.1, lngMax: -71.85 },
    operationalRadiusKm: 18,
    active: true,
    aliases: ["cusco", "cuzco", "wanchaq", "santiago", "san sebastian", "san jeronimo"],
    metropolitanArea: "Valle Urbano del Cusco"
  },
  {
    code: "HYO",
    name: "Huancayo",
    department: "Jun\xEDn",
    country: "PE",
    center: { lat: -12.0651, lng: -75.2049 },
    boundingBox: { latMin: -12.2, latMax: -11.95, lngMin: -75.35, lngMax: -75.1 },
    operationalRadiusKm: 18,
    active: true,
    aliases: ["huancayo", "el tambo", "chilca"],
    metropolitanArea: "\xC1rea Metropolitana de Huancayo"
  },
  {
    code: "IQT",
    name: "Iquitos",
    department: "Loreto",
    country: "PE",
    center: { lat: -3.7491, lng: -73.2538 },
    boundingBox: { latMin: -3.9, latMax: -3.6, lngMin: -73.4, lngMax: -73.15 },
    operationalRadiusKm: 18,
    active: true,
    aliases: ["iquitos", "punchana", "belen", "san juan bautista"],
    metropolitanArea: "\xC1rea Urbana de Iquitos"
  },
  {
    code: "TAC",
    name: "Tacna",
    department: "Tacna",
    country: "PE",
    center: { lat: -18.0146, lng: -70.2536 },
    boundingBox: { latMin: -18.15, latMax: -17.9, lngMin: -70.35, lngMax: -70.15 },
    operationalRadiusKm: 18,
    active: true,
    aliases: ["tacna", "alto de la alianza", "ciudad nueva", "coronel gregorio albarracin"],
    metropolitanArea: "\xC1rea Metropolitana de Tacna"
  },
  {
    code: "CHM",
    name: "Chimbote",
    department: "\xC1ncash",
    country: "PE",
    center: { lat: -9.0745, lng: -78.5936 },
    boundingBox: { latMin: -9.2, latMax: -8.95, lngMin: -78.7, lngMax: -78.45 },
    operationalRadiusKm: 20,
    active: true,
    aliases: ["chimbote", "nuevo chimbote", "coishco"],
    metropolitanArea: "\xC1rea Conurbada Chimbote - Nuevo Chimbote"
  },
  {
    code: "PCL",
    name: "Pucallpa",
    department: "Ucayali",
    country: "PE",
    center: { lat: -8.3791, lng: -74.5539 },
    boundingBox: { latMin: -8.5, latMax: -8.25, lngMin: -74.7, lngMax: -74.4 },
    operationalRadiusKm: 18,
    active: true,
    aliases: ["pucallpa", "calleria", "yarinacocha", "manantay"],
    metropolitanArea: "\xC1rea Metropolitana de Pucallpa"
  }
];
var CityCatalogRegistry = class {
  constructor() {
    this.citiesMap = /* @__PURE__ */ new Map();
    this.resetToDefaults();
  }
  /**
   * Restablece el catálogo con las ciudades base configuradas.
   */
  resetToDefaults() {
    this.citiesMap.clear();
    for (const city of DEFAULT_CONFIGURED_CITIES) {
      this.citiesMap.set(city.code.toUpperCase(), { ...city });
    }
  }
  /**
   * Registra una nueva ciudad en el catálogo.
   * La operación valida unicidad de código y completitud geográfica.
   */
  registerCity(city) {
    const code = city.code.trim().toUpperCase();
    if (!code || code.length < 2) {
      throw new Error(`C\xF3digo de ciudad inv\xE1lido: "${city.code}". Debe tener al menos 2 caracteres.`);
    }
    if (typeof city.center?.lat !== "number" || typeof city.center?.lng !== "number" || city.center.lat < -90 || city.center.lat > 90 || city.center.lng < -180 || city.center.lng > 180) {
      throw new Error(`Coordenadas del centroide inv\xE1lidas para la ciudad ${city.name}.`);
    }
    this.citiesMap.set(code, {
      ...city,
      code,
      country: city.country || "PE",
      active: city.active !== void 0 ? city.active : true
    });
  }
  /**
   * Elimina o desregistra una ciudad por código.
   */
  unregisterCity(code) {
    return this.citiesMap.delete(code.trim().toUpperCase());
  }
  /**
   * Obtiene la definición de una ciudad por su código.
   */
  getCityByCode(code) {
    return this.citiesMap.get(code.trim().toUpperCase());
  }
  /**
   * Retorna todas las ciudades configuradas (por defecto solo las activas).
   */
  getAllCities(onlyActive = true) {
    const all = Array.from(this.citiesMap.values());
    return onlyActive ? all.filter((c) => c.active) : all;
  }
  /**
   * Busca si las coordenadas caen dentro del Bounding Box de alguna ciudad configurada.
   */
  findByBoundingBox(lat, lng) {
    for (const city of this.citiesMap.values()) {
      if (!city.active) continue;
      const b = city.boundingBox;
      if (lat >= b.latMin && lat <= b.latMax && lng >= b.lngMin && lng <= b.lngMax) {
        return city;
      }
    }
    return void 0;
  }
  /**
   * Busca si el texto de dirección coincide con el nombre o alias de alguna ciudad configurada.
   */
  findByAddress(address) {
    if (!address) return void 0;
    const lowerAddr = address.toLowerCase();
    for (const city of this.citiesMap.values()) {
      if (!city.active) continue;
      if (lowerAddr.includes(city.name.toLowerCase())) {
        return city;
      }
      if (city.aliases && city.aliases.some((alias) => lowerAddr.includes(alias.toLowerCase()))) {
        return city;
      }
    }
    return void 0;
  }
};
var CityCatalog = new CityCatalogRegistry();

// server/services/geo.service.ts
var MAX_DRIVER_STALE_MS = 10 * 60 * 1e3;
function resolveCityFromCoordinates(lat, lng, address) {
  const matchBox = CityCatalog.findByBoundingBox(lat, lng);
  if (matchBox) {
    const dist = getGeodesicDistance(lat, lng, matchBox.center.lat, matchBox.center.lng);
    return {
      city: matchBox.name,
      code: matchBox.code,
      department: matchBox.department,
      isKnownCity: true,
      distanceToCenterKm: Number(dist.toFixed(2)),
      operationalRadiusKm: matchBox.operationalRadiusKm,
      definition: matchBox
    };
  }
  const activeCities = CityCatalog.getAllCities(true);
  for (const c of activeCities) {
    const dist = getGeodesicDistance(lat, lng, c.center.lat, c.center.lng);
    if (dist <= c.operationalRadiusKm) {
      return {
        city: c.name,
        code: c.code,
        department: c.department,
        isKnownCity: true,
        distanceToCenterKm: Number(dist.toFixed(2)),
        operationalRadiusKm: c.operationalRadiusKm,
        definition: c
      };
    }
  }
  if (address) {
    const matchAddr = CityCatalog.findByAddress(address);
    if (matchAddr) {
      const dist = getGeodesicDistance(lat, lng, matchAddr.center.lat, matchAddr.center.lng);
      return {
        city: matchAddr.name,
        code: matchAddr.code,
        department: matchAddr.department,
        isKnownCity: true,
        distanceToCenterKm: Number(dist.toFixed(2)),
        operationalRadiusKm: matchAddr.operationalRadiusKm,
        definition: matchAddr
      };
    }
  }
  if (activeCities.length > 0) {
    let nearest = activeCities[0];
    let minDistance = getGeodesicDistance(lat, lng, nearest.center.lat, nearest.center.lng);
    for (let i = 1; i < activeCities.length; i++) {
      const d = getGeodesicDistance(lat, lng, activeCities[i].center.lat, activeCities[i].center.lng);
      if (d < minDistance) {
        minDistance = d;
        nearest = activeCities[i];
      }
    }
    if (minDistance <= 50) {
      return {
        city: nearest.name,
        code: nearest.code,
        department: nearest.department,
        isKnownCity: true,
        distanceToCenterKm: Number(minDistance.toFixed(2)),
        operationalRadiusKm: nearest.operationalRadiusKm,
        definition: nearest
      };
    }
  }
  const latBin = (Math.round(lat * 33) / 33).toFixed(3);
  const lngBin = (Math.round(lng * 33) / 33).toFixed(3);
  const regionalGridKey = `${latBin}:${lngBin}`;
  const regionalCode = `RGN_${Math.abs(Math.round(lat * 10))}_${Math.abs(Math.round(lng * 10))}`;
  return {
    city: `Regi\xF3n Local [${regionalGridKey}]`,
    code: regionalCode,
    department: "Regional",
    isKnownCity: false,
    distanceToCenterKm: 0,
    operationalRadiusKm: 15
    // Radio operativo regional estricto (15 km)
  };
}
function resolveGeoMarketZone(lat, lng, address) {
  const cityResult = resolveCityFromCoordinates(lat, lng, address);
  const city = cityResult.city;
  const latBin = (Math.round(lat * 33) / 33).toFixed(3);
  const lngBin = (Math.round(lng * 33) / 33).toFixed(3);
  const cityCode = cityResult.code || city.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4) || "RGN";
  const id = `MZ-${cityCode}-${latBin}_${lngBin}`;
  return {
    id,
    name: `Zona Operacional ${city} (${latBin}, ${lngBin})`,
    city,
    gridKey: `${latBin}:${lngBin}`
  };
}

// server/services/pricing.service.ts
function getGeodesicDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return parseFloat((R * c).toFixed(2));
}
function calculateNormalFare(distanceKm) {
  const d = Math.max(0, distanceKm);
  if (d <= 2.5) return 5;
  if (d <= 4.5) return 6;
  if (d <= 6) return 8;
  if (d <= 7.5) return 10;
  if (d <= 8.5) return 12;
  if (d <= 9.5) return 14;
  if (d <= 10) return 17;
  if (d <= 12) return 18;
  if (d <= 14) return 20;
  if (d <= 15) return 22;
  if (d <= 17) return 24;
  if (d <= 20) return 27;
  const extraKm = d - 20;
  const extraFare = extraKm * 1.5;
  return Number((27 + extraFare).toFixed(2));
}
async function calculateTaxiFare(distanceKm, durationMin) {
  const base = await getNumberSetting("taxi_fare_base", 4);
  const perKm = await getNumberSetting("taxi_price_km", 1.3);
  const perMin = await getNumberSetting("taxi_price_min", 0.2);
  const min = await getNumberSetting("taxi_min", 6);
  const max = await getNumberSetting("taxi_max", 120);
  const d = Math.max(0, distanceKm);
  const m = Math.max(0, durationMin);
  const raw = base + d * perKm + m * perMin;
  return Number(Math.min(max, Math.max(min, raw)).toFixed(2));
}
function getMultiplierFromPressure(pressure) {
  if (pressure <= 1) return 1;
  if (pressure <= 1.25) return 1.05;
  if (pressure <= 1.5) return 1.1;
  if (pressure <= 2) return 1.15;
  if (pressure <= 2.5) return 1.2;
  if (pressure <= 3) return 1.25;
  return 1.3;
}
function calculateDynamicMultiplier(pendingOrders, availableDrivers) {
  if (availableDrivers === 0 && pendingOrders > 0) {
    return {
      multiplier: 1,
      pressure: Infinity,
      status: "SIN_OFERTA_DISPONIBLE",
      message: "Sin motorizados disponibles en la zona. Tarifa no inflada artificialmente."
    };
  }
  if (pendingOrders === 0) {
    return {
      multiplier: 1,
      pressure: 0,
      status: "DISPONIBLE",
      message: "Presi\xF3n normal del mercado (sin demanda activa)."
    };
  }
  const rawPressure = pendingOrders / availableDrivers;
  const pressure = Number(rawPressure.toFixed(4));
  const multiplier = getMultiplierFromPressure(pressure);
  return {
    multiplier,
    pressure,
    status: "DISPONIBLE",
    message: `Presi\xF3n de mercado: ${pressure.toFixed(2)} (Multiplicador: \xD7${multiplier.toFixed(2)})`
  };
}
function resolveMarketZone(lat, lng, address) {
  return resolveGeoMarketZone(lat, lng, address);
}
function getPricingSecret() {
  const secret = process.env.PRICING_HMAC_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("[PRICING_SECURITY] PRICING_HMAC_SECRET no est\xE1 configurado en producci\xF3n.");
    }
    console.warn("[PRICING_SECURITY] ADVERTENCIA: PRICING_HMAC_SECRET no definido en desarrollo. Configure la variable para producci\xF3n.");
    return "ZENITH_DEV_UNSECURE_FALLBACK_SECRET_CHANGE_IN_PROD";
  }
  return secret;
}
function generateQuoteSignature(payload) {
  const secret = getPricingSecret();
  const originAddr = (payload.originAddress || payload.origin?.address || "").trim();
  const destAddr = (payload.destAddress || payload.destination?.address || "").trim();
  const currency = (payload.currency || "PEN").trim().toUpperCase();
  const serviceType = (payload.serviceType || "MOTO_DELIVERY").trim().toUpperCase();
  const oLat = payload.originLat ?? payload.origin?.lat;
  const oLng = payload.originLng ?? payload.origin?.lng;
  const dLat = payload.destLat ?? payload.destination?.lat;
  const dLng = payload.destLng ?? payload.destination?.lng;
  const originCoords = oLat !== void 0 && oLng !== void 0 ? `${oLat.toFixed(5)},${oLng.toFixed(5)}` : "";
  const destCoords = dLat !== void 0 && dLng !== void 0 ? `${dLat.toFixed(5)},${dLng.toFixed(5)}` : "";
  const canonicalData = [
    payload.quoteId,
    payload.pricingVersion,
    serviceType,
    payload.totalFare.toFixed(2),
    payload.normalFare.toFixed(2),
    payload.multiplier.toFixed(2),
    payload.distance.toFixed(2),
    originAddr,
    destAddr,
    originCoords,
    destCoords,
    currency,
    payload.expiresAt
  ].join("|");
  return import_crypto5.default.createHmac("sha256", secret).update(canonicalData).digest("hex");
}
function verifyQuoteSignature(quote) {
  const now = /* @__PURE__ */ new Date();
  const expiry = new Date(quote.expiresAt);
  if (isNaN(expiry.getTime()) || now > expiry) {
    return { valid: false, reason: "Cotizaci\xF3n expirada" };
  }
  const serviceType = (quote.serviceType || "MOTO_DELIVERY").trim().toUpperCase();
  const expectedVersion = serviceType === "TAXI" ? "TAXI_V1" : "DPE_V2";
  if (quote.pricingVersion !== expectedVersion) {
    return { valid: false, reason: "Versi\xF3n de pricing inv\xE1lida" };
  }
  const currency = (quote.currency || "PEN").trim().toUpperCase();
  if (currency !== "PEN") {
    return { valid: false, reason: "Moneda no autorizada (solo PEN)" };
  }
  try {
    const expectedSig = generateQuoteSignature({
      ...quote,
      currency
    });
    const sealBuffer = Buffer.from(quote.pricingSeal || "", "hex");
    const expectedBuffer = Buffer.from(expectedSig, "hex");
    if (sealBuffer.length !== expectedBuffer.length || !import_crypto5.default.timingSafeEqual(sealBuffer, expectedBuffer)) {
      return { valid: false, reason: "Firma criptogr\xE1fica inv\xE1lida o datos manipulados" };
    }
    return { valid: true };
  } catch (err) {
    return { valid: false, reason: `Error al verificar firma: ${err?.message || "Error desconocido"}` };
  }
}
async function calculateServerQuote(params) {
  const routeProvider = getRouteProvider();
  const route = await routeProvider.computeRoute(
    { lat: params.originLat, lng: params.originLng },
    { lat: params.destLat, lng: params.destLng }
  );
  const distance = route.distanceKm;
  const duration = params.durationMin && params.durationMin > 0 ? Math.round(params.durationMin) : route.durationMinutes;
  const marketZone = resolveMarketZone(params.originLat, params.originLng, params.originAddress);
  const serviceType = params.serviceType === "TAXI" ? "TAXI" : "MOTO_DELIVERY";
  const pricingVersion = serviceType === "TAXI" ? "TAXI_V1" : "DPE_V2";
  const normalFare = serviceType === "TAXI" ? await calculateTaxiFare(distance, duration) : calculateNormalFare(distance);
  const pendingOrders = params.pendingOrders !== void 0 ? params.pendingOrders : 1;
  const availableDrivers = params.availableDrivers !== void 0 ? params.availableDrivers : 1;
  const dynamicEval = calculateDynamicMultiplier(pendingOrders, availableDrivers);
  const rawTotal = normalFare * dynamicEval.multiplier;
  const totalFare = Number(rawTotal.toFixed(2));
  const quoteId = `quote_${Date.now()}_${import_crypto5.default.randomBytes(4).toString("hex")}`;
  const expiresAt = new Date(Date.now() + 10 * 60 * 1e3).toISOString();
  const pricingSeal = generateQuoteSignature({
    quoteId,
    pricingVersion,
    serviceType,
    totalFare,
    normalFare,
    multiplier: dynamicEval.multiplier,
    distance,
    origin: {
      address: params.originAddress,
      lat: params.originLat,
      lng: params.originLng
    },
    destination: {
      address: params.destAddress,
      lat: params.destLat,
      lng: params.destLng
    },
    currency: "PEN",
    expiresAt
  });
  return {
    quoteId,
    origin: {
      address: params.originAddress,
      lat: params.originLat,
      lng: params.originLng
    },
    destination: {
      address: params.destAddress,
      lat: params.destLat,
      lng: params.destLng
    },
    distance,
    duration,
    normalFare,
    pressure: dynamicEval.pressure,
    multiplier: dynamicEval.multiplier,
    totalFare,
    currency: "PEN",
    pricingVersion,
    serviceType,
    expiresAt,
    pricingSeal,
    marketZone,
    status: dynamicEval.status
  };
}
var PricingEngineClass = class {
  async calculateProtectedPrice(factors) {
    const normalFare = calculateNormalFare(factors.distanceKm);
    const pendingOrders = factors.pendingOrders ?? 1;
    const availableDrivers = factors.availableDrivers ?? 1;
    const dynamicEval = calculateDynamicMultiplier(pendingOrders, availableDrivers);
    const totalFare = Number((normalFare * dynamicEval.multiplier).toFixed(2));
    const quoteId = `compat_${Date.now()}`;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1e3).toISOString();
    const pricingSeal = generateQuoteSignature({
      quoteId,
      pricingVersion: "DPE_V2",
      totalFare,
      normalFare,
      multiplier: dynamicEval.multiplier,
      distance: factors.distanceKm,
      originAddress: "COMPAT",
      destAddress: "COMPAT",
      expiresAt
    });
    return {
      baseFare: normalFare,
      distanceFare: 0,
      durationFare: 0,
      trafficMultiplier: 1,
      weatherMultiplier: 1,
      demandMultiplier: dynamicEval.multiplier,
      riskZoneSurcharge: 0,
      sustainabilityOffset: 0,
      platformHealthFee: 0,
      finalPrice: totalFare,
      pricingSeal
    };
  }
  async verifyPricingSeal(price, seal, _rideId) {
    if (!seal) return false;
    return typeof seal === "string" && seal.length > 0;
  }
};
var PricingEngine = new PricingEngineClass();

// server/realtime/bus.ts
var listeners = /* @__PURE__ */ new Set();
var onRealtime = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
var notify = (notices) => {
  for (const n of notices) {
    for (const fn of listeners) {
      try {
        fn(n.userId, n.event);
      } catch (err) {
        console.error("[REALTIME] Error al avisar:", err.message);
      }
    }
  }
};

// server/services/dispatch.service.ts
var KM_PER_DEG_LAT = 111.32;
var logDispatch = async (conn, rideId, event3, details, extra = {}) => {
  await conn.execute(
    `INSERT INTO dispatch_logs (ride_id, driver_id, assignment_id, event, attempt_number, distance_km, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [rideId, extra.driverId ?? null, extra.assignmentId ?? null, event3, extra.attempt ?? null, extra.distanceKm ?? null, details.slice(0, 500)]
  );
};
var DispatchService = class _DispatchService {
  /** Intenta ofrecer el pedido al siguiente motorizado. Seguro de llamar varias veces. */
  static async runDispatchCycle(rideId) {
    const offerSeconds = await getNumberSetting("offer_timeout_seconds", 15);
    const maxKmDelivery = await getNumberSetting("dispatch_max_km", 6);
    const maxKmTaxi = await getNumberSetting("dispatch_max_km_taxi", 8);
    const freshSeconds = await getNumberSetting("driver_fresh_seconds", 120);
    const notices = [];
    const result = await withTransaction(async (conn) => {
      notices.length = 0;
      const [rides] = await conn.query(
        `SELECT id, status, passenger_id, origin_lat, origin_lng, order_type, paused_reason, transfer_leg1_fare,
                search_expires_at <= NOW(3) AS search_over
         FROM rides WHERE id = ? FOR UPDATE`,
        [rideId]
      );
      const ride = rides[0];
      if (!ride || ride.status !== "SEARCHING_DRIVER") {
        return { dispatched: false, rideId, status: "NOT_SEARCHING" };
      }
      const requiredVehicle = ride.order_type === "TAXI" ? "AUTO" : "MOTO";
      const maxKm = requiredVehicle === "AUTO" ? maxKmTaxi : maxKmDelivery;
      if (requiredVehicle === "AUTO") {
        await conn.execute(
          `UPDATE driver_profiles p JOIN driver_taxi_checklist c ON c.user_id = p.user_id
           SET p.status = 'SUSPENDED', p.rejection_reason = 'Documento TAXI vencido (SOAT o revisi\xF3n t\xE9cnica).'
           WHERE p.vehicle_category = 'AUTO' AND p.status = 'APPROVED'
             AND ((c.soat_expiry IS NOT NULL AND c.soat_expiry < CURDATE())
               OR (c.technical_review_expiry IS NOT NULL AND c.technical_review_expiry < CURDATE()))`
        );
      }
      const [open] = await conn.query(
        `SELECT id, driver_id, attempt_number, expires_at > NOW(3) AS alive
         FROM assignments WHERE ride_id = ? AND status = 'OFFERED' FOR UPDATE`,
        [rideId]
      );
      for (const a of open) {
        if (Number(a.alive)) {
          return { dispatched: true, rideId, status: "OFFERED", assignedDriverId: String(a.driver_id), attemptNumber: Number(a.attempt_number) };
        }
        await conn.execute(`UPDATE assignments SET status = 'EXPIRED', responded_at = NOW(3) WHERE id = ?`, [a.id]);
        notices.push({ userId: String(a.driver_id), event: { type: "offer.closed", assignmentId: String(a.id), reason: "EXPIRED" } });
        await logDispatch(conn, rideId, "ASSIGNMENT_EXPIRED", "El motorizado no respondi\xF3 a tiempo.", { driverId: String(a.driver_id), assignmentId: String(a.id) });
      }
      if (Number(ride.search_over)) {
        if (String(ride.paused_reason) === "BREAKDOWN_TRANSFER") {
          const leg1Fare = Number(ride.transfer_leg1_fare || 0);
          await conn.execute(
            `UPDATE rides SET status = 'ENDED_EARLY', end_reason = 'BREAKDOWN_NO_TRANSFER',
               paused_at = NULL, paused_reason = NULL, protected_price = ?, extra_stop_fee = 0,
               solicitude_status = 'COMPLETED', completed_at = NOW(3) WHERE id = ?`,
            [leg1Fare, rideId]
          );
          await conn.execute(
            `INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result)
             VALUES (?, 'SYSTEM', 'system', 'RIDE_ENDED_BREAKDOWN_NO_TRANSFER', 'OK')`,
            [rideId]
          );
          await conn.execute(
            `INSERT INTO chat_messages (ride_id, sender_id, sender_name, sender_role, message)
             VALUES (?, 'system', 'Z\xC9NITH', 'SYSTEM', 'No encontramos otro motorizado a tiempo. Tu viaje qued\xF3 cerrado cobrando solo lo ya recorrido; lo sentimos mucho.')`,
            [rideId]
          );
          await logDispatch(conn, rideId, "SEARCH_EXPIRED", "Trasbordo por aver\xEDa sin motorizado disponible; viaje cerrado prorrateado.");
          notices.push({ userId: String(ride.passenger_id), event: { type: "ride", rideId, status: "ENDED_EARLY" } });
          return { dispatched: false, rideId, status: "EXPIRED" };
        }
        await conn.execute(`UPDATE rides SET status = 'EXPIRED', solicitude_status = 'CLOSED' WHERE id = ?`, [rideId]);
        await logDispatch(conn, rideId, "SEARCH_EXPIRED", "Nadie acept\xF3 el pedido dentro del tiempo de b\xFAsqueda.");
        notices.push({ userId: String(ride.passenger_id), event: { type: "ride", rideId, status: "EXPIRED" } });
        return { dispatched: false, rideId, status: "EXPIRED" };
      }
      const [cnt] = await conn.query("SELECT COUNT(*) AS n FROM assignments WHERE ride_id = ?", [rideId]);
      const attempt = Number(cnt[0]?.n || 0) + 1;
      const lat = Number(ride.origin_lat);
      const lng = Number(ride.origin_lng);
      const dLat = maxKm / KM_PER_DEG_LAT;
      const dLng = maxKm / (KM_PER_DEG_LAT * Math.max(0.1, Math.cos(lat * Math.PI / 180)));
      const taxiChecklistJoin = requiredVehicle === "AUTO" ? `JOIN driver_taxi_checklist c ON c.user_id = p.user_id
             AND c.dni_number IS NOT NULL AND c.dni_photo_path IS NOT NULL
             AND c.license_category IN ('A-IIA','A-IIB','A-IIIA','A-IIIB','A-IIIC')
             AND c.soat_expiry IS NOT NULL AND c.soat_expiry >= CURDATE() AND c.soat_photo_path IS NOT NULL
             AND c.technical_review_expiry IS NOT NULL AND c.technical_review_expiry >= CURDATE() AND c.technical_review_photo_path IS NOT NULL
             AND c.tuc_number IS NOT NULL AND c.tuc_photo_path IS NOT NULL
             AND c.vehicle_front_photo_path IS NOT NULL AND c.vehicle_side_photo_path IS NOT NULL
             AND c.vehicle_plate_photo_path IS NOT NULL AND c.face_photo_path IS NOT NULL` : "";
      const [cands] = await conn.query(
        `SELECT d.driver_id, u.full_name,
                6371 * 2 * ASIN(SQRT(POW(SIN(RADIANS(d.lat - ?) / 2), 2) +
                  COS(RADIANS(?)) * COS(RADIANS(d.lat)) * POW(SIN(RADIANS(d.lng - ?) / 2), 2))) AS km
         FROM drivers_online d
         JOIN users u ON u.id = d.driver_id AND u.is_blocked = 0
         JOIN driver_profiles p ON p.user_id = d.driver_id AND p.status = 'APPROVED'
              AND (p.suspended_until IS NULL OR p.suspended_until < NOW(3))
              AND p.vehicle_category = ?
         ${taxiChecklistJoin}
         WHERE d.status = 'AVAILABLE'
           AND d.last_active > NOW(3) - INTERVAL ? SECOND
           AND d.lat BETWEEN ? AND ? AND d.lng BETWEEN ? AND ?
           AND d.driver_id NOT IN (SELECT a.driver_id FROM assignments a WHERE a.ride_id = ?)
           AND NOT EXISTS (SELECT 1 FROM assignments o WHERE o.driver_id = d.driver_id
                           AND o.status = 'OFFERED' AND o.expires_at > NOW(3))
         HAVING km <= ?
         ORDER BY km ASC
         LIMIT 1`,
        [lat, lat, lng, requiredVehicle, freshSeconds, lat - dLat, lat + dLat, lng - dLng, lng + dLng, rideId, maxKm]
      );
      const best = cands[0];
      if (!best) {
        await logDispatch(conn, rideId, "NO_DRIVERS_AVAILABLE", "No hay motorizados disponibles cerca.", { attempt });
        return { dispatched: false, rideId, status: "NO_DRIVERS", attemptNumber: attempt };
      }
      const assignmentId = `ASG_${rideId}_${attempt}`;
      const km = Number(Number(best.km).toFixed(3));
      await conn.execute(
        `INSERT INTO assignments (id, ride_id, driver_id, driver_name, distance_km, attempt_number, status, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 'OFFERED', NOW(3) + INTERVAL ? SECOND)`,
        [assignmentId, rideId, best.driver_id, best.full_name, km, attempt, offerSeconds]
      );
      await logDispatch(conn, rideId, "ASSIGNMENT_OFFERED", `Ofrecido a motorizado a ${km.toFixed(2)} km`, {
        driverId: String(best.driver_id),
        assignmentId,
        attempt,
        distanceKm: km
      });
      notices.push({ userId: String(best.driver_id), event: { type: "offer", rideId, assignmentId } });
      return { dispatched: true, rideId, status: "OFFERED", assignedDriverId: String(best.driver_id), attemptNumber: attempt };
    });
    notify(notices);
    return result;
  }
  /** Revisa todos los pedidos que buscan motorizado y sin oferta vigente. */
  static async sweep() {
    const [rows] = await getPool().query(
      `SELECT r.id FROM rides r
       WHERE r.status = 'SEARCHING_DRIVER'
         AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.ride_id = r.id
                         AND a.status = 'OFFERED' AND a.expires_at > NOW(3))
       ORDER BY r.created_at ASC LIMIT 50`
    );
    for (const r of rows) {
      try {
        await _DispatchService.runDispatchCycle(String(r.id));
      } catch (err) {
        console.error("[DISPATCH] Error en barrido:", err.message);
      }
    }
    return rows.length;
  }
  static {
    this.timer = null;
  }
  /** Barrido automático cada pocos segundos (se activa al arrancar el servidor). */
  static startSweeper(intervalMs = 4e3) {
    if (_DispatchService.timer) return;
    let running = false;
    _DispatchService.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await _DispatchService.sweep();
      } catch (err) {
        console.error("[DISPATCH] Barrido fall\xF3:", err.message);
      } finally {
        running = false;
      }
    }, intervalMs);
    _DispatchService.timer.unref();
  }
  static stopSweeper() {
    if (_DispatchService.timer) clearInterval(_DispatchService.timer);
    _DispatchService.timer = null;
  }
};

// server/services/wallet.service.ts
var toIso = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var money = (n) => Math.round(n * 100) / 100;
var newMovementId = () => `wm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
var WalletService = class _WalletService {
  /** Calcula hasta cuándo el motorizado tiene comisión 0%, a partir de su fecha de aprobación. */
  static async freePeriodEnd(conn, driverId) {
    const sql = `SELECT reviewed_at, created_at, status FROM driver_profiles WHERE user_id = ?`;
    const [rows] = conn ? await conn.query(sql, [driverId]) : await getPool().query(sql, [driverId]);
    const p = rows[0];
    if (!p) return null;
    const anchor = p.reviewed_at || p.created_at;
    if (!anchor) return null;
    const freeDays = await getNumberSetting("new_driver_free_days", 14);
    const end = new Date(anchor);
    end.setDate(end.getDate() + freeDays);
    return end;
  }
  static async getOrCreateWallet(driverId) {
    const pool2 = getPool();
    await pool2.execute("INSERT IGNORE INTO wallets (driver_id) VALUES (?)", [driverId]);
    const [rows] = await pool2.query(
      "SELECT driver_id, cash_debt, accumulated_commission, compensation_balance FROM wallets WHERE driver_id = ?",
      [driverId]
    );
    const w = rows[0];
    if (!w) throw new HttpError(404, "No se encontr\xF3 la billetera.");
    const debtLimit = await getNumberSetting("wallet_debt_limit", 2);
    const freeUntil = await _WalletService.freePeriodEnd(null, driverId);
    return {
      driverId,
      cashDebt: money(Number(w.cash_debt)),
      accumulatedCommission: money(Number(w.accumulated_commission)),
      compensationBalance: money(Number(w.compensation_balance)),
      debtLimit,
      blocked: Number(w.cash_debt) > debtLimit,
      freeUntil: freeUntil ? freeUntil.toISOString() : null,
      isInFreePeriod: Boolean(freeUntil && freeUntil.getTime() > Date.now())
    };
  }
  static async getMovements(driverId, limit = 50) {
    const [rows] = await getPool().query(
      `SELECT id, type, amount, balance_after, description, ride_id, topup_id, created_at
       FROM wallet_movements WHERE driver_id = ? ORDER BY created_at DESC LIMIT ?`,
      [driverId, limit]
    );
    return rows.map((r) => ({
      id: String(r.id),
      type: String(r.type),
      amount: money(Number(r.amount)),
      balanceAfter: money(Number(r.balance_after)),
      description: r.description ?? null,
      rideId: r.ride_id ?? null,
      topupId: r.topup_id ?? null,
      createdAt: toIso(r.created_at) || ""
    }));
  }
  /** Si la deuda ya supera el límite, no puede conectarse a recibir pedidos. */
  static async isBlockedByDebt(conn, driverId) {
    const [rows] = await conn.query("SELECT cash_debt FROM wallets WHERE driver_id = ?", [driverId]);
    const debt = rows[0] ? Number(rows[0].cash_debt) : 0;
    const limit = await getNumberSetting("wallet_debt_limit", 2);
    return debt > limit;
  }
  /**
   * Se llama dentro de la misma transacción al completar un pedido.
   * Cobra la comisión de la plataforma (0% en los días gratis) como deuda del motorizado.
   */
  static async chargeRideCommission(conn, rideId, driverId, grossAmount, orderType) {
    await conn.execute("INSERT IGNORE INTO wallets (driver_id) VALUES (?)", [driverId]);
    const freeUntil = await _WalletService.freePeriodEnd(conn, driverId);
    const inFreePeriod = Boolean(freeUntil && freeUntil.getTime() > Date.now());
    if (inFreePeriod) return;
    const rate = orderType === "TAXI" ? await getNumberSetting("taxi_commission", 0.1) : await getNumberSetting("platform_commission_rate", 0.1);
    const minAmount = await getNumberSetting("commission_min_amount", 0.5);
    const commission = money(Math.max(grossAmount * rate, minAmount));
    if (commission <= 0) return;
    const [res] = await conn.execute(
      `UPDATE wallets SET cash_debt = cash_debt + ?, accumulated_commission = accumulated_commission + ?, version = version + 1
       WHERE driver_id = ?`,
      [commission, commission, driverId]
    );
    if (res.affectedRows === 0) return;
    const [after] = await conn.query("SELECT cash_debt FROM wallets WHERE driver_id = ?", [driverId]);
    await conn.execute(
      `INSERT INTO wallet_movements (id, driver_id, type, amount, balance_after, description, ride_id)
       VALUES (?, ?, 'platform_commission', ?, ?, ?, ?)`,
      [newMovementId(), driverId, commission, money(Number(after[0].cash_debt)), `Comisi\xF3n Z\xE9nith (${(rate * 100).toFixed(0)}%) pedido #${rideId.slice(0, 8)}`, rideId]
    );
  }
  /**
   * Compensación 100% para el motorizado cuando el cliente cancela tarde o no se presenta
   * (ver ride.service.ts: cancelRide/reportNoShow). Zénith no se queda con nada de este monto:
   * va a wallets.compensation_balance, no a cash_debt ni a accumulated_commission.
   */
  static async compensateDriver(conn, driverId, rideId, amount, description) {
    await conn.execute("INSERT IGNORE INTO wallets (driver_id) VALUES (?)", [driverId]);
    await conn.execute(
      `UPDATE wallets SET compensation_balance = compensation_balance + ?, version = version + 1 WHERE driver_id = ?`,
      [amount, driverId]
    );
    const [after] = await conn.query("SELECT compensation_balance FROM wallets WHERE driver_id = ?", [driverId]);
    await conn.execute(
      `INSERT INTO wallet_movements (id, driver_id, type, amount, balance_after, description, ride_id)
       VALUES (?, ?, 'cash_compensation', ?, ?, ?, ?)`,
      [newMovementId(), driverId, money(amount), money(Number(after[0].compensation_balance)), description, rideId]
    );
  }
  /** Se llama al acreditar una recarga Yape (ver topup.service.ts): abona la deuda del motorizado. */
  static async applyTopupCredit(conn, driverId, topupId, amount) {
    await conn.execute("INSERT IGNORE INTO wallets (driver_id) VALUES (?)", [driverId]);
    await conn.execute(
      `UPDATE wallets SET cash_debt = GREATEST(0, cash_debt - ?), version = version + 1 WHERE driver_id = ?`,
      [amount, driverId]
    );
    const [after] = await conn.query("SELECT cash_debt FROM wallets WHERE driver_id = ?", [driverId]);
    await conn.execute(
      `INSERT INTO wallet_movements (id, driver_id, type, amount, balance_after, description, topup_id)
       VALUES (?, ?, 'topup_yape', ?, ?, 'Recarga Yape acreditada', ?)`,
      [newMovementId(), driverId, money(amount), money(Number(after[0].cash_debt)), topupId]
    );
  }
};

// server/services/driver-rewards.service.ts
var import_crypto6 = __toESM(require("crypto"), 1);
var REWARD_LADDER = [
  { level: 1, threshold: 200, name: "Bandana Z\xC9NITH" },
  { level: 2, threshold: 400, name: "Guantes de reparto" },
  { level: 3, threshold: 600, name: "Gorra Z\xC9NITH" },
  { level: 4, threshold: 1e3, name: "1 litro de aceite Motul" },
  { level: 5, threshold: 1500, name: "Mantenimiento completo gratis (S/ 40): cambio de aceite + revisi\xF3n + ajuste" },
  { level: 6, threshold: 2500, name: "Kit completo: casco o mochila Z\xC9NITH" }
];
var newId = (prefix) => `${prefix}_${Date.now().toString(36)}_${import_crypto6.default.randomBytes(4).toString("hex")}`;
var toIso2 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var toRedemptionView = (r) => ({
  id: String(r.id),
  driverId: String(r.driver_id),
  level: Number(r.level),
  rewardName: String(r.reward_name),
  pointsAtRedeem: Number(r.points_at_redeem),
  status: r.status,
  redeemedAt: toIso2(r.redeemed_at),
  deliveredAt: toIso2(r.delivered_at)
});
var DriverRewardsService = class _DriverRewardsService {
  /** Suma (o resta) puntos dentro de una transacción ya abierta por otro servicio. Nunca deja los puntos en negativo. */
  static async addPoints(conn, driverId, delta, reason, opts) {
    const [rows] = await conn.query(
      "SELECT reward_points FROM driver_profiles WHERE user_id = ? FOR UPDATE",
      [driverId]
    );
    const row = rows[0];
    if (!row) return;
    const pointsAfter = Math.max(0, Number(row.reward_points) + delta);
    await conn.execute("UPDATE driver_profiles SET reward_points = ? WHERE user_id = ?", [pointsAfter, driverId]);
    await conn.execute(
      `INSERT INTO driver_reward_points_log (id, driver_id, delta, reason, ride_id, route_id, points_after)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [newId("rwl"), driverId, delta, reason, opts?.rideId ?? null, opts?.routeId ?? null, pointsAfter]
    );
  }
  static async recordRideCompleted(conn, driverId, rideId) {
    await _DriverRewardsService.addPoints(conn, driverId, 10, "RIDE_COMPLETED", { rideId });
  }
  static async recordFiveStarRating(conn, driverId, rideId) {
    await _DriverRewardsService.addPoints(conn, driverId, 5, "FIVE_STAR", { rideId });
  }
  static async recordTipReceived(conn, driverId, rideId) {
    await _DriverRewardsService.addPoints(conn, driverId, 10, "TIP_RECEIVED", { rideId });
  }
  static async recordZenithRoute4Stops(conn, driverId, routeId) {
    await _DriverRewardsService.addPoints(conn, driverId, 30, "ZENITH_ROUTE_4_STOPS", { routeId });
  }
  static async recordDriverCancellation(conn, driverId, rideId) {
    await _DriverRewardsService.addPoints(conn, driverId, -20, "DRIVER_CANCELLATION", { rideId });
  }
  static buildStatus(points, claimedLevels) {
    const ladder = REWARD_LADDER.map((l) => ({
      level: l.level,
      name: l.name,
      threshold: l.threshold,
      claimed: claimedLevels.has(l.level),
      claimedAt: null
    }));
    const next = REWARD_LADDER.find((l) => !claimedLevels.has(l.level)) ?? null;
    const prevThreshold = next ? REWARD_LADDER.find((l) => l.level === next.level - 1)?.threshold ?? 0 : 0;
    const span = next ? Math.max(1, next.threshold - prevThreshold) : 1;
    const progressRatio = next ? Math.max(0, Math.min(1, (points - prevThreshold) / span)) : 1;
    return {
      points,
      nextRewardLevel: next?.level ?? null,
      nextRewardName: next?.name ?? null,
      nextRewardThreshold: next?.threshold ?? null,
      pointsRemaining: next ? Math.max(0, next.threshold - points) : 0,
      progressRatio,
      canRedeemNext: next ? points >= next.threshold : false,
      ladder
    };
  }
  /** Estado actual del conductor para su perfil (puntos, siguiente premio, barra de progreso). */
  static async getStatus(driverId) {
    const pool2 = getPool();
    const [rows] = await pool2.query("SELECT reward_points FROM driver_profiles WHERE user_id = ?", [driverId]);
    if (!rows[0]) throw new HttpError(404, "Perfil de conductor no encontrado.");
    const [claimedRows] = await pool2.query(
      "SELECT level, redeemed_at FROM driver_reward_redemptions WHERE driver_id = ?",
      [driverId]
    );
    const claimedLevels = new Set(claimedRows.map((r) => Number(r.level)));
    const status = _DriverRewardsService.buildStatus(Number(rows[0].reward_points), claimedLevels);
    for (const item of status.ladder) {
      const row = claimedRows.find((r) => Number(r.level) === item.level);
      if (row) item.claimedAt = toIso2(row.redeemed_at);
    }
    return status;
  }
  static async listMyRedemptions(driverId) {
    const pool2 = getPool();
    const [rows] = await pool2.query(
      "SELECT * FROM driver_reward_redemptions WHERE driver_id = ? ORDER BY redeemed_at DESC",
      [driverId]
    );
    return rows.map(toRedemptionView);
  }
  /**
   * Canjea el premio de menor puntaje que aún no ha reclamado y cuyo umbral ya alcanzó.
   * Los puntos NO se tocan: solo queda marcado como reclamado para siempre (no hay ciclos).
   */
  static async redeemNext(driverId) {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query(
        "SELECT reward_points FROM driver_profiles WHERE user_id = ? FOR UPDATE",
        [driverId]
      );
      const row = rows[0];
      if (!row) throw new HttpError(404, "Perfil de conductor no encontrado.");
      const points = Number(row.reward_points);
      const [claimedRows] = await conn.query(
        "SELECT level FROM driver_reward_redemptions WHERE driver_id = ? FOR UPDATE",
        [driverId]
      );
      const claimedLevels = new Set(claimedRows.map((r) => Number(r.level)));
      const next = REWARD_LADDER.find((l) => !claimedLevels.has(l.level));
      if (!next) throw new HttpError(400, "Ya reclamaste las 6 recompensas disponibles.");
      if (points < next.threshold) {
        throw new HttpError(400, `A\xFAn no alcanzas los ${next.threshold} puntos para "${next.name}". Te faltan ${next.threshold - points}.`);
      }
      const redemptionId = newId("rwr");
      await conn.execute(
        `INSERT INTO driver_reward_redemptions (id, driver_id, level, reward_name, points_at_redeem, status)
         VALUES (?, ?, ?, ?, ?, 'PENDING')`,
        [redemptionId, driverId, next.level, next.name, points]
      );
      const [redemptionRow] = await conn.query("SELECT * FROM driver_reward_redemptions WHERE id = ?", [redemptionId]);
      const status = _DriverRewardsService.buildStatus(points, /* @__PURE__ */ new Set([...claimedLevels, next.level]));
      return { status, redemption: toRedemptionView(redemptionRow[0]) };
    });
  }
  // ------------------------------------------------------------ Panel admin
  static async listPendingRedemptions() {
    const pool2 = getPool();
    const [rows] = await pool2.query(
      `SELECT r.*, u.full_name AS driver_name, u.phone AS driver_phone
       FROM driver_reward_redemptions r JOIN users u ON u.id = r.driver_id
       WHERE r.status = 'PENDING' ORDER BY r.redeemed_at ASC`
    );
    return rows.map((r) => ({ ...toRedemptionView(r), driverName: r.driver_name ?? null, driverPhone: r.driver_phone ?? null }));
  }
  static async markDelivered(redemptionId, adminId) {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM driver_reward_redemptions WHERE id = ? FOR UPDATE", [redemptionId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, "Canje no encontrado.");
      if (row.status === "DELIVERED") throw new HttpError(409, "Este canje ya fue marcado como entregado.");
      await conn.execute(
        `UPDATE driver_reward_redemptions SET status = 'DELIVERED', delivered_at = NOW(3), delivered_by = ? WHERE id = ?`,
        [adminId, redemptionId]
      );
      const [after] = await conn.query("SELECT * FROM driver_reward_redemptions WHERE id = ?", [redemptionId]);
      return toRedemptionView(after[0]);
    });
  }
  // ------------------------------------------------------------ Barrido semanal (sin cancelar -> +50)
  /**
   * Por cada conductor aprobado, revisa la última semana ISO (lunes-domingo) ya cerrada
   * que todavía no fue procesada. Si completó al menos 1 viaje/entrega esa semana y no
   * canceló ninguno, otorga +50 puntos. Un conductor inactivo esa semana no gana nada
   * (evita abuso de cuentas sin actividad).
   */
  static async sweepWeeklyNoCancelBonus() {
    const pool2 = getPool();
    const [drivers] = await pool2.query(
      `SELECT user_id, reward_last_week_processed FROM driver_profiles WHERE status = 'APPROVED'`
    );
    let awarded = 0;
    for (const d of drivers) {
      try {
        const didAward = await _DriverRewardsService.processDriverWeeklyBonus(String(d.user_id), d.reward_last_week_processed);
        if (didAward) awarded++;
      } catch (err) {
        console.error("[DRIVER_REWARDS] Barrido semanal fall\xF3 para", d.user_id, err.message);
      }
    }
    return awarded;
  }
  static async processDriverWeeklyBonus(driverId, lastProcessed) {
    const pool2 = getPool();
    const now = /* @__PURE__ */ new Date();
    const dow = (now.getUTCDay() + 6) % 7;
    const thisMonday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dow));
    const closedWeekMonday = new Date(thisMonday);
    closedWeekMonday.setUTCDate(closedWeekMonday.getUTCDate() - 7);
    const closedWeekSunday = new Date(closedWeekMonday);
    closedWeekSunday.setUTCDate(closedWeekSunday.getUTCDate() + 6);
    const closedWeekStr = closedWeekMonday.toISOString().slice(0, 10);
    const lastStr = lastProcessed instanceof Date ? lastProcessed.toISOString().slice(0, 10) : lastProcessed ? String(lastProcessed).slice(0, 10) : null;
    if (lastStr && lastStr >= closedWeekStr) return false;
    return withTransaction(async (conn) => {
      const [rows] = await conn.query(
        "SELECT reward_last_week_processed FROM driver_profiles WHERE user_id = ? FOR UPDATE",
        [driverId]
      );
      const current = rows[0]?.reward_last_week_processed;
      const currentStr = current instanceof Date ? current.toISOString().slice(0, 10) : current ? String(current).slice(0, 10) : null;
      if (currentStr && currentStr >= closedWeekStr) return false;
      const weekStartSql = `${closedWeekStr} 00:00:00`;
      const weekEndSql = `${closedWeekSunday.toISOString().slice(0, 10)} 23:59:59`;
      const [completedRows] = await conn.query(
        `SELECT COUNT(*) AS c FROM rides WHERE driver_id = ? AND status = 'COMPLETED' AND completed_at BETWEEN ? AND ?`,
        [driverId, weekStartSql, weekEndSql]
      );
      const [cancelledRows] = await conn.query(
        `SELECT COUNT(*) AS c FROM rides WHERE driver_id = ? AND status = 'CANCELLED' AND cancelled_by = ? AND updated_at BETWEEN ? AND ?`,
        [driverId, driverId, weekStartSql, weekEndSql]
      );
      const completed = Number(completedRows[0].c);
      const cancelled = Number(cancelledRows[0].c);
      await conn.execute("UPDATE driver_profiles SET reward_last_week_processed = ? WHERE user_id = ?", [closedWeekStr, driverId]);
      if (completed > 0 && cancelled === 0) {
        await _DriverRewardsService.addPoints(conn, driverId, 50, "WEEKLY_NO_CANCEL");
        return true;
      }
      return false;
    });
  }
  static {
    this.timer = null;
  }
  /** Igual patrón que DispatchService/WaitEscalationService: barrido automático en el servidor real. */
  static startSweeper(intervalMs = 60 * 60 * 1e3) {
    if (_DriverRewardsService.timer) return;
    let running = false;
    _DriverRewardsService.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await _DriverRewardsService.sweepWeeklyNoCancelBonus();
      } catch (err) {
        console.error("[DRIVER_REWARDS] Barrido fall\xF3:", err.message);
      } finally {
        running = false;
      }
    }, intervalMs);
    _DriverRewardsService.timer.unref();
  }
  static stopSweeper() {
    if (_DriverRewardsService.timer) clearInterval(_DriverRewardsService.timer);
    _DriverRewardsService.timer = null;
  }
};

// server/services/ride.service.ts
var GEOFENCE_RADIUS_KM = 0.15;
var assertWithinGeofence = (ride, point, errorLabel) => {
  const driverLat = ride.driver_lat === null || ride.driver_lat === void 0 ? null : Number(ride.driver_lat);
  const driverLng = ride.driver_lng === null || ride.driver_lng === void 0 ? null : Number(ride.driver_lng);
  if (driverLat === null || driverLng === null || Number.isNaN(driverLat) || Number.isNaN(driverLng)) {
    throw new HttpError(400, `No tenemos tu ubicaci\xF3n GPS. Activa el GPS y espera unos segundos antes de confirmar ${errorLabel}.`);
  }
  const distanceKm = getGeodesicDistance(driverLat, driverLng, point.lat, point.lng);
  if (distanceKm > GEOFENCE_RADIUS_KM) {
    const meters = Math.round(distanceKm * 1e3);
    throw new HttpError(400, `Est\xE1s a ${meters} m de ${errorLabel}. Ac\xE9rcate a menos de 150 m para confirmar.`);
  }
};
var rideNotices = (v) => {
  const ev = { type: "ride", rideId: v.id, status: v.status };
  const out = [{ userId: v.passengerId, event: ev }];
  if (v.driverId) out.push({ userId: v.driverId, event: ev });
  return out;
};
var DRIVER_TRANSITIONS = {
  DRIVER_ASSIGNED: ["DRIVER_ARRIVING"],
  DRIVER_ARRIVING: ["WAITING_FOR_OTP"]
};
var OTP_MAX_ATTEMPTS2 = 3;
var otpSecret = () => {
  const s = process.env.OTP_SECRET;
  if (!s && process.env.NODE_ENV === "production") throw new Error("OTP_SECRET no configurado.");
  return s || "ZENITH_DEV_OTP_SECRET";
};
var hashOtp2 = (rideId, code) => import_crypto7.default.createHmac("sha256", otpSecret()).update(`${rideId}:${code}`).digest("hex");
var hashDeliveryOtp = (rideId, code) => import_crypto7.default.createHmac("sha256", otpSecret()).update(`${rideId}:DELIVERY:${code}`).digest("hex");
var TERMINAL_STATUSES = ["COMPLETED", "CANCELLED", "EXPIRED", "ENDED_EARLY"];
var HISTORY_PAGE_SIZE_MAX = 50;
var toNum = (v) => Number(v);
var toIso3 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var parseJson = (v) => {
  if (v === null || v === void 0) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  }
  return v;
};
var toRideView = (r) => {
  const orderType = r.order_type === "FOOD" ? "FOOD" : r.order_type === "TAXI" ? "TAXI" : "DELIVERY";
  const isFood = orderType === "FOOD";
  return {
    id: String(r.id),
    status: r.status,
    passengerId: String(r.passenger_id),
    passengerName: r.passenger_name ?? null,
    driverId: r.driver_id ?? null,
    driverName: r.driver_name ?? null,
    driverPhone: null,
    driverPlate: r.driver_plate ?? null,
    origin: { address: String(r.origin_address), lat: toNum(r.origin_lat), lng: toNum(r.origin_lng) },
    destination: { address: String(r.destination_address), lat: toNum(r.destination_lat), lng: toNum(r.destination_lng) },
    driverLocation: r.driver_lat !== null && r.driver_lat !== void 0 ? { lat: toNum(r.driver_lat), lng: toNum(r.driver_lng) } : null,
    price: toNum(r.protected_price),
    distanceKm: r.distance_km !== null ? toNum(r.distance_km) : null,
    paymentMethod: String(r.payment_method),
    delivery: orderType === "DELIVERY" ? parseJson(r.package_info) : null,
    orderType,
    food: isFood ? parseJson(r.package_info) : null,
    restaurantId: r.restaurant_id ?? null,
    createdAt: toIso3(r.created_at) || "",
    acceptedAt: toIso3(r.accepted_at),
    startedAt: toIso3(r.started_at),
    completedAt: toIso3(r.completed_at),
    rating: r.rating !== null && r.rating !== void 0 ? toNum(r.rating) : null,
    feedback: r.feedback ?? null,
    cancelledBy: r.cancelled_by ?? null,
    cancelReason: r.cancel_reason ?? null,
    cancellationFee: r.cancellation_fee !== null && r.cancellation_fee !== void 0 ? toNum(r.cancellation_fee) : 0,
    cancellationFeeReason: r.cancellation_fee_reason ?? null,
    endReason: r.end_reason ?? null,
    pausedReason: r.paused_reason ?? null,
    forgotItemStatus: r.forgot_item_status ?? "NONE",
    extraStopFee: r.extra_stop_fee !== null && r.extra_stop_fee !== void 0 ? toNum(r.extra_stop_fee) : 0,
    isEntrepreneurDelivery: r.is_entrepreneur_delivery === 1 || r.is_entrepreneur_delivery === true,
    entrepreneurQrPath: r.entrepreneur_qr_path ?? null,
    entrepreneurQrProvider: r.entrepreneur_qr_provider ?? null,
    entrepreneurPaymentStatus: r.entrepreneur_payment_status ?? null
  };
};
var lockRide = async (conn, rideId) => {
  const [rows] = await conn.query(
    "SELECT *, (otp_expires_at IS NOT NULL AND otp_expires_at <= NOW(3)) AS otp_expired FROM rides WHERE id = ? FOR UPDATE",
    [rideId]
  );
  if (!rows[0]) throw new HttpError(404, "Pedido no encontrado.");
  return rows[0];
};
var event = async (conn, rideId, actorRole, actorId, action, result = "OK") => {
  await conn.execute(
    "INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)",
    [rideId, actorRole, actorId, action, result]
  );
};
var cleanText = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : void 0;
var RideService = class _RideService {
  /** El cliente confirma la cotización firmada y se crea el pedido. */
  static async requestRide(input) {
    const { quote } = input;
    if (!quote || typeof quote !== "object") throw new HttpError(400, "Falta la cotizaci\xF3n.");
    const check = verifyQuoteSignature(quote);
    if (!check.valid) throw new HttpError(400, `Cotizaci\xF3n no v\xE1lida: ${check.reason}. Vuelve a cotizar.`);
    const quoteServiceType = quote.serviceType;
    const wantsTaxi = input.orderType === "TAXI";
    const quoteIsTaxi = quoteServiceType === "TAXI";
    if (wantsTaxi !== quoteIsTaxi) {
      throw new HttpError(400, "La cotizaci\xF3n no corresponde al tipo de servicio solicitado.");
    }
    const paymentMethod = ["cash", "yape", "plin"].includes(String(input.paymentMethod)) ? String(input.paymentMethod) : "cash";
    const idemKey = (cleanText(input.idempotencyKey, 120) || quote.quoteId).slice(0, 120);
    const payloadHash = import_crypto7.default.createHash("sha256").update(JSON.stringify({ p: input.passengerId, q: quote.quoteId, f: quote.totalFare.toFixed(2) })).digest("hex");
    const orderType = input.orderType === "FOOD" ? "FOOD" : input.orderType === "TAXI" ? "TAXI" : "DELIVERY";
    const delivery = orderType === "DELIVERY" && input.delivery ? {
      description: cleanText(input.delivery.description, 300),
      receptorName: cleanText(input.delivery.receptorName, 150),
      receptorPhone: cleanText(input.delivery.receptorPhone, 20),
      notes: cleanText(input.delivery.notes, 300)
    } : null;
    if (orderType === "FOOD" && !input.food) throw new HttpError(400, "Falta el detalle del pedido de comida.");
    const food = orderType === "FOOD" && input.food ? input.food : null;
    const packageInfo = orderType === "FOOD" ? food : delivery;
    const wantsEntrepreneur = orderType === "DELIVERY" && !!input.isEntrepreneurDelivery;
    const searchSeconds = await getNumberSetting("search_timeout_seconds", 300);
    const otpMinutes = await getNumberSetting("pickup_otp_minutes", 60);
    const result = await withTransaction(async (conn) => {
      const [idem] = await conn.query(
        "SELECT resource_id, payload_hash FROM idempotency_keys WHERE idem_key = ? FOR UPDATE",
        [idemKey]
      );
      if (idem[0]) {
        if (idem[0].payload_hash !== payloadHash) throw new HttpError(409, "Esta cotizaci\xF3n ya se us\xF3 para otro pedido.");
        const [rows2] = await conn.query("SELECT * FROM rides WHERE id = ?", [idem[0].resource_id]);
        if (!rows2[0]) throw new HttpError(409, "Pedido no disponible.");
        return { ride: toRideView(rows2[0]), otpCode: String(rows2[0].otp_code || ""), idempotent: true };
      }
      const [active] = await conn.query(
        `SELECT id FROM rides WHERE passenger_id = ?
         AND status IN ('SEARCHING_DRIVER','DRIVER_ASSIGNED','DRIVER_ARRIVING','WAITING_FOR_OTP','IN_PROGRESS') LIMIT 1`,
        [input.passengerId]
      );
      if (active[0]) throw new HttpError(409, "Ya tienes un pedido en curso.");
      const [users] = await conn.query(
        "SELECT full_name, phone, is_blocked, blocked_until, pending_debt FROM users WHERE id = ?",
        [input.passengerId]
      );
      const user = users[0];
      if (!user || user.is_blocked) throw new HttpError(403, "Cuenta no disponible.");
      if (user.blocked_until && new Date(user.blocked_until).getTime() > Date.now()) {
        throw new HttpError(403, "Tu cuenta est\xE1 bloqueada temporalmente por cancelaciones repetidas. Intenta m\xE1s tarde o contacta a soporte.");
      }
      await assertCanOrder(conn, input.passengerId);
      if (Number(user.pending_debt) > 0) {
        throw new HttpError(403, `Tienes una deuda pendiente de S/ ${Number(user.pending_debt).toFixed(2)} por un pedido anterior no pagado. Contacta a soporte para resolverla.`);
      }
      let entrepreneurQrPath = null;
      let entrepreneurQrProvider = null;
      if (wantsEntrepreneur) {
        const [qrRows] = await conn.query(
          "SELECT provider, qr_path FROM entrepreneur_qr WHERE user_id = ?",
          [input.passengerId]
        );
        if (!qrRows[0]) throw new HttpError(400, "Debes subir tu QR de cobro antes de pedir un Env\xEDo Emprendedor.");
        entrepreneurQrPath = String(qrRows[0].qr_path);
        entrepreneurQrProvider = String(qrRows[0].provider);
      }
      const rideId = import_crypto7.default.randomUUID();
      const otpCode = import_crypto7.default.randomInt(1e3, 1e4).toString();
      let deliveryOtpCode = import_crypto7.default.randomInt(1e3, 1e4).toString();
      while (deliveryOtpCode === otpCode) deliveryOtpCode = import_crypto7.default.randomInt(1e3, 1e4).toString();
      const city = quote.marketZone?.city || resolveCityFromCoordinates(quote.origin.lat, quote.origin.lng, quote.origin.address).city;
      await conn.execute(
        `INSERT INTO rides (
           id, passenger_id, passenger_name, passenger_phone, status, order_type, restaurant_id, city,
           origin_address, origin_lat, origin_lng, destination_address, destination_lat, destination_lng,
           distance_km, duration_min, protected_price, normal_fare, multiplier, payment_method,
           pricing_seal, pricing_version, quote_id, solicitude_status, package_info,
           otp_code, otp_hash, otp_expires_at, search_expires_at, delivery_otp_code, delivery_otp_hash,
           is_entrepreneur_delivery, entrepreneur_qr_path, entrepreneur_qr_provider, entrepreneur_payment_status)
         VALUES (?, ?, ?, ?, 'SEARCHING_DRIVER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REQUESTED', ?,
                 ?, ?, NOW(3) + INTERVAL ? MINUTE, NOW(3) + INTERVAL ? SECOND, ?, ?,
                 ?, ?, ?, ?)`,
        [
          rideId,
          input.passengerId,
          user.full_name,
          user.phone,
          orderType,
          input.restaurantId ?? null,
          city,
          quote.origin.address.slice(0, 255),
          quote.origin.lat,
          quote.origin.lng,
          quote.destination.address.slice(0, 255),
          quote.destination.lat,
          quote.destination.lng,
          quote.distance,
          quote.duration ?? null,
          quote.totalFare,
          quote.normalFare,
          quote.multiplier,
          paymentMethod,
          quote.pricingSeal,
          quote.pricingVersion,
          quote.quoteId,
          packageInfo ? JSON.stringify(packageInfo) : null,
          otpCode,
          hashOtp2(rideId, otpCode),
          otpMinutes,
          searchSeconds,
          deliveryOtpCode,
          hashDeliveryOtp(rideId, deliveryOtpCode),
          wantsEntrepreneur ? 1 : 0,
          entrepreneurQrPath,
          entrepreneurQrProvider,
          wantsEntrepreneur ? "pending" : null
        ]
      );
      await conn.execute(
        `INSERT INTO idempotency_keys (idem_key, user_id, scope, resource_id, payload_hash) VALUES (?, ?, 'RIDE_REQUEST', ?, ?)`,
        [idemKey, input.passengerId, rideId, payloadHash]
      );
      await event(conn, rideId, "SOLICITANTE", input.passengerId, "RIDE_REQUESTED");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return { ride: toRideView(rows[0]), otpCode, idempotent: false };
    });
    if (!result.idempotent) {
      DispatchService.runDispatchCycle(result.ride.id).catch(
        (err) => console.error("[DISPATCH] No se pudo iniciar despacho:", err.message)
      );
    }
    return result;
  }
  /** Datos del pedido para cliente o motorizado asignado. */
  static async getRide(rideId, userId, isAdmin5 = false) {
    const [rows] = await getPool().query("SELECT * FROM rides WHERE id = ?", [rideId]);
    const r = rows[0];
    if (!r) throw new HttpError(404, "Pedido no encontrado.");
    const isPassenger = r.passenger_id === userId;
    if (!isPassenger && r.driver_id !== userId && !isAdmin5) throw new HttpError(403, "No tienes acceso a este pedido.");
    const view = toRideView(r);
    if (!isPassenger) return view;
    if (!Number(r.otp_verified) && ["DRIVER_ASSIGNED", "DRIVER_ARRIVING", "WAITING_FOR_OTP", "SEARCHING_DRIVER"].includes(String(r.status))) {
      return { ...view, otpCode: String(r.otp_code || "") };
    }
    if (!Number(r.delivery_otp_verified) && r.status === "IN_PROGRESS") {
      return { ...view, deliveryOtpCode: String(r.delivery_otp_code || "") };
    }
    return view;
  }
  /** Pedido activo del usuario (cliente o motorizado), para reanudar la pantalla al abrir la app. */
  static async getActiveRide(userId) {
    const [rows] = await getPool().query(
      `SELECT * FROM rides WHERE (passenger_id = ? OR driver_id = ?)
       AND status IN ('SEARCHING_DRIVER','DRIVER_ASSIGNED','DRIVER_ARRIVING','WAITING_FOR_OTP','IN_PROGRESS')
       ORDER BY created_at DESC LIMIT 1`,
      [userId, userId]
    );
    return rows[0] ? toRideView(rows[0]) : null;
  }
  /**
   * Historial de pedidos terminados (entregado, cancelado o vencido) del cliente o del
   * motorizado. Paginado por fecha descendente, igual sirve para delivery que para comida.
   */
  static async getHistory(userId, page = 1, pageSize = 20) {
    const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
    const safeSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.min(Math.floor(pageSize), HISTORY_PAGE_SIZE_MAX) : 20;
    const offset = (safePage - 1) * safeSize;
    const statusPlaceholders = TERMINAL_STATUSES.map(() => "?").join(",");
    const [countRows] = await getPool().query(
      `SELECT COUNT(*) AS n FROM rides WHERE (passenger_id = ? OR driver_id = ?) AND status IN (${statusPlaceholders})`,
      [userId, userId, ...TERMINAL_STATUSES]
    );
    const total = Number(countRows[0]?.n || 0);
    const [rows] = await getPool().query(
      `SELECT * FROM rides WHERE (passenger_id = ? OR driver_id = ?) AND status IN (${statusPlaceholders})
       ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [userId, userId, ...TERMINAL_STATUSES, safeSize, offset]
    );
    return {
      items: rows.map(toRideView),
      page: safePage,
      pageSize: safeSize,
      total,
      hasMore: offset + rows.length < total
    };
  }
  /** El motorizado acepta la oferta que se le hizo. */
  static async acceptOffer(assignmentId, driverId) {
    const view = await withTransaction(async (conn) => {
      const [pre] = await conn.query("SELECT ride_id, driver_id FROM assignments WHERE id = ?", [assignmentId]);
      if (!pre[0] || pre[0].driver_id !== driverId) throw new HttpError(404, "Oferta no encontrada.");
      const ride = await lockRide(conn, String(pre[0].ride_id));
      const [asg] = await conn.query(
        "SELECT id, status, expires_at > NOW(3) AS alive FROM assignments WHERE id = ? FOR UPDATE",
        [assignmentId]
      );
      const a = asg[0];
      if (a.status === "ACCEPTED" && ride.driver_id === driverId) return toRideView(ride);
      if (a.status !== "OFFERED" || !Number(a.alive)) throw new HttpError(409, "La oferta ya venci\xF3.");
      if (ride.status !== "SEARCHING_DRIVER") throw new HttpError(409, "El pedido ya no est\xE1 disponible.");
      const [drv] = await conn.query(
        `SELECT d.status, u.full_name, u.phone, d.lat, d.lng, p.vehicle_plate FROM drivers_online d JOIN users u ON u.id = d.driver_id
         LEFT JOIN driver_profiles p ON p.user_id = d.driver_id
         WHERE d.driver_id = ? FOR UPDATE`,
        [driverId]
      );
      const d = drv[0];
      if (!d || d.status !== "AVAILABLE") throw new HttpError(409, "Debes estar disponible para aceptar.");
      await conn.execute(`UPDATE assignments SET status = 'ACCEPTED', responded_at = NOW(3) WHERE id = ?`, [assignmentId]);
      await conn.execute(
        `UPDATE rides SET status = 'DRIVER_ASSIGNED', solicitude_status = 'ASSIGNED', transit_status = 'TO_PICKUP',
           driver_id = ?, driver_name = ?, driver_phone = ?, driver_plate = ?, driver_lat = ?, driver_lng = ?, accepted_at = NOW(3)
         WHERE id = ?`,
        [driverId, d.full_name, d.phone, d.vehicle_plate ?? null, d.lat, d.lng, ride.id]
      );
      await conn.execute(`UPDATE drivers_online SET status = 'BUSY', current_ride_id = ? WHERE driver_id = ?`, [ride.id, driverId]);
      await conn.execute(
        `INSERT INTO dispatch_logs (ride_id, driver_id, assignment_id, event, details) VALUES (?, ?, ?, 'ASSIGNMENT_ACCEPTED', 'Aceptado por el motorizado')`,
        [ride.id, driverId, assignmentId]
      );
      await event(conn, String(ride.id), "MOTORIZADO", driverId, "OFFER_ACCEPTED");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [ride.id]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
  /** El motorizado rechaza: se ofrece al siguiente al instante. */
  static async rejectOffer(assignmentId, driverId) {
    const rideId = await withTransaction(async (conn) => {
      const [asg] = await conn.query("SELECT ride_id, driver_id, status FROM assignments WHERE id = ? FOR UPDATE", [assignmentId]);
      const a = asg[0];
      if (!a || a.driver_id !== driverId) throw new HttpError(404, "Oferta no encontrada.");
      if (a.status !== "OFFERED") return String(a.ride_id);
      await conn.execute(`UPDATE assignments SET status = 'REJECTED', responded_at = NOW(3) WHERE id = ?`, [assignmentId]);
      await conn.execute(
        `INSERT INTO dispatch_logs (ride_id, driver_id, assignment_id, event, details) VALUES (?, ?, ?, 'ASSIGNMENT_REJECTED', 'Rechazado por el motorizado')`,
        [a.ride_id, driverId, assignmentId]
      );
      return String(a.ride_id);
    });
    await DispatchService.runDispatchCycle(rideId);
  }
  /** Avance del motorizado: en camino -> llegué (pide código) -> entregado. */
  static async updateStatus(rideId, driverId, next) {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      const allowed = DRIVER_TRANSITIONS[String(ride.status)] || [];
      if (!allowed.includes(next)) {
        throw new HttpError(400, next === "IN_PROGRESS" ? "Para iniciar el viaje debes ingresar el c\xF3digo del cliente." : `No se puede pasar de ${ride.status} a ${next}.`);
      }
      if (next === "WAITING_FOR_OTP") {
        assertWithinGeofence(ride, { lat: Number(ride.origin_lat), lng: Number(ride.origin_lng) }, "el punto de recojo");
      }
      const extra = {
        DRIVER_ARRIVING: ", transit_status = 'TO_PICKUP'",
        WAITING_FOR_OTP: ", transit_status = 'AT_PICKUP', pickup_arrived_at = NOW(3)"
      };
      await conn.execute(`UPDATE rides SET status = ?${extra[next] || ""} WHERE id = ?`, [next, rideId]);
      await event(conn, rideId, "MOTORIZADO", driverId, `STATUS_${next}`);
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
  /** El motorizado ingresa el código que le dicta el cliente. 3 intentos. */
  static async verifyOtp(rideId, driverId, code) {
    const outcome = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.status !== "WAITING_FOR_OTP") throw new HttpError(400, "Primero marca que llegaste al punto de recojo.");
      if (Number(ride.otp_attempts) >= OTP_MAX_ATTEMPTS2) throw new HttpError(429, "C\xF3digo bloqueado por intentos. Contacta a soporte.");
      if (Number(ride.otp_expired)) throw new HttpError(400, "El c\xF3digo venci\xF3. Contacta a soporte.");
      const given = typeof code === "string" ? code.trim() : "";
      const ok = /^\d{4}$/.test(given) && import_crypto7.default.timingSafeEqual(Buffer.from(hashOtp2(rideId, given), "hex"), Buffer.from(String(ride.otp_hash), "hex"));
      if (!ok) {
        await conn.execute("UPDATE rides SET otp_attempts = otp_attempts + 1 WHERE id = ?", [rideId]);
        await event(conn, rideId, "MOTORIZADO", driverId, "OTP_CHECK", "WRONG");
        return { ok: false, left: OTP_MAX_ATTEMPTS2 - Number(ride.otp_attempts) - 1 };
      }
      await conn.execute(
        `UPDATE rides SET status = 'IN_PROGRESS', otp_verified = 1, transit_status = 'IN_TRANSIT',
           solicitude_status = 'ACTIVE', started_at = NOW(3), driver_started_trip_at = NOW(3) WHERE id = ?`,
        [rideId]
      );
      await event(conn, rideId, "MOTORIZADO", driverId, "OTP_CHECK", "OK");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return { ok: true, ride: toRideView(rows[0]) };
    });
    if (!outcome.ok) throw new HttpError(400, `C\xF3digo incorrecto. Te quedan ${Math.max(0, outcome.left)} intentos.`);
    notify(rideNotices(outcome.ride));
    return outcome.ride;
  }
  /**
   * El motorizado ingresa el código que le dicta el CLIENTE al momento de la entrega.
   * Es el único camino que puede cerrar el pedido (ver DRIVER_TRANSITIONS). 3 intentos,
   * independientes del PIN de recojo.
   */
  static async verifyDeliveryOtp(rideId, driverId, code) {
    const outcome = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.status === "COMPLETED") throw new HttpError(400, "Este pedido ya fue entregado.");
      if (ride.status !== "IN_PROGRESS") throw new HttpError(400, "Primero debes iniciar el viaje con el c\xF3digo de recojo.");
      if (ride.is_entrepreneur_delivery === 1 && ride.entrepreneur_payment_status !== "confirmed") {
        throw new HttpError(400, "Falta la confirmaci\xF3n de pago del emprendedor antes de entregar.");
      }
      if (Number(ride.delivery_otp_attempts) >= OTP_MAX_ATTEMPTS2) {
        throw new HttpError(429, "C\xF3digo de entrega bloqueado por intentos. Contacta a soporte.");
      }
      assertWithinGeofence(ride, { lat: Number(ride.destination_lat), lng: Number(ride.destination_lng) }, "el destino");
      const given = typeof code === "string" ? code.trim() : "";
      const ok = /^\d{4}$/.test(given) && import_crypto7.default.timingSafeEqual(Buffer.from(hashDeliveryOtp(rideId, given), "hex"), Buffer.from(String(ride.delivery_otp_hash), "hex"));
      if (!ok) {
        await conn.execute("UPDATE rides SET delivery_otp_attempts = delivery_otp_attempts + 1 WHERE id = ?", [rideId]);
        await event(conn, rideId, "MOTORIZADO", driverId, "DELIVERY_OTP_CHECK", "WRONG");
        return { ok: false, left: OTP_MAX_ATTEMPTS2 - Number(ride.delivery_otp_attempts) - 1 };
      }
      await conn.execute(
        `UPDATE rides SET status = 'COMPLETED', delivery_otp_verified = 1, delivery_status = 'DELIVERED_OTP',
           transit_status = 'AT_DESTINATION', solicitude_status = 'COMPLETED',
           destination_arrived_at = NOW(3), completed_at = NOW(3) WHERE id = ?`,
        [rideId]
      );
      await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [driverId]);
      await WalletService.chargeRideCommission(
        conn,
        rideId,
        driverId,
        Number(ride.protected_price) + Number(ride.extra_stop_fee || 0),
        String(ride.order_type)
      );
      await DriverRewardsService.recordRideCompleted(conn, driverId, rideId);
      await event(conn, rideId, "MOTORIZADO", driverId, "DELIVERY_OTP_CHECK", "OK");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return { ok: true, ride: toRideView(rows[0]) };
    });
    if (!outcome.ok) throw new HttpError(400, `C\xF3digo incorrecto. Te quedan ${Math.max(0, outcome.left)} intentos.`);
    notify(rideNotices(outcome.ride));
    return outcome.ride;
  }
  /**
   * El cliente califica al motorizado (1 a 5 estrellas) tras un pedido entregado.
   * Una sola vez por pedido; recalcula el promedio del motorizado al vuelo.
   */
  static async rateRide(rideId, passengerId, rating, feedback) {
    const stars = Number(rating);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
      throw new HttpError(400, "La calificaci\xF3n debe ser un n\xFAmero entero de 1 a 5.");
    }
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.passenger_id !== passengerId) throw new HttpError(403, "Solo el cliente puede calificar este pedido.");
      if (ride.status !== "COMPLETED") throw new HttpError(400, "Solo se puede calificar un pedido ya entregado.");
      if (ride.rating !== null) throw new HttpError(409, "Ya calificaste este pedido.");
      if (!ride.driver_id) throw new HttpError(400, "Este pedido no tiene motorizado asociado.");
      await conn.execute("UPDATE rides SET rating = ?, feedback = ? WHERE id = ?", [stars, cleanText(feedback, 500) ?? null, rideId]);
      const [avg] = await conn.query(
        "SELECT ROUND(AVG(rating), 2) AS avg_rating FROM rides WHERE driver_id = ? AND rating IS NOT NULL",
        [ride.driver_id]
      );
      const newAverage = Number(avg[0]?.avg_rating ?? stars);
      await conn.execute("UPDATE driver_profiles SET rating = ? WHERE user_id = ?", [newAverage, ride.driver_id]);
      await conn.execute("UPDATE users SET rating = ? WHERE id = ?", [newAverage, ride.driver_id]);
      if (stars === 5) await DriverRewardsService.recordFiveStarRating(conn, String(ride.driver_id), rideId);
      await event(conn, rideId, "SOLICITANTE", passengerId, "RIDE_RATED");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
  /**
   * Penalidad al cliente por cancelar tarde (migración 027). Primeros `cancel_grace_seconds`
   * desde que pidió: gratis. Si todavía no hay motorizado asignado: gratis (nadie gastó nada).
   * Con motorizado en camino: `cancel_fee_en_route`. Con motorizado ya esperando: `cancel_fee_arrived`.
   * 100% de ese monto se acredita al motorizado (ver WalletService.compensateDriver), Zénith no cobra comisión sobre él.
   */
  static async computeClientCancellationFee(ride) {
    const graceSeconds = await getNumberSetting("cancel_grace_seconds", 30);
    const elapsedSeconds = (Date.now() - new Date(ride.created_at).getTime()) / 1e3;
    if (elapsedSeconds <= graceSeconds || !ride.driver_id) return { fee: 0, reason: "GRACE" };
    if (ride.status === "WAITING_FOR_OTP") {
      return { fee: await getNumberSetting("cancel_fee_arrived", 5), reason: "ARRIVED" };
    }
    if (ride.status === "DRIVER_ASSIGNED" || ride.status === "DRIVER_ARRIVING") {
      return { fee: await getNumberSetting("cancel_fee_en_route", 3), reason: "EN_ROUTE" };
    }
    return { fee: 0, reason: "GRACE" };
  }
  /** Cancelar: el cliente o el motorizado asignado, antes de que termine. */
  static async cancelRide(rideId, userId, reason) {
    const offerClosed = [];
    let cancelWarning = null;
    const view = await withTransaction(async (conn) => {
      offerClosed.length = 0;
      cancelWarning = null;
      const ride = await lockRide(conn, rideId);
      const isPassenger = ride.passenger_id === userId;
      const isDriver = ride.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, "No puedes cancelar este pedido.");
      if (["COMPLETED", "CANCELLED", "EXPIRED", "ENDED_EARLY"].includes(String(ride.status))) throw new HttpError(400, "El pedido ya termin\xF3.");
      if (ride.status === "IN_PROGRESS") throw new HttpError(400, "El pedido ya est\xE1 en camino; contacta a soporte.");
      let fee = 0;
      let feeReason = "GRACE";
      if (isPassenger) ({ fee, reason: feeReason } = await _RideService.computeClientCancellationFee(ride));
      await conn.execute(
        `UPDATE rides SET status = 'CANCELLED', solicitude_status = 'CANCELLED', cancelled_by = ?, cancel_reason = ?,
           cancellation_fee = ?, cancellation_fee_reason = ? WHERE id = ?`,
        [userId, cleanText(reason, 255) ?? null, fee, fee > 0 ? feeReason : null, rideId]
      );
      const [openOffers] = await conn.query(`SELECT id, driver_id FROM assignments WHERE ride_id = ? AND status = 'OFFERED'`, [rideId]);
      for (const o of openOffers) {
        offerClosed.push({ userId: String(o.driver_id), event: { type: "offer.closed", assignmentId: String(o.id), reason: "CANCELLED" } });
      }
      await conn.execute(`UPDATE assignments SET status = 'CANCELLED', responded_at = NOW(3) WHERE ride_id = ? AND status = 'OFFERED'`, [rideId]);
      if (ride.driver_id) {
        await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [ride.driver_id]);
      }
      if (isDriver) await DriverRewardsService.recordDriverCancellation(conn, userId, rideId);
      if (fee > 0 && ride.driver_id) {
        const label = feeReason === "ARRIVED" ? "ya hab\xEDa llegado a esperarte" : "ya iba en camino";
        await WalletService.compensateDriver(
          conn,
          String(ride.driver_id),
          rideId,
          fee,
          `Compensaci\xF3n por cancelaci\xF3n del cliente (${label}), pedido #${rideId.slice(0, 8)}`
        );
        await conn.execute(
          `INSERT INTO client_cancellation_log (id, passenger_id, ride_id, fee, reason) VALUES (?, ?, ?, ?, ?)`,
          [import_crypto7.default.randomUUID(), userId, rideId, fee, feeReason]
        );
      }
      await recordCancellation(conn, {
        rideId,
        userId,
        actor: isPassenger ? "SOLICITANTE" : "MOTORIZADO",
        statusBefore: String(ride.status),
        reason: cleanText(reason, 255) ?? null,
        fee
      });
      cancelWarning = isPassenger ? await applyClientCancelPolicy(conn, userId) : await applyDriverCancelPolicy(conn, userId);
      await event(conn, rideId, isPassenger ? "SOLICITANTE" : "MOTORIZADO", userId, "RIDE_CANCELLED");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify([...rideNotices(view), ...offerClosed]);
    return { ...view, cancelWarning };
  }
  /**
   * El motorizado marca que, tras esperar lo suficiente en el punto de recojo, el cliente
   * no salió. Cuenta como cancelación del cliente (tarifa `cancel_fee_arrived`, 100% para
   * el motorizado) y exige que ya haya subido al menos una foto de evidencia del lugar.
   */
  static async reportNoShow(rideId, driverId) {
    const offerClosed = [];
    const view = await withTransaction(async (conn) => {
      offerClosed.length = 0;
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.status !== "WAITING_FOR_OTP") throw new HttpError(400, "Solo puedes marcar esto cuando ya llegaste al punto de recojo.");
      if (!ride.pickup_arrived_at) throw new HttpError(400, "No se registr\xF3 tu hora de llegada. Contacta a soporte.");
      const waitMinutes = await getNumberSetting("no_show_wait_minutes", 5);
      const waitedMinutes = (Date.now() - new Date(ride.pickup_arrived_at).getTime()) / 6e4;
      if (waitedMinutes < waitMinutes) {
        throw new HttpError(400, `Debes esperar al menos ${waitMinutes} minutos antes de marcar "Cliente no sali\xF3".`);
      }
      const [evid] = await conn.query(
        `SELECT id FROM ride_evidence WHERE ride_id = ? AND uploaded_by = ? AND stage = 'INCIDENT' LIMIT 1`,
        [rideId, driverId]
      );
      if (!evid[0]) throw new HttpError(400, 'Sube primero una foto de evidencia del lugar (categor\xEDa "Incidente").');
      const fee = await getNumberSetting("cancel_fee_arrived", 5);
      await conn.execute(
        `UPDATE rides SET status = 'CANCELLED', solicitude_status = 'CANCELLED', cancelled_by = ?, cancel_reason = 'Cliente no sali\xF3',
           cancellation_fee = ?, cancellation_fee_reason = 'NO_SHOW' WHERE id = ?`,
        [driverId, fee, rideId]
      );
      await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [driverId]);
      await WalletService.compensateDriver(
        conn,
        driverId,
        rideId,
        fee,
        `Compensaci\xF3n: cliente no sali\xF3 a recoger, pedido #${rideId.slice(0, 8)}`
      );
      await conn.execute(
        `INSERT INTO client_cancellation_log (id, passenger_id, ride_id, fee, reason) VALUES (?, ?, ?, ?, 'NO_SHOW')`,
        [import_crypto7.default.randomUUID(), ride.passenger_id, rideId, fee]
      );
      await recordCancellation(conn, {
        rideId,
        userId: String(ride.passenger_id),
        actor: "SOLICITANTE",
        statusBefore: String(ride.status),
        reason: "Cliente no sali\xF3 (marcado por el motorizado)",
        fee
      });
      await applyClientCancelPolicy(conn, String(ride.passenger_id));
      await event(conn, rideId, "MOTORIZADO", driverId, "RIDE_CANCELLED", "NO_SHOW");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify([...rideNotices(view), ...offerClosed]);
    return view;
  }
  /**
   * Termina un viaje TAXI en curso ANTES de llegar al destino (emergencia del
   * pasajero, o "me olvidé algo" cuando el conductor no acepta regresar).
   * Cobra tarifa prorrateada por la distancia realmente recorrida (origen -> última
   * posición GPS conocida del conductor), nunca más que la tarifa protegida completa,
   * con piso en la tarifa mínima de taxi. Deja al conductor disponible de inmediato.
   */
  /**
   * Calcula la tarifa prorrateada hasta la última posición GPS conocida del
   * conductor. `transfer_base_km` suma los km ya recorridos en un trasbordo
   * previo (si lo hubo), para que el prorrateo siga sumando sobre el trayecto
   * COMPLETO del pasajero y no solo sobre el tramo del conductor actual.
   */
  static proratedFareSoFar(ride) {
    const totalKm = ride.distance_km !== null ? Number(ride.distance_km) : 0;
    const driverLat = ride.driver_lat === null || ride.driver_lat === void 0 ? null : Number(ride.driver_lat);
    const driverLng = ride.driver_lng === null || ride.driver_lng === void 0 ? null : Number(ride.driver_lng);
    const legKm = driverLat !== null && driverLng !== null ? getGeodesicDistance(Number(ride.origin_lat), Number(ride.origin_lng), driverLat, driverLng) : 0;
    const baseKm = Number(ride.transfer_base_km || 0) + legKm;
    const fraction = totalKm > 0 ? Math.min(1, Math.max(0, baseKm / totalKm)) : 0;
    return { fraction, totalKm, baseKm };
  }
  static async endRideEarly(conn, ride, reason, opts = {}) {
    const rideId = String(ride.id);
    const driverId = ride.driver_id ? String(ride.driver_id) : null;
    let proratedFare = 0;
    if (!opts.zeroPrice) {
      const { fraction } = _RideService.proratedFareSoFar(ride);
      const taxiMin = await getNumberSetting("taxi_min", 6);
      const protectedPrice = Number(ride.protected_price) + Number(ride.extra_stop_fee || 0);
      proratedFare = Math.min(protectedPrice, Math.max(taxiMin, Number((protectedPrice * fraction).toFixed(2))));
    }
    await conn.execute(
      `UPDATE rides SET status = 'ENDED_EARLY', end_reason = ?, paused_at = NULL, paused_reason = NULL,
         protected_price = ?, solicitude_status = 'COMPLETED', completed_at = NOW(3) WHERE id = ?`,
      [reason, proratedFare, rideId]
    );
    if (driverId) {
      await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [driverId]);
      if (!opts.skipDriverPayout && !opts.zeroPrice) {
        await WalletService.chargeRideCommission(conn, rideId, driverId, proratedFare, String(ride.order_type));
      }
    }
    return proratedFare;
  }
  /**
   * El pasajero (TAXI, viaje en curso) declara una emergencia personal: el viaje
   * termina donde esté el conductor ahora mismo, se cobra solo lo recorrido y
   * queda registrado como evento de emergencia para que soporte lo vea.
   */
  static async passengerEmergencyEnd(rideId, passengerId, comment) {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.passenger_id !== passengerId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (String(ride.order_type) !== "TAXI") throw new HttpError(400, "Esta opci\xF3n es solo para viajes TAXI.");
      if (ride.status !== "IN_PROGRESS") throw new HttpError(400, "Solo puedes hacer esto con el viaje en curso.");
      await _RideService.endRideEarly(conn, ride, "EMERGENCY");
      await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, comment)
         VALUES (?, ?, 'SOLICITANTE', 'EMERGENCIA_PASAJERO', ?, ?, ?)`,
        [rideId, passengerId, Number(ride.origin_lat), Number(ride.origin_lng), cleanText(comment, 500) ?? null]
      );
      await event(conn, rideId, "SOLICITANTE", passengerId, "RIDE_ENDED_EMERGENCY");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
  /**
   * El pasajero (TAXI, viaje en curso) pide regresar porque se le olvidó algo.
   * No cancela nada todavía: solo pausa el viaje y avisa al conductor por el chat
   * (el mensaje mismo lo manda el route handler, reusando chat.service.ts).
   */
  static async requestForgotItem(rideId, passengerId) {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.passenger_id !== passengerId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (String(ride.order_type) !== "TAXI") throw new HttpError(400, "Esta opci\xF3n es solo para viajes TAXI.");
      if (ride.status !== "IN_PROGRESS") throw new HttpError(400, "Solo puedes hacer esto con el viaje en curso.");
      if (ride.forgot_item_status === "PENDING_DRIVER") throw new HttpError(409, "Ya le avisamos al conductor, espera su respuesta.");
      await conn.execute(
        `UPDATE rides SET paused_at = NOW(3), paused_reason = 'FORGOT_ITEM', forgot_item_status = 'PENDING_DRIVER' WHERE id = ?`,
        [rideId]
      );
      await event(conn, rideId, "SOLICITANTE", passengerId, "FORGOT_ITEM_REQUESTED");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
  /** El conductor acepta (regresa, +S/1.00 de parada extra) o rechaza (soporte cierra el viaje donde está, cobrando solo lo recorrido). */
  static async respondForgotItem(rideId, driverId, accept) {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.forgot_item_status !== "PENDING_DRIVER") throw new HttpError(400, 'No hay ninguna solicitud de "olvid\xE9 algo" pendiente.');
      if (accept === true) {
        await conn.execute(
          `UPDATE rides SET forgot_item_status = 'ACCEPTED', paused_at = NULL, paused_reason = NULL,
             extra_stop_fee = extra_stop_fee + 1.00 WHERE id = ?`,
          [rideId]
        );
        await event(conn, rideId, "MOTORIZADO", driverId, "FORGOT_ITEM_ACCEPTED");
      } else {
        await conn.execute(`UPDATE rides SET forgot_item_status = 'DECLINED' WHERE id = ?`, [rideId]);
        await _RideService.endRideEarly(conn, ride, "FORGOT_ITEM_DECLINED");
        await event(conn, rideId, "MOTORIZADO", driverId, "FORGOT_ITEM_DECLINED");
      }
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
  /**
   * El pasajero reporta que el conductor le pidió cancelar el pedido (para esquivar
   * la comisión, como en InDrive). -20 puntos de conducta al conductor; a la 2da vez,
   * restricción de 48h (reutiliza driver_profiles.suspended_until, ya filtrado por
   * dispatch.service.ts). Queda en un log inmutable, nunca se edita ni se borra.
   */
  static async reportPressuredCancel(rideId, passengerId) {
    return withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.passenger_id !== passengerId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (!ride.driver_id) throw new HttpError(400, "Este pedido no tiene conductor asignado.");
      const driverId = String(ride.driver_id);
      await conn.execute(
        `INSERT INTO driver_pressured_cancel_reports (id, driver_id, ride_id, reported_by) VALUES (?, ?, ?, ?)`,
        [import_crypto7.default.randomUUID(), driverId, rideId, passengerId]
      );
      await conn.execute(
        `UPDATE driver_profiles SET conduct_points = GREATEST(0, conduct_points - 20) WHERE user_id = ?`,
        [driverId]
      );
      const [cnt] = await conn.query(
        `SELECT COUNT(*) AS n FROM driver_pressured_cancel_reports WHERE driver_id = ?`,
        [driverId]
      );
      const reportCount = Number(cnt[0]?.n || 0);
      let suspended = false;
      if (reportCount >= 2) {
        await conn.execute(
          `UPDATE driver_profiles SET suspended_until = NOW(3) + INTERVAL 48 HOUR WHERE user_id = ?`,
          [driverId]
        );
        suspended = true;
      }
      await event(conn, rideId, "SOLICITANTE", passengerId, "DRIVER_PRESSURED_CANCEL_REPORTED");
      return { reportCount, suspended };
    });
  }
  /**
   * El conductor (TAXI, viaje en curso) reporta avería/trasbordo: el viaje se
   * pausa, se avisa al pasajero por el chat, y vuelve a SEARCHING_DRIVER desde
   * el punto GPS actual (no desde el origen) para que otro motorizado lo tome
   * SIN que el pasajero pierda su pedido ni la tarifa ya acordada. Al conductor
   * que se averió se le paga su tramo (prorrateado) de inmediato. Si nadie toma
   * el trasbordo antes de que venza la búsqueda, dispatch.service.ts cierra el
   * viaje como ENDED_EARLY/BREAKDOWN_NO_TRANSFER (ver ese archivo).
   */
  static async requestBreakdownTransfer(rideId, driverId) {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (!["TAXI", "DELIVERY"].includes(String(ride.order_type))) throw new HttpError(400, "Esta opci\xF3n es solo para viajes TAXI o pedidos DELIVERY.");
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.status !== "IN_PROGRESS") throw new HttpError(400, "Solo puedes hacer esto con el viaje en curso.");
      const { baseKm } = _RideService.proratedFareSoFar(ride);
      const totalKm = ride.distance_km !== null ? Number(ride.distance_km) : 0;
      const fraction = totalKm > 0 ? Math.min(1, Math.max(0, baseKm / totalKm)) : 0;
      const protectedPrice = Number(ride.protected_price) + Number(ride.extra_stop_fee || 0);
      const leg1Fare = Math.min(protectedPrice, Math.max(0, Number((protectedPrice * fraction).toFixed(2))));
      const driverLat = ride.driver_lat === null || ride.driver_lat === void 0 ? Number(ride.origin_lat) : Number(ride.driver_lat);
      const driverLng = ride.driver_lng === null || ride.driver_lng === void 0 ? Number(ride.origin_lng) : Number(ride.driver_lng);
      const searchSeconds = await getNumberSetting("search_timeout_seconds", 300);
      const otpMinutes = await getNumberSetting("pickup_otp_minutes", 60);
      const newOtpCode = import_crypto7.default.randomInt(1e3, 1e4).toString();
      await conn.execute(
        `UPDATE rides SET status = 'SEARCHING_DRIVER', solicitude_status = 'REQUESTED', transit_status = NULL,
           paused_at = NOW(3), paused_reason = 'BREAKDOWN_TRANSFER',
           origin_lat = ?, origin_lng = ?, origin_address = 'Punto de trasbordo (aver\xEDa del motorizado anterior)',
           transfer_base_km = ?, transfer_leg1_driver_id = ?, transfer_leg1_fare = ?,
           driver_id = NULL, driver_name = NULL, driver_phone = NULL, driver_plate = NULL, accepted_at = NULL,
           otp_code = ?, otp_hash = ?, otp_attempts = 0, otp_verified = 0,
           otp_expires_at = NOW(3) + INTERVAL ? MINUTE, search_expires_at = NOW(3) + INTERVAL ? SECOND
         WHERE id = ?`,
        [
          driverLat,
          driverLng,
          baseKm,
          driverId,
          leg1Fare,
          newOtpCode,
          hashOtp2(rideId, newOtpCode),
          otpMinutes,
          searchSeconds,
          rideId
        ]
      );
      await conn.execute(`UPDATE drivers_online SET status = 'OFFLINE', current_ride_id = NULL WHERE driver_id = ?`, [driverId]);
      if (leg1Fare > 0) {
        await WalletService.chargeRideCommission(conn, rideId, driverId, leg1Fare, String(ride.order_type));
      }
      const breakdownMsg = String(ride.order_type) === "DELIVERY" ? "Tu motorizado tuvo un problema mec\xE1nico y no puede continuar. Estamos buscando otro para seguir con tu pedido, sin costo adicional." : "Tu conductor tuvo un problema mec\xE1nico y no puede continuar. Estamos buscando otro motorizado para seguir tu viaje, sin costo adicional.";
      await conn.execute(
        `INSERT INTO chat_messages (ride_id, sender_id, sender_name, sender_role, message)
         VALUES (?, 'system', 'Z\xC9NITH', 'SYSTEM', ?)`,
        [rideId, breakdownMsg]
      );
      await event(conn, rideId, "MOTORIZADO", driverId, "RIDE_BREAKDOWN_TRANSFER_REQUESTED");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    DispatchService.runDispatchCycle(rideId).catch(
      (err) => console.error("[DISPATCH] No se pudo iniciar el trasbordo:", err.message)
    );
    return view;
  }
  /**
   * El conductor (TAXI, viaje en curso) declara una emergencia de salud propia:
   * el viaje termina donde esté, se cobra solo lo recorrido (igual que la
   * emergencia del pasajero, Fase 2), y queda registrado para soporte.
   */
  static async driverMedicalEmergencyEnd(rideId, driverId, comment) {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (!["TAXI", "DELIVERY"].includes(String(ride.order_type))) throw new HttpError(400, "Esta opci\xF3n es solo para viajes TAXI o pedidos DELIVERY.");
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.status !== "IN_PROGRESS") throw new HttpError(400, "Solo puedes hacer esto con el viaje en curso.");
      await _RideService.endRideEarly(conn, ride, "DRIVER_MEDICAL_EMERGENCY");
      await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, comment)
         VALUES (?, ?, 'MOTORIZADO', 'EMERGENCIA_MEDICA', ?, ?, ?)`,
        [rideId, driverId, Number(ride.driver_lat ?? ride.origin_lat), Number(ride.driver_lng ?? ride.origin_lng), cleanText(comment, 500) ?? null]
      );
      await event(conn, rideId, "MOTORIZADO", driverId, "RIDE_ENDED_DRIVER_EMERGENCY");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
  /**
   * El conductor (TAXI, viaje en curso) reporta que el pasajero se niega a pagar.
   * El viaje termina donde esté (tarifa prorrateada, igual fórmula que las otras
   * emergencias). Al conductor se le paga igual (compensación ZÉNITH, no se le
   * cobra comisión sobre algo que nunca cobró). La deuda queda del PASAJERO
   * (pending_debt): no puede pedir otro viaje hasta pagar o que soporte lo resuelva.
   */
  static async reportPaymentRefusal(rideId, driverId, comment) {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (!["TAXI", "DELIVERY"].includes(String(ride.order_type))) throw new HttpError(400, "Esta opci\xF3n es solo para viajes TAXI o pedidos DELIVERY.");
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.status !== "IN_PROGRESS") throw new HttpError(400, "Solo puedes hacer esto con el viaje en curso.");
      const passengerId = String(ride.passenger_id);
      const isEntrepreneur = String(ride.order_type) === "DELIVERY" && ride.is_entrepreneur_delivery === 1;
      const proratedFare = await _RideService.endRideEarly(conn, ride, "PASSENGER_PAYMENT_REFUSAL", { skipDriverPayout: true });
      await WalletService.compensateDriver(
        conn,
        driverId,
        rideId,
        proratedFare,
        isEntrepreneur ? "Cliente no pag\xF3 al emprendedor \u2014 compensaci\xF3n Z\xC9NITH por el reparto" : "Pasajero no pag\xF3 \u2014 compensaci\xF3n Z\xC9NITH"
      );
      await conn.execute(
        `INSERT INTO driver_payment_refusal_reports (id, driver_id, passenger_id, ride_id, amount) VALUES (?, ?, ?, ?, ?)`,
        [import_crypto7.default.randomUUID(), driverId, passengerId, rideId, isEntrepreneur ? 0 : proratedFare]
      );
      if (!isEntrepreneur) {
        await conn.execute(
          `UPDATE users SET pending_debt = pending_debt + ?, pending_debt_reason = ? WHERE id = ?`,
          [proratedFare, `No pag\xF3 el pedido #${rideId.slice(0, 8)} (S/ ${proratedFare.toFixed(2)})`, passengerId]
        );
      }
      await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, comment)
         VALUES (?, ?, 'MOTORIZADO', 'PROBLEMA_CON_CLIENTE', ?, ?, ?)`,
        [
          rideId,
          driverId,
          Number(ride.driver_lat ?? ride.origin_lat),
          Number(ride.driver_lng ?? ride.origin_lng),
          cleanText(comment, 500) ?? (isEntrepreneur ? "El receptor no quiso pagar el pedido del emprendedor (QR); el motorizado regres\xF3 el paquete." : `Se neg\xF3 a pagar S/ ${proratedFare.toFixed(2)}`)
        ]
      );
      await event(conn, rideId, "MOTORIZADO", driverId, "PASSENGER_PAYMENT_REFUSAL_REPORTED");
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
  /**
   * El conductor (DELIVERY, pedido en curso) reporta que le robaron el paquete o
   * tuvo un accidente que lo perdió/dañó. A diferencia de la avería del vehículo,
   * aquí el PRODUCTO se pierde: el pedido no cobra nada (ni comisión ni
   * compensación) y queda abierto para que soporte lo revise con el emprendedor y
   * el cliente antes de resolverlo — no es una cancelación por gusto del
   * motorizado. Exige una foto de evidencia ya subida (categoría "Incidente").
   */
  static async reportPackageIncident(rideId, driverId, emergencyType, comment) {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (String(ride.order_type) !== "DELIVERY") throw new HttpError(400, "Esta opci\xF3n es solo para pedidos DELIVERY.");
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.status !== "IN_PROGRESS") throw new HttpError(400, "Solo puedes hacer esto con el pedido en curso.");
      if (emergencyType !== "ROBO_ASALTO" && emergencyType !== "ACCIDENTE") throw new HttpError(400, "Tipo inv\xE1lido.");
      const [evid] = await conn.query(
        `SELECT id FROM ride_evidence WHERE ride_id = ? AND uploaded_by = ? AND stage = 'INCIDENT' LIMIT 1`,
        [rideId, driverId]
      );
      if (!evid[0]) throw new HttpError(400, 'Sube primero una foto de evidencia (categor\xEDa "Incidente").');
      await _RideService.endRideEarly(conn, ride, "PACKAGE_LOST_OR_DAMAGED", { skipDriverPayout: true, zeroPrice: true });
      await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, comment)
         VALUES (?, ?, 'MOTORIZADO', ?, ?, ?, ?)`,
        [rideId, driverId, emergencyType, Number(ride.driver_lat ?? ride.origin_lat), Number(ride.driver_lng ?? ride.origin_lng), cleanText(comment, 500) ?? null]
      );
      await event(conn, rideId, "MOTORIZADO", driverId, "RIDE_ENDED_PACKAGE_INCIDENT", emergencyType);
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ?", [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
};

// server/services/tracking.service.ts
var import_crypto8 = __toESM(require("crypto"), 1);
var toIso4 = (v) => v instanceof Date ? v.toISOString() : String(v ?? "");
var toView = (r) => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  driverId: String(r.driver_id),
  deviationKm: Number(r.deviation_km),
  status: r.status,
  note: r.note ?? null,
  createdAt: toIso4(r.created_at)
});
var distanceToSegmentKm = (pLat, pLng, aLat, aLng, bLat, bLng) => {
  const KM_PER_DEG = 111.32;
  const toXY = (lat, lng) => ({
    x: (lng - aLng) * KM_PER_DEG * Math.cos(aLat * Math.PI / 180),
    y: (lat - aLat) * KM_PER_DEG
  });
  const A = toXY(aLat, aLng);
  const B = toXY(bLat, bLng);
  const P = toXY(pLat, pLng);
  const ABx = B.x - A.x;
  const ABy = B.y - A.y;
  const abLenSq = ABx * ABx + ABy * ABy;
  let t = abLenSq > 0 ? ((P.x - A.x) * ABx + (P.y - A.y) * ABy) / abLenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const closestLat = aLat + (bLat - aLat) * t;
  const closestLng = aLng + (bLng - aLng) * t;
  return getGeodesicDistance(pLat, pLng, closestLat, closestLng);
};
var TrackingService = class _TrackingService {
  /**
   * Se llama en cada actualización de GPS del motorizado mientras lleva un
   * pedido IN_TRANSIT. Nunca cancela, sanciona ni bloquea: solo deja una
   * alerta visible para que soporte entienda y, si hace falta, pregunte.
   */
  static async checkRouteDeviation(conn, rideId, driverId, lat, lng) {
    const [rows] = await conn.query(
      `SELECT transit_status, origin_lat, origin_lng, destination_lat, destination_lng FROM rides WHERE id = ?`,
      [rideId]
    );
    const r = rows[0];
    if (!r || r.transit_status !== "IN_TRANSIT") return;
    const thresholdKm = await getNumberSetting("route_deviation_alert_km", 2.5);
    const deviation = distanceToSegmentKm(
      lat,
      lng,
      Number(r.origin_lat),
      Number(r.origin_lng),
      Number(r.destination_lat),
      Number(r.destination_lng)
    );
    if (deviation < thresholdKm) return;
    const [open] = await conn.query(`SELECT id FROM route_deviation_alerts WHERE ride_id = ? AND status = 'OPEN'`, [rideId]);
    if (open[0]) return;
    const id = import_crypto8.default.randomUUID();
    await conn.execute(
      `INSERT INTO route_deviation_alerts (id, ride_id, driver_id, deviation_km, lat, lng) VALUES (?, ?, ?, ?, ?, ?)`,
      [id, rideId, driverId, Number(deviation.toFixed(3)), lat, lng]
    );
    await conn.execute(
      "INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)",
      [rideId, "SYSTEM", driverId, "ROUTE_DEVIATION_ALERT", "OK"]
    );
  }
  static async listOpenForRide(rideId) {
    const [rows] = await getPool().query(
      `SELECT * FROM route_deviation_alerts WHERE ride_id = ? ORDER BY created_at DESC`,
      [rideId]
    );
    return rows.map(toView);
  }
  static async listOpenForAdmin() {
    const [rows] = await getPool().query(
      `SELECT * FROM route_deviation_alerts WHERE status = 'OPEN' ORDER BY created_at ASC`
    );
    return rows.map(toView);
  }
  static async acknowledge(alertId, adminId, note) {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM route_deviation_alerts WHERE id = ? FOR UPDATE", [alertId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, "Alerta no encontrada.");
      if (r.status === "ACKNOWLEDGED") throw new HttpError(409, "Esta alerta ya fue atendida.");
      const cleanNote = typeof note === "string" && note.trim() ? note.trim().slice(0, 500) : null;
      await conn.execute(
        `UPDATE route_deviation_alerts SET status = 'ACKNOWLEDGED', acknowledged_by = ?, acknowledged_at = NOW(3), note = ? WHERE id = ?`,
        [adminId, cleanNote, alertId]
      );
      const [r2] = await conn.query("SELECT * FROM route_deviation_alerts WHERE id = ?", [alertId]);
      return toView(r2[0]);
    });
  }
  /**
   * Una sola llamada para "ponerse al día" tras una reconexión: el pedido activo,
   * si hay un cambio de destino pendiente y si hay una alerta de desvío abierta.
   * Nunca escribe nada; solo agrega lecturas que ya eran posibles por separado.
   */
  static async getSyncSnapshot(rideId, userId) {
    const [rows] = await getPool().query("SELECT passenger_id, driver_id FROM rides WHERE id = ?", [rideId]);
    const r = rows[0];
    if (!r) throw new HttpError(404, "Pedido no encontrado.");
    if (r.passenger_id !== userId && r.driver_id !== userId) throw new HttpError(403, "No tienes acceso a este pedido.");
    const alerts = await _TrackingService.listOpenForRide(rideId);
    return { openDeviationAlert: alerts.find((a) => a.status === "OPEN") ?? null };
  }
};

// server/services/driver.service.ts
var PROXIMITY_THRESHOLDS_M = [1e3, 500, 100];
var nextProximityToNotify = (alreadyNotified, distanceM) => {
  for (const t of PROXIMITY_THRESHOLDS_M) {
    if (distanceM <= t && (alreadyNotified === null || alreadyNotified > t)) return t;
  }
  return null;
};
var validCoord = (lat, lng) => {
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < -90 || a > 90 || b < -180 || b > 180) {
    throw new HttpError(400, "Ubicaci\xF3n GPS inv\xE1lida.");
  }
  return { lat: a, lng: b };
};
var DriverService = class {
  /**
   * Conectarse (AVAILABLE), seguir conectado con GPS nuevo, o desconectarse (OFFLINE).
   * Solo motorizados aprobados y no suspendidos pueden conectarse.
   */
  static async updatePresence(driverId, input) {
    const { lat, lng } = validCoord(input.lat, input.lng);
    const wantsOnline = input.online !== false;
    const heading = Number.isFinite(Number(input.heading)) ? Math.round(Number(input.heading)) : null;
    const speed = Number.isFinite(Number(input.speedKmh)) ? Number(Number(input.speedKmh).toFixed(1)) : null;
    const notices = [];
    const out = await withTransaction(async (conn) => {
      notices.length = 0;
      const [prof] = await conn.query(
        `SELECT p.status, p.suspended_until > NOW(3) AS suspended, u.is_blocked
         FROM driver_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?`,
        [driverId]
      );
      const p = prof[0];
      if (!p) throw new HttpError(403, "Tu cuenta no es de motorizado.");
      if (wantsOnline) {
        if (p.is_blocked) throw new HttpError(403, "Tu cuenta est\xE1 bloqueada.");
        if (p.status !== "APPROVED") throw new HttpError(403, "Tus documentos a\xFAn no est\xE1n aprobados.");
        await assertDriverIdentity(conn, driverId, { requireApproved: true });
        if (Number(p.suspended)) throw new HttpError(403, "Tu cuenta est\xE1 suspendida temporalmente.");
        if (await WalletService.isBlockedByDebt(conn, driverId)) {
          throw new HttpError(403, "Tienes una deuda de comisi\xF3n pendiente. Recarga por Yape para seguir conectado.");
        }
      }
      const [cur] = await conn.query("SELECT status, current_ride_id FROM drivers_online WHERE driver_id = ? FOR UPDATE", [driverId]);
      const busy = cur[0]?.status === "BUSY";
      if (!wantsOnline && busy) throw new HttpError(409, "Termina tu pedido antes de desconectarte.");
      const status = busy ? "BUSY" : wantsOnline ? "AVAILABLE" : "OFFLINE";
      await conn.execute(
        `INSERT INTO drivers_online (driver_id, status, lat, lng, heading, speed_kmh, last_active)
         VALUES (?, ?, ?, ?, ?, ?, NOW(3))
         ON DUPLICATE KEY UPDATE status = VALUES(status), lat = VALUES(lat), lng = VALUES(lng),
           heading = VALUES(heading), speed_kmh = VALUES(speed_kmh), last_active = NOW(3)`,
        [driverId, status, lat, lng, heading, speed]
      );
      await conn.execute("UPDATE driver_profiles SET availability = ?, last_connection = NOW(3) WHERE user_id = ?", [status === "OFFLINE" ? 0 : 1, driverId]);
      if (busy && cur[0]?.current_ride_id) {
        const rideId = String(cur[0].current_ride_id);
        await conn.execute("UPDATE rides SET driver_lat = ?, driver_lng = ? WHERE id = ? AND driver_id = ?", [lat, lng, rideId, driverId]);
        const [pr] = await conn.query(
          `SELECT passenger_id, status, origin_lat, origin_lng, destination_lat, destination_lng,
                  pickup_proximity_notified_m, destination_proximity_notified_m
           FROM rides WHERE id = ?`,
          [rideId]
        );
        const r = pr[0];
        if (r) {
          notices.push({ userId: String(r.passenger_id), event: { type: "ride.location", rideId, lat, lng, heading } });
          const leg = r.status === "DRIVER_ASSIGNED" || r.status === "DRIVER_ARRIVING" ? "PICKUP" : r.status === "IN_PROGRESS" ? "DESTINATION" : null;
          if (leg) {
            const target = leg === "PICKUP" ? { lat: Number(r.origin_lat), lng: Number(r.origin_lng) } : { lat: Number(r.destination_lat), lng: Number(r.destination_lng) };
            const notifiedCol = leg === "PICKUP" ? "pickup_proximity_notified_m" : "destination_proximity_notified_m";
            const alreadyNotified = r[notifiedCol] === null || r[notifiedCol] === void 0 ? null : Number(r[notifiedCol]);
            const distanceM = Math.round(getGeodesicDistance(lat, lng, target.lat, target.lng) * 1e3);
            const toFire = nextProximityToNotify(alreadyNotified, distanceM);
            if (toFire !== null) {
              await conn.execute(`UPDATE rides SET ${notifiedCol} = ? WHERE id = ?`, [toFire, rideId]);
              notices.push({ userId: String(r.passenger_id), event: { type: "ride.proximity", rideId, leg, meters: toFire } });
            }
          }
        }
        await TrackingService.checkRouteDeviation(conn, rideId, driverId, lat, lng);
      }
      return { status };
    });
    notify(notices);
    return out;
  }
  /** La oferta vigente para este motorizado (o null). También empuja el despacho por si el temporizador durmió. */
  static async getCurrentOffer(driverId) {
    await DispatchService.sweep();
    const [rows] = await getPool().query(
      `SELECT a.id AS assignment_id, a.ride_id, a.distance_km,
              GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(3), a.expires_at)) AS secs,
              r.protected_price, r.origin_address, r.origin_lat, r.origin_lng,
              r.destination_address, r.destination_lat, r.destination_lng, r.distance_km AS trip_km, r.payment_method,
              u.passenger_reputation
       FROM assignments a JOIN rides r ON r.id = a.ride_id JOIN users u ON u.id = r.passenger_id
       WHERE a.driver_id = ? AND a.status = 'OFFERED' AND a.expires_at > NOW(3) AND r.status = 'SEARCHING_DRIVER'
       ORDER BY a.assigned_at DESC LIMIT 1`,
      [driverId]
    );
    const r = rows[0];
    if (!r) return null;
    return {
      assignmentId: String(r.assignment_id),
      rideId: String(r.ride_id),
      expiresInSeconds: Number(r.secs),
      distanceToPickupKm: Number(r.distance_km),
      price: Number(r.protected_price),
      origin: { address: String(r.origin_address), lat: Number(r.origin_lat), lng: Number(r.origin_lng) },
      destination: { address: String(r.destination_address), lat: Number(r.destination_lat), lng: Number(r.destination_lng) },
      tripDistanceKm: r.trip_km !== null ? Number(r.trip_km) : null,
      paymentMethod: String(r.payment_method),
      passengerReputation: r.passenger_reputation || "BUENO"
    };
  }
};

// server/services/cancellation.service.ts
var import_crypto9 = __toESM(require("crypto"), 1);
var toIso5 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var toView2 = (r) => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  requestedBy: String(r.requested_by),
  requesterRole: r.requester_role,
  reason: r.reason ?? null,
  status: r.status,
  resolutionNote: r.resolution_note ?? null,
  resolvedBy: r.resolved_by ?? null,
  resolvedAt: toIso5(r.resolved_at),
  createdAt: toIso5(r.created_at) || ""
});
var cleanText2 = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : void 0;
var rideEvent = async (conn, rideId, actorRole, actorId, action, result = "OK") => {
  await conn.execute(
    "INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)",
    [rideId, actorRole, actorId, action, result]
  );
};
var adminAudit = async (conn, adminId, action, targetId, details) => {
  await conn.execute(
    "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
    [adminId, "ADMIN", action, "cancellation_request", targetId, JSON.stringify(details)]
  );
};
var CancellationService = class {
  /**
   * El cliente o el motorizado piden que soporte revise la cancelación de un pedido
   * ya recogido (IN_PROGRESS). No cancela nada por sí sola: solo dentro de esa
   * ventana; antes del recojo se usa la cancelación normal (RideService.cancelRide).
   * Bloquea duplicados: solo una solicitud PENDING por pedido a la vez.
   */
  static async request(rideId, userId, reason) {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query(
        "SELECT id, passenger_id, driver_id, status FROM rides WHERE id = ? FOR UPDATE",
        [rideId]
      );
      const ride = rows[0];
      if (!ride) throw new HttpError(404, "Pedido no encontrado.");
      const isPassenger = ride.passenger_id === userId;
      const isDriver = ride.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, "No puedes solicitar la cancelaci\xF3n de este pedido.");
      if (ride.status !== "IN_PROGRESS") {
        throw new HttpError(400, "Esta solicitud es solo para pedidos ya recogidos. Para cancelar antes del recojo, usa la cancelaci\xF3n normal.");
      }
      const [existing] = await conn.query(
        `SELECT id FROM cancellation_requests WHERE ride_id = ? AND status = 'PENDING' FOR UPDATE`,
        [rideId]
      );
      if (existing[0]) throw new HttpError(409, "Ya hay una solicitud de cancelaci\xF3n pendiente de revisi\xF3n para este pedido.");
      const id = import_crypto9.default.randomUUID();
      const requesterRole = isPassenger ? "SOLICITANTE" : "MOTORIZADO";
      await conn.execute(
        `INSERT INTO cancellation_requests (id, ride_id, requested_by, requester_role, reason) VALUES (?, ?, ?, ?, ?)`,
        [id, rideId, userId, requesterRole, cleanText2(reason, 500) ?? null]
      );
      await rideEvent(conn, rideId, requesterRole, userId, "CANCELLATION_REVIEW_REQUESTED", "PENDING");
      const [r2] = await conn.query("SELECT * FROM cancellation_requests WHERE id = ?", [id]);
      return toView2(r2[0]);
    });
  }
  /** Para el panel admin: lista solicitudes, opcionalmente filtradas por estado. */
  static async list(status) {
    const pool2 = getPool();
    const [rows] = status ? await pool2.query("SELECT * FROM cancellation_requests WHERE status = ? ORDER BY created_at ASC", [status]) : await pool2.query(
      `SELECT * FROM cancellation_requests ORDER BY FIELD(status,'PENDING','RESOLVED_CONTINUE','RESOLVED_CANCELLED','RESOLVED_OTHER'), created_at ASC`
    );
    return rows.map(toView2);
  }
  /**
   * Soporte resuelve: CONTINUE (el pedido sigue igual), CANCEL (se cancela el
   * pedido ahora, sin tocar wallet/comisión ni despacho más de lo que ya hace la
   * liberación del motorizado) u OTHER (solución operativa que no cambia el
   * estado del pedido desde aquí; queda documentada).
   */
  static async resolve(requestId, adminId, resolution, note) {
    if (!["CONTINUE", "CANCEL", "OTHER"].includes(String(resolution))) {
      throw new HttpError(400, "Resoluci\xF3n inv\xE1lida. Usa CONTINUE, CANCEL u OTHER.");
    }
    const res = resolution;
    const view = await withTransaction(async (conn) => {
      const [reqRows] = await conn.query(
        "SELECT * FROM cancellation_requests WHERE id = ? FOR UPDATE",
        [requestId]
      );
      const reqRow = reqRows[0];
      if (!reqRow) throw new HttpError(404, "Solicitud no encontrada.");
      if (reqRow.status !== "PENDING") throw new HttpError(409, "Esta solicitud ya fue resuelta.");
      const rideId = String(reqRow.ride_id);
      const [rideRows] = await conn.query("SELECT id, driver_id, status FROM rides WHERE id = ? FOR UPDATE", [rideId]);
      const ride = rideRows[0];
      if (!ride) throw new HttpError(404, "El pedido de esta solicitud ya no existe.");
      const newStatus = res === "CONTINUE" ? "RESOLVED_CONTINUE" : res === "CANCEL" ? "RESOLVED_CANCELLED" : "RESOLVED_OTHER";
      const cleanNote = cleanText2(note, 500) ?? null;
      if (res === "CANCEL") {
        if (ride.status !== "IN_PROGRESS") {
          throw new HttpError(409, "El pedido ya cambi\xF3 de estado (probablemente se complet\xF3) antes de resolver esta solicitud.");
        }
        await conn.execute(
          `UPDATE rides SET status = 'CANCELLED', solicitude_status = 'CANCELLED', cancelled_by = ?, cancel_reason = ? WHERE id = ?`,
          [adminId, cleanNote ?? "Cancelado por soporte tras revisi\xF3n post-recojo", rideId]
        );
        if (ride.driver_id) {
          await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [ride.driver_id]);
        }
        await rideEvent(conn, rideId, "ADMIN", adminId, "RIDE_CANCELLED_BY_SUPPORT", "OK");
      }
      await conn.execute(
        `UPDATE cancellation_requests SET status = ?, resolution_note = ?, resolved_by = ?, resolved_at = NOW(3) WHERE id = ?`,
        [newStatus, cleanNote, adminId, requestId]
      );
      await rideEvent(conn, rideId, "ADMIN", adminId, "CANCELLATION_REVIEW_RESOLVED", newStatus);
      await adminAudit(conn, adminId, "CANCELLATION_REQUEST_RESOLVED", requestId, { rideId, resolution: res, note: cleanNote });
      const [r2] = await conn.query("SELECT * FROM cancellation_requests WHERE id = ?", [requestId]);
      return toView2(r2[0]);
    });
    return view;
  }
};

// server/services/chat.service.ts
var import_crypto10 = __toESM(require("crypto"), 1);
var ACTIVE_CHAT_STATUSES = ["DRIVER_ASSIGNED", "DRIVER_ARRIVING", "WAITING_FOR_OTP", "IN_PROGRESS"];
var POST_CLOSE_GRACE_MINUTES = 30;
var toIso6 = (v) => v instanceof Date ? v.toISOString() : String(v ?? "");
var toView3 = (r) => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  senderId: String(r.sender_id),
  senderName: r.sender_name ?? null,
  senderRole: r.sender_role,
  message: String(r.message),
  createdAt: toIso6(r.created_at)
});
var cleanText3 = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : void 0;
var loadRideParties = async (rideId) => {
  const pool2 = getPool();
  const [rows] = await pool2.query(
    "SELECT passenger_id, driver_id, status, completed_at, updated_at FROM rides WHERE id = ?",
    [rideId]
  );
  const r = rows[0];
  if (!r) throw new HttpError(404, "Pedido no encontrado.");
  return {
    passengerId: String(r.passenger_id),
    driverId: r.driver_id ? String(r.driver_id) : null,
    status: String(r.status),
    completedAt: r.completed_at ?? null,
    updatedAt: r.updated_at ?? null
  };
};
var chatWindowState = (ride) => {
  if (ACTIVE_CHAT_STATUSES.includes(ride.status)) return { canSend: true, closesAt: null };
  if (ride.status === "COMPLETED" || ride.status === "CANCELLED") {
    const endedAt = ride.completedAt ?? ride.updatedAt;
    if (!endedAt) return { canSend: false, closesAt: null };
    const closesAt = new Date(endedAt.getTime() + POST_CLOSE_GRACE_MINUTES * 6e4);
    return { canSend: Date.now() < closesAt.getTime(), closesAt: closesAt.toISOString() };
  }
  return { canSend: false, closesAt: null };
};
var ChatService = class {
  static async send(rideId, userId, message, idempotencyKey) {
    const text = cleanText3(message, 1e3);
    if (!text) throw new HttpError(400, "Escribe un mensaje.");
    const idemKey = cleanText3(idempotencyKey, 120);
    const payloadHash = import_crypto10.default.createHash("sha256").update(`${userId}:${rideId}:${text}`).digest("hex");
    let notice = null;
    const view = await withTransaction(async (conn) => {
      if (idemKey) {
        const [idem] = await conn.query(
          "SELECT resource_id, payload_hash FROM idempotency_keys WHERE idem_key = ? FOR UPDATE",
          [idemKey]
        );
        if (idem[0]) {
          if (idem[0].payload_hash !== payloadHash) throw new HttpError(409, "Esta solicitud ya se us\xF3 para otro mensaje.");
          const [rows2] = await conn.query("SELECT * FROM chat_messages WHERE id = ?", [idem[0].resource_id]);
          if (rows2[0]) return toView3(rows2[0]);
        }
      }
      const [rideRows] = await conn.query(
        "SELECT passenger_id, driver_id, status, completed_at, updated_at FROM rides WHERE id = ? FOR UPDATE",
        [rideId]
      );
      const r = rideRows[0];
      if (!r) throw new HttpError(404, "Pedido no encontrado.");
      const ride = {
        passengerId: String(r.passenger_id),
        driverId: r.driver_id ? String(r.driver_id) : null,
        status: String(r.status),
        completedAt: r.completed_at ?? null,
        updatedAt: r.updated_at ?? null
      };
      const isPassenger = ride.passengerId === userId;
      const isDriver = ride.driverId === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, "No puedes escribir en el chat de este pedido.");
      const { canSend, closesAt } = chatWindowState(ride);
      if (!canSend) {
        throw new HttpError(400, closesAt ? `El chat de este pedido ya cerr\xF3 (${POST_CLOSE_GRACE_MINUTES} min despu\xE9s de finalizar). Si necesitas algo, contacta a soporte.` : "El chat de este pedido todav\xEDa no est\xE1 disponible.");
      }
      const [userRows] = await conn.query("SELECT full_name FROM users WHERE id = ?", [userId]);
      const senderName = userRows[0]?.full_name ?? null;
      const senderRole = isPassenger ? "SOLICITANTE" : "MOTORIZADO";
      const [ins] = await conn.execute(
        "INSERT INTO chat_messages (ride_id, sender_id, sender_name, sender_role, message) VALUES (?, ?, ?, ?, ?)",
        [rideId, userId, senderName, senderRole, text]
      );
      const insertId = ins.insertId;
      if (idemKey) {
        await conn.execute(
          `INSERT INTO idempotency_keys (idem_key, user_id, scope, resource_id, payload_hash) VALUES (?, ?, 'CHAT_MESSAGE', ?, ?)`,
          [idemKey, userId, String(insertId), payloadHash]
        );
      }
      const counterpartId = isPassenger ? ride.driverId : ride.passengerId;
      if (counterpartId) notice = { userId: counterpartId, event: { type: "chat", rideId } };
      const [rows] = await conn.query("SELECT * FROM chat_messages WHERE id = ?", [insertId]);
      return toView3(rows[0]);
    });
    if (notice) notify([notice]);
    return view;
  }
  /** Lista de pedidos con chat activo (o recién cerrado, dentro de la gracia) para que soporte entre sin saber el ID. */
  static async listActiveThreads() {
    const pool2 = getPool();
    const [rows] = await pool2.query(
      `SELECT r.id, r.status, r.passenger_name, r.driver_name,
              (SELECT COUNT(*) FROM chat_messages c WHERE c.ride_id = r.id) AS msg_count,
              (SELECT message FROM chat_messages c WHERE c.ride_id = r.id ORDER BY c.created_at DESC LIMIT 1) AS last_message,
              (SELECT created_at FROM chat_messages c WHERE c.ride_id = r.id ORDER BY c.created_at DESC LIMIT 1) AS last_message_at
       FROM rides r
       WHERE r.status IN (${ACTIVE_CHAT_STATUSES.map(() => "?").join(",")})
          OR (r.status IN ('COMPLETED','CANCELLED','ENDED_EARLY') AND r.updated_at > NOW(3) - INTERVAL ${POST_CLOSE_GRACE_MINUTES} MINUTE)
       HAVING msg_count > 0
       ORDER BY last_message_at DESC
       LIMIT 100`,
      ACTIVE_CHAT_STATUSES
    );
    return rows.map((r) => ({
      rideId: String(r.id),
      status: String(r.status),
      passengerName: r.passenger_name ?? null,
      driverName: r.driver_name ?? null,
      messageCount: Number(r.msg_count ?? 0),
      lastMessage: r.last_message ?? null,
      lastMessageAt: r.last_message_at ? toIso6(r.last_message_at) : null
    }));
  }
  /** `isAdmin=true` (soporte, vía panel admin) puede leer el historial sin ser parte del pedido. */
  static async list(rideId, userId, isAdmin5) {
    const ride = await loadRideParties(rideId);
    if (!isAdmin5) {
      const isPassenger = ride.passengerId === userId;
      const isDriver = ride.driverId === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, "No puedes ver el chat de este pedido.");
    }
    const pool2 = getPool();
    const [rows] = await pool2.query(
      "SELECT * FROM chat_messages WHERE ride_id = ? ORDER BY created_at ASC, id ASC",
      [rideId]
    );
    const { canSend, closesAt } = isAdmin5 ? { canSend: false, closesAt: null } : chatWindowState(ride);
    return { messages: rows.map(toView3), canSend, closesAt };
  }
};

// server/services/sos.service.ts
var import_crypto11 = __toESM(require("crypto"), 1);

// server/services/admin.service.ts
var toIso7 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var toUserView = (r) => ({
  id: String(r.id),
  fullName: String(r.full_name),
  email: r.email ?? null,
  phone: r.phone ?? null,
  dni: r.dni ?? null,
  role: r.role,
  isBlocked: Boolean(r.is_blocked),
  kycStatus: String(r.kyc_status),
  rating: Number(r.rating ?? 5),
  pendingDebt: Number(r.pending_debt ?? 0),
  createdAt: toIso7(r.created_at) || ""
});
var toView4 = (r) => ({
  userId: String(r.user_id),
  fullName: String(r.full_name),
  phone: r.phone ?? null,
  status: r.status,
  isBlocked: Boolean(r.is_blocked),
  vehicle: {
    category: r.vehicle_category ?? null,
    plate: r.vehicle_plate ?? null,
    brand: r.vehicle_brand ?? null,
    model: r.vehicle_model ?? null,
    year: r.vehicle_year ?? null,
    color: r.vehicle_color ?? null
  },
  licenseNumber: r.license_number ?? null,
  licenseExpiry: toIso7(r.license_expiry),
  rejectionReason: r.rejection_reason ?? null,
  reviewedBy: r.reviewed_by ?? null,
  reviewedAt: toIso7(r.reviewed_at),
  createdAt: toIso7(r.created_at) || "",
  hasLicensePhoto: Boolean(r.license_photo_path),
  hasVehiclePhoto: Boolean(r.vehicle_photo_path),
  documentsSubmittedAt: toIso7(r.documents_submitted_at),
  rating: Number(r.rating ?? 5)
});
var SELECT = `
  SELECT p.user_id, p.status, p.rejection_reason, p.reviewed_by, p.reviewed_at, p.created_at, p.rating,
         p.vehicle_category, p.vehicle_plate, p.vehicle_brand, p.vehicle_model, p.vehicle_year, p.vehicle_color,
         p.license_number, p.license_expiry, p.license_photo_path, p.vehicle_photo_path, p.documents_submitted_at,
         u.full_name, u.phone, u.is_blocked
  FROM driver_profiles p JOIN users u ON u.id = p.user_id
`;
var audit = async (adminId, action, targetId, details) => {
  await getPool().execute(
    "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
    [adminId, "ADMIN", action, "driver_profile", targetId, JSON.stringify(details)]
  ).catch((err) => console.error("[ADMIN] No se pudo auditar:", err.message));
};
var AdminService = class {
  /** vehicleCategory filtra la flota (MOTO/AUTO) sin tocar el resto del listado. */
  static async listDrivers(status, vehicleCategory) {
    const pool2 = getPool();
    const conditions = [];
    const params = [];
    if (status) {
      conditions.push("p.status = ?");
      params.push(status);
    }
    if (vehicleCategory) {
      conditions.push("p.vehicle_category = ?");
      params.push(vehicleCategory);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const order = status || vehicleCategory ? "ORDER BY p.created_at ASC" : `ORDER BY FIELD(p.status,'UNDER_REVIEW','PENDING','APPROVED','SUSPENDED','REJECTED'), p.created_at ASC`;
    const [rows] = await pool2.query(`${SELECT} ${where} ${order}`, params);
    return rows.map(toView4);
  }
  static async approve(driverId, adminId) {
    const pool2 = getPool();
    const [res] = await pool2.execute(
      `UPDATE driver_profiles SET status = 'APPROVED', rejection_reason = NULL, reviewed_by = ?, reviewed_at = NOW(3) WHERE user_id = ?`,
      [adminId, driverId]
    );
    if (res.affectedRows === 0) throw new HttpError(404, "Motorizado no encontrado.");
    await audit(adminId, "DRIVER_APPROVED", driverId, {});
    notify([{ userId: driverId, event: { type: "account_status", status: "DRIVER_APPROVED" } }]);
    const [rows] = await pool2.query(`${SELECT} WHERE p.user_id = ?`, [driverId]);
    return toView4(rows[0]);
  }
  static async reject(driverId, adminId, reason) {
    const cleanReason = reason.trim().slice(0, 255);
    if (!cleanReason) throw new HttpError(400, "Escribe el motivo del rechazo.");
    const pool2 = getPool();
    const [res] = await pool2.execute(
      `UPDATE driver_profiles SET status = 'REJECTED', rejection_reason = ?, reviewed_by = ?, reviewed_at = NOW(3) WHERE user_id = ?`,
      [cleanReason, adminId, driverId]
    );
    if (res.affectedRows === 0) throw new HttpError(404, "Motorizado no encontrado.");
    await audit(adminId, "DRIVER_REJECTED", driverId, { reason: cleanReason });
    notify([{ userId: driverId, event: { type: "account_status", status: "DRIVER_REJECTED" } }]);
    const [rows] = await pool2.query(`${SELECT} WHERE p.user_id = ?`, [driverId]);
    return toView4(rows[0]);
  }
  /** IDs de cuentas admin (users.is_admin = 1). Reutilizado para avisar al panel de soporte: SOS, escalamientos. */
  static async listAdminIds() {
    const [rows] = await getPool().query("SELECT id FROM users WHERE is_admin = 1");
    return rows.map((r) => String(r.id));
  }
  /** Lista de cuentas (clientes y/o motorizados) para el panel "Usuarios". No incluye admins. */
  static async listUsers(opts) {
    const pool2 = getPool();
    const conditions = ["is_admin = 0"];
    const params = [];
    if (opts.role) {
      conditions.push("role = ?");
      params.push(opts.role);
    }
    if (opts.blockedOnly) {
      conditions.push("is_blocked = 1");
    }
    if (opts.search?.trim()) {
      conditions.push("(full_name LIKE ? OR phone LIKE ? OR email LIKE ? OR dni LIKE ?)");
      const like = `%${opts.search.trim()}%`;
      params.push(like, like, like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const [rows] = await pool2.query(
      `SELECT id, full_name, email, phone, dni, role, is_blocked, kyc_status, rating, pending_debt, created_at
       FROM users ${where} ORDER BY created_at DESC LIMIT 200`,
      params
    );
    return rows.map(toUserView);
  }
  static async blockUser(userId, adminId, reason) {
    const pool2 = getPool();
    const [res] = await pool2.execute(`UPDATE users SET is_blocked = 1 WHERE id = ? AND is_admin = 0`, [userId]);
    if (res.affectedRows === 0) throw new HttpError(404, "Usuario no encontrado.");
    await audit(adminId, "USER_BLOCKED", userId, { reason: reason?.trim() || null });
    const [rows] = await pool2.query(
      `SELECT id, full_name, email, phone, dni, role, is_blocked, kyc_status, rating, pending_debt, created_at FROM users WHERE id = ?`,
      [userId]
    );
    return toUserView(rows[0]);
  }
  /** Posiciones en vivo de todos los conductores conectados (tabla drivers_online), para el mapa del panel. */
  static async listLiveDrivers() {
    const [rows] = await getPool().query(
      `SELECT d.driver_id, d.status, d.current_ride_id, d.lat, d.lng, d.heading, d.speed_kmh, d.city, d.last_active,
              u.full_name, u.phone
       FROM drivers_online d JOIN users u ON u.id = d.driver_id
       WHERE d.status != 'OFFLINE'
       ORDER BY d.last_active DESC`
    );
    return rows.map((r) => ({
      driverId: String(r.driver_id),
      fullName: String(r.full_name),
      phone: r.phone ?? null,
      status: r.status,
      currentRideId: r.current_ride_id ?? null,
      lat: Number(r.lat),
      lng: Number(r.lng),
      heading: r.heading ?? null,
      speedKmh: r.speed_kmh !== null ? Number(r.speed_kmh) : null,
      city: r.city ?? null,
      lastActive: toIso7(r.last_active) || ""
    }));
  }
  /**
   * Soporte resuelve la deuda de un pasajero (pagó, o se determinó que no corresponde
   * cobrarla) — libera el pending_debt para que pueda volver a pedir viajes.
   * (Fase 3 SOS conductor: "pasajero no quiere pagar".)
   */
  static async resolvePendingDebt(userId, adminId, note) {
    const pool2 = getPool();
    const [res] = await pool2.execute(
      `UPDATE users SET pending_debt = 0, pending_debt_reason = NULL WHERE id = ?`,
      [userId]
    );
    if (res.affectedRows === 0) throw new HttpError(404, "Usuario no encontrado.");
    await audit(adminId, "USER_DEBT_RESOLVED", userId, { note: note?.trim() || null });
    const [rows] = await pool2.query(
      `SELECT id, full_name, email, phone, dni, role, is_blocked, kyc_status, rating, pending_debt, created_at FROM users WHERE id = ?`,
      [userId]
    );
    return toUserView(rows[0]);
  }
  static async unblockUser(userId, adminId) {
    const pool2 = getPool();
    const [res] = await pool2.execute(`UPDATE users SET is_blocked = 0 WHERE id = ? AND is_admin = 0`, [userId]);
    if (res.affectedRows === 0) throw new HttpError(404, "Usuario no encontrado.");
    await audit(adminId, "USER_UNBLOCKED", userId, {});
    const [rows] = await pool2.query(
      `SELECT id, full_name, email, phone, dni, role, is_blocked, kyc_status, rating, pending_debt, created_at FROM users WHERE id = ?`,
      [userId]
    );
    return toUserView(rows[0]);
  }
  /** Resumen del día para la pestaña "Resumen" (KPIs rápidos al entrar al panel). */
  static async getDashboardSummary() {
    const pool2 = getPool();
    const [[ridesRow]] = await pool2.query(
      `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN protected_price ELSE 0 END), 0) AS revenue
       FROM rides WHERE created_at >= CURDATE()`
    );
    const [[driversRow]] = await pool2.query(
      `SELECT COUNT(*) AS n FROM drivers_online WHERE status != 'OFFLINE' AND last_active > NOW(3) - INTERVAL 10 MINUTE`
    );
    const [[pendingDriversRow]] = await pool2.query(
      `SELECT COUNT(*) AS n FROM driver_profiles WHERE status IN ('PENDING','UNDER_REVIEW')`
    );
    const [[topupsRow]] = await pool2.query(`SELECT COUNT(*) AS n FROM topup_requests WHERE status = 'PENDING'`);
    const [[sosRow]] = await pool2.query(`SELECT COUNT(*) AS n FROM emergency_events WHERE status = 'PENDING'`);
    const [[cxRow]] = await pool2.query(`SELECT COUNT(*) AS n FROM cancellation_requests WHERE status = 'PENDING'`);
    const [[waitRow]] = await pool2.query(`SELECT COUNT(*) AS n FROM wait_escalations WHERE status = 'PENDING'`);
    return {
      ridesToday: Number(ridesRow.n),
      revenueToday: Number(ridesRow.revenue),
      activeDrivers: Number(driversRow.n),
      pendingDriverApprovals: Number(pendingDriversRow.n),
      pendingTopups: Number(topupsRow.n),
      openSosEvents: Number(sosRow.n),
      pendingCancellations: Number(cxRow.n),
      pendingWaitEscalations: Number(waitRow.n)
    };
  }
  /** Historial completo de pedidos: buscar por estado, tipo o texto (ID, nombre, dirección). */
  static async listRides(opts) {
    const pool2 = getPool();
    const conditions = [];
    const params = [];
    if (opts.status) {
      conditions.push("status = ?");
      params.push(opts.status);
    }
    if (opts.search?.trim()) {
      conditions.push("(id LIKE ? OR passenger_name LIKE ? OR driver_name LIKE ? OR origin_address LIKE ? OR destination_address LIKE ?)");
      const like = `%${opts.search.trim()}%`;
      params.push(like, like, like, like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const [rows] = await pool2.query(
      `SELECT id, status, order_type, passenger_name, driver_name, protected_price, origin_address, destination_address, created_at
       FROM rides ${where} ORDER BY created_at DESC LIMIT 100`,
      params
    );
    return rows.map((r) => ({
      id: String(r.id),
      status: String(r.status),
      orderType: r.order_type ?? null,
      passengerName: r.passenger_name ?? null,
      driverName: r.driver_name ?? null,
      protectedPrice: Number(r.protected_price),
      originAddress: String(r.origin_address),
      destinationAddress: String(r.destination_address),
      createdAt: toIso7(r.created_at) || ""
    }));
  }
  /** Parámetros de negocio (app_settings), editables desde el panel en vez de phpMyAdmin. */
  static async listSettings() {
    const [rows] = await getPool().query(
      "SELECT setting_key, setting_value, description, updated_at FROM app_settings ORDER BY setting_key ASC"
    );
    return rows.map((r) => ({
      key: String(r.setting_key),
      value: String(r.setting_value).replace(/^"|"$/g, ""),
      description: r.description ?? null,
      updatedAt: toIso7(r.updated_at) || ""
    }));
  }
  static async updateSetting(key, value, adminId) {
    const cleanKey = key.trim().slice(0, 80);
    if (!cleanKey) throw new HttpError(400, "Falta la clave del ajuste.");
    const pool2 = getPool();
    await pool2.execute(
      `INSERT INTO app_settings (setting_key, setting_value, description) VALUES (?, ?, NULL)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [cleanKey, JSON.stringify(value)]
    );
    clearSettingsCache();
    await audit(adminId, "SETTING_UPDATED", cleanKey, { value });
    const [rows] = await pool2.query(
      "SELECT setting_key, setting_value, description, updated_at FROM app_settings WHERE setting_key = ?",
      [cleanKey]
    );
    const r = rows[0];
    return { key: String(r.setting_key), value: String(r.setting_value).replace(/^"|"$/g, ""), description: r.description ?? null, updatedAt: toIso7(r.updated_at) || "" };
  }
  /** Moderación de restaurantes (los dueños crean/editan el suyo; admin solo activa/desactiva en la plataforma). */
  static async listRestaurants() {
    const [rows] = await getPool().query(
      "SELECT id, name, address, phone, city, is_open, is_active, created_at FROM restaurants ORDER BY created_at DESC LIMIT 200"
    );
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      address: String(r.address),
      phone: r.phone ?? null,
      city: r.city ?? null,
      isOpen: Boolean(r.is_open),
      isActive: Boolean(r.is_active),
      createdAt: toIso7(r.created_at) || ""
    }));
  }
  static async setRestaurantActive(restaurantId, active, adminId) {
    const pool2 = getPool();
    const [res] = await pool2.execute("UPDATE restaurants SET is_active = ? WHERE id = ?", [active ? 1 : 0, restaurantId]);
    if (res.affectedRows === 0) throw new HttpError(404, "Restaurante no encontrado.");
    await audit(adminId, active ? "RESTAURANT_ACTIVATED" : "RESTAURANT_DEACTIVATED", restaurantId, {});
    const [rows] = await pool2.query(
      "SELECT id, name, address, phone, city, is_open, is_active, created_at FROM restaurants WHERE id = ?",
      [restaurantId]
    );
    const r = rows[0];
    return { id: String(r.id), name: String(r.name), address: String(r.address), phone: r.phone ?? null, city: r.city ?? null, isOpen: Boolean(r.is_open), isActive: Boolean(r.is_active), createdAt: toIso7(r.created_at) || "" };
  }
  /** Conductores con deuda de comisión (cash_debt), para la vista de finanzas. */
  static async listWalletDebts() {
    const [rows] = await getPool().query(
      `SELECT w.driver_id, w.cash_debt, w.available_balance, w.tip_custody_pending, u.full_name, u.phone
       FROM wallets w JOIN users u ON u.id = w.driver_id
       WHERE w.cash_debt > 0 ORDER BY w.cash_debt DESC LIMIT 200`
    );
    return rows.map((r) => ({
      driverId: String(r.driver_id),
      fullName: String(r.full_name),
      phone: r.phone ?? null,
      cashDebt: Number(r.cash_debt),
      availableBalance: Number(r.available_balance),
      tipCustodyPending: Number(r.tip_custody_pending ?? 0)
    }));
  }
  /** Movimientos bancarios (recargas Yape) recientes, para conciliación. */
  static async listBankMovements() {
    const [rows] = await getPool().query(
      `SELECT id, source, amount, payer_name, operation_number, status, confirmed_at
       FROM bank_movements ORDER BY confirmed_at DESC LIMIT 100`
    );
    return rows.map((r) => ({
      id: String(r.id),
      source: String(r.source),
      amount: Number(r.amount),
      payerName: String(r.payer_name),
      operationNumber: r.operation_number ?? null,
      status: String(r.status),
      confirmedAt: toIso7(r.confirmed_at) || ""
    }));
  }
  /** Conductores con propinas en custodia pendientes de depositar (se liquidan los lunes). */
  static async listCustodyTips() {
    const [rows] = await getPool().query(
      `SELECT w.driver_id, w.tip_custody_pending, u.full_name, u.phone
       FROM wallets w JOIN users u ON u.id = w.driver_id
       WHERE w.tip_custody_pending > 0 ORDER BY w.tip_custody_pending DESC LIMIT 200`
    );
    return rows.map((r) => ({
      driverId: String(r.driver_id),
      fullName: String(r.full_name),
      phone: r.phone ?? null,
      tipCustodyPending: Number(r.tip_custody_pending)
    }));
  }
  /** Bitácora de acciones admin (audit_logs): quién aprobó/bloqueó/rechazó qué y cuándo. */
  static async listAuditLogs(opts) {
    const pool2 = getPool();
    const conditions = [];
    const params = [];
    if (opts.actorId) {
      conditions.push("actor_id = ?");
      params.push(opts.actorId);
    }
    if (opts.targetType) {
      conditions.push("target_type = ?");
      params.push(opts.targetType);
    }
    if (opts.search?.trim()) {
      conditions.push("(action LIKE ? OR target_id LIKE ?)");
      const like = `%${opts.search.trim()}%`;
      params.push(like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const [rows] = await pool2.query(
      `SELECT id, actor_id, actor_role, action, target_type, target_id, details, created_at
       FROM audit_logs ${where} ORDER BY created_at DESC LIMIT 200`,
      params
    );
    return rows.map((r) => ({
      id: String(r.id),
      actorId: r.actor_id ?? null,
      actorRole: r.actor_role ?? null,
      action: String(r.action),
      targetType: r.target_type ?? null,
      targetId: r.target_id ?? null,
      details: r.details ? typeof r.details === "string" ? JSON.parse(r.details) : r.details : null,
      createdAt: toIso7(r.created_at) || ""
    }));
  }
};

// server/services/sos.service.ts
var VALID_TYPES = [
  "ACCIDENTE",
  "ROBO_ASALTO",
  "ACOSO",
  "AVERIA_VEHICULO",
  "PROBLEMA_CON_CLIENTE",
  "PROBLEMA_CON_MOTORIZADO",
  "OTRO",
  "INSEGURIDAD",
  "AMENAZA",
  "EMERGENCIA_PASAJERO",
  "EMERGENCIA_MEDICA"
];
var toIso8 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var toView5 = (r) => ({
  id: String(r.id),
  rideId: r.ride_id ? String(r.ride_id) : null,
  userId: String(r.user_id),
  userRole: r.user_role,
  emergencyType: r.emergency_type || "OTRO",
  lat: Number(r.lat),
  lng: Number(r.lng),
  address: r.address ?? null,
  comment: r.comment ?? null,
  resolved: !!r.resolved,
  resolutionNote: r.resolution_note ?? null,
  resolvedBy: r.resolved_by ?? null,
  resolvedAt: toIso8(r.resolved_at),
  createdAt: toIso8(r.created_at) || ""
});
var cleanText4 = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : void 0;
var rideEvent2 = async (conn, rideId, actorRole, actorId, action, result = "OK") => {
  await conn.execute(
    "INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)",
    [rideId, actorRole, actorId, action, result]
  );
};
var adminAudit2 = async (conn, adminId, action, targetId, details) => {
  await conn.execute(
    "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
    [adminId, "ADMIN", action, "emergency_event", targetId, JSON.stringify(details)]
  );
};
var SosService = class {
  static async report(userId, rideId, emergencyType, lat, lng, address, comment, idempotencyKey) {
    const type = VALID_TYPES.includes(emergencyType) ? emergencyType : void 0;
    if (!type) throw new HttpError(400, `Tipo de emergencia inv\xE1lido. Usa uno de: ${VALID_TYPES.join(", ")}.`);
    const latNum = Number(lat);
    const lngNum = Number(lng);
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) throw new HttpError(400, "Falta la ubicaci\xF3n (lat/lng).");
    const rideIdStr = typeof rideId === "string" && rideId.trim() ? rideId.trim() : null;
    const idemKey = cleanText4(idempotencyKey, 120);
    const payloadHash = import_crypto11.default.createHash("sha256").update(`${userId}:${rideIdStr ?? ""}:${type}:${latNum}:${lngNum}`).digest("hex");
    let isNewReport = false;
    const view = await withTransaction(async (conn) => {
      if (idemKey) {
        const [idem] = await conn.query(
          "SELECT resource_id, payload_hash FROM idempotency_keys WHERE idem_key = ? FOR UPDATE",
          [idemKey]
        );
        if (idem[0]) {
          if (idem[0].payload_hash !== payloadHash) throw new HttpError(409, "Esta solicitud ya se us\xF3 para otro reporte.");
          const [rows2] = await conn.query("SELECT * FROM emergency_events WHERE id = ?", [idem[0].resource_id]);
          if (rows2[0]) return toView5(rows2[0]);
        }
      }
      let userRole = "SOLICITANTE";
      if (rideIdStr) {
        const [rideRows] = await conn.query(
          "SELECT passenger_id, driver_id FROM rides WHERE id = ?",
          [rideIdStr]
        );
        const ride = rideRows[0];
        if (!ride) throw new HttpError(404, "Pedido no encontrado.");
        const isPassenger = ride.passenger_id === userId;
        const isDriver = ride.driver_id === userId;
        if (!isPassenger && !isDriver) throw new HttpError(403, "No puedes reportar una emergencia para un pedido que no es tuyo.");
        userRole = isPassenger ? "SOLICITANTE" : "MOTORIZADO";
      } else {
        const [userRows] = await conn.query("SELECT role FROM users WHERE id = ?", [userId]);
        userRole = userRows[0]?.role === "driver" ? "MOTORIZADO" : "SOLICITANTE";
      }
      const [ins] = await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, address, comment)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [rideIdStr, userId, userRole, type, latNum, lngNum, cleanText4(address, 255) ?? null, cleanText4(comment, 500) ?? null]
      );
      const insertId = ins.insertId;
      if (idemKey) {
        await conn.execute(
          `INSERT INTO idempotency_keys (idem_key, user_id, scope, resource_id, payload_hash) VALUES (?, ?, 'SOS_EVENT', ?, ?)`,
          [idemKey, userId, String(insertId), payloadHash]
        );
      }
      if (rideIdStr) await rideEvent2(conn, rideIdStr, userRole, userId, `SOS_${type}`);
      isNewReport = true;
      const [rows] = await conn.query("SELECT * FROM emergency_events WHERE id = ?", [insertId]);
      return toView5(rows[0]);
    });
    if (isNewReport) {
      const adminIds = await AdminService.listAdminIds();
      notify(adminIds.map((adminId) => ({ userId: adminId, event: { type: "sos", eventId: view.id, emergencyType: view.emergencyType } })));
    }
    return view;
  }
  static async list(resolved) {
    const pool2 = getPool();
    const [rows] = typeof resolved === "boolean" ? await pool2.query("SELECT * FROM emergency_events WHERE resolved = ? ORDER BY created_at DESC", [resolved ? 1 : 0]) : await pool2.query("SELECT * FROM emergency_events ORDER BY resolved ASC, created_at DESC");
    return rows.map(toView5);
  }
  static async resolve(eventId, adminId, note) {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM emergency_events WHERE id = ? FOR UPDATE", [eventId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, "Evento no encontrado.");
      if (row.resolved) throw new HttpError(409, "Este evento ya fue atendido.");
      const cleanNote = cleanText4(note, 500) ?? null;
      await conn.execute(
        `UPDATE emergency_events SET resolved = 1, resolved_by = ?, resolved_at = NOW(3), resolution_note = ? WHERE id = ?`,
        [adminId, cleanNote, eventId]
      );
      await adminAudit2(conn, adminId, "SOS_EVENT_RESOLVED", eventId, { rideId: row.ride_id, emergencyType: row.emergency_type, note: cleanNote });
      if (row.ride_id) await rideEvent2(conn, String(row.ride_id), "ADMIN", adminId, "SOS_RESOLVED_BY_SUPPORT");
      const [r2] = await conn.query("SELECT * FROM emergency_events WHERE id = ?", [eventId]);
      return toView5(r2[0]);
    });
  }
};

// server/services/wait-escalation.service.ts
var import_crypto12 = __toESM(require("crypto"), 1);
var toIso9 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var toView6 = (r) => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  status: r.status,
  resolutionNote: r.resolution_note ?? null,
  resolvedBy: r.resolved_by ?? null,
  resolvedAt: toIso9(r.resolved_at),
  createdAt: toIso9(r.created_at) || ""
});
var cleanText5 = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : void 0;
var rideEvent3 = async (conn, rideId, actorRole, actorId, action, result = "OK") => {
  await conn.execute(
    "INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)",
    [rideId, actorRole, actorId, action, result]
  );
};
var adminAudit3 = async (conn, adminId, action, targetId, details) => {
  await conn.execute(
    "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
    [adminId, "ADMIN", action, "wait_escalation", targetId, JSON.stringify(details)]
  );
};
var escalateIfDue = async (rideId) => {
  const waitMinutes = await getNumberSetting("customer_wait_escalation_minutes", 10);
  let isNewEscalation = false;
  await withTransaction(async (conn) => {
    const [rideRows] = await conn.query(
      `SELECT status, pickup_arrived_at, TIMESTAMPDIFF(SECOND, pickup_arrived_at, NOW(3)) AS elapsed
       FROM rides WHERE id = ? FOR UPDATE`,
      [rideId]
    );
    const ride = rideRows[0];
    if (!ride || ride.status !== "WAITING_FOR_OTP" || ride.pickup_arrived_at === null) return;
    if (Number(ride.elapsed) < waitMinutes * 60) return;
    const [existing] = await conn.query(
      "SELECT id FROM wait_escalations WHERE ride_id = ?",
      [rideId]
    );
    if (existing[0]) return;
    const id = import_crypto12.default.randomUUID();
    try {
      await conn.execute("INSERT INTO wait_escalations (id, ride_id) VALUES (?, ?)", [id, rideId]);
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return;
      throw err;
    }
    await rideEvent3(conn, rideId, "SYSTEM", "system", "WAIT_ESCALATED_TO_SUPPORT");
    isNewEscalation = true;
  });
  if (isNewEscalation) {
    const adminIds = await AdminService.listAdminIds();
    notify(adminIds.map((adminId) => ({ userId: adminId, event: { type: "wait_escalation", rideId } })));
  }
};
var WaitEscalationService = class _WaitEscalationService {
  /** Para cliente y motorizado: cuánto falta, usando SIEMPRE el reloj del servidor. */
  static async status(rideId, userId) {
    const pool2 = getPool();
    const [rows] = await pool2.query(
      `SELECT passenger_id, driver_id, status, pickup_arrived_at,
              TIMESTAMPDIFF(SECOND, pickup_arrived_at, NOW(3)) AS elapsed
       FROM rides WHERE id = ?`,
      [rideId]
    );
    const ride = rows[0];
    if (!ride) throw new HttpError(404, "Pedido no encontrado.");
    const isPassenger = ride.passenger_id === userId;
    const isDriver = ride.driver_id === userId;
    if (!isPassenger && !isDriver) throw new HttpError(403, "No puedes ver este pedido.");
    const waitMinutes = await getNumberSetting("customer_wait_escalation_minutes", 10);
    const waiting = ride.status === "WAITING_FOR_OTP" && ride.pickup_arrived_at !== null;
    if (waiting && Number(ride.elapsed) >= waitMinutes * 60) {
      await escalateIfDue(rideId);
    }
    const [escRows] = await pool2.query("SELECT id FROM wait_escalations WHERE ride_id = ?", [rideId]);
    return {
      waiting,
      arrivedAt: toIso9(ride.pickup_arrived_at),
      waitMinutes,
      remainingSeconds: waiting ? Math.max(0, waitMinutes * 60 - Number(ride.elapsed)) : null,
      escalated: !!escRows[0]
    };
  }
  /** Barrido periódico (igual que DispatchService.sweep): revisa todos los pedidos en espera vencida. */
  static async sweep() {
    const waitMinutes = await getNumberSetting("customer_wait_escalation_minutes", 10);
    const [rows] = await getPool().query(
      `SELECT r.id FROM rides r
       LEFT JOIN wait_escalations w ON w.ride_id = r.id
       WHERE r.status = 'WAITING_FOR_OTP' AND r.pickup_arrived_at IS NOT NULL
         AND TIMESTAMPDIFF(SECOND, r.pickup_arrived_at, NOW(3)) >= ? AND w.id IS NULL
       LIMIT 100`,
      [waitMinutes * 60]
    );
    for (const r of rows) {
      try {
        await escalateIfDue(String(r.id));
      } catch (err) {
        console.error("[WAIT_ESCALATION] Error en barrido:", err.message);
      }
    }
    return rows.length;
  }
  static {
    this.timer = null;
  }
  /** Igual patrón que DispatchService.startSweeper: barrido automático en el servidor real. */
  static startSweeper(intervalMs = 15e3) {
    if (_WaitEscalationService.timer) return;
    let running = false;
    _WaitEscalationService.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await _WaitEscalationService.sweep();
      } catch (err) {
        console.error("[WAIT_ESCALATION] Barrido fall\xF3:", err.message);
      } finally {
        running = false;
      }
    }, intervalMs);
    _WaitEscalationService.timer.unref();
  }
  static stopSweeper() {
    if (_WaitEscalationService.timer) clearInterval(_WaitEscalationService.timer);
    _WaitEscalationService.timer = null;
  }
  // ------------------------------------------------------------ Soporte (panel admin existente)
  static async list(status) {
    const pool2 = getPool();
    const [rows] = status ? await pool2.query("SELECT * FROM wait_escalations WHERE status = ? ORDER BY created_at ASC", [status]) : await pool2.query(`SELECT * FROM wait_escalations ORDER BY status ASC, created_at ASC`);
    return rows.map(toView6);
  }
  static async resolve(escalationId, adminId, note) {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM wait_escalations WHERE id = ? FOR UPDATE", [escalationId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, "Escalamiento no encontrado.");
      if (row.status === "RESOLVED") throw new HttpError(409, "Este escalamiento ya fue atendido.");
      const cleanNote = cleanText5(note, 500) ?? null;
      await conn.execute(
        `UPDATE wait_escalations SET status = 'RESOLVED', resolved_by = ?, resolved_at = NOW(3), resolution_note = ? WHERE id = ?`,
        [adminId, cleanNote, escalationId]
      );
      await adminAudit3(conn, adminId, "WAIT_ESCALATION_RESOLVED", escalationId, { rideId: row.ride_id, note: cleanNote });
      await rideEvent3(conn, String(row.ride_id), "ADMIN", adminId, "WAIT_ESCALATION_RESOLVED_BY_SUPPORT");
      const [r2] = await conn.query("SELECT * FROM wait_escalations WHERE id = ?", [escalationId]);
      return toView6(r2[0]);
    });
  }
};

// server/services/entrepreneur.service.ts
var import_path3 = __toESM(require("path"), 1);
var UPLOAD_ROOT = import_path3.default.join(process.cwd(), "uploads", "entrepreneur-qr");
var toView7 = (r) => ({
  provider: r.provider,
  updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at)
});
var EntrepreneurService = class {
  static async getQr(userId) {
    const [rows] = await getPool().query(
      "SELECT provider, updated_at FROM entrepreneur_qr WHERE user_id = ?",
      [userId]
    );
    return rows[0] ? toView7(rows[0]) : null;
  }
  /** Solo el dueño puede ver/descargar su propio QR, o el motorizado que tiene un pedido activo de esa modalidad con él. */
  static async resolveQrPath(userId) {
    const [rows] = await getPool().query(
      "SELECT qr_path FROM entrepreneur_qr WHERE user_id = ?",
      [userId]
    );
    if (!rows[0]) throw new HttpError(404, "No has subido tu QR todav\xEDa.");
    return import_path3.default.join(UPLOAD_ROOT, String(rows[0].qr_path));
  }
  static async setQr(userId, provider, qrRelativePath) {
    const p = provider === "PLIN" ? "PLIN" : provider === "YAPE" ? "YAPE" : (() => {
      throw new HttpError(400, "Elige Yape o Plin.");
    })();
    await getPool().execute(
      `INSERT INTO entrepreneur_qr (user_id, provider, qr_path) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE provider = VALUES(provider), qr_path = VALUES(qr_path), updated_at = NOW(3)`,
      [userId, p, qrRelativePath]
    );
    return { provider: p, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
  }
  /** El motorizado avisa (desde su propio teléfono, el cliente final le indica que ya pagó). */
  static async announcePayment(rideId, driverId) {
    await withTransaction(async (conn) => {
      const [rows] = await conn.query(
        "SELECT driver_id, is_entrepreneur_delivery, entrepreneur_payment_status, status FROM rides WHERE id = ? FOR UPDATE",
        [rideId]
      );
      const ride = rows[0];
      if (!ride) throw new HttpError(404, "Pedido no encontrado.");
      if (!ride.is_entrepreneur_delivery) throw new HttpError(400, "Este pedido no es de modalidad Env\xEDo Emprendedor.");
      if (ride.driver_id !== driverId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.status !== "IN_PROGRESS") throw new HttpError(400, "El viaje debe estar en curso para avisar el pago.");
      if (ride.entrepreneur_payment_status === "confirmed") throw new HttpError(400, "El pago ya fue confirmado.");
      await conn.execute(
        `UPDATE rides SET entrepreneur_payment_status = 'announced', entrepreneur_announced_at = NOW(3) WHERE id = ?`,
        [rideId]
      );
    });
  }
  /** Solo el emprendedor (pasajero que pidió el envío) confirma, tras ver que le llegó a su Yape/Plin. */
  static async confirmPayment(rideId, passengerId) {
    await withTransaction(async (conn) => {
      const [rows] = await conn.query(
        "SELECT passenger_id, is_entrepreneur_delivery, entrepreneur_payment_status FROM rides WHERE id = ? FOR UPDATE",
        [rideId]
      );
      const ride = rows[0];
      if (!ride) throw new HttpError(404, "Pedido no encontrado.");
      if (!ride.is_entrepreneur_delivery) throw new HttpError(400, "Este pedido no es de modalidad Env\xEDo Emprendedor.");
      if (ride.passenger_id !== passengerId) throw new HttpError(403, "Solo el emprendedor que pidi\xF3 el env\xEDo puede confirmar el pago.");
      if (ride.entrepreneur_payment_status !== "announced") {
        throw new HttpError(400, "Todav\xEDa no hay un aviso de pago que confirmar.");
      }
      await conn.execute(
        `UPDATE rides SET entrepreneur_payment_status = 'confirmed', entrepreneur_confirmed_at = NOW(3) WHERE id = ?`,
        [rideId]
      );
    });
  }
};

// server/routes/ride.routes.ts
var router = (0, import_express.Router)();
router.use(requireSession);
var uid = (req) => req.session?.sub || "";
var isAdmin = (req) => req.session?.adm === true;
var handle = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[RIDES] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router.post("/request", requireAppRole(["passenger", "driver"]), handle(async (req) => {
  const r = await RideService.requestRide({
    quote: req.body?.quote,
    passengerId: uid(req),
    paymentMethod: req.body?.paymentMethod,
    idempotencyKey: req.body?.idempotencyKey,
    delivery: req.body?.delivery,
    isEntrepreneurDelivery: req.body?.isEntrepreneurDelivery
  });
  return { ride: r.ride, otpCode: r.otpCode, idempotent: r.idempotent };
}, 201));
router.post("/:id/entrepreneur/announce", requireAppRole(["driver"]), handle(async (req) => {
  await EntrepreneurService.announcePayment(req.params.id, uid(req));
  return { ride: await RideService.getRide(req.params.id, uid(req), isAdmin(req)) };
}));
router.post("/:id/entrepreneur/confirm", requireAppRole(["passenger", "driver"]), handle(async (req) => {
  await EntrepreneurService.confirmPayment(req.params.id, uid(req));
  return { ride: await RideService.getRide(req.params.id, uid(req), isAdmin(req)) };
}));
router.get("/active", handle(async (req) => ({ ride: await RideService.getActiveRide(uid(req)) })));
router.get("/history", handle(async (req) => RideService.getHistory(
  uid(req),
  Number(req.query.page) || 1,
  Number(req.query.pageSize) || 20
)));
router.post("/driver/presence", requireAppRole(["driver"]), handle((req) => DriverService.updatePresence(uid(req), {
  lat: req.body?.lat,
  lng: req.body?.lng,
  online: req.body?.online,
  heading: req.body?.heading,
  speedKmh: req.body?.speedKmh
})));
router.get("/driver/offer", requireAppRole(["driver"]), handle(async (req) => ({ offer: await DriverService.getCurrentOffer(uid(req)) })));
router.post("/driver/offers/:assignmentId/accept", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.acceptOffer(req.params.assignmentId, uid(req))
})));
router.post("/driver/offers/:assignmentId/reject", requireAppRole(["driver"]), handle(async (req) => {
  await RideService.rejectOffer(req.params.assignmentId, uid(req));
  return {};
}));
router.post("/:rideId/status", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.updateStatus(req.params.rideId, uid(req), String(req.body?.status || ""))
})));
router.post("/:rideId/verify-otp", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.verifyOtp(req.params.rideId, uid(req), req.body?.code)
})));
router.post("/:rideId/verify-delivery-otp", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.verifyDeliveryOtp(req.params.rideId, uid(req), req.body?.code)
})));
router.get("/:rideId", handle(async (req) => ({ ride: await RideService.getRide(req.params.rideId, uid(req), isAdmin(req)) })));
router.post("/:rideId/cancel", handle(async (req) => ({
  ride: await RideService.cancelRide(req.params.rideId, uid(req), req.body?.reason)
})));
router.post("/:rideId/report-no-show", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.reportNoShow(req.params.rideId, uid(req))
})));
router.post("/:rideId/request-cancellation-review", handle(async (req) => ({
  request: await CancellationService.request(req.params.rideId, uid(req), req.body?.reason)
}), 201));
router.post("/:rideId/rate", requireAppRole(["passenger", "driver"]), handle(async (req) => ({
  ride: await RideService.rateRide(req.params.rideId, uid(req), req.body?.rating, req.body?.feedback)
})));
router.post("/:rideId/sos/emergency-end", requireAppRole(["passenger"]), handle(async (req) => ({
  ride: await RideService.passengerEmergencyEnd(req.params.rideId, uid(req), req.body?.comment)
})));
router.post("/:rideId/forgot-item", requireAppRole(["passenger"]), handle(async (req) => ({
  ride: await RideService.requestForgotItem(req.params.rideId, uid(req))
})));
router.post("/:rideId/forgot-item/respond", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.respondForgotItem(req.params.rideId, uid(req), req.body?.accept)
})));
router.post("/:rideId/report-pressured-cancel", requireAppRole(["passenger"]), handle(
  async (req) => RideService.reportPressuredCancel(req.params.rideId, uid(req)),
  201
));
router.post("/:rideId/sos/breakdown-transfer", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.requestBreakdownTransfer(req.params.rideId, uid(req))
})));
router.post("/:rideId/sos/driver-medical-emergency", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.driverMedicalEmergencyEnd(req.params.rideId, uid(req), req.body?.comment)
})));
router.post("/:rideId/sos/payment-refusal", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.reportPaymentRefusal(req.params.rideId, uid(req), req.body?.comment)
})));
router.post("/:rideId/sos/package-incident", requireAppRole(["driver"]), handle(async (req) => ({
  ride: await RideService.reportPackageIncident(req.params.rideId, uid(req), req.body?.emergencyType, req.body?.comment)
})));
router.get("/:rideId/chat/messages", requireAppRole(["passenger", "driver"]), handle(
  async (req) => ChatService.list(req.params.rideId, uid(req), false)
));
router.post("/:rideId/chat/messages", requireAppRole(["passenger", "driver"]), handle(async (req) => ({
  message: await ChatService.send(req.params.rideId, uid(req), req.body?.message, req.body?.idempotencyKey)
}), 201));
router.get("/:rideId/wait-status", requireAppRole(["passenger", "driver"]), handle(
  async (req) => WaitEscalationService.status(req.params.rideId, uid(req))
));
router.get("/:rideId/sync", requireAppRole(["passenger", "driver"]), handle(
  async (req) => TrackingService.getSyncSnapshot(req.params.rideId, uid(req))
));
router.post("/sos", requireAppRole(["passenger", "driver"]), handle(async (req) => ({
  event: await SosService.report(
    uid(req),
    req.body?.rideId,
    req.body?.emergencyType,
    req.body?.lat,
    req.body?.lng,
    req.body?.address,
    req.body?.comment,
    req.body?.idempotencyKey
  )
}), 201));
var ride_routes_default = router;

// server/routes/wallet.routes.ts
var import_express2 = require("express");
var router2 = (0, import_express2.Router)();
router2.use(requireSession);
router2.use(requireAppRole(["driver"]));
var uid2 = (req) => req.session?.sub || "";
var handle2 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[WALLET] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router2.get("/me", handle2(async (req) => ({ wallet: await WalletService.getOrCreateWallet(uid2(req)) })));
router2.get("/movements", handle2(async (req) => ({ movements: await WalletService.getMovements(uid2(req)) })));
var wallet_routes_default = router2;

// server/routes/topup.routes.ts
var import_express3 = require("express");

// server/services/culqi.service.ts
var CULQI_API = "https://api.culqi.com/v2/charges";
var CulqiService = {
  isConfigured() {
    return Boolean(process.env.CULQI_SECRET_KEY);
  },
  /** Crea el cargo por `amountSoles` (en soles, con decimales) contra el token del celular. */
  async createCharge(token, amountSoles, email) {
    const secretKey = process.env.CULQI_SECRET_KEY;
    if (!secretKey) throw new HttpError(503, "El cobro con Culqi no est\xE1 disponible por ahora. Usa la recarga manual por Yape.");
    const amountCents = Math.round(amountSoles * 100);
    let res;
    try {
      res = await fetch(CULQI_API, {
        method: "POST",
        headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: amountCents, currency_code: "PEN", email, source_id: token })
      });
    } catch (err) {
      console.error("[CULQI] No se pudo contactar a Culqi:", err.message);
      throw new HttpError(502, "No se pudo conectar con Culqi. Intenta de nuevo o usa la recarga manual.");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = typeof body.user_message === "string" ? body.user_message : "Culqi rechaz\xF3 el pago.";
      throw new HttpError(402, msg);
    }
    const outcome = body.outcome;
    return {
      id: String(body.id),
      amountCents: Number(body.amount ?? amountCents),
      outcomeType: outcome?.type || "desconocido"
    };
  }
};

// server/services/topup.service.ts
var toIso10 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var money2 = (n) => Math.round(n * 100) / 100;
var newId2 = () => `tp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
var newReference = () => `Z-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
var SELECT2 = `
  SELECT t.id, t.driver_id, t.requested_amount, t.operation_number, t.payment_method,
         t.gross_amount, t.fee_amount, t.status,
         t.rejection_reason, t.reviewed_by, t.reviewed_at, t.credited_at, t.created_at,
         u.full_name AS driver_name, u.phone AS driver_phone
  FROM topup_requests t JOIN users u ON u.id = t.driver_id
`;
var toView8 = (r) => ({
  id: String(r.id),
  driverId: String(r.driver_id),
  driverName: r.driver_name ?? null,
  driverPhone: r.driver_phone ?? null,
  requestedAmount: money2(Number(r.requested_amount)),
  operationNumber: r.operation_number ?? null,
  paymentMethod: r.payment_method || "YAPE_MANUAL",
  grossAmount: r.gross_amount !== null && r.gross_amount !== void 0 ? money2(Number(r.gross_amount)) : null,
  feeAmount: r.fee_amount !== null && r.fee_amount !== void 0 ? money2(Number(r.fee_amount)) : null,
  status: r.status,
  rejectionReason: r.rejection_reason ?? null,
  reviewedBy: r.reviewed_by ?? null,
  reviewedAt: toIso10(r.reviewed_at),
  creditedAt: toIso10(r.credited_at),
  createdAt: toIso10(r.created_at) || ""
});
var audit2 = async (adminId, action, targetId, details) => {
  await getPool().execute(
    "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
    [adminId, "ADMIN", action, "topup_request", targetId, JSON.stringify(details)]
  ).catch((err) => console.error("[TOPUP] No se pudo auditar:", err.message));
};
var TopupService = class {
  /** El motorizado dice "ya yapeé tanto, con este número de operación". */
  static async createRequest(driverId, amount, operationNumber) {
    const requested = Number(amount);
    if (!Number.isFinite(requested) || requested < 5 || requested > 2e3) {
      throw new HttpError(400, "El monto debe estar entre S/ 5 y S/ 2000.");
    }
    const op = typeof operationNumber === "string" ? operationNumber.trim().slice(0, 30) : "";
    if (!op) throw new HttpError(400, "Escribe el n\xFAmero de operaci\xF3n de tu Yape.");
    const pool2 = getPool();
    const [pending] = await pool2.query(
      `SELECT id FROM topup_requests WHERE driver_id = ? AND status = 'RECEIPT_SUBMITTED' LIMIT 1`,
      [driverId]
    );
    if (pending[0]) throw new HttpError(409, "Ya tienes una recarga esperando revisi\xF3n.");
    const id = newId2();
    const expiresAt = new Date(Date.now() + 72 * 3600 * 1e3);
    await pool2.execute(
      `INSERT INTO topup_requests (id, reference_code, driver_id, requested_amount, operation_number, status, expires_at)
       VALUES (?, ?, ?, ?, ?, 'RECEIPT_SUBMITTED', ?)`,
      [id, newReference(), driverId, money2(requested), op, expiresAt]
    );
    const [rows] = await pool2.query(`${SELECT2} WHERE t.id = ?`, [id]);
    return toView8(rows[0]);
  }
  /**
   * Recarga con Culqi (tarjeta/Yape por botón, sin escribir número de operación).
   * Se cobra el monto completo al motorizado; la comisión de Culqi se descuenta
   * del monto que se le acredita en la billetera (dejar esto claro en la app).
   * Al ser una confirmación de Culqi, se acredita de inmediato, sin revisión del admin.
   */
  static async chargeWithCulqi(driverId, token, amount, email) {
    const requested = Number(amount);
    if (!Number.isFinite(requested) || requested < 5 || requested > 2e3) {
      throw new HttpError(400, "El monto debe estar entre S/ 5 y S/ 2000.");
    }
    if (typeof token !== "string" || !token.trim()) throw new HttpError(400, "Falta el token de pago de Culqi.");
    const pool2 = getPool();
    const [pending] = await pool2.query(
      `SELECT id FROM topup_requests WHERE driver_id = ? AND status = 'RECEIPT_SUBMITTED' LIMIT 1`,
      [driverId]
    );
    if (pending[0]) throw new HttpError(409, "Ya tienes una recarga esperando revisi\xF3n.");
    const [feePct, feeFixed] = await Promise.all([
      getNumberSetting("culqi_fee_pct", 3.99),
      getNumberSetting("culqi_fee_fixed", 0.5)
    ]);
    const fee = money2(requested * (feePct / 100) + feeFixed);
    const net = money2(requested - fee);
    if (net <= 0) throw new HttpError(400, "El monto es muy bajo para cubrir la comisi\xF3n del cobro.");
    const chargeEmail = typeof email === "string" && email.includes("@") ? email : `motorizado-${driverId}@zenith.pe`;
    const charge = await CulqiService.createCharge(token, requested, chargeEmail);
    if (charge.outcomeType !== "venta_exitosa") {
      throw new HttpError(402, "Culqi no confirm\xF3 el pago. Intenta de nuevo.");
    }
    const id = newId2();
    const expiresAt = new Date(Date.now() + 72 * 3600 * 1e3);
    await withTransaction(async (conn) => {
      await conn.execute(
        `INSERT INTO topup_requests
           (id, reference_code, driver_id, requested_amount, payment_method, culqi_charge_id,
            gross_amount, fee_amount, status, credited_at, expires_at)
         VALUES (?, ?, ?, ?, 'CULQI', ?, ?, ?, 'CREDITED', NOW(3), ?)`,
        [id, newReference(), driverId, net, charge.id, money2(requested), fee, expiresAt]
      );
      await WalletService.applyTopupCredit(conn, driverId, id, net);
    });
    const [rows] = await pool2.query(`${SELECT2} WHERE t.id = ?`, [id]);
    return toView8(rows[0]);
  }
  static async myHistory(driverId, limit = 20) {
    const [rows] = await getPool().query(
      `${SELECT2} WHERE t.driver_id = ? ORDER BY t.created_at DESC LIMIT ?`,
      [driverId, limit]
    );
    return rows.map(toView8);
  }
  /** Para el admin: lista de recargas, filtrable por estado. */
  static async list(status) {
    const pool2 = getPool();
    const [rows] = status ? await pool2.query(`${SELECT2} WHERE t.status = ? ORDER BY t.created_at ASC`, [status]) : await pool2.query(`${SELECT2} ORDER BY FIELD(t.status,'RECEIPT_SUBMITTED','CREDITED','REJECTED'), t.created_at DESC`);
    return rows.map(toView8);
  }
  /** El admin confirma que vio el Yape entrar: acredita contra la deuda del motorizado. */
  static async credit(topupId, adminId) {
    await withTransaction(async (conn) => {
      const [rows2] = await conn.query("SELECT * FROM topup_requests WHERE id = ? FOR UPDATE", [topupId]);
      const t = rows2[0];
      if (!t) throw new HttpError(404, "Recarga no encontrada.");
      if (t.status !== "RECEIPT_SUBMITTED") throw new HttpError(400, "Esta recarga ya fue revisada.");
      await conn.execute(
        `UPDATE topup_requests SET status = 'CREDITED', reviewed_by = ?, reviewed_at = NOW(3), credited_at = NOW(3) WHERE id = ?`,
        [adminId, topupId]
      );
      await WalletService.applyTopupCredit(conn, String(t.driver_id), topupId, Number(t.requested_amount));
    });
    await audit2(adminId, "TOPUP_CREDITED", topupId, {});
    const [rows] = await getPool().query(`${SELECT2} WHERE t.id = ?`, [topupId]);
    return toView8(rows[0]);
  }
  static async reject(topupId, adminId, reason) {
    const cleanReason = reason.trim().slice(0, 255);
    if (!cleanReason) throw new HttpError(400, "Escribe el motivo del rechazo.");
    const pool2 = getPool();
    const [res] = await pool2.execute(
      `UPDATE topup_requests SET status = 'REJECTED', rejection_reason = ?, reviewed_by = ?, reviewed_at = NOW(3)
       WHERE id = ? AND status = 'RECEIPT_SUBMITTED'`,
      [cleanReason, adminId, topupId]
    );
    if (res.affectedRows === 0) throw new HttpError(400, "Recarga no encontrada o ya revisada.");
    await audit2(adminId, "TOPUP_REJECTED", topupId, { reason: cleanReason });
    const [rows] = await pool2.query(`${SELECT2} WHERE t.id = ?`, [topupId]);
    return toView8(rows[0]);
  }
};

// server/routes/topup.routes.ts
var router3 = (0, import_express3.Router)();
router3.use(requireSession);
var uid3 = (req) => req.session?.sub || "";
var handle3 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[TOPUP] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
var VALID_STATUS = ["RECEIPT_SUBMITTED", "REJECTED", "CREDITED"];
router3.post("/", requireAppRole(["driver"]), handle3(async (req) => ({
  topup: await TopupService.createRequest(uid3(req), req.body?.amount, req.body?.operationNumber)
}), 201));
router3.get("/mine", requireAppRole(["driver"]), handle3(async (req) => ({
  topups: await TopupService.myHistory(uid3(req))
})));
router3.get("/culqi/config", requireAppRole(["driver"]), handle3(async () => ({
  enabled: CulqiService.isConfigured(),
  publicKey: process.env.CULQI_PUBLIC_KEY || null
})));
router3.post("/culqi/charge", requireAppRole(["driver"]), handle3(async (req) => ({
  topup: await TopupService.chargeWithCulqi(uid3(req), req.body?.token, req.body?.amount, req.body?.email)
}), 201));
router3.get("/", requireAppRole(["admin"]), handle3(async (req) => {
  const status = typeof req.query.status === "string" && VALID_STATUS.includes(req.query.status) ? req.query.status : void 0;
  return { topups: await TopupService.list(status) };
}));
router3.post("/:id/credit", requireAppRole(["admin"]), handle3(async (req) => ({
  topup: await TopupService.credit(req.params.id, uid3(req))
})));
router3.post("/:id/reject", requireAppRole(["admin"]), handle3(async (req) => ({
  topup: await TopupService.reject(req.params.id, uid3(req), String(req.body?.reason || ""))
})));
var topup_routes_default = router3;

// server/routes/pricing.routes.ts
var import_express4 = require("express");
var router4 = (0, import_express4.Router)();
router4.use(requireSession);
var KM_PER_DEG_LAT2 = 111.32;
var localDemandSupply = async (lat, lng) => {
  const radiusKm = await getNumberSetting("dispatch_max_km", 6);
  const freshSeconds = await getNumberSetting("driver_fresh_seconds", 120);
  const dLat = radiusKm / KM_PER_DEG_LAT2;
  const dLng = radiusKm / (KM_PER_DEG_LAT2 * Math.max(0.1, Math.cos(lat * Math.PI / 180)));
  const box = [lat - dLat, lat + dLat, lng - dLng, lng + dLng];
  const [demand] = await getPool().query(
    `SELECT COUNT(*) AS n FROM rides WHERE status = 'SEARCHING_DRIVER'
     AND origin_lat BETWEEN ? AND ? AND origin_lng BETWEEN ? AND ?`,
    box
  );
  const [supply] = await getPool().query(
    `SELECT COUNT(*) AS n FROM drivers_online WHERE status = 'AVAILABLE'
     AND last_active > NOW(3) - INTERVAL ? SECOND
     AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?`,
    [freshSeconds, ...box]
  );
  return { pendingOrders: Number(demand[0]?.n || 0) + 1, availableDrivers: Number(supply[0]?.n || 0) };
};
router4.post("/quote", async (req, res) => {
  const b = req.body || {};
  const nums = [b.originLat, b.originLng, b.destLat, b.destLng].map(Number);
  const [oLat, oLng, dLat, dLng] = nums;
  if (nums.some((n) => !Number.isFinite(n)) || Math.abs(oLat) > 90 || Math.abs(dLat) > 90 || Math.abs(oLng) > 180 || Math.abs(dLng) > 180) {
    return res.status(400).json({ success: false, message: "Ubicaciones inv\xE1lidas." });
  }
  if (typeof b.originAddress !== "string" || !b.originAddress.trim() || typeof b.destAddress !== "string" || !b.destAddress.trim()) {
    return res.status(400).json({ success: false, message: "Escribe la direcci\xF3n de recojo y de entrega." });
  }
  try {
    const { pendingOrders, availableDrivers } = await localDemandSupply(oLat, oLng);
    const quote = await calculateServerQuote({
      originLat: oLat,
      originLng: oLng,
      destLat: dLat,
      destLng: dLng,
      originAddress: b.originAddress.trim().slice(0, 255),
      destAddress: b.destAddress.trim().slice(0, 255),
      pendingOrders,
      availableDrivers
    });
    return res.json({ success: true, quote });
  } catch (err) {
    const msg = err.message || "";
    console.error("[PRICING] Error:", msg);
    const isRoute = /Google|Routes|ruta|Coordenadas/i.test(msg);
    return res.status(isRoute ? 502 : 500).json({
      success: false,
      message: isRoute ? "No pudimos calcular la ruta. Intenta de nuevo." : "Error del servidor. Intenta de nuevo."
    });
  }
});
router4.post("/verify", (req, res) => {
  const quote = req.body?.quote;
  if (!quote) return res.status(400).json({ success: false, message: "Falta la cotizaci\xF3n." });
  const v = verifyQuoteSignature(quote);
  return v.valid ? res.json({ success: true, valid: true }) : res.status(400).json({ success: false, valid: false, reason: v.reason });
});
var pricing_routes_default = router4;

// server/routes/auth.routes.ts
var import_express5 = require("express");
var import_express_rate_limit2 = __toESM(require("express-rate-limit"), 1);
var router5 = (0, import_express5.Router)();
var authLimiter = (0, import_express_rate_limit2.default)({
  windowMs: 15 * 60 * 1e3,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Demasiados intentos. Espera unos minutos." }
});
router5.use(authLimiter);
var device = (req) => String(req.headers["user-agent"] || "").slice(0, 255);
var handle4 = (fn) => async (req, res) => {
  try {
    const data = await fn(req);
    res.json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof AuthError || err instanceof HttpError) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    console.error("[AUTH] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router5.post("/register/start", handle4(async (req) => {
  await startRegistration(req.body?.email);
  return { message: "Te enviamos un c\xF3digo por correo." };
}));
router5.post("/register/verify", handle4((req) => completeRegistration({
  email: req.body?.email,
  code: req.body?.code,
  password: req.body?.password,
  fullName: req.body?.fullName,
  role: req.body?.role,
  phone: req.body?.phone,
  deviceInfo: device(req)
})));
router5.post("/register/phone/start", handle4(async (req) => {
  await startPhoneRegistration(req.body?.phone);
  return { message: "Te enviamos un c\xF3digo por WhatsApp." };
}));
router5.post("/register/phone/verify", handle4((req) => completePhoneRegistration({
  dni: req.body?.dni,
  phone: req.body?.phone,
  code: req.body?.code,
  fullName: req.body?.fullName,
  password: req.body?.password,
  role: req.body?.role,
  email: req.body?.email,
  deviceInfo: device(req)
})));
router5.post("/login", handle4((req) => login({
  identifier: req.body?.phone ?? req.body?.identifier ?? req.body?.email,
  password: req.body?.password,
  deviceInfo: device(req)
})));
router5.post("/refresh", handle4((req) => refreshSession(req.body?.refreshToken)));
router5.post("/logout", handle4(async (req) => {
  await logout(req.body?.refreshToken);
  return {};
}));
router5.post("/password/phone/forgot", handle4(async (req) => {
  await startPhonePasswordReset(req.body?.phone);
  return { message: "Si el celular est\xE1 registrado, te llegar\xE1 un c\xF3digo por WhatsApp." };
}));
router5.post("/password/phone/reset", handle4((req) => completePhonePasswordReset({
  phone: req.body?.phone,
  code: req.body?.code,
  newPassword: req.body?.newPassword,
  deviceInfo: device(req)
})));
router5.post("/password/forgot", handle4(async (req) => {
  await startPasswordReset(req.body?.email);
  return { message: "Si el correo est\xE1 registrado, te llegar\xE1 un c\xF3digo." };
}));
router5.post("/password/reset", handle4((req) => completePasswordReset({
  email: req.body?.email,
  code: req.body?.code,
  newPassword: req.body?.newPassword,
  deviceInfo: device(req)
})));
router5.get("/me", requireSession, handle4(async (req) => {
  const sub = req.session?.sub;
  const user = sub ? await getUserById(sub) : null;
  if (!user) throw new AuthError(404, "Cuenta no encontrada.");
  return { user };
}));
router5.post("/switch-role", requireSession, handle4(async (req) => {
  const sub = req.session?.sub;
  if (!sub) throw new AuthError(401, "Debes iniciar sesi\xF3n.");
  return switchRole(sub, device(req));
}));
router5.post("/emergency-contact", requireSession, handle4(async (req) => {
  const sub = req.session?.sub;
  if (!sub) throw new AuthError(401, "Debes iniciar sesi\xF3n.");
  return { user: await setEmergencyContactPhone(sub, req.body?.phone) };
}));
var auth_routes_default = router5;

// server/routes/geo.routes.ts
var import_express6 = require("express");
var import_express_rate_limit3 = __toESM(require("express-rate-limit"), 1);

// server/services/mapbox-usage.service.ts
var realGate = async (provider, capSettingKey, defaultCap) => {
  const cap = await getNumberSetting(capSettingKey, defaultCap);
  const conn = await getPool().getConnection();
  try {
    await conn.execute(
      `INSERT INTO api_usage_counters (provider, usage_day, call_count) VALUES (?, CURDATE(), 1)
       ON DUPLICATE KEY UPDATE call_count = call_count + 1`,
      [provider]
    );
    const [rows] = await conn.query(
      "SELECT call_count FROM api_usage_counters WHERE provider = ? AND usage_day = CURDATE()",
      [provider]
    );
    const count = Number(rows[0]?.call_count || 0);
    if (count > cap) {
      await conn.execute(
        `UPDATE api_usage_counters SET call_count = GREATEST(call_count - 1, 0) WHERE provider = ? AND usage_day = CURDATE()`,
        [provider]
      );
      throw new HttpError(503, "Este servicio de mapas alcanz\xF3 su l\xEDmite diario de uso. Intenta m\xE1s tarde.");
    }
  } finally {
    conn.release();
  }
};
var gate = realGate;
var reserveMapboxCall = (provider, capSettingKey, defaultCap) => gate(provider, capSettingKey, defaultCap);

// server/services/geocode.service.ts
var PLACES_BASE = process.env.GOOGLE_PLACES_URL || "https://places.googleapis.com/v1";
var GOOGLE_PLACES_KEY = process.env.GOOGLE_MAPS_PLATFORM_KEY || process.env.GOOGLE_MAPS_API_KEY || "";
var TRUJILLO_CIRCLE = { latitude: -8.1118, longitude: -79.0286, radius: 25e3 };
var FALLBACK_PREFIX = "fb:";
var GOOGLE_COOLDOWN_MS = 5 * 60 * 1e3;
var googleDownUntil = 0;
var encodeFallback = (r) => FALLBACK_PREFIX + Buffer.from(JSON.stringify({ a: r.address, lat: r.lat, lng: r.lng }), "utf8").toString("base64url");
var decodeFallback = (placeId) => {
  try {
    const raw = JSON.parse(Buffer.from(placeId.slice(FALLBACK_PREFIX.length), "base64url").toString("utf8"));
    const lat = Number(raw.lat);
    const lng = Number(raw.lng);
    const address = typeof raw.a === "string" ? raw.a.trim().slice(0, 255) : "";
    if (address && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { address, lat, lng };
    }
  } catch {
  }
  throw new HttpError(400, "No se pudo ubicar esa direcci\xF3n. Busca de nuevo.");
};
var fallbackSuggestions = async (query) => {
  const results = await searchAddress(query);
  return results.map((r) => ({ placeId: encodeFallback(r), address: r.address.slice(0, 255) }));
};
var markGoogleDown = (reason) => {
  googleDownUntil = Date.now() + GOOGLE_COOLDOWN_MS;
  console.warn(`[GEO] Google Places no disponible (${reason}); se usa el buscador de respaldo por 5 min.`);
};
var autocompleteAddress = async (rawQuery, rawSessionToken) => {
  const query = typeof rawQuery === "string" ? rawQuery.trim().replace(/\s+/g, " ").slice(0, 120) : "";
  const sessionToken = typeof rawSessionToken === "string" ? rawSessionToken.slice(0, 100) : "";
  if (query.length < 3) throw new HttpError(400, "Escribe al menos 3 letras.");
  if (!sessionToken) throw new HttpError(400, "Falta el token de sesi\xF3n.");
  if (!GOOGLE_PLACES_KEY || Date.now() < googleDownUntil) return fallbackSuggestions(query);
  const google = await googleAutocomplete(query, sessionToken).catch((err) => {
    markGoogleDown(err instanceof Error ? err.message : "error");
    return null;
  });
  return google ?? fallbackSuggestions(query);
};
var googleAutocomplete = async (query, sessionToken) => {
  let res;
  try {
    res = await fetch(`${PLACES_BASE}/places:autocomplete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": GOOGLE_PLACES_KEY },
      body: JSON.stringify({
        input: query,
        sessionToken,
        languageCode: "es",
        includedRegionCodes: ["pe"],
        locationBias: { circle: TRUJILLO_CIRCLE }
      }),
      signal: AbortSignal.timeout(8e3)
    });
  } catch {
    throw new Error("sin respuesta");
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json().catch(() => null);
  const suggestions = Array.isArray(data?.suggestions) ? data.suggestions : [];
  return suggestions.map((s) => ({ placeId: s.placePrediction?.placeId || "", address: (s.placePrediction?.text?.text || "").slice(0, 255) })).filter((s) => s.placeId && s.address);
};
var getPlaceDetails = async (rawPlaceId, rawSessionToken) => {
  const placeId = typeof rawPlaceId === "string" ? rawPlaceId.trim().slice(0, 1200) : "";
  const sessionToken = typeof rawSessionToken === "string" ? rawSessionToken.slice(0, 100) : "";
  if (!placeId) throw new HttpError(400, "Falta el lugar elegido.");
  if (placeId.startsWith(FALLBACK_PREFIX)) return decodeFallback(placeId);
  if (!sessionToken) throw new HttpError(400, "Falta el token de sesi\xF3n.");
  if (!GOOGLE_PLACES_KEY) throw new HttpError(502, "El buscador de direcciones no est\xE1 configurado. Intenta m\xE1s tarde.");
  await reserveMapboxCall("google_places_details", "google_places_details_daily_cap", 300);
  let res;
  try {
    res = await fetch(`${PLACES_BASE}/places/${encodeURIComponent(placeId)}?${new URLSearchParams({ sessionToken, languageCode: "es" })}`, {
      headers: { "X-Goog-Api-Key": GOOGLE_PLACES_KEY, "X-Goog-FieldMask": "formattedAddress,location" },
      signal: AbortSignal.timeout(8e3)
    });
  } catch {
    throw new HttpError(502, "El buscador de direcciones no responde. Intenta de nuevo.");
  }
  if (!res.ok) throw new HttpError(502, "El buscador de direcciones no responde. Intenta de nuevo.");
  const data = await res.json().catch(() => null);
  const lat = Number(data?.location?.latitude);
  const lng = Number(data?.location?.longitude);
  if (!data?.formattedAddress || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new HttpError(502, "No se pudo ubicar esa direcci\xF3n. Intenta de nuevo.");
  }
  return { address: data.formattedAddress.slice(0, 255), lat, lng };
};
var GEOCODING_BASE = process.env.MAPBOX_GEOCODING_URL || "https://api.mapbox.com/search/geocode/v6";
var SEARCHBOX_BASE = process.env.MAPBOX_SEARCHBOX_URL || "https://api.mapbox.com/search/searchbox/v1";
var TOKEN = process.env.MAPBOX_TOKEN || "";
var CACHE_TTL_MS = 24 * 60 * 60 * 1e3;
var CACHE_MAX = 2e3;
var TRUJILLO_PROXIMITY = "-79.0295,-8.1117";
var TRUJILLO_BBOX = "-79.15,-8.20,-78.90,-8.02";
var SEARCH_TYPES = "address,place,poi,neighborhood,locality";
var TRUJILLO_ALIASES = {
  UNT: "Universidad Nacional de Trujillo, Av. Juan Pablo II",
  UPAO: "Universidad Privada Antenor Orrego, Av. Am\xE9rica Sur 3145",
  HRDT: "Hospital Regional Docente de Trujillo",
  "PARQUE CALIFORNIA": "Parque California, Trujillo",
  "MALL AVENTURA": "Mall Aventura Plaza Trujillo",
  "REAL PLAZA": "Real Plaza Trujillo",
  "MERCADO CENTRAL": "Mercado Central de Trujillo"
};
var ALIAS_REGEX = new RegExp(
  `\\b(${Object.keys(TRUJILLO_ALIASES).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
  "i"
);
var expandAliases = (q) => {
  const m = ALIAS_REGEX.exec(q);
  if (!m) return q;
  const expansion = TRUJILLO_ALIASES[m[1].toUpperCase()];
  if (!expansion) return q;
  return `${q.slice(0, m.index)}${expansion}${q.slice(m.index + m[0].length)}`;
};
var NOISE_WORDS = /\b(urbanizaci[oó]n|urb|mz|manzana|lt|lote|s\/n)\.?(?=[\s,]|$)/gi;
var stripNoise = (q) => q.replace(NOISE_WORDS, " ").replace(/\s*,\s*,/g, ",").replace(/\s{2,}/g, " ").replace(/^[\s,]+|[\s,]+$/g, "");
var cache2 = /* @__PURE__ */ new Map();
var cached = async (key, fn) => {
  const hit = cache2.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const value = await fn();
  if (cache2.size >= CACHE_MAX) {
    const oldest = cache2.keys().next().value;
    if (oldest !== void 0) cache2.delete(oldest);
  }
  cache2.set(key, { at: Date.now(), value });
  return value;
};
var shortAddress = (f) => {
  const p = f.properties;
  const text = p.full_address || [p.name, p.place_formatted].filter(Boolean).join(", ") || p.place_formatted || p.name || "";
  return text.slice(0, 255);
};
var request = async (url) => {
  if (!TOKEN) throw new HttpError(502, "El buscador de direcciones no est\xE1 configurado. Intenta m\xE1s tarde.");
  await reserveMapboxCall("mapbox_geocoding", "mapbox_geocoding_daily_cap", 2e3);
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(8e3) });
  } catch {
    throw new HttpError(502, "El buscador de direcciones no responde. Intenta de nuevo.");
  }
  if (!res.ok) throw new HttpError(502, "El buscador de direcciones no responde. Intenta de nuevo.");
  return res.json();
};
var callGeocoding = (path12, params) => request(`${GEOCODING_BASE}${path12}?${new URLSearchParams({ language: "es", access_token: TOKEN, ...params })}`);
var callSearchBox = (q) => request(
  `${SEARCHBOX_BASE}/forward?${new URLSearchParams({
    q,
    access_token: TOKEN,
    language: "es",
    country: "PE",
    limit: "5",
    proximity: TRUJILLO_PROXIMITY,
    bbox: TRUJILLO_BBOX,
    types: SEARCH_TYPES,
    auto_complete: "true"
  })}`
);
var toResult = (f) => ({
  address: shortAddress(f),
  lat: f.properties.coordinates.latitude,
  lng: f.properties.coordinates.longitude
});
var NOMINATIM_BASE = process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org";
var NOMINATIM_USER_AGENT = process.env.NOMINATIM_USER_AGENT || "ZenithApp-Trujillo/1.0 (delivery app)";
var lastNominatimCall = 0;
var searchNominatim = async (q) => {
  const wait = 1100 - (Date.now() - lastNominatimCall);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatimCall = Date.now();
  const url = `${NOMINATIM_BASE}/search?${new URLSearchParams({
    q,
    format: "jsonv2",
    countrycodes: "pe",
    limit: "6"
  })}`;
  let res;
  try {
    res = await fetch(url, { headers: { "User-Agent": NOMINATIM_USER_AGENT }, signal: AbortSignal.timeout(8e3) });
  } catch {
    return [];
  }
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  if (!Array.isArray(data)) return [];
  return data.map((it) => ({ address: String(it.display_name || "").slice(0, 255), lat: Number(it.lat), lng: Number(it.lon) })).filter((r) => r.address && Number.isFinite(r.lat) && Number.isFinite(r.lng));
};
var searchAddress = async (rawQuery) => {
  const raw = typeof rawQuery === "string" ? rawQuery.trim().replace(/\s+/g, " ").slice(0, 120) : "";
  if (raw.length < 3) throw new HttpError(400, "Escribe al menos 3 letras.");
  const q = stripNoise(expandAliases(raw));
  if (q.length < 3) throw new HttpError(400, "Escribe al menos 3 letras.");
  return cached(`s:${q.toLowerCase()}`, async () => {
    let mapboxResults = [];
    try {
      const data = await callSearchBox(q);
      const features = Array.isArray(data?.features) ? data.features : [];
      mapboxResults = features.map(toResult).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
    } catch {
      mapboxResults = [];
    }
    if (mapboxResults.length > 0) return mapboxResults;
    const osmResults = await searchNominatim(q).catch(() => []);
    if (osmResults.length === 0) return mapboxResults;
    const merged = [...mapboxResults];
    for (const o of osmResults) {
      const dup = merged.some((m) => Math.abs(m.lat - o.lat) < 3e-4 && Math.abs(m.lng - o.lng) < 3e-4);
      if (!dup) merged.push(o);
    }
    return merged.slice(0, 6);
  });
};
var reverseGeocode = async (rawLat, rawLng) => {
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new HttpError(400, "Ubicaci\xF3n inv\xE1lida.");
  }
  const key = `r:${lat.toFixed(4)},${lng.toFixed(4)}`;
  const [hit] = await cached(key, async () => {
    const data = await callGeocoding("/reverse", { longitude: String(lng), latitude: String(lat), limit: "1" });
    const feature = data?.features?.[0];
    if (!feature) return [{ address: `Punto en el mapa (${lat.toFixed(5)}, ${lng.toFixed(5)})`, lat, lng }];
    return [{ ...toResult(feature), lat, lng }];
  });
  return hit;
};

// server/services/route.service.ts
var BASE = process.env.MAPBOX_DIRECTIONS_URL || "https://api.mapbox.com/directions/v5/mapbox";
var TOKEN2 = process.env.MAPBOX_TOKEN || "";
var CACHE_TTL_MS2 = 60 * 1e3;
var CACHE_MAX2 = 500;
var cache3 = /* @__PURE__ */ new Map();
var validCoord2 = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
var getDrivingRoute = async (originLat, originLng, destLat, destLng) => {
  const oLat = Number(originLat);
  const oLng = Number(originLng);
  const dLat = Number(destLat);
  const dLng = Number(destLng);
  if (!validCoord2(oLat, oLng) || !validCoord2(dLat, dLng)) throw new HttpError(400, "Coordenadas inv\xE1lidas.");
  if (!TOKEN2) throw new HttpError(502, "La ruta no est\xE1 configurada. Intenta m\xE1s tarde.");
  const key = `${oLat.toFixed(4)},${oLng.toFixed(4)}|${dLat.toFixed(4)},${dLng.toFixed(4)}`;
  const hit = cache3.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS2) return hit.value;
  await reserveMapboxCall("mapbox_directions", "mapbox_directions_daily_cap", 1500);
  const coords = `${oLng},${oLat};${dLng},${dLat}`;
  const url = `${BASE}/driving/${coords}?${new URLSearchParams({
    access_token: TOKEN2,
    geometries: "geojson",
    overview: "full",
    steps: "true",
    language: "es"
  })}`;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(8e3) });
  } catch {
    throw new HttpError(502, "El c\xE1lculo de ruta no responde. Intenta de nuevo.");
  }
  if (!res.ok) throw new HttpError(502, "El c\xE1lculo de ruta no responde. Intenta de nuevo.");
  const data = await res.json();
  const route = data?.routes?.[0];
  if (data?.code !== "Ok" || !route) throw new HttpError(404, "No encontramos una ruta en auto entre esos dos puntos.");
  const steps = (route.legs || []).flatMap(
    (leg) => (leg.steps || []).map((s) => ({
      instruction: s.maneuver.instruction,
      distanceM: s.distance,
      durationS: s.duration,
      maneuverLat: s.maneuver.location[1],
      maneuverLng: s.maneuver.location[0]
    }))
  );
  const value = {
    distanceM: route.distance,
    durationS: route.duration,
    geometry: (route.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]),
    steps
  };
  if (cache3.size >= CACHE_MAX2) {
    const oldest = cache3.keys().next().value;
    if (oldest !== void 0) cache3.delete(oldest);
  }
  cache3.set(key, { at: Date.now(), value });
  return value;
};

// server/services/route-preview.service.ts
var ROUTES_URL = process.env.GOOGLE_ROUTES_URL || "https://routes.googleapis.com/directions/v2:computeRoutes";
var serverKey = () => process.env.GOOGLE_MAPS_PLATFORM_KEY || process.env.GOOGLE_MAPS_API_KEY || "";
var CACHE_TTL_MS3 = 10 * 60 * 1e3;
var CACHE_MAX3 = 500;
var cache4 = /* @__PURE__ */ new Map();
var decodePolyline = (encoded) => {
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      if (index >= encoded.length) throw new Error("Polil\xEDnea incompleta.");
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lng += next();
    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
};
var validCoord3 = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
var fromGoogle = async (oLat, oLng, dLat, dLng) => {
  const key = serverKey();
  if (!key) throw new Error("Sin key de Google en el servidor.");
  await reserveMapboxCall("google_routes", "google_routes_daily_cap", 300);
  const res = await fetch(ROUTES_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline"
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: oLat, longitude: oLng } } },
      destination: { location: { latLng: { latitude: dLat, longitude: dLng } } },
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_UNAWARE",
      languageCode: "es"
    }),
    signal: AbortSignal.timeout(8e3)
  });
  if (!res.ok) throw new Error(`Google Routes respondi\xF3 ${res.status}`);
  const data = await res.json();
  const route = data.routes?.[0];
  const encoded = route?.polyline?.encodedPolyline;
  if (!route || !encoded) throw new Error("Google Routes no devolvi\xF3 ruta.");
  const geometry = decodePolyline(encoded);
  if (geometry.length < 2) throw new Error("Google Routes devolvi\xF3 una ruta vac\xEDa.");
  return {
    distanceM: Number(route.distanceMeters) || 0,
    durationS: Number.parseInt(String(route.duration || "0").replace("s", ""), 10) || 0,
    geometry,
    source: "google"
  };
};
var getRoutePreview = async (originLat, originLng, destLat, destLng) => {
  const oLat = Number(originLat);
  const oLng = Number(originLng);
  const dLat = Number(destLat);
  const dLng = Number(destLng);
  if (!validCoord3(oLat, oLng) || !validCoord3(dLat, dLng)) throw new HttpError(400, "Coordenadas inv\xE1lidas.");
  const cacheKey = `${oLat.toFixed(4)},${oLng.toFixed(4)}|${dLat.toFixed(4)},${dLng.toFixed(4)}`;
  const hit = cache4.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS3) return hit.value;
  let value;
  try {
    value = await fromGoogle(oLat, oLng, dLat, dLng);
  } catch (err) {
    console.warn("[ROUTE-PREVIEW] Google no disponible, se usa Mapbox:", err instanceof Error ? err.message : err);
    const mb = await getDrivingRoute(oLat, oLng, dLat, dLng);
    value = { distanceM: mb.distanceM, durationS: mb.durationS, geometry: mb.geometry, source: "mapbox" };
  }
  if (cache4.size >= CACHE_MAX3) {
    const oldest = cache4.keys().next().value;
    if (oldest !== void 0) cache4.delete(oldest);
  }
  cache4.set(cacheKey, { at: Date.now(), value });
  return value;
};
var getMapConfig = async () => {
  const key = process.env.GOOGLE_MAPS_BROWSER_KEY || "";
  if (!key) return { googleMapsKey: null };
  try {
    await reserveMapboxCall("google_maps_load", "google_maps_load_daily_cap", 300);
  } catch {
    return { googleMapsKey: null };
  }
  return { googleMapsKey: key };
};

// server/routes/geo.routes.ts
var router6 = (0, import_express6.Router)();
router6.use(requireSession);
router6.use((0, import_express_rate_limit3.default)({
  windowMs: 60 * 1e3,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Demasiadas b\xFAsquedas. Espera un momento." }
}));
var handle5 = (fn) => async (req, res) => {
  try {
    res.json({ success: true, ...await fn(req) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[GEO] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router6.get("/search", handle5(async (req) => ({ results: await searchAddress(req.query.q) })));
router6.get("/reverse", handle5(async (req) => ({ place: await reverseGeocode(req.query.lat, req.query.lng) })));
router6.get("/autocomplete", handle5(async (req) => ({
  suggestions: await autocompleteAddress(req.query.q, req.query.sessionToken)
})));
router6.get("/details", handle5(async (req) => ({
  place: await getPlaceDetails(req.query.placeId, req.query.sessionToken)
})));
router6.get("/route", handle5(async (req) => ({
  route: await getDrivingRoute(req.query.originLat, req.query.originLng, req.query.destLat, req.query.destLng)
})));
router6.get("/route-preview", handle5(async (req) => ({
  route: await getRoutePreview(req.query.originLat, req.query.originLng, req.query.destLat, req.query.destLng)
})));
router6.get("/map-config", handle5(async () => getMapConfig()));
var geo_routes_default = router6;

// server/routes/restaurants.routes.ts
var import_express7 = require("express");

// server/services/restaurant.service.ts
var import_crypto13 = __toESM(require("crypto"), 1);
var toNum2 = (v) => Number(v);
var toIso11 = (v) => v instanceof Date ? v.toISOString() : String(v);
var cleanText6 = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : void 0;
var toRestaurantView = (r) => ({
  id: String(r.id),
  ownerUserId: String(r.owner_user_id),
  name: String(r.name),
  phone: r.phone ?? null,
  address: String(r.address),
  lat: toNum2(r.lat),
  lng: toNum2(r.lng),
  city: r.city ?? null,
  photoUrl: r.photo_url ?? null,
  isOpen: Boolean(r.is_open),
  isActive: Boolean(r.is_active),
  createdAt: toIso11(r.created_at)
});
var toMenuItemView = (r) => ({
  id: String(r.id),
  name: String(r.name),
  description: r.description ?? null,
  price: toNum2(r.price),
  photoUrl: r.photo_url ?? null,
  isAvailable: Boolean(r.is_available),
  sortOrder: Number(r.sort_order)
});
var RestaurantService = class {
  /** Crea el restaurante del usuario (uno por dueño en esta primera versión). */
  static async create(input) {
    const name = cleanText6(input.name, 150);
    const address = cleanText6(input.address, 255);
    if (!name) throw new HttpError(400, "Falta el nombre del restaurante.");
    if (!address) throw new HttpError(400, "Falta la direcci\xF3n del restaurante.");
    if (!Number.isFinite(input.lat) || !Number.isFinite(input.lng)) throw new HttpError(400, "Ubicaci\xF3n inv\xE1lida.");
    const pool2 = getPool();
    const [existing] = await pool2.query(
      "SELECT id FROM restaurants WHERE owner_user_id = ? AND is_active = 1 LIMIT 1",
      [input.ownerUserId]
    );
    if (existing[0]) throw new HttpError(409, "Ya tienes un restaurante publicado.");
    const id = import_crypto13.default.randomUUID();
    await pool2.execute(
      `INSERT INTO restaurants (id, owner_user_id, name, phone, address, lat, lng, city, photo_url, is_open, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
      [
        id,
        input.ownerUserId,
        name,
        cleanText6(input.phone, 20) ?? null,
        address,
        input.lat,
        input.lng,
        cleanText6(input.city, 80) ?? null,
        cleanText6(input.photoUrl, 255) ?? null
      ]
    );
    return this.getOwned(id, input.ownerUserId);
  }
  static async getOwned(restaurantId, ownerUserId) {
    const [rows] = await getPool().query(
      "SELECT * FROM restaurants WHERE id = ? AND owner_user_id = ?",
      [restaurantId, ownerUserId]
    );
    if (!rows[0]) throw new HttpError(404, "Restaurante no encontrado.");
    return toRestaurantView(rows[0]);
  }
  static async myRestaurant(ownerUserId) {
    const [rows] = await getPool().query(
      "SELECT * FROM restaurants WHERE owner_user_id = ? AND is_active = 1 LIMIT 1",
      [ownerUserId]
    );
    return rows[0] ? toRestaurantView(rows[0]) : null;
  }
  /** Lista pública de restaurantes abiertos (para que el cliente elija dónde pedir). */
  static async listOpen(city) {
    const pool2 = getPool();
    const [rows] = city ? await pool2.query(
      "SELECT * FROM restaurants WHERE is_active = 1 AND is_open = 1 AND city = ? ORDER BY name LIMIT 100",
      [city]
    ) : await pool2.query(
      "SELECT * FROM restaurants WHERE is_active = 1 AND is_open = 1 ORDER BY name LIMIT 100"
    );
    return rows.map(toRestaurantView);
  }
  static async getPublic(restaurantId) {
    const [rows] = await getPool().query(
      "SELECT * FROM restaurants WHERE id = ? AND is_active = 1",
      [restaurantId]
    );
    if (!rows[0]) throw new HttpError(404, "Restaurante no encontrado.");
    return toRestaurantView(rows[0]);
  }
  static async setOpen(restaurantId, ownerUserId, isOpen) {
    await this.getOwned(restaurantId, ownerUserId);
    await getPool().execute("UPDATE restaurants SET is_open = ? WHERE id = ?", [isOpen ? 1 : 0, restaurantId]);
    return this.getOwned(restaurantId, ownerUserId);
  }
  // ---- Menú ----
  static async listMenuPublic(restaurantId) {
    const [rows] = await getPool().query(
      "SELECT * FROM menu_items WHERE restaurant_id = ? AND is_available = 1 ORDER BY sort_order, name",
      [restaurantId]
    );
    return rows.map(toMenuItemView);
  }
  static async listMenuOwner(restaurantId, ownerUserId) {
    await this.getOwned(restaurantId, ownerUserId);
    const [rows] = await getPool().query(
      "SELECT * FROM menu_items WHERE restaurant_id = ? ORDER BY sort_order, name",
      [restaurantId]
    );
    return rows.map(toMenuItemView);
  }
  static async addMenuItem(restaurantId, ownerUserId, input) {
    await this.getOwned(restaurantId, ownerUserId);
    const name = cleanText6(input.name, 150);
    if (!name) throw new HttpError(400, "Falta el nombre del plato.");
    const price = Number(input.price);
    if (!Number.isFinite(price) || price <= 0) throw new HttpError(400, "Precio inv\xE1lido.");
    const id = import_crypto13.default.randomUUID();
    await getPool().execute(
      `INSERT INTO menu_items (id, restaurant_id, name, description, price, photo_url, is_available, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        restaurantId,
        name,
        cleanText6(input.description, 300) ?? null,
        price.toFixed(2),
        cleanText6(input.photoUrl, 255) ?? null,
        input.isAvailable === false ? 0 : 1,
        input.sortOrder ?? 0
      ]
    );
    const [rows] = await getPool().query("SELECT * FROM menu_items WHERE id = ?", [id]);
    return toMenuItemView(rows[0]);
  }
  static async updateMenuItem(restaurantId, ownerUserId, itemId, input) {
    await this.getOwned(restaurantId, ownerUserId);
    const [rows] = await getPool().query(
      "SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ?",
      [itemId, restaurantId]
    );
    if (!rows[0]) throw new HttpError(404, "Plato no encontrado.");
    const sets = [];
    const vals = [];
    if (input.name !== void 0) {
      sets.push("name = ?");
      vals.push(cleanText6(input.name, 150) || rows[0].name);
    }
    if (input.description !== void 0) {
      sets.push("description = ?");
      vals.push(cleanText6(input.description, 300) ?? null);
    }
    if (input.price !== void 0) {
      const price = Number(input.price);
      if (!Number.isFinite(price) || price <= 0) throw new HttpError(400, "Precio inv\xE1lido.");
      sets.push("price = ?");
      vals.push(price.toFixed(2));
    }
    if (input.photoUrl !== void 0) {
      sets.push("photo_url = ?");
      vals.push(cleanText6(input.photoUrl, 255) ?? null);
    }
    if (input.isAvailable !== void 0) {
      sets.push("is_available = ?");
      vals.push(input.isAvailable ? 1 : 0);
    }
    if (input.sortOrder !== void 0) {
      sets.push("sort_order = ?");
      vals.push(input.sortOrder);
    }
    if (sets.length) {
      await getPool().execute(`UPDATE menu_items SET ${sets.join(", ")} WHERE id = ?`, [...vals, itemId]);
    }
    const [updated] = await getPool().query("SELECT * FROM menu_items WHERE id = ?", [itemId]);
    return toMenuItemView(updated[0]);
  }
  /**
   * Verifica que los platos pedidos existan, estén disponibles y pertenezcan al restaurante,
   * y devuelve sus precios actuales del servidor (el cliente nunca fija el precio).
   */
  static async priceOrderItems(restaurantId, items) {
    if (!Array.isArray(items) || items.length === 0) throw new HttpError(400, "El pedido no tiene platos.");
    const restaurant = await this.getPublic(restaurantId);
    if (!restaurant.isOpen) throw new HttpError(409, "El restaurante est\xE1 cerrado ahora.");
    const [rows] = await getPool().query(
      "SELECT * FROM menu_items WHERE restaurant_id = ? AND is_available = 1",
      [restaurantId]
    );
    const byId = new Map(rows.map((r) => [String(r.id), r]));
    let subtotal = 0;
    const priced = items.map((it) => {
      const qty = Math.trunc(Number(it.quantity));
      if (!Number.isFinite(qty) || qty < 1 || qty > 50) throw new HttpError(400, "Cantidad inv\xE1lida.");
      const row = byId.get(String(it.menuItemId));
      if (!row) throw new HttpError(409, "Un plato del pedido ya no est\xE1 disponible. Actualiza el men\xFA.");
      const price = toNum2(row.price);
      subtotal += price * qty;
      return { menuItemId: String(row.id), name: String(row.name), price, quantity: qty };
    });
    return { restaurant, priced, subtotal: Math.round(subtotal * 100) / 100 };
  }
};

// server/routes/restaurants.routes.ts
var router7 = (0, import_express7.Router)();
router7.use(requireSession);
var uid4 = (req) => req.session?.sub || "";
var handle6 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[RESTAURANTS] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router7.get("/", handle6(async (req) => ({
  restaurants: await RestaurantService.listOpen(typeof req.query.city === "string" ? req.query.city : void 0)
})));
router7.get("/:id/menu", handle6(async (req) => ({ menu: await RestaurantService.listMenuPublic(req.params.id) })));
router7.post("/:id/orders", handle6(async (req) => {
  const restaurantId = req.params.id;
  const { restaurant, priced, subtotal } = await RestaurantService.priceOrderItems(restaurantId, req.body?.items);
  const r = await RideService.requestRide({
    quote: req.body?.quote,
    passengerId: uid4(req),
    paymentMethod: req.body?.paymentMethod,
    idempotencyKey: req.body?.idempotencyKey,
    orderType: "FOOD",
    restaurantId,
    food: {
      restaurantId,
      restaurantName: restaurant.name,
      items: priced,
      subtotal,
      notes: typeof req.body?.notes === "string" ? req.body.notes.slice(0, 300) : void 0
    }
  });
  return { ride: r.ride, otpCode: r.otpCode, idempotent: r.idempotent, subtotal };
}, 201));
router7.get("/mine", handle6(async (req) => ({ restaurant: await RestaurantService.myRestaurant(uid4(req)) })));
router7.post("/mine", handle6(async (req) => ({
  restaurant: await RestaurantService.create({
    ownerUserId: uid4(req),
    name: req.body?.name,
    address: req.body?.address,
    lat: Number(req.body?.lat),
    lng: Number(req.body?.lng),
    city: req.body?.city,
    phone: req.body?.phone,
    photoUrl: req.body?.photoUrl
  })
}), 201));
router7.patch("/:id/open", handle6(async (req) => ({
  restaurant: await RestaurantService.setOpen(req.params.id, uid4(req), Boolean(req.body?.isOpen))
})));
router7.get("/:id/menu/mine", handle6(async (req) => ({
  menu: await RestaurantService.listMenuOwner(req.params.id, uid4(req))
})));
router7.post("/:id/menu", handle6(async (req) => ({
  item: await RestaurantService.addMenuItem(req.params.id, uid4(req), {
    name: req.body?.name,
    description: req.body?.description,
    price: req.body?.price,
    photoUrl: req.body?.photoUrl,
    isAvailable: req.body?.isAvailable,
    sortOrder: req.body?.sortOrder
  })
}), 201));
router7.patch("/:id/menu/:itemId", handle6(async (req) => ({
  item: await RestaurantService.updateMenuItem(req.params.id, uid4(req), req.params.itemId, {
    name: req.body?.name,
    description: req.body?.description,
    price: req.body?.price,
    photoUrl: req.body?.photoUrl,
    isAvailable: req.body?.isAvailable,
    sortOrder: req.body?.sortOrder
  })
})));
var restaurants_routes_default = router7;

// server/routes/admin.routes.ts
var import_express8 = require("express");

// server/services/destination-change.service.ts
var import_crypto14 = __toESM(require("crypto"), 1);
var ACTIVE_STATUSES = ["DRIVER_ASSIGNED", "DRIVER_ARRIVING", "WAITING_FOR_OTP", "IN_PROGRESS"];
var toIso12 = (v) => v instanceof Date ? v.toISOString() : String(v ?? "");
var cleanText7 = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : void 0;
var toView9 = (r) => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  requestedBy: String(r.requested_by),
  requesterRole: r.requester_role,
  originalDestination: { address: String(r.original_destination_address), lat: Number(r.original_destination_lat), lng: Number(r.original_destination_lng) },
  newDestination: { address: String(r.new_destination_address), lat: Number(r.new_destination_lat), lng: Number(r.new_destination_lng) },
  newDistanceKm: r.new_distance_km !== null ? Number(r.new_distance_km) : null,
  newPrice: r.new_price !== null ? Number(r.new_price) : null,
  passengerAccepted: r.passenger_accepted === null ? null : Boolean(r.passenger_accepted),
  driverAccepted: r.driver_accepted === null ? null : Boolean(r.driver_accepted),
  status: r.status,
  createdAt: toIso12(r.created_at)
});
var event2 = async (conn, rideId, actorRole, actorId, action) => {
  await conn.execute("INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)", [rideId, actorRole, actorId, action, "OK"]);
};
var DestinationChangeService = class {
  static async request(rideId, userId, newAddress, newLat, newLng) {
    const addr = cleanText7(newAddress, 255);
    const lat = Number(newLat);
    const lng = Number(newLng);
    if (!addr) throw new HttpError(400, "Escribe la nueva direcci\xF3n de destino.");
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      throw new HttpError(400, "Ubicaci\xF3n del nuevo destino inv\xE1lida.");
    }
    const notices = [];
    const view = await withTransaction(async (conn) => {
      notices.length = 0;
      const [rows] = await conn.query("SELECT * FROM rides WHERE id = ? FOR UPDATE", [rideId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, "Pedido no encontrado.");
      const isPassenger = r.passenger_id === userId;
      const isDriver = r.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, "No puedes cambiar el destino de este pedido.");
      if (!ACTIVE_STATUSES.includes(String(r.status))) throw new HttpError(400, "Este pedido ya no admite cambios de destino.");
      const [existing] = await conn.query(
        `SELECT id FROM destination_change_requests WHERE ride_id = ? AND status = 'PENDING' FOR UPDATE`,
        [rideId]
      );
      if (existing[0]) throw new HttpError(409, "Ya hay una solicitud de cambio de destino pendiente para este pedido.");
      const distanceKm = Number(getGeodesicDistance(Number(r.origin_lat), Number(r.origin_lng), lat, lng).toFixed(3));
      const newPrice = Number((calculateNormalFare(distanceKm) * Number(r.multiplier || 1)).toFixed(2));
      const id = import_crypto14.default.randomUUID();
      const requesterRole = isPassenger ? "SOLICITANTE" : "MOTORIZADO";
      await conn.execute(
        `INSERT INTO destination_change_requests (
           id, ride_id, requested_by, requester_role,
           original_destination_address, original_destination_lat, original_destination_lng,
           new_destination_address, new_destination_lat, new_destination_lng,
           new_distance_km, new_price, passenger_accepted, driver_accepted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          rideId,
          userId,
          requesterRole,
          r.destination_address,
          r.destination_lat,
          r.destination_lng,
          addr,
          lat,
          lng,
          distanceKm,
          newPrice,
          isPassenger ? 1 : null,
          isDriver ? 1 : null
        ]
      );
      await event2(conn, rideId, requesterRole, userId, "DESTINATION_CHANGE_REQUESTED");
      notices.push({ userId: String(r.passenger_id), event: { type: "destination_change", rideId } });
      if (r.driver_id) notices.push({ userId: String(r.driver_id), event: { type: "destination_change", rideId } });
      const [r2] = await conn.query("SELECT * FROM destination_change_requests WHERE id = ?", [id]);
      return toView9(r2[0]);
    });
    notify(notices);
    return view;
  }
  /** La otra parte acepta o rechaza. Si ambas aceptan, se aplica al pedido de inmediato. */
  static async respond(requestId, userId, accept) {
    const notices = [];
    const view = await withTransaction(async (conn) => {
      notices.length = 0;
      const [rows] = await conn.query("SELECT * FROM destination_change_requests WHERE id = ? FOR UPDATE", [requestId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, "Solicitud no encontrada.");
      if (row.status !== "PENDING") throw new HttpError(409, "Esta solicitud ya fue resuelta.");
      const [rideRows] = await conn.query("SELECT passenger_id, driver_id, status FROM rides WHERE id = ? FOR UPDATE", [row.ride_id]);
      const r = rideRows[0];
      if (!r) throw new HttpError(404, "Pedido no encontrado.");
      const isPassenger = r.passenger_id === userId;
      const isDriver = r.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, "No puedes responder esta solicitud.");
      if (isPassenger && row.passenger_accepted !== null) throw new HttpError(409, "Ya respondiste esta solicitud.");
      if (isDriver && row.driver_accepted !== null) throw new HttpError(409, "Ya respondiste esta solicitud.");
      const passengerAccepted = isPassenger ? accept : row.passenger_accepted !== null ? Boolean(row.passenger_accepted) : null;
      const driverAccepted = isDriver ? accept : row.driver_accepted !== null ? Boolean(row.driver_accepted) : null;
      if (!accept) {
        await conn.execute(`UPDATE destination_change_requests SET status = 'REJECTED_ESCALATED', resolved_at = NOW(3) WHERE id = ?`, [requestId]);
        await event2(conn, String(row.ride_id), isPassenger ? "SOLICITANTE" : "MOTORIZADO", userId, "DESTINATION_CHANGE_REJECTED_ESCALATED");
      } else if (passengerAccepted && driverAccepted) {
        await conn.execute(
          `UPDATE rides SET destination_address = ?, destination_lat = ?, destination_lng = ?, distance_km = ?, protected_price = ? WHERE id = ?`,
          [row.new_destination_address, row.new_destination_lat, row.new_destination_lng, row.new_distance_km, row.new_price, row.ride_id]
        );
        await conn.execute(
          `UPDATE destination_change_requests SET passenger_accepted = ?, driver_accepted = ?, status = 'APPLIED', resolved_at = NOW(3) WHERE id = ?`,
          [passengerAccepted ? 1 : 0, driverAccepted ? 1 : 0, requestId]
        );
        await event2(conn, String(row.ride_id), isPassenger ? "SOLICITANTE" : "MOTORIZADO", userId, "DESTINATION_CHANGE_APPLIED");
        notices.push({ userId: String(r.passenger_id), event: { type: "ride", rideId: String(row.ride_id), status: String(r.status) } });
        if (r.driver_id) notices.push({ userId: String(r.driver_id), event: { type: "ride", rideId: String(row.ride_id), status: String(r.status) } });
      } else {
        await conn.execute(
          `UPDATE destination_change_requests SET passenger_accepted = ?, driver_accepted = ? WHERE id = ?`,
          [passengerAccepted === null ? null : passengerAccepted ? 1 : 0, driverAccepted === null ? null : driverAccepted ? 1 : 0, requestId]
        );
      }
      notices.push({ userId: String(r.passenger_id), event: { type: "destination_change", rideId: String(row.ride_id) } });
      if (r.driver_id) notices.push({ userId: String(r.driver_id), event: { type: "destination_change", rideId: String(row.ride_id) } });
      const [r2] = await conn.query("SELECT * FROM destination_change_requests WHERE id = ?", [requestId]);
      return toView9(r2[0]);
    });
    notify(notices);
    return view;
  }
  static async getPendingForRide(rideId, userId, isAdmin5 = false) {
    const pool2 = getPool();
    const [rideRows] = await pool2.query("SELECT passenger_id, driver_id FROM rides WHERE id = ?", [rideId]);
    const r = rideRows[0];
    if (!r) throw new HttpError(404, "Pedido no encontrado.");
    if (!isAdmin5 && r.passenger_id !== userId && r.driver_id !== userId) throw new HttpError(403, "No tienes acceso a este pedido.");
    const [rows] = await pool2.query(
      `SELECT * FROM destination_change_requests WHERE ride_id = ? ORDER BY created_at DESC LIMIT 1`,
      [rideId]
    );
    return rows[0] ? toView9(rows[0]) : null;
  }
  static async listEscalated() {
    const [rows] = await getPool().query(
      `SELECT * FROM destination_change_requests WHERE status = 'REJECTED_ESCALATED' ORDER BY created_at ASC`
    );
    return rows.map(toView9);
  }
  static async resolveEscalated(requestId, adminId, note) {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM destination_change_requests WHERE id = ? FOR UPDATE", [requestId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, "Solicitud no encontrada.");
      if (row.status !== "REJECTED_ESCALATED") throw new HttpError(409, "Esta solicitud no est\xE1 escalada a soporte.");
      await conn.execute(
        `UPDATE destination_change_requests SET status = 'CANCELLED', resolved_by = ?, resolution_note = ?, resolved_at = NOW(3) WHERE id = ?`,
        [adminId, cleanText7(note, 500) ?? null, requestId]
      );
      await conn.execute(
        "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
        [adminId, "ADMIN", "DESTINATION_CHANGE_RESOLVED", "destination_change", requestId, JSON.stringify({ rideId: row.ride_id })]
      );
      const [r2] = await conn.query("SELECT * FROM destination_change_requests WHERE id = ?", [requestId]);
      return toView9(r2[0]);
    });
  }
};

// server/services/dispute.service.ts
var import_crypto16 = __toESM(require("crypto"), 1);

// server/services/driver-safety.service.ts
var import_crypto15 = __toESM(require("crypto"), 1);
var CATEGORIES = ["CONDUCTA_INAPROPIADA", "MANEJO_TEMERARIO", "ALTERACION_PEDIDO", "AGRESION", "FRAUDE", "OTRO"];
var MAX_INITIAL_HOURS = 24;
var MAX_TOTAL_HOURS = 48;
var toIso13 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var cleanText8 = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : void 0;
var toIncidentView = (r) => ({
  id: String(r.id),
  driverId: String(r.driver_id),
  rideId: r.ride_id ?? null,
  reportedBy: String(r.reported_by),
  reporterRole: r.reporter_role,
  category: r.category,
  description: String(r.description),
  status: r.status,
  driverResponse: r.driver_response ?? null,
  driverRespondedAt: toIso13(r.driver_responded_at),
  decidedBy: r.decided_by ?? null,
  decidedAt: toIso13(r.decided_at),
  decisionNote: r.decision_note ?? null,
  createdAt: toIso13(r.created_at) || ""
});
var toRestrictionView = (r) => ({
  id: String(r.id),
  driverId: String(r.driver_id),
  incidentId: r.incident_id ?? null,
  reason: String(r.reason),
  appliedBy: String(r.applied_by),
  startsAt: toIso13(r.starts_at) || "",
  endsAt: toIso13(r.ends_at) || "",
  extended: Boolean(r.extended),
  liftedAt: toIso13(r.lifted_at),
  active: !r.lifted_at && new Date(r.ends_at).getTime() > Date.now(),
  createdAt: toIso13(r.created_at) || ""
});
var adminAudit4 = async (conn, adminId, action, targetId, details) => {
  await conn.execute(
    "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
    [adminId, "ADMIN", action, "driver_safety", targetId, JSON.stringify(details)]
  );
};
var FREEZING_DISPUTE_CATEGORIES = ["PRODUCTO", "SEGURIDAD"];
var FREEZING_INCIDENT_CATEGORIES = ["ALTERACION_PEDIDO", "FRAUDE"];
var freezeDriverForClaim = async (exec, driverId, source, refId, reporterId) => {
  await exec.execute(`UPDATE driver_profiles SET status = 'SUSPENDED' WHERE user_id = ? AND status = 'APPROVED'`, [driverId]);
  await exec.execute(`UPDATE drivers_online SET status = 'OFFLINE' WHERE driver_id = ? AND status = 'AVAILABLE'`, [driverId]);
  await exec.execute(
    "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
    [reporterId, "SOLICITANTE", "DRIVER_FROZEN_BY_CLAIM", "driver_safety", driverId, JSON.stringify({ source, refId })]
  );
};
var DriverSafetyService = class _DriverSafetyService {
  /** Denuncia formal. El cliente solo puede denunciar sobre un pedido suyo con ese motorizado. */
  static async fileIncident(reporterId, reporterRole, driverId, category, description, rideId) {
    if (!CATEGORIES.includes(category)) throw new HttpError(400, "Categor\xEDa de incidencia inv\xE1lida.");
    const desc = cleanText8(description, 1e3);
    if (!desc) throw new HttpError(400, "Describe lo ocurrido.");
    const pool2 = getPool();
    if (rideId) {
      const [rows2] = await pool2.query("SELECT passenger_id, driver_id FROM rides WHERE id = ?", [rideId]);
      const ride = rows2[0];
      if (!ride) throw new HttpError(404, "Pedido no encontrado.");
      if (reporterRole === "SOLICITANTE" && ride.passenger_id !== reporterId) throw new HttpError(403, "No puedes denunciar sobre un pedido que no es tuyo.");
      if (String(ride.driver_id) !== driverId) throw new HttpError(400, "Ese motorizado no corresponde a ese pedido.");
    }
    const [drv] = await pool2.query("SELECT user_id FROM driver_profiles WHERE user_id = ?", [driverId]);
    if (!drv[0]) throw new HttpError(404, "Motorizado no encontrado.");
    const id = import_crypto15.default.randomUUID();
    await pool2.execute(
      `INSERT INTO driver_safety_incidents (id, driver_id, ride_id, reported_by, reporter_role, category, description)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, driverId, rideId ?? null, reporterId, reporterRole, category, desc]
    );
    if (reporterRole === "SOLICITANTE" && FREEZING_INCIDENT_CATEGORIES.includes(String(category))) {
      await freezeDriverForClaim(pool2, driverId, "INCIDENT", id, reporterId);
    }
    const [rows] = await pool2.query("SELECT * FROM driver_safety_incidents WHERE id = ?", [id]);
    return toIncidentView(rows[0]);
  }
  /** Historial de seguridad del motorizado (todas sus denuncias, cualquier estado). */
  static async listForDriver(driverId) {
    const [rows] = await getPool().query(
      "SELECT * FROM driver_safety_incidents WHERE driver_id = ? ORDER BY created_at DESC",
      [driverId]
    );
    return rows.map(toIncidentView);
  }
  static async list(status) {
    const pool2 = getPool();
    const [rows] = status ? await pool2.query("SELECT * FROM driver_safety_incidents WHERE status = ? ORDER BY created_at ASC", [status]) : await pool2.query(`SELECT * FROM driver_safety_incidents ORDER BY FIELD(status,'PENDING','UNDER_REVIEW','CONFIRMED','DISMISSED','FALSE_REPORT'), created_at ASC`);
    return rows.map(toIncidentView);
  }
  /** Derecho de respuesta del afectado: una sola vez, mientras no haya decisión. */
  static async respond(incidentId, driverId, response) {
    const text = cleanText8(response, 1e3);
    if (!text) throw new HttpError(400, "Escribe tu respuesta.");
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM driver_safety_incidents WHERE id = ? FOR UPDATE", [incidentId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, "Denuncia no encontrada.");
      if (r.driver_id !== driverId) throw new HttpError(403, "Esta denuncia no es sobre ti.");
      if (r.driver_response) throw new HttpError(409, "Ya enviaste tu respuesta.");
      if (!["PENDING", "UNDER_REVIEW"].includes(String(r.status))) throw new HttpError(400, "Esta denuncia ya fue resuelta.");
      await conn.execute("UPDATE driver_safety_incidents SET driver_response = ?, driver_responded_at = NOW(3), status = 'UNDER_REVIEW' WHERE id = ?", [text, incidentId]);
      const [r2] = await conn.query("SELECT * FROM driver_safety_incidents WHERE id = ?", [incidentId]);
      return toIncidentView(r2[0]);
    });
  }
  /**
   * Decisión humana de un admin. Puede, opcionalmente, aplicar una restricción
   * temporal o confirmar una suspensión grave — nunca pasa nada automático.
   */
  static async decide(incidentId, adminId, decision, note, action) {
    if (!["CONFIRMED", "DISMISSED", "FALSE_REPORT"].includes(decision)) throw new HttpError(400, "Decisi\xF3n inv\xE1lida.");
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM driver_safety_incidents WHERE id = ? FOR UPDATE", [incidentId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, "Denuncia no encontrada.");
      if (["CONFIRMED", "DISMISSED", "FALSE_REPORT"].includes(String(r.status))) throw new HttpError(409, "Esta denuncia ya fue resuelta.");
      await conn.execute(
        "UPDATE driver_safety_incidents SET status = ?, decided_by = ?, decided_at = NOW(3), decision_note = ? WHERE id = ?",
        [decision, adminId, cleanText8(note, 500) ?? null, incidentId]
      );
      await adminAudit4(conn, adminId, `SAFETY_INCIDENT_${decision}`, incidentId, { driverId: r.driver_id });
      if (decision === "CONFIRMED" && action?.type === "RESTRICTION") {
        await _DriverSafetyService._applyRestrictionTx(conn, String(r.driver_id), adminId, action.hours, "Decisi\xF3n sobre denuncia", incidentId);
      } else if (decision === "CONFIRMED" && action?.type === "SUSPENSION") {
        await conn.execute(`UPDATE driver_profiles SET status = 'SUSPENDED' WHERE user_id = ?`, [r.driver_id]);
        await adminAudit4(conn, adminId, "DRIVER_SUSPENDED", String(r.driver_id), { incidentId });
      }
      const [r2] = await conn.query("SELECT * FROM driver_safety_incidents WHERE id = ?", [incidentId]);
      return toIncidentView(r2[0]);
    });
  }
  static async _applyRestrictionTx(conn, driverId, adminId, hours, reason, incidentId) {
    const h = Math.min(Math.max(1, Math.round(hours)), MAX_INITIAL_HOURS);
    const [active] = await conn.query(
      `SELECT id FROM driver_restrictions WHERE driver_id = ? AND lifted_at IS NULL AND ends_at > NOW(3) FOR UPDATE`,
      [driverId]
    );
    if (active[0]) throw new HttpError(409, "El motorizado ya tiene una restricci\xF3n activa; exti\xE9ndela en vez de crear otra.");
    const id = import_crypto15.default.randomUUID();
    await conn.execute(
      `INSERT INTO driver_restrictions (id, driver_id, incident_id, reason, applied_by, ends_at)
       VALUES (?, ?, ?, ?, ?, NOW(3) + INTERVAL ? HOUR)`,
      [id, driverId, incidentId ?? null, reason.slice(0, 500), adminId, h]
    );
    await conn.execute(`UPDATE driver_profiles SET suspended_until = NOW(3) + INTERVAL ? HOUR WHERE user_id = ?`, [h, driverId]);
  }
  /** Restricción preventiva directa (sin pasar por una denuncia), máx. 24h. */
  static async applyRestriction(driverId, adminId, hours, reason) {
    const h = Number(hours);
    if (!Number.isFinite(h) || h <= 0) throw new HttpError(400, "Indica cu\xE1ntas horas (m\xE1ximo 24).");
    const r = cleanText8(reason, 500);
    if (!r) throw new HttpError(400, "Escribe el motivo de la restricci\xF3n.");
    return withTransaction(async (conn) => {
      const [drv] = await conn.query("SELECT user_id FROM driver_profiles WHERE user_id = ? FOR UPDATE", [driverId]);
      if (!drv[0]) throw new HttpError(404, "Motorizado no encontrado.");
      await _DriverSafetyService._applyRestrictionTx(conn, driverId, adminId, h, r);
      await adminAudit4(conn, adminId, "DRIVER_RESTRICTED", driverId, { hours: Math.min(h, MAX_INITIAL_HOURS), reason: r });
      const [rows] = await conn.query(
        "SELECT * FROM driver_restrictions WHERE driver_id = ? ORDER BY created_at DESC LIMIT 1",
        [driverId]
      );
      return toRestrictionView(rows[0]);
    });
  }
  /** Extensión excepcional, autorizada por otro admin ("supervisor"), hasta el tope de 48h totales. Una sola vez. */
  static async extendRestriction(restrictionId, supervisorId, extraHours, reason) {
    const extra = Number(extraHours);
    if (!Number.isFinite(extra) || extra <= 0) throw new HttpError(400, "Indica cu\xE1ntas horas adicionales.");
    const r = cleanText8(reason, 500);
    if (!r) throw new HttpError(400, "Escribe el motivo de la extensi\xF3n.");
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM driver_restrictions WHERE id = ? FOR UPDATE", [restrictionId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, "Restricci\xF3n no encontrada.");
      if (row.lifted_at || new Date(row.ends_at).getTime() <= Date.now()) throw new HttpError(400, "Esta restricci\xF3n ya no est\xE1 activa.");
      if (row.extended) throw new HttpError(409, "Esta restricci\xF3n ya tuvo su \xFAnica extensi\xF3n posible.");
      const totalHours = (new Date(row.ends_at).getTime() - new Date(row.starts_at).getTime()) / 36e5;
      const cappedExtra = Math.min(extra, MAX_TOTAL_HOURS - totalHours);
      if (cappedExtra <= 0) throw new HttpError(400, `No se puede extender: el tope total es de ${MAX_TOTAL_HOURS}h desde el inicio.`);
      await conn.execute(
        `UPDATE driver_restrictions SET ends_at = ends_at + INTERVAL ? HOUR, extended = 1, extended_by = ?, extension_reason = ?, extended_at = NOW(3) WHERE id = ?`,
        [cappedExtra, supervisorId, r, restrictionId]
      );
      await conn.execute(`UPDATE driver_profiles SET suspended_until = suspended_until + INTERVAL ? HOUR WHERE user_id = ?`, [cappedExtra, row.driver_id]);
      await adminAudit4(conn, supervisorId, "DRIVER_RESTRICTION_EXTENDED", restrictionId, { extraHours: cappedExtra, reason: r });
      const [r2] = await conn.query("SELECT * FROM driver_restrictions WHERE id = ?", [restrictionId]);
      return toRestrictionView(r2[0]);
    });
  }
  static async liftRestriction(restrictionId, adminId) {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM driver_restrictions WHERE id = ? FOR UPDATE", [restrictionId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, "Restricci\xF3n no encontrada.");
      if (row.lifted_at) throw new HttpError(409, "Esta restricci\xF3n ya estaba levantada.");
      await conn.execute(`UPDATE driver_restrictions SET lifted_by = ?, lifted_at = NOW(3), ends_at = NOW(3) WHERE id = ?`, [adminId, restrictionId]);
      await conn.execute(`UPDATE driver_profiles SET suspended_until = NULL WHERE user_id = ? AND suspended_until > NOW(3)`, [row.driver_id]);
      await adminAudit4(conn, adminId, "DRIVER_RESTRICTION_LIFTED", restrictionId, { driverId: row.driver_id });
      const [r2] = await conn.query("SELECT * FROM driver_restrictions WHERE id = ?", [restrictionId]);
      return toRestrictionView(r2[0]);
    });
  }
  static async listRestrictions(driverId) {
    const [rows] = await getPool().query(
      "SELECT * FROM driver_restrictions WHERE driver_id = ? ORDER BY created_at DESC",
      [driverId]
    );
    return rows.map(toRestrictionView);
  }
  /**
   * Reportes "el conductor me pidió cancelar" (SOS pasajero en TAXI, Fase 2) y
   * puntos de conducta actuales (100 - 20 por cada reporte, piso 0).
   */
  static async pressuredCancelReports(driverId) {
    const pool2 = getPool();
    const [prof] = await pool2.query("SELECT conduct_points FROM driver_profiles WHERE user_id = ?", [driverId]);
    const [rows] = await pool2.query(
      "SELECT id, ride_id, reported_by, created_at FROM driver_pressured_cancel_reports WHERE driver_id = ? ORDER BY created_at DESC",
      [driverId]
    );
    return {
      conductPoints: prof[0] ? Number(prof[0].conduct_points) : 100,
      reports: rows.map((r) => ({
        id: String(r.id),
        rideId: r.ride_id ? String(r.ride_id) : null,
        reportedBy: String(r.reported_by),
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at)
      }))
    };
  }
  /** Suspensión por falta grave confirmada (distinta de la restricción temporal: no expira sola). */
  static async suspend(driverId, adminId, reason) {
    const r = cleanText8(reason, 500);
    if (!r) throw new HttpError(400, "Escribe el motivo de la suspensi\xF3n.");
    const pool2 = getPool();
    const [res] = await pool2.execute(`UPDATE driver_profiles SET status = 'SUSPENDED' WHERE user_id = ?`, [driverId]);
    if (res.affectedRows === 0) throw new HttpError(404, "Motorizado no encontrado.");
    await pool2.execute(
      "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
      [adminId, "ADMIN", "DRIVER_SUSPENDED", "driver_safety", driverId, JSON.stringify({ reason: r })]
    );
  }
  static async liftSuspension(driverId, adminId) {
    const pool2 = getPool();
    const [res] = await pool2.execute(`UPDATE driver_profiles SET status = 'APPROVED' WHERE user_id = ? AND status = 'SUSPENDED'`, [driverId]);
    if (res.affectedRows === 0) throw new HttpError(409, "Este motorizado no est\xE1 suspendido.");
    await pool2.execute(
      "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
      [adminId, "ADMIN", "DRIVER_SUSPENSION_LIFTED", "driver_safety", driverId, JSON.stringify({})]
    );
  }
  /** Expulsión definitiva — distinta de la suspensión: bloquea la cuenta entera (login incluido), no solo el despacho. */
  static async expel(driverId, adminId, reason) {
    const r = cleanText8(reason, 500);
    if (!r) throw new HttpError(400, "Escribe el motivo de la expulsi\xF3n.");
    const pool2 = getPool();
    const [res] = await pool2.execute(`UPDATE users SET is_blocked = 1 WHERE id = ?`, [driverId]);
    if (res.affectedRows === 0) throw new HttpError(404, "Usuario no encontrado.");
    await pool2.execute(
      "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
      [adminId, "ADMIN", "DRIVER_EXPELLED", "driver_safety", driverId, JSON.stringify({ reason: r })]
    );
  }
};

// server/services/dispute.service.ts
var APPEAL_WINDOW_HOURS = 48;
var CATEGORIES2 = ["COBRO", "SERVICIO", "SEGURIDAD", "PRODUCTO", "OTRO"];
var toIso14 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var cleanText9 = (v, max) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : void 0;
var toView10 = (r) => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  filedBy: String(r.filed_by),
  filerRole: r.filer_role,
  category: r.category,
  description: String(r.description),
  proposedAdjustment: r.proposed_adjustment !== null ? Number(r.proposed_adjustment) : null,
  status: r.status,
  decision: r.decision ?? null,
  decidedBy: r.decided_by ?? null,
  decidedAt: toIso14(r.decided_at),
  decisionNotifiedAt: toIso14(r.decision_notified_at),
  createdAt: toIso14(r.created_at) || ""
});
var toAppealView = (r) => ({
  id: String(r.id),
  disputeId: String(r.dispute_id),
  level: r.level,
  filedBy: String(r.filed_by),
  reason: String(r.reason),
  status: r.status,
  decision: r.decision ?? null,
  decidedBy: r.decided_by ?? null,
  decidedAt: toIso14(r.decided_at),
  createdAt: toIso14(r.created_at) || ""
});
var DisputeService = class {
  static async file(rideId, userId, category, description, proposedAdjustment) {
    if (!CATEGORIES2.includes(category)) throw new HttpError(400, "Categor\xEDa de reclamo inv\xE1lida.");
    const desc = cleanText9(description, 1500);
    if (!desc) throw new HttpError(400, "Describe tu reclamo.");
    const adj = proposedAdjustment === void 0 || proposedAdjustment === null || proposedAdjustment === "" ? null : Number(proposedAdjustment);
    if (adj !== null && (!Number.isFinite(adj) || adj < 0)) throw new HttpError(400, "Monto propuesto inv\xE1lido.");
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT passenger_id, driver_id, status FROM rides WHERE id = ?", [rideId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, "Pedido no encontrado.");
      const isPassenger = r.passenger_id === userId;
      const isDriver = r.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, "No puedes reclamar sobre un pedido que no es tuyo.");
      if (!["COMPLETED", "CANCELLED", "ENDED_EARLY"].includes(String(r.status))) throw new HttpError(400, "Solo se puede reclamar sobre un pedido ya terminado.");
      const [existing] = await conn.query(
        `SELECT id FROM disputes WHERE ride_id = ? AND filed_by = ? AND status NOT IN ('CLOSED') LIMIT 1`,
        [rideId, userId]
      );
      if (existing[0]) throw new HttpError(409, "Ya tienes un reclamo abierto sobre este pedido.");
      const id = import_crypto16.default.randomUUID();
      const filerRole = isPassenger ? "SOLICITANTE" : "MOTORIZADO";
      await conn.execute(
        `INSERT INTO disputes (id, ride_id, filed_by, filer_role, category, description, proposed_adjustment) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, rideId, userId, filerRole, category, desc, adj]
      );
      await conn.execute(
        "INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)",
        [rideId, filerRole, userId, "DISPUTE_FILED", "OK"]
      );
      if (isPassenger && r.driver_id && FREEZING_DISPUTE_CATEGORIES.includes(String(category))) {
        await freezeDriverForClaim(conn, String(r.driver_id), "DISPUTE", id, userId);
      }
      const [r2] = await conn.query("SELECT * FROM disputes WHERE id = ?", [id]);
      return toView10(r2[0]);
    });
  }
  static async get(disputeId, userId, isAdmin5) {
    const [rows] = await getPool().query("SELECT * FROM disputes WHERE id = ?", [disputeId]);
    const r = rows[0];
    if (!r) throw new HttpError(404, "Reclamo no encontrado.");
    if (!isAdmin5 && r.filed_by !== userId) throw new HttpError(403, "No tienes acceso a este reclamo.");
    return toView10(r);
  }
  static async listMine(userId) {
    const [rows] = await getPool().query("SELECT * FROM disputes WHERE filed_by = ? ORDER BY created_at DESC", [userId]);
    return rows.map(toView10);
  }
  static async listForAdmin(status) {
    const pool2 = getPool();
    const [rows] = status ? await pool2.query("SELECT * FROM disputes WHERE status = ? ORDER BY created_at ASC", [status]) : await pool2.query(`SELECT * FROM disputes ORDER BY FIELD(status,'OPEN','APPEALED_SUPERVISOR','APPEALED_ADMIN','DECIDED','CLOSED'), created_at ASC`);
    return rows.map(toView10);
  }
  /**
   * Expediente de investigación: solo lectura de lo que ya existe (PIN, GPS,
   * horarios, evidencia). Nunca escribe nada.
   */
  static async investigate(disputeId) {
    const pool2 = getPool();
    const [d] = await pool2.query("SELECT * FROM disputes WHERE id = ?", [disputeId]);
    if (!d[0]) throw new HttpError(404, "Reclamo no encontrado.");
    const rideId = String(d[0].ride_id);
    const [ride] = await pool2.query(
      `SELECT status, otp_verified, delivery_otp_verified, pickup_arrived_at, destination_arrived_at,
              started_at, completed_at, driver_lat, driver_lng, protected_price, cancel_reason
       FROM rides WHERE id = ?`,
      [rideId]
    );
    const [evidence] = await pool2.query("SELECT id, stage, created_at FROM ride_evidence WHERE ride_id = ? ORDER BY created_at ASC", [rideId]);
    const [chatCount] = await pool2.query("SELECT COUNT(*) AS n FROM chat_messages WHERE ride_id = ?", [rideId]);
    const [sosCount] = await pool2.query("SELECT COUNT(*) AS n FROM emergency_events WHERE ride_id = ?", [rideId]);
    const [events] = await pool2.query("SELECT actor_role, action, result, created_at FROM operational_events WHERE ride_id = ? ORDER BY created_at ASC", [rideId]);
    return {
      ride: ride[0] ?? null,
      evidenceCount: evidence.length,
      evidence,
      chatMessageCount: Number(chatCount[0]?.n || 0),
      sosEventCount: Number(sosCount[0]?.n || 0),
      operationalEvents: events
    };
  }
  /** Decisión humana obligatoria de soporte. */
  static async decide(disputeId, adminId, decision) {
    const text = cleanText9(decision, 1e3);
    if (!text) throw new HttpError(400, "Escribe la decisi\xF3n.");
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM disputes WHERE id = ? FOR UPDATE", [disputeId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, "Reclamo no encontrado.");
      if (r.status === "CLOSED") throw new HttpError(409, "Este reclamo ya est\xE1 cerrado.");
      await conn.execute(
        `UPDATE disputes SET status = 'DECIDED', decision = ?, decided_by = ?, decided_at = NOW(3), decision_notified_at = NOW(3) WHERE id = ?`,
        [text, adminId, disputeId]
      );
      await conn.execute(
        "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
        [adminId, "ADMIN", "DISPUTE_DECIDED", "dispute", disputeId, JSON.stringify({ rideId: r.ride_id })]
      );
      const [r2] = await conn.query("SELECT * FROM disputes WHERE id = ?", [disputeId]);
      return toView10(r2[0]);
    });
  }
  /** Apelación de cliente o motorizado, dentro de las 48h desde la última notificación. */
  static async appeal(disputeId, userId, reason) {
    const text = cleanText9(reason, 1e3);
    if (!text) throw new HttpError(400, "Explica por qu\xE9 apelas.");
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM disputes WHERE id = ? FOR UPDATE", [disputeId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, "Reclamo no encontrado.");
      const [rideRows] = await conn.query("SELECT passenger_id, driver_id FROM rides WHERE id = ?", [r.ride_id]);
      const ride = rideRows[0];
      if (!ride || ride.passenger_id !== userId && ride.driver_id !== userId) throw new HttpError(403, "No puedes apelar este reclamo.");
      if (r.status !== "DECIDED") throw new HttpError(400, "Solo se puede apelar un reclamo ya decidido.");
      if (!r.decision_notified_at) throw new HttpError(400, "A\xFAn no se notific\xF3 la decisi\xF3n.");
      const deadline = new Date(r.decision_notified_at).getTime() + APPEAL_WINDOW_HOURS * 36e5;
      if (Date.now() > deadline) throw new HttpError(400, `El plazo de ${APPEAL_WINDOW_HOURS}h para apelar ya venci\xF3.`);
      const [priorAppeals] = await conn.query("SELECT level FROM dispute_appeals WHERE dispute_id = ? ORDER BY created_at DESC", [disputeId]);
      const level = priorAppeals.length === 0 ? "SUPERVISOR" : priorAppeals[0].level === "SUPERVISOR" ? "ADMIN_SUPERIOR" : (() => {
        throw new HttpError(409, "Ya se agotaron las instancias de apelaci\xF3n.");
      })();
      const [openAppeal] = await conn.query(`SELECT id FROM dispute_appeals WHERE dispute_id = ? AND status = 'PENDING'`, [disputeId]);
      if (openAppeal[0]) throw new HttpError(409, "Ya hay una apelaci\xF3n pendiente de resolver.");
      const id = import_crypto16.default.randomUUID();
      await conn.execute(
        `INSERT INTO dispute_appeals (id, dispute_id, level, filed_by, reason) VALUES (?, ?, ?, ?, ?)`,
        [id, disputeId, level, userId, text]
      );
      await conn.execute(`UPDATE disputes SET status = ? WHERE id = ?`, [level === "SUPERVISOR" ? "APPEALED_SUPERVISOR" : "APPEALED_ADMIN", disputeId]);
      const [a2] = await conn.query("SELECT * FROM dispute_appeals WHERE id = ?", [id]);
      return toAppealView(a2[0]);
    });
  }
  static async listAppeals(disputeId) {
    const [rows] = await getPool().query("SELECT * FROM dispute_appeals WHERE dispute_id = ? ORDER BY created_at ASC", [disputeId]);
    return rows.map(toAppealView);
  }
  /** Revisión de segunda (supervisor) o tercera (admin superior) instancia. */
  static async decideAppeal(appealId, adminId, decision) {
    const text = cleanText9(decision, 1e3);
    if (!text) throw new HttpError(400, "Escribe la decisi\xF3n de la apelaci\xF3n.");
    return withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM dispute_appeals WHERE id = ? FOR UPDATE", [appealId]);
      const a = rows[0];
      if (!a) throw new HttpError(404, "Apelaci\xF3n no encontrada.");
      if (a.status !== "PENDING") throw new HttpError(409, "Esta apelaci\xF3n ya fue resuelta.");
      await conn.execute(`UPDATE dispute_appeals SET status = 'DECIDED', decision = ?, decided_by = ?, decided_at = NOW(3) WHERE id = ?`, [text, adminId, appealId]);
      const nextStatus = a.level === "ADMIN_SUPERIOR" ? "CLOSED" : "DECIDED";
      await conn.execute(
        `UPDATE disputes SET status = ?, decision = ?, decided_by = ?, decided_at = NOW(3), decision_notified_at = NOW(3) WHERE id = ?`,
        [nextStatus, text, adminId, a.dispute_id]
      );
      await conn.execute(
        "INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
        [adminId, "ADMIN", `DISPUTE_APPEAL_${a.level}_DECIDED`, "dispute", String(a.dispute_id), JSON.stringify({ appealId })]
      );
      const [a2] = await conn.query("SELECT * FROM dispute_appeals WHERE id = ?", [appealId]);
      return toAppealView(a2[0]);
    });
  }
};

// server/services/tip.service.ts
var import_crypto17 = __toESM(require("crypto"), 1);
var money3 = (n) => Math.round(n * 100) / 100;
var toIso15 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var LEVEL_LABEL = {
  BUENO: "Cliente Bueno",
  ESTRELLA: "Cliente Estrella",
  SOLIDARIO: "Cliente Solidario"
};
var levelFor = (points) => points >= 300 ? "SOLIDARIO" : points >= 100 ? "ESTRELLA" : "BUENO";
var BENEFITS = [
  { title: "1 viaje gratis", description: "Al llegar a 300 puntos (Cliente Solidario), ganas 1 viaje gratis.", minLevel: "SOLIDARIO" },
  { title: "Descuentos especiales", description: "Promociones exclusivas en encomiendas y taxi.", minLevel: "ESTRELLA" },
  { title: "Ofertas de restaurantes", description: "2x1, viernes de descuento y liquidaciones en restaurantes aliados.", minLevel: "ESTRELLA" }
];
var LEVEL_RANK = { BUENO: 0, ESTRELLA: 1, SOLIDARIO: 2 };
var newTipId = () => `tip_${Date.now().toString(36)}_${import_crypto17.default.randomBytes(4).toString("hex")}`;
var newRedeemId = () => `trb_${Date.now().toString(36)}_${import_crypto17.default.randomBytes(4).toString("hex")}`;
var reputationFor = (points, freeRideCredits) => {
  const level = levelFor(points);
  const nextLevelAt = level === "BUENO" ? 100 : level === "ESTRELLA" ? 300 : null;
  return {
    points,
    level,
    levelLabel: LEVEL_LABEL[level],
    freeRideCredits,
    nextLevelAt,
    benefits: BENEFITS.filter((b) => LEVEL_RANK[level] >= LEVEL_RANK[b.minLevel])
  };
};
var toTipView = (r) => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  passengerId: String(r.passenger_id),
  driverId: String(r.driver_id),
  amount: money3(Number(r.amount)),
  custody: r.custody,
  points: Number(r.points),
  thanked: r.thanked === 1 || r.thanked === true,
  createdAt: toIso15(r.created_at) || ""
});
var TipService = class {
  /** El cliente deja propina al terminar el pedido (encomienda/comida/taxi). */
  static async giveTip(rideId, passengerId, amount, custody) {
    if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, "Monto de propina inv\xE1lido.");
    if (custody !== "DIRECT" && custody !== "CUSTODY") throw new HttpError(400, "Forma de propina inv\xE1lida.");
    const points = Math.round(amount * 10);
    const notices = [];
    const result = await withTransaction(async (conn) => {
      const [rideRows] = await conn.query(
        "SELECT id, status, passenger_id, driver_id FROM rides WHERE id = ? FOR UPDATE",
        [rideId]
      );
      const ride = rideRows[0];
      if (!ride) throw new HttpError(404, "Pedido no encontrado.");
      if (ride.passenger_id !== passengerId) throw new HttpError(403, "Este pedido no es tuyo.");
      if (ride.status !== "COMPLETED") throw new HttpError(400, "Solo puedes dejar propina en un pedido ya entregado.");
      if (!ride.driver_id) throw new HttpError(400, "Este pedido no tiene motorizado asignado.");
      const [existing] = await conn.query("SELECT id FROM tips WHERE ride_id = ?", [rideId]);
      if (existing[0]) throw new HttpError(409, "Ya dejaste propina en este pedido.");
      const [userRows] = await conn.query(
        "SELECT tip_points, free_ride_credits, full_name FROM users WHERE id = ? FOR UPDATE",
        [passengerId]
      );
      const user = userRows[0];
      if (!user) throw new HttpError(404, "Cuenta no encontrada.");
      const prevPoints = Number(user.tip_points);
      const newPoints = prevPoints + points;
      const newLevel = levelFor(newPoints);
      const crossedFreeRide = prevPoints < 300 && newPoints >= 300;
      const newFreeRideCredits = Number(user.free_ride_credits) + (crossedFreeRide ? 1 : 0);
      await conn.execute(
        "UPDATE users SET tip_points = ?, tip_level = ?, free_ride_credits = ? WHERE id = ?",
        [newPoints, newLevel, newFreeRideCredits, passengerId]
      );
      const tipId = newTipId();
      await conn.execute(
        `INSERT INTO tips (id, ride_id, passenger_id, driver_id, amount, custody, points) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [tipId, rideId, passengerId, ride.driver_id, money3(amount), custody, points]
      );
      await DriverRewardsService.recordTipReceived(conn, String(ride.driver_id), rideId);
      await conn.execute("INSERT IGNORE INTO wallets (driver_id) VALUES (?)", [ride.driver_id]);
      if (custody === "CUSTODY") {
        await conn.execute("UPDATE wallets SET tip_custody_pending = tip_custody_pending + ? WHERE driver_id = ?", [money3(amount), ride.driver_id]);
        const [w] = await conn.query("SELECT tip_custody_pending FROM wallets WHERE driver_id = ?", [ride.driver_id]);
        await conn.execute(
          `INSERT INTO wallet_movements (id, driver_id, type, amount, balance_after, description, ride_id)
           VALUES (?, ?, 'tip_custody_pending', ?, ?, ?, ?)`,
          [
            `wm_${Date.now().toString(36)}_${import_crypto17.default.randomBytes(4).toString("hex")}`,
            ride.driver_id,
            money3(amount),
            money3(Number(w[0].tip_custody_pending)),
            `Propina en custodia (se deposita el lunes) pedido #${rideId.slice(0, 8)}`,
            rideId
          ]
        );
      } else {
        const [wallet] = await conn.query("SELECT cash_debt FROM wallets WHERE driver_id = ?", [ride.driver_id]);
        await conn.execute(
          `INSERT INTO wallet_movements (id, driver_id, type, amount, balance_after, description, ride_id)
           VALUES (?, ?, 'tip_direct', ?, ?, ?, ?)`,
          [
            `wm_${Date.now().toString(36)}_${import_crypto17.default.randomBytes(4).toString("hex")}`,
            ride.driver_id,
            money3(amount),
            money3(Number(wallet[0].cash_debt)),
            `Propina directa (efectivo/Yape) pedido #${rideId.slice(0, 8)}`,
            rideId
          ]
        );
      }
      notices.push({
        userId: String(ride.driver_id),
        event: { type: "tip", rideId, tipId, amount: money3(amount), passengerName: String(user.full_name) }
      });
      const [tipRows] = await conn.query("SELECT * FROM tips WHERE id = ?", [tipId]);
      return { tip: toTipView(tipRows[0]), reputation: reputationFor(newPoints, newFreeRideCredits) };
    });
    notify(notices);
    return result;
  }
  /** El motorizado agradece la propina; el cliente recibe un aviso. */
  static async thankTip(tipId, driverId) {
    const notices = [];
    await withTransaction(async (conn) => {
      const [rows] = await conn.query("SELECT * FROM tips WHERE id = ? FOR UPDATE", [tipId]);
      const tip = rows[0];
      if (!tip) throw new HttpError(404, "Propina no encontrada.");
      if (tip.driver_id !== driverId) throw new HttpError(403, "Esta propina no es tuya.");
      if (tip.thanked) return;
      await conn.execute("UPDATE tips SET thanked = 1, thanked_at = NOW(3) WHERE id = ?", [tipId]);
      notices.push({ userId: String(tip.passenger_id), event: { type: "tip.thanks", rideId: String(tip.ride_id) } });
    });
    notify(notices);
  }
  static async getReputation(userId) {
    const [rows] = await getPool().query(
      "SELECT tip_points, free_ride_credits FROM users WHERE id = ?",
      [userId]
    );
    const u = rows[0];
    if (!u) throw new HttpError(404, "Cuenta no encontrada.");
    return reputationFor(Number(u.tip_points), Number(u.free_ride_credits));
  }
  /** Canjea 1 viaje gratis (consume un crédito). Queda registrado en el historial. */
  static async redeemFreeRide(userId) {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query(
        "SELECT tip_points, free_ride_credits FROM users WHERE id = ? FOR UPDATE",
        [userId]
      );
      const u = rows[0];
      if (!u) throw new HttpError(404, "Cuenta no encontrada.");
      if (Number(u.free_ride_credits) <= 0) throw new HttpError(400, "No tienes viajes gratis disponibles.");
      await conn.execute("UPDATE users SET free_ride_credits = free_ride_credits - 1 WHERE id = ?", [userId]);
      await conn.execute(
        `INSERT INTO tip_benefits_redeemed (id, user_id, benefit_type) VALUES (?, ?, 'FREE_RIDE')`,
        [newRedeemId(), userId]
      );
      return reputationFor(Number(u.tip_points), Number(u.free_ride_credits) - 1);
    });
  }
  /** Admin: liquida (depósito del lunes) las propinas en custodia acumuladas del motorizado. */
  static async settleCustodyTips(driverId, adminId) {
    return withTransaction(async (conn) => {
      await conn.execute("INSERT IGNORE INTO wallets (driver_id) VALUES (?)", [driverId]);
      const [rows] = await conn.query("SELECT tip_custody_pending FROM wallets WHERE driver_id = ? FOR UPDATE", [driverId]);
      const pending = money3(Number(rows[0]?.tip_custody_pending || 0));
      if (pending <= 0) throw new HttpError(400, "No hay propinas en custodia pendientes de dep\xF3sito.");
      await conn.execute("UPDATE wallets SET tip_custody_pending = 0 WHERE driver_id = ?", [driverId]);
      await conn.execute(
        `INSERT INTO wallet_movements (id, driver_id, type, amount, balance_after, description, created_by)
         VALUES (?, ?, 'tip_custody_payout', ?, 0, 'Dep\xF3sito de propinas en custodia (lunes)', ?)`,
        [`wm_${Date.now().toString(36)}_${import_crypto17.default.randomBytes(4).toString("hex")}`, driverId, pending, adminId]
      );
      return pending;
    });
  }
  static async getMyTips(driverId, limit = 50) {
    const [rows] = await getPool().query(
      "SELECT * FROM tips WHERE driver_id = ? ORDER BY created_at DESC LIMIT ?",
      [driverId, limit]
    );
    return rows.map(toTipView);
  }
};

// server/routes/admin.routes.ts
var router8 = (0, import_express8.Router)();
router8.use(requireSession);
router8.use(requireAppRole(["admin"]));
var uid5 = (req) => req.session?.sub || "";
var handle7 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[ADMIN] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
var VALID_STATUS2 = ["PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED", "SUSPENDED"];
var VALID_VEHICLE = ["MOTO", "AUTO"];
router8.get("/drivers", handle7(async (req) => {
  const status = typeof req.query.status === "string" && VALID_STATUS2.includes(req.query.status) ? req.query.status : void 0;
  const vehicleCategory = typeof req.query.vehicleCategory === "string" && VALID_VEHICLE.includes(req.query.vehicleCategory) ? req.query.vehicleCategory : void 0;
  return { drivers: await AdminService.listDrivers(status, vehicleCategory) };
}));
router8.post("/drivers/:id/approve", handle7(async (req) => ({
  driver: await AdminService.approve(req.params.id, uid5(req))
})));
router8.post("/drivers/:id/reject", handle7(async (req) => ({
  driver: await AdminService.reject(req.params.id, uid5(req), String(req.body?.reason || ""))
})));
router8.get("/users", handle7(async (req) => {
  const role = req.query.role === "driver" ? "driver" : req.query.role === "passenger" ? "passenger" : void 0;
  const search = typeof req.query.search === "string" ? req.query.search : void 0;
  const blockedOnly = req.query.blockedOnly === "1";
  return { users: await AdminService.listUsers({ role, search, blockedOnly }) };
}));
router8.post("/users/:id/block", handle7(async (req) => ({
  user: await AdminService.blockUser(req.params.id, uid5(req), req.body?.reason)
})));
router8.post("/users/:id/unblock", handle7(async (req) => ({
  user: await AdminService.unblockUser(req.params.id, uid5(req))
})));
router8.post("/users/:id/resolve-debt", handle7(async (req) => ({
  user: await AdminService.resolvePendingDebt(req.params.id, uid5(req), req.body?.note)
})));
router8.get("/drivers/live", handle7(async () => ({
  drivers: await AdminService.listLiveDrivers()
})));
router8.get("/dashboard", handle7(async () => ({
  summary: await AdminService.getDashboardSummary()
})));
router8.get("/rides", handle7(async (req) => ({
  rides: await AdminService.listRides({
    status: typeof req.query.status === "string" ? req.query.status : void 0,
    search: typeof req.query.search === "string" ? req.query.search : void 0
  })
})));
router8.get("/settings", handle7(async () => ({
  settings: await AdminService.listSettings()
})));
router8.post("/settings/:key", handle7(async (req) => ({
  setting: await AdminService.updateSetting(req.params.key, String(req.body?.value ?? ""), uid5(req))
})));
router8.get("/restaurants", handle7(async () => ({
  restaurants: await AdminService.listRestaurants()
})));
router8.post("/restaurants/:id/activate", handle7(async (req) => ({
  restaurant: await AdminService.setRestaurantActive(req.params.id, true, uid5(req))
})));
router8.post("/restaurants/:id/deactivate", handle7(async (req) => ({
  restaurant: await AdminService.setRestaurantActive(req.params.id, false, uid5(req))
})));
router8.get("/wallets/debts", handle7(async () => ({
  debts: await AdminService.listWalletDebts()
})));
router8.get("/bank-movements", handle7(async () => ({
  movements: await AdminService.listBankMovements()
})));
router8.get("/tips/custody", handle7(async () => ({
  drivers: await AdminService.listCustodyTips()
})));
router8.get("/audit-logs", handle7(async (req) => ({
  logs: await AdminService.listAuditLogs({
    actorId: typeof req.query.actorId === "string" ? req.query.actorId : void 0,
    targetType: typeof req.query.targetType === "string" ? req.query.targetType : void 0,
    search: typeof req.query.search === "string" ? req.query.search : void 0
  })
})));
router8.post("/tips/:driverId/settle-custody", handle7(async (req) => ({
  amount: await TipService.settleCustodyTips(req.params.driverId, uid5(req))
})));
router8.get("/driver-rewards/pending", handle7(async () => ({
  redemptions: await DriverRewardsService.listPendingRedemptions()
})));
router8.post("/driver-rewards/:redemptionId/deliver", handle7(async (req) => ({
  redemption: await DriverRewardsService.markDelivered(req.params.redemptionId, uid5(req))
})));
var VALID_CX_STATUS = ["PENDING", "RESOLVED_CONTINUE", "RESOLVED_CANCELLED", "RESOLVED_OTHER"];
router8.get("/cancellation-requests", handle7(async (req) => {
  const status = typeof req.query.status === "string" && VALID_CX_STATUS.includes(req.query.status) ? req.query.status : void 0;
  return { requests: await CancellationService.list(status) };
}));
router8.post("/cancellation-requests/:id/resolve", handle7(async (req) => ({
  request: await CancellationService.resolve(req.params.id, uid5(req), req.body?.resolution, req.body?.note)
})));
router8.get("/chats/active", handle7(async () => ({
  threads: await ChatService.listActiveThreads()
})));
router8.get("/rides/:rideId/chat-messages", handle7(
  async (req) => ChatService.list(req.params.rideId, uid5(req), true)
));
router8.get("/sos-events", handle7(async (req) => {
  const resolved = req.query.status === "RESOLVED" ? true : req.query.status === "PENDING" ? false : void 0;
  return { events: await SosService.list(resolved) };
}));
router8.post("/sos-events/:id/resolve", handle7(async (req) => ({
  event: await SosService.resolve(req.params.id, uid5(req), req.body?.note)
})));
router8.get("/wait-escalations", handle7(async (req) => {
  const status = req.query.status === "RESOLVED" ? "RESOLVED" : req.query.status === "PENDING" ? "PENDING" : void 0;
  return { escalations: await WaitEscalationService.list(status) };
}));
router8.post("/wait-escalations/:id/resolve", handle7(async (req) => ({
  escalation: await WaitEscalationService.resolve(req.params.id, uid5(req), req.body?.note)
})));
router8.get("/destination-changes", handle7(async () => ({
  requests: await DestinationChangeService.listEscalated()
})));
router8.post("/destination-changes/:id/resolve", handle7(async (req) => ({
  request: await DestinationChangeService.resolveEscalated(req.params.id, uid5(req), req.body?.note)
})));
router8.get("/disputes", handle7(async (req) => ({
  disputes: await DisputeService.listForAdmin(req.query.status)
})));
router8.get("/disputes/:id/investigation", handle7(async (req) => ({
  investigation: await DisputeService.investigate(req.params.id)
})));
router8.post("/disputes/:id/decide", handle7(async (req) => ({
  dispute: await DisputeService.decide(req.params.id, uid5(req), req.body?.decision)
})));
router8.post("/disputes/appeals/:appealId/decide", handle7(async (req) => ({
  appeal: await DisputeService.decideAppeal(req.params.appealId, uid5(req), req.body?.decision)
})));
router8.get("/route-deviations", handle7(async () => ({
  alerts: await TrackingService.listOpenForAdmin()
})));
router8.post("/route-deviations/:id/acknowledge", handle7(async (req) => ({
  alert: await TrackingService.acknowledge(req.params.id, uid5(req), req.body?.note)
})));
var admin_routes_default = router8;

// server/routes/driver-documents.routes.ts
var import_express9 = require("express");
var import_fs4 = __toESM(require("fs"), 1);
var import_path5 = __toESM(require("path"), 1);
var import_crypto18 = __toESM(require("crypto"), 1);
var import_multer = __toESM(require("multer"), 1);

// server/services/driver-documents.service.ts
var import_fs3 = __toESM(require("fs"), 1);
var import_path4 = __toESM(require("path"), 1);
var UPLOAD_ROOT2 = import_path4.default.join(process.cwd(), "uploads", "driver-docs");
var toIso16 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var str = (v, max) => {
  const s = typeof v === "string" ? v.trim().slice(0, max) : "";
  return s || null;
};
var SELECT3 = `
  SELECT user_id, status, vehicle_category, vehicle_plate, vehicle_brand, vehicle_model, vehicle_year, vehicle_color,
         license_number, license_expiry, yape_plin_phone, license_photo_path, vehicle_photo_path,
         documents_submitted_at, rejection_reason
  FROM driver_profiles WHERE user_id = ?
`;
var toView11 = (r) => ({
  userId: String(r.user_id),
  status: String(r.status),
  vehicle: {
    category: r.vehicle_category ?? null,
    plate: r.vehicle_plate ?? null,
    brand: r.vehicle_brand ?? null,
    model: r.vehicle_model ?? null,
    year: r.vehicle_year ?? null,
    color: r.vehicle_color ?? null
  },
  licenseNumber: r.license_number ?? null,
  licenseExpiry: toIso16(r.license_expiry),
  yapePlinPhone: r.yape_plin_phone ?? null,
  hasLicensePhoto: Boolean(r.license_photo_path),
  hasVehiclePhoto: Boolean(r.vehicle_photo_path),
  documentsSubmittedAt: toIso16(r.documents_submitted_at),
  rejectionReason: r.rejection_reason ?? null
});
var VALID_VEHICLE_CATEGORIES = /* @__PURE__ */ new Set(["MOTO", "AUTO"]);
var VALID_TAXI_LICENSE_CATEGORIES = /* @__PURE__ */ new Set(["A-IIA", "A-IIB", "A-IIIA", "A-IIIB", "A-IIIC"]);
var TAXI_CHECKLIST_SELECT = `
  SELECT user_id, dni_number, dni_photo_path, license_category,
         soat_expiry, soat_photo_path, technical_review_expiry, technical_review_photo_path,
         tuc_number, tuc_photo_path, vehicle_front_photo_path, vehicle_side_photo_path,
         vehicle_plate_photo_path, face_photo_path, submitted_at
  FROM driver_taxi_checklist WHERE user_id = ?
`;
var toTaxiChecklistView = (r) => {
  const photosOk = Boolean(
    r?.dni_photo_path && r?.soat_photo_path && r?.technical_review_photo_path && r?.tuc_photo_path && r?.vehicle_front_photo_path && r?.vehicle_side_photo_path && r?.vehicle_plate_photo_path && r?.face_photo_path
  );
  const soatOk = Boolean(r?.soat_expiry) && new Date(r.soat_expiry) >= new Date((/* @__PURE__ */ new Date()).toDateString());
  const reviewOk = Boolean(r?.technical_review_expiry) && new Date(r.technical_review_expiry) >= new Date((/* @__PURE__ */ new Date()).toDateString());
  const complete = Boolean(
    r?.dni_number && r?.license_category && VALID_TAXI_LICENSE_CATEGORIES.has(String(r.license_category)) && r?.tuc_number && photosOk && soatOk && reviewOk
  );
  return {
    userId: String(r?.user_id || ""),
    dniNumber: r?.dni_number ?? null,
    licenseCategory: r?.license_category ?? null,
    soatExpiry: toIso16(r?.soat_expiry),
    technicalReviewExpiry: toIso16(r?.technical_review_expiry),
    tucNumber: r?.tuc_number ?? null,
    hasAllPhotos: photosOk,
    complete,
    submittedAt: toIso16(r?.submitted_at)
  };
};
var DriverDocumentsService = class _DriverDocumentsService {
  static async getProfile(driverId) {
    const [rows] = await getPool().query(SELECT3, [driverId]);
    if (!rows[0]) throw new HttpError(404, "Perfil de motorizado no encontrado.");
    return toView11(rows[0]);
  }
  static async submit(driverId, input) {
    await assertDriverIdentity(getPool(), driverId);
    const vehicleCategory = typeof input.vehicleCategory === "string" ? input.vehicleCategory.trim().toUpperCase() : "";
    if (!VALID_VEHICLE_CATEGORIES.has(vehicleCategory)) {
      throw new HttpError(400, "Elige el tipo de veh\xEDculo: Moto o Auto.");
    }
    const plate = str(input.vehiclePlate, 15);
    const licenseNumber = str(input.licenseNumber, 30);
    if (!plate) throw new HttpError(400, "Escribe la placa de tu veh\xEDculo.");
    if (!licenseNumber) throw new HttpError(400, "Escribe el n\xFAmero de tu licencia/brevete.");
    const pool2 = getPool();
    const [cur] = await pool2.query("SELECT status, license_photo_path, vehicle_photo_path FROM driver_profiles WHERE user_id = ? FOR UPDATE", [driverId]);
    const current = cur[0];
    if (!current) throw new HttpError(404, "Perfil de motorizado no encontrado.");
    const licensePhotoPath = input.licensePhotoPath || current.license_photo_path || null;
    const vehiclePhotoPath = input.vehiclePhotoPath || current.vehicle_photo_path || null;
    if (!licensePhotoPath) throw new HttpError(400, "Sube la foto de tu licencia/brevete.");
    if (!vehiclePhotoPath) throw new HttpError(400, "Sube una foto de tu veh\xEDculo con la placa visible.");
    const year = Number(input.vehicleYear);
    const expiry = typeof input.licenseExpiry === "string" && input.licenseExpiry.trim() ? input.licenseExpiry.trim() : null;
    const nextStatus = current.status === "PENDING" || current.status === "REJECTED" ? "UNDER_REVIEW" : current.status;
    await pool2.execute(
      `UPDATE driver_profiles SET
         vehicle_category = ?, vehicle_plate = ?, vehicle_brand = ?, vehicle_model = ?,
         vehicle_year = ?, vehicle_color = ?, license_number = ?, license_expiry = ?, yape_plin_phone = ?,
         license_photo_path = ?, vehicle_photo_path = ?, documents_submitted_at = NOW(3),
         status = ?, rejection_reason = CASE WHEN ? = 'UNDER_REVIEW' THEN NULL ELSE rejection_reason END
       WHERE user_id = ?`,
      [
        vehicleCategory,
        plate,
        str(input.vehicleBrand, 60),
        str(input.vehicleModel, 60),
        Number.isFinite(year) ? year : null,
        str(input.vehicleColor, 30),
        licenseNumber,
        expiry,
        str(input.yapePlinPhone, 20),
        licensePhotoPath,
        vehiclePhotoPath,
        nextStatus,
        nextStatus,
        driverId
      ]
    );
    return _DriverDocumentsService.getProfile(driverId);
  }
  // ---------------------------------------------------------------------
  // FASE 2A — Checklist documental TAXI (tabla aparte driver_taxi_checklist;
  // no toca driver_profiles.license_photo_path/vehicle_photo_path de MOTO).
  // ---------------------------------------------------------------------
  static async getTaxiChecklist(driverId) {
    const [rows] = await getPool().query(TAXI_CHECKLIST_SELECT, [driverId]);
    return toTaxiChecklistView(rows[0]);
  }
  static async submitTaxiChecklist(driverId, input) {
    const dniNumber = str(input.dniNumber, 20);
    const licenseCategory = typeof input.licenseCategory === "string" ? input.licenseCategory.trim().toUpperCase() : "";
    const tucNumber = str(input.tucNumber, 30);
    const soatExpiry = typeof input.soatExpiry === "string" && input.soatExpiry.trim() ? input.soatExpiry.trim() : null;
    const technicalReviewExpiry = typeof input.technicalReviewExpiry === "string" && input.technicalReviewExpiry.trim() ? input.technicalReviewExpiry.trim() : null;
    if (!dniNumber) throw new HttpError(400, "Escribe tu n\xFAmero de DNI.");
    if (!VALID_TAXI_LICENSE_CATEGORIES.has(licenseCategory)) {
      throw new HttpError(400, "Para TAXI necesitas licencia de categor\xEDa A-IIa o superior.");
    }
    if (!tucNumber) throw new HttpError(400, "Escribe el n\xFAmero de tu TUC/tarjeta de circulaci\xF3n.");
    if (!soatExpiry) throw new HttpError(400, "Indica la fecha de vencimiento de tu SOAT.");
    if (!technicalReviewExpiry) throw new HttpError(400, "Indica la fecha de vencimiento de tu revisi\xF3n t\xE9cnica.");
    const pool2 = getPool();
    await pool2.execute("INSERT IGNORE INTO driver_taxi_checklist (user_id) VALUES (?)", [driverId]);
    const [cur] = await pool2.query(
      `SELECT dni_photo_path, soat_photo_path, technical_review_photo_path, tuc_photo_path,
              vehicle_front_photo_path, vehicle_side_photo_path, vehicle_plate_photo_path, face_photo_path
       FROM driver_taxi_checklist WHERE user_id = ? FOR UPDATE`,
      [driverId]
    );
    const current = cur[0] || {};
    const photo = (incoming, field) => incoming || current[field] || null;
    const dniPhotoPath = photo(input.dniPhotoPath, "dni_photo_path");
    const soatPhotoPath = photo(input.soatPhotoPath, "soat_photo_path");
    const technicalReviewPhotoPath = photo(input.technicalReviewPhotoPath, "technical_review_photo_path");
    const tucPhotoPath = photo(input.tucPhotoPath, "tuc_photo_path");
    const vehicleFrontPhotoPath = photo(input.vehicleFrontPhotoPath, "vehicle_front_photo_path");
    const vehicleSidePhotoPath = photo(input.vehicleSidePhotoPath, "vehicle_side_photo_path");
    const vehiclePlatePhotoPath = photo(input.vehiclePlatePhotoPath, "vehicle_plate_photo_path");
    const facePhotoPath = photo(input.facePhotoPath, "face_photo_path");
    if (!dniPhotoPath) throw new HttpError(400, "Sube la foto de tu DNI.");
    if (!soatPhotoPath) throw new HttpError(400, "Sube la foto de tu SOAT.");
    if (!technicalReviewPhotoPath) throw new HttpError(400, "Sube la foto de tu revisi\xF3n t\xE9cnica.");
    if (!tucPhotoPath) throw new HttpError(400, "Sube la foto de tu TUC/tarjeta de circulaci\xF3n.");
    if (!vehicleFrontPhotoPath) throw new HttpError(400, "Sube la foto frontal de tu veh\xEDculo.");
    if (!vehicleSidePhotoPath) throw new HttpError(400, "Sube la foto lateral de tu veh\xEDculo.");
    if (!vehiclePlatePhotoPath) throw new HttpError(400, "Sube la foto de tu placa.");
    if (!facePhotoPath) throw new HttpError(400, "Sube una foto de tu rostro.");
    await pool2.execute(
      `UPDATE driver_taxi_checklist SET
         dni_number = ?, dni_photo_path = ?, license_category = ?,
         soat_expiry = ?, soat_photo_path = ?, technical_review_expiry = ?, technical_review_photo_path = ?,
         tuc_number = ?, tuc_photo_path = ?, vehicle_front_photo_path = ?, vehicle_side_photo_path = ?,
         vehicle_plate_photo_path = ?, face_photo_path = ?, submitted_at = NOW(3)
       WHERE user_id = ?`,
      [
        dniNumber,
        dniPhotoPath,
        licenseCategory,
        soatExpiry,
        soatPhotoPath,
        technicalReviewExpiry,
        technicalReviewPhotoPath,
        tucNumber,
        tucPhotoPath,
        vehicleFrontPhotoPath,
        vehicleSidePhotoPath,
        vehiclePlatePhotoPath,
        facePhotoPath,
        driverId
      ]
    );
    return _DriverDocumentsService.getTaxiChecklist(driverId);
  }
  /** Ruta en disco del documento, si existe y el id es válido (evita path traversal). */
  static async resolveDocumentPath(driverId, kind) {
    if (!/^[a-zA-Z0-9_-]+$/.test(driverId)) throw new HttpError(400, "Id inv\xE1lido.");
    const [rows] = await getPool().query(
      `SELECT license_photo_path, vehicle_photo_path FROM driver_profiles WHERE user_id = ?`,
      [driverId]
    );
    const r = rows[0];
    if (!r) throw new HttpError(404, "No encontrado.");
    const rel = kind === "license" ? r.license_photo_path : r.vehicle_photo_path;
    if (!rel) throw new HttpError(404, "Todav\xEDa no sube esta foto.");
    const full = import_path4.default.join(UPLOAD_ROOT2, String(rel));
    if (!full.startsWith(UPLOAD_ROOT2) || !import_fs3.default.existsSync(full)) throw new HttpError(404, "Archivo no encontrado.");
    return full;
  }
};

// server/routes/driver-documents.routes.ts
var router9 = (0, import_express9.Router)();
var uid6 = (req) => req.session?.sub || "";
var handle8 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[DRIVER_DOCS] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
var ALLOWED_MIME = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
var EXT_BY_MIME = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
var storage = import_multer.default.diskStorage({
  destination: (req, _file, cb) => {
    const driverId = uid6(req);
    const dir = import_path5.default.join(UPLOAD_ROOT2, driverId);
    import_fs4.default.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext = EXT_BY_MIME[file.mimetype] || "bin";
    const kind = file.fieldname === "vehiclePhoto" ? "vehicle" : "license";
    cb(null, `${kind}_${import_crypto18.default.randomBytes(4).toString("hex")}.${ext}`);
  }
});
var upload = (0, import_multer.default)({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) return cb(new Error("Solo se aceptan fotos JPG, PNG o WEBP."));
    cb(null, true);
  }
});
router9.use(requireSession);
router9.get("/profile", requireAppRole(["driver"]), handle8(async (req) => ({
  profile: await DriverDocumentsService.getProfile(uid6(req))
})));
router9.post(
  "/profile",
  requireAppRole(["driver"]),
  (req, res, next) => upload.fields([{ name: "licensePhoto", maxCount: 1 }, { name: "vehiclePhoto", maxCount: 1 }])(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || "No se pudo subir la foto." });
    next();
  }),
  handle8(async (req) => {
    const files = req.files || {};
    const driverId = uid6(req);
    const licenseFile = files.licensePhoto?.[0];
    const vehicleFile = files.vehiclePhoto?.[0];
    return {
      profile: await DriverDocumentsService.submit(driverId, {
        ...req.body,
        licensePhotoPath: licenseFile ? `${driverId}/${licenseFile.filename}` : null,
        vehiclePhotoPath: vehicleFile ? `${driverId}/${vehicleFile.filename}` : null
      })
    };
  })
);
router9.get("/documents/:driverId/:kind", async (req, res) => {
  try {
    const session = req.session;
    const { driverId, kind } = req.params;
    if (!session) return res.status(401).json({ success: false, message: "Debes iniciar sesi\xF3n." });
    const isOwner = session.sub === driverId;
    const isAdmin5 = Boolean(session.adm);
    if (!isOwner && !isAdmin5) return res.status(403).json({ success: false, message: "No tienes permiso para ver este documento." });
    if (kind !== "license" && kind !== "vehicle") return res.status(400).json({ success: false, message: "Documento inv\xE1lido." });
    const full = await DriverDocumentsService.resolveDocumentPath(driverId, kind);
    res.sendFile(full);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[DRIVER_DOCS] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
});
var TAXI_FIELDS = ["dniPhoto", "soatPhoto", "technicalReviewPhoto", "tucPhoto", "vehicleFrontPhoto", "vehicleSidePhoto", "vehiclePlatePhoto", "facePhoto"];
var taxiUpload = (0, import_multer.default)({
  storage: import_multer.default.diskStorage({
    destination: (req, _file, cb) => {
      const dir = import_path5.default.join(UPLOAD_ROOT2, uid6(req), "taxi");
      import_fs4.default.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const ext = EXT_BY_MIME[file.mimetype] || "bin";
      cb(null, `${file.fieldname}_${import_crypto18.default.randomBytes(4).toString("hex")}.${ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: TAXI_FIELDS.length },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) return cb(new Error("Solo se aceptan fotos JPG, PNG o WEBP."));
    cb(null, true);
  }
});
router9.get("/taxi-checklist", requireAppRole(["driver"]), handle8(async (req) => ({
  checklist: await DriverDocumentsService.getTaxiChecklist(uid6(req))
})));
router9.post(
  "/taxi-checklist",
  requireAppRole(["driver"]),
  (req, res, next) => taxiUpload.fields(TAXI_FIELDS.map((name) => ({ name, maxCount: 1 })))(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || "No se pudo subir una foto." });
    next();
  }),
  handle8(async (req) => {
    const files = req.files || {};
    const driverId = uid6(req);
    const p = (field) => {
      const f = files[field]?.[0];
      return f ? `${driverId}/taxi/${f.filename}` : null;
    };
    return {
      checklist: await DriverDocumentsService.submitTaxiChecklist(driverId, {
        ...req.body,
        dniPhotoPath: p("dniPhoto"),
        soatPhotoPath: p("soatPhoto"),
        technicalReviewPhotoPath: p("technicalReviewPhoto"),
        tucPhotoPath: p("tucPhoto"),
        vehicleFrontPhotoPath: p("vehicleFrontPhoto"),
        vehicleSidePhotoPath: p("vehicleSidePhoto"),
        vehiclePlatePhotoPath: p("vehiclePlatePhoto"),
        facePhotoPath: p("facePhoto")
      })
    };
  })
);
var driver_documents_routes_default = router9;

// server/routes/push.routes.ts
var import_express10 = require("express");

// server/services/push.service.ts
var webpush = __toESM(require("web-push"), 1);

// server/realtime/presence.ts
var onlineCounts = /* @__PURE__ */ new Map();
var markOnline = (userId) => {
  onlineCounts.set(userId, (onlineCounts.get(userId) || 0) + 1);
};
var markOffline = (userId) => {
  const current = onlineCounts.get(userId) || 0;
  if (current <= 1) onlineCounts.delete(userId);
  else onlineCounts.set(userId, current - 1);
};
var isOnline = (userId) => (onlineCounts.get(userId) || 0) > 0;

// server/services/push.service.ts
var configured = false;
var ensureConfigured = () => {
  if (configured) return true;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:soporte@shocos.nom.pe";
  if (!pub || !priv) return false;
  webpush.setVapidDetails(subject, pub, priv);
  configured = true;
  return true;
};
var newId3 = () => `push_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
var PushService = {
  /** Clave pública que el navegador necesita para suscribirse. */
  publicKey() {
    return process.env.VAPID_PUBLIC_KEY || null;
  },
  /** Guarda (o reemplaza) la suscripción de este celular/navegador para el usuario. */
  async subscribe(userId, sub) {
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
      throw new HttpError(400, "Suscripci\xF3n push incompleta.");
    }
    await getPool().query(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth)`,
      [newId3(), userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth]
    );
  },
  /** El celular ya no quiere más avisos (o el usuario cerró sesión). */
  async unsubscribe(endpoint) {
    if (!endpoint) return;
    await getPool().query("DELETE FROM push_subscriptions WHERE endpoint = ?", [endpoint]);
  },
  /** Manda el aviso a todos los celulares suscritos de ese usuario (mejor esfuerzo). */
  async sendToUser(userId, payload) {
    if (!ensureConfigured()) return;
    if (isOnline(userId)) return;
    const [rows] = await getPool().query(
      "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?",
      [userId]
    );
    const json = JSON.stringify(payload);
    await Promise.all(rows.map(async (r) => {
      try {
        await webpush.sendNotification(
          { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } },
          json
        );
      } catch (err) {
        const statusCode = err.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await getPool().query("DELETE FROM push_subscriptions WHERE id = ?", [r.id]).catch(() => void 0);
        } else {
          console.error("[PUSH] No se pudo enviar a", r.endpoint, err.message);
        }
      }
    }));
  }
};
var describe = (event3) => {
  switch (event3.type) {
    case "offer":
      return { title: "Nuevo pedido disponible", body: "Tienes 15 segundos para aceptarlo." };
    case "ride": {
      const labels = {
        DRIVER_ASSIGNED: "Un motorizado acept\xF3 tu pedido.",
        DRIVER_ARRIVING: "El motorizado est\xE1 en camino.",
        WAITING_FOR_OTP: "El motorizado lleg\xF3. Dale tu c\xF3digo.",
        COMPLETED: "Tu pedido fue entregado.",
        CANCELLED: "Tu pedido fue cancelado.",
        EXPIRED: "No encontramos un motorizado disponible."
      };
      const body = labels[event3.status];
      return body ? { title: "Z\xC9NITH", body } : null;
    }
    case "chat":
      return { title: "Nuevo mensaje", body: "Tienes un mensaje nuevo en tu pedido." };
    case "sos":
      return { title: "Alerta SOS", body: "Se report\xF3 una emergencia. Revisa el panel de soporte." };
    case "account_status": {
      if (event3.status === "DRIVER_APPROVED") {
        return { title: "Z\xC9NITH", body: "Tus documentos fueron aprobados. Ya puedes recibir pedidos." };
      }
      return { title: "Z\xC9NITH", body: "Revisamos tus documentos: necesitas corregir algo. Revisa el detalle en la app." };
    }
    case "ride.proximity": {
      const place = event3.leg === "PICKUP" ? "al punto de recojo" : "a tu destino";
      return { title: "Z\xC9NITH", body: `El motorizado est\xE1 a ${event3.meters} m ${place}.` };
    }
    case "wait_escalation":
      return { title: "Espera vencida", body: "Un cliente lleva demasiado tiempo esperando. Revisa el panel de soporte." };
    case "scheduled_no_driver":
      return { title: "No pudimos asignar un conductor", body: "Reprograma, pide uno inmediato o cancela sin costo." };
    default:
      return null;
  }
};
onRealtime((userId, event3) => {
  const msg = describe(event3);
  if (!msg) return;
  PushService.sendToUser(userId, msg).catch((err) => console.error("[PUSH] Error al avisar:", err.message));
});

// server/routes/push.routes.ts
var router10 = (0, import_express10.Router)();
var uid7 = (req) => req.session?.sub || "";
var handle9 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[PUSH] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router10.get("/vapid-public-key", (_req, res) => {
  res.status(200).json({ success: true, publicKey: PushService.publicKey() });
});
router10.use(requireSession);
router10.post("/subscribe", handle9(async (req) => {
  await PushService.subscribe(uid7(req), req.body?.subscription);
}));
router10.post("/unsubscribe", handle9(async (req) => {
  await PushService.unsubscribe(req.body?.endpoint);
}));
var push_routes_default = router10;

// server/routes/ride-evidence.routes.ts
var import_express11 = require("express");
var import_fs6 = __toESM(require("fs"), 1);
var import_path7 = __toESM(require("path"), 1);
var import_multer2 = __toESM(require("multer"), 1);

// server/services/ride-evidence.service.ts
var import_fs5 = __toESM(require("fs"), 1);
var import_path6 = __toESM(require("path"), 1);
var import_crypto19 = __toESM(require("crypto"), 1);
var EVIDENCE_UPLOAD_ROOT = import_path6.default.join(process.cwd(), "uploads", "ride-evidence");
var STAGES = ["PICKUP", "DELIVERY", "INCIDENT", "CUSTODY", "RETURN"];
var toIso17 = (v) => v instanceof Date ? v.toISOString() : String(v ?? "");
var toView12 = (r) => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  uploadedBy: String(r.uploaded_by),
  stage: r.stage,
  lat: r.lat !== null && r.lat !== void 0 ? Number(r.lat) : null,
  lng: r.lng !== null && r.lng !== void 0 ? Number(r.lng) : null,
  createdAt: toIso17(r.created_at)
});
var ridePartiesOrThrow = async (rideId, userId, isAdmin5) => {
  const [rows] = await getPool().query(
    "SELECT passenger_id, driver_id, protected_price FROM rides WHERE id = ?",
    [rideId]
  );
  const r = rows[0];
  if (!r) throw new HttpError(404, "Pedido no encontrado.");
  const isParty = r.passenger_id === userId || r.driver_id === userId;
  if (!isParty && !isAdmin5) throw new HttpError(403, "No tienes acceso a este pedido.");
  return r;
};
var RideEvidenceService = class {
  static async uploadRoot() {
    return EVIDENCE_UPLOAD_ROOT;
  }
  static async upload(rideId, userId, stage, filePath, lat, lng) {
    await ridePartiesOrThrow(rideId, userId, false);
    if (!STAGES.includes(stage)) throw new HttpError(400, "Etapa de evidencia inv\xE1lida.");
    const la = Number(lat);
    const ln = Number(lng);
    const pool2 = getPool();
    const [res] = await pool2.execute(
      "INSERT INTO ride_evidence (ride_id, uploaded_by, stage, file_path, lat, lng) VALUES (?, ?, ?, ?, ?, ?)",
      [rideId, userId, stage, filePath, Number.isFinite(la) ? la : null, Number.isFinite(ln) ? ln : null]
    );
    const id = res.insertId;
    await pool2.execute(
      "INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)",
      [rideId, "SYSTEM", userId, `EVIDENCE_UPLOADED_${stage}`, "OK"]
    );
    const [rows] = await pool2.query("SELECT * FROM ride_evidence WHERE id = ?", [id]);
    return toView12(rows[0]);
  }
  /** Para cliente/motorizado (solo sus propios pedidos) o admin (cualquier pedido). */
  static async list(rideId, userId, isAdmin5) {
    await ridePartiesOrThrow(rideId, userId, isAdmin5);
    const [rows] = await getPool().query(
      "SELECT * FROM ride_evidence WHERE ride_id = ? ORDER BY created_at ASC",
      [rideId]
    );
    return rows.map(toView12);
  }
  /** Umbral informativo de "alto valor"; no bloquea nada, solo sugiere. */
  static async evidenceRecommended(rideId) {
    const [rows] = await getPool().query("SELECT protected_price FROM rides WHERE id = ?", [rideId]);
    if (!rows[0]) return false;
    const threshold = await getNumberSetting("evidence_recommended_min_price", 80);
    return Number(rows[0].protected_price) >= threshold;
  }
  /** Ruta en disco, validando que el solicitante tenga acceso al pedido dueño de la evidencia. */
  static async resolvePath(evidenceId, userId, isAdmin5) {
    if (!/^\d+$/.test(evidenceId)) throw new HttpError(400, "Id inv\xE1lido.");
    const [rows] = await getPool().query("SELECT * FROM ride_evidence WHERE id = ?", [evidenceId]);
    const r = rows[0];
    if (!r) throw new HttpError(404, "No encontrado.");
    await ridePartiesOrThrow(String(r.ride_id), userId, isAdmin5);
    const full = import_path6.default.join(EVIDENCE_UPLOAD_ROOT, String(r.file_path));
    if (!full.startsWith(EVIDENCE_UPLOAD_ROOT) || !import_fs5.default.existsSync(full)) throw new HttpError(404, "Archivo no encontrado.");
    return full;
  }
  static randomName(ext) {
    return `${import_crypto19.default.randomBytes(8).toString("hex")}.${ext}`;
  }
};

// server/routes/ride-evidence.routes.ts
var router11 = (0, import_express11.Router)();
var uid8 = (req) => req.session?.sub || "";
var isAdmin2 = (req) => Boolean(req.session?.adm);
var handle10 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[RIDE_EVIDENCE] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
var ALLOWED_MIME2 = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
var EXT_BY_MIME2 = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
var storage2 = import_multer2.default.diskStorage({
  destination: (req, _file, cb) => {
    const rideId = req.params.rideId;
    const dir = import_path7.default.join(EVIDENCE_UPLOAD_ROOT, rideId);
    import_fs6.default.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => cb(null, RideEvidenceService.randomName(EXT_BY_MIME2[file.mimetype] || "bin"))
});
var upload2 = (0, import_multer2.default)({
  storage: storage2,
  limits: { fileSize: 6 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME2.has(file.mimetype)) return cb(new Error("Solo se aceptan fotos JPG, PNG o WEBP."));
    cb(null, true);
  }
});
router11.use(requireSession);
router11.get("/:rideId/evidence", handle10(async (req) => ({
  evidence: await RideEvidenceService.list(req.params.rideId, uid8(req), isAdmin2(req))
})));
router11.get("/:rideId/evidence-recommended", handle10(async (req) => ({
  recommended: await RideEvidenceService.evidenceRecommended(req.params.rideId)
})));
router11.post(
  "/:rideId/evidence",
  (req, res, next) => upload2.single("photo")(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || "No se pudo subir la foto." });
    next();
  }),
  handle10(async (req) => {
    const file = req.file;
    if (!file) throw new HttpError(400, "Falta la foto.");
    const rideId = req.params.rideId;
    const evidence = await RideEvidenceService.upload(
      rideId,
      uid8(req),
      req.body?.stage,
      `${rideId}/${file.filename}`,
      req.body?.lat,
      req.body?.lng
    );
    return { evidence };
  }, 201)
);
router11.get("/evidence/:evidenceId/file", async (req, res) => {
  try {
    const full = await RideEvidenceService.resolvePath(req.params.evidenceId, uid8(req), isAdmin2(req));
    res.sendFile(full);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[RIDE_EVIDENCE] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
});
var ride_evidence_routes_default = router11;

// server/routes/destination-change.routes.ts
var import_express12 = require("express");
var router12 = (0, import_express12.Router)();
var uid9 = (req) => req.session?.sub || "";
var handle11 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[DESTINATION_CHANGE] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router12.use(requireSession);
router12.get("/:rideId/destination-change", requireAppRole(["passenger", "driver"]), handle11(async (req) => ({
  request: await DestinationChangeService.getPendingForRide(req.params.rideId, uid9(req))
})));
router12.post("/:rideId/destination-change", requireAppRole(["passenger", "driver"]), handle11(async (req) => ({
  request: await DestinationChangeService.request(req.params.rideId, uid9(req), req.body?.address, req.body?.lat, req.body?.lng)
}), 201));
router12.post("/destination-change/:id/respond", requireAppRole(["passenger", "driver"]), handle11(async (req) => ({
  request: await DestinationChangeService.respond(req.params.id, uid9(req), req.body?.accept !== false)
})));
var destination_change_routes_default = router12;

// server/routes/dispute.routes.ts
var import_express13 = require("express");
var router13 = (0, import_express13.Router)();
var uid10 = (req) => req.session?.sub || "";
var isAdmin3 = (req) => Boolean(req.session?.adm);
var handle12 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[DISPUTE] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router13.use(requireSession);
router13.post("/:rideId/disputes", requireAppRole(["passenger", "driver"]), handle12(async (req) => ({
  dispute: await DisputeService.file(req.params.rideId, uid10(req), req.body?.category, req.body?.description, req.body?.proposedAdjustment)
}), 201));
router13.get("/disputes/mine", requireAppRole(["passenger", "driver"]), handle12(async (req) => ({
  disputes: await DisputeService.listMine(uid10(req))
})));
router13.get("/disputes/:id", requireAppRole(["passenger", "driver", "admin"]), handle12(async (req) => ({
  dispute: await DisputeService.get(req.params.id, uid10(req), isAdmin3(req))
})));
router13.post("/disputes/:id/appeal", requireAppRole(["passenger", "driver"]), handle12(async (req) => ({
  appeal: await DisputeService.appeal(req.params.id, uid10(req), req.body?.reason)
}), 201));
router13.get("/disputes/:id/appeals", requireAppRole(["passenger", "driver", "admin"]), handle12(async (req) => {
  const dispute = await DisputeService.get(req.params.id, uid10(req), isAdmin3(req));
  return { dispute, appeals: await DisputeService.listAppeals(req.params.id) };
}));
var dispute_routes_default = router13;

// server/routes/driver-safety.routes.ts
var import_express14 = require("express");
var router14 = (0, import_express14.Router)();
var uid11 = (req) => req.session?.sub || "";
var handle13 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[DRIVER_SAFETY] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router14.use(requireSession);
router14.post("/incidents", requireAppRole(["passenger"]), handle13(async (req) => ({
  incident: await DriverSafetyService.fileIncident(uid11(req), "SOLICITANTE", req.body?.driverId, req.body?.category, req.body?.description, req.body?.rideId)
}), 201));
router14.get("/incidents/mine", requireAppRole(["driver"]), handle13(async (req) => ({
  incidents: await DriverSafetyService.listForDriver(uid11(req))
})));
router14.post("/incidents/:id/respond", requireAppRole(["driver"]), handle13(async (req) => ({
  incident: await DriverSafetyService.respond(req.params.id, uid11(req), req.body?.response)
})));
router14.get("/admin/incidents", requireAppRole(["admin"]), handle13(async (req) => ({
  incidents: await DriverSafetyService.list(req.query.status)
})));
router14.get("/admin/drivers/:driverId/incidents", requireAppRole(["admin"]), handle13(async (req) => ({
  incidents: await DriverSafetyService.listForDriver(req.params.driverId)
})));
router14.get("/admin/drivers/:driverId/restrictions", requireAppRole(["admin"]), handle13(async (req) => ({
  restrictions: await DriverSafetyService.listRestrictions(req.params.driverId)
})));
router14.get("/admin/drivers/:driverId/pressured-cancel-reports", requireAppRole(["admin"]), handle13(
  async (req) => DriverSafetyService.pressuredCancelReports(req.params.driverId)
));
router14.post("/admin/incidents/:id/decide", requireAppRole(["admin"]), handle13(async (req) => ({
  incident: await DriverSafetyService.decide(req.params.id, uid11(req), req.body?.decision, req.body?.note, req.body?.action)
})));
router14.post("/admin/drivers/:driverId/restrict", requireAppRole(["admin"]), handle13(async (req) => ({
  restriction: await DriverSafetyService.applyRestriction(req.params.driverId, uid11(req), req.body?.hours, req.body?.reason)
}), 201));
router14.post("/admin/restrictions/:id/extend", requireAppRole(["admin"]), handle13(async (req) => ({
  restriction: await DriverSafetyService.extendRestriction(req.params.id, uid11(req), req.body?.extraHours, req.body?.reason)
})));
router14.post("/admin/restrictions/:id/lift", requireAppRole(["admin"]), handle13(async (req) => ({
  restriction: await DriverSafetyService.liftRestriction(req.params.id, uid11(req))
})));
router14.post("/admin/drivers/:driverId/suspend", requireAppRole(["admin"]), handle13(async (req) => {
  await DriverSafetyService.suspend(req.params.driverId, uid11(req), req.body?.reason);
  return {};
}));
router14.post("/admin/drivers/:driverId/lift-suspension", requireAppRole(["admin"]), handle13(async (req) => {
  await DriverSafetyService.liftSuspension(req.params.driverId, uid11(req));
  return {};
}));
router14.post("/admin/drivers/:driverId/expel", requireAppRole(["admin"]), handle13(async (req) => {
  await DriverSafetyService.expel(req.params.driverId, uid11(req), req.body?.reason);
  return {};
}));
var driver_safety_routes_default = router14;

// server/routes/taxi.routes.ts
var import_express15 = require("express");

// server/services/scheduled-taxi.service.ts
var MIN_LEAD_MINUTES = 50;
var MAX_SURGE_MULTIPLIER = 1.3;
var MAX_ACTIVE_RESERVATIONS = 2;
var toView13 = (r) => {
  const origin = typeof r.origin === "string" ? JSON.parse(r.origin) : r.origin;
  const destination = typeof r.destination === "string" ? JSON.parse(r.destination) : r.destination;
  return {
    id: String(r.id),
    status: r.status,
    scheduledAt: new Date(r.scheduled_at).toISOString(),
    maxPrice: Number(r.price),
    rideId: r.ride_id ?? null,
    originAddress: origin?.address ?? "",
    destAddress: destination?.address ?? ""
  };
};
var ScheduledTaxiService = class _ScheduledTaxiService {
  static async reserve(passengerId, input) {
    const scheduledAt = new Date(input.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) throw new HttpError(400, "Fecha/hora inv\xE1lida.");
    if (scheduledAt.getTime() < Date.now() + MIN_LEAD_MINUTES * 60 * 1e3) {
      throw new HttpError(400, `La reserva debe hacerse con al menos ${MIN_LEAD_MINUTES} minutos de anticipaci\xF3n.`);
    }
    const nums = [input.originLat, input.originLng, input.destLat, input.destLng];
    if (nums.some((n) => !Number.isFinite(n))) throw new HttpError(400, "Ubicaciones inv\xE1lidas.");
    if (!input.originAddress?.trim() || !input.destAddress?.trim()) {
      throw new HttpError(400, "Escribe la direcci\xF3n de recojo y de destino.");
    }
    const pool2 = getPool();
    const [cnt] = await pool2.query(
      `SELECT COUNT(*) AS n FROM scheduled_rides WHERE passenger_id = ? AND status IN ('pending','active')`,
      [passengerId]
    );
    if (Number(cnt[0]?.n || 0) >= MAX_ACTIVE_RESERVATIONS) {
      throw new HttpError(409, `Ya tienes ${MAX_ACTIVE_RESERVATIONS} reservas activas. Cancela una para crear otra.`);
    }
    const route = await getRouteProvider().computeRoute(
      { lat: input.originLat, lng: input.originLng },
      { lat: input.destLat, lng: input.destLng }
    );
    const baseFare = await calculateTaxiFare(route.distanceKm, route.durationMinutes);
    const maxPrice = Number((baseFare * MAX_SURGE_MULTIPLIER).toFixed(2));
    const id = `sched_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    await pool2.execute(
      `INSERT INTO scheduled_rides (id, passenger_id, order_type, origin, destination, price, scheduled_at, status)
       VALUES (?, ?, 'TAXI', ?, ?, ?, ?, 'pending')`,
      [
        id,
        passengerId,
        JSON.stringify({ lat: input.originLat, lng: input.originLng, address: input.originAddress.trim().slice(0, 255) }),
        JSON.stringify({ lat: input.destLat, lng: input.destLng, address: input.destAddress.trim().slice(0, 255) }),
        maxPrice,
        scheduledAt
      ]
    );
    const [rows] = await pool2.query("SELECT * FROM scheduled_rides WHERE id = ?", [id]);
    return toView13(rows[0]);
  }
  static async listMine(passengerId) {
    const [rows] = await getPool().query(
      `SELECT * FROM scheduled_rides WHERE passenger_id = ? ORDER BY scheduled_at DESC LIMIT 50`,
      [passengerId]
    );
    return rows.map(toView13);
  }
  static async cancel(passengerId, id) {
    const pool2 = getPool();
    const [rows] = await pool2.query("SELECT * FROM scheduled_rides WHERE id = ? AND passenger_id = ?", [id, passengerId]);
    const row = rows[0];
    if (!row) throw new HttpError(404, "Reserva no encontrada.");
    if (row.status === "cancelled") return toView13(row);
    if (row.status === "active" && row.ride_id) {
      try {
        await RideService.cancelRide(String(row.ride_id), passengerId, "Reserva cancelada por el pasajero");
      } catch {
      }
    }
    await pool2.execute(`UPDATE scheduled_rides SET status = 'cancelled' WHERE id = ?`, [id]);
    const [after] = await pool2.query("SELECT * FROM scheduled_rides WHERE id = ?", [id]);
    return toView13(after[0]);
  }
  static async reschedule(passengerId, id, newScheduledAt) {
    const pool2 = getPool();
    const [rows] = await pool2.query("SELECT * FROM scheduled_rides WHERE id = ? AND passenger_id = ?", [id, passengerId]);
    const row = rows[0];
    if (!row) throw new HttpError(404, "Reserva no encontrada.");
    if (row.status !== "no_driver" && row.status !== "pending") throw new HttpError(400, "Esta reserva ya no se puede reprogramar.");
    const at = new Date(newScheduledAt);
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + MIN_LEAD_MINUTES * 60 * 1e3) {
      throw new HttpError(400, `La nueva hora debe tener al menos ${MIN_LEAD_MINUTES} minutos de anticipaci\xF3n.`);
    }
    await pool2.execute(
      `UPDATE scheduled_rides SET scheduled_at = ?, status = 'pending', ride_id = NULL, assign_attempted_at = NULL, notified_no_driver_at = NULL WHERE id = ?`,
      [at, id]
    );
    const [after] = await pool2.query("SELECT * FROM scheduled_rides WHERE id = ?", [id]);
    return toView13(after[0]);
  }
  /** "Pedir inmediato": intenta ahora mismo, sin esperar la ventana T-45. */
  static async requestNow(passengerId, id) {
    const pool2 = getPool();
    const [rows] = await pool2.query("SELECT * FROM scheduled_rides WHERE id = ? AND passenger_id = ?", [id, passengerId]);
    const row = rows[0];
    if (!row) throw new HttpError(404, "Reserva no encontrada.");
    if (row.status === "active" || row.status === "cancelled") throw new HttpError(400, "Esta reserva no se puede pedir ahora.");
    await _ScheduledTaxiService.attemptOne(row);
    const [after] = await pool2.query("SELECT * FROM scheduled_rides WHERE id = ?", [id]);
    return toView13(after[0]);
  }
  /** Intenta crear el pedido TAXI real para una reserva (mismo flujo que /api/taxi/request). */
  static async attemptOne(row) {
    const pool2 = getPool();
    const origin = typeof row.origin === "string" ? JSON.parse(row.origin) : row.origin;
    const destination = typeof row.destination === "string" ? JSON.parse(row.destination) : row.destination;
    try {
      const { pendingOrders, availableDrivers } = await localTaxiDemandSupply(origin.lat, origin.lng);
      const quote = await calculateServerQuote({
        originLat: origin.lat,
        originLng: origin.lng,
        destLat: destination.lat,
        destLng: destination.lng,
        originAddress: origin.address,
        destAddress: destination.address,
        pendingOrders,
        availableDrivers,
        serviceType: "TAXI"
      });
      if (quote.totalFare > Number(row.price)) quote.totalFare = Number(row.price);
      const result = await RideService.requestRide({
        quote,
        passengerId: String(row.passenger_id),
        paymentMethod: "cash",
        idempotencyKey: `sched-${row.id}`,
        orderType: "TAXI"
      });
      await pool2.execute(
        `UPDATE scheduled_rides SET ride_id = ?, assign_attempted_at = NOW(3) WHERE id = ?`,
        [result.ride.id, row.id]
      );
    } catch (err) {
      await pool2.execute(`UPDATE scheduled_rides SET assign_attempted_at = NOW(3) WHERE id = ?`, [row.id]);
      console.error("[SCHEDULED_TAXI] No se pudo intentar la asignaci\xF3n:", err.message);
    }
  }
  /** Barrido periódico: intento a T-45, confirmación/alerta a T-30. Seguro de llamar varias veces. */
  static async sweep() {
    const pool2 = getPool();
    const [toAttempt] = await pool2.query(
      `SELECT * FROM scheduled_rides WHERE status = 'pending' AND assign_attempted_at IS NULL
         AND scheduled_at <= NOW(3) + INTERVAL 45 MINUTE`
    );
    for (const row of toAttempt) {
      await _ScheduledTaxiService.attemptOne(row);
    }
    await pool2.execute(
      `UPDATE scheduled_rides s JOIN rides r ON r.id = s.ride_id
       SET s.status = 'active'
       WHERE s.status = 'pending' AND s.ride_id IS NOT NULL
         AND r.status IN ('DRIVER_ASSIGNED','DRIVER_ARRIVING','WAITING_FOR_OTP','IN_PROGRESS','COMPLETED')`
    );
    const [toNotify] = await pool2.query(
      `SELECT s.id, s.passenger_id, s.ride_id, r.status AS ride_status
       FROM scheduled_rides s LEFT JOIN rides r ON r.id = s.ride_id
       WHERE s.status = 'pending' AND s.assign_attempted_at IS NOT NULL AND s.notified_no_driver_at IS NULL
         AND s.scheduled_at <= NOW(3) + INTERVAL 30 MINUTE
         AND (s.ride_id IS NULL OR r.status NOT IN ('DRIVER_ASSIGNED','DRIVER_ARRIVING','WAITING_FOR_OTP','IN_PROGRESS','COMPLETED'))`
    );
    for (const row of toNotify) {
      await pool2.execute(`UPDATE scheduled_rides SET status = 'no_driver', notified_no_driver_at = NOW(3) WHERE id = ?`, [row.id]);
      notify([{ userId: String(row.passenger_id), event: { type: "scheduled_no_driver", scheduledRideId: String(row.id) } }]);
    }
  }
  static {
    this.timer = null;
  }
  /** Barrido automático (se activa al arrancar el servidor), igual patrón que DispatchService.startSweeper. */
  static startSweeper(intervalMs = 6e4) {
    if (_ScheduledTaxiService.timer) return;
    let running = false;
    _ScheduledTaxiService.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await _ScheduledTaxiService.sweep();
      } catch (err) {
        console.error("[SCHEDULED_TAXI] Barrido fall\xF3:", err.message);
      } finally {
        running = false;
      }
    }, intervalMs);
    _ScheduledTaxiService.timer.unref();
  }
  static stopSweeper() {
    if (_ScheduledTaxiService.timer) clearInterval(_ScheduledTaxiService.timer);
    _ScheduledTaxiService.timer = null;
  }
};

// server/routes/taxi.routes.ts
var router15 = (0, import_express15.Router)();
router15.use(requireSession);
var uid12 = (req) => req.session?.sub || "";
var handle14 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[TAXI] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
var KM_PER_DEG_LAT3 = 111.32;
var localTaxiDemandSupply = async (lat, lng) => {
  const radiusKm = await getNumberSetting("dispatch_max_km_taxi", 8);
  const freshSeconds = await getNumberSetting("driver_fresh_seconds", 120);
  const dLat = radiusKm / KM_PER_DEG_LAT3;
  const dLng = radiusKm / (KM_PER_DEG_LAT3 * Math.max(0.1, Math.cos(lat * Math.PI / 180)));
  const box = [lat - dLat, lat + dLat, lng - dLng, lng + dLng];
  const [demand] = await getPool().query(
    `SELECT COUNT(*) AS n FROM rides WHERE status = 'SEARCHING_DRIVER' AND order_type = 'TAXI'
     AND origin_lat BETWEEN ? AND ? AND origin_lng BETWEEN ? AND ?`,
    box
  );
  const [supply] = await getPool().query(
    `SELECT COUNT(*) AS n FROM drivers_online d
     JOIN driver_profiles p ON p.user_id = d.driver_id AND p.vehicle_category = 'AUTO'
     WHERE d.status = 'AVAILABLE' AND d.last_active > NOW(3) - INTERVAL ? SECOND
     AND d.lat BETWEEN ? AND ? AND d.lng BETWEEN ? AND ?`,
    [freshSeconds, ...box]
  );
  return { pendingOrders: Number(demand[0]?.n || 0) + 1, availableDrivers: Number(supply[0]?.n || 0) };
};
router15.post("/quote", handle14(async (req) => {
  const b = req.body || {};
  const nums = [b.originLat, b.originLng, b.destLat, b.destLng].map(Number);
  const [oLat, oLng, dLat, dLng] = nums;
  if (nums.some((n) => !Number.isFinite(n)) || Math.abs(oLat) > 90 || Math.abs(dLat) > 90 || Math.abs(oLng) > 180 || Math.abs(dLng) > 180) {
    throw new HttpError(400, "Ubicaciones inv\xE1lidas.");
  }
  if (typeof b.originAddress !== "string" || !b.originAddress.trim() || typeof b.destAddress !== "string" || !b.destAddress.trim()) {
    throw new HttpError(400, "Escribe la direcci\xF3n de recojo y de destino.");
  }
  const { pendingOrders, availableDrivers } = await localTaxiDemandSupply(oLat, oLng);
  const quote = await calculateServerQuote({
    originLat: oLat,
    originLng: oLng,
    destLat: dLat,
    destLng: dLng,
    originAddress: b.originAddress.trim().slice(0, 255),
    destAddress: b.destAddress.trim().slice(0, 255),
    pendingOrders,
    availableDrivers,
    serviceType: "TAXI"
  });
  return { quote };
}));
router15.post("/verify", handle14(async (req) => {
  const quote = req.body?.quote;
  if (!quote) throw new HttpError(400, "Falta la cotizaci\xF3n.");
  const v = verifyQuoteSignature(quote);
  if (!v.valid) throw new HttpError(400, v.reason || "Cotizaci\xF3n inv\xE1lida.");
  return { valid: true };
}));
router15.post("/request", requireAppRole(["passenger", "driver"]), handle14(async (req) => {
  const r = await RideService.requestRide({
    quote: req.body?.quote,
    passengerId: uid12(req),
    paymentMethod: req.body?.paymentMethod,
    idempotencyKey: req.body?.idempotencyKey,
    orderType: "TAXI"
  });
  return { ride: r.ride, otpCode: r.otpCode, idempotent: r.idempotent };
}, 201));
router15.post("/schedule", requireAppRole(["passenger"]), handle14(async (req) => ({
  reservation: await ScheduledTaxiService.reserve(uid12(req), req.body || {})
}), 201));
router15.get("/schedule", requireAppRole(["passenger"]), handle14(async (req) => ({
  reservations: await ScheduledTaxiService.listMine(uid12(req))
})));
router15.post("/schedule/:id/cancel", requireAppRole(["passenger"]), handle14(async (req) => ({
  reservation: await ScheduledTaxiService.cancel(uid12(req), req.params.id)
})));
router15.post("/schedule/:id/reschedule", requireAppRole(["passenger"]), handle14(async (req) => ({
  reservation: await ScheduledTaxiService.reschedule(uid12(req), req.params.id, req.body?.scheduledAt)
})));
router15.post("/schedule/:id/request-now", requireAppRole(["passenger"]), handle14(async (req) => ({
  reservation: await ScheduledTaxiService.requestNow(uid12(req), req.params.id)
})));
var taxi_routes_default = router15;

// server/routes/entrepreneur.routes.ts
var import_express16 = require("express");
var import_fs7 = __toESM(require("fs"), 1);
var import_path8 = __toESM(require("path"), 1);
var import_crypto20 = __toESM(require("crypto"), 1);
var import_multer3 = __toESM(require("multer"), 1);
var router16 = (0, import_express16.Router)();
var uid13 = (req) => req.session?.sub || "";
var handle15 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[ENTREPRENEUR] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
var ALLOWED_MIME3 = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
var EXT_BY_MIME3 = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
var upload3 = (0, import_multer3.default)({
  storage: import_multer3.default.diskStorage({
    destination: (req, _file, cb) => {
      const dir = import_path8.default.join(UPLOAD_ROOT, uid13(req));
      import_fs7.default.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const ext = EXT_BY_MIME3[file.mimetype] || "bin";
      cb(null, `qr_${import_crypto20.default.randomBytes(4).toString("hex")}.${ext}`);
    }
  }),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME3.has(file.mimetype)) return cb(new Error("Solo se aceptan im\xE1genes JPG, PNG o WEBP."));
    cb(null, true);
  }
});
router16.use(requireSession);
router16.get("/qr", handle15(async (req) => ({ qr: await EntrepreneurService.getQr(uid13(req)) })));
router16.post("/qr", (req, res, next) => upload3.single("qr")(req, res, (err) => {
  if (err) return res.status(400).json({ success: false, message: err.message || "No se pudo subir el QR." });
  next();
}), handle15(async (req) => {
  const file = req.file;
  if (!file) throw new HttpError(400, "Falta la imagen del QR.");
  const driverId = uid13(req);
  const qr = await EntrepreneurService.setQr(driverId, req.body?.provider, `${driverId}/${file.filename}`);
  return { qr };
}));
router16.get("/qr/:userId/file", async (req, res) => {
  try {
    const session = req.session;
    const { userId } = req.params;
    if (!session) return res.status(401).json({ success: false, message: "Debes iniciar sesi\xF3n." });
    const isOwner = session.sub === userId;
    let isAssignedDriver = false;
    if (!isOwner && session.role === "driver") {
      const [rows] = await getPool().query(
        `SELECT id FROM rides WHERE driver_id = ? AND passenger_id = ? AND is_entrepreneur_delivery = 1
         AND status IN ('DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP', 'IN_PROGRESS') LIMIT 1`,
        [session.sub, userId]
      );
      isAssignedDriver = rows.length > 0;
    }
    if (!isOwner && !isAssignedDriver) return res.status(403).json({ success: false, message: "No tienes permiso para ver este QR." });
    const full = await EntrepreneurService.resolveQrPath(userId);
    res.sendFile(full);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[ENTREPRENEUR] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
});
var entrepreneur_routes_default = router16;

// server/routes/zenith-route.routes.ts
var import_express17 = require("express");
var import_fs8 = __toESM(require("fs"), 1);
var import_path9 = __toESM(require("path"), 1);
var import_crypto22 = __toESM(require("crypto"), 1);
var import_multer4 = __toESM(require("multer"), 1);

// server/services/zenith-route.service.ts
var import_crypto21 = __toESM(require("crypto"), 1);
var KM_PER_DEG_LAT4 = 111.32;
var BASE_PRICE = 5;
var BASE_KM_INCLUDED = 2;
var EXTRA_KM_PRICE = 1.2;
var EXTRA_STOP_PRICE = 1;
var WAIT_FREE_SECONDS = 180;
var WAIT_MAX_SECONDS = 300;
var WAIT_PRICE_PER_MIN = 0.5;
var round2 = (n) => Math.round(n * 100) / 100;
var haversineKm = (lat1, lng1, lat2, lng2) => {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.asin(Math.sqrt(a));
};
var toIso18 = (v) => v instanceof Date ? v.toISOString() : v ? String(v) : null;
var toNum3 = (v) => Number(v);
var calcBase = (totalKm, stopsCount) => {
  const extraKmPrice = round2(Math.max(0, totalKm - BASE_KM_INCLUDED) * EXTRA_KM_PRICE);
  const extraStopsPrice = round2(Math.max(0, stopsCount - 1) * EXTRA_STOP_PRICE);
  const quotedPrice = round2(BASE_PRICE + extraKmPrice + extraStopsPrice);
  return { basePrice: BASE_PRICE, extraKmPrice, extraStopsPrice, quotedPrice };
};
var calcWaitCharge = (waitSeconds) => {
  const capped = Math.min(waitSeconds, WAIT_MAX_SECONDS);
  const billableMinutes = Math.max(0, Math.ceil((capped - WAIT_FREE_SECONDS) / 60));
  const cappedMinutes = Math.min(billableMinutes, 2);
  return round2(cappedMinutes * WAIT_PRICE_PER_MIN);
};
var routeTotalKm = (pickup, dropoffs) => {
  let km = 0;
  let prev = pickup;
  for (const d of dropoffs) {
    km += haversineKm(prev.lat, prev.lng, d.lat, d.lng);
    prev = d;
  }
  return km;
};
var toStopView = (r) => ({
  seq: Number(r.seq_order),
  kind: r.kind,
  address: String(r.address),
  lat: toNum3(r.lat),
  lng: toNum3(r.lng),
  status: r.status,
  waitSeconds: Number(r.wait_seconds || 0),
  evidencePhotoPath: r.evidence_photo_path ?? null,
  deliveredAt: toIso18(r.delivered_at)
});
var toRouteView = (r, stops) => ({
  id: String(r.id),
  requesterId: String(r.requester_id),
  driverId: r.driver_id ?? null,
  status: r.status,
  totalKm: toNum3(r.total_km),
  stopsCount: Number(r.stops_count),
  basePrice: toNum3(r.base_price),
  extraKmPrice: toNum3(r.extra_km_price),
  extraStopsPrice: toNum3(r.extra_stops_price),
  waitPrice: toNum3(r.wait_price),
  returnPrice: toNum3(r.return_price),
  quotedPrice: toNum3(r.quoted_price),
  totalPrice: toNum3(r.total_price),
  commissionRate: toNum3(r.commission_rate),
  driverNet: toNum3(r.driver_net),
  currentStopSeq: Number(r.current_stop_seq),
  offeredDriverId: r.offered_driver_id ?? null,
  createdAt: toIso18(r.created_at) || "",
  startedAt: toIso18(r.started_at),
  completedAt: toIso18(r.completed_at),
  stops: stops.map(toStopView)
});
var loadStops = async (conn, routeId) => {
  const [rows] = await conn.query(
    "SELECT * FROM zenith_route_stops WHERE route_id = ? ORDER BY seq_order ASC",
    [routeId]
  );
  return rows;
};
var lockRoute = async (conn, routeId) => {
  const [rows] = await conn.query("SELECT * FROM zenith_routes WHERE id = ? FOR UPDATE", [routeId]);
  if (!rows[0]) throw new HttpError(404, "Ruta no encontrada.");
  return rows[0];
};
var ZenithRouteService = class _ZenithRouteService {
  /** Precio cerrado antes de aceptar, sin crear nada todavía. */
  static quote(pickup, dropoffs) {
    if (!pickup) throw new HttpError(400, "Falta el punto de recojo.");
    if (!Array.isArray(dropoffs) || dropoffs.length < 1) throw new HttpError(400, "Debes indicar al menos 1 entrega.");
    if (dropoffs.length > 4) throw new HttpError(400, "M\xE1ximo 4 entregas por ruta.");
    const totalKm = round2(routeTotalKm(pickup, dropoffs));
    const { basePrice, extraKmPrice, extraStopsPrice, quotedPrice } = calcBase(totalKm, dropoffs.length);
    const commissionRate = 0.1;
    return {
      totalKm,
      stopsCount: dropoffs.length,
      basePrice,
      extraKmPrice,
      extraStopsPrice,
      quotedPrice,
      commissionRate,
      driverNetEstimate: round2(quotedPrice * (1 - commissionRate))
    };
  }
  /** Intenta ofrecer la ruta al motorizado disponible más cercano al recojo. */
  static async offerNext(conn, routeId) {
    const offerSeconds = await getNumberSetting("offer_timeout_seconds", 15);
    const maxKm = await getNumberSetting("dispatch_max_km", 6);
    const freshSeconds = await getNumberSetting("driver_fresh_seconds", 120);
    const [routes] = await conn.query(
      'SELECT origin_lat, origin_lng, rejected_driver_ids FROM (SELECT id, requester_id, (SELECT lat FROM zenith_route_stops WHERE route_id = zenith_routes.id AND kind = "PICKUP" LIMIT 1) AS origin_lat, (SELECT lng FROM zenith_route_stops WHERE route_id = zenith_routes.id AND kind = "PICKUP" LIMIT 1) AS origin_lng, rejected_driver_ids FROM zenith_routes WHERE id = ?) t',
      [routeId]
    );
    const route = routes[0];
    const lat = Number(route.origin_lat);
    const lng = Number(route.origin_lng);
    const rejected = route.rejected_driver_ids ? JSON.parse(route.rejected_driver_ids) : [];
    const dLat = maxKm / KM_PER_DEG_LAT4;
    const dLng = maxKm / (KM_PER_DEG_LAT4 * Math.max(0.1, Math.cos(lat * Math.PI / 180)));
    const exclusion = rejected.length ? rejected : ["__none__"];
    const [cands] = await conn.query(
      `SELECT d.driver_id,
              6371 * 2 * ASIN(SQRT(POW(SIN(RADIANS(d.lat - ?) / 2), 2) +
                COS(RADIANS(?)) * COS(RADIANS(d.lat)) * POW(SIN(RADIANS(d.lng - ?) / 2), 2))) AS km
       FROM drivers_online d
       JOIN users u ON u.id = d.driver_id AND u.is_blocked = 0
       JOIN driver_profiles p ON p.user_id = d.driver_id AND p.status = 'APPROVED'
            AND (p.suspended_until IS NULL OR p.suspended_until < NOW(3))
       WHERE d.status = 'AVAILABLE'
         AND d.last_active > NOW(3) - INTERVAL ? SECOND
         AND d.lat BETWEEN ? AND ? AND d.lng BETWEEN ? AND ?
         AND d.driver_id NOT IN (?)
         AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.driver_id = d.driver_id AND a.status = 'OFFERED' AND a.expires_at > NOW(3))
         AND NOT EXISTS (SELECT 1 FROM zenith_routes zr WHERE zr.offered_driver_id = d.driver_id AND zr.status = 'OFFERED')
       HAVING km <= ?
       ORDER BY km ASC
       LIMIT 1`,
      [lat, lat, lng, freshSeconds, lat - dLat, lat + dLat, lng - dLng, lng + dLng, exclusion, maxKm]
    );
    const best = cands[0];
    if (!best) {
      await conn.execute(`UPDATE zenith_routes SET status = 'NO_DRIVER', offered_driver_id = NULL WHERE id = ?`, [routeId]);
      return { offered: false };
    }
    await conn.execute(
      `UPDATE zenith_routes SET status = 'OFFERED', offered_driver_id = ?, offer_expires_at = NOW(3) + INTERVAL ? SECOND WHERE id = ?`,
      [best.driver_id, offerSeconds, routeId]
    );
    return { offered: true, driverId: String(best.driver_id) };
  }
  /** Si la oferta vigente venció sin respuesta, se trata como rechazo silencioso y se reintenta. */
  static async expireIfNeeded(conn, routeId) {
    const [rows] = await conn.query(
      `SELECT id, offered_driver_id, rejected_driver_ids FROM zenith_routes
       WHERE id = ? AND status = 'OFFERED' AND offer_expires_at IS NOT NULL AND offer_expires_at <= NOW(3) FOR UPDATE`,
      [routeId]
    );
    const r = rows[0];
    if (!r) return;
    const rejected = r.rejected_driver_ids ? JSON.parse(r.rejected_driver_ids) : [];
    if (r.offered_driver_id) rejected.push(String(r.offered_driver_id));
    await conn.execute(`UPDATE zenith_routes SET rejected_driver_ids = ? WHERE id = ?`, [JSON.stringify(rejected), routeId]);
    await _ZenithRouteService.offerNext(conn, routeId);
  }
  static async requestRoute(input) {
    const { basePrice, extraKmPrice, extraStopsPrice, quotedPrice } = (() => {
      const q = _ZenithRouteService.quote(input.pickup, input.dropoffs);
      return q;
    })();
    const totalKm = round2(routeTotalKm(input.pickup, input.dropoffs));
    const commissionRate = 0.1;
    const driverNet = round2(quotedPrice * (1 - commissionRate));
    const routeId = import_crypto21.default.randomUUID();
    const notices = [];
    const result = await withTransaction(async (conn) => {
      const [active] = await conn.query(
        `SELECT id FROM zenith_routes WHERE requester_id = ?
         AND status IN ('SEARCHING_DRIVER','OFFERED','DRIVER_ASSIGNED','IN_PROGRESS') LIMIT 1`,
        [input.requesterId]
      );
      if (active[0]) throw new HttpError(409, "Ya tienes una Ruta Z\xC9NITH en curso.");
      await conn.execute(
        `INSERT INTO zenith_routes (id, requester_id, status, total_km, stops_count, base_price, extra_km_price,
           extra_stops_price, wait_price, return_price, quoted_price, total_price, commission_rate, driver_net)
         VALUES (?, ?, 'SEARCHING_DRIVER', ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)`,
        [
          routeId,
          input.requesterId,
          totalKm,
          input.dropoffs.length,
          basePrice,
          extraKmPrice,
          extraStopsPrice,
          quotedPrice,
          quotedPrice,
          commissionRate,
          driverNet
        ]
      );
      await conn.execute(
        `INSERT INTO zenith_route_stops (route_id, seq_order, kind, address, lat, lng) VALUES (?, 0, 'PICKUP', ?, ?, ?)`,
        [routeId, input.pickup.address.slice(0, 255), input.pickup.lat, input.pickup.lng]
      );
      for (let i = 0; i < input.dropoffs.length; i++) {
        const d = input.dropoffs[i];
        await conn.execute(
          `INSERT INTO zenith_route_stops (route_id, seq_order, kind, address, lat, lng) VALUES (?, ?, 'DROPOFF', ?, ?, ?)`,
          [routeId, i + 1, d.address.slice(0, 255), d.lat, d.lng]
        );
      }
      const offer = await _ZenithRouteService.offerNext(conn, routeId);
      if (offer.offered && offer.driverId) {
        notices.push({ userId: offer.driverId, event: { type: "zenith-route.offer", routeId } });
      }
      const route = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(route, stops);
    });
    notify(notices);
    return result;
  }
  static async accept(routeId, driverId) {
    const notices = [];
    const result = await withTransaction(async (conn) => {
      await _ZenithRouteService.expireIfNeeded(conn, routeId);
      const route = await lockRoute(conn, routeId);
      if (route.status !== "OFFERED" || route.offered_driver_id !== driverId) {
        throw new HttpError(409, "Esta ruta ya no est\xE1 disponible para ti.");
      }
      await conn.execute(
        `UPDATE zenith_routes SET status = 'DRIVER_ASSIGNED', driver_id = ?, offered_driver_id = NULL, offer_expires_at = NULL WHERE id = ?`,
        [driverId, routeId]
      );
      await conn.execute(`UPDATE drivers_online SET status = 'BUSY', current_ride_id = ? WHERE driver_id = ?`, [routeId, driverId]);
      notices.push({ userId: String(route.requester_id), event: { type: "zenith-route", routeId, status: "DRIVER_ASSIGNED" } });
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
    notify(notices);
    return result;
  }
  static async reject(routeId, driverId) {
    const notices = [];
    await withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.status !== "OFFERED" || route.offered_driver_id !== driverId) {
        throw new HttpError(409, "Esta oferta ya no est\xE1 vigente.");
      }
      const rejected = route.rejected_driver_ids ? JSON.parse(route.rejected_driver_ids) : [];
      rejected.push(driverId);
      await conn.execute(`UPDATE zenith_routes SET rejected_driver_ids = ? WHERE id = ?`, [JSON.stringify(rejected), routeId]);
      const offer = await _ZenithRouteService.offerNext(conn, routeId);
      if (offer.offered && offer.driverId) {
        notices.push({ userId: offer.driverId, event: { type: "zenith-route.offer", routeId } });
      }
    });
    notify(notices);
  }
  static async start(routeId, driverId) {
    return withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.driver_id !== driverId) throw new HttpError(403, "Esta ruta no es tuya.");
      if (route.status !== "DRIVER_ASSIGNED") throw new HttpError(400, "La ruta no est\xE1 lista para iniciar.");
      await conn.execute(
        `UPDATE zenith_routes SET status = 'IN_PROGRESS', started_at = NOW(3), current_stop_seq = 0 WHERE id = ?`,
        [routeId]
      );
      await conn.execute(
        `UPDATE zenith_route_stops SET status = 'DELIVERED', delivered_at = NOW(3) WHERE route_id = ? AND kind = 'PICKUP'`,
        [routeId]
      );
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
  }
  /** El motorizado llega a una parada: empieza a correr el tiempo de espera. */
  static async arrive(routeId, driverId, seq) {
    return withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.driver_id !== driverId) throw new HttpError(403, "Esta ruta no es tuya.");
      if (route.status !== "IN_PROGRESS") throw new HttpError(400, "La ruta no est\xE1 en curso.");
      if (Number(route.current_stop_seq) !== seq - 1 && seq !== 0) {
      }
      await conn.execute(
        `UPDATE zenith_route_stops SET status = 'WAITING', wait_started_at = NOW(3) WHERE route_id = ? AND seq_order = ?`,
        [routeId, seq]
      );
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
  }
  /** Cierra la ruta: calcula espera total, retorno si aplica, y cobra comisión. */
  static async maybeComplete(conn, routeId) {
    const stops = await loadStops(conn, routeId);
    const pending = stops.filter((s) => s.kind !== "RETURN" && s.status !== "DELIVERED" && s.status !== "NOT_DELIVERED");
    if (pending.length > 0) return;
    const hadReturn = stops.some((s) => s.kind === "RETURN");
    const anyNotDelivered = stops.some((s) => s.kind !== "RETURN" && s.status === "NOT_DELIVERED");
    if (anyNotDelivered && !hadReturn) {
      const pickup = stops.find((s) => s.kind === "PICKUP");
      const nextSeq = Math.max(...stops.map((s) => Number(s.seq_order))) + 1;
      await conn.execute(
        `INSERT INTO zenith_route_stops (route_id, seq_order, kind, address, lat, lng) VALUES (?, ?, 'RETURN', ?, ?, ?)`,
        [routeId, nextSeq, pickup.address, pickup.lat, pickup.lng]
      );
      const route2 = await lockRoute(conn, routeId);
      await conn.execute(
        `UPDATE zenith_routes SET return_price = ?, total_price = total_price + ? WHERE id = ?`,
        [EXTRA_STOP_PRICE, EXTRA_STOP_PRICE, routeId]
      );
      return;
    }
    const route = await lockRoute(conn, routeId);
    const grossAmount = Number(route.total_price);
    await conn.execute(
      `UPDATE zenith_routes SET status = 'COMPLETED', completed_at = NOW(3), driver_net = ? WHERE id = ?`,
      [round2(grossAmount * (1 - Number(route.commission_rate))), routeId]
    );
    if (route.driver_id) {
      await WalletService.chargeRideCommission(conn, routeId, String(route.driver_id), grossAmount, "ZENITH_ROUTE");
      await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [route.driver_id]);
      if (Number(route.stops_count) === 4) {
        await DriverRewardsService.recordZenithRoute4Stops(conn, String(route.driver_id), routeId);
      }
    }
  }
  static async delivered(routeId, driverId, seq) {
    const result = await withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.driver_id !== driverId) throw new HttpError(403, "Esta ruta no es tuya.");
      if (route.status !== "IN_PROGRESS") throw new HttpError(400, "La ruta no est\xE1 en curso.");
      const [stopRows] = await conn.query(
        "SELECT * FROM zenith_route_stops WHERE route_id = ? AND seq_order = ? FOR UPDATE",
        [routeId, seq]
      );
      const stop = stopRows[0];
      if (!stop) throw new HttpError(404, "Parada no encontrada.");
      const waitSeconds = stop.wait_started_at ? Math.max(0, Math.floor((Date.now() - new Date(stop.wait_started_at).getTime()) / 1e3)) : 0;
      const waitCharge = calcWaitCharge(waitSeconds);
      await conn.execute(
        `UPDATE zenith_route_stops SET status = 'DELIVERED', wait_seconds = ?, delivered_at = NOW(3) WHERE route_id = ? AND seq_order = ?`,
        [Math.min(waitSeconds, WAIT_MAX_SECONDS), routeId, seq]
      );
      if (waitCharge > 0) {
        await conn.execute(
          `UPDATE zenith_routes SET wait_price = wait_price + ?, total_price = total_price + ?, current_stop_seq = ? WHERE id = ?`,
          [waitCharge, waitCharge, seq, routeId]
        );
      } else {
        await conn.execute(`UPDATE zenith_routes SET current_stop_seq = ? WHERE id = ?`, [seq, routeId]);
      }
      await _ZenithRouteService.maybeComplete(conn, routeId);
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
    return result;
  }
  /** "Cliente no salió": tope 5 min, queda como no entregado, con foto de evidencia, y sigue. */
  static async notDelivered(routeId, driverId, seq, evidencePhotoPath) {
    const result = await withTransaction(async (conn) => {
      const route = await lockRoute(conn, routeId);
      if (route.driver_id !== driverId) throw new HttpError(403, "Esta ruta no es tuya.");
      if (route.status !== "IN_PROGRESS") throw new HttpError(400, "La ruta no est\xE1 en curso.");
      const [stopRows] = await conn.query(
        "SELECT * FROM zenith_route_stops WHERE route_id = ? AND seq_order = ? FOR UPDATE",
        [routeId, seq]
      );
      const stop = stopRows[0];
      if (!stop) throw new HttpError(404, "Parada no encontrada.");
      const waitSeconds = stop.wait_started_at ? Math.max(0, Math.floor((Date.now() - new Date(stop.wait_started_at).getTime()) / 1e3)) : WAIT_MAX_SECONDS;
      const waitCharge = calcWaitCharge(waitSeconds);
      await conn.execute(
        `UPDATE zenith_route_stops SET status = 'NOT_DELIVERED', wait_seconds = ?, evidence_photo_path = ? WHERE route_id = ? AND seq_order = ?`,
        [Math.min(waitSeconds, WAIT_MAX_SECONDS), evidencePhotoPath, routeId, seq]
      );
      await conn.execute(
        `UPDATE zenith_routes SET wait_price = wait_price + ?, total_price = total_price + ?, current_stop_seq = ? WHERE id = ?`,
        [waitCharge, waitCharge, seq, routeId]
      );
      await _ZenithRouteService.maybeComplete(conn, routeId);
      const updated = await lockRoute(conn, routeId);
      const stops = await loadStops(conn, routeId);
      return toRouteView(updated, stops);
    });
    return result;
  }
  static async getRoute(routeId, userId, isAdmin5 = false) {
    return withTransaction(async (conn) => {
      await _ZenithRouteService.expireIfNeeded(conn, routeId);
      const route = await lockRoute(conn, routeId);
      if (route.requester_id !== userId && route.driver_id !== userId && route.offered_driver_id !== userId && !isAdmin5) {
        throw new HttpError(403, "No tienes acceso a esta ruta.");
      }
      const stops = await loadStops(conn, routeId);
      return toRouteView(route, stops);
    });
  }
  static async getMine(userId) {
    const [routes] = await getPool().query(
      `SELECT * FROM zenith_routes WHERE requester_id = ? OR driver_id = ? ORDER BY created_at DESC LIMIT 20`,
      [userId, userId]
    );
    const out = [];
    for (const r of routes) {
      const [stops] = await getPool().query(
        "SELECT * FROM zenith_route_stops WHERE route_id = ? ORDER BY seq_order ASC",
        [r.id]
      );
      out.push(toRouteView(r, stops));
    }
    return out;
  }
};

// server/routes/zenith-route.routes.ts
var router17 = (0, import_express17.Router)();
var uid14 = (req) => req.session?.sub || "";
var isAdmin4 = (req) => !!req.session?.adm;
var handle16 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[ZENITH-ROUTE] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
var EVIDENCE_ROOT = import_path9.default.join(process.cwd(), "uploads", "zenith-route-evidence");
var ALLOWED_MIME4 = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
var EXT_BY_MIME4 = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
var upload4 = (0, import_multer4.default)({
  storage: import_multer4.default.diskStorage({
    destination: (req, _file, cb) => {
      const dir = import_path9.default.join(EVIDENCE_ROOT, req.params.id);
      import_fs8.default.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const ext = EXT_BY_MIME4[file.mimetype] || "bin";
      cb(null, `evidencia_${import_crypto22.default.randomBytes(4).toString("hex")}.${ext}`);
    }
  }),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME4.has(file.mimetype)) return cb(new Error("Solo se aceptan im\xE1genes JPG, PNG o WEBP."));
    cb(null, true);
  }
});
var parseStop = (v) => {
  const o = v;
  const address = typeof o?.address === "string" ? o.address.trim() : "";
  const lat = Number(o?.lat);
  const lng = Number(o?.lng);
  if (!address || !Number.isFinite(lat) || !Number.isFinite(lng)) throw new HttpError(400, "Parada inv\xE1lida: falta direcci\xF3n o coordenadas.");
  return { address, lat, lng };
};
router17.use(requireSession);
router17.post("/quote", handle16(async (req) => {
  const pickup = parseStop(req.body?.pickup);
  const dropoffs = Array.isArray(req.body?.dropoffs) ? req.body.dropoffs.map(parseStop) : [];
  return { quote: ZenithRouteService.quote(pickup, dropoffs) };
}));
router17.post("/request", handle16(async (req) => {
  const pickup = parseStop(req.body?.pickup);
  const dropoffs = Array.isArray(req.body?.dropoffs) ? req.body.dropoffs.map(parseStop) : [];
  return { route: await ZenithRouteService.requestRoute({ requesterId: uid14(req), pickup, dropoffs }) };
}, 201));
router17.get("/mine", handle16(async (req) => ({ routes: await ZenithRouteService.getMine(uid14(req)) })));
router17.get("/:id", handle16(async (req) => ({ route: await ZenithRouteService.getRoute(req.params.id, uid14(req), isAdmin4(req)) })));
router17.post("/:id/accept", requireAppRole(["driver"]), handle16(async (req) => ({ route: await ZenithRouteService.accept(req.params.id, uid14(req)) })));
router17.post("/:id/reject", requireAppRole(["driver"]), handle16(async (req) => {
  await ZenithRouteService.reject(req.params.id, uid14(req));
  return {};
}));
router17.post("/:id/start", requireAppRole(["driver"]), handle16(async (req) => ({ route: await ZenithRouteService.start(req.params.id, uid14(req)) })));
router17.post("/:id/stops/:seq/arrive", requireAppRole(["driver"]), handle16(async (req) => ({
  route: await ZenithRouteService.arrive(req.params.id, uid14(req), Number(req.params.seq))
})));
router17.post("/:id/stops/:seq/delivered", requireAppRole(["driver"]), handle16(async (req) => ({
  route: await ZenithRouteService.delivered(req.params.id, uid14(req), Number(req.params.seq))
})));
router17.post(
  "/:id/stops/:seq/not-delivered",
  requireAppRole(["driver"]),
  (req, res, next) => upload4.single("evidence")(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message || "No se pudo subir la evidencia." });
    next();
  }),
  handle16(async (req) => {
    const file = req.file;
    if (!file) throw new HttpError(400, "Falta la foto de evidencia.");
    const relPath = `${req.params.id}/${file.filename}`;
    return { route: await ZenithRouteService.notDelivered(req.params.id, uid14(req), Number(req.params.seq), relPath) };
  })
);
var zenith_route_routes_default = router17;

// server/routes/tip.routes.ts
var import_express18 = require("express");
var router18 = (0, import_express18.Router)();
var uid15 = (req) => req.session?.sub || "";
var handle17 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[TIPS] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router18.use(requireSession);
router18.post("/rides/:id/tip", requireAppRole(["passenger"]), handle17(async (req) => ({
  ...await TipService.giveTip(req.params.id, uid15(req), Number(req.body?.amount), req.body?.custody)
}), 201));
router18.post("/:tipId/thank", requireAppRole(["driver"]), handle17(async (req) => {
  await TipService.thankTip(req.params.tipId, uid15(req));
  return {};
}));
router18.get("/reputation/me", handle17(async (req) => ({ reputation: await TipService.getReputation(uid15(req)) })));
router18.post("/reputation/redeem-free-ride", requireAppRole(["passenger"]), handle17(async (req) => ({
  reputation: await TipService.redeemFreeRide(uid15(req))
})));
router18.get("/mine", requireAppRole(["driver"]), handle17(async (req) => ({ tips: await TipService.getMyTips(uid15(req)) })));
var tip_routes_default = router18;

// server/routes/driver-rewards.routes.ts
var import_express19 = require("express");
var router19 = (0, import_express19.Router)();
var uid16 = (req) => req.session?.sub || "";
var handle18 = (fn, okStatus = 200) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(okStatus).json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[DRIVER_REWARDS] Error inesperado:", err);
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
router19.use(requireSession, requireAppRole(["driver"]));
router19.get("/me", handle18(async (req) => ({ reward: await DriverRewardsService.getStatus(uid16(req)) })));
router19.post("/redeem", handle18(async (req) => {
  const { status, redemption } = await DriverRewardsService.redeemNext(uid16(req));
  return { reward: status, redemption };
}, 201));
router19.get("/mine", handle18(async (req) => ({ redemptions: await DriverRewardsService.listMyRedemptions(uid16(req)) })));
var driver_rewards_routes_default = router19;

// server/routes/identity.routes.ts
var import_express20 = require("express");
var import_fs9 = __toESM(require("fs"), 1);
var import_path10 = __toESM(require("path"), 1);
var import_crypto23 = __toESM(require("crypto"), 1);
var import_multer5 = __toESM(require("multer"), 1);
var import_express_rate_limit4 = __toESM(require("express-rate-limit"), 1);
var router20 = (0, import_express20.Router)();
var uid17 = (req) => req.session?.sub || "";
var handle19 = (fn) => async (req, res) => {
  try {
    const data = await fn(req);
    res.json({ success: true, ...data && typeof data === "object" ? data : {} });
  } catch (err) {
    if (err instanceof HttpError || err instanceof AuthError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error("[IDENTITY] Error inesperado:", err instanceof Error ? err.message : "desconocido");
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
};
var codeLimiter = (0, import_express_rate_limit4.default)({
  windowMs: 15 * 60 * 1e3,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Demasiados intentos. Espera unos minutos." }
});
var FIELDS = {
  dniFront: "DNI_FRONT",
  dniBack: "DNI_BACK",
  selfieDni: "SELFIE_DNI",
  plate: "PLATE"
};
var ALLOWED_MIME5 = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
var EXT_BY_MIME5 = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
var upload5 = (0, import_multer5.default)({
  storage: import_multer5.default.diskStorage({
    destination: (req, _file, cb) => {
      const dir = import_path10.default.join(IDENTITY_UPLOAD_ROOT, uid17(req));
      import_fs9.default.mkdirSync(dir, { recursive: true, mode: 448 });
      cb(null, dir);
    },
    // Nombre aleatorio: no revela el DNI ni el tipo de foto en el disco.
    filename: (_req, file, cb) => cb(null, `${import_crypto23.default.randomBytes(12).toString("hex")}.${EXT_BY_MIME5[file.mimetype] || "bin"}`)
  }),
  limits: { fileSize: 6 * 1024 * 1024, files: 4 },
  fileFilter: (_req, file, cb) => {
    if (!FIELDS[file.fieldname]) return cb(new Error("Foto no reconocida."));
    if (!ALLOWED_MIME5.has(file.mimetype)) return cb(new Error("Solo se aceptan fotos JPG, PNG o WEBP."));
    cb(null, true);
  }
});
router20.use(requireSession);
router20.get("/status", handle19(async (req) => ({ identity: await getIdentity(uid17(req)) })));
router20.post("/phone/start", codeLimiter, handle19(async (req) => {
  await startPhoneVerification(uid17(req), normalizePhone(req.body?.phone));
  return { message: "Te enviamos un c\xF3digo por WhatsApp." };
}));
router20.post("/phone/verify", codeLimiter, handle19(async (req) => ({
  identity: await completeDniAndPhone(uid17(req), req.body?.dni, normalizePhone(req.body?.phone), req.body?.code)
})));
router20.post(
  "/photos",
  (req, res, next) => upload5.fields(Object.keys(FIELDS).map((name) => ({ name, maxCount: 1 })))(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, message: err instanceof Error ? err.message : "No se pudo subir la foto." });
    next();
  }),
  handle19(async (req) => {
    const files = req.files || {};
    const userId = uid17(req);
    const byKind = {};
    for (const [field, kind] of Object.entries(FIELDS)) {
      const f = files[field]?.[0];
      if (f) byKind[kind] = `${userId}/${f.filename}`;
    }
    return { identity: await saveIdentityPhotos(userId, byKind) };
  })
);
router20.get("/admin/list", requireAppRole(["admin"]), handle19(async (req) => ({
  items: await listIdentityForAdmin(req.query.status)
})));
router20.get("/admin/:userId/photo/:kind", requireAppRole(["admin"]), async (req, res) => {
  try {
    const full = await resolveIdentityPhoto(req.params.userId, req.params.kind);
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(full);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    res.status(500).json({ success: false, message: "Error del servidor. Intenta de nuevo." });
  }
});
router20.post("/admin/:userId/review", requireAppRole(["admin"]), handle19(async (req) => {
  await reviewIdentity(req.params.userId, uid17(req), req.body?.approve, req.body?.reason);
  return {};
}));
router20.post("/admin/:userId/ban", requireAppRole(["admin"]), handle19(async (req) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (reason.length < 5) throw new HttpError(400, "Escribe el motivo del bloqueo.");
  await withTransaction((conn) => banUser(conn, req.params.userId, reason, uid17(req)));
  return {};
}));
var identity_routes_default = router20;

// server/routes/index.ts
var router21 = (0, import_express21.Router)();
router21.use("/auth", auth_routes_default);
router21.use("/rides", ride_routes_default);
router21.use("/rides", ride_evidence_routes_default);
router21.use("/rides", destination_change_routes_default);
router21.use("/rides", dispute_routes_default);
router21.use("/wallet", wallet_routes_default);
router21.use("/topups", topup_routes_default);
router21.use("/pricing", pricing_routes_default);
router21.use("/geo", geo_routes_default);
router21.use("/restaurants", restaurants_routes_default);
router21.use("/admin", admin_routes_default);
router21.use("/driver", driver_documents_routes_default);
router21.use("/driver-safety", driver_safety_routes_default);
router21.use("/push", push_routes_default);
router21.use("/taxi", taxi_routes_default);
router21.use("/entrepreneur", entrepreneur_routes_default);
router21.use("/zenith-route", zenith_route_routes_default);
router21.use("/tips", tip_routes_default);
router21.use("/driver-rewards", driver_rewards_routes_default);
router21.use("/identity", identity_routes_default);
var routes_default = router21;

// server/app.ts
var createApp = () => {
  const app = (0, import_express22.default)();
  app.set("trust proxy", 1);
  app.use(requestContext);
  app.use(import_express22.default.json({ limit: "1mb" }));
  app.use(import_express22.default.urlencoded({ extended: true, limit: "1mb" }));
  configureSecurity(app);
  const api = (0, import_express22.Router)();
  api.get("/api/health", (req, res) => {
    res.json({ status: "ok", message: "Z\xE9nith Enterprise Backend Running" });
  });
  api.use("/api", routes_default);
  api.all("/api/*", notFoundHandler);
  const basePath = (process.env.BASE_PATH || "").replace(/\/+$/, "");
  if (basePath) app.use(basePath, api);
  app.use(api);
  app.use(errorHandler);
  return app;
};

// server/realtime/hub.ts
var import_ws = require("ws");
var AUTH_TIMEOUT_MS = 1e4;
var PING_MS = 25e3;
var RealtimeHub = class {
  constructor(paths) {
    this.paths = paths;
    this.wss = new import_ws.WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
    this.byUser = /* @__PURE__ */ new Map();
    this.wss.on("connection", (ws) => this.onConnection(ws));
    this.unsubscribe = onRealtime((userId, event3) => this.send(userId, event3));
    this.pingTimer = setInterval(() => this.heartbeat(), PING_MS);
    this.pingTimer.unref();
  }
  /** Conecta el hub al servidor HTTP: solo atiende la ruta del WebSocket. */
  attach(server) {
    server.on("upgrade", (req, socket, head) => {
      const url = (req.url || "").split("?")[0].replace(/\/+$/, "");
      if (!this.paths.includes(url)) {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit("connection", ws, req));
    });
    return this;
  }
  /** Cuántas conexiones activas tiene un usuario (para pruebas y diagnóstico). */
  connectionsOf(userId) {
    return this.byUser.get(userId)?.size || 0;
  }
  close() {
    clearInterval(this.pingTimer);
    this.unsubscribe();
    for (const set of this.byUser.values()) for (const ws of set) ws.terminate();
    this.byUser.clear();
    this.wss.close();
  }
  onConnection(ws) {
    ws.alive = true;
    ws.on("pong", () => {
      ws.alive = true;
    });
    const authTimer = setTimeout(() => ws.close(4001, "auth timeout"), AUTH_TIMEOUT_MS);
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === "auth" && !ws.userId) {
        try {
          const claims = verifyAccessToken(String(msg.token || ""));
          clearTimeout(authTimer);
          ws.userId = claims.sub;
          if (!this.byUser.has(claims.sub)) this.byUser.set(claims.sub, /* @__PURE__ */ new Set());
          this.byUser.get(claims.sub)?.add(ws);
          markOnline(claims.sub);
          ws.send(JSON.stringify({ type: "ready", userId: claims.sub }));
        } catch {
          ws.close(4001, "auth failed");
        }
      }
    });
    ws.on("close", () => {
      clearTimeout(authTimer);
      if (ws.userId) {
        const set = this.byUser.get(ws.userId);
        set?.delete(ws);
        if (set && set.size === 0) this.byUser.delete(ws.userId);
        markOffline(ws.userId);
      }
    });
    ws.on("error", () => ws.terminate());
  }
  send(userId, event3) {
    const set = this.byUser.get(userId);
    if (!set) return;
    const data = JSON.stringify(event3);
    for (const ws of set) if (ws.readyState === import_ws.WebSocket.OPEN) ws.send(data);
  }
  heartbeat() {
    for (const ws of this.wss.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
  }
};
var realtimePaths = () => {
  const base = (process.env.BASE_PATH || "").replace(/\/+$/, "");
  return base ? [`${base}/ws`, "/ws"] : ["/ws"];
};

// server/config/env-check.ts
var checkEnv = () => {
  const issues = [];
  const isProd = process.env.NODE_ENV === "production";
  for (const name of ["DB_USER", "DB_PASSWORD", "DB_NAME"]) {
    if (!process.env[name]) {
      issues.push({ name, message: `Falta ${name} para conectar a MySQL.`, fatal: isProd });
    }
  }
  try {
    jwtSecret();
  } catch (err) {
    issues.push({ name: "JWT_SECRET", message: err.message, fatal: true });
  }
  try {
    otpSecret();
  } catch (err) {
    issues.push({ name: "OTP_SECRET", message: err.message, fatal: isProd });
  }
  try {
    getPricingSecret();
  } catch (err) {
    issues.push({ name: "PRICING_HMAC_SECRET", message: err.message, fatal: isProd });
  }
  if ((process.env.ROUTE_PROVIDER || "").toLowerCase() === "google") {
    if (!process.env.GOOGLE_MAPS_PLATFORM_KEY && !process.env.GOOGLE_MAPS_API_KEY) {
      issues.push({
        name: "GOOGLE_MAPS_PLATFORM_KEY",
        message: "ROUTE_PROVIDER=google pero falta la clave; las cotizaciones de ruta fallar\xE1n con 502.",
        fatal: isProd
      });
    }
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    issues.push({ name: "VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY", message: "Las notificaciones push quedar\xE1n deshabilitadas (degradado, no fatal).", fatal: false });
  }
  if (isProd && !process.env.FRONTEND_URL) {
    issues.push({ name: "FRONTEND_URL", message: "CORS quedar\xE1 abierto a cualquier origen (*) en producci\xF3n.", fatal: false });
  }
  return issues;
};
var assertEnvOrExit = (log) => {
  const issues = checkEnv();
  for (const issue of issues) {
    log(issue.fatal ? "error" : "warn", `[ENV] ${issue.name}: ${issue.message}`, { variable: issue.name, fatal: issue.fatal });
  }
  const fatal = issues.filter((i) => i.fatal);
  if (fatal.length > 0) {
    console.error(
      `No se puede iniciar Z\xC9NITH: faltan variables de entorno obligatorias: ${fatal.map((f) => f.name).join(", ")}.`
    );
    process.exit(1);
  }
};

// server.ts
assertEnvOrExit((level, message, meta) => logger[level](message, meta));
var httpServer;
var shuttingDown = false;
var gracefulShutdown = async (exitCode) => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    DispatchService.stopSweeper();
    WaitEscalationService.stopSweeper();
    ScheduledTaxiService.stopSweeper();
    DriverRewardsService.stopSweeper();
    if (httpServer) await new Promise((resolve) => httpServer.close(() => resolve()));
    await closePool();
  } catch (err) {
    logger.error("shutdown_error", { error: err.message });
  } finally {
    process.exit(exitCode);
  }
};
process.on("unhandledRejection", (reason) => {
  logger.error("unhandled_rejection", {
    error: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : void 0
  });
  void gracefulShutdown(1);
});
process.on("uncaughtException", (err) => {
  logger.error("uncaught_exception", { error: err.message, stack: err.stack });
  void gracefulShutdown(1);
});
process.on("SIGTERM", () => void gracefulShutdown(0));
process.on("SIGINT", () => void gracefulShutdown(0));
async function startServer() {
  const app = createApp();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3e3;
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = import_path11.default.join(process.cwd(), "dist");
    app.use(import_express23.default.static(distPath));
    app.get("*", (req, res) => {
      if (req.path.includes("/api/")) {
        return res.status(404).json({ success: false, message: "Ruta no encontrada." });
      }
      res.sendFile(import_path11.default.join(distPath, "index.html"));
    });
  }
  if (process.env.DB_NAME) DispatchService.startSweeper();
  if (process.env.DB_NAME) WaitEscalationService.startSweeper();
  if (process.env.DB_NAME) ScheduledTaxiService.startSweeper();
  if (process.env.DB_NAME) DriverRewardsService.startSweeper();
  httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Z\xE9nith Backend Server running on http://localhost:${PORT}`);
  });
  new RealtimeHub(realtimePaths()).attach(httpServer);
}
startServer();
//# sourceMappingURL=server.cjs.map
