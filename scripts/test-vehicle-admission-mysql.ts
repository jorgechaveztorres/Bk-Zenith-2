/**
 * Prueba de punta a punta del catálogo y la admisión de vehículos TAXI (Fase 1, PRIMA)
 * contra MySQL/MariaDB real. Requiere schema.sql + migraciones hasta la 034.
 * Uso: VEHICLE_VIN_KEY=<64 hex> npx tsx scripts/test-vehicle-admission-mysql.ts
 * NUNCA correr contra la base de producción.
 */
import type { AddressInfo } from 'net';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { RowDataPacket } from 'mysql2';
import { registerVerified } from './lib/verified-register';
import { createApp } from '../server/app';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { UPLOAD_ROOT } from '../server/services/driver-documents.service';
import { IDENTITY_UPLOAD_ROOT } from '../server/services/identity.service';
import { VehicleExpiryService } from '../server/services/vehicle-expiry.service';
import { INSPECTION_ITEMS } from '../server/services/vehicle-inspection.service';

if (!process.env.VEHICLE_VIN_KEY) process.env.VEHICLE_VIN_KEY = crypto.randomBytes(32).toString('hex');

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 600)); }
};

type J = Record<string, any>;
const PHONES = ['+51900003401', '+51900003402', '+51900003403', '+51900003404', '+51900003405'];
const EMAILS = ['prueba.veh.d1@zenith.test', 'prueba.veh.d2@zenith.test', 'prueba.veh.admin@zenith.test', 'prueba.veh.insp@zenith.test', 'prueba.veh.cli@zenith.test'];
const PLATES = ['TST101', 'TST202'];
const CATALOG_ID_PREFIX = 'Pruebatest';

const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAAAAAAAD/2wBDAAMDAwMDAwMDAwMEBAMEBQgFBQUFCgkICAgICQsLCwsLCwsLDA0NDRENDQ8PDw8PERQUFBQUGBgYGBgYGBgY/8AACwgAAQABAQERAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscFS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/2gAMAwEAAhEDEQA/AL+AAP/Z',
  'base64'
);
const uniqueJpeg = () => Buffer.concat([TINY_JPEG, crypto.randomBytes(16)]);
const PDF = Buffer.from('%PDF-1.4\n%prueba\n');
const SLOTS = ['FRONT', 'REAR', 'LEFT', 'RIGHT', 'DASHBOARD', 'FRONT_SEATS', 'REAR_SEATS', 'TRUNK'];

const day = (offset: number) => new Date(Date.now() - 5 * 3600000 + offset * 86400000).toISOString().slice(0, 10);

const cleanup = async () => {
  const pool = getPool();
  const [vs] = await pool.query<RowDataPacket[]>('SELECT id FROM vehicles WHERE plate IN (?)', [PLATES]);
  for (const v of vs) {
    await pool.query('DELETE FROM audit_logs WHERE target_id = ?', [v.id]);
    await pool.query('DELETE FROM vehicles WHERE id = ?', [v.id]); // borra en cascada documentos, fotos, inspecciones, eventos
    fs.rmSync(path.join(UPLOAD_ROOT, 'vehicles', String(v.id)), { recursive: true, force: true });
  }
  await pool.query('DELETE FROM vehicle_catalog WHERE brand = ?', [CATALOG_ID_PREFIX]);
  const [u] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM users WHERE phone IN (?) OR email IN (?)`, [PHONES, EMAILS]
  );
  const ids = u.map((r) => String(r.id));
  if (ids.length) {
    await pool.query('DELETE FROM audit_logs WHERE actor_id IN (?) OR target_id IN (?)', [ids, ids]);
    await pool.query('DELETE FROM staff_roles WHERE user_id IN (?)', [ids]);
    await pool.query('DELETE FROM vehicle_drivers WHERE driver_id IN (?)', [ids]);
    await pool.query('DELETE FROM driver_taxi_checklist WHERE user_id IN (?)', [ids]);
    await pool.query('DELETE FROM drivers_online WHERE driver_id IN (?)', [ids]);
    await pool.query('DELETE FROM refresh_tokens WHERE user_id IN (?)', [ids]);
    await pool.query('DELETE FROM wallets WHERE driver_id IN (?)', [ids]);
    await pool.query('DELETE FROM driver_reward_redemptions WHERE driver_id IN (?)', [ids]);
    await pool.query('DELETE FROM driver_reward_points_log WHERE driver_id IN (?)', [ids]);
    await pool.query('DELETE FROM identity_documents WHERE user_id IN (?)', [ids]);
    await pool.query('DELETE FROM driver_profiles WHERE user_id IN (?)', [ids]);
    await pool.query('DELETE FROM users WHERE id IN (?)', [ids]);
    for (const id of ids) {
      fs.rmSync(path.join(UPLOAD_ROOT, id), { recursive: true, force: true });
      fs.rmSync(path.join(IDENTITY_UPLOAD_ROOT, id), { recursive: true, force: true });
    }
  }
  await pool.query('DELETE FROM otp_codes WHERE phone IN (?) OR phone IN (?)', [PHONES, EMAILS]);
};

/** Misma regla que usa el despacho para candidatos TAXI (dispatch.service.ts), sin la parte de ubicación. */
const eligibleForTaxi = async (driverId: string): Promise<boolean> => {
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT 1 FROM driver_profiles p JOIN driver_taxi_checklist c ON c.user_id = p.user_id
       AND c.dni_number IS NOT NULL AND c.dni_photo_path IS NOT NULL
       AND c.license_category IN ('A-IIA','A-IIB','A-IIIA','A-IIIB','A-IIIC')
       AND c.soat_expiry IS NOT NULL AND c.soat_expiry >= CURDATE() AND c.soat_photo_path IS NOT NULL
       AND c.technical_review_expiry IS NOT NULL AND c.technical_review_expiry >= CURDATE() AND c.technical_review_photo_path IS NOT NULL
       AND c.tuc_number IS NOT NULL AND c.tuc_photo_path IS NOT NULL
       AND c.vehicle_front_photo_path IS NOT NULL AND c.vehicle_side_photo_path IS NOT NULL
       AND c.vehicle_plate_photo_path IS NOT NULL AND c.face_photo_path IS NOT NULL
     WHERE p.user_id = ? AND p.status = 'APPROVED' AND p.vehicle_category = 'AUTO'`, [driverId]
  );
  return Boolean(r[0]);
};

const main = async () => {
  clearSettingsCache();
  await cleanup();
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = async (method: string, p: string, token?: string, body?: unknown) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as J };
  };
  const upload = async (p: string, token: string, fields: Record<string, string>, file: Buffer, type: string) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    form.set('file', new Blob([file], { type }), type === 'application/pdf' ? 'doc.pdf' : 'foto.jpg');
    const r = await fetch(base + p, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    return { status: r.status, json: (await r.json()) as J };
  };
  const pool = getPool();
  const register = async (i: number, name: string, role: 'CLIENTE' | 'MOTORIZADO') => {
    const r = await registerVerified(call, EMAILS[i], PHONES[i], name, role);
    const id = String(r.json.user?.id);
    // Archivos de identidad reales en disco (la aprobación copia DNI y selfie al checklist TAXI).
    const [docs] = await pool.query<RowDataPacket[]>('SELECT kind, file_path FROM identity_documents WHERE user_id = ?', [id]);
    for (const d of docs) {
      const full = path.join(IDENTITY_UPLOAD_ROOT, String(d.file_path));
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, TINY_JPEG);
    }
    return { token: String(r.json.accessToken), id };
  };
  const relogin = async (i: number) => {
    const r = await call('POST', '/auth/login', undefined, { phone: PHONES[i].replace('+51', ''), password: 'clave123' });
    return String(r.json.accessToken);
  };
  const vehicleOf = async (driverId: string) => {
    const [r] = await pool.query<RowDataPacket[]>(
      'SELECT v.* FROM vehicle_drivers vd JOIN vehicles v ON v.id = vd.vehicle_id WHERE vd.driver_id = ? AND vd.is_active = 1', [driverId]
    );
    return r[0];
  };

  try {
    const d1 = await register(0, 'Conductor Uno', 'MOTORIZADO');
    const d2 = await register(1, 'Conductor Dos', 'MOTORIZADO');
    let admin = await register(2, 'Admin Vehículos', 'CLIENTE');
    const insp = await register(3, 'Inspector Prueba', 'CLIENTE');
    const cli = await register(4, 'Cliente Común', 'CLIENTE');
    await pool.query('UPDATE users SET is_admin = 1 WHERE id = ?', [admin.id]);
    admin = { ...admin, token: await relogin(2) };
    check('el admin entra con token renovado', admin.token.length > 20);
    for (const d of [d1, d2]) {
      await pool.query('UPDATE driver_profiles SET license_number = ?, license_expiry = ? WHERE user_id = ?', [`Q${d.id.slice(-8)}`, day(400), d.id]);
    }

    console.log('Permisos');
    let r = await call('GET', '/staff/vehicles/queue', cli.token);
    check('un cliente no entra al panel de vehículos', r.status === 403, r.json);
    r = await call('GET', '/staff/vehicles/queue', d1.token);
    check('un conductor no entra al panel de vehículos', r.status === 403, r.json);
    r = await call('POST', '/staff/vehicles/staff/grant', admin.token, { email: EMAILS[3], role: 'INSPECTOR', canApprove: false });
    check('el admin da el rol de inspector (sin permiso de aprobar)', r.status === 200, r.json);
    r = await call('GET', '/staff/vehicles/me', insp.token);
    check('el inspector entra al panel con su rol', r.status === 200 && r.json.roles?.includes('INSPECTOR') && r.json.canApprove === false, r.json);
    r = await call('POST', '/staff/vehicles/catalog', insp.token, { brand: CATALOG_ID_PREFIX, model: 'X' });
    check('el inspector no puede crear fichas del catálogo', r.status === 403, r.json);

    console.log('Catálogo');
    r = await call('GET', '/vehicles/catalog', d1.token);
    const seededVisible = (r.json.catalog || []).some((c: J) => String(c.id).startsWith('cat-'));
    check('el conductor no ve modelos en evaluación', r.status === 200 && !seededVisible, r.json);
    r = await call('POST', '/staff/vehicles/catalog', admin.token, {
      brand: CATALOG_ID_PREFIX, model: 'Sedán', version: '1.5 GL', yearFrom: 2018, yearTo: 2026, vehicleClass: 'M1', powertrain: 'COMBUSTION',
      fuelTypes: ['GASOLINA', 'GNV'], displacementCc: 1496, netWeightKg: 1050, doors: 4, seatsInclDriver: 5, bodyType: 'SEDAN',
      equipment: ['aire_acondicionado'], candidateCategory: 'PRIMA',
    });
    const catId = String(r.json.item?.id);
    check('el admin crea una ficha y queda en evaluación', r.status === 200 && r.json.item?.status === 'IN_EVALUATION', r.json);
    r = await call('POST', `/staff/vehicles/catalog/${catId}/status`, admin.token, { status: 'ACTIVE' });
    check('no se activa sin fuente técnica', r.status === 400 && /fuente/.test(r.json.message), r.json);
    r = await call('PATCH', `/staff/vehicles/catalog/${catId}`, admin.token, { techSource: 'Ficha del fabricante (prueba)', techSourceUrl: 'https://example.com/ficha' });
    r = await call('POST', `/staff/vehicles/catalog/${catId}/status`, admin.token, { status: 'ACTIVE' });
    check('con fuente y ficha legal, el admin la activa', r.status === 200 && r.json.item?.status === 'ACTIVE', r.json);
    r = await call('POST', '/staff/vehicles/catalog', admin.token, {
      brand: CATALOG_ID_PREFIX, model: 'Chiquito', version: '1.0', vehicleClass: 'M1', powertrain: 'COMBUSTION', displacementCc: 998,
      netWeightKg: 850, doors: 4, seatsInclDriver: 5, candidateCategory: 'PRIMA', techSource: 'prueba',
    });
    const smallId = String(r.json.item?.id);
    r = await call('POST', `/staff/vehicles/catalog/${smallId}/status`, admin.token, { status: 'ACTIVE' });
    check('una ficha bajo el mínimo legal (850 kg, 998 cc) no se puede activar', r.status === 400 && /Peso neto|Cilindrada/.test(r.json.message), r.json);
    r = await call('POST', '/staff/vehicles/catalog', admin.token, {
      brand: CATALOG_ID_PREFIX, model: 'Híbrido', version: '1.8', vehicleClass: 'M1', powertrain: 'HYBRID', displacementCc: 1798,
      netWeightKg: 1300, doors: 4, seatsInclDriver: 5, candidateCategory: 'PRIMA', techSource: 'prueba',
    });
    r = await call('POST', `/staff/vehicles/catalog/${String(r.json.item?.id)}/status`, admin.token, { status: 'ACTIVE' });
    check('los híbridos quedan bloqueados hasta verificar la norma', r.status === 400 && /híbridos/.test(r.json.message), r.json);
    r = await call('GET', '/vehicles/catalog', d1.token);
    check('el conductor ve el modelo activo', (r.json.catalog || []).some((c: J) => c.id === catId), r.json);

    console.log('Registro del conductor');
    r = await call('POST', '/vehicles/mine', d1.token, { plate: 'tst-101', catalogId: smallId });
    check('no puede elegir un modelo que no está activo', r.status === 400, r.json);
    r = await call('POST', '/vehicles/mine', d1.token, {
      plate: 'tst-101', catalogId: catId, modelYear: 2021, color: 'Blanco', vin: '9BRBL3HE0M0123456', fuelType: 'GNV', licenseCategory: 'A-IIa',
      requestedCategory: 'PRIMA', ownerType: 'SELF',
    });
    check('el conductor registra su auto en borrador', r.status === 200 && r.json.vehicle?.status === 'DRAFT' && r.json.vehicle?.plate === 'TST101', r.json);
    check('el VIN queda oculto salvo los 4 últimos', r.json.vehicle?.vinLast4 === '3456' && !JSON.stringify(r.json).includes('9BRBL3HE0M0123456'), r.json.vehicle);
    check('copia la ficha técnica del catálogo', r.json.vehicle?.netWeightKg === 1050 && r.json.vehicle?.doors === 4, r.json.vehicle);
    r = await call('POST', '/vehicles/mine', d2.token, { plate: 'TST101', catalogId: catId, licenseCategory: 'A-IIB' });
    check('otra persona no puede registrar la misma placa', r.status === 409, r.json);
    r = await call('POST', '/vehicles/mine', d2.token, { plate: 'TST202', catalogId: catId, modelYear: 2020, color: 'Gris', vin: '9BRBL3HE0M0654321', fuelType: 'GASOLINA', licenseCategory: 'A-I' });
    check('licencia A-I no habilita TAXI', r.status === 400, r.json);
    r = await call('POST', '/vehicles/mine', d2.token, { plate: 'TST202', catalogId: catId, modelYear: 2020, color: 'Gris', vin: '9BRBL3HE0M0654321', fuelType: 'GASOLINA', licenseCategory: 'A-IIB' });
    check('el segundo conductor registra su auto', r.status === 200, r.json);

    r = await call('POST', '/vehicles/mine/submit', d1.token);
    check('no se puede enviar sin documentos ni fotos', r.status === 400 && /SOAT/.test(r.json.message), r.json);

    const now = new Date().toISOString();
    r = await upload('/vehicles/mine/photos', d1.token, { slot: 'FRONT', source: 'GALLERY', capturedAt: now }, uniqueJpeg(), 'image/jpeg');
    check('rechaza fotos de la galería', r.status === 400, r.json);
    r = await upload('/vehicles/mine/photos', d1.token, { slot: 'FRONT', source: 'CAMERA', capturedAt: new Date(Date.now() - 80 * 3600000).toISOString() }, uniqueJpeg(), 'image/jpeg');
    check('rechaza fotos de más de 72 horas', r.status === 400, r.json);
    r = await upload('/vehicles/mine/photos', d1.token, { slot: 'FRONT', source: 'CAMERA', capturedAt: now }, Buffer.from('no soy foto'), 'image/jpeg');
    check('rechaza un archivo que no es imagen', r.status === 400, r.json);
    const shared = uniqueJpeg();
    r = await upload('/vehicles/mine/photos', d1.token, { slot: 'FRONT', source: 'CAMERA', capturedAt: now }, shared, 'image/jpeg');
    check('acepta una foto de cámara reciente', r.status === 200 && r.json.photos?.length === 1, r.json);
    r = await upload('/vehicles/mine/photos', d1.token, { slot: 'REAR', source: 'CAMERA', capturedAt: now }, shared, 'image/jpeg');
    check('rechaza la misma foto para otro lado', r.status === 409, r.json);
    for (const s of SLOTS.filter((x) => x !== 'FRONT')) {
      await upload('/vehicles/mine/photos', d1.token, { slot: s, source: 'CAMERA', capturedAt: now }, uniqueJpeg(), 'image/jpeg');
    }
    // Conductor 2 reutiliza una foto del conductor 1 (se acepta, pero el panel lo marca).
    await upload('/vehicles/mine/photos', d2.token, { slot: 'FRONT', source: 'CAMERA', capturedAt: now }, shared, 'image/jpeg');

    r = await upload('/vehicles/mine/documents', d1.token, { docType: 'SOAT', docNumber: 'S-1', expiresAt: day(-1) }, PDF, 'application/pdf');
    check('rechaza un SOAT vencido', r.status === 400, r.json);
    r = await upload('/vehicles/mine/documents', d1.token, { docType: 'OWNER_AUTH' }, PDF, 'application/pdf');
    check('no pide autorización si el auto es propio', r.status === 400, r.json);
    await upload('/vehicles/mine/documents', d1.token, { docType: 'TIV', docNumber: 'TIV-1' }, PDF, 'application/pdf');
    await upload('/vehicles/mine/documents', d1.token, { docType: 'SOAT', docNumber: 'S-1', expiresAt: day(200) }, PDF, 'application/pdf');
    await upload('/vehicles/mine/documents', d1.token, { docType: 'CITV', docNumber: 'C-1', expiresAt: day(120) }, uniqueJpeg(), 'image/jpeg');
    r = await upload('/vehicles/mine/documents', d1.token, { docType: 'TUC', docNumber: 'TUC-777', expiresAt: day(300) }, PDF, 'application/pdf');
    check('sube los 4 documentos', r.status === 200 && r.json.documents?.length === 4 && r.json.missing?.length === 0, r.json);

    // Peso neto declarado bajo el mínimo legal: no se puede enviar.
    await call('POST', '/vehicles/mine', d1.token, { netWeightKg: 900 });
    r = await call('POST', '/vehicles/mine/submit', d1.token);
    check('no se envía si lo declarado no cumple la norma', r.status === 400 && /Peso neto/.test(r.json.message), r.json);
    await call('POST', '/vehicles/mine', d1.token, { netWeightKg: 1050 });
    r = await call('POST', '/vehicles/mine/submit', d1.token);
    check('envía a revisión: RECEIVED', r.status === 200 && r.json.vehicle?.status === 'RECEIVED', r.json);
    r = await upload('/vehicles/mine/photos', d1.token, { slot: 'FRONT', source: 'CAMERA', capturedAt: now }, uniqueJpeg(), 'image/jpeg');
    check('ya enviado, no puede cambiar fotos', r.status === 409, r.json);
    const v1 = await vehicleOf(d1.id);

    console.log('Revisión en el panel');
    r = await call('GET', '/staff/vehicles/queue', admin.token);
    check('aparece en la cola del panel', (r.json.vehicles || []).some((x: J) => x.id === v1.id), r.json);
    r = await call('POST', `/staff/vehicles/${v1.id}/approve`, admin.token, {});
    check('no se aprueba sin revisión ni inspección', r.status === 400, r.json);
    r = await call('POST', `/staff/vehicles/${v1.id}/start-review`, insp.token);
    check('el inspector inicia la revisión', r.status === 200 && r.json.vehicle?.status === 'IN_REVIEW', r.json);
    const docs = (r.json.documents || []).filter((d: J) => d.isCurrent);
    for (const d of docs) {
      const rv = await call('POST', `/staff/vehicles/${v1.id}/documents/${d.id}/review`, admin.token, { status: 'VALID' });
      if (rv.status !== 200) check(`valida ${d.docType}`, false, rv.json);
    }
    r = await call('POST', `/staff/vehicles/${v1.id}/schedule-inspection`, admin.token, { inspectorId: insp.id, mode: 'PHYSICAL', scheduledFor: new Date(Date.now() + 3600000).toISOString() });
    check('agenda la inspección: INSPECTION_PENDING', r.status === 200 && r.json.vehicle?.status === 'INSPECTION_PENDING', r.json);
    const inspectionId = String(r.json.inspections?.[0]?.id);
    r = await call('GET', '/staff/vehicles/inspections/mine', insp.token);
    check('el inspector ve su inspección asignada', (r.json.inspections || []).some((x: J) => x.id === inspectionId), r.json);
    r = await call('POST', `/staff/vehicles/inspections/${inspectionId}/start`, insp.token);
    check('inicia la inspección', r.status === 200 && r.json.inspection?.status === 'IN_PROGRESS', r.json);
    const allOk = INSPECTION_ITEMS.map((i) => ({ key: i.key, result: 'APPROVED' }));
    r = await call('POST', `/staff/vehicles/inspections/${inspectionId}/items`, insp.token, { items: [{ key: 'tires', result: 'REJECTED' }] });
    check('un punto rechazado sin comentario no se guarda', r.status === 400, r.json);
    r = await call('POST', `/staff/vehicles/inspections/${inspectionId}/items`, insp.token, { items: [...allOk.filter((i) => i.key !== 'tires'), { key: 'tires', result: 'REJECTED', comment: 'Llanta lisa' }] });
    check('guarda los puntos', r.status === 200, r.json);
    r = await call('POST', `/staff/vehicles/inspections/${inspectionId}/submit`, insp.token, { recommendation: 'APPROVE', odometerKm: 85000 });
    check('no recomienda aprobar con un punto rechazado', r.status === 400, r.json);
    await call('POST', `/staff/vehicles/inspections/${inspectionId}/items`, insp.token, { items: [{ key: 'tires', result: 'APPROVED' }] });
    r = await upload(`/staff/vehicles/inspections/${inspectionId}/photos`, insp.token, { slot: 'FRONT' }, uniqueJpeg(), 'image/jpeg');
    check('el inspector sube una foto nueva del frente', r.status === 200 && r.json.photos?.length === 1, r.json);
    r = await call('POST', `/staff/vehicles/inspections/${inspectionId}/submit`, insp.token, { recommendation: 'APPROVE', odometerKm: 85000, notes: 'Todo bien' });
    check('envía la inspección', r.status === 200 && r.json.inspection?.status === 'SUBMITTED', r.json);
    r = await call('POST', `/staff/vehicles/${v1.id}/approve`, insp.token, {});
    check('el inspector sin permiso de aprobar no aprueba', r.status === 400 && /permiso/.test(r.json.message), r.json);
    check('aún no está apto para TAXI', !(await eligibleForTaxi(d1.id)));

    r = await call('GET', `/staff/vehicles/${v1.id}`, admin.token);
    check('la ficha no tiene bloqueos para el admin', r.status === 200 && r.json.checks?.approvalBlockers?.length === 0, r.json.checks);
    r = await call('POST', `/staff/vehicles/${v1.id}/approve`, admin.token, { note: 'Aprobado en prueba' });
    check('el admin aprueba: APPROVED con categoría PRIMA', r.status === 200 && r.json.vehicle?.status === 'APPROVED' && r.json.vehicle?.assignedCategory === 'PRIMA', r.json);
    check('la vigencia es la fecha más cercana (próxima inspección en 90 días, antes que la revisión técnica)', r.json.vehicle?.approvalValidUntil === day(90), r.json.vehicle);
    const [dp] = await pool.query<RowDataPacket[]>('SELECT status, vehicle_category, vehicle_plate FROM driver_profiles WHERE user_id = ?', [d1.id]);
    check('el perfil del conductor queda AUTO, aprobado y con la placa', dp[0]?.status === 'APPROVED' && dp[0]?.vehicle_category === 'AUTO' && dp[0]?.vehicle_plate === 'TST101', dp[0]);
    check('el conductor queda apto para el despacho TAXI (misma regla de siempre)', await eligibleForTaxi(d1.id));
    const [cl] = await pool.query<RowDataPacket[]>('SELECT tuc_number, dni_photo_path FROM driver_taxi_checklist WHERE user_id = ?', [d1.id]);
    check('el checklist TAXI recibe el TUC y la foto del DNI copiada', cl[0]?.tuc_number === 'TUC-777' && fs.existsSync(path.join(UPLOAD_ROOT, String(cl[0]?.dni_photo_path))), cl[0]);

    console.log('VIN y alertas');
    r = await call('GET', `/staff/vehicles/${v1.id}/vin`, insp.token);
    check('el inspector no ve el VIN completo', r.status === 403, r.json);
    r = await call('GET', `/staff/vehicles/${v1.id}/vin`, admin.token);
    check('el admin ve el VIN completo (queda auditado)', r.status === 200 && r.json.vin === '9BRBL3HE0M0123456', r.json);
    const v2 = await vehicleOf(d2.id);
    r = await call('GET', `/staff/vehicles/${v2.id}`, admin.token);
    check('la ficha del segundo auto marca la foto repetida de otra placa', (r.json.checks?.reusedPhotos || []).some((x: J) => x.otherPlate === 'TST101'), r.json.checks);

    console.log('Vencimientos');
    await pool.query('UPDATE vehicles SET approval_valid_until = ? WHERE id = ?', [day(5), v1.id]);
    let sweep = await VehicleExpiryService.sweep();
    check('avisa una vez cuando faltan pocos días', sweep.warned >= 1, sweep);
    sweep = await VehicleExpiryService.sweep();
    const [w] = await pool.query<RowDataPacket[]>('SELECT expiry_warned_for FROM vehicles WHERE id = ?', [v1.id]);
    check('no repite el aviso', Boolean(w[0]?.expiry_warned_for), w[0]);
    await pool.query(`UPDATE vehicle_documents SET expires_at = ? WHERE vehicle_id = ? AND doc_type = 'SOAT'`, [day(-1), v1.id]);
    await pool.query('UPDATE vehicles SET approval_valid_until = ? WHERE id = ?', [day(-1), v1.id]);
    sweep = await VehicleExpiryService.sweep();
    const vAfter = await vehicleOf(d1.id);
    const [dp2] = await pool.query<RowDataPacket[]>('SELECT status FROM driver_profiles WHERE user_id = ?', [d1.id]);
    check('vencido: el vehículo pasa a EXPIRED', vAfter.admission_status === 'EXPIRED', vAfter);
    check('vencido: el conductor queda suspendido y fuera del despacho TAXI', dp2[0]?.status === 'SUSPENDED' && !(await eligibleForTaxi(d1.id)), dp2[0]);

    console.log('Renovación');
    r = await upload('/vehicles/mine/documents', d1.token, { docType: 'SOAT', docNumber: 'S-2', expiresAt: day(365) }, PDF, 'application/pdf');
    check('el conductor sube su SOAT renovado', r.status === 200, r.json);
    const newSoat = (r.json.documents || []).find((d: J) => d.docType === 'SOAT');
    await call('POST', `/staff/vehicles/${v1.id}/documents/${newSoat.id}/review`, admin.token, { status: 'VALID' });
    r = await call('POST', `/staff/vehicles/${v1.id}/approve`, admin.token, { note: 'SOAT renovado' });
    check('se vuelve a aprobar con el SOAT nuevo', r.status === 200 && r.json.vehicle?.status === 'APPROVED', r.json);
    check('el conductor vuelve a estar apto para TAXI', await eligibleForTaxi(d1.id));

    console.log('Suspensión manual');
    r = await call('POST', `/staff/vehicles/${v1.id}/suspend`, insp.token, { reason: 'x' });
    check('el inspector no puede suspender', r.status === 403, r.json);
    r = await call('POST', `/staff/vehicles/${v1.id}/suspend`, admin.token, { reason: 'Reclamo de pasajero en revisión' });
    check('el admin suspende el vehículo', r.status === 200 && r.json.vehicle?.status === 'SUSPENDED', r.json);
    check('el conductor queda fuera del despacho TAXI', !(await eligibleForTaxi(d1.id)));
    r = await call('POST', `/staff/vehicles/${v1.id}/reactivate`, admin.token, { reason: 'Reclamo resuelto' });
    check('reabrir la revisión deja el vehículo en IN_REVIEW', r.status === 200 && r.json.vehicle?.status === 'IN_REVIEW', r.json);
    r = await call('GET', `/staff/vehicles/${v1.id}`, admin.token);
    check('el historial guarda cada cambio con quién y por qué', (r.json.events || []).length >= 8 && r.json.events.some((e: J) => e.to === 'SUSPENDED' && e.reason), r.json.events);

    console.log('Cambio de auto bloqueado (Fase 1)');
    r = await call('POST', '/vehicles/mine', d1.token, { plate: 'TST303' });
    check('con el auto ya revisado no puede cambiarlo solo', r.status === 409, r.json);
  } finally {
    server.close();
    await cleanup().catch((e) => console.error('limpieza:', e.message));
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} con error`);
  process.exit(failed ? 1 : 0);
};

main().catch((err) => { console.error(err); process.exit(1); });
