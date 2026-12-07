/**
 * Prueba de punta a punta del SOS en Envío Emprendedor (Fase 4), contra MySQL/MariaDB
 * real. Separado de test-sos-delivery-driver-mysql.ts para no acumular tantas
 * llamadas HTTP en un solo proceso (el rate-limit global de /api/ es por proceso).
 * Cubre: "cliente no quiere pagar" en Envío Emprendedor (la deuda no es del
 * emprendedor ni del motorizado) y "emprendedor no entregó" (reusa reportNoShow).
 * Requiere schema.sql + migraciones hasta la 029 y variables DB_* / JWT_SECRET.
 * Uso: npx tsx --env-file=.env scripts/test-sos-delivery-entrepreneur-mysql.ts
 */
import type { AddressInfo } from 'net';
import fs from 'fs';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { EVIDENCE_UPLOAD_ROOT } from '../server/services/ride-evidence.service';
import { UPLOAD_ROOT as QR_UPLOAD_ROOT } from '../server/services/entrepreneur.service';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 3.2, durationMinutes: 9 }));

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

type J = Record<string, any>;
const EMAILS = ['prueba7.cliente@zenith.test', 'prueba7.emprendedor@zenith.test', 'prueba7.moto1@zenith.test'];
const PHONES = ['+51900000061', '+51900000062', '+51900000063'];
const PLAZA = { lat: -8.1116, lng: -79.0288 };
const DEST = { lat: -8.0950, lng: -79.0400 };

const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x01, 0x02, 0x03]);

const cleanup = async () => {
  const pool = getPool();
  const [u] = await pool.query<import('mysql2').RowDataPacket[]>(
    `SELECT id FROM users WHERE phone IN (${PHONES.map(() => '?').join(',')}) OR email IN (${EMAILS.map(() => '?').join(',')})`,
    [...PHONES, ...EMAILS]
  );
  const ids = u.map((r) => r.id as string);
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const [rides] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT id FROM rides WHERE passenger_id IN (${ph}) OR driver_id IN (${ph}) OR transfer_leg1_driver_id IN (${ph})`, [...ids, ...ids, ...ids]
    );
    const rIds = rides.map((r) => r.id as string);
    if (rIds.length) {
      const rp = rIds.map(() => '?').join(',');
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements', 'emergency_events', 'driver_payment_refusal_reports', 'chat_messages', 'ride_evidence']) {
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      }
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
      for (const rid of rIds) fs.rmSync(`${EVIDENCE_UPLOAD_ROOT}/${rid}`, { recursive: true, force: true });
    }
    await pool.query(`DELETE FROM entrepreneur_qr WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM drivers_online WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM audit_logs WHERE actor_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM wallets WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_redemptions WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_points_log WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM users WHERE id IN (${ph})`, ids);
    for (const id of ids) fs.rmSync(`${QR_UPLOAD_ROOT}/${id}`, { recursive: true, force: true });
  }
  await pool.query(`DELETE FROM otp_codes WHERE phone IN (${EMAILS.map(() => '?').join(',')})`, EMAILS);
};

const main = async () => {
  clearSettingsCache();
  await cleanup();
  const pool = getPool();
  await pool.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES ('new_driver_free_days','0')
                     ON DUPLICATE KEY UPDATE setting_value = '0'`);
  clearSettingsCache();

  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as J };
  };
  const upload = async (path: string, token: string, fields: Record<string, string>, fileBytes: Buffer, filename: string, fileField = 'photo') => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    form.set(fileField, new Blob([fileBytes], { type: 'image/jpeg' }), filename);
    const r = await fetch(base + path, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form as any });
    return { status: r.status, json: (await r.json()) as J };
  };
  const register = async (email: string, phone: string, name: string, role: 'CLIENTE' | 'MOTORIZADO') => {
    await call('POST', '/auth/register/start', undefined, { email });
    const r = await call('POST', '/auth/register/verify', undefined, { email, phone, code: inbox.get(email), password: 'clave123', fullName: name, role });
    return { token: String(r.json.accessToken), id: String(r.json.user?.id) };
  };
  const quote = async (token: string) => (await call('POST', '/pricing/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
  })).json.quote;

  try {
    const emprendedor = await register(EMAILS[1], PHONES[1], 'Emprendedora Shocos 2', 'CLIENTE');
    const drv1 = await register(EMAILS[2], PHONES[2], 'Moto DELIVERY 1', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id IN (?)`, [drv1.id]);

    // ------------------------------------------------------------------
    console.log('1) "Cliente no quiere pagar" — Envío Emprendedor: la deuda NO es del emprendedor ni del motorizado');
    const up = await upload('/entrepreneur/qr', emprendedor.token, { provider: 'YAPE' }, TINY_JPEG, 'qr.jpg', 'qr');
    check('el emprendedor sube su QR', up.status === 200, up.json);
    await call('POST', '/rides/driver/presence', drv1.token, { ...PLAZA, online: true });
    let q = await quote(emprendedor.token);
    let r = await call('POST', '/rides/request', emprendedor.token, {
      quote: q, orderType: 'DELIVERY', isEntrepreneurDelivery: true, delivery: { description: 'Zapatos talla 38' },
    });
    check('crea el pedido en modalidad Envío Emprendedor', r.status === 201 && r.json.ride?.isEntrepreneurDelivery === true, r.json);
    let rideId = String(r.json.ride.id);
    const pickupOtp2 = String(r.json.otpCode);
    await new Promise((res) => setTimeout(res, 300));
    const offer3 = await call('GET', '/rides/driver/offer', drv1.token);
    await call('POST', `/rides/driver/offers/${offer3.json.offer?.assignmentId}/accept`, drv1.token);
    await call('POST', `/rides/${rideId}/status`, drv1.token, { status: 'DRIVER_ARRIVING' });
    await call('POST', `/rides/${rideId}/status`, drv1.token, { status: 'WAITING_FOR_OTP' });
    await call('POST', `/rides/${rideId}/verify-otp`, drv1.token, { code: pickupOtp2 });
    await call('POST', '/rides/driver/presence', drv1.token, { ...DEST, online: true });

    r = await call('POST', `/rides/${rideId}/sos/payment-refusal`, drv1.token, { comment: 'El cliente final no quiso pagar el QR' });
    check('responde 200 y queda ENDED_EARLY/PASSENGER_PAYMENT_REFUSAL', r.status === 200 && r.json.ride?.endReason === 'PASSENGER_PAYMENT_REFUSAL', r.json);
    const [compMovs2] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT type, amount FROM wallet_movements WHERE ride_id = ? AND driver_id = ?`, [rideId, drv1.id]
    );
    check('al motorizado igual se le paga el reparto (compensación)', compMovs2.some((m) => m.type === 'cash_compensation' && Number(m.amount) > 0), compMovs2);
    const [emprendedorDebt] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT pending_debt FROM users WHERE id = ?', [emprendedor.id]);
    check('la cuenta del EMPRENDEDOR no queda con deuda (el que no pagó fue su cliente final, no él)', Number(emprendedorDebt[0].pending_debt) === 0, emprendedorDebt[0]);
    const [refusalReport] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT amount FROM driver_payment_refusal_reports WHERE ride_id = ? AND driver_id = ?`, [rideId, drv1.id]
    );
    check('queda el reporte para soporte, con monto 0 (no es deuda con ZÉNITH)', refusalReport.length === 1 && Number(refusalReport[0].amount) === 0, refusalReport);
    const q2 = await quote(emprendedor.token);
    r = await call('POST', '/rides/request', emprendedor.token, {
      quote: q2, orderType: 'DELIVERY', isEntrepreneurDelivery: true, delivery: { description: 'Otro pedido' },
    });
    check('el emprendedor puede seguir pidiendo envíos con normalidad (sin deuda bloqueándolo)', r.status === 201, r.json);
    await call('POST', `/rides/${r.json.ride.id}/cancel`, emprendedor.token, { reason: 'fin de prueba' });

    // ------------------------------------------------------------------
    console.log('2) "Emprendedor no entregó el paquete" (reusa reportNoShow, ya genérico)');
    await call('POST', '/rides/driver/presence', drv1.token, { ...PLAZA, online: true });
    q = await quote(emprendedor.token);
    r = await call('POST', '/rides/request', emprendedor.token, {
      quote: q, orderType: 'DELIVERY', isEntrepreneurDelivery: true, delivery: { description: 'Pedido sin stock' },
    });
    const rideId2 = String(r.json.ride.id);
    await new Promise((res) => setTimeout(res, 300));
    const offer4 = await call('GET', '/rides/driver/offer', drv1.token);
    await call('POST', `/rides/driver/offers/${offer4.json.offer?.assignmentId}/accept`, drv1.token);
    await call('POST', `/rides/${rideId2}/status`, drv1.token, { status: 'DRIVER_ARRIVING' });
    await call('POST', `/rides/${rideId2}/status`, drv1.token, { status: 'WAITING_FOR_OTP' });
    await pool.query(`UPDATE app_settings SET setting_value = '0' WHERE setting_key = 'no_show_wait_minutes'`);
    await pool.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES ('no_show_wait_minutes','0')
                       ON DUPLICATE KEY UPDATE setting_value = '0'`);
    clearSettingsCache();
    r = await call('POST', `/rides/${rideId2}/sos/package-incident`, drv1.token, { emergencyType: 'ROBO_ASALTO' });
    check('(sanity) package-incident exige IN_PROGRESS, no aplica en el recojo', r.status === 400, r.json);

    const evNoShow = await upload(`/rides/${rideId2}/evidence`, drv1.token, { stage: 'INCIDENT', lat: String(PLAZA.lat), lng: String(PLAZA.lng) }, TINY_JPEG, 'no-entrego.jpg');
    check('sube la foto del lugar', evNoShow.status === 201, evNoShow.json);
    r = await call('POST', `/rides/${rideId2}/report-no-show`, drv1.token);
    check('"emprendedor no entregó" cierra el pedido sin penalidad para el motorizado', r.status === 200 && r.json.ride?.status === 'CANCELLED', r.json);
    const [drv1Comp] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT type, amount FROM wallet_movements WHERE ride_id = ? AND driver_id = ?`, [rideId2, drv1.id]
    );
    check('al motorizado se le compensa igual, no se le cobra nada', drv1Comp.some((m) => m.type === 'cash_compensation'), drv1Comp);
    const [emprendedorFault] = await pool.query<import('mysql2').RowDataPacket[]>(
      'SELECT cancellation_fee_reason FROM rides WHERE id = ?', [rideId2]
    );
    check('queda registrado como NO_SHOW (del lado del emprendedor, no del motorizado)', emprendedorFault[0].cancellation_fee_reason === 'NO_SHOW', emprendedorFault[0]);

    console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  } finally {
    await cleanup();
    await closePool();
    server.close();
  }
  process.exit(failed > 0 ? 1 : 0);
};

main().catch((err) => { console.error(err); process.exit(1); });
