/**
 * ZÉNITH — EVIDENCIA FOTOGRÁFICA DEL PEDIDO (audit #2 / #10)
 *
 * Reutiliza la tabla `ride_evidence` que ya existía en schema.sql (sin usar en
 * ningún lado). No se puede sustituir ni borrar una evidencia ya subida: solo
 * INSERT, nunca UPDATE/DELETE desde esta API — así se evita la sustitución o
 * eliminación no autorizada que pide el requisito.
 *
 * "Solicitar evidencia únicamente en pedidos de alto valor o situaciones
 * justificadas": no se bloquea la entrega si falta (eso exigiría tocar el
 * flujo de PIN de ride.service.ts), pero sí se expone `evidenceRecommended`
 * para que la app lo muestre como sugerencia cuando el pedido supera el
 * umbral configurado (ajustable sin migración, vía app_settings).
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { getNumberSetting } from './settings.service';

export const EVIDENCE_UPLOAD_ROOT = path.join(process.cwd(), 'uploads', 'ride-evidence');

export type EvidenceStage = 'PICKUP' | 'DELIVERY' | 'INCIDENT' | 'CUSTODY' | 'RETURN';
const STAGES: EvidenceStage[] = ['PICKUP', 'DELIVERY', 'INCIDENT', 'CUSTODY', 'RETURN'];

export interface EvidenceView {
  id: string;
  rideId: string;
  uploadedBy: string;
  stage: EvidenceStage;
  lat: number | null;
  lng: number | null;
  createdAt: string;
}

const toIso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? ''));

const toView = (r: RowDataPacket): EvidenceView => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  uploadedBy: String(r.uploaded_by),
  stage: r.stage as EvidenceStage,
  lat: r.lat !== null && r.lat !== undefined ? Number(r.lat) : null,
  lng: r.lng !== null && r.lng !== undefined ? Number(r.lng) : null,
  createdAt: toIso(r.created_at),
});

const ridePartiesOrThrow = async (rideId: string, userId: string, isAdmin: boolean) => {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT passenger_id, driver_id, protected_price FROM rides WHERE id = ?', [rideId]
  );
  const r = rows[0];
  if (!r) throw new HttpError(404, 'Pedido no encontrado.');
  const isParty = r.passenger_id === userId || r.driver_id === userId;
  if (!isParty && !isAdmin) throw new HttpError(403, 'No tienes acceso a este pedido.');
  return r;
};

export class RideEvidenceService {
  static async uploadRoot() { return EVIDENCE_UPLOAD_ROOT; }

  static async upload(rideId: string, userId: string, stage: unknown, filePath: string, lat?: unknown, lng?: unknown): Promise<EvidenceView> {
    await ridePartiesOrThrow(rideId, userId, false);
    if (!STAGES.includes(stage as EvidenceStage)) throw new HttpError(400, 'Etapa de evidencia inválida.');
    const la = Number(lat);
    const ln = Number(lng);
    const pool = getPool();
    const [res] = await pool.execute(
      'INSERT INTO ride_evidence (ride_id, uploaded_by, stage, file_path, lat, lng) VALUES (?, ?, ?, ?, ?, ?)',
      [rideId, userId, stage as string, filePath, Number.isFinite(la) ? la : null, Number.isFinite(ln) ? ln : null]
    );
    const id = (res as { insertId: number }).insertId;
    await pool.execute(
      'INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)',
      [rideId, 'SYSTEM', userId, `EVIDENCE_UPLOADED_${stage}`, 'OK']
    );
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM ride_evidence WHERE id = ?', [id]);
    return toView(rows[0]);
  }

  /** Para cliente/motorizado (solo sus propios pedidos) o admin (cualquier pedido). */
  static async list(rideId: string, userId: string, isAdmin: boolean): Promise<EvidenceView[]> {
    await ridePartiesOrThrow(rideId, userId, isAdmin);
    const [rows] = await getPool().query<RowDataPacket[]>(
      'SELECT * FROM ride_evidence WHERE ride_id = ? ORDER BY created_at ASC', [rideId]
    );
    return rows.map(toView);
  }

  /** Umbral informativo de "alto valor"; no bloquea nada, solo sugiere. */
  static async evidenceRecommended(rideId: string): Promise<boolean> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT protected_price FROM rides WHERE id = ?', [rideId]);
    if (!rows[0]) return false;
    const threshold = await getNumberSetting('evidence_recommended_min_price', 80);
    return Number(rows[0].protected_price) >= threshold;
  }

  /** Ruta en disco, validando que el solicitante tenga acceso al pedido dueño de la evidencia. */
  static async resolvePath(evidenceId: string, userId: string, isAdmin: boolean): Promise<string> {
    if (!/^\d+$/.test(evidenceId)) throw new HttpError(400, 'Id inválido.');
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM ride_evidence WHERE id = ?', [evidenceId]);
    const r = rows[0];
    if (!r) throw new HttpError(404, 'No encontrado.');
    await ridePartiesOrThrow(String(r.ride_id), userId, isAdmin);
    const full = path.join(EVIDENCE_UPLOAD_ROOT, String(r.file_path));
    if (!full.startsWith(EVIDENCE_UPLOAD_ROOT) || !fs.existsSync(full)) throw new HttpError(404, 'Archivo no encontrado.');
    return full;
  }

  static randomName(ext: string) { return `${crypto.randomBytes(8).toString('hex')}.${ext}`; }
}
