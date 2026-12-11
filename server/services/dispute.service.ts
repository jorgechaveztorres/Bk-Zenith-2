/**
 * ZÉNITH — RECLAMACIONES FORMALES Y APELACIONES (audit #10, #35-#41)
 *
 * Reclamación posterior al servicio (COMPLETED o CANCELLED). La "investigación"
 * solo LEE datos que ya existen (PIN verificado, horarios, evidencia fotográfica,
 * chat/SOS) — no agrega tracking nuevo. La resolución económica es una
 * PROPUESTA para soporte: nunca mueve wallet.service.ts ni comisiones por sí
 * misma (eso lo decide y ejecuta aparte quien tenga acceso a wallet, si
 * corresponde). Dos niveles de apelación (supervisor / administrador superior),
 * cada uno con su propio plazo de 48h desde que se notifica la decisión previa.
 * Esta app solo tiene un nivel de rol "admin"; el nivel de apelación se modela
 * como un campo (level) para no inventar un sistema de permisos nuevo.
 */
import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { withTransaction, getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { freezeDriverForClaim, FREEZING_DISPUTE_CATEGORIES } from './driver-safety.service';

const APPEAL_WINDOW_HOURS = 48;
type DisputeCategory = 'COBRO' | 'SERVICIO' | 'SEGURIDAD' | 'PRODUCTO' | 'OTRO';
const CATEGORIES: DisputeCategory[] = ['COBRO', 'SERVICIO', 'SEGURIDAD', 'PRODUCTO', 'OTRO'];

export interface DisputeView {
  id: string;
  rideId: string;
  filedBy: string;
  filerRole: 'SOLICITANTE' | 'MOTORIZADO';
  category: DisputeCategory;
  description: string;
  proposedAdjustment: number | null;
  status: 'OPEN' | 'DECIDED' | 'APPEALED_SUPERVISOR' | 'APPEALED_ADMIN' | 'CLOSED';
  decision: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNotifiedAt: string | null;
  createdAt: string;
}

export interface AppealView {
  id: string;
  disputeId: string;
  level: 'SUPERVISOR' | 'ADMIN_SUPERIOR';
  filedBy: string;
  reason: string;
  status: 'PENDING' | 'DECIDED';
  decision: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const cleanText = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

const toView = (r: RowDataPacket): DisputeView => ({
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
  decidedAt: toIso(r.decided_at),
  decisionNotifiedAt: toIso(r.decision_notified_at),
  createdAt: toIso(r.created_at) || '',
});

const toAppealView = (r: RowDataPacket): AppealView => ({
  id: String(r.id),
  disputeId: String(r.dispute_id),
  level: r.level,
  filedBy: String(r.filed_by),
  reason: String(r.reason),
  status: r.status,
  decision: r.decision ?? null,
  decidedBy: r.decided_by ?? null,
  decidedAt: toIso(r.decided_at),
  createdAt: toIso(r.created_at) || '',
});

export class DisputeService {
  static async file(
    rideId: string, userId: string, category: unknown, description: unknown, proposedAdjustment?: unknown
  ): Promise<DisputeView> {
    if (!CATEGORIES.includes(category as DisputeCategory)) throw new HttpError(400, 'Categoría de reclamo inválida.');
    const desc = cleanText(description, 1500);
    if (!desc) throw new HttpError(400, 'Describe tu reclamo.');
    const adj = proposedAdjustment === undefined || proposedAdjustment === null || proposedAdjustment === ''
      ? null : Number(proposedAdjustment);
    if (adj !== null && (!Number.isFinite(adj) || adj < 0)) throw new HttpError(400, 'Monto propuesto inválido.');

    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT passenger_id, driver_id, status FROM rides WHERE id = ?', [rideId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, 'Pedido no encontrado.');
      const isPassenger = r.passenger_id === userId;
      const isDriver = r.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, 'No puedes reclamar sobre un pedido que no es tuyo.');
      if (!['COMPLETED', 'CANCELLED', 'ENDED_EARLY'].includes(String(r.status))) throw new HttpError(400, 'Solo se puede reclamar sobre un pedido ya terminado.');

      const [existing] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM disputes WHERE ride_id = ? AND filed_by = ? AND status NOT IN ('CLOSED') LIMIT 1`, [rideId, userId]
      );
      if (existing[0]) throw new HttpError(409, 'Ya tienes un reclamo abierto sobre este pedido.');

      const id = crypto.randomUUID();
      const filerRole: 'SOLICITANTE' | 'MOTORIZADO' = isPassenger ? 'SOLICITANTE' : 'MOTORIZADO';
      await conn.execute(
        `INSERT INTO disputes (id, ride_id, filed_by, filer_role, category, description, proposed_adjustment) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, rideId, userId, filerRole, category as string, desc, adj]
      );
      await conn.execute(
        'INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)',
        [rideId, filerRole, userId, 'DISPUTE_FILED', 'OK']
      );
      // Migración 031: reclamo del cliente por robo/seguridad o producto incompleto -> congela al motorizado.
      if (isPassenger && r.driver_id && FREEZING_DISPUTE_CATEGORIES.includes(String(category))) {
        await freezeDriverForClaim(conn, String(r.driver_id), 'DISPUTE', id, userId);
      }
      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM disputes WHERE id = ?', [id]);
      return toView(r2[0]);
    });
  }

  static async get(disputeId: string, userId: string, isAdmin: boolean): Promise<DisputeView> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM disputes WHERE id = ?', [disputeId]);
    const r = rows[0];
    if (!r) throw new HttpError(404, 'Reclamo no encontrado.');
    if (!isAdmin && r.filed_by !== userId) throw new HttpError(403, 'No tienes acceso a este reclamo.');
    return toView(r);
  }

  static async listMine(userId: string): Promise<DisputeView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM disputes WHERE filed_by = ? ORDER BY created_at DESC', [userId]);
    return rows.map(toView);
  }

  static async listForAdmin(status?: string): Promise<DisputeView[]> {
    const pool = getPool();
    const [rows] = status
      ? await pool.query<RowDataPacket[]>('SELECT * FROM disputes WHERE status = ? ORDER BY created_at ASC', [status])
      : await pool.query<RowDataPacket[]>(`SELECT * FROM disputes ORDER BY FIELD(status,'OPEN','APPEALED_SUPERVISOR','APPEALED_ADMIN','DECIDED','CLOSED'), created_at ASC`);
    return rows.map(toView);
  }

  /**
   * Expediente de investigación: solo lectura de lo que ya existe (PIN, GPS,
   * horarios, evidencia). Nunca escribe nada.
   */
  static async investigate(disputeId: string): Promise<Record<string, unknown>> {
    const pool = getPool();
    const [d] = await pool.query<RowDataPacket[]>('SELECT * FROM disputes WHERE id = ?', [disputeId]);
    if (!d[0]) throw new HttpError(404, 'Reclamo no encontrado.');
    const rideId = String(d[0].ride_id);
    const [ride] = await pool.query<RowDataPacket[]>(
      `SELECT status, otp_verified, delivery_otp_verified, pickup_arrived_at, destination_arrived_at,
              started_at, completed_at, driver_lat, driver_lng, protected_price, cancel_reason
       FROM rides WHERE id = ?`, [rideId]
    );
    const [evidence] = await pool.query<RowDataPacket[]>('SELECT id, stage, created_at FROM ride_evidence WHERE ride_id = ? ORDER BY created_at ASC', [rideId]);
    const [chatCount] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM chat_messages WHERE ride_id = ?', [rideId]);
    const [sosCount] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM emergency_events WHERE ride_id = ?', [rideId]);
    const [events] = await pool.query<RowDataPacket[]>('SELECT actor_role, action, result, created_at FROM operational_events WHERE ride_id = ? ORDER BY created_at ASC', [rideId]);
    return {
      ride: ride[0] ?? null,
      evidenceCount: evidence.length,
      evidence,
      chatMessageCount: Number(chatCount[0]?.n || 0),
      sosEventCount: Number(sosCount[0]?.n || 0),
      operationalEvents: events,
    };
  }

  /** Decisión humana obligatoria de soporte. */
  static async decide(disputeId: string, adminId: string, decision: unknown): Promise<DisputeView> {
    const text = cleanText(decision, 1000);
    if (!text) throw new HttpError(400, 'Escribe la decisión.');
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM disputes WHERE id = ? FOR UPDATE', [disputeId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, 'Reclamo no encontrado.');
      if (r.status === 'CLOSED') throw new HttpError(409, 'Este reclamo ya está cerrado.');
      await conn.execute(
        `UPDATE disputes SET status = 'DECIDED', decision = ?, decided_by = ?, decided_at = NOW(3), decision_notified_at = NOW(3) WHERE id = ?`,
        [text, adminId, disputeId]
      );
      await conn.execute(
        'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
        [adminId, 'ADMIN', 'DISPUTE_DECIDED', 'dispute', disputeId, JSON.stringify({ rideId: r.ride_id })]
      );
      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM disputes WHERE id = ?', [disputeId]);
      return toView(r2[0]);
    });
  }

  /** Apelación de cliente o motorizado, dentro de las 48h desde la última notificación. */
  static async appeal(disputeId: string, userId: string, reason: unknown): Promise<AppealView> {
    const text = cleanText(reason, 1000);
    if (!text) throw new HttpError(400, 'Explica por qué apelas.');
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM disputes WHERE id = ? FOR UPDATE', [disputeId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, 'Reclamo no encontrado.');

      const [rideRows] = await conn.query<RowDataPacket[]>('SELECT passenger_id, driver_id FROM rides WHERE id = ?', [r.ride_id]);
      const ride = rideRows[0];
      if (!ride || (ride.passenger_id !== userId && ride.driver_id !== userId)) throw new HttpError(403, 'No puedes apelar este reclamo.');

      if (r.status !== 'DECIDED') throw new HttpError(400, 'Solo se puede apelar un reclamo ya decidido.');
      if (!r.decision_notified_at) throw new HttpError(400, 'Aún no se notificó la decisión.');
      const deadline = new Date(r.decision_notified_at).getTime() + APPEAL_WINDOW_HOURS * 3_600_000;
      if (Date.now() > deadline) throw new HttpError(400, `El plazo de ${APPEAL_WINDOW_HOURS}h para apelar ya venció.`);

      const [priorAppeals] = await conn.query<RowDataPacket[]>('SELECT level FROM dispute_appeals WHERE dispute_id = ? ORDER BY created_at DESC', [disputeId]);
      const level: 'SUPERVISOR' | 'ADMIN_SUPERIOR' = priorAppeals.length === 0 ? 'SUPERVISOR'
        : priorAppeals[0].level === 'SUPERVISOR' ? 'ADMIN_SUPERIOR' : (() => { throw new HttpError(409, 'Ya se agotaron las instancias de apelación.'); })();

      const [openAppeal] = await conn.query<RowDataPacket[]>(`SELECT id FROM dispute_appeals WHERE dispute_id = ? AND status = 'PENDING'`, [disputeId]);
      if (openAppeal[0]) throw new HttpError(409, 'Ya hay una apelación pendiente de resolver.');

      const id = crypto.randomUUID();
      await conn.execute(
        `INSERT INTO dispute_appeals (id, dispute_id, level, filed_by, reason) VALUES (?, ?, ?, ?, ?)`,
        [id, disputeId, level, userId, text]
      );
      await conn.execute(`UPDATE disputes SET status = ? WHERE id = ?`, [level === 'SUPERVISOR' ? 'APPEALED_SUPERVISOR' : 'APPEALED_ADMIN', disputeId]);
      const [a2] = await conn.query<RowDataPacket[]>('SELECT * FROM dispute_appeals WHERE id = ?', [id]);
      return toAppealView(a2[0]);
    });
  }

  static async listAppeals(disputeId: string): Promise<AppealView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM dispute_appeals WHERE dispute_id = ? ORDER BY created_at ASC', [disputeId]);
    return rows.map(toAppealView);
  }

  /** Revisión de segunda (supervisor) o tercera (admin superior) instancia. */
  static async decideAppeal(appealId: string, adminId: string, decision: unknown): Promise<AppealView> {
    const text = cleanText(decision, 1000);
    if (!text) throw new HttpError(400, 'Escribe la decisión de la apelación.');
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM dispute_appeals WHERE id = ? FOR UPDATE', [appealId]);
      const a = rows[0];
      if (!a) throw new HttpError(404, 'Apelación no encontrada.');
      if (a.status !== 'PENDING') throw new HttpError(409, 'Esta apelación ya fue resuelta.');

      await conn.execute(`UPDATE dispute_appeals SET status = 'DECIDED', decision = ?, decided_by = ?, decided_at = NOW(3) WHERE id = ?`, [text, adminId, appealId]);
      const nextStatus = a.level === 'ADMIN_SUPERIOR' ? 'CLOSED' : 'DECIDED';
      await conn.execute(
        `UPDATE disputes SET status = ?, decision = ?, decided_by = ?, decided_at = NOW(3), decision_notified_at = NOW(3) WHERE id = ?`,
        [nextStatus, text, adminId, a.dispute_id]
      );
      await conn.execute(
        'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
        [adminId, 'ADMIN', `DISPUTE_APPEAL_${a.level}_DECIDED`, 'dispute', String(a.dispute_id), JSON.stringify({ appealId })]
      );
      const [a2] = await conn.query<RowDataPacket[]>('SELECT * FROM dispute_appeals WHERE id = ?', [appealId]);
      return toAppealView(a2[0]);
    });
  }
}
