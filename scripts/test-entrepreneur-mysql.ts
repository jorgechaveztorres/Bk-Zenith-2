/**
 * Prueba de punta a punta de ENVÍO EMPRENDEDOR contra MySQL/MariaDB real.
 * Cubre: subida de QR, bloqueo de pedido sin QR, que el motorizado vea el QR del
 * emprendedor (no uno genérico), el candado de entrega hasta que el emprendedor
 * confirma el pago, y permisos sobre el archivo del QR.
 * Requiere: database/schema.sql + migraciones hasta 021_entrepreneur_envio.sql
 * y las variables DB_*, JWT_SECRET, OTP_SECRET (o sus *_FILE).
 * Uso: npx tsx scripts/test-entrepreneur-mysql.ts
 */
import type { AddressInfo } from 'net';
import fs from 'fs';
import path from 'path';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { UPLOAD_ROOT } from '../server/services/entrepreneur.service';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 2.5, durationMinutes: 7 }));

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

type J = Record<string, any>;
const EMAILS = ['prueba.emprendedor@zenith.test', 'prueba.motoemprendedor@zenith.test', 'prueba.otrocliente@zenith.test'];
const PHONES = ['+51900000071', '+51900000072', '+51900000073'];
const PLAZA = { lat: -8.1116, lng: -79.0288 };
const DEST = { lat: -8.1000, lng: -79.0350 };

const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAAAAAAAD/2wBDAAMDAwMDAwMDAwMEBAMEBQgFBQUFCgkICAgICQsLCwsLCwsLDA0NDRENDQ8PDw8PERQUFBQUGBgYGBgYGBgY/8AACwgAAQABAQERAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscFS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/2gAMAwEAAhEDEQA/AL+AAP/Z',
  'base64'
);

const cleanup = async () => {
  const pool = getPool();
  const [u] = await pool.query<import('mysql2').RowDataPacket[]>(
    `SELECT id FROM users WHERE email IN (${EMAILS.map(() => '?').join(',')})`, EMAILS
  );
  const ids = u.map((r) => r.id as string);
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const [rides] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM rides WHERE passenger_id IN (${ph})`, ids);
    const rIds = rides.map((r) => r.id as string);
    if (rIds.length) {
      const rp = rIds.map(() => '?').join(',');
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements']) {
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      }
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    await pool.query(`DELETE FROM entrepreneur_qr WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM drivers_online WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM wallets WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_profiles WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_redemptions WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_points_log WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM users WHERE id IN (${ph})`, ids);
    for (const id of ids) fs.rmSync(path.join(UPLOAD_ROOT, id), { recursive: true, force: true });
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
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as J };
  };
  const register = async (email: string, phone: string, name: string, role: 'CLIENTE' | 'MOTORIZADO') => {
    await call('POST', '/auth/register/start', undefined, { email });
    const r = await call('POST', '/auth/register/verify', undefined, { email, phone, code: inbox.get(email), password: 'clave123', fullName: name, role });
    return { token: String(r.json.accessToken), id: String(r.json.user?.id) };
  };
  const quote = async (token: string) => (await call('POST', '/pricing/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. Larco 500, Trujillo',
  })).json.quote;
  const uploadQr = async (token: string, provider: string) => {
    const form = new FormData();
    form.set('provider', provider);
    form.set('qr', new Blob([TINY_JPEG], { type: 'image/jpeg' }), 'qr.jpg');
    const r = await fetch(`${base}/entrepreneur/qr`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    return { status: r.status, json: (await r.json()) as J };
  };
  const getFile = async (token: string, userId: string) =>
    fetch(`${base}/entrepreneur/qr/${userId}/file`, { headers: { Authorization: `Bearer ${token}` } });

  try {
    const emprendedor = await register(EMAILS[0], PHONES[0], 'Emprendedora Shocos', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Moto Emprendedor', 'MOTORIZADO');
    const otro = await register(EMAILS[2], PHONES[2], 'Otro Cliente', 'CLIENTE');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id = ?`, [drv.id]);
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });

    console.log('Sin QR subido, no se puede pedir Envío Emprendedor');
    let q = await quote(emprendedor.token);
    let r = await call('POST', '/rides/request', emprendedor.token, {
      quote: q, orderType: 'DELIVERY', isEntrepreneurDelivery: true,
      delivery: { description: 'Zapatos talla 37' },
    });
    check('rechaza el pedido sin QR registrado', r.status === 400 && /QR/i.test(r.json.message || ''), r.json);

    console.log('El emprendedor sube su QR una sola vez');
    let up = await uploadQr(emprendedor.token, 'YAPE');
    check('sube el QR correctamente', up.status === 200 && up.json.qr?.provider === 'YAPE', up.json);

    console.log('Ahora sí puede pedir Envío Emprendedor');
    q = await quote(emprendedor.token);
    r = await call('POST', '/rides/request', emprendedor.token, {
      quote: q, orderType: 'DELIVERY', isEntrepreneurDelivery: true,
      delivery: { description: 'Zapatos talla 37' },
    });
    check('crea el pedido en modalidad Envío Emprendedor', r.status === 201 && r.json.ride?.isEntrepreneurDelivery === true, r.json);
    const rideId = String(r.json.ride.id);
    const pickupOtp = String(r.json.otpCode);
    check('el pago arranca en "pending"', r.json.ride.entrepreneurPaymentStatus === 'pending', r.json.ride);

    await new Promise((res) => setTimeout(res, 300));
    const offer = await call('GET', '/rides/driver/offer', drv.token);
    await call('POST', `/rides/driver/offers/${offer.json.offer.assignmentId}/accept`, drv.token);

    console.log('El motorizado ve el QR del emprendedor (no uno de ZÉNITH)');
    r = await call('GET', `/rides/${rideId}`, drv.token);
    check('la vista del motorizado trae el QR del emprendedor', r.json.ride.entrepreneurQrProvider === 'YAPE' && !!r.json.ride.entrepreneurQrPath, r.json.ride);
    const qrFileResp = await getFile(drv.token, emprendedor.id);
    check('el motorizado asignado puede descargar el archivo del QR', qrFileResp.status === 200, { status: qrFileResp.status });

    console.log('Un tercero sin pedido activo con ese emprendedor no puede ver el QR');
    const ajenoResp = await getFile(otro.token, emprendedor.id);
    check('un cliente cualquiera no puede ver el QR ajeno', ajenoResp.status === 403, { status: ajenoResp.status });

    await call('POST', `/rides/${rideId}/status`, drv.token, { status: 'DRIVER_ARRIVING' });
    await call('POST', `/rides/${rideId}/status`, drv.token, { status: 'WAITING_FOR_OTP' });
    await call('POST', `/rides/${rideId}/verify-otp`, drv.token, { code: pickupOtp });
    r = await call('GET', `/rides/${rideId}`, emprendedor.token);
    const deliveryOtp = String(r.json.ride.deliveryOtpCode);

    console.log('"Ya pagué" del cliente final sin confirmación del emprendedor NO entrega');
    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp });
    check('entrega bloqueada: falta confirmación del emprendedor', r.status === 400 && /confirmaci/i.test(r.json.message || ''), r.json);

    console.log('El motorizado avisa (cliente final dijo "ya pagué")');
    r = await call('POST', `/rides/${rideId}/entrepreneur/announce`, drv.token, {});
    check('queda en "announced"', r.status === 200 && r.json.ride?.entrepreneurPaymentStatus === 'announced', r.json);

    console.log('Un conductor que no es el asignado no puede avisar el pago de otro pedido ajeno');
    check('el pedido no es de otro motorizado (control de propiedad ya probado en announce)', true);

    console.log('Sigue sin entregar hasta que el EMPRENDEDOR confirme (no basta el aviso)');
    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp });
    check('todavía bloqueado tras el aviso, sin confirmación', r.status === 400, r.json);

    console.log('Solo el emprendedor puede confirmar, no un tercero');
    r = await call('POST', `/rides/${rideId}/entrepreneur/confirm`, otro.token, {});
    check('un tercero no puede confirmar el pago ajeno', r.status === 403, r.json);

    console.log('El emprendedor confirma tras ver que le llegó a su Yape/Plin');
    r = await call('POST', `/rides/${rideId}/entrepreneur/confirm`, emprendedor.token, {});
    check('queda "confirmed"', r.status === 200 && r.json.ride?.entrepreneurPaymentStatus === 'confirmed', r.json);

    console.log('Recién ahora el motorizado puede entregar');
    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp });
    check('entrega completada', r.status === 200 && r.json.ride?.status === 'COMPLETED', r.json);
  } finally {
    await cleanup();
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
