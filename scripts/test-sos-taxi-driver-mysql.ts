/**
 * Prueba de punta a punta del SOS DEL CONDUCTOR EN TAXI (Fase 3 del parche de
 * cancelación/SOS), contra MySQL/MariaDB real. No toca DELIVERY.
 * Requiere schema.sql + migraciones hasta la 029 y variables DB_* / JWT_SECRET.
 * Uso: npx tsx --env-file=.env scripts/test-sos-taxi-driver-mysql.ts
 */
import type { AddressInfo } from 'net';
import { registerVerified } from './lib/verified-register';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { DispatchService } from '../server/services/dispatch.service';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 3.2, durationMinutes: 9 }));

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

const EMAILS = ['prueba5.cliente@zenith.test', 'prueba5.auto1@zenith.test', 'prueba5.auto2@zenith.test'];
const PHONES = ['+51900000041', '+51900000042', '+51900000043'];
const PLAZA = { lat: -8.1116, lng: -79.0288 };
const MID = { lat: -8.1030, lng: -79.0350 }; // a mitad de camino aprox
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
    const [rides] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT id FROM rides WHERE passenger_id IN (${ph}) OR driver_id IN (${ph}) OR transfer_leg1_driver_id IN (${ph})`, [...ids, ...ids, ...ids]
    );
    const rIds = rides.map((r) => r.id as string);
    if (rIds.length) {
      const rp = rIds.map(() => '?').join(',');
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements', 'emergency_events', 'driver_pressured_cancel_reports', 'driver_payment_refusal_reports', 'chat_messages']) {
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
    await pool.query(`DELETE FROM driver_payment_refusal_reports WHERE driver_id IN (${ph})`, ids);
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
  const approveTaxiDriver = async (driverId: string) => {
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'AUTO', reviewed_at = NOW(3) WHERE user_id = ?`, [driverId]);
    const farFuture = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
    await pool.query(
      `INSERT INTO driver_taxi_checklist
         (user_id, dni_number, dni_photo_path, license_category, soat_expiry, soat_photo_path,
          technical_review_expiry, technical_review_photo_path, tuc_number, tuc_photo_path,
          vehicle_front_photo_path, vehicle_side_photo_path, vehicle_plate_photo_path, face_photo_path, submitted_at)
       VALUES (?, ?, 'x', 'A-IIA', ?, 'x', ?, 'x', ?, 'x', 'x', 'x', 'x', 'x', NOW(3))`,
      [driverId, `DNI-${driverId.slice(0, 6)}`, farFuture, farFuture, `TUC-${driverId.slice(0, 6)}`]
    );
  };
  const taxiQuote = async (token: string) => (await call('POST', '/taxi/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
  })).json.quote;

  const makeTaxiInProgress = async (cliToken: string, drv: { token: string }) => {
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    const q = await taxiQuote(cliToken);
    const r = await call('POST', '/taxi/request', cliToken, { quote: q });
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
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente SOS Conductor', 'CLIENTE');
    const drv1 = await register(EMAILS[1], PHONES[1], 'Taxista Averiado', 'MOTORIZADO');
    const drv2 = await register(EMAILS[2], PHONES[2], 'Taxista Relevo', 'MOTORIZADO');
    await approveTaxiDriver(drv1.id);
    await approveTaxiDriver(drv2.id);

    // ------------------------------------------------------------------
    console.log('1) Avería/trasbordo: se reasigna a otro motorizado SIN que el pasajero pierda el pedido');
    let rideId = await makeTaxiInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true }); // a mitad de camino cuando se avería
    await call('POST', '/rides/driver/presence', drv2.token, { ...MID, online: true }); // el relevo está cerca

    let r = await call('POST', `/rides/${rideId}/sos/breakdown-transfer`, drv1.token);
    check('responde 200', r.status === 200, r.json);
    check('el viaje vuelve a SEARCHING_DRIVER', r.json.ride?.status === 'SEARCHING_DRIVER', r.json);
    check('pausedReason = BREAKDOWN_TRANSFER', r.json.ride?.pausedReason === 'BREAKDOWN_TRANSFER', r.json);

    const [afterBreakdown] = await pool.query<import('mysql2').RowDataPacket[]>(
      'SELECT transfer_leg1_fare, transfer_base_km, driver_id FROM rides WHERE id = ?', [rideId]
    );
    const leg1Fare = Number(afterBreakdown[0].transfer_leg1_fare);
    check('se calculó una tarifa prorrateada para el 1er tramo', leg1Fare > 0, afterBreakdown[0]);
    check('el viaje ya no tiene conductor asignado', afterBreakdown[0].driver_id === null, afterBreakdown[0]);

    const [drv1Movs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT amount FROM wallet_movements WHERE ride_id = ? AND driver_id = ? AND type = 'platform_commission'`, [rideId, drv1.id]
    );
    check('se le pagó/cobró comisión al conductor averiado por su tramo', drv1Movs.length === 1 && Number(drv1Movs[0].amount) > 0, drv1Movs);

    const [drv1Online] = await pool.query<import('mysql2').RowDataPacket[]>(
      'SELECT status, current_ride_id FROM drivers_online WHERE driver_id = ?', [drv1.id]
    );
    check('el conductor averiado queda OFFLINE (no disponible)', drv1Online[0]?.status === 'OFFLINE' && drv1Online[0]?.current_ride_id === null, drv1Online[0]);

    await new Promise((res) => setTimeout(res, 300));
    const offer2 = await call('GET', '/rides/driver/offer', drv2.token);
    check('se le ofrece al 2do motorizado', !!offer2.json.offer?.assignmentId, offer2.json);
    r = await call('POST', `/rides/driver/offers/${offer2.json.offer?.assignmentId}/accept`, drv2.token);
    check('el relevo acepta y el pasajero no perdió el pedido (mismo rideId)', r.status === 200 && r.json.ride?.id === rideId, r.json);
    check('driver_id ahora es el del relevo', r.json.ride?.driverId === drv2.id, r.json);

    r = await call('POST', `/rides/${rideId}/status`, drv2.token, { status: 'DRIVER_ARRIVING' });
    check('el relevo puede avanzar a DRIVER_ARRIVING', r.status === 200, r.json);
    r = await call('POST', `/rides/${rideId}/status`, drv2.token, { status: 'WAITING_FOR_OTP' });
    check('el relevo puede marcar WAITING_FOR_OTP en el punto de trasbordo', r.status === 200, r.json);
    r = await call('GET', `/rides/${rideId}`, cli.token);
    const newPickupOtp = String(r.json.ride.otpCode);
    r = await call('POST', `/rides/${rideId}/verify-otp`, drv2.token, { code: newPickupOtp });
    check('se verifica el nuevo código de recojo en el punto de trasbordo', r.status === 200 && r.json.ride?.status === 'IN_PROGRESS', r.json);

    await call('POST', '/rides/driver/presence', drv2.token, { ...DEST, online: true });
    r = await call('GET', `/rides/${rideId}`, cli.token);
    const deliveryOtp = String(r.json.ride.deliveryOtpCode);
    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv2.token, { code: deliveryOtp });
    check('el relevo entrega con normalidad y el viaje se completa', r.status === 200 && r.json.ride?.status === 'COMPLETED', r.json);

    const [drv2Movs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT amount FROM wallet_movements WHERE ride_id = ? AND driver_id = ? AND type = 'platform_commission'`, [rideId, drv2.id]
    );
    check('también se le cobró comisión al relevo por su tramo', drv2Movs.length === 1, drv2Movs);

    // ------------------------------------------------------------------
    console.log('2) Avería/trasbordo sin nadie disponible: se cierra ENDED_EARLY cobrando solo lo del 1er tramo');
    rideId = await makeTaxiInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true });
    await call('POST', '/rides/driver/presence', drv2.token, { lat: -8.3, lng: -79.3, online: false }); // el relevo no disponible esta vez

    r = await call('POST', `/rides/${rideId}/sos/breakdown-transfer`, drv1.token);
    check('responde 200 y queda buscando', r.status === 200 && r.json.ride?.status === 'SEARCHING_DRIVER', r.json);
    const [leg1Row] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT transfer_leg1_fare FROM rides WHERE id = ?', [rideId]);
    const leg1Fare2 = Number(leg1Row[0].transfer_leg1_fare);

    // Simula que se venció el tiempo de búsqueda sin nadie disponible, y corre el ciclo de despacho
    // (el mismo que corre sólo cada pocos segundos en producción vía DispatchService.startSweeper).
    await pool.query(`UPDATE rides SET search_expires_at = NOW(3) - INTERVAL 1 SECOND WHERE id = ?`, [rideId]);
    const cycle = await DispatchService.runDispatchCycle(rideId);
    check('el ciclo de despacho detecta que venció la búsqueda', cycle.status === 'EXPIRED', cycle);

    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el viaje queda ENDED_EARLY (no EXPIRED, que sería gratis)', r.json.ride?.status === 'ENDED_EARLY', r.json);
    check('end_reason = BREAKDOWN_NO_TRANSFER', r.json.ride?.endReason === 'BREAKDOWN_NO_TRANSFER', r.json);
    check('se cobró exactamente lo del 1er tramo, nada más', Math.abs(Number(r.json.ride?.price) - leg1Fare2) < 0.01, { price: r.json.ride?.price, leg1Fare2 });

    // ------------------------------------------------------------------
    console.log('3) Emergencia de salud del conductor: termina el viaje donde esté, cobra solo lo recorrido');
    rideId = await makeTaxiInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true });
    r = await call('POST', `/rides/${rideId}/sos/driver-medical-emergency`, drv1.token, { comment: 'Me descompensé' });
    check('responde 200', r.status === 200, r.json);
    check('el viaje queda ENDED_EARLY', r.json.ride?.status === 'ENDED_EARLY', r.json);
    check('end_reason = DRIVER_MEDICAL_EMERGENCY', r.json.ride?.endReason === 'DRIVER_MEDICAL_EMERGENCY', r.json);
    const [medEvents] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT * FROM emergency_events WHERE ride_id = ? AND emergency_type = 'EMERGENCIA_MEDICA' AND user_role = 'MOTORIZADO'`, [rideId]
    );
    check('queda registrado el evento de emergencia del conductor', medEvents.length === 1, medEvents);
    const [drv1After] = await pool.query<import('mysql2').RowDataPacket[]>(
      'SELECT status FROM drivers_online WHERE driver_id = ?', [drv1.id]
    );
    check('el conductor queda desconectado (no le cae otro pedido al instante)', drv1After[0]?.status === 'OFFLINE', drv1After[0]);
    r = await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true });
    check('el GPS automático de su app no lo vuelve a poner libre', r.status === 409, r.json);
    // Él mismo se desconecta y se vuelve a conectar cuando está listo.
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: false });

    // ------------------------------------------------------------------
    console.log('4) "Pasajero no quiere pagar": termina el viaje, el conductor cobra igual, la deuda queda del pasajero');
    rideId = await makeTaxiInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true });
    r = await call('POST', `/rides/${rideId}/sos/payment-refusal`, drv1.token, { comment: 'Se bajó sin pagar' });
    check('responde 200', r.status === 200, r.json);
    check('el viaje queda ENDED_EARLY', r.json.ride?.status === 'ENDED_EARLY', r.json);
    check('end_reason = PASSENGER_PAYMENT_REFUSAL', r.json.ride?.endReason === 'PASSENGER_PAYMENT_REFUSAL', r.json);
    const proratedFare = Number(r.json.ride?.price);
    check('se calculó una tarifa prorrateada', proratedFare > 0, r.json.ride);

    const [compMovs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT type, amount FROM wallet_movements WHERE ride_id = ? AND driver_id = ?`, [rideId, drv1.id]
    );
    check('al conductor se le compensa (no se le cobra comisión sobre lo que no cobró)',
      compMovs.some((m) => m.type === 'cash_compensation' && Math.abs(Number(m.amount) - proratedFare) < 0.01)
      && !compMovs.some((m) => m.type === 'platform_commission'), compMovs);

    const [refusalReport] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT amount FROM driver_payment_refusal_reports WHERE ride_id = ? AND driver_id = ? AND passenger_id = ?`, [rideId, drv1.id, cli.id]
    );
    check('queda el reporte inmutable "no quiso pagar"', refusalReport.length === 1 && Math.abs(Number(refusalReport[0].amount) - proratedFare) < 0.01, refusalReport);

    const [userDebt] = await pool.query<import('mysql2').RowDataPacket[]>(
      'SELECT pending_debt, pending_debt_reason FROM users WHERE id = ?', [cli.id]
    );
    check('la deuda queda del lado del pasajero', Math.abs(Number(userDebt[0].pending_debt) - proratedFare) < 0.01 && !!userDebt[0].pending_debt_reason, userDebt[0]);

    console.log('   ...y el pasajero no puede pedir otro viaje hasta que soporte resuelva la deuda');
    const q2 = await taxiQuote(cli.token);
    r = await call('POST', '/taxi/request', cli.token, { quote: q2 });
    check('pedir otro viaje da 403 por deuda pendiente', r.status === 403, r.json);

    // Soporte resuelve la deuda. is_admin se marca directo en la BD (reusa drv2 como "admin" de
    // soporte solo para este endpoint) y se vuelve a loguear para que el token lleve el claim adm=true.
    await pool.query(`UPDATE users SET is_admin = 1 WHERE id = ?`, [drv2.id]);
    const adminLogin = await call('POST', '/auth/login', undefined, { email: EMAILS[2], password: 'clave123' });
    const adminToken = String(adminLogin.json.accessToken);
    r = await call('POST', `/admin/users/${cli.id}/resolve-debt`, adminToken, { note: 'Pagó en efectivo a soporte' });
    check('soporte puede marcar la deuda como resuelta', r.status === 200 && Number(r.json.user?.pendingDebt) === 0, r.json);

    const q3 = await taxiQuote(cli.token);
    r = await call('POST', '/taxi/request', cli.token, { quote: q3 });
    check('tras resolver la deuda, el pasajero sí puede pedir otro viaje', r.status === 201, r.json);
    await call('POST', `/rides/${r.json.ride.id}/cancel`, cli.token, { reason: 'fin de prueba' });

    console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  } finally {
    await pool.query(`DELETE FROM app_settings WHERE setting_key = 'gps_max_speed_kmh'`).catch(() => undefined);
    await cleanup();
    await closePool();
    server.close();
  }
  process.exit(failed > 0 ? 1 : 0);
};

main().catch((err) => { console.error(err); process.exit(1); });
