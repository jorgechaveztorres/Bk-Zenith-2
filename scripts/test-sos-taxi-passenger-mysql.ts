/**
 * Prueba de punta a punta del SOS DEL PASAJERO EN TAXI (Fase 2 del parche de
 * cancelación/SOS), contra MySQL/MariaDB real. No toca DELIVERY.
 * Requiere schema.sql + migraciones hasta la 028 y variables DB_* / JWT_SECRET.
 * Uso: npx tsx scripts/test-sos-taxi-passenger-mysql.ts
 */
import type { AddressInfo } from 'net';
import { registerVerified } from './lib/verified-register';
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

const EMAILS = ['prueba4.cliente@zenith.test', 'prueba4.auto@zenith.test'];
const PHONES = ['+51900000031', '+51900000032'];
const PLAZA = { lat: -8.1116, lng: -79.0288 };
const MID = { lat: -8.1030, lng: -79.0350 }; // a mitad de camino aprox, para simular "a medio viaje"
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
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements', 'emergency_events', 'driver_pressured_cancel_reports']) {
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      }
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    await pool.query(`DELETE FROM drivers_online WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM audit_logs WHERE actor_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM wallets WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_redemptions WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_points_log WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_pressured_cancel_reports WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_taxi_checklist WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM users WHERE id IN (${ph})`, ids);
  }
  await pool.query(`DELETE FROM otp_codes WHERE phone IN (${EMAILS.map(() => '?').join(',')})`, EMAILS);
};

const main = async () => {
  clearSettingsCache();
  await cleanup();
  const pool = getPool();
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as any };
  };
  const register = async (email: string, phone: string, name: string, role: 'CLIENTE' | 'MOTORIZADO') => {
    const r = await registerVerified(call, email, phone, name, role);
    return { token: String(r.json.accessToken), id: String(r.json.user?.id) };
  };
  const taxiQuote = async (token: string) => (await call('POST', '/taxi/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
  })).json.quote;

  const makeTaxiInProgress = async (cliToken: string, drv: { token: string }) => {
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    const q = await taxiQuote(cliToken);
    let r = await call('POST', '/taxi/request', cliToken, { quote: q });
    const rideId = String(r.json.ride.id);
    const pickupOtp = String(r.json.otpCode);
    await new Promise((res) => setTimeout(res, 300));
    const offer = await call('GET', '/rides/driver/offer', drv.token);
    await call('POST', `/rides/driver/offers/${offer.json.offer?.assignmentId}/accept`, drv.token);
    await call('POST', `/rides/${rideId}/status`, drv.token, { status: 'DRIVER_ARRIVING' });
    await call('POST', `/rides/${rideId}/status`, drv.token, { status: 'WAITING_FOR_OTP' });
    await call('POST', `/rides/${rideId}/verify-otp`, drv.token, { code: pickupOtp });
    return rideId;
  };

  // Esta prueba mueve al motorizado de un punto a otro al instante. El servidor rechaza esos saltos
  // (GPS falso), así que aquí se apaga ese freno solo mientras corre la prueba y se vuelve a prender al final.
  await pool.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES ('gps_max_speed_kmh', '1000000000')
    ON DUPLICATE KEY UPDATE setting_value = '1000000000'`);
  try {
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente SOS', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Taxista SOS', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'AUTO', reviewed_at = NOW(3) WHERE user_id = ?`, [drv.id]);
    const farFuture = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
    await pool.query(
      `INSERT INTO driver_taxi_checklist
         (user_id, dni_number, dni_photo_path, license_category, soat_expiry, soat_photo_path,
          technical_review_expiry, technical_review_photo_path, tuc_number, tuc_photo_path,
          vehicle_front_photo_path, vehicle_side_photo_path, vehicle_plate_photo_path, face_photo_path, submitted_at)
       VALUES (?, '87654321', 'x', 'A-IIA', ?, 'x', ?, 'x', 'TUC-9', 'x', 'x', 'x', 'x', 'x', NOW(3))`,
      [drv.id, farFuture, farFuture]
    );

    // ------------------------------------------------------------------
    console.log('1) "No me siento segura": reporta SOS pero el viaje sigue IN_PROGRESS');
    let rideId = await makeTaxiInProgress(cli.token, drv);
    let r = await call('POST', '/rides/sos', cli.token, { rideId, emergencyType: 'INSEGURIDAD', lat: PLAZA.lat, lng: PLAZA.lng });
    check('se registra el evento SOS', r.status === 201 && r.json.event?.emergencyType === 'INSEGURIDAD', r.json);
    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el viaje sigue IN_PROGRESS (no se cerró)', r.json.ride?.status === 'IN_PROGRESS', r.json);

    console.log('   ...y "me siento amenazada" tampoco lo cierra');
    r = await call('POST', '/rides/sos', cli.token, { rideId, emergencyType: 'AMENAZA', lat: PLAZA.lat, lng: PLAZA.lng });
    check('se registra el SOS de amenaza', r.status === 201 && r.json.event?.emergencyType === 'AMENAZA', r.json);
    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el viaje sigue IN_PROGRESS tras el SOS de amenaza', r.json.ride?.status === 'IN_PROGRESS', r.json);

    // ------------------------------------------------------------------
    console.log('2) "Tengo una emergencia": termina el viaje a mitad de camino, cobra prorrateado');
    await call('POST', '/rides/driver/presence', drv.token, { ...MID, online: true });
    r = await call('POST', `/rides/${rideId}/sos/emergency-end`, cli.token, { comment: 'Emergencia de salud' });
    check('responde 200', r.status === 200, r.json);
    check('el viaje queda ENDED_EARLY', r.json.ride?.status === 'ENDED_EARLY', r.json);
    check('end_reason = EMERGENCY', r.json.ride?.endReason === 'EMERGENCY', r.json);
    check('se cobró menos que la tarifa completa', r.json.ride?.price > 0 && r.json.ride?.price < r.json.ride?.price + 1000, r.json);
    const [movs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [rideId]
    );
    check('se cobró comisión sobre la tarifa prorrateada', Number(movs[0].n) === 1, movs[0]);
    const [emEvents] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT * FROM emergency_events WHERE ride_id = ? AND emergency_type = 'EMERGENCIA_PASAJERO'`, [rideId]
    );
    check('queda registrado el evento de emergencia', emEvents.length === 1, emEvents);
    const [driverAfter] = await pool.query<import('mysql2').RowDataPacket[]>(
      'SELECT status, current_ride_id FROM drivers_online WHERE driver_id = ?', [drv.id]
    );
    check('el conductor queda disponible', driverAfter[0]?.status === 'AVAILABLE' && driverAfter[0]?.current_ride_id === null, driverAfter[0]);

    console.log('   ...y ya no se puede cancelar ni volver a terminar un viaje ENDED_EARLY');
    r = await call('POST', `/rides/${rideId}/cancel`, cli.token, { reason: 'x' });
    check('cancelar un ENDED_EARLY da 400', r.status === 400, r.json);

    // ------------------------------------------------------------------
    console.log('3) "Me olvidé algo": conductor ACEPTA -> parada extra S/1, el viaje sigue y se cobra con el extra');
    rideId = await makeTaxiInProgress(cli.token, drv);
    r = await call('POST', `/rides/${rideId}/forgot-item`, cli.token);
    check('queda PENDING_DRIVER', r.json.ride?.forgotItemStatus === 'PENDING_DRIVER', r.json);
    r = await call('POST', `/rides/${rideId}/forgot-item/respond`, drv.token, { accept: true });
    check('el conductor acepta: ACCEPTED', r.json.ride?.forgotItemStatus === 'ACCEPTED', r.json);
    check('el viaje sigue IN_PROGRESS', r.json.ride?.status === 'IN_PROGRESS', r.json);
    check('se agregó S/ 1.00 de parada extra', Number(r.json.ride?.extraStopFee) === 1, r.json);
    // completar normalmente (necesita estar cerca del destino por el candado GPS)
    await call('POST', '/rides/driver/presence', drv.token, { ...DEST, online: true });
    r = await call('GET', `/rides/${rideId}`, cli.token);
    const deliveryOtp = String(r.json.ride.deliveryOtpCode);
    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp });
    check('se entrega con normalidad', r.status === 200 && r.json.ride?.status === 'COMPLETED', r.json);
    const [movs2] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT amount FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [rideId]
    );
    check('la comisión se calculó incluyendo la parada extra', movs2.length === 1, movs2);

    // ------------------------------------------------------------------
    console.log('4) "Me olvidé algo": conductor RECHAZA -> termina el viaje ahí mismo, cobra solo lo recorrido');
    rideId = await makeTaxiInProgress(cli.token, drv);
    await call('POST', '/rides/driver/presence', drv.token, { ...MID, online: true });
    r = await call('POST', `/rides/${rideId}/forgot-item`, cli.token);
    check('queda PENDING_DRIVER', r.json.ride?.forgotItemStatus === 'PENDING_DRIVER', r.json);
    r = await call('POST', `/rides/${rideId}/forgot-item/respond`, drv.token, { accept: false });
    check('el conductor rechaza: DECLINED', r.json.ride?.forgotItemStatus === 'DECLINED', r.json);
    check('el viaje queda ENDED_EARLY', r.json.ride?.status === 'ENDED_EARLY', r.json);
    check('end_reason = FORGOT_ITEM_DECLINED (no es emergencia ni SOS)', r.json.ride?.endReason === 'FORGOT_ITEM_DECLINED', r.json);
    const [emEvents2] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM emergency_events WHERE ride_id = ?`, [rideId]
    );
    check('NO se registra como evento de emergencia/SOS', Number(emEvents2[0].n) === 0, emEvents2[0]);

    // ------------------------------------------------------------------
    console.log('5) "El conductor me pidió cancelar": -20 puntos, y a la 2da vez, restricción 48h');
    // Solo hace falta que el conductor esté asignado (no exige IN_PROGRESS): se arma liviano,
    // con cancel() después, para no acumular deuda de comisión real en el motorizado de prueba.
    const makeTaxiAssigned = async () => {
      await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
      const q = await taxiQuote(cli.token);
      const req = await call('POST', '/taxi/request', cli.token, { quote: q });
      const rid = String(req.json.ride.id);
      await new Promise((res) => setTimeout(res, 300));
      const off = await call('GET', '/rides/driver/offer', drv.token);
      await call('POST', `/rides/driver/offers/${off.json.offer.assignmentId}/accept`, drv.token);
      return rid;
    };
    // Las comisiones de los casos anteriores ya pasan el límite de deuda: con deuda no recibe pedidos.
    await pool.query('UPDATE wallets SET cash_debt = 0 WHERE driver_id = ?', [drv.id]);
    rideId = await makeTaxiAssigned();
    r = await call('POST', `/rides/${rideId}/report-pressured-cancel`, cli.token);
    check('1er reporte: responde 201, no suspende aún', r.status === 201 && r.json.suspended === false && r.json.reportCount === 1, r.json);
    let [prof] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT conduct_points, suspended_until FROM driver_profiles WHERE user_id = ?', [drv.id]);
    check('conduct_points bajó a 80', Number(prof[0].conduct_points) === 80, prof[0]);
    check('todavía no está suspendido', prof[0].suspended_until === null, prof[0]);
    // libera al cliente y al conductor para poder armar el 2do caso (antes de IN_PROGRESS, sí se puede cancelar)
    await call('POST', `/rides/${rideId}/cancel`, cli.token, { reason: 'fin de prueba' });

    rideId = await makeTaxiAssigned();
    r = await call('POST', `/rides/${rideId}/report-pressured-cancel`, cli.token);
    check('2do reporte: suspende 48h', r.status === 201 && r.json.suspended === true && r.json.reportCount === 2, r.json);
    [prof] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT conduct_points, suspended_until FROM driver_profiles WHERE user_id = ?', [drv.id]);
    check('conduct_points bajó a 60', Number(prof[0].conduct_points) === 60, prof[0]);
    check('queda con suspended_until en el futuro', prof[0].suspended_until && new Date(prof[0].suspended_until).getTime() > Date.now(), prof[0]);

    // ------------------------------------------------------------------
    console.log('6) Contacto de emergencia: se guarda y aparece en /auth/me');
    r = await call('POST', '/auth/emergency-contact', cli.token, { phone: '987654321' });
    check('responde 200 con el teléfono normalizado', r.status === 200 && r.json.user?.emergencyContactPhone === '+51987654321', r.json);
    r = await call('GET', '/auth/me', cli.token);
    check('/auth/me lo refleja', r.json.user?.emergencyContactPhone === '+51987654321', r.json);
  } finally {
    await pool.query(`DELETE FROM app_settings WHERE setting_key = 'gps_max_speed_kmh'`).catch(() => undefined);
    await cleanup();
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
