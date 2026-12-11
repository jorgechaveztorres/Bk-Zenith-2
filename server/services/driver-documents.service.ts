/**
 * ZÉNITH — DOCUMENTOS DEL MOTORIZADO (vehículo, licencia, fotos)
 *
 * El motorizado llena sus datos y sube la foto de su licencia/brevete y
 * del vehículo. Al enviarlos, su estado pasa a UNDER_REVIEW (si estaba
 * PENDING o REJECTED) para que el admin lo revise con evidencia real,
 * en vez de aprobar solo con el texto de la solicitud.
 */
import fs from 'fs';
import path from 'path';
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { assertDriverIdentity } from './identity.service';

export const UPLOAD_ROOT = path.join(process.cwd(), 'uploads', 'driver-docs');

export type DocumentKind = 'license' | 'vehicle';

export interface DriverProfileView {
  userId: string;
  status: string;
  vehicle: {
    category: string | null;
    plate: string | null;
    brand: string | null;
    model: string | null;
    year: number | null;
    color: string | null;
  };
  licenseNumber: string | null;
  licenseExpiry: string | null;
  yapePlinPhone: string | null;
  hasLicensePhoto: boolean;
  hasVehiclePhoto: boolean;
  documentsSubmittedAt: string | null;
  rejectionReason: string | null;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

const str = (v: unknown, max: number): string | null => {
  const s = typeof v === 'string' ? v.trim().slice(0, max) : '';
  return s || null;
};

const SELECT = `
  SELECT user_id, status, vehicle_category, vehicle_plate, vehicle_brand, vehicle_model, vehicle_year, vehicle_color,
         license_number, license_expiry, yape_plin_phone, license_photo_path, vehicle_photo_path,
         documents_submitted_at, rejection_reason
  FROM driver_profiles WHERE user_id = ?
`;

const toView = (r: RowDataPacket): DriverProfileView => ({
  userId: String(r.user_id),
  status: String(r.status),
  vehicle: {
    category: r.vehicle_category ?? null,
    plate: r.vehicle_plate ?? null,
    brand: r.vehicle_brand ?? null,
    model: r.vehicle_model ?? null,
    year: r.vehicle_year ?? null,
    color: r.vehicle_color ?? null,
  },
  licenseNumber: r.license_number ?? null,
  licenseExpiry: toIso(r.license_expiry),
  yapePlinPhone: r.yape_plin_phone ?? null,
  hasLicensePhoto: Boolean(r.license_photo_path),
  hasVehiclePhoto: Boolean(r.vehicle_photo_path),
  documentsSubmittedAt: toIso(r.documents_submitted_at),
  rejectionReason: r.rejection_reason ?? null,
});

export interface SubmitDocumentsInput {
  vehicleCategory?: unknown;
  vehiclePlate?: unknown;
  vehicleBrand?: unknown;
  vehicleModel?: unknown;
  vehicleYear?: unknown;
  vehicleColor?: unknown;
  licenseNumber?: unknown;
  licenseExpiry?: unknown;
  yapePlinPhone?: unknown;
  licensePhotoPath: string | null;
  vehiclePhotoPath: string | null;
}

/** Único dominio aceptado (coincide con driver_profiles.vehicle_category ENUM). Sin esto
 *  elegido, el conductor no puede enviar documentos, y por lo tanto nunca queda APPROVED
 *  ni entra al despacho (dispatch.service.ts filtra siempre por esta columna). */
const VALID_VEHICLE_CATEGORIES = new Set(['MOTO', 'AUTO']);

/** Categorías de licencia peruanas que habilitan TAXI (A-IIa en adelante; A-I no habilita). */
const VALID_TAXI_LICENSE_CATEGORIES = new Set(['A-IIA', 'A-IIB', 'A-IIIA', 'A-IIIB', 'A-IIIC']);

export interface SubmitTaxiChecklistInput {
  dniNumber?: unknown;
  licenseCategory?: unknown;
  soatExpiry?: unknown;
  technicalReviewExpiry?: unknown;
  tucNumber?: unknown;
  dniPhotoPath: string | null;
  soatPhotoPath: string | null;
  technicalReviewPhotoPath: string | null;
  tucPhotoPath: string | null;
  vehicleFrontPhotoPath: string | null;
  vehicleSidePhotoPath: string | null;
  vehiclePlatePhotoPath: string | null;
  facePhotoPath: string | null;
}

export interface TaxiChecklistView {
  userId: string;
  dniNumber: string | null;
  licenseCategory: string | null;
  soatExpiry: string | null;
  technicalReviewExpiry: string | null;
  tucNumber: string | null;
  hasAllPhotos: boolean;
  complete: boolean;
  submittedAt: string | null;
}

const TAXI_CHECKLIST_SELECT = `
  SELECT user_id, dni_number, dni_photo_path, license_category,
         soat_expiry, soat_photo_path, technical_review_expiry, technical_review_photo_path,
         tuc_number, tuc_photo_path, vehicle_front_photo_path, vehicle_side_photo_path,
         vehicle_plate_photo_path, face_photo_path, submitted_at
  FROM driver_taxi_checklist WHERE user_id = ?
`;

const toTaxiChecklistView = (r?: RowDataPacket): TaxiChecklistView => {
  const photosOk = Boolean(
    r?.dni_photo_path && r?.soat_photo_path && r?.technical_review_photo_path && r?.tuc_photo_path &&
    r?.vehicle_front_photo_path && r?.vehicle_side_photo_path && r?.vehicle_plate_photo_path && r?.face_photo_path
  );
  const soatOk = Boolean(r?.soat_expiry) && new Date(r!.soat_expiry) >= new Date(new Date().toDateString());
  const reviewOk = Boolean(r?.technical_review_expiry) && new Date(r!.technical_review_expiry) >= new Date(new Date().toDateString());
  const complete = Boolean(
    r?.dni_number && r?.license_category && VALID_TAXI_LICENSE_CATEGORIES.has(String(r.license_category)) &&
    r?.tuc_number && photosOk && soatOk && reviewOk
  );
  return {
    userId: String(r?.user_id || ''),
    dniNumber: r?.dni_number ?? null,
    licenseCategory: r?.license_category ?? null,
    soatExpiry: toIso(r?.soat_expiry),
    technicalReviewExpiry: toIso(r?.technical_review_expiry),
    tucNumber: r?.tuc_number ?? null,
    hasAllPhotos: photosOk,
    complete,
    submittedAt: toIso(r?.submitted_at),
  };
};

export class DriverDocumentsService {
  static async getProfile(driverId: string): Promise<DriverProfileView> {
    const [rows] = await getPool().query<RowDataPacket[]>(SELECT, [driverId]);
    if (!rows[0]) throw new HttpError(404, 'Perfil de motorizado no encontrado.');
    return toView(rows[0]);
  }

  static async submit(driverId: string, input: SubmitDocumentsInput): Promise<DriverProfileView> {
    // Migración 031: sin identidad verificada (DNI + celular + fotos privadas) no se envían documentos.
    await assertDriverIdentity(getPool(), driverId);
    const vehicleCategory = typeof input.vehicleCategory === 'string' ? input.vehicleCategory.trim().toUpperCase() : '';
    if (!VALID_VEHICLE_CATEGORIES.has(vehicleCategory)) {
      throw new HttpError(400, 'Elige el tipo de vehículo: Moto o Auto.');
    }
    const plate = str(input.vehiclePlate, 15);
    const licenseNumber = str(input.licenseNumber, 30);
    if (!plate) throw new HttpError(400, 'Escribe la placa de tu vehículo.');
    if (!licenseNumber) throw new HttpError(400, 'Escribe el número de tu licencia/brevete.');

    const pool = getPool();
    const [cur] = await pool.query<RowDataPacket[]>('SELECT status, license_photo_path, vehicle_photo_path FROM driver_profiles WHERE user_id = ? FOR UPDATE', [driverId]);
    const current = cur[0];
    if (!current) throw new HttpError(404, 'Perfil de motorizado no encontrado.');

    const licensePhotoPath = input.licensePhotoPath || current.license_photo_path || null;
    const vehiclePhotoPath = input.vehiclePhotoPath || current.vehicle_photo_path || null;
    if (!licensePhotoPath) throw new HttpError(400, 'Sube la foto de tu licencia/brevete.');
    if (!vehiclePhotoPath) throw new HttpError(400, 'Sube una foto de tu vehículo con la placa visible.');

    const year = Number(input.vehicleYear);
    const expiry = typeof input.licenseExpiry === 'string' && input.licenseExpiry.trim() ? input.licenseExpiry.trim() : null;
    const nextStatus = (current.status === 'PENDING' || current.status === 'REJECTED') ? 'UNDER_REVIEW' : current.status;

    await pool.execute(
      `UPDATE driver_profiles SET
         vehicle_category = ?, vehicle_plate = ?, vehicle_brand = ?, vehicle_model = ?,
         vehicle_year = ?, vehicle_color = ?, license_number = ?, license_expiry = ?, yape_plin_phone = ?,
         license_photo_path = ?, vehicle_photo_path = ?, documents_submitted_at = NOW(3),
         status = ?, rejection_reason = CASE WHEN ? = 'UNDER_REVIEW' THEN NULL ELSE rejection_reason END
       WHERE user_id = ?`,
      [
        vehicleCategory, plate, str(input.vehicleBrand, 60), str(input.vehicleModel, 60),
        Number.isFinite(year) ? year : null, str(input.vehicleColor, 30), licenseNumber, expiry, str(input.yapePlinPhone, 20),
        licensePhotoPath, vehiclePhotoPath, nextStatus, nextStatus, driverId,
      ]
    );
    return DriverDocumentsService.getProfile(driverId);
  }

  // ---------------------------------------------------------------------
  // FASE 2A — Checklist documental TAXI (tabla aparte driver_taxi_checklist;
  // no toca driver_profiles.license_photo_path/vehicle_photo_path de MOTO).
  // ---------------------------------------------------------------------

  static async getTaxiChecklist(driverId: string): Promise<TaxiChecklistView> {
    const [rows] = await getPool().query<RowDataPacket[]>(TAXI_CHECKLIST_SELECT, [driverId]);
    return toTaxiChecklistView(rows[0]);
  }

  static async submitTaxiChecklist(driverId: string, input: SubmitTaxiChecklistInput): Promise<TaxiChecklistView> {
    const dniNumber = str(input.dniNumber, 20);
    const licenseCategory = typeof input.licenseCategory === 'string' ? input.licenseCategory.trim().toUpperCase() : '';
    const tucNumber = str(input.tucNumber, 30);
    const soatExpiry = typeof input.soatExpiry === 'string' && input.soatExpiry.trim() ? input.soatExpiry.trim() : null;
    const technicalReviewExpiry = typeof input.technicalReviewExpiry === 'string' && input.technicalReviewExpiry.trim() ? input.technicalReviewExpiry.trim() : null;

    if (!dniNumber) throw new HttpError(400, 'Escribe tu número de DNI.');
    if (!VALID_TAXI_LICENSE_CATEGORIES.has(licenseCategory)) {
      throw new HttpError(400, 'Para TAXI necesitas licencia de categoría A-IIa o superior.');
    }
    if (!tucNumber) throw new HttpError(400, 'Escribe el número de tu TUC/tarjeta de circulación.');
    if (!soatExpiry) throw new HttpError(400, 'Indica la fecha de vencimiento de tu SOAT.');
    if (!technicalReviewExpiry) throw new HttpError(400, 'Indica la fecha de vencimiento de tu revisión técnica.');

    const pool = getPool();
    await pool.execute('INSERT IGNORE INTO driver_taxi_checklist (user_id) VALUES (?)', [driverId]);
    const [cur] = await pool.query<RowDataPacket[]>(
      `SELECT dni_photo_path, soat_photo_path, technical_review_photo_path, tuc_photo_path,
              vehicle_front_photo_path, vehicle_side_photo_path, vehicle_plate_photo_path, face_photo_path
       FROM driver_taxi_checklist WHERE user_id = ? FOR UPDATE`, [driverId]
    );
    const current = cur[0] || {};
    const photo = (incoming: string | null, field: string) => incoming || current[field] || null;
    const dniPhotoPath = photo(input.dniPhotoPath, 'dni_photo_path');
    const soatPhotoPath = photo(input.soatPhotoPath, 'soat_photo_path');
    const technicalReviewPhotoPath = photo(input.technicalReviewPhotoPath, 'technical_review_photo_path');
    const tucPhotoPath = photo(input.tucPhotoPath, 'tuc_photo_path');
    const vehicleFrontPhotoPath = photo(input.vehicleFrontPhotoPath, 'vehicle_front_photo_path');
    const vehicleSidePhotoPath = photo(input.vehicleSidePhotoPath, 'vehicle_side_photo_path');
    const vehiclePlatePhotoPath = photo(input.vehiclePlatePhotoPath, 'vehicle_plate_photo_path');
    const facePhotoPath = photo(input.facePhotoPath, 'face_photo_path');

    if (!dniPhotoPath) throw new HttpError(400, 'Sube la foto de tu DNI.');
    if (!soatPhotoPath) throw new HttpError(400, 'Sube la foto de tu SOAT.');
    if (!technicalReviewPhotoPath) throw new HttpError(400, 'Sube la foto de tu revisión técnica.');
    if (!tucPhotoPath) throw new HttpError(400, 'Sube la foto de tu TUC/tarjeta de circulación.');
    if (!vehicleFrontPhotoPath) throw new HttpError(400, 'Sube la foto frontal de tu vehículo.');
    if (!vehicleSidePhotoPath) throw new HttpError(400, 'Sube la foto lateral de tu vehículo.');
    if (!vehiclePlatePhotoPath) throw new HttpError(400, 'Sube la foto de tu placa.');
    if (!facePhotoPath) throw new HttpError(400, 'Sube una foto de tu rostro.');

    await pool.execute(
      `UPDATE driver_taxi_checklist SET
         dni_number = ?, dni_photo_path = ?, license_category = ?,
         soat_expiry = ?, soat_photo_path = ?, technical_review_expiry = ?, technical_review_photo_path = ?,
         tuc_number = ?, tuc_photo_path = ?, vehicle_front_photo_path = ?, vehicle_side_photo_path = ?,
         vehicle_plate_photo_path = ?, face_photo_path = ?, submitted_at = NOW(3)
       WHERE user_id = ?`,
      [
        dniNumber, dniPhotoPath, licenseCategory, soatExpiry, soatPhotoPath, technicalReviewExpiry, technicalReviewPhotoPath,
        tucNumber, tucPhotoPath, vehicleFrontPhotoPath, vehicleSidePhotoPath, vehiclePlatePhotoPath, facePhotoPath, driverId,
      ]
    );
    return DriverDocumentsService.getTaxiChecklist(driverId);
  }

  /** Ruta en disco del documento, si existe y el id es válido (evita path traversal). */
  static async resolveDocumentPath(driverId: string, kind: DocumentKind): Promise<string> {
    if (!/^[a-zA-Z0-9_-]+$/.test(driverId)) throw new HttpError(400, 'Id inválido.');
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT license_photo_path, vehicle_photo_path FROM driver_profiles WHERE user_id = ?`, [driverId]
    );
    const r = rows[0];
    if (!r) throw new HttpError(404, 'No encontrado.');
    const rel = kind === 'license' ? r.license_photo_path : r.vehicle_photo_path;
    if (!rel) throw new HttpError(404, 'Todavía no sube esta foto.');
    const full = path.join(UPLOAD_ROOT, String(rel));
    if (!full.startsWith(UPLOAD_ROOT) || !fs.existsSync(full)) throw new HttpError(404, 'Archivo no encontrado.');
    return full;
  }
}
