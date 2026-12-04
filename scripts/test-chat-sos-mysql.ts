/**
 * Prueba de punta a punta del MÓDULO 3: chat + SOS operados desde MySQL, contra
 * MariaDB real. Cubre: mensajes visibles para soporte, SOS visible para soporte,
 * registro de ubicación, autorización por pedido/rol, resolución admin, prevención
 * de duplicados (idempotencia), protección de datos (nadie ajeno puede leer/escribir)
 * y que el chat siga funcionando en su ventana normal.
 * Requiere: database/schema.sql + todas las migraciones (incluida 012_support_chat_sos.sql)
 * y las variables DB_*, JWT_SECRET, OTP_SECRET (o sus *_FILE).
 * Uso: npx tsx scripts/test-chat-sos-mysql.ts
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

const EMAILS = ['prueba4.cliente@zenith.test', 'prueba4.moto@zenith.test', 'prueba4.ajeno@zenith.test', 'prueba4.admin@zenith.test', 'prueba4.cliente2@zenith.test'];
const PHONES = ['+51900000031', '+51900000032', '+51900000033', '+51900000034', '+51900000035'];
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
      await pool.query(`DELETE FROM chat_messages WHERE ride_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM emergency_events WHERE ride_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM cancellation_requests WHERE ride_id IN (${rp})`, rIds);
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements']) {
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      }
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    await pool.query(`DELETE FROM emergency_events WHERE user_id IN (${ph})`, ids);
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
    await call('POST', '/auth/register/start', undefined, { email });
    const r = await call('POST', '/auth/register/verify', undefined, { email, phone, code: inbox.get(email), password: 'clave123', fullName: name, role });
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

  try {
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente M3', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Moto M3', 'MOTORIZADO');
    const ajeno = await register(EMAILS[2], PHONES[2], 'Ajeno M3', 'CLIENTE');
    const adminUser = await register(EMAILS[3], PHONES[3], 'Admin M3', 'CLIENTE');
    const cli2 = await register(EMAILS[4], PHONES[4], 'Cliente M3-2', 'CLIENTE');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id = ?`, [drv.id]);
    await pool.query(`UPDATE users SET is_admin = 1 WHERE id = ?`, [adminUser.id]);
    const admin = await login(EMAILS[3]);

    // ------------------------------------------------------------------
    console.log('0) Pedido asignado (chat/SOS requieren contraparte)');
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    const q = await quote(cli.token);
    let r = await call('POST', '/rides/request', cli.token, { quote: q });
    const rideId = String(r.json.ride.id);
    const pickupOtp = String(r.json.otpCode);
    await new Promise((res) => setTimeout(res, 300));
    const offer = await call('GET', '/rides/driver/offer', drv.token);
    await call('POST', `/rides/driver/offers/${offer.json.offer.assignmentId}/accept`, drv.token);

    // ------------------------------------------------------------------
    console.log('1) Autorización del chat: antes de asignación ya hay driver_id, pero un tercero no puede entrar');
    r = await call('POST', `/rides/${rideId}/chat/messages`, ajeno.token, { message: 'hola, soy un tercero' });
    check('un tercero ajeno al pedido no puede escribir en el chat (403)', r.status === 403, r.json);
    r = await call('GET', `/rides/${rideId}/chat/messages`, ajeno.token);
    check('un tercero ajeno al pedido no puede leer el chat (403)', r.status === 403, r.json);

    console.log('2) El chat funciona normalmente entre cliente y motorizado (DRIVER_ASSIGNED)');
    r = await call('POST', `/rides/${rideId}/chat/messages`, cli.token, { message: 'Hola, ¿cuánto demoras?' });
    check('el cliente envía un mensaje (201)', r.status === 201, r.json);
    check('el mensaje trae el rol correcto', r.json.message?.senderRole === 'SOLICITANTE', r.json);
    r = await call('POST', `/rides/${rideId}/chat/messages`, drv.token, { message: 'Llego en 5 minutos' });
    check('el motorizado responde (201)', r.status === 201, r.json);
    r = await call('GET', `/rides/${rideId}/chat/messages`, cli.token);
    check('el cliente ve ambos mensajes en orden', r.status === 200 && r.json.messages?.length === 2
      && r.json.messages[0].message === 'Hola, ¿cuánto demoras?' && r.json.messages[1].message === 'Llego en 5 minutos', r.json);
    check('el chat sigue abierto (canSend) en este estado', r.json.canSend === true, r.json);

    // ------------------------------------------------------------------
    console.log('3) Mensajes visibles para soporte (vía panel admin, sin ser parte del pedido)');
    r = await call('GET', `/admin/rides/${rideId}/chat-messages`, admin.token);
    check('soporte puede leer el chat del pedido', r.status === 200 && r.json.messages?.length === 2, r.json);
    r = await call('GET', `/admin/rides/${rideId}/chat-messages`, cli.token);
    check('un cliente no-admin no puede usar la ruta de soporte (403)', r.status === 403, r.json);

    // ------------------------------------------------------------------
    console.log('4) Prevención de duplicados (idempotencia) en el chat ante reintentos');
    const idemKey = 'test-chat-idem-key-1';
    const m1 = await call('POST', `/rides/${rideId}/chat/messages`, cli.token, { message: 'reintento de red', idempotencyKey: idemKey });
    const m2 = await call('POST', `/rides/${rideId}/chat/messages`, cli.token, { message: 'reintento de red', idempotencyKey: idemKey });
    check('el reintento con la misma clave responde 201 igual (idempotente)', m1.status === 201 && m2.status === 201, { m1: m1.status, m2: m2.status });
    check('el reintento devuelve el mismo mensaje, no uno nuevo', m1.json.message?.id === m2.json.message?.id, { a: m1.json.message?.id, b: m2.json.message?.id });
    r = await call('GET', `/rides/${rideId}/chat/messages`, cli.token);
    check('no se duplicó el mensaje en la tabla (sigue habiendo solo uno más)', r.json.messages?.length === 3, r.json.messages?.length);

    // ------------------------------------------------------------------
    console.log('5) Registro de SOS: ubicación, tipo, pedido y usuario');
    r = await call('POST', '/rides/sos', drv.token, {
      rideId, emergencyType: 'AVERIA_VEHICULO', lat: -8.1100, lng: -79.0300, comment: 'Se pinchó la llanta',
    });
    check('el SOS se registra (201)', r.status === 201, r.json);
    const sosId = String(r.json.event?.id);
    check('registra pedido, usuario, tipo, ubicación y fecha', r.json.event?.rideId === rideId
      && r.json.event?.userId === drv.id && r.json.event?.emergencyType === 'AVERIA_VEHICULO'
      && r.json.event?.lat === -8.11 && r.json.event?.lng === -79.03 && !!r.json.event?.createdAt, r.json);
    check('el rol se infiere correctamente (motorizado)', r.json.event?.userRole === 'MOTORIZADO', r.json);

    console.log('   ...un tercero no puede reportar SOS sobre un pedido ajeno');
    r = await call('POST', '/rides/sos', ajeno.token, { rideId, emergencyType: 'OTRO', lat: -8.11, lng: -79.03 });
    check('un tercero no puede reportar SOS de un pedido que no es suyo (403)', r.status === 403, r.json);

    console.log('   ...SOS sin pedido (reporte general) también funciona');
    r = await call('POST', '/rides/sos', cli.token, { emergencyType: 'ACOSO', lat: -8.12, lng: -79.02, comment: 'reporte general' });
    check('un SOS sin rideId también se registra', r.status === 201 && r.json.event?.rideId === null, r.json);
    const sosGeneralId = String(r.json.event?.id);

    console.log('   ...tipo de emergencia inválido se rechaza');
    r = await call('POST', '/rides/sos', cli.token, { rideId, emergencyType: 'NO_EXISTE', lat: -8.11, lng: -79.03 });
    check('un tipo de emergencia fuera del catálogo se rechaza (400)', r.status === 400, r.json);

    // ------------------------------------------------------------------
    console.log('6) Prevención de duplicados (idempotencia) en SOS');
    const sosIdemKey = 'test-sos-idem-key-1';
    const s1 = await call('POST', '/rides/sos', cli.token, { rideId, emergencyType: 'ACOSO', lat: -8.11, lng: -79.03, idempotencyKey: sosIdemKey });
    const s2 = await call('POST', '/rides/sos', cli.token, { rideId, emergencyType: 'ACOSO', lat: -8.11, lng: -79.03, idempotencyKey: sosIdemKey });
    check('el reintento de un SOS con la misma clave no crea un segundo evento', s1.json.event?.id === s2.json.event?.id, { a: s1.json.event?.id, b: s2.json.event?.id });

    // ------------------------------------------------------------------
    console.log('7) SOS visible para soporte y protección de datos (nadie más lo ve)');
    r = await call('GET', '/admin/sos-events?status=PENDING', admin.token);
    check('soporte ve los eventos pendientes, incluido el reportado', r.status === 200
      && r.json.events?.some((e: any) => e.id === sosId) && r.json.events?.some((e: any) => e.id === sosGeneralId), r.json);
    r = await call('GET', '/admin/sos-events', cli.token);
    check('un usuario no-admin no puede listar eventos SOS (403)', r.status === 403, r.json);
    r = await call('POST', `/admin/sos-events/${sosId}/resolve`, drv.token, { note: 'intento no autorizado' });
    check('un usuario no-admin no puede resolver un SOS (403)', r.status === 403, r.json);

    // ------------------------------------------------------------------
    console.log('8) Resolución administrativa');
    r = await call('POST', `/admin/sos-events/${sosId}/resolve`, admin.token, { note: 'Se envió asistencia vial, motorizado continuó el viaje' });
    check('soporte marca el SOS como atendido (200)', r.status === 200, r.json);
    check('queda resolved=true con nota y resolvedBy', r.json.event?.resolved === true
      && r.json.event?.resolutionNote === 'Se envió asistencia vial, motorizado continuó el viaje'
      && r.json.event?.resolvedBy === adminUser.id, r.json);
    r = await call('POST', `/admin/sos-events/${sosId}/resolve`, admin.token, { note: 'segunda vez' });
    check('un SOS ya atendido no se puede volver a resolver (409)', r.status === 409, r.json);

    const [auditRows] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT * FROM audit_logs WHERE target_id = ? AND action = 'SOS_EVENT_RESOLVED'`, [sosId]
    );
    check('la resolución queda en audit_logs (acción administrativa)', auditRows.length === 1, auditRows);
    const [opRows] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT action FROM operational_events WHERE ride_id = ? AND action IN ('SOS_AVERIA_VEHICULO','SOS_RESOLVED_BY_SUPPORT')`, [rideId]
    );
    check('quedan los eventos de ride (reporte + resolución) en operational_events', opRows.length === 2, opRows);

    // ------------------------------------------------------------------
    console.log('9) El chat sigue cerrándose fuera de su ventana (después de cancelar, con gracia de 30 min ya vencida simulada)');
    // cli sigue con `rideId` activo (DRIVER_ASSIGNED); se usa cli2 para no chocar con "un pedido activo a la vez".
    const q2 = await quote(cli2.token);
    r = await call('POST', '/rides/request', cli2.token, { quote: q2 });
    const rideId2 = String(r.json.ride.id);
    r = await call('POST', `/rides/${rideId2}/cancel`, cli2.token, { reason: 'ya no' });
    check('el pedido se cancela', r.json.ride?.status === 'CANCELLED', r.json);
    // Simula que ya pasaron los 30 min de gracia retrocediendo el reloj del registro.
    await pool.query(`UPDATE rides SET updated_at = NOW(3) - INTERVAL 40 MINUTE WHERE id = ?`, [rideId2]);
    r = await call('GET', `/rides/${rideId2}/chat/messages`, cli2.token);
    check('tras la ventana de gracia, el chat ya no deja enviar (canSend=false)', r.json.canSend === false, r.json);
    r = await call('POST', `/rides/${rideId2}/chat/messages`, cli2.token, { message: 'tarde' });
    check('intentar escribir fuera de la ventana se rechaza (400)', r.status === 400, r.json);

    console.log('   ...dentro de la ventana de gracia (recién cancelado) sí se puede, para coordinar un reclamo');
    const q3 = await quote(cli2.token);
    r = await call('POST', '/rides/request', cli2.token, { quote: q3 });
    const rideId3 = String(r.json.ride.id);
    await call('POST', `/rides/${rideId3}/cancel`, cli2.token, { reason: 'ya no 2' });
    r = await call('POST', `/rides/${rideId3}/chat/messages`, cli2.token, { message: 'quiero reclamar algo' });
    check('recién cancelado (dentro de los 30 min) sí se puede seguir escribiendo', r.status === 201, r.json);
    r = await call('GET', `/admin/rides/${rideId3}/chat-messages`, admin.token);
    check('soporte conserva acceso a ese chat para el reclamo', r.status === 200 && r.json.messages?.length === 1, r.json);

    // ------------------------------------------------------------------
    console.log('10) Regresión: PIN de recojo/entrega y flujo normal del pedido no se vieron afectados');
    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el pedido principal sigue con su PIN de recojo intacto', /^\d{4}$/.test(pickupOtp), { pickupOtp });
    r = await call('POST', `/rides/${rideId}/status`, drv.token, { status: 'DRIVER_ARRIVING' });
    check('el motorizado puede avanzar de estado con normalidad', r.status === 200 && r.json.ride?.status === 'DRIVER_ARRIVING', r.json);
    r = await call('POST', `/rides/${rideId}/status`, drv.token, { status: 'WAITING_FOR_OTP' });
    r = await call('POST', `/rides/${rideId}/verify-otp`, drv.token, { code: pickupOtp });
    check('el PIN de recojo se valida con normalidad (chat/SOS no interfirieron)', r.status === 200 && r.json.ride?.status === 'IN_PROGRESS', r.json);
    r = await call('GET', `/rides/${rideId}`, cli.token);
    const deliveryOtp = String(r.json.ride.deliveryOtpCode);
    check('el PIN de entrega sigue existiendo y es válido', /^\d{4}$/.test(deliveryOtp), { deliveryOtp });

    console.log('   ...cancelación post-recojo (Módulo 2) tampoco se vio afectada');
    r = await call('POST', `/rides/${rideId}/cancel`, cli.token, { reason: 'post-recojo' });
    check('cancelación directa post-recojo se sigue rechazando (400)', r.status === 400, r.json);
    r = await call('POST', `/rides/${rideId}/request-cancellation-review`, cli.token, { reason: 'motivo' });
    check('la solicitud de revisión de cancelación se sigue creando con normalidad (201)', r.status === 201, r.json);

    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp });
    check('la entrega se completa con normalidad', r.status === 200 && r.json.ride?.status === 'COMPLETED', r.json);
    const [movs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [rideId]
    );
    check('la comisión se cobró una sola vez (wallet no afectado por chat/SOS)', Number(movs[0].n) === 1, movs[0]);
  } finally {
    await cleanup();
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
