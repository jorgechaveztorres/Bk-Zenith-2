/**
 * Prueba de punta a punta del MÓDULO 4: espera de 10 min en el recojo + escalamiento
 * a soporte, contra MariaDB real. Cubre: inicio del temporizador, persistencia
 * (reloj del servidor, no del dispositivo), vencimiento, escalamiento único (ni
 * duplicados ni reinicio por reconsulta/"reconexión"), concurrencia, autorización
 * y que el pedido NUNCA se cancele solo.
 * Requiere: database/schema.sql + todas las migraciones (incluida 013_wait_escalation.sql)
 * y las variables DB_*, JWT_SECRET, OTP_SECRET (o sus *_FILE).
 * Uso: npx tsx scripts/test-wait-escalation-mysql.ts
 */
import type { AddressInfo } from 'net';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { WaitEscalationService } from '../server/services/wait-escalation.service';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 3.2, durationMinutes: 9 }));

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

const EMAILS = ['prueba5.cliente@zenith.test', 'prueba5.moto@zenith.test', 'prueba5.ajeno@zenith.test', 'prueba5.admin@zenith.test', 'prueba5.moto2@zenith.test', 'prueba5.cliente2@zenith.test', 'prueba5.cliente3@zenith.test', 'prueba5.moto3@zenith.test'];
const PHONES = ['+51900000041', '+51900000042', '+51900000043', '+51900000044', '+51900000045', '+51900000046', '+51900000047', '+51900000048'];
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
      await pool.query(`DELETE FROM wait_escalations WHERE ride_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM chat_messages WHERE ride_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM emergency_events WHERE ride_id IN (${rp})`, rIds);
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
  // Umbral corto para poder probar el vencimiento real sin esperar 10 min de verdad.
  await pool.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES ('customer_wait_escalation_minutes','10')
                     ON DUPLICATE KEY UPDATE setting_value = '10'`);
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
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente M4', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Moto M4', 'MOTORIZADO');
    const ajeno = await register(EMAILS[2], PHONES[2], 'Ajeno M4', 'CLIENTE');
    const adminUser = await register(EMAILS[3], PHONES[3], 'Admin M4', 'CLIENTE');
    const drv2 = await register(EMAILS[4], PHONES[4], 'Moto M4-2', 'MOTORIZADO');
    const cli2 = await register(EMAILS[5], PHONES[5], 'Cliente M4-2', 'CLIENTE');
    const cli3 = await register(EMAILS[6], PHONES[6], 'Cliente M4-3', 'CLIENTE');
    const drv3 = await register(EMAILS[7], PHONES[7], 'Moto M4-3', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id IN (?, ?, ?)`, [drv.id, drv2.id, drv3.id]);
    await pool.query(`UPDATE users SET is_admin = 1 WHERE id = ?`, [adminUser.id]);
    const admin = await login(EMAILS[3]);

    // Pedido llevado hasta WAITING_FOR_OTP (motorizado llegó al recojo).
    const bringToWaiting = async (cliToken: string, drvToken: string) => {
      await call('POST', '/rides/driver/presence', drvToken, { ...PLAZA, online: true });
      const q = await quote(cliToken);
      let r = await call('POST', '/rides/request', cliToken, { quote: q });
      const rideId = String(r.json.ride.id);
      await new Promise((res) => setTimeout(res, 300));
      const offer = await call('GET', '/rides/driver/offer', drvToken);
      await call('POST', `/rides/driver/offers/${offer.json.offer.assignmentId}/accept`, drvToken);
      await call('POST', `/rides/${rideId}/status`, drvToken, { status: 'DRIVER_ARRIVING' });
      await call('POST', `/rides/${rideId}/status`, drvToken, { status: 'WAITING_FOR_OTP' });
      return rideId;
    };

    // ------------------------------------------------------------------
    console.log('1) Inicio del temporizador: se registra la llegada y arranca la espera');
    const rideId = await bringToWaiting(cli.token, drv.token);
    let r = await call('GET', `/rides/${rideId}/wait-status`, cli.token);
    check('el cliente ve que está esperando, con minutos configurados y tiempo restante', r.status === 200
      && r.json.waiting === true && r.json.waitMinutes === 10 && typeof r.json.remainingSeconds === 'number'
      && r.json.remainingSeconds > 590 && r.json.escalated === false, r.json);
    check('queda registrada la hora de llegada (pickup_arrived_at)', !!r.json.arrivedAt, r.json);
    r = await call('GET', `/rides/${rideId}/wait-status`, drv.token);
    check('el motorizado ve el mismo tiempo restante', r.status === 200 && typeof r.json.remainingSeconds === 'number', r.json);

    // ------------------------------------------------------------------
    console.log('2) Persistencia: usa el reloj del SERVIDOR (no el del dispositivo) y no se reinicia con "reconexiones"');
    r = await call('GET', `/rides/${rideId}/wait-status`, cli.token);
    const first = r.json.remainingSeconds as number;
    await new Promise((res) => setTimeout(res, 1200));
    r = await call('GET', `/rides/${rideId}/wait-status`, cli.token); // simula una "reconexión": vuelve a consultar
    const second = r.json.remainingSeconds as number;
    check('el tiempo restante avanza con el reloj del servidor entre dos consultas (no se reinicia)', second < first, { first, second });
    r = await call('GET', `/rides/${rideId}/wait-status`, drv.token); // y otro reintento más, desde el motorizado
    check('una tercera consulta (otro "reintento") sigue sin reiniciar el conteo', (r.json.remainingSeconds as number) <= second, r.json);

    // ------------------------------------------------------------------
    console.log('3) Autorización: un tercero ajeno al pedido no puede ver el temporizador');
    r = await call('GET', `/rides/${rideId}/wait-status`, ajeno.token);
    check('un usuario ajeno al pedido no puede consultar la espera (403)', r.status === 403, r.json);

    // ------------------------------------------------------------------
    console.log('4) Vencimiento y escalamiento automático (simulando que pasaron los 10 min)');
    await pool.query(`UPDATE rides SET pickup_arrived_at = NOW(3) - INTERVAL 11 MINUTE WHERE id = ?`, [rideId]);
    r = await call('GET', `/rides/${rideId}/wait-status`, cli.token);
    check('tras vencer, remainingSeconds llega a 0', r.json.remainingSeconds === 0, r.json);
    check('queda marcado como escalado', r.json.escalated === true, r.json);

    const [escRows] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT * FROM wait_escalations WHERE ride_id = ?`, [rideId]
    );
    check('se creó exactamente un registro de escalamiento', escRows.length === 1, escRows);
    check('el escalamiento queda PENDING', escRows[0]?.status === 'PENDING', escRows[0]);

    const [opRows] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT action, actor_role FROM operational_events WHERE ride_id = ? AND action = 'WAIT_ESCALATED_TO_SUPPORT'`, [rideId]
    );
    check('queda el evento de auditoría del escalamiento (SYSTEM)', opRows.length === 1 && opRows[0].actor_role === 'SYSTEM', opRows);

    console.log('   ...no se duplica el escalamiento con consultas repetidas tras vencer (ni cliente ni motorizado)');
    await call('GET', `/rides/${rideId}/wait-status`, cli.token);
    await call('GET', `/rides/${rideId}/wait-status`, drv.token);
    await call('GET', `/rides/${rideId}/wait-status`, cli.token);
    const [escRows2] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM wait_escalations WHERE ride_id = ?`, [rideId]);
    check('sigue habiendo un solo escalamiento pese a varias consultas más', escRows2.length === 1, escRows2);

    // ------------------------------------------------------------------
    console.log('5) No cancelación automática ni sanción: el pedido sigue abierto y el motorizado sigue BUSY, no SUSPENDED');
    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el pedido sigue WAITING_FOR_OTP (nadie lo canceló solo)', r.json.ride?.status === 'WAITING_FOR_OTP', r.json);
    const [driverRow] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT status FROM drivers_online WHERE driver_id = ?`, [drv.id]
    );
    check('el motorizado sigue BUSY (sin sanción automática)', driverRow[0]?.status === 'BUSY', driverRow[0]);
    const [driverProfileRow] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT status FROM driver_profiles WHERE user_id = ?`, [drv.id]
    );
    check('el perfil del motorizado sigue APPROVED (sin sanción automática)', driverProfileRow[0]?.status === 'APPROVED', driverProfileRow[0]);

    console.log('   ...y chat/SOS siguen disponibles durante toda la espera');
    r = await call('POST', `/rides/${rideId}/chat/messages`, cli.token, { message: 'Disculpa la demora, ya salgo' });
    check('el chat sigue funcionando durante la espera', r.status === 201, r.json);
    r = await call('POST', '/rides/sos', drv.token, { rideId, emergencyType: 'PROBLEMA_CON_CLIENTE', lat: PLAZA.lat, lng: PLAZA.lng });
    check('el SOS sigue disponible durante la espera', r.status === 201, r.json);

    // ------------------------------------------------------------------
    console.log('6) Concurrencia: dos consultas simultáneas sobre un pedido recién vencido no crean dos escalamientos');
    const rideIdConc = await bringToWaiting(cli2.token, drv2.token);
    await pool.query(`UPDATE rides SET pickup_arrived_at = NOW(3) - INTERVAL 11 MINUTE WHERE id = ?`, [rideIdConc]);
    const [c1, c2] = await Promise.all([
      call('GET', `/rides/${rideIdConc}/wait-status`, cli2.token),
      call('GET', `/rides/${rideIdConc}/wait-status`, drv2.token),
    ]);
    check('ambas consultas concurrentes responden con escalated=true', c1.json.escalated === true && c2.json.escalated === true, { c1: c1.json, c2: c2.json });
    const [concRows] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM wait_escalations WHERE ride_id = ?`, [rideIdConc]);
    check('solo se creó un escalamiento pese a la concurrencia', concRows.length === 1, concRows);

    console.log('   ...el barrido periódico (sweep) tampoco duplica lo que ya consultaron los usuarios');
    const sweepCount = await WaitEscalationService.sweep();
    const [concRows2] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM wait_escalations WHERE ride_id = ?`, [rideIdConc]);
    check('el sweep no agrega un segundo escalamiento al mismo pedido', concRows2.length === 1, { sweepCount, rows: concRows2.length });

    console.log('   ...y el sweep SÍ escala un pedido vencido que nadie consultó todavía');
    const rideIdSweep = await bringToWaiting(cli3.token, drv3.token);
    await pool.query(`UPDATE rides SET pickup_arrived_at = NOW(3) - INTERVAL 11 MINUTE WHERE id = ?`, [rideIdSweep]);
    await WaitEscalationService.sweep();
    const [sweepRows] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id, status FROM wait_escalations WHERE ride_id = ?`, [rideIdSweep]);
    check('el sweep automático escaló el pedido sin que nadie lo consultara antes', sweepRows.length === 1 && sweepRows[0].status === 'PENDING', sweepRows);

    // ------------------------------------------------------------------
    console.log('7) Autorización y resolución administrativa');
    r = await call('GET', '/admin/wait-escalations?status=PENDING', cli.token);
    check('un usuario no-admin no puede listar escalamientos (403)', r.status === 403, r.json);
    const [escIdRow] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM wait_escalations WHERE ride_id = ?`, [rideId]);
    const escId = String(escIdRow[0].id);
    r = await call('POST', `/admin/wait-escalations/${escId}/resolve`, drv.token, { note: 'intento no autorizado' });
    check('un usuario no-admin no puede resolver un escalamiento (403)', r.status === 403, r.json);

    r = await call('GET', '/admin/wait-escalations?status=PENDING', admin.token);
    check('soporte ve los escalamientos pendientes, incluido el del pedido principal', r.status === 200
      && r.json.escalations?.some((e: any) => e.id === escId), r.json);

    r = await call('POST', `/admin/wait-escalations/${escId}/resolve`, admin.token, { note: 'Hablé con el cliente, seguía en camino; continúa el viaje' });
    check('soporte marca el escalamiento como atendido (200)', r.status === 200, r.json);
    check('queda RESOLVED con nota y resolvedBy', r.json.escalation?.status === 'RESOLVED'
      && r.json.escalation?.resolutionNote === 'Hablé con el cliente, seguía en camino; continúa el viaje', r.json);
    r = await call('POST', `/admin/wait-escalations/${escId}/resolve`, admin.token, { note: 'otra vez' });
    check('un escalamiento ya atendido no se puede volver a resolver (409)', r.status === 409, r.json);

    const [auditRows] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT * FROM audit_logs WHERE target_id = ? AND action = 'WAIT_ESCALATION_RESOLVED'`, [escId]
    );
    check('la resolución queda en audit_logs', auditRows.length === 1, auditRows);

    // ------------------------------------------------------------------
    console.log('8) El pedido original, tras todo esto, sigue pudiéndose completar con normalidad (sin cancelación automática)');
    r = await call('GET', `/rides/${rideId}`, cli.token);
    check('el pedido principal sigue WAITING_FOR_OTP, listo para que el cliente dé su código', r.json.ride?.status === 'WAITING_FOR_OTP', r.json);

    // ------------------------------------------------------------------
    console.log('9) Regresión: PIN de recojo/entrega, cancelación post-recojo y chat siguen intactos');
    const drvOffer = await call('GET', '/rides/driver/offer', drv.token); // ya no hay oferta pendiente en este punto, solo valida que no rompe
    const pickup = await call('GET', `/rides/${rideId}`, cli.token);
    const pickupOtp = String(pickup.json.ride.otpCode);
    r = await call('POST', `/rides/${rideId}/verify-otp`, drv.token, { code: pickupOtp });
    check('el PIN de recojo se valida con normalidad', r.status === 200 && r.json.ride?.status === 'IN_PROGRESS', r.json);
    r = await call('POST', `/rides/${rideId}/cancel`, cli.token, { reason: 'post-recojo' });
    check('cancelación directa post-recojo (Módulo 2) se sigue rechazando', r.status === 400, r.json);
    r = await call('GET', `/rides/${rideId}`, cli.token);
    const deliveryOtp = String(r.json.ride.deliveryOtpCode);
    r = await call('POST', `/rides/${rideId}/verify-delivery-otp`, drv.token, { code: deliveryOtp });
    check('el PIN de entrega se valida y el pedido se completa con normalidad', r.status === 200 && r.json.ride?.status === 'COMPLETED', r.json);
    const [movs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [rideId]
    );
    check('la comisión se cobró una sola vez (wallet no afectado por la espera/escalamiento)', Number(movs[0].n) === 1, movs[0]);
  } finally {
    await cleanup();
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
