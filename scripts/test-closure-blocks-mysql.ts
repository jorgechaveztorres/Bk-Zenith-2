/**
 * ZÉNITH — CIERRE INTEGRAL: pruebas de los bloques A-E (evidencia fotográfica,
 * restricciones/sanciones, cambio de destino, disputas/apelaciones, tracking
 * y desvío de ruta), contra MariaDB real con todas las migraciones (hasta 017).
 * Uso: npx tsx scripts/test-closure-blocks-mysql.ts
 */
import type { AddressInfo } from 'net';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || '';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 3.2, durationMinutes: 9 }));

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 500)); }
};

const EMAILS = Array.from({ length: 18 }, (_, i) => `prueba6.u${i}@zenith.test`);
const PHONES = Array.from({ length: 18 }, (_, i) => `+519000001${String(i).padStart(2, '0')}`);
const PLAZA = { lat: -8.1116, lng: -79.0288 };
const DEST = { lat: -8.0950, lng: -79.0400 };
const FAR = { lat: -8.0500, lng: -78.9500 }; // bien lejos de la línea recojo->destino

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
      for (const t of ['route_deviation_alerts', 'destination_change_requests', 'wait_escalations', 'ride_evidence', 'chat_messages', 'emergency_events', 'cancellation_requests']) {
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      }
      const [disputes] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM disputes WHERE ride_id IN (${rp})`, rIds);
      const dIds = disputes.map((r) => r.id as string);
      if (dIds.length) {
        const dp = dIds.map(() => '?').join(',');
        await pool.query(`DELETE FROM dispute_appeals WHERE dispute_id IN (${dp})`, dIds);
        await pool.query(`DELETE FROM disputes WHERE id IN (${dp})`, dIds);
      }
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements']) {
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      }
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    await pool.query(`DELETE FROM driver_restrictions WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_safety_incidents WHERE driver_id IN (${ph}) OR reported_by IN (${ph})`, [...ids, ...ids]);
    await pool.query(`DELETE FROM audit_logs WHERE actor_id IN (${ph}) OR target_id IN (${ph})`, [...ids, ...ids]);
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
  await pool.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES ('new_driver_free_days','0') ON DUPLICATE KEY UPDATE setting_value='0'`);
  await pool.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES ('evidence_recommended_min_price','50') ON DUPLICATE KEY UPDATE setting_value='50'`);
  await pool.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES ('route_deviation_alert_km','1.0') ON DUPLICATE KEY UPDATE setting_value='1.0'`);
  clearSettingsCache();

  let server = createApp().listen(0);
  let base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  // El limitador de tasa general (100 req/15min por IP) es por instancia de la app;
  // entre bloques se reinicia el servidor para no agotarlo en una sola corrida larga.
  const rotateServer = async () => {
    await new Promise((res) => server.close(() => res(undefined)));
    server = createApp().listen(0);
    await new Promise((res) => server.once('listening', res));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  };
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as any };
  };
  const upload = async (path: string, token: string, fields: Record<string, string>, fileField: string, fileBytes: Buffer, filename: string, mime: string) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    form.set(fileField, new Blob([fileBytes], { type: mime }), filename);
    const r = await fetch(base + path, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form as any });
    return { status: r.status, json: (await r.json()) as any };
  };
  // Para no chocar con el rate-limiter de /auth/* (30 req/15min), los usuarios de
  // prueba se crean directamente en la base de datos (mismo esquema que completeRegistration)
  // y el JWT se firma localmente con el mismo secreto/claims que createSession.
  const register = async (email: string, phone: string, name: string, roleLabel: 'CLIENTE' | 'MOTORIZADO', isAdmin = false) => {
    const role = roleLabel === 'MOTORIZADO' ? 'driver' : 'passenger';
    const id = crypto.randomUUID();
    const passwordHash = await bcrypt.hash('clave123', 10);
    await pool.execute(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role, roles_enabled, active_role, email_verified, is_admin)
       VALUES (?, ?, ?, ?, ?, ?, JSON_ARRAY(?), ?, 1, ?)`,
      [id, name, email, phone, passwordHash, role, roleLabel, roleLabel, isAdmin ? 1 : 0]
    );
    if (role === 'driver') {
      await pool.execute('INSERT INTO driver_profiles (user_id) VALUES (?)', [id]);
      await pool.execute('INSERT INTO wallets (driver_id) VALUES (?)', [id]);
    }
    const token = jwt.sign({ sub: id, role, adm: isAdmin }, JWT_SECRET, { expiresIn: '1h', issuer: 'zenith' });
    return { token, id };
  };
  const quote = async (token: string, dest = DEST) => (await call('POST', '/pricing/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: dest.lat, destLng: dest.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
  })).json.quote;

  try {
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente A', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Moto A', 'MOTORIZADO');
    const ajeno = await register(EMAILS[2], PHONES[2], 'Ajeno', 'CLIENTE');
    const adminUser = await register(EMAILS[3], PHONES[3], 'Admin', 'CLIENTE', true);
    const supervisor = await register(EMAILS[4], PHONES[4], 'Supervisor', 'CLIENTE', true);
    const adminSuperior = await register(EMAILS[5], PHONES[5], 'AdminSuperior', 'CLIENTE', true);
    const cli2 = await register(EMAILS[6], PHONES[6], 'Cliente B', 'CLIENTE');
    const drv2 = await register(EMAILS[7], PHONES[7], 'Moto B', 'MOTORIZADO');
    const cli3 = await register(EMAILS[8], PHONES[8], 'Cliente C', 'CLIENTE');
    const drv3 = await register(EMAILS[9], PHONES[9], 'Moto C', 'MOTORIZADO');
    const cli4 = await register(EMAILS[10], PHONES[10], 'Cliente D', 'CLIENTE');
    const drv4 = await register(EMAILS[11], PHONES[11], 'Moto D', 'MOTORIZADO');
    const cli5 = await register(EMAILS[12], PHONES[12], 'Cliente E', 'CLIENTE');
    const drv5 = await register(EMAILS[13], PHONES[13], 'Moto E', 'MOTORIZADO');
    const cli6 = await register(EMAILS[14], PHONES[14], 'Cliente F', 'CLIENTE');
    const drv6 = await register(EMAILS[15], PHONES[15], 'Moto F', 'MOTORIZADO');
    const cli7 = await register(EMAILS[16], PHONES[16], 'Cliente G', 'CLIENTE');
    const drv7 = await register(EMAILS[17], PHONES[17], 'Moto G', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id IN (?, ?, ?, ?, ?, ?, ?)`, [drv.id, drv2.id, drv3.id, drv4.id, drv5.id, drv6.id, drv7.id]);
    const allDrivers = [drv, drv2, drv3, drv4, drv5, drv6, drv7];

    const bringToWaiting = async (cliToken: string, drvToken: string, dest = DEST) => {
      // Deja fuera de línea a cualquier otro motorizado ya usado, para que el despacho
      // no termine ofreciéndole el pedido a un motorizado libre distinto del esperado.
      for (const d of allDrivers) if (d.token !== drvToken) await call('POST', '/rides/driver/presence', d.token, { ...PLAZA, online: false });
      await call('POST', '/rides/driver/presence', drvToken, { ...PLAZA, online: true });
      const q = await quote(cliToken, dest);
      const r = await call('POST', '/rides/request', cliToken, { quote: q });
      const rideId = String(r.json.ride.id);
      let offer: { status: number; json: any } | undefined;
      for (let i = 0; i < 10; i++) {
        await new Promise((res) => setTimeout(res, 400));
        offer = await call('GET', '/rides/driver/offer', drvToken);
        if (offer.json?.offer) break;
      }
      await call('POST', `/rides/driver/offers/${offer!.json.offer.assignmentId}/accept`, drvToken);
      await call('POST', `/rides/${rideId}/status`, drvToken, { status: 'DRIVER_ARRIVING' });
      await call('POST', `/rides/${rideId}/status`, drvToken, { status: 'WAITING_FOR_OTP' });
      return rideId;
    };
    const bringToInProgress = async (cliToken: string, drvToken: string, driverId: string, dest = DEST) => {
      const rideId = await bringToWaiting(cliToken, drvToken, dest);
      const ride = await call('GET', `/rides/${rideId}`, cliToken);
      const otp = String(ride.json.ride.otpCode);
      await call('POST', `/rides/${rideId}/verify-otp`, drvToken, { code: otp });
      return rideId;
    };
    const bringToCompleted = async (cliToken: string, drvToken: string, dest = DEST) => {
      const rideId = await bringToInProgress(cliToken, drvToken, '', dest);
      const ride = await call('GET', `/rides/${rideId}`, cliToken);
      const dOtp = String(ride.json.ride.deliveryOtpCode);
      await call('POST', `/rides/${rideId}/verify-delivery-otp`, drvToken, { code: dOtp });
      return rideId;
    };

    // ===================================================================
    console.log('BLOQUE A — Evidencia fotográfica');
    const rideA = await bringToWaiting(cli.token, drv.token);
    let r = await call('GET', `/rides/${rideA}/evidence-recommended`, cli.token);
    check('umbral de "alto valor" calculado (pedido corto, probablemente no recomendado)', r.status === 200 && typeof r.json.recommended === 'boolean', r.json);

    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x01, 0x02, 0x03]);
    r = await upload(`/rides/${rideA}/evidence`, drv.token, { stage: 'PICKUP', lat: String(PLAZA.lat), lng: String(PLAZA.lng) }, 'photo', jpg, 'pickup.jpg', 'image/jpeg');
    check('el motorizado sube evidencia del recojo (201)', r.status === 201 && r.json.evidence?.stage === 'PICKUP', r.json);
    const evidenceId = String(r.json.evidence.id);

    r = await call('GET', `/rides/${rideA}/evidence`, cli.token);
    check('el cliente (parte del pedido) ve la evidencia', r.status === 200 && r.json.evidence.length === 1, r.json);
    r = await call('GET', `/rides/${rideA}/evidence`, ajeno.token);
    check('un tercero ajeno no puede ver la evidencia del pedido (403)', r.status === 403, r.json);
    r = await call('GET', `/rides/evidence/${evidenceId}/file`, ajeno.token);
    check('un tercero ajeno no puede descargar el archivo (403)', r.status === 403, r.json);
    const fileResp = await fetch(`${base}/rides/evidence/${evidenceId}/file`, { headers: { Authorization: `Bearer ${drv.token}` } });
    check('el motorizado que la subió sí puede verla', fileResp.status === 200, { status: fileResp.status });

    const [evRows] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT stage FROM ride_evidence WHERE id = ?', [evidenceId]);
    check('la evidencia quedó persistida con su etapa', evRows[0]?.stage === 'PICKUP', evRows[0]);

    // ===================================================================
    console.log('BLOQUE B — Restricciones y sanciones');
    r = await call('POST', '/driver-safety/incidents', cli.token, { driverId: drv.id, category: 'MANEJO_TEMERARIO', description: 'Freno brusco varias veces', rideId: rideA });
    check('el cliente denuncia al motorizado sobre su propio pedido (201)', r.status === 201, r.json);
    const incidentId = String(r.json.incident.id);

    r = await call('POST', '/driver-safety/incidents', ajeno.token, { driverId: drv.id, category: 'OTRO', description: 'No participé en ese pedido', rideId: rideA });
    check('un cliente ajeno al pedido no puede denunciar sobre él (403)', r.status === 403, r.json);

    r = await call('POST', `/driver-safety/incidents/${incidentId}/respond`, drv.token, { response: 'Frené por un perro que cruzó la pista.' });
    check('el motorizado ejerce su derecho de respuesta', r.status === 200 && r.json.incident?.status === 'UNDER_REVIEW', r.json);
    r = await call('POST', `/driver-safety/incidents/${incidentId}/respond`, drv.token, { response: 'otra vez' });
    check('no puede responder dos veces la misma denuncia (409)', r.status === 409, r.json);

    r = await call('POST', `/driver-safety/admin/incidents/${incidentId}/decide`, adminUser.token, {
      decision: 'CONFIRMED', note: 'Se confirma tras revisar GPS', action: { type: 'RESTRICTION', hours: 12 },
    });
    check('el admin confirma la denuncia y aplica una restricción de 12h', r.status === 200 && r.json.incident?.status === 'CONFIRMED', r.json);

    const [restRows] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT * FROM driver_restrictions WHERE driver_id = ?', [drv.id]);
    check('se creó la restricción ligada a la denuncia', restRows.length === 1 && restRows[0].incident_id === incidentId, restRows);
    const restrictionId = String(restRows[0].id);

    const [profRow] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT suspended_until > NOW(3) AS active FROM driver_profiles WHERE user_id = ?', [drv.id]);
    check('driver_profiles.suspended_until queda activo (esto ya excluye al motorizado del despacho, sin tocar dispatch.service.ts)', Number(profRow[0].active) === 1, profRow[0]);

    r = await call('POST', `/driver-safety/admin/restrictions/${restrictionId}/extend`, supervisor.token, { extraHours: 48, reason: 'Reincidencia, se extiende' });
    check('la extensión se recorta al tope total de 48h (12h + extra <= 48h)', r.status === 200, r.json);
    const [restRows2] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT * FROM driver_restrictions WHERE id = ?', [restrictionId]);
    const totalHours = (new Date(restRows2[0].ends_at).getTime() - new Date(restRows2[0].starts_at).getTime()) / 3_600_000;
    check('el total nunca pasa de 48h', totalHours <= 48.01, { totalHours });

    r = await call('POST', `/driver-safety/admin/restrictions/${restrictionId}/extend`, supervisor.token, { extraHours: 1, reason: 'otra vez' });
    check('no se puede extender dos veces la misma restricción (409)', r.status === 409, r.json);

    r = await call('POST', `/driver-safety/admin/restrictions/${restrictionId}/lift`, adminUser.token);
    check('un admin levanta la restricción antes de tiempo', r.status === 200, r.json);
    const [profRow2] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT suspended_until FROM driver_profiles WHERE user_id = ?', [drv.id]);
    check('al levantarla, suspended_until queda limpio', profRow2[0].suspended_until === null, profRow2[0]);

    r = await call('POST', `/driver-safety/admin/drivers/${drv2.id}/suspend`, adminUser.token, { reason: 'Falta grave confirmada en otra vía' });
    check('suspensión por falta grave (distinta de la restricción, no expira sola)', r.status === 200, r.json);
    const [prof3] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT status FROM driver_profiles WHERE user_id = ?`, [drv2.id]);
    check('driver_profiles.status queda SUSPENDED (ya excluido del despacho por status != APPROVED)', prof3[0].status === 'SUSPENDED', prof3[0]);
    r = await call('POST', `/driver-safety/admin/drivers/${drv2.id}/lift-suspension`, adminUser.token);
    check('se puede levantar la suspensión', r.status === 200, r.json);

    r = await call('POST', `/driver-safety/admin/drivers/${drv3.id}/expel`, adminUser.token, { reason: 'Expulsión definitiva de prueba' });
    check('expulsión definitiva (distinta de la suspensión: bloquea toda la cuenta)', r.status === 200, r.json);
    const [u3] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT is_blocked FROM users WHERE id = ?', [drv3.id]);
    check('users.is_blocked queda en 1 (ya bloquea login en todo el sistema)', Number(u3[0].is_blocked) === 1, u3[0]);
    r = await call('POST', '/auth/login', undefined, { email: EMAILS[9], password: 'clave123' });
    check('el motorizado expulsado ya no puede iniciar sesión', r.status === 403, r.json);

    // ===================================================================
    await rotateServer();
    console.log('BLOQUE C — Cambio de destino');
    const rideC = await bringToInProgress(cli2.token, drv2.token, drv2.id);
    const NEW_DEST_ADDR = 'Óvalo Mochica, Trujillo';
    const NEW_DEST = { lat: -8.1050, lng: -79.0150 };
    r = await call('POST', `/rides/${rideC}/destination-change`, cli2.token, { address: NEW_DEST_ADDR, lat: NEW_DEST.lat, lng: NEW_DEST.lng });
    check('el cliente propone un cambio de destino (201)', r.status === 201 && r.json.request?.status === 'PENDING', r.json);
    const dcrId = String(r.json.request.id);

    r = await call('POST', `/rides/${rideC}/destination-change`, cli2.token, { address: 'otro', lat: -8.1, lng: -79.0 });
    check('no se puede duplicar una solicitud pendiente (409)', r.status === 409, r.json);

    r = await call('POST', `/rides/destination-change/${dcrId}/respond`, cli2.token, { accept: true });
    check('quien propuso no puede "responder" de nuevo (409, ya aceptó implícitamente)', r.status === 409, r.json);

    r = await call('POST', `/rides/destination-change/${dcrId}/respond`, drv2.token, { accept: true });
    check('el motorizado acepta -> se aplica de inmediato', r.status === 200 && r.json.request?.status === 'APPLIED', r.json);

    const [rideCRow] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT destination_address, protected_price FROM rides WHERE id = ?', [rideC]);
    check('el destino del pedido quedó actualizado', String(rideCRow[0].destination_address) === NEW_DEST_ADDR, rideCRow[0]);

    const rideC2 = await bringToInProgress(cli5.token, drv5.token, drv5.id);
    r = await call('POST', `/rides/${rideC2}/destination-change`, drv5.token, { address: 'Rechazado', lat: -8.12, lng: -79.05 });
    const dcr2Id = String(r.json.request.id);
    r = await call('POST', `/rides/destination-change/${dcr2Id}/respond`, cli5.token, { accept: false });
    check('si la otra parte rechaza, queda escalado a soporte', r.status === 200 && r.json.request?.status === 'REJECTED_ESCALATED', r.json);
    const [rideC2Row] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT destination_address FROM rides WHERE id = ?', [rideC2]);
    check('el destino original NO se tocó tras el rechazo', String(rideC2Row[0].destination_address) !== 'Rechazado', rideC2Row[0]);
    r = await call('GET', '/admin/destination-changes', adminUser.token);
    check('soporte ve el cambio escalado', r.status === 200 && r.json.requests?.some((x: any) => x.id === dcr2Id), r.json);
    r = await call('POST', `/admin/destination-changes/${dcr2Id}/resolve`, adminUser.token, { note: 'Hablé con ambos, se queda el destino original' });
    check('soporte cierra el caso escalado', r.status === 200, r.json);

    // ===================================================================
    await rotateServer();
    console.log('BLOQUE D — Disputas y apelaciones');
    const rideD = await bringToCompleted(cli4.token, drv4.token);
    r = await call('POST', `/rides/${rideD}/disputes`, cli4.token, { category: 'COBRO', description: 'Me cobraron de más', proposedAdjustment: 5 });
    check('el cliente presenta un reclamo sobre un pedido terminado (201)', r.status === 201, r.json);
    const disputeId = String(r.json.dispute.id);

    r = await call('POST', `/rides/${rideD}/disputes`, cli4.token, { category: 'OTRO', description: 'otro' });
    check('no puede tener dos reclamos abiertos sobre el mismo pedido (409)', r.status === 409, r.json);

    r = await call('GET', `/admin/disputes/${disputeId}/investigation`, adminUser.token);
    check('el expediente de investigación solo lee datos existentes (PIN, evidencia, chat, SOS)', r.status === 200 && 'evidenceCount' in r.json.investigation, r.json);

    r = await call('POST', `/admin/disputes/${disputeId}/decide`, adminUser.token, { decision: 'Se reconoce un ajuste de S/ 5' });
    check('soporte decide (decisión humana obligatoria)', r.status === 200 && r.json.dispute?.status === 'DECIDED', r.json);

    r = await call('POST', `/rides/disputes/${disputeId}/appeal`, drv4.token, { reason: 'No estoy de acuerdo con el ajuste' });
    check('el motorizado (la otra parte del pedido) también puede apelar, dentro de las 48h', r.status === 201 && r.json.appeal?.level === 'SUPERVISOR', r.json);
    const appeal1Id = String(r.json.appeal.id);

    r = await call('POST', `/rides/disputes/${disputeId}/appeal`, cli4.token, { reason: 'otra apelación' });
    check('no se puede apelar dos veces mientras hay una apelación pendiente', [400, 409].includes(r.status), r.json);

    r = await call('POST', `/admin/disputes/appeals/${appeal1Id}/decide`, supervisor.token, { decision: 'Confirmado por supervisor: se mantiene el ajuste' });
    check('el supervisor resuelve la primera apelación', r.status === 200, r.json);

    r = await call('POST', `/rides/disputes/${disputeId}/appeal`, drv4.token, { reason: 'Voy a la última instancia' });
    check('tras resolverse, se puede apelar a la segunda instancia (admin superior)', r.status === 201 && r.json.appeal?.level === 'ADMIN_SUPERIOR', r.json);
    const appeal2Id = String(r.json.appeal.id);

    r = await call('POST', `/admin/disputes/appeals/${appeal2Id}/decide`, adminSuperior.token, { decision: 'Decisión final e inapelable' });
    check('el admin superior resuelve y cierra el caso', r.status === 200, r.json);
    const [dRow] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT status FROM disputes WHERE id = ?', [disputeId]);
    check('el reclamo queda CLOSED tras la segunda instancia', dRow[0].status === 'CLOSED', dRow[0]);

    r = await call('POST', `/rides/disputes/${disputeId}/appeal`, cli4.token, { reason: 'quiero seguir apelando' });
    check('no hay una cuarta instancia (400/409, ya está cerrado)', [400, 409].includes(r.status), r.json);

    await rotateServer();
    // Plazo de 48h: se simula retrocediendo la última notificación.
    const rideD2 = await bringToCompleted(cli6.token, drv6.token);
    r = await call('POST', `/rides/${rideD2}/disputes`, cli6.token, { category: 'SERVICIO', description: 'Otro reclamo para probar el plazo' });
    const disputeId2 = String(r.json.dispute.id);
    await call('POST', `/admin/disputes/${disputeId2}/decide`, adminUser.token, { decision: 'Decisión de prueba' });
    await pool.query(`UPDATE disputes SET decision_notified_at = NOW(3) - INTERVAL 49 HOUR WHERE id = ?`, [disputeId2]);
    r = await call('POST', `/rides/disputes/${disputeId2}/appeal`, cli6.token, { reason: 'tarde' });
    check('pasadas las 48h, ya no se puede apelar', r.status === 400, r.json);

    // ===================================================================
    await rotateServer();
    console.log('BLOQUE E — Tracking y continuidad (sincronización y desvío de ruta)');
    r = await call('GET', `/rides/${rideC}/sync`, cli2.token);
    check('sincronización tras reconexión: sin alerta abierta, responde null', r.status === 200 && r.json.openDeviationAlert === null, r.json);
    r = await call('GET', `/rides/${rideC}/sync`, ajeno.token);
    check('un tercero no puede sincronizar un pedido ajeno (403)', r.status === 403, r.json);

    // Pedido fresco, en tránsito, con GPS lejos de la ruta esperada.
    const rideE = await bringToInProgress(cli7.token, drv7.token, drv7.id);
    r = await call('POST', '/rides/driver/presence', drv7.token, { ...FAR, online: true });
    check('la actualización de GPS no falla aunque dispare la detección de desvío', r.status === 200, r.json);

    const [devRows] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT * FROM route_deviation_alerts WHERE ride_id = ?', [rideE]);
    check('se generó una alerta de desvío de ruta (nunca una sanción ni cancelación)', devRows.length === 1 && devRows[0].status === 'OPEN', devRows);
    const [rideEStatus] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT status FROM rides WHERE id = ?', [rideE]);
    check('el pedido sigue IN_PROGRESS pese a la alerta (no se cancela ni se sanciona)', rideEStatus[0].status === 'IN_PROGRESS', rideEStatus[0]);

    await call('POST', '/rides/driver/presence', drv7.token, { ...FAR, online: true });
    const [devRows2] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT id FROM route_deviation_alerts WHERE ride_id = ?', [rideE]);
    check('no se duplica la alerta mientras siga abierta', devRows2.length === 1, devRows2);

    r = await call('GET', `/rides/${rideE}/sync`, cli7.token);
    check('la sincronización ahora sí trae la alerta abierta', r.status === 200 && r.json.openDeviationAlert?.status === 'OPEN', r.json);

    r = await call('GET', '/admin/route-deviations', adminUser.token);
    check('soporte ve la alerta de desvío', r.status === 200 && r.json.alerts?.some((a: any) => a.rideId === rideE), r.json);
    const alertId = String(devRows[0].id);
    r = await call('POST', `/admin/route-deviations/${alertId}/acknowledge`, adminUser.token, { note: 'Era un corte de calle, no hay problema' });
    check('soporte marca la alerta como atendida', r.status === 200, r.json);

    // ===================================================================
    await rotateServer();
    console.log('REGRESIÓN — PIN, cancelación, chat y SOS no se vieron afectados');
    const rideR = await bringToWaiting(cli4.token, drv4.token);
    const ridden = await call('GET', `/rides/${rideR}`, cli4.token);
    const pinR = String(ridden.json.ride.otpCode);
    r = await call('POST', `/rides/${rideR}/verify-otp`, drv4.token, { code: pinR });
    check('el PIN de recojo se sigue validando con normalidad', r.status === 200 && r.json.ride?.status === 'IN_PROGRESS', r.json);
    r = await call('POST', `/rides/${rideR}/cancel`, cli4.token, {});
    check('cancelación directa post-recojo se sigue rechazando (Módulo 2)', r.status === 400, r.json);
    r = await call('POST', `/rides/${rideR}/chat/messages`, cli4.token, { message: 'Todo bien' });
    check('el chat del pedido sigue funcionando', r.status === 201, r.json);
    const r2 = await call('GET', `/rides/${rideR}`, cli4.token);
    const delR = String(r2.json.ride.deliveryOtpCode);
    r = await call('POST', `/rides/${rideR}/verify-delivery-otp`, drv4.token, { code: delR });
    check('el PIN de entrega se sigue validando y completa el pedido', r.status === 200 && r.json.ride?.status === 'COMPLETED', r.json);
  } finally {
    await cleanup();
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
