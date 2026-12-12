/**
 * Prueba de punta a punta del CONTROL DE CANCELACIONES (Módulo 2), contra MySQL/MariaDB real.
 * Cubre: cancelación directa antes del recojo (sin cambios), rechazo de cancelación directa
 * después del recojo, registro de solicitud de soporte, resolución (CONTINUE/CANCEL/OTHER),
 * duplicados, usuarios no autorizados, concurrencia y que no haya efectos sobre wallet/comisiones.
 * Requiere: database/schema.sql + todas las migraciones (incluida 011_cancellation_requests.sql)
 * y las variables DB_*, JWT_SECRET, OTP_SECRET (o sus *_FILE).
 * Uso: npx tsx scripts/test-cancellation-mysql.ts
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

const EMAILS = ['prueba3.cliente@zenith.test', 'prueba3.moto@zenith.test', 'prueba3.moto2@zenith.test', 'prueba3.admin@zenith.test', 'prueba3.cliente2@zenith.test'];
const PHONES = ['+51900000021', '+51900000022', '+51900000023', '+51900000024', '+51900000025'];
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
      await pool.query(`DELETE FROM cancellation_requests WHERE ride_id IN (${rp})`, rIds);
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements']) {
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      }
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    await pool.query(`DELETE FROM audit_logs WHERE actor_id IN (${ph})`, ids);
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
    const r = await registerVerified(call, email, phone, name, role);
    return { token: String(r.json.accessToken), id: String(r.json.user?.id) };
  };
  const login = async (email: string) => {
    const r = await call('POST', '/auth/login', undefined, { email, password: 'clave123' });
    return { token: String(r.json.accessToken), id: String(r.json.user?.id) };
  };
  const quote = async (token: string) => (await call('POST', '/pricing/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
  })).json.quote;

  // Crea un pedido nuevo, asignado y recogido (IN_PROGRESS) listo para las pruebas de cancelación.
  const makeInProgressRide = async (cli: { token: string }, drv: { token: string; id: string }) => {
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
    return rideId;
  };

  // Esta prueba mueve al motorizado de un punto a otro al instante. El servidor rechaza esos saltos
  // (GPS falso), así que aquí se apaga ese freno solo mientras corre la prueba y se vuelve a prender al final.
  await pool.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES ('gps_max_speed_kmh', '1000000000')
    ON DUPLICATE KEY UPDATE setting_value = '1000000000'`);
  try {
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente C3', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Moto C3', 'MOTORIZADO');
    const otherDrv = await register(EMAILS[2], PHONES[2], 'Moto Ajeno C3', 'MOTORIZADO');
    const adminUser = await register(EMAILS[3], PHONES[3], 'Admin C3', 'CLIENTE');
    const cli2 = await register(EMAILS[4], PHONES[4], 'Cliente C3-2', 'CLIENTE');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id IN (?, ?)`, [drv.id, otherDrv.id]);
    await pool.query(`UPDATE users SET is_admin = 1 WHERE id = ?`, [adminUser.id]);
    const admin = await login(EMAILS[3]); // nuevo token para que lleve el claim adm=true

    // ------------------------------------------------------------------
    console.log('1) Cancelación directa ANTES del recojo: sigue funcionando igual (regla 1)');
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    let q = await quote(cli.token);
    let r = await call('POST', '/rides/request', cli.token, { quote: q });
    const earlyRideId = String(r.json.ride.id);
    r = await call('POST', `/rides/${earlyRideId}/cancel`, cli.token, { reason: 'Ya no lo necesito' });
    check('cancelación antes del recojo responde 200', r.status === 200, r.json);
    check('el pedido queda CANCELLED', r.json.ride?.status === 'CANCELLED', r.json);

    // ------------------------------------------------------------------
    console.log('2) Rechazo de cancelación DIRECTA después del recojo (regla 2)');
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    const rideId = await makeInProgressRide(cli, drv as any);
    r = await call('POST', `/rides/${rideId}/cancel`, cli.token, { reason: 'Me arrepentí' });
    check('cancelación directa post-recojo es rechazada con 400', r.status === 400, r.json);
    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el pedido sigue IN_PROGRESS (no se canceló)', r.json.ride?.status === 'IN_PROGRESS', r.json);

    // ------------------------------------------------------------------
    console.log('3) Registro de solicitud de soporte (regla 3 y 4)');
    r = await call('POST', `/rides/${rideId}/request-cancellation-review`, cli.token, { reason: 'El motorizado se perdió' });
    check('la solicitud se crea con 201', r.status === 201, r.json);
    const reqId = String(r.json.request?.id);
    check('status PENDING', r.json.request?.status === 'PENDING', r.json);
    check('registra solicitante, motivo, pedido y fecha', r.json.request?.requestedBy === cli.id
      && r.json.request?.reason === 'El motorizado se perdió'
      && r.json.request?.rideId === rideId
      && !!r.json.request?.createdAt, r.json);

    // ------------------------------------------------------------------
    console.log('4) Intentos de usuarios SIN autorización (regla: seguridad)');
    r = await call('POST', `/rides/${rideId}/request-cancellation-review`, otherDrv.token, { reason: 'intento ajeno' });
    check('un motorizado ajeno al pedido no puede solicitar revisión (403)', r.status === 403, r.json);
    r = await call('GET', '/admin/cancellation-requests', cli.token);
    check('un cliente no-admin no puede listar solicitudes (403)', r.status === 403, r.json);
    r = await call('POST', `/admin/cancellation-requests/${reqId}/resolve`, drv.token, { resolution: 'CONTINUE' });
    check('un motorizado no puede resolver solicitudes (403)', r.status === 403, r.json);

    // ------------------------------------------------------------------
    console.log('5) Solicitudes DUPLICADAS (regla 7)');
    r = await call('POST', `/rides/${rideId}/request-cancellation-review`, drv.token, { reason: 'yo también quiero cancelar' });
    check('una segunda solicitud (de la otra parte) mientras hay una PENDING es rechazada (409)', r.status === 409, r.json);

    console.log('6) Protección contra concurrencia (regla 7): dos solicitudes simultáneas sobre un pedido nuevo');
    // Usa cli2/otherDrv: cli y drv siguen ocupados con `rideId` (su solicitud aún no ha sido resuelta por soporte).
    await call('POST', '/rides/driver/presence', otherDrv.token, { ...PLAZA, online: true });
    const concRideId = await makeInProgressRide(cli2, otherDrv as any);
    const [c1, c2] = await Promise.all([
      call('POST', `/rides/${concRideId}/request-cancellation-review`, cli2.token, { reason: 'concurrente A' }),
      call('POST', `/rides/${concRideId}/request-cancellation-review`, otherDrv.token, { reason: 'concurrente B' }),
    ]);
    const createdCount = [c1, c2].filter((x) => x.status === 201).length;
    check('de dos solicitudes simultáneas, solo una se crea', createdCount === 1, { c1: c1.status, c2: c2.status });
    const [pendingRows] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM cancellation_requests WHERE ride_id = ? AND status = 'PENDING'`, [concRideId]
    );
    check('nunca queda más de una solicitud PENDING para el mismo pedido', Number(pendingRows[0].n) === 1, pendingRows[0]);
    // limpiar esa solicitud para no interferir con las pruebas de resolución de abajo
    await pool.query(`UPDATE cancellation_requests SET status = 'RESOLVED_OTHER' WHERE ride_id = ?`, [concRideId]);

    // ------------------------------------------------------------------
    console.log('7) Resolución por soporte: CONTINUE (regla 5 y 6)');
    r = await call('GET', '/admin/cancellation-requests?status=PENDING', admin.token);
    check('soporte puede consultar las solicitudes pendientes', r.status === 200 && Array.isArray(r.json.requests) && r.json.requests.some((x: any) => x.id === reqId), r.json);
    r = await call('POST', `/admin/cancellation-requests/${reqId}/resolve`, admin.token, { resolution: 'CONTINUE', note: 'Hablé con ambos, el pedido sigue' });
    check('resolución CONTINUE responde 200', r.status === 200, r.json);
    check('status RESOLVED_CONTINUE', r.json.request?.status === 'RESOLVED_CONTINUE', r.json);
    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el pedido sigue IN_PROGRESS tras CONTINUE (no se tocó la máquina de estados)', r.json.ride?.status === 'IN_PROGRESS', r.json);

    console.log('   ...y ahora sí se puede completar la entrega con normalidad (no quedó bloqueado)');
    r = await call('GET', `/rides/${rideId}`, cli.token);
    const deliveryOtp = String(r.json.ride.deliveryOtpCode);
    await call('POST', '/rides/driver/presence', drv.token, { ...DEST, online: true });
    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp });
    check('la entrega se completa normalmente tras un CONTINUE', r.status === 200 && r.json.ride?.status === 'COMPLETED', r.json);
    const [movsContinue] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [rideId]
    );
    check('la comisión se cobró normalmente (CONTINUE no afecta wallet/comisiones)', Number(movsContinue[0].n) === 1, movsContinue[0]);

    // ------------------------------------------------------------------
    console.log('8) Resolución por soporte: CANCEL (regla 6) y sin efectos en wallet/comisiones');
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    const cancelRideId = await makeInProgressRide(cli, drv as any);
    r = await call('POST', `/rides/${cancelRideId}/request-cancellation-review`, cli.token, { reason: 'El pedido llegó dañado' });
    const cancelReqId = String(r.json.request?.id);
    r = await call('POST', `/admin/cancellation-requests/${cancelReqId}/resolve`, admin.token, { resolution: 'CANCEL', note: 'Procede cancelar y reembolsar' });
    check('resolución CANCEL responde 200', r.status === 200, r.json);
    check('status RESOLVED_CANCELLED', r.json.request?.status === 'RESOLVED_CANCELLED', r.json);
    r = await call('GET', `/rides/${cancelRideId}`, cli.token);
    check('el pedido queda CANCELLED tras la resolución de soporte', r.json.ride?.status === 'CANCELLED', r.json);
    const [movsCancel] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [cancelRideId]
    );
    check('NO se cobra comisión en un pedido cancelado por soporte', Number(movsCancel[0].n) === 0, movsCancel[0]);
    const [driverAfterCancel] = await pool.query<import('mysql2').RowDataPacket[]>(
      'SELECT status, current_ride_id FROM drivers_online WHERE driver_id = ?', [drv.id]
    );
    check('el motorizado queda disponible y sin pedido activo tras la cancelación por soporte', driverAfterCancel[0]?.status === 'AVAILABLE' && driverAfterCancel[0]?.current_ride_id === null, driverAfterCancel[0]);

    console.log('   ...resolver dos veces la misma solicitud no es posible (ya resuelta)');
    r = await call('POST', `/admin/cancellation-requests/${cancelReqId}/resolve`, admin.token, { resolution: 'OTHER' });
    check('una solicitud ya resuelta no se puede volver a resolver (409)', r.status === 409, r.json);

    // ------------------------------------------------------------------
    console.log('9) Auditoría: la resolución queda en audit_logs (admin) y en operational_events (ride)');
    const [auditRows] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT * FROM audit_logs WHERE target_id = ? AND action = 'CANCELLATION_REQUEST_RESOLVED'`, [cancelReqId]
    );
    check('queda registrada la decisión en audit_logs', auditRows.length === 1, auditRows);
    const [opRows] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT action FROM operational_events WHERE ride_id = ? AND action IN ('CANCELLATION_REVIEW_REQUESTED','CANCELLATION_REVIEW_RESOLVED','RIDE_CANCELLED_BY_SUPPORT')`, [cancelRideId]
    );
    check('quedan registrados los 3 eventos de ride (solicitud, resolución, cancelación) en operational_events', opRows.length === 3, opRows);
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
