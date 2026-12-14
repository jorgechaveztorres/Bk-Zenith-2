/**
 * ZÉNITH TAXI — ADMISIÓN DE VEHÍCULOS (Fase 1, solo PRIMA)
 *
 * Flujo: DRAFT → RECEIVED → IN_REVIEW → (OBSERVED ↺) → INSPECTION_PENDING → APPROVED
 *        y además REJECTED, SUSPENDED, EXPIRED.
 *
 * El despacho NO se toca: sigue leyendo driver_profiles y driver_taxi_checklist.
 * Al aprobar, este servicio copia ahí los datos verificados (placa, SOAT, revisión
 * técnica, TUC, fotos, categoría de licencia), así el conductor queda apto para TAXI
 * con la misma regla de siempre.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { HttpError } from './http-error';
import { getNumberSetting } from './settings.service';
import { assertDriverIdentity, IDENTITY_UPLOAD_ROOT } from './identity.service';
import { PushService } from './push.service';
import {
  CatalogView, CategoryView, getLegalMinimums, legalFailures, toCatalogView, toCategoryView, VehicleCatalogService,
} from './vehicle-catalog.service';
import {
  assertFile, copyIntoDriverTaxiDir, decryptVin, DOC_MIME, encryptVin, IncomingFile, PHOTO_MIME, sha256, storeVehicleFile,
} from './vehicle-files';
import type { StaffContext } from '../middlewares/staff-permission.middleware';
import { actorRole } from '../middlewares/staff-permission.middleware';

type Exec = Pick<PoolConnection, 'query' | 'execute'>;

export type AdmissionStatus =
  | 'DRAFT' | 'RECEIVED' | 'IN_REVIEW' | 'OBSERVED' | 'INSPECTION_PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'EXPIRED';
export type DocType = 'TIV' | 'SOAT' | 'CITV' | 'TUC' | 'TECH_SHEET' | 'OWNER_AUTH' | 'OTHER';
export type PhotoSlot = 'FRONT' | 'REAR' | 'LEFT' | 'RIGHT' | 'DASHBOARD' | 'FRONT_SEATS' | 'REAR_SEATS' | 'TRUNK';

export const PHOTO_SLOTS: PhotoSlot[] = ['FRONT', 'REAR', 'LEFT', 'RIGHT', 'DASHBOARD', 'FRONT_SEATS', 'REAR_SEATS', 'TRUNK'];
export const DOC_TYPES: DocType[] = ['TIV', 'SOAT', 'CITV', 'TUC', 'TECH_SHEET', 'OWNER_AUTH', 'OTHER'];
const DOCS_WITH_EXPIRY = new Set<DocType>(['SOAT', 'CITV', 'TUC']);
const TAXI_LICENSES = new Set(['A-IIA', 'A-IIB', 'A-IIIA', 'A-IIIB', 'A-IIIC']);
const FUELS = new Set(['GNV', 'GLP', 'GASOLINA', 'DIESEL', 'ELECTRICO']);

const DOC_LABEL: Record<DocType, string> = {
  TIV: 'tarjeta de identificación vehicular', SOAT: 'SOAT', CITV: 'revisión técnica', TUC: 'TUC',
  TECH_SHEET: 'ficha técnica', OWNER_AUTH: 'autorización del propietario', OTHER: 'otro documento',
};
const SLOT_LABEL: Record<PhotoSlot, string> = {
  FRONT: 'frente', REAR: 'parte trasera con placa', LEFT: 'lado izquierdo', RIGHT: 'lado derecho',
  DASHBOARD: 'tablero encendido', FRONT_SEATS: 'asientos delanteros', REAR_SEATS: 'asientos traseros', TRUNK: 'maletera',
};

/** Lo que el conductor puede editar en cada estado. */
const DRIVER_EDITABLE = new Set<AdmissionStatus>(['DRAFT', 'OBSERVED']);
/** Estados donde el conductor puede subir un documento renovado (SOAT, revisión, TUC nuevos). */
const DRIVER_CAN_RENEW = new Set<AdmissionStatus>(['DRAFT', 'OBSERVED', 'APPROVED', 'EXPIRED', 'SUSPENDED', 'IN_REVIEW', 'INSPECTION_PENDING', 'RECEIVED']);

// ---------------------------------------------------------------- utilidades
const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const toDate = (v: unknown): string | null => {
  if (!v) return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  return String(v).slice(0, 10);
};
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const text = (v: unknown, max: number): string | null => {
  const s = typeof v === 'string' ? v.trim().slice(0, max) : '';
  return s || null;
};
const intOrNull = (v: unknown, min: number, max: number, label: string): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${label}: valor fuera de rango.`);
  return n;
};
const dateOrNull = (v: unknown, label: string): string | null => {
  const s = text(v, 10);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new HttpError(400, `${label}: fecha no válida.`);
  return s;
};
const todayLima = (): string => {
  const d = new Date(Date.now() - 5 * 3600 * 1000); // Lima es UTC-5 todo el año
  return d.toISOString().slice(0, 10);
};
const addDays = (isoDate: string, days: number): string => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
export const normalizePlate = (raw: unknown): string => {
  const p = String(raw ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z0-9]{5,8}$/.test(p)) throw new HttpError(400, 'La placa debe tener entre 5 y 8 letras o números.');
  return p;
};
export const normalizeLicense = (raw: unknown): string | null => {
  const s = String(raw ?? '').toUpperCase().replace(/\s/g, '');
  if (!s) return null;
  const withDash = s.startsWith('A-') ? s : s.replace(/^A/, 'A-');
  if (!TAXI_LICENSES.has(withDash)) throw new HttpError(400, 'Para TAXI necesitas licencia A-IIa o superior.');
  return withDash;
};
const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;

// ---------------------------------------------------------------- vistas
export interface VehicleDocView {
  id: string; docType: DocType; docNumber: string | null; issuedAt: string | null; expiresAt: string | null;
  status: string; reviewNote: string | null; reviewedAt: string | null; isCurrent: boolean; createdAt: string | null;
}
export interface VehiclePhotoView {
  id: string; slot: PhotoSlot; capturedAt: string | null; source: string; isCurrent: boolean; inspectionId: string | null; createdAt: string | null;
}
export interface VehicleView {
  id: string; plate: string; catalogId: string | null; catalogNotFound: boolean;
  brand: string | null; model: string | null; version: string | null; modelYear: number | null; color: string | null;
  vinLast4: string | null; vehicleClass: string | null; powertrain: string | null; fuelType: string | null;
  displacementCc: number | null; netWeightKg: number | null; evRangeKm: number | null; evPowerKw: number | null;
  doors: number | null; seatsInclDriver: number | null; mileageKm: number | null;
  ownerType: 'SELF' | 'THIRD_PARTY'; requestedCategory: string | null; assignedCategory: string | null;
  status: AdmissionStatus; statusReason: string | null; approvalValidUntil: string | null;
  lastInspectionAt: string | null; nextInspectionDue: string | null; submittedAt: string | null; approvedAt: string | null;
  createdAt: string | null; updatedAt: string | null;
}

const toVehicleView = (r: RowDataPacket): VehicleView => ({
  id: String(r.id), plate: String(r.plate), catalogId: r.catalog_id ?? null, catalogNotFound: Number(r.catalog_not_found) === 1,
  brand: r.brand ?? null, model: r.model ?? null, version: r.version ?? null, modelYear: num(r.model_year), color: r.color ?? null,
  vinLast4: r.vin_last4 ?? null, vehicleClass: r.vehicle_class ?? null, powertrain: r.powertrain ?? null, fuelType: r.fuel_type ?? null,
  displacementCc: num(r.displacement_cc), netWeightKg: num(r.net_weight_kg), evRangeKm: num(r.ev_range_km), evPowerKw: num(r.ev_power_kw),
  doors: num(r.doors), seatsInclDriver: num(r.seats_incl_driver), mileageKm: num(r.mileage_km),
  ownerType: r.owner_type, requestedCategory: r.requested_category ?? null, assignedCategory: r.assigned_category ?? null,
  status: r.admission_status, statusReason: r.status_reason ?? null, approvalValidUntil: toDate(r.approval_valid_until),
  lastInspectionAt: toIso(r.last_inspection_at), nextInspectionDue: toDate(r.next_inspection_due),
  submittedAt: toIso(r.submitted_at), approvedAt: toIso(r.approved_at), createdAt: toIso(r.created_at), updatedAt: toIso(r.updated_at),
});
const toDocView = (r: RowDataPacket): VehicleDocView => ({
  id: String(r.id), docType: r.doc_type, docNumber: r.doc_number ?? null, issuedAt: toDate(r.issued_at), expiresAt: toDate(r.expires_at),
  status: String(r.status), reviewNote: r.review_note ?? null, reviewedAt: toIso(r.reviewed_at), isCurrent: !r.superseded_by, createdAt: toIso(r.created_at),
});
const toPhotoView = (r: RowDataPacket): VehiclePhotoView => ({
  id: String(r.id), slot: r.slot, capturedAt: toIso(r.captured_at), source: String(r.source), isCurrent: Number(r.is_current) === 1,
  inspectionId: r.inspection_id ?? null, createdAt: toIso(r.created_at),
});

// ---------------------------------------------------------------- lecturas compartidas
const loadVehicle = async (exec: Exec, id: string, lock = false): Promise<RowDataPacket> => {
  const [rows] = await exec.query<RowDataPacket[]>(`SELECT * FROM vehicles WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Vehículo no encontrado.');
  return rows[0];
};

/** Vehículo activo del conductor (Fase 1: uno por conductor). */
const loadDriverVehicle = async (exec: Exec, driverId: string, lock = false): Promise<RowDataPacket | null> => {
  const [rows] = await exec.query<RowDataPacket[]>(
    `SELECT v.*, vd.license_category AS driver_license_category, vd.relation AS driver_relation
     FROM vehicle_drivers vd JOIN vehicles v ON v.id = vd.vehicle_id
     WHERE vd.driver_id = ? AND vd.is_active = 1 ORDER BY vd.linked_at DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [driverId]
  );
  return rows[0] ?? null;
};

const currentDocs = async (exec: Exec, vehicleId: string): Promise<RowDataPacket[]> => {
  const [rows] = await exec.query<RowDataPacket[]>(
    'SELECT * FROM vehicle_documents WHERE vehicle_id = ? AND superseded_by IS NULL ORDER BY doc_type, created_at DESC', [vehicleId]
  );
  return rows;
};
const currentPhotos = async (exec: Exec, vehicleId: string): Promise<RowDataPacket[]> => {
  const [rows] = await exec.query<RowDataPacket[]>(
    'SELECT * FROM vehicle_photos WHERE vehicle_id = ? AND is_current = 1 ORDER BY slot', [vehicleId]
  );
  return rows;
};

const requiredDocTypes = (ownerType: string): DocType[] =>
  ownerType === 'THIRD_PARTY' ? ['TIV', 'SOAT', 'CITV', 'TUC', 'OWNER_AUTH'] : ['TIV', 'SOAT', 'CITV', 'TUC'];

const recordEvent = async (
  exec: Exec, vehicleId: string, from: string | null, to: string, actorId: string, role: string,
  reason: string | null, evidence?: Record<string, unknown>, category?: string | null
) => {
  await exec.execute(
    `INSERT INTO vehicle_admission_events (vehicle_id, from_status, to_status, category, actor_id, actor_role, reason, evidence)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [vehicleId, from, to, category ?? null, actorId, role, reason, evidence ? JSON.stringify(evidence) : null]
  );
  await exec.execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [actorId, role, `VEHICLE_${to}`, 'vehicle', vehicleId, JSON.stringify({ from, to, reason, ...(evidence || {}) })]
  );
};

const notifyDrivers = async (vehicleId: string, title: string, body: string) => {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT driver_id FROM vehicle_drivers WHERE vehicle_id = ? AND is_active = 1', [vehicleId]
  );
  for (const r of rows) {
    PushService.sendToUser(String(r.driver_id), { title, body, data: { type: 'VEHICLE_ADMISSION', vehicleId } })
      .catch((err) => console.error('[VEHICLE] No se pudo avisar:', (err as Error).message));
  }
};

/** Diferencias entre lo que dice la tarjeta (lo declarado) y la ficha del catálogo. */
const catalogMismatches = (v: RowDataPacket, c: CatalogView | null): string[] => {
  if (!c) return [];
  const out: string[] = [];
  if (c.yearFrom && v.model_year && Number(v.model_year) < c.yearFrom) out.push(`El año ${v.model_year} es anterior a la ficha (${c.yearFrom}).`);
  if (c.yearTo && v.model_year && Number(v.model_year) > c.yearTo) out.push(`El año ${v.model_year} es posterior a la ficha (${c.yearTo}).`);
  if (c.powertrain && v.powertrain && c.powertrain !== v.powertrain) out.push('El tipo de motor no coincide con la ficha.');
  if (c.doors !== null && v.doors !== null && Number(v.doors) !== c.doors) out.push('Las puertas no coinciden con la ficha.');
  if (c.seatsInclDriver !== null && v.seats_incl_driver !== null && Number(v.seats_incl_driver) !== c.seatsInclDriver) out.push('Las plazas no coinciden con la ficha.');
  if (c.displacementCc !== null && v.displacement_cc !== null && Math.abs(Number(v.displacement_cc) - c.displacementCc) > c.displacementCc * 0.05) {
    out.push('La cilindrada no coincide con la ficha.');
  }
  if (c.netWeightKg !== null && v.net_weight_kg !== null && Math.abs(Number(v.net_weight_kg) - c.netWeightKg) > c.netWeightKg * 0.1) {
    out.push('El peso neto no coincide con la ficha.');
  }
  return out;
};

/** Requisitos comerciales de la categoría (los fija Kike en el panel). */
const categoryFailures = (v: RowDataPacket, cat: CategoryView | null, c: CatalogView | null): string[] => {
  if (!cat) return ['Falta la categoría.'];
  const out: string[] = [];
  if (cat.status !== 'ACTIVE') out.push(`La categoría ${cat.name} no está abierta.`);
  if (cat.minModelYear && (!v.model_year || Number(v.model_year) < cat.minModelYear)) out.push(`${cat.name} pide año ${cat.minModelYear} o más nuevo.`);
  if (cat.minSeats && (!v.seats_incl_driver || Number(v.seats_incl_driver) < cat.minSeats)) out.push(`${cat.name} pide al menos ${cat.minSeats} plazas.`);
  if (cat.minDoors && (!v.doors || Number(v.doors) < cat.minDoors)) out.push(`${cat.name} pide al menos ${cat.minDoors} puertas.`);
  if (cat.bodyTypes?.length && (!c?.bodyType || !cat.bodyTypes.includes(c.bodyType))) out.push(`La carrocería no está entre las de ${cat.name}.`);
  if (cat.requiredEquipment?.length) {
    const have = new Set(c?.equipment || []);
    const missing = cat.requiredEquipment.filter((e) => !have.has(e));
    if (missing.length) out.push(`Falta equipamiento de ${cat.name}: ${missing.join(', ')}.`);
  }
  if (c?.candidateCategory && c.candidateCategory !== cat.code) out.push(`La ficha del modelo es candidata a ${c.candidateCategory}, no a ${cat.code}.`);
  return out;
};

const declaredSpecs = (v: RowDataPacket) => ({
  vehicleClass: v.vehicle_class ?? null, powertrain: v.powertrain ?? null, displacementCc: num(v.displacement_cc),
  netWeightKg: num(v.net_weight_kg), evRangeKm: num(v.ev_range_km), evPowerKw: num(v.ev_power_kw), doors: num(v.doors),
});

/** Qué le falta al conductor para enviar su vehículo a revisión. */
const submitMissing = async (exec: Exec, v: RowDataPacket): Promise<string[]> => {
  const out: string[] = [];
  if (!v.catalog_id && Number(v.catalog_not_found) !== 1) out.push('Elige tu modelo en el catálogo o marca que no lo encuentras.');
  for (const [field, label] of [['brand', 'la marca'], ['model', 'el modelo'], ['model_year', 'el año'], ['color', 'el color'],
    ['vehicle_class', 'la categoría de la tarjeta (M1)'], ['powertrain', 'el tipo de motor'], ['fuel_type', 'el combustible'],
    ['net_weight_kg', 'el peso neto'], ['doors', 'las puertas'], ['seats_incl_driver', 'las plazas'], ['vin_last4', 'el VIN']] as const) {
    if (v[field] === null || v[field] === undefined || v[field] === '') out.push(`Falta ${label}.`);
  }
  if (v.powertrain === 'COMBUSTION' && v.displacement_cc === null) out.push('Falta la cilindrada.');
  if (!v.driver_license_category) out.push('Falta la categoría de tu licencia.');
  if (!v.requested_category) out.push('Falta la categoría que pides.');
  const docs = await currentDocs(exec, v.id);
  for (const t of requiredDocTypes(v.owner_type)) {
    const d = docs.find((x) => x.doc_type === t);
    if (!d) out.push(`Sube tu ${DOC_LABEL[t]}.`);
    else if (d.status === 'REJECTED' || d.status === 'EXPIRED') out.push(`Vuelve a subir tu ${DOC_LABEL[t]}.`);
  }
  const photos = await currentPhotos(exec, v.id);
  for (const s of PHOTO_SLOTS) if (!photos.find((p) => p.slot === s)) out.push(`Falta la foto: ${SLOT_LABEL[s]}.`);
  return out;
};

// ---------------------------------------------------------------- servicio
export interface SaveVehicleInput {
  plate?: unknown; catalogId?: unknown; catalogNotFound?: unknown; brand?: unknown; model?: unknown; version?: unknown;
  modelYear?: unknown; color?: unknown; vin?: unknown; vehicleClass?: unknown; powertrain?: unknown; fuelType?: unknown;
  displacementCc?: unknown; netWeightKg?: unknown; evRangeKm?: unknown; evPowerKw?: unknown; doors?: unknown;
  seatsInclDriver?: unknown; mileageKm?: unknown; ownerType?: unknown; requestedCategory?: unknown; licenseCategory?: unknown;
}

export interface DocumentInput { docType?: unknown; docNumber?: unknown; issuedAt?: unknown; expiresAt?: unknown }
export interface PhotoInput { slot?: unknown; capturedAt?: unknown; source?: unknown }

export class VehicleAdmissionService {
  // ============================================================ CONDUCTOR

  static async getMine(driverId: string) {
    const pool = getPool();
    const v = await loadDriverVehicle(pool, driverId);
    const categories = (await VehicleCatalogService.listCategories()).filter((c) => c.status === 'ACTIVE');
    if (!v) return { vehicle: null, documents: [], photos: [], missing: [], licenseCategory: null, categories, history: [] };
    const [docs, photos, [events]] = await Promise.all([
      currentDocs(pool, v.id), currentPhotos(pool, v.id),
      pool.query<RowDataPacket[]>(
        `SELECT from_status, to_status, reason, created_at FROM vehicle_admission_events WHERE vehicle_id = ? ORDER BY id DESC LIMIT 10`, [v.id]
      ),
    ]);
    return {
      vehicle: toVehicleView(v),
      licenseCategory: v.driver_license_category ?? null,
      documents: docs.map(toDocView),
      photos: photos.map(toPhotoView),
      missing: DRIVER_EDITABLE.has(v.admission_status) ? await submitMissing(pool, v) : [],
      categories,
      history: events.map((e) => ({ from: e.from_status, to: e.to_status, reason: e.reason, at: toIso(e.created_at) })),
    };
  }

  /** Crea o actualiza el vehículo del conductor mientras está en borrador u observado. */
  static async saveMine(driverId: string, input: SaveVehicleInput) {
    await withTransaction(async (conn) => {
      const existing = await loadDriverVehicle(conn, driverId, true);
      if (existing && !DRIVER_EDITABLE.has(existing.admission_status)) {
        throw new HttpError(409, 'Tu vehículo ya está en revisión o aprobado. Para cambiar datos o de auto, escribe a soporte.');
      }
      const plate = normalizePlate(input.plate ?? existing?.plate);
      // Un guardado parcial (p. ej. solo el peso) conserva la ficha elegida antes.
      const catalogNotFound = input.catalogNotFound === undefined
        ? Number(existing?.catalog_not_found) === 1 && input.catalogId === undefined
        : input.catalogNotFound === true || input.catalogNotFound === 'true' || input.catalogNotFound === 1;
      const catalogId = catalogNotFound ? null : (input.catalogId === undefined ? existing?.catalog_id ?? null : text(input.catalogId, 64));
      let catalog: CatalogView | null = null;
      if (catalogId) {
        catalog = await VehicleCatalogService.get(catalogId);
        if (catalog.status !== 'ACTIVE') throw new HttpError(400, 'Ese modelo todavía no está habilitado. Marca "No encuentro mi versión" para que lo revisemos.');
      }
      const powertrain = text(input.powertrain, 20)?.toUpperCase() ?? catalog?.powertrain ?? null;
      if (powertrain && !['COMBUSTION', 'HYBRID', 'ELECTRIC', 'OTHER'].includes(powertrain)) throw new HttpError(400, 'Tipo de motor no válido.');
      const fuelType = text(input.fuelType, 20)?.toUpperCase() ?? null;
      if (fuelType && !FUELS.has(fuelType)) throw new HttpError(400, 'Combustible no válido.');
      const ownerType = String(input.ownerType ?? existing?.owner_type ?? 'SELF').toUpperCase();
      if (ownerType !== 'SELF' && ownerType !== 'THIRD_PARTY') throw new HttpError(400, 'Indica si el auto es tuyo o de otra persona.');
      const requestedCategory = (text(input.requestedCategory, 20) ?? existing?.requested_category ?? 'PRIMA').toUpperCase();
      const cat = await VehicleCatalogService.getCategory(requestedCategory);
      if (!cat || cat.status !== 'ACTIVE') throw new HttpError(400, 'Esa categoría no está abierta todavía.');
      const licenseCategory = input.licenseCategory === undefined ? existing?.driver_license_category ?? null : normalizeLicense(input.licenseCategory);

      const vinRaw = text(input.vin, 20)?.toUpperCase().replace(/[^A-Z0-9]/g, '') ?? null;
      if (vinRaw && !/^[A-HJ-NPR-Z0-9]{17}$/.test(vinRaw)) throw new HttpError(400, 'El VIN debe tener 17 caracteres (sin I, O ni Q).');

      const year = new Date().getFullYear() + 1;
      const v = {
        brand: text(input.brand, 60) ?? catalog?.brand ?? existing?.brand ?? null,
        model: text(input.model, 60) ?? catalog?.model ?? existing?.model ?? null,
        version: text(input.version, 80) ?? (catalog ? catalog.version : existing?.version ?? null),
        modelYear: input.modelYear === undefined ? num(existing?.model_year) : intOrNull(input.modelYear, 1990, year, 'Año'),
        color: text(input.color, 30) ?? existing?.color ?? null,
        vehicleClass: (text(input.vehicleClass, 10) ?? existing?.vehicle_class ?? catalog?.vehicleClass ?? null)?.toUpperCase() ?? null,
        powertrain: powertrain ?? existing?.powertrain ?? null,
        fuelType: fuelType ?? existing?.fuel_type ?? null,
        displacementCc: input.displacementCc === undefined ? num(existing?.displacement_cc) ?? catalog?.displacementCc ?? null : intOrNull(input.displacementCc, 50, 10000, 'Cilindrada'),
        netWeightKg: input.netWeightKg === undefined ? num(existing?.net_weight_kg) ?? catalog?.netWeightKg ?? null : intOrNull(input.netWeightKg, 300, 10000, 'Peso neto'),
        evRangeKm: input.evRangeKm === undefined ? num(existing?.ev_range_km) ?? catalog?.evRangeKm ?? null : intOrNull(input.evRangeKm, 1, 2000, 'Autonomía'),
        evPowerKw: input.evPowerKw === undefined ? num(existing?.ev_power_kw) ?? catalog?.evPowerKw ?? null : intOrNull(input.evPowerKw, 1, 2000, 'Potencia'),
        doors: input.doors === undefined ? num(existing?.doors) ?? catalog?.doors ?? null : intOrNull(input.doors, 1, 9, 'Puertas'),
        seats: input.seatsInclDriver === undefined ? num(existing?.seats_incl_driver) ?? catalog?.seatsInclDriver ?? null : intOrNull(input.seatsInclDriver, 1, 20, 'Plazas'),
        mileageKm: input.mileageKm === undefined ? num(existing?.mileage_km) : intOrNull(input.mileageKm, 0, 3000000, 'Kilometraje'),
      };

      // La placa no puede estar registrada por otra persona.
      const [dup] = await conn.query<RowDataPacket[]>(
        `SELECT v.id, vd.driver_id FROM vehicles v LEFT JOIN vehicle_drivers vd ON vd.vehicle_id = v.id AND vd.is_active = 1
         WHERE v.plate = ?`, [plate]
      );
      if (dup[0] && dup[0].id !== existing?.id) {
        throw new HttpError(409, 'Esa placa ya está registrada en Zénith. Si es tu auto, escribe a soporte.');
      }

      if (existing) {
        await conn.execute(
          `UPDATE vehicles SET plate = ?, catalog_id = ?, catalog_not_found = ?, brand = ?, model = ?, version = ?, model_year = ?, color = ?,
             vin_last4 = COALESCE(?, vin_last4), vin_encrypted = COALESCE(?, vin_encrypted), vehicle_class = ?, powertrain = ?, fuel_type = ?,
             displacement_cc = ?, net_weight_kg = ?, ev_range_km = ?, ev_power_kw = ?, doors = ?, seats_incl_driver = ?, mileage_km = ?,
             owner_type = ?, owner_user_id = ?, requested_category = ?
           WHERE id = ?`,
          [plate, catalogId, catalogNotFound ? 1 : 0, v.brand, v.model, v.version, v.modelYear, v.color,
            vinRaw ? vinRaw.slice(-4) : null, vinRaw ? encryptVin(vinRaw) : null, v.vehicleClass, v.powertrain, v.fuelType,
            v.displacementCc, v.netWeightKg, v.evRangeKm, v.evPowerKw, v.doors, v.seats, v.mileageKm,
            ownerType, ownerType === 'SELF' ? driverId : null, requestedCategory, existing.id]
        );
        await conn.execute('UPDATE vehicle_drivers SET license_category = ? WHERE vehicle_id = ? AND driver_id = ?', [licenseCategory, existing.id, driverId]);
      } else {
        const id = newId('veh');
        await conn.execute(
          `INSERT INTO vehicles (id, plate, catalog_id, catalog_not_found, brand, model, version, model_year, color, vin_last4, vin_encrypted,
             vehicle_class, powertrain, fuel_type, displacement_cc, net_weight_kg, ev_range_km, ev_power_kw, doors, seats_incl_driver, mileage_km,
             owner_type, owner_user_id, requested_category, admission_status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?)`,
          [id, plate, catalogId, catalogNotFound ? 1 : 0, v.brand, v.model, v.version, v.modelYear, v.color,
            vinRaw ? vinRaw.slice(-4) : null, vinRaw ? encryptVin(vinRaw) : null, v.vehicleClass, v.powertrain, v.fuelType,
            v.displacementCc, v.netWeightKg, v.evRangeKm, v.evPowerKw, v.doors, v.seats, v.mileageKm,
            ownerType, ownerType === 'SELF' ? driverId : null, requestedCategory, driverId]
        );
        await conn.execute(
          `INSERT INTO vehicle_drivers (vehicle_id, driver_id, relation, license_category, is_active) VALUES (?, ?, ?, ?, 1)`,
          [id, driverId, ownerType === 'SELF' ? 'OWNER' : 'AUTHORIZED', licenseCategory]
        );
        await recordEvent(conn, id, null, 'DRAFT', driverId, 'DRIVER', null);
      }
    }).catch((err) => {
      if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Esa placa ya está registrada en Zénith.');
      throw err;
    });
    return VehicleAdmissionService.getMine(driverId);
  }

  static async addDocument(driverId: string, input: DocumentInput, file: IncomingFile | undefined) {
    const docType = String(input.docType || '').toUpperCase() as DocType;
    if (!DOC_TYPES.includes(docType)) throw new HttpError(400, 'Tipo de documento no válido.');
    assertFile(file, DOC_MIME);
    const docNumber = text(input.docNumber, 40);
    const issuedAt = dateOrNull(input.issuedAt, 'Fecha de emisión');
    const expiresAt = dateOrNull(input.expiresAt, 'Fecha de vencimiento');
    if (DOCS_WITH_EXPIRY.has(docType)) {
      if (!expiresAt) throw new HttpError(400, `Indica la fecha de vencimiento de tu ${DOC_LABEL[docType]}.`);
      if (expiresAt < todayLima()) throw new HttpError(400, `Tu ${DOC_LABEL[docType]} ya está vencido.`);
    }
    if ((docType === 'TUC' || docType === 'SOAT') && !docNumber) throw new HttpError(400, `Escribe el número de tu ${DOC_LABEL[docType]}.`);
    const v = await loadDriverVehicle(getPool(), driverId);
    if (!v) throw new HttpError(400, 'Primero registra los datos de tu vehículo.');
    if (!DRIVER_CAN_RENEW.has(v.admission_status)) throw new HttpError(409, 'No puedes subir documentos en este estado.');
    if (docType === 'OWNER_AUTH' && v.owner_type !== 'THIRD_PARTY') throw new HttpError(400, 'La autorización solo se pide si el auto es de otra persona.');
    const hash = sha256(file!.buffer);
    const rel = storeVehicleFile(v.id, docType.toLowerCase(), file!, DOC_MIME);
    const id = newId('vdoc');
    await withTransaction(async (conn) => {
      await conn.execute(
        `INSERT INTO vehicle_documents (id, vehicle_id, doc_type, doc_number, issued_at, expires_at, file_path, sha256, status, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
        [id, v.id, docType, docNumber, issuedAt, expiresAt, rel, hash, driverId]
      );
      await conn.execute(
        `UPDATE vehicle_documents SET superseded_by = ? WHERE vehicle_id = ? AND doc_type = ? AND id <> ? AND superseded_by IS NULL`,
        [id, v.id, docType, id]
      );
      await conn.execute(
        'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
        [driverId, 'DRIVER', 'VEHICLE_DOCUMENT_UPLOADED', 'vehicle', v.id, JSON.stringify({ docId: id, docType, renewal: !DRIVER_EDITABLE.has(v.admission_status) })]
      );
    });
    return VehicleAdmissionService.getMine(driverId);
  }

  static async addPhoto(driverId: string, input: PhotoInput, file: IncomingFile | undefined) {
    const slot = String(input.slot || '').toUpperCase() as PhotoSlot;
    if (!PHOTO_SLOTS.includes(slot)) throw new HttpError(400, 'Foto no válida.');
    assertFile(file, PHOTO_MIME);
    const source = String(input.source || '').toUpperCase();
    if (source !== 'CAMERA') throw new HttpError(400, 'Toma la foto con la cámara en este momento; no se aceptan fotos de la galería.');
    const capturedAt = typeof input.capturedAt === 'string' ? new Date(input.capturedAt) : null;
    if (!capturedAt || Number.isNaN(capturedAt.getTime())) throw new HttpError(400, 'Falta la hora de la foto.');
    const maxAgeH = await getNumberSetting('vehicle_photo_max_age_hours', 72);
    const ageMs = Date.now() - capturedAt.getTime();
    if (ageMs > maxAgeH * 3600 * 1000) throw new HttpError(400, `La foto tiene más de ${maxAgeH} horas. Tómala de nuevo.`);
    if (ageMs < -5 * 60 * 1000) throw new HttpError(400, 'La hora de la foto no es válida.');
    const v = await loadDriverVehicle(getPool(), driverId);
    if (!v) throw new HttpError(400, 'Primero registra los datos de tu vehículo.');
    if (!DRIVER_EDITABLE.has(v.admission_status)) throw new HttpError(409, 'Tu vehículo ya está en revisión; no puedes cambiar las fotos ahora.');
    const hash = sha256(file!.buffer);
    const [same] = await getPool().query<RowDataPacket[]>('SELECT slot FROM vehicle_photos WHERE vehicle_id = ? AND sha256 = ?', [v.id, hash]);
    if (same[0]) throw new HttpError(409, 'Esa misma foto ya la subiste. Toma una foto nueva para cada lado.');
    const rel = storeVehicleFile(v.id, `photo_${slot.toLowerCase()}`, file!, PHOTO_MIME);
    await withTransaction(async (conn) => {
      await conn.execute('UPDATE vehicle_photos SET is_current = 0 WHERE vehicle_id = ? AND slot = ? AND is_current = 1', [v.id, slot]);
      await conn.execute(
        `INSERT INTO vehicle_photos (id, vehicle_id, slot, file_path, captured_at, source, sha256, is_current, uploaded_by)
         VALUES (?, ?, ?, ?, ?, 'CAMERA', ?, 1, ?)`,
        [newId('vph'), v.id, slot, rel, capturedAt, hash, driverId]
      );
    });
    return VehicleAdmissionService.getMine(driverId);
  }

  /** El conductor envía su vehículo: pasa a RECEIVED y entra a la cola del panel. */
  static async submit(driverId: string) {
    const pool = getPool();
    await assertDriverIdentity(pool, driverId);
    await withTransaction(async (conn) => {
      const v = await loadDriverVehicle(conn, driverId, true);
      if (!v) throw new HttpError(400, 'Primero registra los datos de tu vehículo.');
      if (!DRIVER_EDITABLE.has(v.admission_status)) throw new HttpError(409, 'Tu vehículo ya fue enviado.');
      const missing = await submitMissing(conn, v);
      if (missing.length) throw new HttpError(400, missing.join(' '));
      const legal = legalFailures(declaredSpecs(v), await getLegalMinimums());
      if (legal.length) throw new HttpError(400, `Este vehículo no cumple lo que pide la norma para taxi: ${legal.join(' ')}`);
      await conn.execute(
        `UPDATE vehicles SET admission_status = 'RECEIVED', status_reason = NULL, submitted_at = NOW(3) WHERE id = ?`, [v.id]
      );
      await recordEvent(conn, v.id, v.admission_status, 'RECEIVED', driverId, 'DRIVER', null);
    });
    return VehicleAdmissionService.getMine(driverId);
  }

  /** Archivo propio del conductor (foto o documento de su vehículo). */
  static async resolveDriverFile(driverId: string, kind: 'photo' | 'document', fileId: string): Promise<string> {
    const v = await loadDriverVehicle(getPool(), driverId);
    if (!v) throw new HttpError(404, 'No encontrado.');
    return VehicleAdmissionService.resolveFile(v.id, kind, fileId);
  }

  static async resolveFile(vehicleId: string, kind: 'photo' | 'document', fileId: string): Promise<string> {
    const table = kind === 'photo' ? 'vehicle_photos' : 'vehicle_documents';
    const [rows] = await getPool().query<RowDataPacket[]>(`SELECT file_path FROM ${table} WHERE id = ? AND vehicle_id = ?`, [fileId, vehicleId]);
    if (!rows[0]) throw new HttpError(404, 'Archivo no encontrado.');
    const { resolveStored } = await import('./vehicle-files');
    return resolveStored(String(rows[0].file_path));
  }

  // ============================================================ PANEL (staff)

  static async queue(status?: string) {
    const statuses = status
      ? String(status).toUpperCase().split(',').filter(Boolean)
      : ['RECEIVED', 'IN_REVIEW', 'OBSERVED', 'INSPECTION_PENDING'];
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT v.id, v.plate, v.brand, v.model, v.version, v.model_year, v.admission_status, v.requested_category, v.catalog_not_found,
              v.submitted_at, v.updated_at, v.approval_valid_until,
              u.id AS driver_id, u.full_name AS driver_name,
              (SELECT COUNT(*) FROM vehicle_photos p WHERE p.vehicle_id = v.id AND p.is_current = 1 AND EXISTS (
                 SELECT 1 FROM vehicle_photos q WHERE q.sha256 = p.sha256 AND q.vehicle_id <> v.id)) AS reused_photos
       FROM vehicles v
       LEFT JOIN vehicle_drivers vd ON vd.vehicle_id = v.id AND vd.is_active = 1
       LEFT JOIN users u ON u.id = vd.driver_id
       WHERE v.admission_status IN (?)
       ORDER BY COALESCE(v.submitted_at, v.created_at) ASC LIMIT 200`,
      [statuses]
    );
    return rows.map((r) => ({
      id: String(r.id), plate: String(r.plate), title: [r.brand, r.model, r.version, r.model_year].filter(Boolean).join(' '),
      status: r.admission_status as AdmissionStatus, requestedCategory: r.requested_category ?? null,
      catalogNotFound: Number(r.catalog_not_found) === 1, submittedAt: toIso(r.submitted_at), updatedAt: toIso(r.updated_at),
      approvalValidUntil: toDate(r.approval_valid_until), driverId: r.driver_id ?? null, driverName: r.driver_name ?? null,
      alerts: Number(r.reused_photos) > 0 ? ['Fotos repetidas de otro vehículo'] : [],
    }));
  }

  static async expiring(days?: number) {
    const within = Math.min(Math.max(Number(days) || (await getNumberSetting('vehicle_expiry_warning_days', 15)), 1), 120);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT v.id, v.plate, v.brand, v.model, v.approval_valid_until, v.next_inspection_due, u.full_name AS driver_name
       FROM vehicles v
       LEFT JOIN vehicle_drivers vd ON vd.vehicle_id = v.id AND vd.is_active = 1
       LEFT JOIN users u ON u.id = vd.driver_id
       WHERE v.admission_status = 'APPROVED' AND v.approval_valid_until <= ?
       ORDER BY v.approval_valid_until ASC LIMIT 200`,
      [addDays(todayLima(), within)]
    );
    return rows.map((r) => ({
      id: String(r.id), plate: String(r.plate), title: [r.brand, r.model].filter(Boolean).join(' '),
      approvalValidUntil: toDate(r.approval_valid_until), nextInspectionDue: toDate(r.next_inspection_due), driverName: r.driver_name ?? null,
    }));
  }

  static async detail(vehicleId: string, staff: StaffContext) {
    const pool = getPool();
    const v = await loadVehicle(pool, vehicleId);
    const [[docs], [photos], [drivers], [inspections], [events], [reused]] = await Promise.all([
      pool.query<RowDataPacket[]>('SELECT * FROM vehicle_documents WHERE vehicle_id = ? ORDER BY doc_type, created_at DESC', [vehicleId]),
      pool.query<RowDataPacket[]>('SELECT * FROM vehicle_photos WHERE vehicle_id = ? ORDER BY is_current DESC, slot, created_at DESC', [vehicleId]),
      pool.query<RowDataPacket[]>(
        `SELECT vd.driver_id, vd.relation, vd.license_category, vd.is_active, u.full_name, u.identity_status,
                dp.status AS driver_status, dp.license_number, dp.license_expiry
         FROM vehicle_drivers vd JOIN users u ON u.id = vd.driver_id LEFT JOIN driver_profiles dp ON dp.user_id = vd.driver_id
         WHERE vd.vehicle_id = ? ORDER BY vd.is_active DESC, vd.linked_at DESC`, [vehicleId]
      ),
      pool.query<RowDataPacket[]>('SELECT * FROM vehicle_inspections WHERE vehicle_id = ? ORDER BY created_at DESC', [vehicleId]),
      pool.query<RowDataPacket[]>('SELECT * FROM vehicle_admission_events WHERE vehicle_id = ? ORDER BY id DESC LIMIT 50', [vehicleId]),
      pool.query<RowDataPacket[]>(
        `SELECT p.slot, q.vehicle_id AS other_vehicle_id, ov.plate AS other_plate
         FROM vehicle_photos p JOIN vehicle_photos q ON q.sha256 = p.sha256 AND q.vehicle_id <> p.vehicle_id
         JOIN vehicles ov ON ov.id = q.vehicle_id WHERE p.vehicle_id = ?`, [vehicleId]
      ),
    ]);
    const inspIds = inspections.map((i) => i.id);
    const [items] = inspIds.length
      ? await pool.query<RowDataPacket[]>('SELECT * FROM vehicle_inspection_items WHERE inspection_id IN (?)', [inspIds])
      : [[] as RowDataPacket[]];
    const catalog = v.catalog_id ? await VehicleCatalogService.get(v.catalog_id) : null;
    const category = v.requested_category ? await VehicleCatalogService.getCategory(v.requested_category) : null;
    const blockers = await VehicleAdmissionService.approvalBlockers(pool, v, staff);
    return {
      vehicle: toVehicleView(v),
      hasFullVin: Boolean(v.vin_encrypted),
      catalog,
      category,
      drivers: drivers.map((d) => ({
        driverId: String(d.driver_id), name: d.full_name ?? null, relation: d.relation, licenseCategory: d.license_category ?? null,
        isActive: Number(d.is_active) === 1, identityStatus: d.identity_status ?? null, driverStatus: d.driver_status ?? null,
        licenseNumber: d.license_number ?? null, licenseExpiry: toDate(d.license_expiry),
      })),
      documents: docs.map(toDocView),
      photos: photos.map(toPhotoView),
      inspections: inspections.map((i) => ({
        id: String(i.id), kind: i.kind, mode: i.mode, reason: i.reason ?? null, inspectorId: String(i.inspector_id), status: i.status,
        recommendation: i.recommendation ?? null, odometerKm: num(i.odometer_km), notes: i.notes ?? null,
        scheduledFor: toIso(i.scheduled_for), startedAt: toIso(i.started_at), submittedAt: toIso(i.submitted_at),
        items: items.filter((it) => it.inspection_id === i.id).map((it) => ({
          key: String(it.item_key), result: it.result, comment: it.comment ?? null, hasPhoto: Boolean(it.photo_path),
        })),
      })),
      events: events.map((e) => ({
        from: e.from_status ?? null, to: e.to_status, category: e.category ?? null, actorId: e.actor_id, actorRole: e.actor_role,
        reason: e.reason ?? null, at: toIso(e.created_at),
      })),
      checks: {
        legal: legalFailures(declaredSpecs(v), await getLegalMinimums()),
        catalogMismatches: catalogMismatches(v, catalog),
        category: categoryFailures(v, category, catalog),
        reusedPhotos: reused.map((r) => ({ slot: r.slot, otherVehicleId: r.other_vehicle_id, otherPlate: r.other_plate })),
        approvalBlockers: blockers,
      },
    };
  }

  /** Cambia el estado con las transiciones permitidas. */
  private static async transition(
    vehicleId: string, staff: StaffContext, allowedFrom: AdmissionStatus[], to: AdmissionStatus, reason: string | null,
    extra?: (conn: PoolConnection, v: RowDataPacket) => Promise<void>
  ) {
    await withTransaction(async (conn) => {
      const v = await loadVehicle(conn, vehicleId, true);
      if (!allowedFrom.includes(v.admission_status)) {
        throw new HttpError(409, `No se puede pasar de ${v.admission_status} a ${to}.`);
      }
      await conn.execute('UPDATE vehicles SET admission_status = ?, status_reason = ? WHERE id = ?', [to, reason, vehicleId]);
      if (extra) await extra(conn, v);
      await recordEvent(conn, vehicleId, v.admission_status, to, staff.userId, actorRole(staff), reason);
    });
  }

  static async startReview(vehicleId: string, staff: StaffContext) {
    await VehicleAdmissionService.transition(vehicleId, staff, ['RECEIVED'], 'IN_REVIEW', null);
    return VehicleAdmissionService.detail(vehicleId, staff);
  }

  static async reviewDocument(vehicleId: string, docId: string, staff: StaffContext, status: unknown, note: unknown) {
    const s = String(status || '').toUpperCase();
    if (!['VALID', 'OBSERVED', 'REJECTED'].includes(s)) throw new HttpError(400, 'Resultado no válido.');
    const n = text(note, 255);
    if (s !== 'VALID' && !n) throw new HttpError(400, 'Escribe qué está mal en el documento.');
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM vehicle_documents WHERE id = ? AND vehicle_id = ?', [docId, vehicleId]);
    const d = rows[0];
    if (!d) throw new HttpError(404, 'Documento no encontrado.');
    if (d.superseded_by) throw new HttpError(409, 'Ese documento ya fue reemplazado por uno más nuevo.');
    if (s === 'VALID' && d.expires_at && toDate(d.expires_at)! < todayLima()) throw new HttpError(400, 'Ese documento ya venció.');
    await getPool().execute(
      'UPDATE vehicle_documents SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW(3) WHERE id = ?',
      [s, n, staff.userId, docId]
    );
    await getPool().execute(
      'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
      [staff.userId, actorRole(staff), 'VEHICLE_DOCUMENT_REVIEWED', 'vehicle', vehicleId, JSON.stringify({ docId, docType: d.doc_type, status: s, note: n })]
    );
    return VehicleAdmissionService.detail(vehicleId, staff);
  }

  static async observe(vehicleId: string, staff: StaffContext, reason: unknown) {
    const r = text(reason, 500);
    if (!r) throw new HttpError(400, 'Escribe qué tiene que corregir el conductor.');
    await VehicleAdmissionService.transition(vehicleId, staff, ['RECEIVED', 'IN_REVIEW', 'INSPECTION_PENDING'], 'OBSERVED', r);
    notifyDrivers(vehicleId, 'Tu vehículo tiene observaciones', r).catch(() => undefined);
    return VehicleAdmissionService.detail(vehicleId, staff);
  }

  static async reject(vehicleId: string, staff: StaffContext, reason: unknown) {
    const r = text(reason, 500);
    if (!r) throw new HttpError(400, 'Escribe el motivo del rechazo.');
    await VehicleAdmissionService.transition(vehicleId, staff, ['RECEIVED', 'IN_REVIEW', 'OBSERVED', 'INSPECTION_PENDING'], 'REJECTED', r);
    notifyDrivers(vehicleId, 'Tu vehículo no fue admitido', r).catch(() => undefined);
    return VehicleAdmissionService.detail(vehicleId, staff);
  }

  /** Vincula un vehículo "no encuentro mi versión" a una ficha del catálogo ya activa. */
  static async linkCatalog(vehicleId: string, staff: StaffContext, catalogId: unknown) {
    const c = await VehicleCatalogService.get(String(catalogId || ''));
    if (c.status !== 'ACTIVE') throw new HttpError(400, 'Primero activa esa ficha en el catálogo.');
    await withTransaction(async (conn) => {
      const v = await loadVehicle(conn, vehicleId, true);
      if (['APPROVED', 'REJECTED'].includes(v.admission_status)) throw new HttpError(409, 'Este vehículo ya fue resuelto.');
      await conn.execute('UPDATE vehicles SET catalog_id = ?, catalog_not_found = 0 WHERE id = ?', [c.id, vehicleId]);
      await conn.execute(
        'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
        [staff.userId, actorRole(staff), 'VEHICLE_CATALOG_LINKED', 'vehicle', vehicleId, JSON.stringify({ catalogId: c.id })]
      );
    });
    return VehicleAdmissionService.detail(vehicleId, staff);
  }

  /** Inspección de admisión, periódica o extraordinaria (esta última con motivo). */
  static async scheduleInspection(vehicleId: string, staff: StaffContext, input: Record<string, unknown>) {
    const kind = String(input.kind || 'ADMISSION').toUpperCase();
    if (!['ADMISSION', 'PERIODIC', 'EXTRAORDINARY'].includes(kind)) throw new HttpError(400, 'Tipo de inspección no válido.');
    const mode = String(input.mode || 'PHYSICAL').toUpperCase();
    if (!['PHYSICAL', 'PHOTO'].includes(mode)) throw new HttpError(400, 'Modo no válido.');
    const reason = text(input.reason, 255);
    if (kind === 'EXTRAORDINARY' && !reason) throw new HttpError(400, 'La inspección extraordinaria necesita un motivo.');
    const inspectorId = text(input.inspectorId, 64) ?? staff.userId;
    if (inspectorId !== staff.userId || !staff.isAdmin) {
      const [r] = await getPool().query<RowDataPacket[]>(
        `SELECT 1 FROM staff_roles WHERE user_id = ? AND role = 'INSPECTOR' AND revoked_at IS NULL`, [inspectorId]
      );
      const [a] = await getPool().query<RowDataPacket[]>('SELECT is_admin FROM users WHERE id = ?', [inspectorId]);
      if (!r[0] && Number(a[0]?.is_admin) !== 1) throw new HttpError(400, 'Esa persona no es inspector.');
    }
    const scheduledFor = input.scheduledFor ? new Date(String(input.scheduledFor)) : null;
    if (scheduledFor && Number.isNaN(scheduledFor.getTime())) throw new HttpError(400, 'Fecha de inspección no válida.');
    const id = newId('vin');
    await withTransaction(async (conn) => {
      const v = await loadVehicle(conn, vehicleId, true);
      if (kind === 'ADMISSION') {
        if (!['IN_REVIEW', 'INSPECTION_PENDING', 'EXPIRED'].includes(v.admission_status)) {
          throw new HttpError(409, 'Primero pasa el vehículo a revisión.');
        }
      } else if (!['APPROVED', 'SUSPENDED', 'EXPIRED'].includes(v.admission_status)) {
        throw new HttpError(409, 'Las inspecciones periódicas y extraordinarias son para vehículos ya admitidos.');
      }
      const [open] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM vehicle_inspections WHERE vehicle_id = ? AND status IN ('SCHEDULED','IN_PROGRESS')`, [vehicleId]
      );
      if (open[0]) throw new HttpError(409, 'Ya hay una inspección abierta para este vehículo.');
      await conn.execute(
        `INSERT INTO vehicle_inspections (id, vehicle_id, kind, mode, reason, inspector_id, status, scheduled_for, created_by)
         VALUES (?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?)`,
        [id, vehicleId, kind, mode, reason, inspectorId, scheduledFor, staff.userId]
      );
      if (kind === 'ADMISSION' && v.admission_status === 'IN_REVIEW') {
        await conn.execute(`UPDATE vehicles SET admission_status = 'INSPECTION_PENDING' WHERE id = ?`, [vehicleId]);
        await recordEvent(conn, vehicleId, 'IN_REVIEW', 'INSPECTION_PENDING', staff.userId, actorRole(staff), reason, { inspectionId: id });
      } else {
        await conn.execute(
          'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
          [staff.userId, actorRole(staff), 'VEHICLE_INSPECTION_SCHEDULED', 'vehicle', vehicleId, JSON.stringify({ inspectionId: id, kind, mode, reason })]
        );
      }
    });
    if (scheduledFor) {
      notifyDrivers(vehicleId, 'Inspección de tu vehículo', `Tu inspección quedó para el ${scheduledFor.toLocaleString('es-PE', { timeZone: 'America/Lima' })}.`)
        .catch(() => undefined);
    }
    return VehicleAdmissionService.detail(vehicleId, staff);
  }

  /** Todo lo que impide aprobar hoy, en palabras simples. Vacío = se puede aprobar. */
  static async approvalBlockers(exec: Exec, v: RowDataPacket, staff: StaffContext, categoryCode?: string): Promise<string[]> {
    const out: string[] = [];
    if (!['IN_REVIEW', 'INSPECTION_PENDING', 'EXPIRED'].includes(v.admission_status)) out.push('El vehículo no está en revisión.');
    if (!staff.canApprove) out.push('Tu usuario no tiene permiso para aprobar.');
    if (!v.catalog_id) out.push('Falta vincular el vehículo a una ficha activa del catálogo.');
    const catalog = v.catalog_id ? await VehicleCatalogService.get(v.catalog_id).catch(() => null) : null;
    if (catalog && catalog.status !== 'ACTIVE') out.push('La ficha del catálogo no está activa.');
    out.push(...legalFailures(declaredSpecs(v), await getLegalMinimums()));
    out.push(...catalogMismatches(v, catalog));
    const code = (categoryCode || v.requested_category || '').toUpperCase();
    const cat = code ? await VehicleCatalogService.getCategory(code) : null;
    out.push(...categoryFailures(v, cat, catalog));

    const today = todayLima();
    const docs = await currentDocs(exec, v.id);
    for (const t of requiredDocTypes(v.owner_type)) {
      const d = docs.find((x) => x.doc_type === t);
      if (!d) out.push(`Falta ${DOC_LABEL[t]}.`);
      else if (d.status !== 'VALID') out.push(`Falta validar ${DOC_LABEL[t]}.`);
      else if (DOCS_WITH_EXPIRY.has(t) && (!d.expires_at || toDate(d.expires_at)! < today)) out.push(`${DOC_LABEL[t]} vencido.`);
    }
    const photos = await currentPhotos(exec, v.id);
    for (const s of PHOTO_SLOTS) if (!photos.find((p) => p.slot === s)) out.push(`Falta la foto: ${SLOT_LABEL[s]}.`);

    const interval = cat?.inspectionIntervalDays || (await getNumberSetting('vehicle_inspection_interval_days', 90));
    const [insp] = await exec.query<RowDataPacket[]>(
      `SELECT * FROM vehicle_inspections WHERE vehicle_id = ? AND status IN ('SUBMITTED','CLOSED') ORDER BY submitted_at DESC LIMIT 1`, [v.id]
    );
    const last = insp[0];
    if (!last) out.push('Falta la inspección del vehículo.');
    else {
      if (toDate(last.submitted_at)! < addDays(today, -interval)) out.push('La última inspección es muy antigua.');
      if (last.recommendation === 'REJECT') out.push('La inspección recomendó rechazar.');
      const [bad] = await exec.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM vehicle_inspection_items WHERE inspection_id = ? AND result = 'REJECTED'`, [last.id]
      );
      if (Number(bad[0].n) > 0) out.push('La inspección tiene puntos rechazados.');
      if (!staff.isAdmin && last.inspector_id === staff.userId) out.push('No puedes aprobar una inspección que hiciste tú.');
    }

    const [drivers] = await exec.query<RowDataPacket[]>(
      `SELECT vd.driver_id, vd.license_category, u.identity_status, dp.status, dp.license_number, dp.license_expiry
       FROM vehicle_drivers vd JOIN users u ON u.id = vd.driver_id LEFT JOIN driver_profiles dp ON dp.user_id = vd.driver_id
       WHERE vd.vehicle_id = ? AND vd.is_active = 1`, [v.id]
    );
    if (!drivers.length) out.push('El vehículo no tiene conductor vinculado.');
    for (const d of drivers) {
      if (d.identity_status !== 'APPROVED') out.push('La identidad del conductor no está aprobada.');
      if (!d.status) out.push('El conductor no tiene perfil de conductor.');
      if (d.status === 'REJECTED') out.push('El conductor está rechazado.');
      if (!TAXI_LICENSES.has(String(d.license_category || ''))) out.push('La licencia del conductor no habilita TAXI.');
      if (!d.license_number) out.push('Falta el número de licencia del conductor.');
      if (!d.license_expiry || toDate(d.license_expiry)! < today) out.push('La licencia del conductor está vencida o sin fecha.');
    }
    return [...new Set(out)];
  }

  static async approve(vehicleId: string, staff: StaffContext, input: { category?: unknown; note?: unknown }) {
    const note = text(input.note, 500);
    let driverIds: string[] = [];
    const warnings: string[] = [];
    await withTransaction(async (conn) => {
      const v = await loadVehicle(conn, vehicleId, true);
      const categoryCode = (text(input.category, 20) ?? v.requested_category ?? '').toUpperCase();
      const blockers = await VehicleAdmissionService.approvalBlockers(conn, v, staff, categoryCode);
      if (blockers.length) throw new HttpError(400, `Todavía no se puede aprobar: ${blockers.join(' ')}`);

      const cat = (await VehicleCatalogService.getCategory(categoryCode))!;
      const interval = cat.inspectionIntervalDays || (await getNumberSetting('vehicle_inspection_interval_days', 90));
      const [insp] = await conn.query<RowDataPacket[]>(
        `SELECT * FROM vehicle_inspections WHERE vehicle_id = ? AND status IN ('SUBMITTED','CLOSED') ORDER BY submitted_at DESC LIMIT 1`, [v.id]
      );
      const nextInspection = addDays(toDate(insp[0].submitted_at)!, interval);
      const docs = await currentDocs(conn, v.id);
      const doc = (t: DocType) => docs.find((d) => d.doc_type === t)!;
      const validUntil = [toDate(doc('SOAT').expires_at)!, toDate(doc('CITV').expires_at)!, toDate(doc('TUC').expires_at)!, nextInspection].sort()[0];
      const photos = await currentPhotos(conn, v.id);
      const photo = (s: PhotoSlot) => String(photos.find((p) => p.slot === s)!.file_path);

      await conn.execute(
        `UPDATE vehicles SET admission_status = 'APPROVED', assigned_category = ?, approval_valid_until = ?, next_inspection_due = ?,
           last_inspection_at = ?, approved_at = NOW(3), approved_by = ?, status_reason = ?, expiry_warned_for = NULL WHERE id = ?`,
        [cat.code, validUntil, nextInspection, insp[0].submitted_at, staff.userId, note, v.id]
      );
      await conn.execute(`UPDATE vehicle_inspections SET status = 'CLOSED' WHERE id = ?`, [insp[0].id]);

      // Copiar lo verificado a las tablas que lee el despacho (sin tocar el despacho).
      const [drivers] = await conn.query<RowDataPacket[]>(
        `SELECT vd.driver_id, vd.license_category, u.dni, dp.status, dp.rejection_reason
         FROM vehicle_drivers vd JOIN users u ON u.id = vd.driver_id JOIN driver_profiles dp ON dp.user_id = vd.driver_id
         WHERE vd.vehicle_id = ? AND vd.is_active = 1 FOR UPDATE`, [v.id]
      );
      for (const d of drivers) {
        const driverId = String(d.driver_id);
        driverIds.push(driverId);
        const idPhoto = async (kind: 'DNI_FRONT' | 'SELFIE_DNI', prefix: string): Promise<string | null> => {
          const [r] = await conn.query<RowDataPacket[]>('SELECT file_path FROM identity_documents WHERE user_id = ? AND kind = ?', [driverId, kind]);
          if (!r[0]) return null;
          const full = path.join(IDENTITY_UPLOAD_ROOT, String(r[0].file_path));
          if (!full.startsWith(IDENTITY_UPLOAD_ROOT) || !fs.existsSync(full)) return null;
          return copyIntoDriverTaxiDir(full, driverId, prefix);
        };
        const [cur] = await conn.query<RowDataPacket[]>('SELECT dni_photo_path, face_photo_path FROM driver_taxi_checklist WHERE user_id = ?', [driverId]);
        const dniPhoto = cur[0]?.dni_photo_path || (await idPhoto('DNI_FRONT', 'dniPhoto'));
        const facePhoto = cur[0]?.face_photo_path || (await idPhoto('SELFIE_DNI', 'facePhoto'));
        if (!dniPhoto || !facePhoto) throw new HttpError(400, 'No encuentro las fotos de identidad del conductor (DNI y selfie).');
        await conn.execute(
          `INSERT INTO driver_taxi_checklist (user_id, dni_number, dni_photo_path, license_category, soat_expiry, soat_photo_path,
             technical_review_expiry, technical_review_photo_path, tuc_number, tuc_photo_path, vehicle_front_photo_path,
             vehicle_side_photo_path, vehicle_plate_photo_path, face_photo_path, submitted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(3))
           ON DUPLICATE KEY UPDATE dni_number = COALESCE(dni_number, VALUES(dni_number)), dni_photo_path = VALUES(dni_photo_path),
             license_category = VALUES(license_category), soat_expiry = VALUES(soat_expiry), soat_photo_path = VALUES(soat_photo_path),
             technical_review_expiry = VALUES(technical_review_expiry), technical_review_photo_path = VALUES(technical_review_photo_path),
             tuc_number = VALUES(tuc_number), tuc_photo_path = VALUES(tuc_photo_path), vehicle_front_photo_path = VALUES(vehicle_front_photo_path),
             vehicle_side_photo_path = VALUES(vehicle_side_photo_path), vehicle_plate_photo_path = VALUES(vehicle_plate_photo_path),
             face_photo_path = VALUES(face_photo_path), submitted_at = NOW(3)`,
          [driverId, d.dni ?? null, dniPhoto, d.license_category, toDate(doc('SOAT').expires_at), doc('SOAT').file_path,
            toDate(doc('CITV').expires_at), doc('CITV').file_path, doc('TUC').doc_number, doc('TUC').file_path,
            photo('FRONT'), photo('LEFT'), photo('REAR'), facePhoto]
        );
        // El conductor queda apto solo si estaba pendiente o suspendido por documentos del auto.
        const reason = String(d.rejection_reason || '');
        const canActivate = d.status === 'PENDING' || d.status === 'UNDER_REVIEW' ||
          (d.status === 'SUSPENDED' && (reason.startsWith('Documento TAXI vencido') || reason.startsWith('Unidad TAXI')));
        try {
          await conn.execute(
            `UPDATE driver_profiles SET vehicle_category = 'AUTO', vehicle_plate = ?, vehicle_brand = ?, vehicle_model = ?, vehicle_year = ?,
               vehicle_color = ?, status = ?, rejection_reason = CASE WHEN ? THEN NULL ELSE rejection_reason END
             WHERE user_id = ?`,
            [v.plate, v.brand, v.model, v.model_year, v.color, canActivate ? 'APPROVED' : d.status, canActivate ? 1 : 0, driverId]
          );
        } catch (err) {
          if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Otro perfil de conductor ya usa esa placa. Revísalo antes de aprobar.');
          throw err;
        }
        if (!canActivate && d.status !== 'APPROVED') warnings.push(`El conductor sigue en estado ${d.status}; revísalo en Conductores.`);
      }
      await recordEvent(conn, v.id, v.admission_status, 'APPROVED', staff.userId, actorRole(staff), note,
        { validUntil, nextInspection, inspectionId: insp[0].id, selfApproved: insp[0].inspector_id === staff.userId }, cat.code);
    });
    for (const id of driverIds) {
      PushService.sendToUser(id, { title: 'Vehículo aprobado', body: 'Tu auto ya está habilitado en Zénith Taxi.', data: { type: 'VEHICLE_ADMISSION', vehicleId } })
        .catch(() => undefined);
    }
    driverIds = [];
    return { ...(await VehicleAdmissionService.detail(vehicleId, staff)), warnings };
  }

  /** Suspende el vehículo y deja fuera del despacho TAXI a sus conductores. */
  static async suspend(vehicleId: string, staff: StaffContext, reason: unknown) {
    const r = text(reason, 500);
    if (!r) throw new HttpError(400, 'Escribe el motivo de la suspensión.');
    await VehicleAdmissionService.transition(vehicleId, staff, ['APPROVED', 'EXPIRED'], 'SUSPENDED', r, async (conn, v) => {
      await suspendLinkedDrivers(conn, v.id, `Unidad TAXI suspendida: ${r}`.slice(0, 255));
    });
    notifyDrivers(vehicleId, 'Tu vehículo fue suspendido', r).catch(() => undefined);
    return VehicleAdmissionService.detail(vehicleId, staff);
  }

  /** Una suspensión se levanta volviendo a revisión: se aprueba otra vez con todo vigente. */
  static async reactivate(vehicleId: string, staff: StaffContext, reason: unknown) {
    const r = text(reason, 500);
    if (!r) throw new HttpError(400, 'Escribe por qué se reabre la revisión.');
    await VehicleAdmissionService.transition(vehicleId, staff, ['SUSPENDED', 'REJECTED'], 'IN_REVIEW', r);
    return VehicleAdmissionService.detail(vehicleId, staff);
  }

  static async revealVin(vehicleId: string, staff: StaffContext) {
    if (!staff.isAdmin) throw new HttpError(403, 'Solo el administrador puede ver el VIN completo.');
    const v = await loadVehicle(getPool(), vehicleId);
    const vin = decryptVin(v.vin_encrypted ?? null);
    await getPool().execute(
      'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
      [staff.userId, 'ADMIN', 'VEHICLE_VIN_REVEALED', 'vehicle', vehicleId, JSON.stringify({ found: Boolean(vin) })]
    );
    if (!vin) throw new HttpError(404, 'No hay VIN completo guardado (falta la clave de cifrado o no se registró).');
    return { vin };
  }
}

/** Pasa a SUSPENDED a los conductores aprobados del vehículo (el despacho ya no los ve para TAXI). */
export const suspendLinkedDrivers = async (conn: Exec, vehicleId: string, reason: string): Promise<string[]> => {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT dp.user_id FROM vehicle_drivers vd JOIN driver_profiles dp ON dp.user_id = vd.driver_id
     WHERE vd.vehicle_id = ? AND vd.is_active = 1 AND dp.status = 'APPROVED' AND dp.vehicle_category = 'AUTO'`, [vehicleId]
  );
  const ids = rows.map((r) => String(r.user_id));
  if (ids.length) {
    await conn.query(`UPDATE driver_profiles SET status = 'SUSPENDED', rejection_reason = ? WHERE user_id IN (?)`, [reason, ids]);
  }
  return ids;
};

export { toVehicleView, toCatalogView, toCategoryView };
