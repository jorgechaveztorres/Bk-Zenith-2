/**
 * Simulador ZÉNITH: un día corto en Trujillo, de punta a punta, contra una base de PRUEBA.
 *
 * Bots: admin, cliente, dueño de restaurante, motorizado veterano, motorizado nuevo (días gratis)
 * y un motorizado sin aprobar. Los motorizados "manejan" por Trujillo con GPS falso.
 * WhatsApp, correo, rutas y pagos van simulados: nada sale a internet ni toca producción.
 *
 * Uso (con las variables de scripts/sim/sim.env cargadas):
 *   npx tsx scripts/sim/simulacion-trujillo.ts
 * Deja la bitácora en $SIM_OUT/bitacora-simulacion.md (por defecto sim-out/).
 */
import type { AddressInfo } from 'net';
import fs from 'fs';
import path from 'path';
import WebSocket from 'ws';
import type { RowDataPacket } from 'mysql2';
import { registerVerified } from '../lib/verified-register';
import { createApp } from '../../server/app';
import { RealtimeHub } from '../../server/realtime/hub';
import { setEmailSender } from '../../server/services/email.service';
import { getPool, closePool } from '../../server/config/mysql';
import { clearSettingsCache } from '../../server/services/settings.service';

// ------------------------------------------------------------------ candados de seguridad
const DB = process.env.DB_NAME || '';
if (!DB || DB === 'shocos_zenith' || !/sim|test|prueba|zt/i.test(DB)) {
  console.error(`El simulador solo corre en una base de prueba (nombre con "sim"/"test"). DB_NAME="${DB}" no se acepta.`);
  process.exit(2);
}
if (process.env.NODE_ENV === 'production') {
  console.error('El simulador no corre con NODE_ENV=production.');
  process.exit(2);
}
setEmailSender({ async send() { /* correo simulado: no se envía nada */ } });

type J = Record<string, any>; // respuesta JSON libre de la API (solo en el simulador)
type Pt = { lat: number; lng: number };

// ------------------------------------------------------------------ bitácora y verificaciones
const OUT = process.env.SIM_OUT || 'sim-out';
const log: string[] = [];
let passed = 0;
let failed = 0;
const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s`;
const say = (line: string) => { console.log(line); log.push(line); };
const scene = (title: string) => { say(''); say(`## ${title}`); };
const step = (text: string) => say(`- ${stamp()} · ${text}`);
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; say(`  [PASS] ${name}`); }
  else { failed++; say(`  [FAIL] ${name} ${extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)}`); }
};

// ------------------------------------------------------------------ geografía de Trujillo
const P = {
  plaza: { lat: -8.1116, lng: -79.0288 },          // Plaza de Armas
  avEspana: { lat: -8.0990, lng: -79.0380 },        // Av. España (destino del envío)
  mallPlaza: { lat: -8.1190, lng: -79.0215 },       // donde arranca el veterano (~1.1 km de la plaza)
  laEsperanza: { lat: -8.0780, lng: -79.0480 },     // donde arranca el nuevo (~4.3 km)
  polleria: { lat: -8.1090, lng: -79.0300 },        // restaurante de prueba
  urbCalifornia: { lat: -8.1240, lng: -79.0410 },   // destino del pedido de comida
};
const meters = (a: Pt, b: Pt) => {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
};
const bearing = (a: Pt, b: Pt) => Math.round((Math.atan2(b.lng - a.lng, b.lat - a.lat) * 180 / Math.PI + 360) % 360);

// ------------------------------------------------------------------ servidor de prueba en memoria
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
let ipSeq = 10;

const main = async () => {
  // Reglas de negocio decididas (schema.sql): 10% de comisión, mínimo S/ 0.50, 14 días gratis.
  // Se fijan aquí porque algunas pruebas viejas por módulo cambian app_settings y no lo restauran.
  for (const [k, v] of [['platform_commission_rate', '0.10'], ['commission_min_amount', '0.50'], ['new_driver_free_days', '14']]) {
    await getPool().query('INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)', [k, v]);
  }
  clearSettingsCache();
  const server = createApp().listen(0);
  const hub = new RealtimeHub(['/ws']).attach(server);
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/api`;
  const pool = getPool();
  fs.mkdirSync(OUT, { recursive: true });

  /** Cada bot es "un celular" con su propia IP (el servidor confía en 1 proxy, como en cPanel). */
  const phoneClient = () => {
    const ip = `10.77.0.${ipSeq++}`;
    return async (method: string, p: string, token?: string, body?: unknown) => {
      const r = await fetch(base + p, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let json: J = {};
      try { json = (await r.json()) as J; } catch { /* sin cuerpo */ }
      return { status: r.status, json };
    };
  };
  type Call = ReturnType<typeof phoneClient>;

  /** Escucha los avisos en vivo (WebSocket) de un usuario. */
  const listen = (token: string) => new Promise<{ ws: WebSocket; events: J[] }>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const events: J[] = [];
    ws.on('message', (raw) => {
      const e = JSON.parse(String(raw)) as J;
      events.push(e);
      if (e.type === 'ready') resolve({ ws, events });
    });
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
    ws.on('error', reject);
  });

  // Celulares únicos por corrida: 9 + 8 dígitos al azar (el DNI de prueba sale de esos dígitos).
  const used = new Set<string>();
  const newPhone = () => {
    let d = '';
    do { d = '9' + String(Math.floor(10_000_000 + Math.random() * 89_999_999)); } while (used.has(d));
    used.add(d);
    return d;
  };
  const register = async (call: Call, name: string, role: 'CLIENTE' | 'MOTORIZADO') => {
    const phone = newPhone();
    const r = await registerVerified(call, null, phone, name, role);
    return { token: String(r.json.accessToken), id: String(r.json.user?.id), phone, ok: r.status === 201 || r.status === 200, raw: r.json };
  };

  /** Mueve al motorizado en línea recta con GPS falso, enviando su posición cada ~70 m. */
  const drive = async (call: Call, token: string, from: Pt, to: Pt, label: string) => {
    const dist = meters(from, to);
    const steps = Math.max(1, Math.ceil(dist / 70));
    const head = bearing(from, to);
    let last: J = {};
    for (let i = 1; i <= steps; i++) {
      const p = { lat: from.lat + (to.lat - from.lat) * (i / steps), lng: from.lng + (to.lng - from.lng) * (i / steps) };
      last = await call('POST', '/rides/driver/presence', token, { ...p, online: true, heading: head, speedKmh: 25 });
      if (last.status !== 200) break;
    }
    step(`${label}: recorrió ${dist} m en ${steps} posiciones GPS (respuesta final ${last.status})`);
    return last;
  };

  const sockets: WebSocket[] = [];
  try {
    // =============================================================== 1. Registro y aprobación
    scene('1. Registro con WhatsApp simulado y aprobación del admin');
    const adminCall = phoneClient();
    let admin = await register(adminCall, 'Admin Simulador', 'CLIENTE');
    await pool.query('UPDATE users SET is_admin = 1 WHERE id = ?', [admin.id]); // hoy se hace a mano en phpMyAdmin
    const loginAdmin = await adminCall('POST', '/auth/login', undefined, { phone: admin.phone, password: 'clave123' });
    admin = { ...admin, token: String(loginAdmin.json.accessToken) };
    check('el admin entra con celular + clave', loginAdmin.status === 200 && !!loginAdmin.json.accessToken, loginAdmin.json);

    const cliCall = phoneClient();
    const cli = await register(cliCall, 'Cliente Simulado', 'CLIENTE');
    check('el cliente se registra con código por WhatsApp (simulado)', cli.ok && !!cli.id, cli.raw);

    const vetCall = phoneClient();
    const vet = await register(vetCall, 'Moto Veterano', 'MOTORIZADO');
    const newCall = phoneClient();
    const nuevo = await register(newCall, 'Moto Nuevo', 'MOTORIZADO');
    const pendCall = phoneClient();
    const pend = await register(pendCall, 'Moto Sin Aprobar', 'MOTORIZADO');
    check('3 motorizados registrados', vet.ok && nuevo.ok && pend.ok);
    // Simula que ya subieron sus documentos de vehículo (moto).
    await pool.query(`UPDATE driver_profiles SET vehicle_category = 'MOTO' WHERE user_id IN (?, ?, ?)`, [vet.id, nuevo.id, pend.id]);

    const vetLive = await listen(vet.token); sockets.push(vetLive.ws);
    let r = await adminCall('GET', '/admin/drivers?status=PENDING', admin.token);
    check('el admin ve a los 3 motorizados pendientes', r.status === 200 && [vet.id, nuevo.id, pend.id].every((id) => r.json.drivers?.some((x: J) => x.userId === id)), r.json);
    r = await adminCall('POST', `/admin/drivers/${vet.id}/approve`, admin.token);
    check('el admin aprueba al veterano', r.status === 200, r.json);
    r = await adminCall('POST', `/admin/drivers/${nuevo.id}/approve`, admin.token);
    check('el admin aprueba al nuevo', r.status === 200, r.json);
    await sleep(200);
    check('el veterano recibe el aviso "documentos aprobados" en vivo', vetLive.events.some((e) => e.type === 'account_status' && e.status === 'DRIVER_APPROVED'), vetLive.events);
    // El veterano ya pasó sus 14 días gratis: se aprueba con fecha de hace 30 días.
    await pool.query('UPDATE driver_profiles SET reviewed_at = NOW(3) - INTERVAL 30 DAY WHERE user_id = ?', [vet.id]);
    step('veterano con 30 días de antigüedad (paga comisión); nuevo dentro de sus 14 días gratis');

    // =============================================================== 2. Conexión
    scene('2. Motorizados se conectan en distintos puntos de Trujillo');
    r = await pendCall('POST', '/rides/driver/presence', pend.token, { ...P.plaza, online: true });
    check('sin aprobación no puede conectarse', r.status === 403, r.json);
    r = await vetCall('POST', '/rides/driver/presence', vet.token, { ...P.mallPlaza, online: true });
    check('veterano conectado cerca del Mall Plaza', r.status === 200 && r.json.status === 'AVAILABLE', r.json);
    r = await newCall('POST', '/rides/driver/presence', nuevo.token, { ...P.laEsperanza, online: true });
    check('nuevo conectado en La Esperanza', r.status === 200 && r.json.status === 'AVAILABLE', r.json);

    // =============================================================== 3. Envío de un paquete
    scene('3. Envío: Plaza de Armas → Av. España, con candado GPS de 150 m');
    const cliLive = await listen(cli.token); sockets.push(cliLive.ws);
    const quote = (await cliCall('POST', '/pricing/quote', cli.token, {
      originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: P.avEspana.lat, destLng: P.avEspana.lng,
      originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España, Trujillo',
    })).json.quote as J;
    check('cotización con precio firmado', !!quote?.pricingSeal && Number(quote.totalFare) > 0, quote);
    step(`precio cotizado: S/ ${quote?.totalFare}`);
    r = await cliCall('POST', '/rides/request', cli.token, {
      quote, paymentMethod: 'cash', delivery: { description: 'Sobre con documentos', receptorName: 'Ana Receptora', receptorPhone: '944555666' },
    });
    check('pedido creado y buscando motorizado', r.status === 201 && r.json.ride?.status === 'SEARCHING_DRIVER', r.json);
    const rideA = String(r.json.ride?.id);
    const pickupCode = String(r.json.otpCode);
    await sleep(300);

    let offerVet = await vetCall('GET', '/rides/driver/offer', vet.token);
    const offerNew = await newCall('GET', '/rides/driver/offer', nuevo.token);
    check('la oferta llega primero al más cercano (veterano)', offerVet.json.offer?.rideId === rideA && !offerNew.json.offer, { vet: offerVet.json, nuevo: offerNew.json });
    check('el veterano recibió la oferta también por WebSocket', vetLive.events.some((e) => e.type === 'offer' && e.rideId === rideA));
    r = await vetCall('POST', `/rides/driver/offers/${offerVet.json.offer?.assignmentId}/accept`, vet.token);
    check('el veterano acepta', r.status === 200 && r.json.ride?.status === 'DRIVER_ASSIGNED', r.json);
    r = await vetCall('POST', `/rides/${rideA}/status`, vet.token, { status: 'DRIVER_ARRIVING' });
    check('va en camino al recojo', r.json.ride?.status === 'DRIVER_ARRIVING', r.json);

    r = await vetCall('POST', `/rides/${rideA}/status`, vet.token, { status: 'WAITING_FOR_OTP' });
    check(`candado: no puede marcar "llegué" a ${meters(P.mallPlaza, P.plaza)} m del recojo`, r.status === 400 && /150 m/.test(String(r.json.message)), r.json);

    await drive(vetCall, vet.token, P.mallPlaza, P.plaza, 'veterano → recojo');
    await sleep(200);
    const pickupAlerts = cliLive.events.filter((e) => e.type === 'ride.proximity' && e.leg === 'PICKUP').map((e) => e.meters);
    check('el cliente recibe avisos de cercanía 1 km → 500 m → 100 m', JSON.stringify(pickupAlerts) === '[1000,500,100]', pickupAlerts);
    check('el cliente ve al motorizado moverse en vivo', cliLive.events.filter((e) => e.type === 'ride.location' && e.rideId === rideA).length >= 5);

    r = await vetCall('POST', `/rides/${rideA}/status`, vet.token, { status: 'WAITING_FOR_OTP' });
    check('ya en el punto: marca "llegué"', r.json.ride?.status === 'WAITING_FOR_OTP', r.json);
    r = await vetCall('POST', `/rides/${rideA}/verify-otp`, vet.token, { code: pickupCode === '1111' ? '2222' : '1111' });
    check('código de recojo equivocado: avisa intentos', r.status === 400, r.json);
    r = await vetCall('POST', `/rides/${rideA}/verify-otp`, vet.token, { code: pickupCode });
    check('código de recojo correcto: en camino a entregar', r.json.ride?.status === 'IN_PROGRESS', r.json);

    r = await cliCall('GET', `/rides/${rideA}`, cli.token);
    const deliveryCode = String(r.json.ride?.deliveryOtpCode || '');
    check('el cliente tiene su código de entrega (distinto al de recojo)', /^\d{4}$/.test(deliveryCode) && deliveryCode !== pickupCode, r.json.ride);
    r = await vetCall('POST', `/rides/${rideA}/verify-delivery-otp`, vet.token, { code: deliveryCode });
    check(`candado: no puede entregar a ${meters(P.plaza, P.avEspana)} m del destino`, r.status === 400 && /150 m/.test(String(r.json.message)), r.json);

    await drive(vetCall, vet.token, P.plaza, P.avEspana, 'veterano → destino');
    await sleep(200);
    const destAlerts = cliLive.events.filter((e) => e.type === 'ride.proximity' && e.leg === 'DESTINATION').map((e) => e.meters);
    check('avisos de cercanía al destino', destAlerts.includes(100), destAlerts);
    r = await vetCall('POST', `/rides/${rideA}/verify-delivery-otp`, vet.token, { code: deliveryCode });
    check('código de entrega correcto: pedido ENTREGADO', r.json.ride?.status === 'COMPLETED', r.json);

    const fareA = Number(quote.totalFare);
    const expectedA = Math.round(Math.max(fareA * 0.10, 0.50) * 100) / 100;
    const [movA] = await pool.query<RowDataPacket[]>(`SELECT amount FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [rideA]);
    check(`comisión 10% al veterano: S/ ${expectedA.toFixed(2)} (mínimo S/ 0.50), cobrada una sola vez`,
      movA.length === 1 && Math.abs(Number(movA[0].amount) - expectedA) < 0.01, movA);
    r = await cliCall('POST', `/rides/${rideA}/rate`, cli.token, { rating: 5, feedback: 'Rápido y amable' });
    check('el cliente califica con 5 estrellas', r.status === 200, r.json);
    r = await cliCall('POST', `/tips/rides/${rideA}/tip`, cli.token, { amount: 2, custody: 'DIRECT' });
    check('el cliente deja S/ 2 de propina', r.status === 201, r.json);
    await sleep(200);
    check('el veterano recibe el aviso de la propina en vivo', vetLive.events.some((e) => e.type === 'tip' && e.rideId === rideA));

    // =============================================================== 4. Pedido de comida
    scene('4. Pedido de comida con el motorizado nuevo (días gratis)');
    await vetCall('POST', '/rides/driver/presence', vet.token, { ...P.avEspana, online: false });
    const ownerCall = phoneClient();
    const owner = await register(ownerCall, 'Doña Rosa Simulada', 'CLIENTE');
    r = await ownerCall('POST', '/restaurants/mine', owner.token, {
      name: 'Pollería Simulada', address: 'Jr. Pizarro, Trujillo', lat: P.polleria.lat, lng: P.polleria.lng, city: 'Trujillo', phone: '944000111',
    });
    check('la dueña crea su restaurante', r.status === 201, r.json);
    const restId = String(r.json.restaurant?.id);
    r = await ownerCall('POST', `/restaurants/${restId}/menu`, owner.token, { name: '1/4 Pollo a la brasa', price: 18.5 });
    const item = String(r.json.item?.id);
    check('agrega un plato al menú', r.status === 201, r.json);

    const cli2Call = phoneClient();
    const cli2 = await register(cli2Call, 'Cliente Hambriento', 'CLIENTE');
    const q2 = (await cli2Call('POST', '/pricing/quote', cli2.token, {
      originLat: P.polleria.lat, originLng: P.polleria.lng, destLat: P.urbCalifornia.lat, destLng: P.urbCalifornia.lng,
      originAddress: 'Pollería Simulada', destAddress: 'Urb. California, Trujillo',
    })).json.quote as J;
    r = await cli2Call('POST', `/restaurants/${restId}/orders`, cli2.token, { quote: q2, paymentMethod: 'cash', items: [{ menuItemId: item, quantity: 2 }] });
    check('pedido de comida creado (subtotal S/ 37 lo calcula el servidor)', r.status === 201 && r.json.subtotal === 37, r.json);
    const rideB = String(r.json.ride?.id);
    await sleep(300);
    const offerB = await newCall('GET', '/rides/driver/offer', nuevo.token);
    check('el nuevo recibe la oferta (el veterano se desconectó)', offerB.json.offer?.rideId === rideB, offerB.json);
    r = await newCall('POST', `/rides/driver/offers/${offerB.json.offer?.assignmentId}/accept`, nuevo.token);
    check('el nuevo acepta', r.status === 200, r.json);
    await newCall('POST', `/rides/${rideB}/status`, nuevo.token, { status: 'DRIVER_ARRIVING' });
    await drive(newCall, nuevo.token, P.laEsperanza, P.polleria, 'nuevo → pollería');
    r = await newCall('POST', `/rides/${rideB}/status`, nuevo.token, { status: 'WAITING_FOR_OTP' });
    check('llega a la pollería', r.json.ride?.status === 'WAITING_FOR_OTP', r.json);
    const rb = await cli2Call('GET', `/rides/${rideB}`, cli2.token);
    r = await newCall('POST', `/rides/${rideB}/verify-otp`, nuevo.token, { code: String(rb.json.ride?.otpCode) });
    check('recoge la comida con el código', r.json.ride?.status === 'IN_PROGRESS', r.json);
    await drive(newCall, nuevo.token, P.polleria, P.urbCalifornia, 'nuevo → cliente');
    const rb2 = await cli2Call('GET', `/rides/${rideB}`, cli2.token);
    r = await newCall('POST', `/rides/${rideB}/verify-delivery-otp`, nuevo.token, { code: String(rb2.json.ride?.deliveryOtpCode) });
    check('comida entregada', r.json.ride?.status === 'COMPLETED', r.json);
    const [movB] = await pool.query<RowDataPacket[]>(`SELECT amount FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [rideB]);
    check('al nuevo no se le cobra comisión (sus 14 días gratis)', movB.length === 0, movB);

    // =============================================================== 5. Cancelación
    scene('5. El cliente cancela mientras se busca motorizado');
    const q3 = (await cliCall('POST', '/pricing/quote', cli.token, {
      originLat: P.avEspana.lat, originLng: P.avEspana.lng, destLat: P.plaza.lat, destLng: P.plaza.lng,
      originAddress: 'Av. España, Trujillo', destAddress: 'Plaza de Armas, Trujillo',
    })).json.quote as J;
    r = await cliCall('POST', '/rides/request', cli.token, { quote: q3, paymentMethod: 'cash' });
    const rideC = String(r.json.ride?.id);
    await sleep(300);
    const offerC = await newCall('GET', '/rides/driver/offer', nuevo.token);
    check('el pedido se ofrece al nuevo', offerC.json.offer?.rideId === rideC, offerC.json);
    r = await cliCall('POST', `/rides/${rideC}/cancel`, cli.token, { reason: 'Ya no lo necesito' });
    check('el cliente cancela', r.json.ride?.status === 'CANCELLED', r.json);
    const offerC2 = await newCall('GET', '/rides/driver/offer', nuevo.token);
    check('la oferta desaparece del motorizado', !offerC2.json.offer, offerC2.json);

    // =============================================================== 6. Ritmo real del celular
    scene('6. Ritmo real de la app del motorizado durante 15 minutos de pedido');
    // DriverHome.tsx: con pedido envía GPS cada 2.5 s (o al moverse 15 m), y consulta el pedido
    // cada 30 s con WebSocket (cada 5 s sin él). Dos motorizados salen por la MISMA IP de datos
    // móviles, como pasa con los operadores. Cada uno simula 15 min de pedido.
    const sharedIpCall = phoneClient();
    const quarter = 15 * 60;
    const gpsCalls = Math.floor(quarter / 2.5);
    const pollCalls = Math.floor(quarter / 5); // peor caso: WebSocket caído
    const rhythm = async (token: string, at: Pt) => {
      let first429 = 0;
      let sent = 0;
      const every = Math.max(1, Math.round((gpsCalls + pollCalls) / pollCalls));
      for (let i = 0; i < gpsCalls + pollCalls && !first429; i++) {
        const res = i % every === 0
          ? await sharedIpCall('GET', '/rides/active', token)
          : await sharedIpCall('POST', '/rides/driver/presence', token, { ...at, online: true });
        sent++;
        if (res.status === 429) first429 = sent;
      }
      return first429;
    };
    const blockVet = await rhythm(vet.token, P.avEspana);
    const blockNew = await rhythm(nuevo.token, P.urbCalifornia);
    step(`cada motorizado envió ~${gpsCalls + pollCalls} llamadas en "15 min" desde la misma IP; primer bloqueo: veterano ${blockVet || 'ninguno'}, nuevo ${blockNew || 'ninguno'}`);
    check('un motorizado con pedido no queda bloqueado por el límite de llamadas',
      blockVet === 0, { primerBloqueoEnLlamada: blockVet, minutoAprox: blockVet ? +(blockVet * 2.5 / 60).toFixed(1) : null });
    check('dos motorizados con la misma IP no se gastan el límite entre ellos', blockNew === 0, { primerBloqueoEnLlamada: blockNew });

    // Sin sesión (registro, login) el límite por IP sigue igual: 100 cada 15 min.
    const anonCall = phoneClient();
    let anon429 = 0;
    for (let i = 1; i <= 110 && !anon429; i++) {
      const res = await anonCall('GET', '/rides/active');
      if (res.status === 429) anon429 = i;
    }
    check('sin sesión, una misma IP sigue limitada a 100 llamadas / 15 min', anon429 === 101, { primerBloqueoEnLlamada: anon429 });
  } finally {
    for (const ws of sockets) ws.close();
    hub.close();
    server.close();
    await closePool();
  }

  const header = [
    '# Bitácora del simulador ZÉNITH',
    '',
    `Base de prueba: \`${DB}\` · ${new Date().toISOString()}`,
    '',
    `**Resultado: ${passed} PASS, ${failed} FAIL**`,
  ];
  fs.writeFileSync(path.join(OUT, 'bitacora-simulacion.md'), [...header, ...log].join('\n') + '\n');
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
