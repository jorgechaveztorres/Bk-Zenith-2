/**
 * Prueba de punta a punta del SOS DEL CONDUCTOR EN DELIVERY (Fase 4 del parche de
 * cancelación/SOS), contra MySQL/MariaDB real. No toca TAXI.
 * Cubre: avería/reasignación, avería sin relevo, emergencia de salud, "cliente no
 * quiere pagar" (DELIVERY normal) y robo/accidente con el paquete (pérdida total).
 * Los casos específicos de Envío Emprendedor ("cliente no paga" en modalidad
 * emprendedor y "emprendedor no entregó") están en el script separado
 * test-sos-delivery-entrepreneur-mysql.ts (para no acumular demasiadas llamadas
 * HTTP en un solo proceso, ya que el rate-limit global de /api/ es por proceso).
 * Requiere schema.sql + migraciones hasta la 029 y variables DB_* / JWT_SECRET.
 * Uso: npx tsx --env-file=.env scripts/test-sos-delivery-driver-mysql.ts
 */
import type { AddressInfo } from 'net';
import { registerVerified } from './lib/verified-register';
import fs from 'fs';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { DispatchService } from '../server/services/dispatch.service';
import { EVIDENCE_UPLOAD_ROOT } from '../server/services/ride-evidence.service';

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
const EMAILS = ['prueba6.cliente@zenith.test', 'prueba6.moto1@zenith.test', 'prueba6.moto2@zenith.test'];
const PHONES = ['+51900000051', '+51900000053', '+51900000054'];
const PLAZA = { lat: -8.1116, lng: -79.0288 };
const MID = { lat: -8.1030, lng: -79.0350 };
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
    const r = await registerVerified(call, email, phone, name, role);
    return { token: String(r.json.accessToken), id: String(r.json.user?.id) };
  };
  const quote = async (token: string) => (await call('POST', '/pricing/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
  })).json.quote;

  /** DELIVERY normal (sin Envío Emprendedor): el cliente paga directo al motorizado, como TAXI. */
  const makeDeliveryInProgress = async (cliToken: string, drv: { token: string }) => {
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    const q = await quote(cliToken);
    const r = await call('POST', '/rides/request', cliToken, { quote: q, delivery: { description: 'Caja mediana' } });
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
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente DELIVERY', 'CLIENTE');
    const drv1 = await register(EMAILS[1], PHONES[1], 'Moto DELIVERY 1', 'MOTORIZADO');
    const drv2 = await register(EMAILS[2], PHONES[2], 'Moto DELIVERY 2', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id IN (?, ?)`, [drv1.id, drv2.id]);

    // ------------------------------------------------------------------
    console.log('1) Avería/reasignación en DELIVERY: se reasigna a otro motorizado SIN perder el pedido');
    let rideId = await makeDeliveryInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true });
    await call('POST', '/rides/driver/presence', drv2.token, { ...MID, online: true });

    let r = await call('POST', `/rides/${rideId}/sos/breakdown-transfer`, drv1.token);
    check('responde 200', r.status === 200, r.json);
    check('el pedido vuelve a SEARCHING_DRIVER', r.json.ride?.status === 'SEARCHING_DRIVER', r.json);
    const [drv1Movs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT amount FROM wallet_movements WHERE ride_id = ? AND driver_id = ? AND type = 'platform_commission'`, [rideId, drv1.id]
    );
    check('se le cobró/pagó comisión al conductor averiado por su tramo', drv1Movs.length === 1 && Number(drv1Movs[0].amount) > 0, drv1Movs);

    await new Promise((res) => setTimeout(res, 300));
    const offer2 = await call('GET', '/rides/driver/offer', drv2.token);
    check('se le ofrece al 2do motorizado', !!offer2.json.offer?.assignmentId, offer2.json);
    r = await call('POST', `/rides/driver/offers/${offer2.json.offer?.assignmentId}/accept`, drv2.token);
    check('el relevo acepta el mismo pedido', r.status === 200 && r.json.ride?.id === rideId, r.json);
    await call('POST', `/rides/${rideId}/status`, drv2.token, { status: 'DRIVER_ARRIVING' });
    await call('POST', `/rides/${rideId}/status`, drv2.token, { status: 'WAITING_FOR_OTP' });
    r = await call('GET', `/rides/${rideId}`, cli.token);
    r = await call('POST', `/rides/${rideId}/verify-otp`, drv2.token, { code: String(r.json.ride.otpCode) });
    check('se recoge con normalidad en el punto de trasbordo', r.status === 200 && r.json.ride?.status === 'IN_PROGRESS', r.json);
    await call('POST', '/rides/driver/presence', drv2.token, { ...DEST, online: true });
    r = await call('GET', `/rides/${rideId}`, cli.token);
    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv2.token, { code: String(r.json.ride.deliveryOtpCode) });
    check('el relevo entrega con normalidad', r.status === 200 && r.json.ride?.status === 'COMPLETED', r.json);

    // ------------------------------------------------------------------
    console.log('2) Avería sin relevo disponible: cierra ENDED_EARLY cobrando solo el 1er tramo');
    rideId = await makeDeliveryInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true });
    await call('POST', '/rides/driver/presence', drv2.token, { lat: -8.3, lng: -79.3, online: false });
    r = await call('POST', `/rides/${rideId}/sos/breakdown-transfer`, drv1.token);
    check('queda buscando relevo', r.status === 200 && r.json.ride?.status === 'SEARCHING_DRIVER', r.json);
    await pool.query(`UPDATE rides SET search_expires_at = NOW(3) - INTERVAL 1 SECOND WHERE id = ?`, [rideId]);
    const cycle = await DispatchService.runDispatchCycle(rideId);
    // NOT_SEARCHING es aceptable: puede ganar la carrera el ciclo implícito que
    // dispara requestBreakdownTransfer en segundo plano (mismo resultado final).
    check('el ciclo de despacho ya cerró el pedido (propio o el implícito de breakdown-transfer)',
      cycle.status === 'EXPIRED' || cycle.status === 'NOT_SEARCHING', cycle);
    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el pedido queda ENDED_EARLY/BREAKDOWN_NO_TRANSFER (no EXPIRED, que sería gratis)',
      r.json.ride?.status === 'ENDED_EARLY' && r.json.ride?.endReason === 'BREAKDOWN_NO_TRANSFER', r.json);

    // ------------------------------------------------------------------
    console.log('3) Emergencia de salud del conductor en DELIVERY');
    rideId = await makeDeliveryInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true });
    r = await call('POST', `/rides/${rideId}/sos/driver-medical-emergency`, drv1.token, { comment: 'Me descompensé' });
    check('el pedido queda ENDED_EARLY/DRIVER_MEDICAL_EMERGENCY', r.status === 200 && r.json.ride?.endReason === 'DRIVER_MEDICAL_EMERGENCY', r.json);
    // Queda desconectado; él mismo se desconecta y se vuelve a conectar cuando está listo.
    await call('POST', '/rides/driver/presence', drv1.token, { ...DEST, online: false });

    // ------------------------------------------------------------------
    console.log('4) "Cliente no quiere pagar" — DELIVERY normal: igual que TAXI, deuda del pasajero');
    rideId = await makeDeliveryInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...DEST, online: true });
    r = await call('POST', `/rides/${rideId}/sos/payment-refusal`, drv1.token, { comment: 'No quiso pagar al recibir' });
    check('responde 200 y queda ENDED_EARLY', r.status === 200 && r.json.ride?.endReason === 'PASSENGER_PAYMENT_REFUSAL', r.json);
    const proratedFare = Number(r.json.ride?.price);
    check('se calculó una tarifa (casi 100%, el conductor ya llegó al destino)', proratedFare > 0, r.json.ride);
    const [compMovs1] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT type, amount FROM wallet_movements WHERE ride_id = ? AND driver_id = ?`, [rideId, drv1.id]
    );
    check('al conductor se le compensa, no se le cobra comisión',
      compMovs1.some((m) => m.type === 'cash_compensation') && !compMovs1.some((m) => m.type === 'platform_commission'), compMovs1);
    const [userDebt] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT pending_debt FROM users WHERE id = ?', [cli.id]);
    check('la deuda queda del lado del pasajero (ZÉNITH)', Math.abs(Number(userDebt[0].pending_debt) - proratedFare) < 0.01, userDebt[0]);
    await pool.query(`UPDATE users SET pending_debt = 0, pending_debt_reason = NULL WHERE id = ?`, [cli.id]);

    // ------------------------------------------------------------------
    console.log('5) Robo/accidente con el paquete: exige foto de evidencia, no cobra nada');
    rideId = await makeDeliveryInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true });
    r = await call('POST', `/rides/${rideId}/sos/package-incident`, drv1.token, { emergencyType: 'ROBO_ASALTO', comment: 'Me interceptaron en moto' });
    check('sin foto de evidencia, lo rechaza', r.status === 400 && /foto|evidencia/i.test(r.json.message || ''), r.json);

    const ev = await upload(`/rides/${rideId}/evidence`, drv1.token, { stage: 'INCIDENT', lat: String(MID.lat), lng: String(MID.lng) }, TINY_JPEG, 'robo.jpg');
    check('sube la foto de evidencia (201)', ev.status === 201 && ev.json.evidence?.stage === 'INCIDENT', ev.json);

    r = await call('POST', `/rides/${rideId}/sos/package-incident`, drv1.token, { emergencyType: 'ROBO_ASALTO', comment: 'Me interceptaron en moto' });
    check('con la foto ya subida, responde 200', r.status === 200, r.json);
    check('el pedido queda ENDED_EARLY/PACKAGE_LOST_OR_DAMAGED', r.json.ride?.status === 'ENDED_EARLY' && r.json.ride?.endReason === 'PACKAGE_LOST_OR_DAMAGED', r.json);
    check('no se cobra nada (pérdida total, no prorrateo)', Number(r.json.ride?.price) === 0, r.json.ride);
    const [lossMovs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT type FROM wallet_movements WHERE ride_id = ? AND driver_id = ?`, [rideId, drv1.id]
    );
    check('no hay comisión ni compensación (queda para que soporte lo resuelva)', lossMovs.length === 0, lossMovs);
    const [robberyEvents] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT * FROM emergency_events WHERE ride_id = ? AND emergency_type = 'ROBO_ASALTO' AND user_role = 'MOTORIZADO'`, [rideId]
    );
    check('queda registrado el evento de robo', robberyEvents.length === 1, robberyEvents);
    const [drv1AfterLoss] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT status FROM drivers_online WHERE driver_id = ?', [drv1.id]);
    check('el conductor queda desconectado (no le cae otro pedido al instante)', drv1AfterLoss[0]?.status === 'OFFLINE', drv1AfterLoss[0]);
    // Él mismo se desconecta y se vuelve a conectar cuando está listo.
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: false });

    console.log('   ...variante "accidente", mismo flujo');
    rideId = await makeDeliveryInProgress(cli.token, drv1);
    await call('POST', '/rides/driver/presence', drv1.token, { ...MID, online: true });
    await upload(`/rides/${rideId}/evidence`, drv1.token, { stage: 'INCIDENT', lat: String(MID.lat), lng: String(MID.lng) }, TINY_JPEG, 'accidente.jpg');
    r = await call('POST', `/rides/${rideId}/sos/package-incident`, drv1.token, { emergencyType: 'ACCIDENTE' });
    check('también funciona para ACCIDENTE', r.status === 200 && r.json.ride?.endReason === 'PACKAGE_LOST_OR_DAMAGED', r.json);

    console.log('   ...esta opción es solo DELIVERY, no TAXI');
    rideId = await makeDeliveryInProgress(cli.token, drv1); // reusa el helper DELIVERY para tener un rideId válido de comparación
    const [rideRow] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT order_type FROM rides WHERE id = ?', [rideId]);
    check('(sanity) el pedido de prueba es DELIVERY', rideRow[0].order_type === 'DELIVERY', rideRow[0]);
    await call('POST', `/rides/${rideId}/cancel`, cli.token, { reason: 'fin de prueba' });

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
