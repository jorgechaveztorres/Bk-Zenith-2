/**
 * Prueba de punta a punta del PIN DE ENTREGA (Módulo 1), contra MySQL/MariaDB real.
 * Cubre lo que test-rides-mysql.ts no cubre en detalle: bloqueo a los 3 intentos,
 * que nunca se exponga al motorizado, concurrencia (doble finalización) y que la
 * comisión se cobre una sola vez.
 * Requiere: database/schema.sql + todas las migraciones (incluida 010_delivery_otp.sql)
 * y las variables DB_*, JWT_SECRET, OTP_SECRET (o sus *_FILE).
 * Uso: npx tsx scripts/test-delivery-otp-mysql.ts
 */
import type { AddressInfo } from 'net';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 3.2, durationMinutes: 9 }));

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

const EMAILS = ['prueba2.cliente@zenith.test', 'prueba2.moto@zenith.test'];
const PHONES = ['+51900000011', '+51900000012'];
const PLAZA = { lat: -8.1116, lng: -79.0288 };
const DEST = { lat: -8.0950, lng: -79.0400 };

const cleanup = async () => {
  const pool = getPool();
  const [u] = await pool.query<import('mysql2').RowDataPacket[]>(
    `SELECT id FROM users WHERE phone IN (${PHONES.map(() => '?').join(',')}) OR email IN (${EMAILS.map(() => '?').join(',')})`,
    [...PHONES, ...EMAILS]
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
    await pool.query(`DELETE FROM drivers_online WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM wallets WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_redemptions WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_points_log WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM users WHERE id IN (${ph})`, ids);
  }
  await pool.query(`DELETE FROM otp_codes WHERE phone IN (${EMAILS.map(() => '?').join(',')})`, EMAILS);
};

const main = async () => {
  clearSettingsCache();
  await cleanup();
  const pool = getPool();
  // Sin periodo gratis: así la comisión se cobra de verdad y podemos verificarla.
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
    return { status: r.status, json: (await r.json()) as any };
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
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente E2', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Moto E2', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id = ?`, [drv.id]);
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });

    const q = await quote(cli.token);
    let r = await call('POST', '/rides/request', cli.token, { quote: q });
    const rideId = String(r.json.ride.id);
    const pickupOtp = String(r.json.otpCode);

    await new Promise((res) => setTimeout(res, 300));
    const offer = await call('GET', '/rides/driver/offer', drv.token);
    await call('POST', `/rides/driver/offers/${offer.json.offer.assignmentId}/accept`, drv.token);
    await call('POST', `/rides/${rideId}/status`, drv.token, { status: 'DRIVER_ARRIVING' });
    await call('POST', `/rides/${rideId}/status`, drv.token, { status: 'WAITING_FOR_OTP' });
    await call('POST', `/rides/${rideId}/verify-otp`, drv.token, { code: pickupOtp });

    r = await call('GET', `/rides/${rideId}`, cli.token);
    const deliveryOtp = String(r.json.ride.deliveryOtpCode);
    check('existe código de entrega de 4 dígitos, distinto del de recojo', /^\d{4}$/.test(deliveryOtp) && deliveryOtp !== pickupOtp, { deliveryOtp, pickupOtp });

    console.log('El motorizado nunca ve el PIN de entrega');
    r = await call('GET', `/rides/${rideId}`, drv.token);
    check('GET /rides/:id (motorizado) no trae deliveryOtpCode', r.json.ride.deliveryOtpCode === undefined, r.json.ride);
    check('GET /rides/:id (motorizado) no trae otpCode tampoco', r.json.ride.otpCode === undefined, r.json.ride);

    console.log('Consultar el PIN de entrega no lo regenera');
    const again = await call('GET', `/rides/${rideId}`, cli.token);
    check('el cliente recupera el mismo código sin regenerarlo', String(again.json.ride.deliveryOtpCode) === deliveryOtp);

    console.log('3 intentos fallidos bloquean SOLO el pedido, no la cuenta');
    const wrong = (c: string) => (c === '1111' ? '2222' : '1111');
    const w = wrong(deliveryOtp);
    // Igual que el PIN de recojo: los 3 intentos fallidos se consumen con 400
    // ("código incorrecto"); el bloqueo 429 llega recién en el intento siguiente.
    for (let i = 0; i < 3; i++) {
      r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: w });
      check(`intento fallido ${i + 1}/3 rechazado`, r.status === 400, r.json);
    }
    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp });
    check('tras 3 fallos, ni siquiera el código correcto pasa: queda bloqueado (429)', r.status === 429, r.json);
    const [attemptsRow] = await pool.query<import('mysql2').RowDataPacket[]>(
      'SELECT delivery_otp_attempts, otp_attempts, status FROM rides WHERE id = ?', [rideId]
    );
    check('el bloqueo no afectó el contador del PIN de recojo (independiente)', Number(attemptsRow[0].otp_attempts) === 0, attemptsRow[0]);
    const [driverRow] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT d.status FROM drivers_online d WHERE d.driver_id = ?`, [drv.id]
    );
    check('la cuenta del motorizado sigue BUSY, no bloqueada por el intento', driverRow[0]?.status === 'BUSY', driverRow[0]);

    console.log('Soporte "resetea" el bloqueo (simulado) y se completa con el código correcto');
    await pool.query('UPDATE rides SET delivery_otp_attempts = 0 WHERE id = ?', [rideId]);

    console.log('Dos solicitudes simultáneas con el código correcto: sin doble finalización');
    const [a1, a2] = await Promise.all([
      call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp }),
      call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp }),
    ]);
    const oks = [a1, a2].filter((x) => x.status === 200 && x.json.ride?.status === 'COMPLETED').length;
    check('exactamente una de las dos solicitudes concurrentes completa el pedido', oks === 1, { a1: a1.status, a2: a2.status });
    const [movs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [rideId]
    );
    check('la comisión se cobró exactamente una vez (sin duplicarse por la concurrencia)', Number(movs[0].n) === 1, movs[0]);
    const [driverAfterRows] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT status, current_ride_id FROM drivers_online WHERE driver_id = ?', [drv.id]);
    check('el motorizado queda disponible y sin pedido activo', driverAfterRows[0]?.status === 'AVAILABLE' && driverAfterRows[0]?.current_ride_id === null, driverAfterRows[0]);
    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el pedido quedó COMPLETED', r.json.ride.status === 'COMPLETED', r.json.ride);
  } finally {
    await cleanup();
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
