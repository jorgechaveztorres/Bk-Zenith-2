/**
 * ZÉNITH — Pruebas del enganche real de notificaciones Push con los 5 eventos
 * pedidos: asignación de motorizado, llegada al recojo, chat, SOS y escalamiento
 * de espera. Contra MySQL/MariaDB real.
 *
 * No llama servidores push externos (Google/Mozilla/etc.): levanta servidores
 * HTTPS locales con certificado autofirmado que imitan las respuestas que daría
 * un servidor push real (201 entregado, 410 suscripción vencida, 500 error
 * genérico), igual que hace web-push contra un navegador de verdad. Así se
 * prueba el código real (web-push, PushService, el bus de tiempo real) sin
 * depender de internet.
 *
 * Requiere: database/schema.sql + todas las migraciones, las variables DB_*,
 * JWT_SECRET (u OTP/PRICING si se usan en otros flujos), y el paquete `openssl`
 * disponible en el PATH para generar el certificado de prueba.
 * Uso: npx tsx scripts/test-push-notifications.ts
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import https from 'https';
import crypto from 'crypto';
import type { AddressInfo } from 'net';
import type { Server } from 'https';
import * as webpush from 'web-push';

// Llaves VAPID reales generadas para esta corrida de pruebas (no son secretos de
// producción). push.service.ts las lee de forma perezosa en el primer envío, así
// que basta con fijarlas aquí, antes de hacer cualquier llamada a PushService.
const vapidKeys = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = vapidKeys.publicKey;
process.env.VAPID_PRIVATE_KEY = vapidKeys.privateKey;
process.env.VAPID_SUBJECT = 'mailto:soporte@shocos.nom.pe';
// Los servidores HTTPS locales de esta prueba usan un certificado autofirmado.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { PushService, _describeForTest } from '../server/services/push.service';
import { notify } from '../server/realtime/bus';
import { markOnline, markOffline, isOnline } from '../server/realtime/presence';
import { SosService } from '../server/services/sos.service';
import { WaitEscalationService } from '../server/services/wait-escalation.service';

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn: () => boolean, timeoutMs = 3000): Promise<boolean> => {
  const start = Date.now();
  while (!fn() && Date.now() - start < timeoutMs) await sleep(25);
  return fn();
};

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });

const EMAILS = {
  chat: 'pruebapush.chat@zenith.test',
  admin1: 'pruebapush.admin1@zenith.test',
  admin2: 'pruebapush.admin2@zenith.test',
  sosReporter: 'pruebapush.sos@zenith.test',
  tokenInvalid: 'pruebapush.vencido@zenith.test',
  genericError: 'pruebapush.error@zenith.test',
  presence: 'pruebapush.presencia@zenith.test',
};
const PHONES = {
  chat: '+51900000090',
  admin1: '+51900000091',
  admin2: '+51900000092',
  sosReporter: '+51900000093',
  tokenInvalid: '+51900000094',
  genericError: '+51900000095',
  presence: '+51900000096',
};
const ALL_EMAILS = Object.values(EMAILS);
const ALL_PHONES = Object.values(PHONES);

const cleanup = async () => {
  const pool = getPool();
  const [u] = await pool.query<import('mysql2').RowDataPacket[]>(
    `SELECT id FROM users WHERE email IN (${ALL_EMAILS.map(() => '?').join(',')})`, ALL_EMAILS
  );
  const ids = u.map((r) => r.id as string);
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    await pool.query(`DELETE FROM push_subscriptions WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM emergency_events WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id IN (${ph})`, ids);
  }
  await pool.query(`DELETE FROM wait_escalations WHERE ride_id LIKE 'test-ride-push-%'`);
  await pool.query(`DELETE FROM operational_events WHERE ride_id LIKE 'test-ride-push-%'`);
  await pool.query(`DELETE FROM rides WHERE id LIKE 'test-ride-push-%'`);
  await pool.query(`DELETE FROM idempotency_keys WHERE idem_key LIKE 'test-sos-idem-push-%'`);
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    await pool.query(`DELETE FROM driver_reward_redemptions WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_points_log WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM users WHERE id IN (${ph})`, ids);
  }
};

// ------------------------------------------------------------------- utilidades de prueba

/** Un par de llaves EC válido (igual forma que produce el navegador real al suscribirse). */
const genSubKeys = () => {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
};

const listen = (server: Server): Promise<number> =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));

const main = async () => {
  clearSettingsCache();
  await cleanup();

  // Certificado autofirmado para los servidores HTTPS locales que simulan "el push service".
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-push-cert-'));
  const keyPath = path.join(certDir, 'key.pem');
  const certPath = path.join(certDir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
    '-keyout', keyPath, '-out', certPath, '-days', '1', '-nodes', '-subj', '/CN=127.0.0.1',
  ], { stdio: 'ignore' });
  const tlsOpts = { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };

  // Servidor "entregado" (201): registra cuántos avisos llegaron a cada ruta (una ruta por usuario).
  const hits = new Map<string, number>();
  const okServer = https.createServer(tlsOpts, (req, res) => {
    const p = req.url || '/';
    hits.set(p, (hits.get(p) || 0) + 1);
    res.statusCode = 201;
    res.end('created');
  });
  const hitsOf = (p: string) => hits.get(p) || 0;

  // Servidor "suscripción vencida" (410, como cuando el usuario desinstaló la app).
  const goneServer = https.createServer(tlsOpts, (_req, res) => { res.statusCode = 410; res.end('gone'); });

  // Servidor "error genérico" (500, como una caída temporal del proveedor push).
  const errorServer = https.createServer(tlsOpts, (_req, res) => { res.statusCode = 500; res.end('error'); });

  const okPort = await listen(okServer);
  const gonePort = await listen(goneServer);
  const errorPort = await listen(errorServer);
  const okEndpoint = (p: string) => `https://127.0.0.1:${okPort}${p}`;

  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = async (method: string, p: string, token?: string, body?: unknown) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };
  const register = async (email: string, phone: string) => {
    await call('POST', '/auth/register/start', undefined, { email });
    const r = await call('POST', '/auth/register/verify', undefined, {
      email, phone, code: inbox.get(email), password: 'clave123', fullName: 'Prueba Push', role: 'CLIENTE',
    });
    return { id: String(r.json.user?.id), token: String(r.json.accessToken) };
  };

  const pool = getPool();

  try {
    const chat = await register(EMAILS.chat, PHONES.chat);
    const admin1 = await register(EMAILS.admin1, PHONES.admin1);
    const admin2 = await register(EMAILS.admin2, PHONES.admin2);
    const sosReporter = await register(EMAILS.sosReporter, PHONES.sosReporter);
    const tokenInvalid = await register(EMAILS.tokenInvalid, PHONES.tokenInvalid);
    const genericError = await register(EMAILS.genericError, PHONES.genericError);
    const presence = await register(EMAILS.presence, PHONES.presence);
    await pool.query('UPDATE users SET is_admin = 1 WHERE id IN (?, ?)', [admin1.id, admin2.id]);

    // Se inserta directamente (el endpoint /push/subscribe ya tiene su propia prueba en
    // test-push-mysql.ts); aquí interesa la entrega real, no la persistencia del endpoint.
    const insertSub = async (userId: string, endpoint: string) => {
      const { p256dh, auth } = genSubKeys();
      await pool.query(
        `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?, ?)`,
        [`push_test_${crypto.randomUUID()}`, userId, endpoint, p256dh, auth]
      );
    };
    await insertSub(chat.id, okEndpoint('/chat-target'));
    await insertSub(admin1.id, okEndpoint('/admin1'));
    await insertSub(admin2.id, okEndpoint('/admin2'));
    await insertSub(presence.id, okEndpoint('/presence-user'));
    await insertSub(tokenInvalid.id, `https://127.0.0.1:${gonePort}/fake`);
    await insertSub(genericError.id, `https://127.0.0.1:${errorPort}/fake`);

    // ---------------------------------------------------------- 1) Mapeo de eventos a push
    console.log('1) describe(): qué eventos generan push y cuáles no');
    check('asignación de motorizado (DRIVER_ASSIGNED) tiene aviso', !!_describeForTest({ type: 'ride', rideId: 'r1', status: 'DRIVER_ASSIGNED' }));
    check('llegada al recojo (WAITING_FOR_OTP) tiene aviso', !!_describeForTest({ type: 'ride', rideId: 'r1', status: 'WAITING_FOR_OTP' }));
    check('mensaje de chat nuevo tiene aviso', !!_describeForTest({ type: 'chat', rideId: 'r1' }));
    check('alerta SOS tiene aviso', !!_describeForTest({ type: 'sos', eventId: '1', emergencyType: 'ACCIDENTE' }));
    check('escalamiento de espera tiene aviso', !!_describeForTest({ type: 'wait_escalation', rideId: 'r1' }));
    check('un status de ride sin aviso configurado no genera push', _describeForTest({ type: 'ride', rideId: 'r1', status: 'SEARCHING_DRIVER' }) === null);
    check('offer.closed no genera push (no amerita)', _describeForTest({ type: 'offer.closed', assignmentId: 'a1', reason: 'x' }) === null);

    // ---------------------------------------------------------- 2) Chat: push real vía el bus
    console.log('2) Nuevo mensaje de chat dispara un push real');
    notify([{ userId: chat.id, event: { type: 'chat', rideId: 'test-ride-push-chat' } }]);
    check('el servidor push recibió exactamente un aviso', await waitFor(() => hitsOf('/chat-target') === 1), hitsOf('/chat-target'));

    // ---------------------------------------------------------- 3) SOS: respeta destinatarios y no duplica
    console.log('3) SOS avisa a TODOS los admins, sin duplicar en reintento idempotente');
    const idemKey = 'test-sos-idem-push-1';
    await SosService.report(sosReporter.id, null, 'ACCIDENTE', -8.1116, -79.0288, undefined, undefined, idemKey);
    check('admin1 recibió el push de SOS', await waitFor(() => hitsOf('/admin1') === 1), hitsOf('/admin1'));
    check('admin2 recibió el push de SOS', await waitFor(() => hitsOf('/admin2') === 1), hitsOf('/admin2'));

    await SosService.report(sosReporter.id, null, 'ACCIDENTE', -8.1116, -79.0288, undefined, undefined, idemKey);
    await sleep(300);
    check('reintento idempotente del mismo SOS NO duplica el push (admin1)', hitsOf('/admin1') === 1);
    check('reintento idempotente del mismo SOS NO duplica el push (admin2)', hitsOf('/admin2') === 1);

    // ---------------------------------------------------------- 4) Escalamiento de espera
    console.log('4) Escalamiento de espera avisa a soporte, una sola vez por pedido');
    const rideId = 'test-ride-push-wait-1';
    await pool.query(
      `INSERT INTO rides (id, passenger_id, status, origin_address, origin_lat, origin_lng,
        destination_address, destination_lat, destination_lng, protected_price, pricing_seal,
        pricing_version, pickup_arrived_at)
       VALUES (?, ?, 'WAITING_FOR_OTP', 'Origen prueba', -8.1116, -79.0288,
        'Destino prueba', -8.1000, -79.0300, 10.00, 'seal-test-push', 'v1',
        NOW(3) - INTERVAL 11 MINUTE)`,
      [rideId, sosReporter.id]
    );
    const escalatedCount = await WaitEscalationService.sweep();
    check('el barrido detecta y escala el pedido vencido', escalatedCount >= 1, escalatedCount);
    check('admin1 recibió el push de escalamiento', await waitFor(() => hitsOf('/admin1') === 2), hitsOf('/admin1'));
    check('admin2 recibió el push de escalamiento', await waitFor(() => hitsOf('/admin2') === 2), hitsOf('/admin2'));

    const escalatedAgain = await WaitEscalationService.sweep();
    await sleep(300);
    check('un pedido ya escalado no se vuelve a escalar en un segundo barrido', escalatedAgain === 0, escalatedAgain);
    check('el segundo barrido no duplica el push (admin1)', hitsOf('/admin1') === 2);
    check('el segundo barrido no duplica el push (admin2)', hitsOf('/admin2') === 2);

    // ---------------------------------------------------------- 5) No duplicar: WebSocket activo => sin push
    console.log('5) Con WebSocket activo no se duplica el push (presencia)');
    markOnline(presence.id);
    check('isOnline refleja la conexión activa', isOnline(presence.id) === true);
    await PushService.sendToUser(presence.id, { title: 'Prueba', body: 'x' });
    await sleep(300);
    check('con WebSocket activo NO se envía push duplicado', hitsOf('/presence-user') === 0);

    markOffline(presence.id);
    check('isOnline se limpia al desconectar', isOnline(presence.id) === false);
    await PushService.sendToUser(presence.id, { title: 'Prueba', body: 'x' });
    check('sin WebSocket activo SÍ se envía el push', await waitFor(() => hitsOf('/presence-user') === 1), hitsOf('/presence-user'));

    // ---------------------------------------------------------- 6) Token inválido/vencido (410)
    console.log('6) Suscripción vencida (410): se borra sola, no revienta la petición');
    let threwInvalid = false;
    try { await PushService.sendToUser(tokenInvalid.id, { title: 'x', body: 'y' }); } catch { threwInvalid = true; }
    check('sendToUser no lanza con una suscripción vencida', threwInvalid === false);
    const [goneRows] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT id FROM push_subscriptions WHERE user_id = ?', [tokenInvalid.id]);
    check('la suscripción vencida (410) se borra sola', goneRows.length === 0, goneRows);

    // ---------------------------------------------------------- 7) Error genérico de envío (500)
    console.log('7) Error genérico del proveedor push: se registra, no se lanza, no se borra la suscripción');
    const originalError = console.error;
    let loggedLine = '';
    console.error = (...args: unknown[]) => { loggedLine += args.map(String).join(' '); };
    let threwGeneric = false;
    try { await PushService.sendToUser(genericError.id, { title: 'x', body: 'y' }); } catch { threwGeneric = true; }
    console.error = originalError;
    check('sendToUser no lanza con un error genérico del proveedor', threwGeneric === false);
    const [errRows] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT id FROM push_subscriptions WHERE user_id = ?', [genericError.id]);
    check('la suscripción NO se borra con un error genérico (solo 404/410 se borran)', errRows.length === 1, errRows);
    check('el error se registró en el log', loggedLine.includes('[PUSH]'), loggedLine.slice(0, 200));
    check('el log no expone claves de la suscripción (p256dh/auth)', !/p256dh|BEGIN (EC )?PRIVATE/i.test(loggedLine), loggedLine.slice(0, 200));
  } finally {
    await cleanup();
    server.close();
    okServer.close();
    goneServer.close();
    errorServer.close();
    await closePool();
    fs.rmSync(certDir, { recursive: true, force: true });
  }

  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
