/**
 * ZÉNITH TAXI — CATÁLOGO MAESTRO DE VEHÍCULOS Y CATEGORÍAS
 *
 * "Ningún modelo se aprueba por marca o nombre": una versión solo admite
 * postulantes cuando está ACTIVE, y solo pasa a ACTIVE con fuente técnica y
 * con su ficha (peso neto, cilindrada, puertas, plazas) dentro de los mínimos
 * legales del RNV art. 25, que salen de app_settings.
 */
import crypto from 'crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { getNumberSetting } from './settings.service';

export type CatalogStatus = 'IN_EVALUATION' | 'ACTIVE' | 'INACTIVE' | 'NOT_ADMITTED';
export type CategoryStatus = 'ACTIVE' | 'RESERVED' | 'INACTIVE';
export type Powertrain = 'COMBUSTION' | 'HYBRID' | 'ELECTRIC' | 'OTHER';

const CATALOG_STATUSES = new Set<CatalogStatus>(['IN_EVALUATION', 'ACTIVE', 'INACTIVE', 'NOT_ADMITTED']);
const CATEGORY_STATUSES = new Set<CategoryStatus>(['ACTIVE', 'RESERVED', 'INACTIVE']);
const POWERTRAINS = new Set<Powertrain>(['COMBUSTION', 'HYBRID', 'ELECTRIC', 'OTHER']);
const BODY_TYPES = new Set(['SEDAN', 'HATCHBACK', 'SUV', 'STATION_WAGON', 'MINIVAN', 'OTHER']);
const FUELS = new Set(['GNV', 'GLP', 'GASOLINA', 'DIESEL', 'ELECTRICO']);

export interface LegalMinimums {
  netWeightKg: number;
  displacementCc: number;
  doors: number;
  evRangeKm: number;
  evPowerKw: number;
}

export const getLegalMinimums = async (): Promise<LegalMinimums> => ({
  netWeightKg: await getNumberSetting('vehicle_legal_min_net_weight_kg', 1000),
  displacementCc: await getNumberSetting('vehicle_legal_min_displacement_cc', 1250),
  doors: await getNumberSetting('vehicle_legal_min_doors', 4),
  evRangeKm: await getNumberSetting('vehicle_legal_min_ev_range_km', 200),
  evPowerKw: await getNumberSetting('vehicle_legal_min_ev_power_kw', 80),
});

export interface TechSpecs {
  vehicleClass: string | null;
  powertrain: string | null;
  displacementCc: number | null;
  netWeightKg: number | null;
  evRangeKm: number | null;
  evPowerKw: number | null;
  doors: number | null;
}

/**
 * Requisitos legales del RNV art. 25 sobre una ficha (de la TIV o del catálogo).
 * Devuelve la lista de fallas en palabras simples; vacía = cumple.
 * Los híbridos quedan fuera hasta verificar la norma (especificación, Riesgos).
 */
export const legalFailures = (s: TechSpecs, min: LegalMinimums): string[] => {
  const out: string[] = [];
  if (s.vehicleClass && s.vehicleClass.toUpperCase() !== 'M1') out.push('La categoría de la tarjeta debe ser M1.');
  if (s.netWeightKg === null) out.push('Falta el peso neto.');
  else if (s.netWeightKg < min.netWeightKg) out.push(`Peso neto menor a ${min.netWeightKg} kg.`);
  if (s.doors === null) out.push('Falta el número de puertas.');
  else if (s.doors < min.doors) out.push(`Tiene menos de ${min.doors} puertas.`);
  const pt = (s.powertrain || '').toUpperCase();
  if (!pt) out.push('Falta el tipo de motor.');
  if (pt === 'COMBUSTION') {
    if (s.displacementCc === null) out.push('Falta la cilindrada.');
    else if (s.displacementCc < min.displacementCc) out.push(`Cilindrada menor a ${min.displacementCc} cm³.`);
  }
  if (pt === 'ELECTRIC') {
    const rangeOk = s.evRangeKm !== null && s.evRangeKm >= min.evRangeKm;
    const powerOk = s.evPowerKw !== null && s.evPowerKw >= min.evPowerKw;
    if (!rangeOk && !powerOk) out.push(`Eléctrico: necesita ${min.evRangeKm} km de autonomía o ${min.evPowerKw} kW de potencia.`);
  }
  if (pt === 'HYBRID') out.push('Los híbridos están en verificación legal; todavía no se admiten.');
  if (pt === 'OTHER') out.push('Tipo de motor no admitido.');
  return out;
};

export interface CategoryView {
  code: string;
  name: string;
  description: string | null;
  rankOrder: number;
  status: CategoryStatus;
  minModelYear: number | null;
  minSeats: number | null;
  minDoors: number | null;
  bodyTypes: string[] | null;
  requiredEquipment: string[] | null;
  inspectionIntervalDays: number | null;
}

export interface CatalogView {
  id: string;
  brand: string;
  model: string;
  version: string;
  yearFrom: number | null;
  yearTo: number | null;
  vehicleClass: string | null;
  powertrain: Powertrain | null;
  fuelTypes: string[] | null;
  displacementCc: number | null;
  netWeightKg: number | null;
  evRangeKm: number | null;
  evPowerKw: number | null;
  doors: number | null;
  seatsInclDriver: number | null;
  bodyType: string | null;
  equipment: string[] | null;
  candidateCategory: string | null;
  status: CatalogStatus;
  techSource: string | null;
  techSourceUrl: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  notes: string | null;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const json = <T>(v: unknown): T | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') { try { return JSON.parse(v) as T; } catch { return null; } }
  return v as T;
};

export const toCategoryView = (r: RowDataPacket): CategoryView => ({
  code: String(r.code),
  name: String(r.name),
  description: r.description ?? null,
  rankOrder: Number(r.rank_order),
  status: r.status as CategoryStatus,
  minModelYear: num(r.min_model_year),
  minSeats: num(r.min_seats),
  minDoors: num(r.min_doors),
  bodyTypes: json<string[]>(r.body_types),
  requiredEquipment: json<string[]>(r.required_equipment),
  inspectionIntervalDays: num(r.inspection_interval_days),
});

export const toCatalogView = (r: RowDataPacket): CatalogView => ({
  id: String(r.id),
  brand: String(r.brand),
  model: String(r.model),
  version: String(r.version ?? ''),
  yearFrom: num(r.year_from),
  yearTo: num(r.year_to),
  vehicleClass: r.vehicle_class ?? null,
  powertrain: (r.powertrain ?? null) as Powertrain | null,
  fuelTypes: json<string[]>(r.fuel_types),
  displacementCc: num(r.displacement_cc),
  netWeightKg: num(r.net_weight_kg),
  evRangeKm: num(r.ev_range_km),
  evPowerKw: num(r.ev_power_kw),
  doors: num(r.doors),
  seatsInclDriver: num(r.seats_incl_driver),
  bodyType: r.body_type ?? null,
  equipment: json<string[]>(r.equipment),
  candidateCategory: r.candidate_category ?? null,
  status: r.status as CatalogStatus,
  techSource: r.tech_source ?? null,
  techSourceUrl: r.tech_source_url ?? null,
  verifiedAt: toIso(r.verified_at),
  verifiedBy: r.verified_by ?? null,
  notes: r.notes ?? null,
});

// ---------------------------------------------------------------- limpieza de entradas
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
const listOf = (v: unknown, allowed?: Set<string>): string[] | null => {
  if (v === null || v === undefined || v === '') return null;
  const arr = Array.isArray(v) ? v : String(v).split(',');
  const clean = arr.map((x) => String(x).trim().toUpperCase()).filter(Boolean);
  if (allowed) for (const x of clean) if (!allowed.has(x)) throw new HttpError(400, `Valor no válido: ${x}.`);
  return clean.length ? clean : null;
};
const equipmentList = (v: unknown): string[] | null => {
  if (v === null || v === undefined || v === '') return null;
  const arr = Array.isArray(v) ? v : String(v).split(',');
  const clean = arr.map((x) => String(x).trim().toLowerCase().replace(/\s+/g, '_').slice(0, 40)).filter(Boolean);
  return clean.length ? clean : null;
};

export interface CatalogInput {
  brand?: unknown; model?: unknown; version?: unknown; yearFrom?: unknown; yearTo?: unknown;
  vehicleClass?: unknown; powertrain?: unknown; fuelTypes?: unknown; displacementCc?: unknown; netWeightKg?: unknown;
  evRangeKm?: unknown; evPowerKw?: unknown; doors?: unknown; seatsInclDriver?: unknown; bodyType?: unknown;
  equipment?: unknown; candidateCategory?: unknown; techSource?: unknown; techSourceUrl?: unknown; notes?: unknown;
}

const cleanCatalogInput = (i: CatalogInput) => {
  const brand = text(i.brand, 60);
  const model = text(i.model, 60);
  if (!brand) throw new HttpError(400, 'Escribe la marca.');
  if (!model) throw new HttpError(400, 'Escribe el modelo.');
  const powertrain = text(i.powertrain, 20)?.toUpperCase() ?? null;
  if (powertrain && !POWERTRAINS.has(powertrain as Powertrain)) throw new HttpError(400, 'Tipo de motor no válido.');
  const bodyType = text(i.bodyType, 20)?.toUpperCase() ?? null;
  if (bodyType && !BODY_TYPES.has(bodyType)) throw new HttpError(400, 'Carrocería no válida.');
  const yearFrom = intOrNull(i.yearFrom, 1980, 2100, 'Año desde');
  const yearTo = intOrNull(i.yearTo, 1980, 2100, 'Año hasta');
  if (yearFrom && yearTo && yearTo < yearFrom) throw new HttpError(400, 'El año hasta no puede ser menor que el año desde.');
  const url = text(i.techSourceUrl, 500);
  if (url && !/^https:\/\//i.test(url)) throw new HttpError(400, 'El enlace de la fuente técnica debe empezar con https://');
  return {
    brand, model, version: text(i.version, 80) || '', yearFrom, yearTo,
    vehicleClass: text(i.vehicleClass, 10)?.toUpperCase() ?? null,
    powertrain,
    fuelTypes: listOf(i.fuelTypes, FUELS),
    displacementCc: intOrNull(i.displacementCc, 50, 10000, 'Cilindrada'),
    netWeightKg: intOrNull(i.netWeightKg, 300, 10000, 'Peso neto'),
    evRangeKm: intOrNull(i.evRangeKm, 1, 2000, 'Autonomía'),
    evPowerKw: intOrNull(i.evPowerKw, 1, 2000, 'Potencia'),
    doors: intOrNull(i.doors, 1, 9, 'Puertas'),
    seatsInclDriver: intOrNull(i.seatsInclDriver, 1, 20, 'Plazas'),
    bodyType,
    equipment: equipmentList(i.equipment),
    candidateCategory: text(i.candidateCategory, 20)?.toUpperCase() ?? null,
    techSource: text(i.techSource, 255),
    techSourceUrl: url,
    notes: text(i.notes, 2000),
  };
};

const newId = () => `vc_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

export class VehicleCatalogService {
  // ------------------------------------------------------------ categorías
  static async listCategories(): Promise<CategoryView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM vehicle_categories ORDER BY rank_order');
    return rows.map(toCategoryView);
  }

  static async getCategory(code: string): Promise<CategoryView | null> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM vehicle_categories WHERE code = ?', [code]);
    return rows[0] ? toCategoryView(rows[0]) : null;
  }

  static async updateCategory(code: string, input: Record<string, unknown>, actorId: string): Promise<CategoryView> {
    const current = await VehicleCatalogService.getCategory(String(code).toUpperCase());
    if (!current) throw new HttpError(404, 'Categoría no encontrada.');
    const status = input.status === undefined ? current.status : String(input.status).toUpperCase();
    if (!CATEGORY_STATUSES.has(status as CategoryStatus)) throw new HttpError(400, 'Estado de categoría no válido.');
    const v = {
      name: text(input.name, 60) ?? current.name,
      description: input.description === undefined ? current.description : text(input.description, 255),
      status,
      minModelYear: input.minModelYear === undefined ? current.minModelYear : intOrNull(input.minModelYear, 1980, 2100, 'Año mínimo'),
      minSeats: input.minSeats === undefined ? current.minSeats : intOrNull(input.minSeats, 1, 20, 'Plazas mínimas'),
      minDoors: input.minDoors === undefined ? current.minDoors : intOrNull(input.minDoors, 1, 9, 'Puertas mínimas'),
      bodyTypes: input.bodyTypes === undefined ? current.bodyTypes : listOf(input.bodyTypes, BODY_TYPES),
      requiredEquipment: input.requiredEquipment === undefined ? current.requiredEquipment : equipmentList(input.requiredEquipment),
      inspectionIntervalDays: input.inspectionIntervalDays === undefined ? current.inspectionIntervalDays : intOrNull(input.inspectionIntervalDays, 7, 730, 'Días entre inspecciones'),
    };
    await getPool().execute(
      `UPDATE vehicle_categories SET name = ?, description = ?, status = ?, min_model_year = ?, min_seats = ?, min_doors = ?,
         body_types = ?, required_equipment = ?, inspection_interval_days = ?, updated_by = ? WHERE code = ?`,
      [v.name, v.description, v.status, v.minModelYear, v.minSeats, v.minDoors,
        v.bodyTypes ? JSON.stringify(v.bodyTypes) : null, v.requiredEquipment ? JSON.stringify(v.requiredEquipment) : null,
        v.inspectionIntervalDays, actorId, current.code]
    );
    await auditCatalog(actorId, 'VEHICLE_CATEGORY_UPDATED', current.code, v);
    return (await VehicleCatalogService.getCategory(current.code))!;
  }

  // ------------------------------------------------------------ catálogo
  static async list(opts: { status?: string; search?: string; forDrivers?: boolean } = {}): Promise<CatalogView[]> {
    const cond: string[] = [];
    const params: unknown[] = [];
    if (opts.forDrivers) {
      cond.push(`c.status = 'ACTIVE'`);
    } else if (opts.status && CATALOG_STATUSES.has(opts.status as CatalogStatus)) {
      cond.push('c.status = ?'); params.push(opts.status);
    }
    const q = typeof opts.search === 'string' ? opts.search.trim().slice(0, 60) : '';
    if (q) { cond.push('CONCAT_WS(\' \', c.brand, c.model, c.version) LIKE ?'); params.push(`%${q}%`); }
    const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT c.* FROM vehicle_catalog c ${where} ORDER BY c.brand, c.model, c.version, c.year_from LIMIT 300`, params
    );
    return rows.map(toCatalogView);
  }

  static async get(id: string): Promise<CatalogView> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM vehicle_catalog WHERE id = ?', [id]);
    if (!rows[0]) throw new HttpError(404, 'Modelo no encontrado en el catálogo.');
    return toCatalogView(rows[0]);
  }

  static async create(input: CatalogInput, actorId: string): Promise<CatalogView> {
    const v = cleanCatalogInput(input);
    if (v.candidateCategory && !(await VehicleCatalogService.getCategory(v.candidateCategory))) throw new HttpError(400, 'Categoría no válida.');
    const id = newId();
    try {
      await getPool().execute(
        `INSERT INTO vehicle_catalog (id, brand, model, version, year_from, year_to, vehicle_class, powertrain, fuel_types,
           displacement_cc, net_weight_kg, ev_range_km, ev_power_kw, doors, seats_incl_driver, body_type, equipment,
           candidate_category, status, tech_source, tech_source_url, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IN_EVALUATION', ?, ?, ?)`,
        [id, v.brand, v.model, v.version, v.yearFrom, v.yearTo, v.vehicleClass, v.powertrain, v.fuelTypes ? JSON.stringify(v.fuelTypes) : null,
          v.displacementCc, v.netWeightKg, v.evRangeKm, v.evPowerKw, v.doors, v.seatsInclDriver, v.bodyType,
          v.equipment ? JSON.stringify(v.equipment) : null, v.candidateCategory, v.techSource, v.techSourceUrl, v.notes]
      );
    } catch (err) {
      if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Esa versión ya está en el catálogo con el mismo año desde.');
      throw err;
    }
    await auditCatalog(actorId, 'VEHICLE_CATALOG_CREATED', id, { brand: v.brand, model: v.model, version: v.version });
    return VehicleCatalogService.get(id);
  }

  /** Editar una ficha ACTIVE la devuelve a IN_EVALUATION: hay que volver a verificarla. */
  static async update(id: string, input: CatalogInput, actorId: string): Promise<CatalogView> {
    const current = await VehicleCatalogService.get(id);
    const v = cleanCatalogInput({ ...current, ...input } as CatalogInput);
    if (v.candidateCategory && !(await VehicleCatalogService.getCategory(v.candidateCategory))) throw new HttpError(400, 'Categoría no válida.');
    const nextStatus = current.status === 'ACTIVE' ? 'IN_EVALUATION' : current.status;
    try {
      await getPool().execute(
        `UPDATE vehicle_catalog SET brand = ?, model = ?, version = ?, year_from = ?, year_to = ?, vehicle_class = ?, powertrain = ?,
           fuel_types = ?, displacement_cc = ?, net_weight_kg = ?, ev_range_km = ?, ev_power_kw = ?, doors = ?, seats_incl_driver = ?,
           body_type = ?, equipment = ?, candidate_category = ?, tech_source = ?, tech_source_url = ?, notes = ?, status = ?,
           verified_at = CASE WHEN ? = 'IN_EVALUATION' THEN NULL ELSE verified_at END,
           verified_by = CASE WHEN ? = 'IN_EVALUATION' THEN NULL ELSE verified_by END
         WHERE id = ?`,
        [v.brand, v.model, v.version, v.yearFrom, v.yearTo, v.vehicleClass, v.powertrain, v.fuelTypes ? JSON.stringify(v.fuelTypes) : null,
          v.displacementCc, v.netWeightKg, v.evRangeKm, v.evPowerKw, v.doors, v.seatsInclDriver, v.bodyType,
          v.equipment ? JSON.stringify(v.equipment) : null, v.candidateCategory, v.techSource, v.techSourceUrl, v.notes, nextStatus,
          nextStatus, nextStatus, id]
      );
    } catch (err) {
      if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Esa versión ya está en el catálogo con el mismo año desde.');
      throw err;
    }
    await auditCatalog(actorId, 'VEHICLE_CATALOG_UPDATED', id, { from: current.status, to: nextStatus });
    return VehicleCatalogService.get(id);
  }

  /**
   * Cambia el estado de una ficha. Pasar a ACTIVE exige fuente técnica, ficha completa y
   * que cumpla los mínimos legales; una ficha que no los cumple solo puede ser NOT_ADMITTED.
   */
  static async setStatus(id: string, status: string, actorId: string, note?: string): Promise<CatalogView> {
    const next = String(status || '').toUpperCase() as CatalogStatus;
    if (!CATALOG_STATUSES.has(next)) throw new HttpError(400, 'Estado no válido.');
    const c = await VehicleCatalogService.get(id);
    if (next === 'ACTIVE') {
      if (!c.techSource) throw new HttpError(400, 'Para activar un modelo falta la fuente técnica.');
      if (!c.candidateCategory) throw new HttpError(400, 'Para activar un modelo elige su categoría candidata.');
      if (!c.version && c.yearFrom === null) throw new HttpError(400, 'Para activar un modelo indica la versión o el rango de años.');
      if (c.seatsInclDriver === null) throw new HttpError(400, 'Falta el número de plazas en la ficha.');
      const fails = legalFailures(c, await getLegalMinimums());
      if (fails.length) throw new HttpError(400, `La ficha no cumple lo legal: ${fails.join(' ')}`);
      const cat = await VehicleCatalogService.getCategory(c.candidateCategory);
      if (!cat || cat.status === 'RESERVED') throw new HttpError(400, 'La categoría candidata no admite modelos todavía.');
    }
    if (next === 'NOT_ADMITTED' && !text(note, 255) && !c.notes) throw new HttpError(400, 'Escribe el motivo para marcarlo como no admitido.');
    const extraNote = text(note, 255);
    await getPool().execute(
      `UPDATE vehicle_catalog SET status = ?,
         verified_at = CASE WHEN ? = 'ACTIVE' THEN NOW(3) ELSE verified_at END,
         verified_by = CASE WHEN ? = 'ACTIVE' THEN ? ELSE verified_by END,
         notes = CASE WHEN ? IS NULL THEN notes ELSE CONCAT_WS('\n', notes, ?) END
       WHERE id = ?`,
      [next, next, next, actorId, extraNote, extraNote, id]
    );
    await auditCatalog(actorId, 'VEHICLE_CATALOG_STATUS', id, { from: c.status, to: next, note: extraNote });
    return VehicleCatalogService.get(id);
  }
}

const auditCatalog = async (actorId: string, action: string, targetId: string, details: Record<string, unknown>) => {
  await getPool().execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [actorId, 'STAFF', action, 'vehicle_catalog', targetId, JSON.stringify(details)]
  ).catch((err) => console.error('[VEHICLE_CATALOG] No se pudo auditar:', (err as Error).message));
};
