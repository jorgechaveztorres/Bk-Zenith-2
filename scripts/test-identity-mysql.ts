/**
 * Prueba de punta a punta de la migración 031 contra MySQL/MariaDB real:
 * registro con DNI + celular + código WhatsApp > fotos privadas > pedido, login por
 * celular, recuperar clave por WhatsApp, bloqueos por cancelación, lista negra,
 * motorizado verificado y congelamiento por reclamo.
 * Requiere DB_* (base con schema.sql + migraciones) y JWT_SECRET.
 * Uso: npx tsx scripts/test-identity-mysql.ts
 */
import type { AddressInfo } from 'net';
import { createApp } from '../server/app';
import { setWhatsappSender } from '../server/services/whatsapp.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';

const inbox = new Map<string, string>();
let sends = 0;
setWhatsappSender({ async sendCode(phone, code) { sends++; inbox.set(phone, code); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 3.2, durationMinutes: 9 }));

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

type J = Record<string, any>; // respuesta JSON libre de la API (solo en pruebas)
const PH = {
  cli: '+51911000001', cli2: '+51911000002', drv: '+51911000003', adm: '+51911000004', lock: '+51911000005', ban: '+51911000006', banNew: '+51911000007',
};
const DNI = { cli: '41000001', cli2: '41000002', drv: '41000003', adm: '41000004', ban: '41000006' };
const LEGACY_EMAIL = 'legacy.cliente@zenith.test';
const PLAZA = { lat: -8.1116, lng: -79.0288 };
const DEST = { lat: -8.0950, lng: -79.0400 };
// JPEG mínimo válido (1x1) para simular las fotos.
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

const cleanup = async () => {
  const pool = getPool();
  const phones = Object.values(PH);
  const [u] = await pool.query<import('mysql2').RowDataPacket[]>(
    `SELECT id FROM users WHERE phone IN (${phones.map(() => '?').join(',')}) OR email = ? OR dni IN (${Object.values(DNI).map(() => '?').join(',')})`,
    [...phones, LEGACY_EMAIL, ...Object.values(DNI)]
  );
  const ids = u.map((r) => String(r.id));
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const [rides] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM rides WHERE passenger_id IN (${ph}) OR driver_id IN (${ph})`, [...ids, ...ids]);
    const rIds = rides.map((r) => String(r.id));
    if (rIds.length) {
      const rp = rIds.map(() => '?').join(',');
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements', 'cancellation_events', 'client_cancellation_log', 'disputes', 'ride_events'])
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds).catch(() => undefined);
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    for (const t of ['drivers_online:driver_id', 'refresh_tokens:user_id', 'audit_logs:actor_id', 'audit_logs:target_id', 'wallets:driver_id',
      'driver_reward_points_log:driver_id', 'identity_documents:user_id', 'cancellation_events:user_id', 'driver_profiles:user_id']) {
      const [table, col] = t.split(':');
      await pool.query(`DELETE FROM ${table} WHERE ${col} IN (${ph})`, ids).catch(() => undefined);
    }
    await pool.query(`DELETE FROM users WHERE id IN (${ph})`, ids);
  }
  await pool.query(`DELETE FROM whatsapp_otps WHERE phone IN (${phones.map(() => '?').join(',')})`, phones);
  await pool.query(`DELETE FROM whatsapp_otp_locks WHERE phone IN (${phones.map(() => '?').join(',')})`, phones);
  await pool.query(`DELETE FROM identity_blacklist WHERE value IN (${[...phones, ...Object.values(DNI)].map(() => '?').join(',')})`, [...phones, ...Object.values(DNI)]);
};

const main = async () => {
  clearSettingsCache();
  await cleanup();
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  // El freno de login es por IP (30 cada 15 min); cada sección de la prueba usa otra IP simulada.
  let ip = 1;
  const nextIp = () => { ip++; };
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.0.${ip}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as J };
  };
  const upload = async (token: string, fields: string[]) => {
    const fd = new FormData();
    for (const f of fields) fd.append(f, new Blob([JPEG], { type: 'image/jpeg' }), `${f}.jpg`);
    const r = await fetch(`${base}/identity/photos`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-For': `10.0.0.${ip}` }, body: fd });
    return { status: r.status, json: (await r.json()) as J };
  };
  const register = async (phone: string, dni: string, name: string, role: 'CLIENTE' | 'MOTORIZADO') => {
    await call('POST', '/auth/register/phone/start', undefined, { phone });
    const r = await call('POST', '/auth/register/phone/verify', undefined, {
      dni, phone, code: inbox.get(phone), fullName: name, password: 'clave123', role,
    });
    return { status: r.status, json: r.json, token: String(r.json.accessToken), id: String(r.json.user?.id) };
  };
  const quote = async (token: string) => (await call('POST', '/pricing/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
  })).json.quote;
  const order = async (token: string) => call('POST', '/rides/request', token, { quote: await quote(token), paymentMethod: 'cash' });
  const pool = getPool();

  try {
    console.log('1) Registro antiguo por correo desactivado');
    let r = await call('POST', '/auth/register/start', undefined, { email: 'x@zenith.test' });
    check('registro por correo responde 410', r.status === 410, r.json);

    nextIp();
    console.log('2) Registro cliente: DNI + celular + código WhatsApp + clave (sin correo)');
    r = await call('POST', '/auth/register/phone/start', undefined, { phone: '911 000 001' });
    check('envía código por WhatsApp', r.status === 200 && /^\d{4}$/.test(inbox.get(PH.cli) || ''), r.json);
    r = await call('POST', '/auth/register/phone/verify', undefined, { dni: '4100', phone: PH.cli, code: inbox.get(PH.cli), fullName: 'Cliente Prueba', password: 'clave123', role: 'CLIENTE' });
    check('DNI de menos de 8 dígitos rechazado', r.status === 400, r.json);
    const wrong = inbox.get(PH.cli) === '0000' ? '1111' : '0000';
    r = await call('POST', '/auth/register/phone/verify', undefined, { dni: DNI.cli, phone: PH.cli, code: wrong, fullName: 'Cliente Prueba', password: 'clave123', role: 'CLIENTE' });
    check('código equivocado rechazado y avisa intentos', r.status === 400 && /intento/.test(String(r.json.message)), r.json);
    r = await call('POST', '/auth/register/phone/verify', undefined, { dni: DNI.cli, phone: PH.cli, code: inbox.get(PH.cli), fullName: 'Cliente Prueba', password: 'clave123', role: 'CLIENTE' });
    check('cuenta creada con celular verificado', r.status === 200 && r.json.user?.phoneVerified === true && r.json.user?.email === null, r.json);
    check('identidad aún incompleta (faltan fotos)', r.json.user?.identityStatus === 'INCOMPLETE' && r.json.user?.hasDni === true, r.json.user);
    const cli = { token: String(r.json.accessToken), id: String(r.json.user?.id) };

    r = await call('POST', '/auth/register/phone/start', undefined, { phone: PH.cli });
    check('celular repetido bloqueado', r.status === 409, r.json);
    await call('POST', '/auth/register/phone/start', undefined, { phone: PH.cli2 });
    r = await call('POST', '/auth/register/phone/verify', undefined, { dni: DNI.cli, phone: PH.cli2, code: inbox.get(PH.cli2), fullName: 'Otro', password: 'clave123', role: 'CLIENTE' });
    check('DNI repetido: "Este DNI ya tiene una cuenta"', r.status === 409 && r.json.message === 'Este DNI ya tiene una cuenta.', r.json);

    nextIp();
    console.log('3) Límites del código: 3 intentos y reenvíos -> bloqueo 1 h');
    await call('POST', '/auth/register/phone/start', undefined, { phone: PH.lock });
    const good = inbox.get(PH.lock) || '';
    const bad = good === '0000' ? '1111' : '0000';
    for (let i = 0; i < 3; i++) {
      r = await call('POST', '/auth/register/phone/verify', undefined, { dni: '41000099', phone: PH.lock, code: bad, fullName: 'Bloqueo', password: 'clave123', role: 'CLIENTE' });
    }
    check('3er intento fallido bloquea 1 hora', r.status === 429, r.json);
    r = await call('POST', '/auth/register/phone/verify', undefined, { dni: '41000099', phone: PH.lock, code: good, fullName: 'Bloqueo', password: 'clave123', role: 'CLIENTE' });
    check('bloqueado: ni el código correcto sirve', r.status === 429, r.json);
    r = await call('POST', '/auth/register/phone/start', undefined, { phone: PH.lock });
    check('bloqueado: no se envían más códigos', r.status === 429, r.json);
    await pool.query('DELETE FROM whatsapp_otp_locks WHERE phone = ?', [PH.lock]);
    await pool.query('DELETE FROM whatsapp_otps WHERE phone = ?', [PH.lock]);
    for (let i = 0; i < 4; i++) await call('POST', '/auth/register/phone/start', undefined, { phone: PH.lock });
    r = await call('POST', '/auth/register/phone/start', undefined, { phone: PH.lock });
    check('5º pedido de código en 1 hora bloquea', r.status === 429, r.json);

    nextIp();
    console.log('4) Login celular + clave y recuperar clave por WhatsApp');
    r = await call('POST', '/auth/login', undefined, { phone: '911000001', password: 'mala123' });
    check('clave mala rechazada', r.status === 401, r.json);
    r = await call('POST', '/auth/login', undefined, { phone: '911000001', password: 'clave123' });
    check('entra con celular + clave (sin código)', r.status === 200 && r.json.user?.id === cli.id, r.json);
    const sendsBefore = sends;
    r = await call('POST', '/auth/password/phone/forgot', undefined, { phone: PH.cli });
    check('recuperar clave manda código por WhatsApp', r.status === 200 && sends === sendsBefore + 1, r.json);
    r = await call('POST', '/auth/password/phone/reset', undefined, { phone: PH.cli, code: inbox.get(PH.cli), newPassword: 'nueva123' });
    check('clave nueva guardada', r.status === 200, r.json);
    cli.token = String(r.json.accessToken);
    r = await call('POST', '/auth/login', undefined, { phone: PH.cli, password: 'nueva123' });
    check('entra con la clave nueva', r.status === 200, r.json);

    nextIp();
    console.log('5) Sin fotos no hay pedido; con fotos queda en revisión (tampoco pide)');
    r = await order(cli.token);
    check('pedido bloqueado sin fotos', r.status === 403 && /DNI/.test(String(r.json.message)), r.json);
    r = await upload(cli.token, ['dniFront', 'plate']);
    check('cliente no puede subir foto de placa', r.status === 400, r.json);
    r = await upload(cli.token, ['dniFront']);
    check('solo DNI: sigue incompleto', r.status === 200 && r.json.identity?.status === 'INCOMPLETE', r.json);
    r = await upload(cli.token, ['selfieDni']);
    check('DNI + selfie: enviado a revisión', r.json.identity?.status === 'SUBMITTED' && r.json.identity?.complete === true, r.json);
    check('el DNI sale enmascarado', r.json.identity?.dniMasked === '****0001', r.json.identity);
    r = await order(cli.token);
    check('en revisión no puede pedir', r.status === 403 && /en revisión/.test(String(r.json.message)), r.json);

    nextIp();
    console.log('6) Fotos: solo el admin');
    r = await call('GET', `/identity/admin/${cli.id}/photo/DNI_FRONT`, cli.token);
    check('el propio cliente no puede ver la foto por la ruta admin', r.status === 403, r.json);
    const adm = await register(PH.adm, DNI.adm, 'Admin Prueba', 'CLIENTE');
    await pool.query('UPDATE users SET is_admin = 1 WHERE id = ?', [adm.id]);
    r = await call('POST', '/auth/login', undefined, { phone: PH.adm, password: 'clave123' });
    const admToken = String(r.json.accessToken);
    const photo = await fetch(`${base}/identity/admin/${cli.id}/photo/DNI_FRONT`, { headers: { Authorization: `Bearer ${admToken}` } });
    check('el admin sí ve la foto (sin caché)', photo.status === 200 && photo.headers.get('cache-control') === 'no-store');
    r = await call('GET', '/identity/admin/list?status=SUBMITTED', admToken);
    check('admin lista verificaciones pendientes', r.status === 200 && (r.json.items as J[]).some((i) => i.userId === cli.id), r.json);
    r = await call('POST', `/identity/admin/${cli.id}/review`, admToken, { approve: true });
    check('admin aprueba identidad', r.status === 200, r.json);
    r = await order(cli.token);
    check('aprobado ya puede pedir', r.status === 201, r.json);
    const ride1 = String(r.json.ride?.id);
    check('el cliente no ve teléfono del motorizado', r.json.ride?.driverPhone === null && 'driverPlate' in (r.json.ride || {}), r.json.ride);

    nextIp();
    console.log('7) Cancelaciones: 2 = alerta, 3 en el día = bloqueo 24 h');
    r = await call('POST', `/rides/${ride1}/cancel`, cli.token, { reason: 'Me equivoqué de dirección' });
    check('1ª cancelación sin aviso', r.status === 200 && !r.json.ride?.cancelWarning, r.json);
    r = await order(cli.token);
    r = await call('POST', `/rides/${r.json.ride?.id}/cancel`, cli.token, { reason: 'Ya no lo necesito' });
    check('2ª: "Has cancelado 2 pedidos hoy..."', r.json.ride?.cancelWarning === 'Has cancelado 2 pedidos hoy. Si cancelas uno más, bloqueo 24h.', r.json.ride);
    r = await order(cli.token);
    r = await call('POST', `/rides/${r.json.ride?.id}/cancel`, cli.token, {});
    check('3ª: bloqueo 24 h', /24 horas/.test(String(r.json.ride?.cancelWarning)), r.json.ride);
    r = await order(cli.token);
    check('bloqueado no puede pedir', r.status === 403, r.json);
    const [ev] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT COUNT(*) n, MAX(reason) reason FROM cancellation_events WHERE user_id = ?', [cli.id]);
    check('quedan registradas las 3 cancelaciones con motivo', Number(ev[0].n) === 3 && ev[0].reason !== null, ev[0]);

    nextIp();
    console.log('8) 5 cancelaciones en la semana = bloqueo definitivo + lista negra');
    const ban = await register(PH.ban, DNI.ban, 'Cliente Lista Negra', 'CLIENTE');
    await upload(ban.token, ['dniFront', 'selfieDni']);
    await pool.query(`UPDATE users SET identity_status = 'APPROVED' WHERE id = ?`, [ban.id]);
    for (let i = 0; i < 4; i++) {
      await pool.query(
        `INSERT INTO cancellation_events (id, ride_id, user_id, actor_role, status_before, created_at) VALUES (UUID(), 'x', ?, 'SOLICITANTE', 'SEARCHING_DRIVER', NOW(3) - INTERVAL 3 DAY)`,
        [ban.id]
      );
    }
    r = await order(ban.token);
    r = await call('POST', `/rides/${r.json.ride?.id}/cancel`, ban.token, {});
    check('5ª en la semana: bloqueo definitivo', /definitiva/.test(String(r.json.ride?.cancelWarning)), r.json.ride);
    r = await call('POST', '/auth/login', undefined, { phone: PH.ban, password: 'clave123' });
    check('cuenta bloqueada no puede entrar', r.status === 403, r.json);
    r = await call('POST', '/auth/register/phone/start', undefined, { phone: PH.ban });
    check('celular en lista negra no puede registrarse', r.status === 403, r.json);
    await call('POST', '/auth/register/phone/start', undefined, { phone: PH.banNew });
    r = await call('POST', '/auth/register/phone/verify', undefined, { dni: DNI.ban, phone: PH.banNew, code: inbox.get(PH.banNew), fullName: 'Vuelve', password: 'clave123', role: 'CLIENTE' });
    check('DNI en lista negra no puede registrarse con otro celular', r.status === 403, r.json);

    nextIp();
    console.log('9) Motorizado: sin fotos no se conecta; reclamo de robo lo congela');
    const drv = await register(PH.drv, DNI.drv, 'Moto Prueba', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', vehicle_plate = 'ABC-123' WHERE user_id = ?`, [drv.id]);
    r = await call('POST', '/rides/driver/presence', drv.token, { lat: -8.1150, lng: -79.0300, online: true });
    check('motorizado sin fotos de verificación no se conecta', r.status === 403 && /fotos/.test(String(r.json.message)), r.json);
    r = await upload(drv.token, ['dniFront', 'selfieDni']);
    check('con 2 de 4 fotos sigue incompleto', r.json.identity?.status === 'INCOMPLETE', r.json);
    r = await upload(drv.token, ['dniBack', 'plate']);
    check('con DNI atrás y placa: completo', r.json.identity?.status === 'SUBMITTED', r.json);
    r = await call('POST', '/rides/driver/presence', drv.token, { lat: -8.1150, lng: -79.0300, online: true });
    check('en revisión no se conecta', r.status === 403 && /en revisión/.test(String(r.json.message)), r.json);
    r = await call('POST', `/identity/admin/${drv.id}/review`, admToken, { approve: true });
    check('admin aprueba al motorizado', r.status === 200, r.json);
    r = await call('POST', '/rides/driver/presence', drv.token, { lat: -8.1150, lng: -79.0300, online: true });
    check('aprobado ya se conecta', r.status === 200 && r.json.status === 'AVAILABLE', r.json);

    // cli2 (otro cliente verificado) pide y el motorizado lo atiende.
    await pool.query('UPDATE users SET blocked_until = NULL, cancel_count_today = 0 WHERE id = ?', [cli.id]);
    await pool.query('DELETE FROM cancellation_events WHERE user_id = ?', [cli.id]);
    r = await order(cli.token);
    const ride2 = String(r.json.ride?.id);
    const otp = String(r.json.otpCode);
    await new Promise((res) => setTimeout(res, 300));
    const offer = await call('GET', '/rides/driver/offer', drv.token);
    r = await call('POST', `/rides/driver/offers/${offer.json.offer?.assignmentId}/accept`, drv.token);
    check('motorizado acepta', r.status === 200, r.json);
    r = await call('GET', `/rides/${ride2}`, cli.token);
    check('el cliente ve nombre y placa, no el teléfono', r.json.ride?.driverName === 'Moto Prueba' && r.json.ride?.driverPlate === 'ABC-123' && r.json.ride?.driverPhone === null, r.json.ride);
    // El ciclo completo de entrega ya lo cubre test-rides-mysql; aquí se cierra directo para probar el reclamo.
    void otp;
    await pool.query(`UPDATE rides SET status = 'COMPLETED', completed_at = NOW(3) WHERE id = ?`, [ride2]);
    await pool.query(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [drv.id]);
    r = await call('GET', `/rides/${ride2}`, cli.token);
    check('pedido entregado', r.json.ride?.status === 'COMPLETED', r.json.ride);
    r = await call('POST', `/rides/${ride2}/disputes`, cli.token, { category: 'PRODUCTO', description: 'Llegó incompleto, faltaba una caja.' });
    check('cliente reclama producto incompleto', r.status === 200 || r.status === 201, r.json);
    const [dp] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT status FROM driver_profiles WHERE user_id = ?', [drv.id]);
    check('motorizado congelado hasta revisión', dp[0].status === 'SUSPENDED', dp[0]);
    r = await call('POST', '/rides/driver/presence', drv.token, { lat: -8.1150, lng: -79.0300, online: true });
    check('congelado no puede conectarse', r.status === 403, r.json);

    nextIp();
    console.log('10) Cuenta antigua (correo): completa DNI + celular una sola vez');
    await pool.query(
      `INSERT INTO users (id, full_name, email, password_hash, role, email_verified) VALUES (UUID(), 'Cliente Antiguo', ?, ?, 'passenger', 1)`,
      [LEGACY_EMAIL, (await import('bcryptjs')).default.hashSync('clave123', 10)]
    );
    r = await call('POST', '/auth/login', undefined, { email: LEGACY_EMAIL, password: 'clave123' });
    check('cuenta antigua entra con correo', r.status === 200 && r.json.user?.phoneVerified === false, r.json);
    const legacy = String(r.json.accessToken);
    r = await order(legacy);
    check('cuenta antigua sin verificar no puede pedir', r.status === 403, r.json);
    r = await call('POST', '/identity/phone/start', legacy, { phone: PH.cli2 });
    check('pide código para su celular', r.status === 200, r.json);
    r = await call('POST', '/identity/phone/verify', legacy, { dni: DNI.cli2, phone: PH.cli2, code: inbox.get(PH.cli2) });
    check('DNI + celular verificados', r.status === 200 && r.json.identity?.phoneVerified === true && r.json.identity?.hasDni === true, r.json);
    await upload(legacy, ['dniFront', 'selfieDni']);
    r = await order(legacy);
    check('con fotos enviadas queda en revisión', r.status === 403 && /en revisión/.test(String(r.json.message)), r.json);
    const [lg] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT id FROM users WHERE email = ?', [LEGACY_EMAIL]);
    r = await call('POST', `/identity/admin/${lg[0].id}/review`, admToken, { approve: true });
    check('admin aprueba la cuenta antigua', r.status === 200, r.json);
    r = await order(legacy);
    check('ya puede pedir', r.status === 201, r.json);
  } finally {
    await cleanup().catch(() => undefined);
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
