/**
 * ZÉNITH TAXI — INSPECCIÓN DE VEHÍCULOS
 * El inspector abre la inspección asignada, marca cada punto, toma fotos y la envía
 * con su recomendación. Aprobar el vehículo es otro paso (vehicle-admission.service).
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { HttpError } from './http-error';
import { assertFile, IncomingFile, PHOTO_MIME, sha256, storeVehicleFile } from './vehicle-files';
import { PHOTO_SLOTS, PhotoSlot } from './vehicle-admission.service';
import type { StaffContext } from '../middlewares/staff-permission.middleware';
import { actorRole } from '../middlewares/staff-permission.middleware';

/** Puntos de la inspección. El texto se muestra tal cual en el panel. */
export const INSPECTION_ITEMS: Array<{ key: string; label: string; group: string }> = [
  { key: 'plate_match', label: 'La placa coincide con la tarjeta', group: 'Identidad del vehículo' },
  { key: 'vin_match', label: 'El VIN coincide con la tarjeta', group: 'Identidad del vehículo' },
  { key: 'model_match', label: 'Marca, modelo y versión coinciden con la ficha', group: 'Identidad del vehículo' },
  { key: 'bodywork', label: 'Carrocería sin daños graves ni óxido', group: 'Exterior' },
  { key: 'glass', label: 'Parabrisas y ventanas sin rajaduras', group: 'Exterior' },
  { key: 'lights', label: 'Luces delanteras, traseras, freno y direccionales', group: 'Exterior' },
  { key: 'mirrors', label: 'Espejos completos', group: 'Exterior' },
  { key: 'tires', label: 'Llantas en buen estado', group: 'Exterior' },
  { key: 'spare_tire_tools', label: 'Llanta de repuesto, gata y llave', group: 'Exterior' },
  { key: 'doors_locks', label: 'Todas las puertas abren y cierran desde dentro y fuera', group: 'Interior' },
  { key: 'seatbelts', label: 'Cinturones en todos los asientos', group: 'Interior' },
  { key: 'seats', label: 'Asientos limpios y sin roturas', group: 'Interior' },
  { key: 'interior_clean', label: 'Interior limpio y sin olores', group: 'Interior' },
  { key: 'air_conditioning', label: 'Aire acondicionado funciona', group: 'Interior' },
  { key: 'windows_work', label: 'Lunas suben y bajan', group: 'Interior' },
  { key: 'trunk_space', label: 'Maletera libre para equipaje', group: 'Interior' },
  { key: 'dashboard_warnings', label: 'Tablero sin luces de falla encendidas', group: 'Mecánica' },
  { key: 'brakes', label: 'Frenos responden bien en prueba corta', group: 'Mecánica' },
  { key: 'horn_wipers', label: 'Claxon y limpiaparabrisas funcionan', group: 'Mecánica' },
  { key: 'leaks_smoke', label: 'Sin fugas visibles ni humo anormal', group: 'Mecánica' },
  { key: 'gas_conversion', label: 'Si usa GNV o GLP, el certificado de conversión está vigente', group: 'Mecánica' },
];
const ITEM_KEYS = new Set(INSPECTION_ITEMS.map((i) => i.key));
const RESULTS = new Set(['APPROVED', 'OBSERVED', 'REJECTED', 'NOT_APPLICABLE']);

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const text = (v: unknown, max: number): string | null => {
  const s = typeof v === 'string' ? v.trim().slice(0, max) : '';
  return s || null;
};

const loadInspection = async (id: string, lock = false, conn: Pick<PoolConnection, 'query' | 'execute'> = getPool()) => {
  const [rows] = await conn.query<RowDataPacket[]>(`SELECT * FROM vehicle_inspections WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Inspección no encontrada.');
  return rows[0];
};

const assertOwner = (insp: RowDataPacket, staff: StaffContext) => {
  if (!staff.isAdmin && insp.inspector_id !== staff.userId) throw new HttpError(403, 'Esta inspección está asignada a otra persona.');
};

export class VehicleInspectionService {
  static items() {
    return INSPECTION_ITEMS;
  }

  static async mine(staff: StaffContext) {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT i.id, i.kind, i.mode, i.status, i.scheduled_for, i.reason, v.id AS vehicle_id, v.plate, v.brand, v.model
       FROM vehicle_inspections i JOIN vehicles v ON v.id = i.vehicle_id
       WHERE i.status IN ('SCHEDULED','IN_PROGRESS') AND (i.inspector_id = ? OR ? = 1)
       ORDER BY COALESCE(i.scheduled_for, i.created_at) ASC LIMIT 100`,
      [staff.userId, staff.isAdmin ? 1 : 0]
    );
    return rows.map((r) => ({
      id: String(r.id), kind: r.kind, mode: r.mode, status: r.status, scheduledFor: toIso(r.scheduled_for), reason: r.reason ?? null,
      vehicleId: String(r.vehicle_id), plate: String(r.plate), title: [r.brand, r.model].filter(Boolean).join(' '),
    }));
  }

  static async get(id: string, staff: StaffContext) {
    const insp = await loadInspection(id);
    assertOwner(insp, staff);
    const [items] = await getPool().query<RowDataPacket[]>('SELECT * FROM vehicle_inspection_items WHERE inspection_id = ?', [id]);
    const [photos] = await getPool().query<RowDataPacket[]>('SELECT id, slot, created_at FROM vehicle_photos WHERE inspection_id = ?', [id]);
    return {
      inspection: {
        id: String(insp.id), vehicleId: String(insp.vehicle_id), kind: insp.kind, mode: insp.mode, status: insp.status,
        recommendation: insp.recommendation ?? null, odometerKm: insp.odometer_km ?? null, notes: insp.notes ?? null,
        reason: insp.reason ?? null, scheduledFor: toIso(insp.scheduled_for), startedAt: toIso(insp.started_at), submittedAt: toIso(insp.submitted_at),
      },
      checklist: INSPECTION_ITEMS.map((it) => {
        const row = items.find((r) => r.item_key === it.key);
        return { ...it, result: row?.result ?? null, comment: row?.comment ?? null };
      }),
      photos: photos.map((p) => ({ id: String(p.id), slot: p.slot, createdAt: toIso(p.created_at) })),
    };
  }

  static async start(id: string, staff: StaffContext) {
    const insp = await loadInspection(id);
    assertOwner(insp, staff);
    if (insp.status !== 'SCHEDULED' && insp.status !== 'IN_PROGRESS') throw new HttpError(409, 'Esta inspección ya fue enviada.');
    await getPool().execute(
      `UPDATE vehicle_inspections SET status = 'IN_PROGRESS', started_at = COALESCE(started_at, NOW(3)) WHERE id = ?`, [id]
    );
    return VehicleInspectionService.get(id, staff);
  }

  static async saveItems(id: string, staff: StaffContext, items: unknown) {
    if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'No llegaron puntos de la inspección.');
    await withTransaction(async (conn) => {
      const insp = await loadInspection(id, true, conn);
      assertOwner(insp, staff);
      if (insp.status !== 'IN_PROGRESS') throw new HttpError(409, 'Primero inicia la inspección.');
      for (const raw of items as Array<Record<string, unknown>>) {
        const key = String(raw?.key || '');
        const result = String(raw?.result || '').toUpperCase();
        if (!ITEM_KEYS.has(key)) throw new HttpError(400, `Punto desconocido: ${key}.`);
        if (!RESULTS.has(result)) throw new HttpError(400, 'Resultado no válido.');
        const comment = text(raw?.comment, 500);
        if ((result === 'OBSERVED' || result === 'REJECTED') && !comment) throw new HttpError(400, 'Escribe un comentario en los puntos observados o rechazados.');
        await conn.execute(
          `INSERT INTO vehicle_inspection_items (inspection_id, item_key, result, comment) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE result = VALUES(result), comment = VALUES(comment)`,
          [id, key, result, comment]
        );
      }
    });
    return VehicleInspectionService.get(id, staff);
  }

  /** Foto tomada en la inspección: reemplaza a la foto actual de ese lado del vehículo. */
  static async addPhoto(id: string, staff: StaffContext, slotRaw: unknown, file: IncomingFile | undefined) {
    const slot = String(slotRaw || '').toUpperCase() as PhotoSlot;
    if (!PHOTO_SLOTS.includes(slot)) throw new HttpError(400, 'Foto no válida.');
    assertFile(file, PHOTO_MIME);
    const insp = await loadInspection(id);
    assertOwner(insp, staff);
    if (insp.status !== 'IN_PROGRESS') throw new HttpError(409, 'Primero inicia la inspección.');
    const hash = sha256(file!.buffer);
    const rel = storeVehicleFile(String(insp.vehicle_id), `insp_${slot.toLowerCase()}`, file!, PHOTO_MIME);
    await withTransaction(async (conn) => {
      await conn.execute('UPDATE vehicle_photos SET is_current = 0 WHERE vehicle_id = ? AND slot = ? AND is_current = 1', [insp.vehicle_id, slot]);
      await conn.execute(
        `INSERT INTO vehicle_photos (id, vehicle_id, inspection_id, slot, file_path, captured_at, source, sha256, is_current, uploaded_by)
         VALUES (?, ?, ?, ?, ?, NOW(3), 'CAMERA', ?, 1, ?)`,
        [`vph_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`, insp.vehicle_id, id, slot, rel, hash, staff.userId]
      );
    });
    return VehicleInspectionService.get(id, staff);
  }

  static async submit(id: string, staff: StaffContext, input: Record<string, unknown>) {
    const recommendation = String(input.recommendation || '').toUpperCase();
    if (!['APPROVE', 'OBSERVE', 'REJECT'].includes(recommendation)) throw new HttpError(400, 'Elige la recomendación: aprobar, observar o rechazar.');
    const odometer = input.odometerKm === undefined || input.odometerKm === '' ? null : Number(input.odometerKm);
    if (odometer !== null && (!Number.isInteger(odometer) || odometer < 0 || odometer > 3000000)) throw new HttpError(400, 'Kilometraje no válido.');
    const notes = text(input.notes, 3000);
    await withTransaction(async (conn) => {
      const insp = await loadInspection(id, true, conn);
      assertOwner(insp, staff);
      if (insp.status !== 'IN_PROGRESS') throw new HttpError(409, 'Primero inicia la inspección.');
      const [items] = await conn.query<RowDataPacket[]>('SELECT item_key, result FROM vehicle_inspection_items WHERE inspection_id = ?', [id]);
      const answered = new Set(items.map((i) => String(i.item_key)));
      const missing = INSPECTION_ITEMS.filter((i) => !answered.has(i.key));
      if (missing.length) throw new HttpError(400, `Faltan ${missing.length} puntos por revisar.`);
      if (recommendation === 'APPROVE' && items.some((i) => i.result === 'REJECTED')) {
        throw new HttpError(400, 'No puedes recomendar aprobar si hay puntos rechazados.');
      }
      if (insp.mode === 'PHYSICAL' && odometer === null) throw new HttpError(400, 'Anota el kilometraje del tablero.');
      await conn.execute(
        `UPDATE vehicle_inspections SET status = 'SUBMITTED', recommendation = ?, odometer_km = ?, notes = ?, submitted_at = NOW(3) WHERE id = ?`,
        [recommendation, odometer, notes, id]
      );
      if (odometer !== null) await conn.execute('UPDATE vehicles SET mileage_km = ? WHERE id = ?', [odometer, insp.vehicle_id]);
      await conn.execute(
        'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
        [staff.userId, actorRole(staff), 'VEHICLE_INSPECTION_SUBMITTED', 'vehicle', insp.vehicle_id, JSON.stringify({ inspectionId: id, recommendation })]
      );
    });
    return VehicleInspectionService.get(id, staff);
  }
}
