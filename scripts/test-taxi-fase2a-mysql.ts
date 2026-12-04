/**
 * Pruebas obligatorias de FASE 2A (TAXI programado + checklist documental)
 * contra MySQL/MariaDB real. Requiere schema.sql + migraciones 002..020.
 * Uso: npx tsx scripts/test-taxi-fase2a-mysql.ts
 */
import type { AddressInfo } from 'net';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { ScheduledTaxiService } from '../server/services/scheduled-taxi.service';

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
const PHONES = ['+51900002001', '+51900002002', '+51900002003', '+51900002004'];
const EMAILS = ['prueba.f2acliente@zenith.test', 'prueba.f2aauto1@zenith.test', 'prueba.f2aauto2@zenith.test', 'prueba.f2acliente2@zenith.test'];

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
    await pool.query(`DELETE FROM scheduled_rides WHERE passenger_id IN (${ph})`, ids);
    const [rides] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM rides WHERE passenger_id IN (${ph})`, ids);
    const rIds = rides.map((r) => r.id as string);
    if (rIds.length) {
      const rp = rIds.map(() => '?').join(',');
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements']) await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    await pool.query(`DELETE FROM driver_taxi_checklist WHERE user_id IN (${ph})`, ids);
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
  const pool = getPool();

  const approveAutoDriver = async (userId: string, soatExpiry: string, reviewExpiry: string) => {
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'AUTO' WHERE user_id = ?`, [userId]);
    await pool.query(
      `INSERT INTO driver_taxi_checklist
         (user_id, dni_number, dni_photo_path, license_category, soat_expiry, soat_photo_path,
          technical_review_expiry, technical_review_photo_path, tuc_number, tuc_photo_path,
          vehicle_front_photo_path, vehicle_side_photo_path, vehicle_plate_photo_path, face_photo_path, submitted_at)
       VALUES (?, '12345678', 'x', 'A-IIA', ?, 'x', ?, 'x', 'TUC-1', 'x', 'x', 'x', 'x', 'x', NOW(3))`,
      [userId, soatExpiry, reviewExpiry]
    );
  };

  try {
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente F2A', 'CLIENTE');
    const cli2 = await register(EMAILS[3], PHONES[3], 'Cliente F2A 2', 'CLIENTE');
    const dAuto1 = await register(EMAILS[1], PHONES[1], 'Auto Uno', 'MOTORIZADO');
    const dAuto2 = await register(EMAILS[2], PHONES[2], 'Auto Dos (SOAT vencido)', 'MOTORIZADO');
    const future = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
    const past = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);

    await approveAutoDriver(dAuto1.id, future, future);
    await approveAutoDriver(dAuto2.id, past, future); // SOAT vencido
    await call('POST', '/rides/driver/presence', dAuto1.token, { ...PLAZA, online: true });
    await call('POST', '/rides/driver/presence', dAuto2.token, { ...PLAZA, online: true });

    // --- Prueba 1: reserva confirmada a T-45 con conductor real ---
    console.log('Prueba 1: reserva confirmada a T-45 con conductor real');
    const r1 = await ScheduledTaxiService.reserve(cli.id, {
      originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
      originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
      scheduledAt: new Date(Date.now() + 50 * 60000).toISOString(),
    });
    check('precio mostrado es el máximo (> 0)', r1.maxPrice > 0, r1);
    check('no se muestra conductor antes de aceptar (rideId aún null)', r1.rideId === null, r1);
    // Simular que ya estamos a T-45 (mueve la hora reservada dentro de la ventana).
    await pool.query(`UPDATE scheduled_rides SET scheduled_at = NOW(3) + INTERVAL 44 MINUTE WHERE id = ?`, [r1.id]);
    await ScheduledTaxiService.sweep();
    const [afterSweep1] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ?', [r1.id]);
    check('a T-45 se crea el pedido TAXI real (ride_id asignado)', !!afterSweep1[0]?.ride_id, afterSweep1[0]);
    const rideId1 = String(afterSweep1[0].ride_id);
    const [rideRow1] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT otp_hash IS NOT NULL AS has_otp, status FROM rides WHERE id = ?', [rideId1]);
    check('el pedido queda buscando conductor (sin mostrar ninguno aún)', rideRow1[0]?.status === 'SEARCHING_DRIVER', rideRow1[0]);

    await new Promise((res) => setTimeout(res, 300));
    const off1 = await call('GET', '/rides/driver/offer', dAuto1.token);
    check('el conductor AUTO disponible recibe la oferta', off1.json.offer?.rideId === rideId1, off1.json);
    await call('POST', `/rides/driver/offers/${off1.json.offer.assignmentId}/accept`, dAuto1.token);
    await ScheduledTaxiService.sweep();
    const [afterAccept1] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT status FROM scheduled_rides WHERE id = ?', [r1.id]);
    check('la reserva queda "active" (confirmada) con conductor real', afterAccept1[0]?.status === 'active', afterAccept1[0]);
    await call('POST', `/rides/${rideId1}/cancel`, cli.token, { reason: 'fin prueba' });

    // --- Prueba 2: reserva SIN_CONDUCTOR que notifica a T-30 ---
    console.log('Prueba 2: reserva sin conductor notifica a T-30');
    await call('POST', '/rides/driver/presence', dAuto1.token, { ...PLAZA, online: false });
    const r2 = await ScheduledTaxiService.reserve(cli.id, {
      originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
      originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
      scheduledAt: new Date(Date.now() + 50 * 60000).toISOString(),
    });
    await pool.query(`UPDATE scheduled_rides SET scheduled_at = NOW(3) + INTERVAL 44 MINUTE WHERE id = ?`, [r2.id]);
    await ScheduledTaxiService.sweep(); // T-45: intenta, no hay AUTO disponible (dAuto1 offline, dAuto2 SOAT vencido)
    const [afterAttempt2] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ?', [r2.id]);
    check('a T-45 se intenta aunque no haya conductor disponible', !!afterAttempt2[0]?.assign_attempted_at, afterAttempt2[0]);
    await pool.query(`UPDATE scheduled_rides SET scheduled_at = NOW(3) + INTERVAL 29 MINUTE WHERE id = ?`, [r2.id]);
    await ScheduledTaxiService.sweep(); // T-30: sin conductor real -> notifica
    const [afterT30] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT * FROM scheduled_rides WHERE id = ?', [r2.id]);
    check('a T-30 sin conductor queda en no_driver y se notificó', afterT30[0]?.status === 'no_driver' && !!afterT30[0]?.notified_no_driver_at, afterT30[0]);
    const reprog = await ScheduledTaxiService.reschedule(cli.id, r2.id, new Date(Date.now() + 60 * 60000).toISOString());
    check('se puede reprogramar sin costo tras quedar sin conductor', reprog.status === 'pending', reprog);
    const cancel2 = await ScheduledTaxiService.cancel(cli.id, r2.id);
    check('se puede cancelar sin costo', cancel2.status === 'cancelled', cancel2);

    // --- Prueba 3: conductor con SOAT vencido no recibe TAXI (y queda suspendido) ---
    console.log('Prueba 3: SOAT vencido no recibe TAXI');
    await call('POST', '/rides/driver/presence', dAuto2.token, { ...PLAZA, online: true });
    const q3 = (await call('POST', '/taxi/quote', cli.token, {
      originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
      originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
    })).json.quote;
    const r3 = await call('POST', '/taxi/request', cli.token, { quote: q3 });
    const rideId3 = String(r3.json.ride?.id);
    await new Promise((res) => setTimeout(res, 300));
    const off3 = await call('GET', '/rides/driver/offer', dAuto2.token);
    check('conductor con SOAT vencido NUNCA recibe oferta TAXI', off3.json.offer === null, off3.json);
    const [susp] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT status FROM driver_profiles WHERE user_id = ?', [dAuto2.id]);
    check('ese conductor queda SUSPENDED automáticamente', susp[0]?.status === 'SUSPENDED', susp[0]);
    await call('POST', `/rides/${rideId3}/cancel`, cli.token, { reason: 'fin prueba' });

    // --- Prueba 4: 3ra reserva activa es bloqueada (límite V1 = 2) ---
    console.log('Prueba 4: límite de 2 reservas activas');
    await ScheduledTaxiService.reserve(cli2.id, {
      originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
      originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
      scheduledAt: new Date(Date.now() + 60 * 60000).toISOString(),
    });
    await ScheduledTaxiService.reserve(cli2.id, {
      originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
      originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
      scheduledAt: new Date(Date.now() + 70 * 60000).toISOString(),
    });
    let blocked = false;
    try {
      await ScheduledTaxiService.reserve(cli2.id, {
        originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
        originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
        scheduledAt: new Date(Date.now() + 80 * 60000).toISOString(),
      });
    } catch (e: any) {
      blocked = e?.statusCode === 409;
    }
    check('la 3ra reserva activa es bloqueada', blocked);
  } finally {
    await cleanup();
    server.close();
  }
};

main()
  .then(async () => {
    console.log(`\nTotal: ${passed} pasadas, ${failed} fallidas`);
    await closePool();
    process.exit(failed > 0 ? 1 : 0);
  })
  .catch(async (err) => {
    console.error('ERROR FATAL:', err instanceof Error ? err.message : err);
    console.log(`\nTotal: ${passed} pasadas, ${failed} fallidas`);
    try { await closePool(); } catch {}
    process.exit(1);
  });
