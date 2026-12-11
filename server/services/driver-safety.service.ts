/**
 * ZÉNITH — CATÁLOGO DE INCIDENCIAS, DENUNCIAS, HISTORIAL DE SEGURIDAD Y
 * RESTRICCIONES PREVENTIVAS (audit #11, #42-#50).
 *
 * Ninguna denuncia sanciona sola: toda restricción/suspensión nace de
 * `decideIncident`, una decisión humana de un admin. Se apoya en columnas
 * YA existentes y YA conectadas al despacho (no se toca dispatch.service.ts
 * ni driver.service.ts):
 *   - driver_profiles.suspended_until -> excluye del despacho mientras dure
 *     (expira sola, sin barrido: dispatch ya compara contra NOW()).
 *   - driver_profiles.status='SUSPENDED' -> excluye del despacho hasta que
 *     un admin lo reactive (falta grave confirmada).
 *   - users.is_blocked -> expulsión definitiva (ya bloquea login y pedidos).
 *
 * Restricción preventiva: máx. 24h al aplicarla, una sola extensión de hasta
 * 24h más autorizada por un admin ("supervisor"), tope total 48h desde el
 * inicio original.
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { HttpError } from './http-error';

export type IncidentCategory = 'CONDUCTA_INAPROPIADA' | 'MANEJO_TEMERARIO' | 'ALTERACION_PEDIDO' | 'AGRESION' | 'FRAUDE' | 'OTRO';
export type IncidentStatus = 'PENDING' | 'UNDER_REVIEW' | 'CONFIRMED' | 'DISMISSED' | 'FALSE_REPORT';
const CATEGORIES: IncidentCategory[] = ['CONDUCTA_INAPROPIADA', 'MANEJO_TEMERARIO', 'ALTERACION_PEDIDO', 'AGRESION', 'FRAUDE', 'OTRO'];

const MAX_INITIAL_HOURS = 24;
const MAX_TOTAL_HOURS = 48;

export interface IncidentView {
  id: string;
  driverId: string;
  rideId: string | null;
  reportedBy: string;
  reporterRole: 'SOLICITANTE' | 'ADMIN' | 'SYSTEM';
  category: IncidentCategory;
  description: string;
  status: IncidentStatus;
  driverResponse: string | null;
  driverRespondedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface RestrictionView {
  id: string;
  driverId: string;
  incidentId: string | null;
  reason: string;
  appliedBy: string;
  startsAt: string;
  endsAt: string;
  extended: boolean;
  liftedAt: string | null;
  active: boolean;
  createdAt: string;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const cleanText = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

const toIncidentView = (r: RowDataPacket): IncidentView => ({
  id: String(r.id),
  driverId: String(r.driver_id),
  rideId: r.ride_id ?? null,
  reportedBy: String(r.reported_by),
  reporterRole: r.reporter_role,
  category: r.category,
  description: String(r.description),
  status: r.status,
  driverResponse: r.driver_response ?? null,
  driverRespondedAt: toIso(r.driver_responded_at),
  decidedBy: r.decided_by ?? null,
  decidedAt: toIso(r.decided_at),
  decisionNote: r.decision_note ?? null,
  createdAt: toIso(r.created_at) || '',
});

const toRestrictionView = (r: RowDataPacket): RestrictionView => ({
  id: String(r.id),
  driverId: String(r.driver_id),
  incidentId: r.incident_id ?? null,
  reason: String(r.reason),
  appliedBy: String(r.applied_by),
  startsAt: toIso(r.starts_at) || '',
  endsAt: toIso(r.ends_at) || '',
  extended: Boolean(r.extended),
  liftedAt: toIso(r.lifted_at),
  active: !r.lifted_at && new Date(r.ends_at).getTime() > Date.now(),
  createdAt: toIso(r.created_at) || '',
});

const adminAudit = async (conn: PoolConnection, adminId: string, action: string, targetId: string, details: Record<string, unknown>) => {
  await conn.execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [adminId, 'ADMIN', action, 'driver_safety', targetId, JSON.stringify(details)]
  );
};

/**
 * Migración 031: un reclamo del cliente por robo o producto incompleto CONGELA al
 * motorizado (sale del despacho) hasta que el admin lo revise. Se levanta con
 * "Levantar suspensión" del panel admin (liftSuspension).
 */
export const FREEZING_DISPUTE_CATEGORIES = ['PRODUCTO', 'SEGURIDAD'];
export const FREEZING_INCIDENT_CATEGORIES = ['ALTERACION_PEDIDO', 'FRAUDE'];

export const freezeDriverForClaim = async (
  exec: Pick<PoolConnection, 'execute'>, driverId: string, source: 'DISPUTE' | 'INCIDENT', refId: string, reporterId: string,
): Promise<void> => {
  await exec.execute(`UPDATE driver_profiles SET status = 'SUSPENDED' WHERE user_id = ? AND status = 'APPROVED'`, [driverId]);
  await exec.execute(`UPDATE drivers_online SET status = 'OFFLINE' WHERE driver_id = ? AND status = 'AVAILABLE'`, [driverId]);
  await exec.execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [reporterId, 'SOLICITANTE', 'DRIVER_FROZEN_BY_CLAIM', 'driver_safety', driverId, JSON.stringify({ source, refId })]
  );
};

export class DriverSafetyService {
  /** Denuncia formal. El cliente solo puede denunciar sobre un pedido suyo con ese motorizado. */
  static async fileIncident(
    reporterId: string, reporterRole: 'SOLICITANTE' | 'ADMIN', driverId: string,
    category: unknown, description: unknown, rideId?: string
  ): Promise<IncidentView> {
    if (!CATEGORIES.includes(category as IncidentCategory)) throw new HttpError(400, 'Categoría de incidencia inválida.');
    const desc = cleanText(description, 1000);
    if (!desc) throw new HttpError(400, 'Describe lo ocurrido.');
    const pool = getPool();

    if (rideId) {
      const [rows] = await pool.query<RowDataPacket[]>('SELECT passenger_id, driver_id FROM rides WHERE id = ?', [rideId]);
      const ride = rows[0];
      if (!ride) throw new HttpError(404, 'Pedido no encontrado.');
      if (reporterRole === 'SOLICITANTE' && ride.passenger_id !== reporterId) throw new HttpError(403, 'No puedes denunciar sobre un pedido que no es tuyo.');
      if (String(ride.driver_id) !== driverId) throw new HttpError(400, 'Ese motorizado no corresponde a ese pedido.');
    }
    const [drv] = await pool.query<RowDataPacket[]>('SELECT user_id FROM driver_profiles WHERE user_id = ?', [driverId]);
    if (!drv[0]) throw new HttpError(404, 'Motorizado no encontrado.');

    const id = crypto.randomUUID();
    await pool.execute(
      `INSERT INTO driver_safety_incidents (id, driver_id, ride_id, reported_by, reporter_role, category, description)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, driverId, rideId ?? null, reporterId, reporterRole, category as string, desc]
    );
    if (reporterRole === 'SOLICITANTE' && FREEZING_INCIDENT_CATEGORIES.includes(String(category))) {
      await freezeDriverForClaim(pool, driverId, 'INCIDENT', id, reporterId);
    }
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM driver_safety_incidents WHERE id = ?', [id]);
    return toIncidentView(rows[0]);
  }

  /** Historial de seguridad del motorizado (todas sus denuncias, cualquier estado). */
  static async listForDriver(driverId: string): Promise<IncidentView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      'SELECT * FROM driver_safety_incidents WHERE driver_id = ? ORDER BY created_at DESC', [driverId]
    );
    return rows.map(toIncidentView);
  }

  static async list(status?: IncidentStatus): Promise<IncidentView[]> {
    const pool = getPool();
    const [rows] = status
      ? await pool.query<RowDataPacket[]>('SELECT * FROM driver_safety_incidents WHERE status = ? ORDER BY created_at ASC', [status])
      : await pool.query<RowDataPacket[]>(`SELECT * FROM driver_safety_incidents ORDER BY FIELD(status,'PENDING','UNDER_REVIEW','CONFIRMED','DISMISSED','FALSE_REPORT'), created_at ASC`);
    return rows.map(toIncidentView);
  }

  /** Derecho de respuesta del afectado: una sola vez, mientras no haya decisión. */
  static async respond(incidentId: string, driverId: string, response: unknown): Promise<IncidentView> {
    const text = cleanText(response, 1000);
    if (!text) throw new HttpError(400, 'Escribe tu respuesta.');
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_safety_incidents WHERE id = ? FOR UPDATE', [incidentId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, 'Denuncia no encontrada.');
      if (r.driver_id !== driverId) throw new HttpError(403, 'Esta denuncia no es sobre ti.');
      if (r.driver_response) throw new HttpError(409, 'Ya enviaste tu respuesta.');
      if (!['PENDING', 'UNDER_REVIEW'].includes(String(r.status))) throw new HttpError(400, 'Esta denuncia ya fue resuelta.');
      await conn.execute('UPDATE driver_safety_incidents SET driver_response = ?, driver_responded_at = NOW(3), status = \'UNDER_REVIEW\' WHERE id = ?', [text, incidentId]);
      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_safety_incidents WHERE id = ?', [incidentId]);
      return toIncidentView(r2[0]);
    });
  }

  /**
   * Decisión humana de un admin. Puede, opcionalmente, aplicar una restricción
   * temporal o confirmar una suspensión grave — nunca pasa nada automático.
   */
  static async decide(
    incidentId: string, adminId: string, decision: IncidentStatus, note: unknown,
    action?: { type: 'RESTRICTION'; hours: number } | { type: 'SUSPENSION' }
  ): Promise<IncidentView> {
    if (!['CONFIRMED', 'DISMISSED', 'FALSE_REPORT'].includes(decision)) throw new HttpError(400, 'Decisión inválida.');
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_safety_incidents WHERE id = ? FOR UPDATE', [incidentId]);
      const r = rows[0];
      if (!r) throw new HttpError(404, 'Denuncia no encontrada.');
      if (['CONFIRMED', 'DISMISSED', 'FALSE_REPORT'].includes(String(r.status))) throw new HttpError(409, 'Esta denuncia ya fue resuelta.');

      await conn.execute(
        'UPDATE driver_safety_incidents SET status = ?, decided_by = ?, decided_at = NOW(3), decision_note = ? WHERE id = ?',
        [decision, adminId, cleanText(note, 500) ?? null, incidentId]
      );
      await adminAudit(conn, adminId, `SAFETY_INCIDENT_${decision}`, incidentId, { driverId: r.driver_id });

      if (decision === 'CONFIRMED' && action?.type === 'RESTRICTION') {
        await DriverSafetyService._applyRestrictionTx(conn, String(r.driver_id), adminId, action.hours, 'Decisión sobre denuncia', incidentId);
      } else if (decision === 'CONFIRMED' && action?.type === 'SUSPENSION') {
        await conn.execute(`UPDATE driver_profiles SET status = 'SUSPENDED' WHERE user_id = ?`, [r.driver_id]);
        await adminAudit(conn, adminId, 'DRIVER_SUSPENDED', String(r.driver_id), { incidentId });
      }
      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_safety_incidents WHERE id = ?', [incidentId]);
      return toIncidentView(r2[0]);
    });
  }

  private static async _applyRestrictionTx(
    conn: PoolConnection, driverId: string, adminId: string, hours: number, reason: string, incidentId?: string
  ): Promise<void> {
    const h = Math.min(Math.max(1, Math.round(hours)), MAX_INITIAL_HOURS);
    const [active] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM driver_restrictions WHERE driver_id = ? AND lifted_at IS NULL AND ends_at > NOW(3) FOR UPDATE`, [driverId]
    );
    if (active[0]) throw new HttpError(409, 'El motorizado ya tiene una restricción activa; extiéndela en vez de crear otra.');
    const id = crypto.randomUUID();
    await conn.execute(
      `INSERT INTO driver_restrictions (id, driver_id, incident_id, reason, applied_by, ends_at)
       VALUES (?, ?, ?, ?, ?, NOW(3) + INTERVAL ? HOUR)`,
      [id, driverId, incidentId ?? null, reason.slice(0, 500), adminId, h]
    );
    await conn.execute(`UPDATE driver_profiles SET suspended_until = NOW(3) + INTERVAL ? HOUR WHERE user_id = ?`, [h, driverId]);
  }

  /** Restricción preventiva directa (sin pasar por una denuncia), máx. 24h. */
  static async applyRestriction(driverId: string, adminId: string, hours: unknown, reason: unknown): Promise<RestrictionView> {
    const h = Number(hours);
    if (!Number.isFinite(h) || h <= 0) throw new HttpError(400, 'Indica cuántas horas (máximo 24).');
    const r = cleanText(reason, 500);
    if (!r) throw new HttpError(400, 'Escribe el motivo de la restricción.');
    return withTransaction(async (conn) => {
      const [drv] = await conn.query<RowDataPacket[]>('SELECT user_id FROM driver_profiles WHERE user_id = ? FOR UPDATE', [driverId]);
      if (!drv[0]) throw new HttpError(404, 'Motorizado no encontrado.');
      await DriverSafetyService._applyRestrictionTx(conn, driverId, adminId, h, r);
      await adminAudit(conn, adminId, 'DRIVER_RESTRICTED', driverId, { hours: Math.min(h, MAX_INITIAL_HOURS), reason: r });
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM driver_restrictions WHERE driver_id = ? ORDER BY created_at DESC LIMIT 1', [driverId]
      );
      return toRestrictionView(rows[0]);
    });
  }

  /** Extensión excepcional, autorizada por otro admin ("supervisor"), hasta el tope de 48h totales. Una sola vez. */
  static async extendRestriction(restrictionId: string, supervisorId: string, extraHours: unknown, reason: unknown): Promise<RestrictionView> {
    const extra = Number(extraHours);
    if (!Number.isFinite(extra) || extra <= 0) throw new HttpError(400, 'Indica cuántas horas adicionales.');
    const r = cleanText(reason, 500);
    if (!r) throw new HttpError(400, 'Escribe el motivo de la extensión.');
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_restrictions WHERE id = ? FOR UPDATE', [restrictionId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, 'Restricción no encontrada.');
      if (row.lifted_at || new Date(row.ends_at).getTime() <= Date.now()) throw new HttpError(400, 'Esta restricción ya no está activa.');
      if (row.extended) throw new HttpError(409, 'Esta restricción ya tuvo su única extensión posible.');

      const totalHours = (new Date(row.ends_at).getTime() - new Date(row.starts_at).getTime()) / 3_600_000;
      const cappedExtra = Math.min(extra, MAX_TOTAL_HOURS - totalHours);
      if (cappedExtra <= 0) throw new HttpError(400, `No se puede extender: el tope total es de ${MAX_TOTAL_HOURS}h desde el inicio.`);

      await conn.execute(
        `UPDATE driver_restrictions SET ends_at = ends_at + INTERVAL ? HOUR, extended = 1, extended_by = ?, extension_reason = ?, extended_at = NOW(3) WHERE id = ?`,
        [cappedExtra, supervisorId, r, restrictionId]
      );
      await conn.execute(`UPDATE driver_profiles SET suspended_until = suspended_until + INTERVAL ? HOUR WHERE user_id = ?`, [cappedExtra, row.driver_id]);
      await adminAudit(conn, supervisorId, 'DRIVER_RESTRICTION_EXTENDED', restrictionId, { extraHours: cappedExtra, reason: r });
      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_restrictions WHERE id = ?', [restrictionId]);
      return toRestrictionView(r2[0]);
    });
  }

  static async liftRestriction(restrictionId: string, adminId: string): Promise<RestrictionView> {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_restrictions WHERE id = ? FOR UPDATE', [restrictionId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, 'Restricción no encontrada.');
      if (row.lifted_at) throw new HttpError(409, 'Esta restricción ya estaba levantada.');
      await conn.execute(`UPDATE driver_restrictions SET lifted_by = ?, lifted_at = NOW(3), ends_at = NOW(3) WHERE id = ?`, [adminId, restrictionId]);
      await conn.execute(`UPDATE driver_profiles SET suspended_until = NULL WHERE user_id = ? AND suspended_until > NOW(3)`, [row.driver_id]);
      await adminAudit(conn, adminId, 'DRIVER_RESTRICTION_LIFTED', restrictionId, { driverId: row.driver_id });
      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM driver_restrictions WHERE id = ?', [restrictionId]);
      return toRestrictionView(r2[0]);
    });
  }

  static async listRestrictions(driverId: string): Promise<RestrictionView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      'SELECT * FROM driver_restrictions WHERE driver_id = ? ORDER BY created_at DESC', [driverId]
    );
    return rows.map(toRestrictionView);
  }

  /**
   * Reportes "el conductor me pidió cancelar" (SOS pasajero en TAXI, Fase 2) y
   * puntos de conducta actuales (100 - 20 por cada reporte, piso 0).
   */
  static async pressuredCancelReports(driverId: string): Promise<{
    conductPoints: number;
    reports: { id: string; rideId: string | null; reportedBy: string; createdAt: string }[];
  }> {
    const pool = getPool();
    const [prof] = await pool.query<RowDataPacket[]>('SELECT conduct_points FROM driver_profiles WHERE user_id = ?', [driverId]);
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, ride_id, reported_by, created_at FROM driver_pressured_cancel_reports WHERE driver_id = ? ORDER BY created_at DESC', [driverId]
    );
    return {
      conductPoints: prof[0] ? Number(prof[0].conduct_points) : 100,
      reports: rows.map((r) => ({
        id: String(r.id),
        rideId: r.ride_id ? String(r.ride_id) : null,
        reportedBy: String(r.reported_by),
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      })),
    };
  }

  /** Suspensión por falta grave confirmada (distinta de la restricción temporal: no expira sola). */
  static async suspend(driverId: string, adminId: string, reason: unknown): Promise<void> {
    const r = cleanText(reason, 500);
    if (!r) throw new HttpError(400, 'Escribe el motivo de la suspensión.');
    const pool = getPool();
    const [res] = await pool.execute(`UPDATE driver_profiles SET status = 'SUSPENDED' WHERE user_id = ?`, [driverId]);
    if ((res as { affectedRows: number }).affectedRows === 0) throw new HttpError(404, 'Motorizado no encontrado.');
    await pool.execute(
      'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
      [adminId, 'ADMIN', 'DRIVER_SUSPENDED', 'driver_safety', driverId, JSON.stringify({ reason: r })]
    );
  }

  static async liftSuspension(driverId: string, adminId: string): Promise<void> {
    const pool = getPool();
    const [res] = await pool.execute(`UPDATE driver_profiles SET status = 'APPROVED' WHERE user_id = ? AND status = 'SUSPENDED'`, [driverId]);
    if ((res as { affectedRows: number }).affectedRows === 0) throw new HttpError(409, 'Este motorizado no está suspendido.');
    await pool.execute(
      'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
      [adminId, 'ADMIN', 'DRIVER_SUSPENSION_LIFTED', 'driver_safety', driverId, JSON.stringify({})]
    );
  }

  /** Expulsión definitiva — distinta de la suspensión: bloquea la cuenta entera (login incluido), no solo el despacho. */
  static async expel(driverId: string, adminId: string, reason: unknown): Promise<void> {
    const r = cleanText(reason, 500);
    if (!r) throw new HttpError(400, 'Escribe el motivo de la expulsión.');
    const pool = getPool();
    const [res] = await pool.execute(`UPDATE users SET is_blocked = 1 WHERE id = ?`, [driverId]);
    if ((res as { affectedRows: number }).affectedRows === 0) throw new HttpError(404, 'Usuario no encontrado.');
    await pool.execute(
      'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
      [adminId, 'ADMIN', 'DRIVER_EXPELLED', 'driver_safety', driverId, JSON.stringify({ reason: r })]
    );
  }
}
