/**
 * Kit del simulador ZÉNITH: servidor de prueba, "celulares" (bots), GPS falso y bitácora.
 * Lo usa scripts/sim/dia-normal.ts. Nada sale a internet ni toca producción.
 */
import type { AddressInfo } from 'net';
import type { Server } from 'http';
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
import { DispatchService } from '../../server/services/dispatch.service';
import { WaitEscalationService } from '../../server/services/wait-escalation.service';
import { ScheduledTaxiService } from '../../server/services/scheduled-taxi.service';

// ------------------------------------------------------------------ candados de seguridad
export const DB = process.env.DB_NAME || '';
export const guard = () => {
  if (!DB || DB === 'shocos_zenith' || !/sim|test|prueba|zt/i.test(DB)) {
    console.error(`El simulador solo corre en una base de prueba (nombre con "sim"/"test"). DB_NAME="${DB}" no se acepta.`);
    process.exit(2);
  }
  if (process.env.NODE_ENV === 'production') {
    console.error('El simulador no corre con NODE_ENV=production.');
    process.exit(2);
  }
  setEmailSender({ async send() { /* correo simulado */ } });
};

export type J = Record<string, any>;
export type Pt = { lat: number; lng: number };

// ------------------------------------------------------------------ bitácora
export class Logbook {
  lines: string[] = [];
  passed = 0;
  failed = 0;
  findings: string[] = [];
  private t0 = Date.now();
  stamp() { return `${((Date.now() - this.t0) / 1000).toFixed(1).padStart(5)} s`; }
  say(line: string) { console.log(line); this.lines.push(line); }
  scene(title: string) { this.say(''); this.say(`## ${title}`); }
  step(text: string) { this.say(`- ${this.stamp()} · ${text}`); }
  check(name: string, cond: boolean, extra?: unknown) {
    if (cond) { this.passed++; this.say(`  [PASS] ${name}`); }
    else {
      this.failed++;
      this.say(`  [FAIL] ${name} ${extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)}`);
      this.findings.push(name);
    }
    return cond;
  }
  /** Observación: no es falla de código, es algo de negocio que conviene decidir. */
  note(text: string) { this.say(`  [OJO] ${text}`); }
  write(out: string, file: string, title: string) {
    fs.mkdirSync(out, { recursive: true });
    const header = [
      `# ${title}`, '', `Base de prueba: \`${DB}\` · ${new Date().toISOString()}`, '',
      `**Resultado: ${this.passed} PASS, ${this.failed} FAIL**`,
      ...(this.findings.length ? ['', 'Fallas:', ...this.findings.map((f) => `- ${f}`)] : []),
    ];
    fs.writeFileSync(path.join(out, file), [...header, ...this.lines].join('\n') + '\n');
  }
}

// ------------------------------------------------------------------ Trujillo
export const P = {
  plaza: { lat: -8.1116, lng: -79.0288 },
  avEspana: { lat: -8.0990, lng: -79.0380 },
  mallPlaza: { lat: -8.1190, lng: -79.0215 },
  laEsperanza: { lat: -8.0780, lng: -79.0480 },
  polleria: { lat: -8.1090, lng: -79.0300 },
  urbCalifornia: { lat: -8.1240, lng: -79.0410 },
  elPorvenir: { lat: -8.0800, lng: -79.0010 },
  huanchaco: { lat: -8.0790, lng: -79.1170 },   // ~10 km: fuera del radio de 6 km
  laLibertad: { lat: -8.1150, lng: -79.0330 },
  realPlaza: { lat: -8.1050, lng: -79.0220 },
  primavera: { lat: -8.1180, lng: -79.0380 },
  sanAndres: { lat: -8.1060, lng: -79.0400 },
  mansiche: { lat: -8.1000, lng: -79.0330 },
  santaMaria: { lat: -8.1230, lng: -79.0300 },
};
export const meters = (a: Pt, b: Pt) => {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
};
export const bearing = (a: Pt, b: Pt) => Math.round((Math.atan2(b.lng - a.lng, b.lat - a.lat) * 180 / Math.PI + 360) % 360);
/** Un punto a `m` metros al norte de `p` (para pararse "cerca" sin estar encima). */
export const north = (p: Pt, m: number): Pt => ({ lat: p.lat + m / 111_320, lng: p.lng });
export const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

// 1x1 PNG para las fotos de evidencia.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

export type Bot = {
  name: string; id: string; token: string; phone: string;
  call: (method: string, p: string, body?: unknown) => Promise<{ status: number; json: J }>;
  at: Pt;
  ws?: WebSocket; events: J[];
  setToken: (t: string) => void;
};

/** Arranca el servidor como en producción (despacho, espera, reservas), contra la base de prueba. */
export const startWorld = async (log: Logbook) => {
  const pool = getPool();
  for (const [k, v] of [['platform_commission_rate', '0.10'], ['commission_min_amount', '0.50'], ['new_driver_free_days', '14']]) {
    await pool.query('INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)', [k, v]);
  }
  // El freno de GPS falso va con su valor normal (una prueba por módulo que se cortó pudo dejarlo apagado).
  await pool.query(`DELETE FROM app_settings WHERE setting_key = 'gps_max_speed_kmh'`);
  // Los ajustes del taxi fuera de la ciudad parten sin valor (los fija el dueño); cada escena pone los suyos.
  await pool.query(`DELETE FROM app_settings WHERE setting_key LIKE 'taxi\\_out\\_%'`);
  clearSettingsCache();
  // Nadie de corridas anteriores queda conectado: cada escena arma su propia flota.
  await pool.query(`UPDATE drivers_online SET status = 'OFFLINE' WHERE status <> 'BUSY'`);
  await pool.query(`UPDATE rides SET status = 'CANCELLED' WHERE status IN ('SEARCHING_DRIVER')`);

  const server: Server = createApp().listen(0);
  const hub = new RealtimeHub(['/ws']).attach(server);
  DispatchService.startSweeper();
  WaitEscalationService.startSweeper();
  ScheduledTaxiService.startSweeper();
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/api`;
  let ipSeq = 10;
  const used = new Set<string>();
  const sockets: WebSocket[] = [];

  const newPhone = () => {
    let d = '';
    do { d = '9' + String(Math.floor(10_000_000 + Math.random() * 89_999_999)); } while (used.has(d));
    used.add(d);
    return d;
  };

  const caller = (ip: string, tokenRef: { token: string }) => async (method: string, p: string, body?: unknown) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(tokenRef.token ? { Authorization: `Bearer ${tokenRef.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json: J = {};
    try { json = (await r.json()) as J; } catch { /* sin cuerpo */ }
    return { status: r.status, json };
  };

  const listen = (bot: Bot) => new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('message', (raw) => {
      const e = JSON.parse(String(raw)) as J;
      bot.events.push(e);
      if (e.type === 'ready') resolve();
    });
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: bot.token })));
    ws.on('error', reject);
    bot.ws = ws;
    sockets.push(ws);
  });

  /** Registra un "celular" nuevo con su propia IP y su WebSocket abierto. */
  const person = async (name: string, role: 'CLIENTE' | 'MOTORIZADO', at: Pt = P.plaza): Promise<Bot> => {
    const ip = `10.78.${Math.floor(ipSeq / 250)}.${(ipSeq++ % 250) + 1}`;
    const ref = { token: '' };
    const anon = caller(ip, ref);
    const phone = newPhone();
    const r = await registerVerified((m, p, _t, b) => anon(m, p, b), null, phone, name, role);
    ref.token = String(r.json.accessToken || '');
    const bot: Bot = { name, id: String(r.json.user?.id), token: ref.token, phone, call: caller(ip, ref), at, events: [], setToken: (t: string) => { ref.token = t; bot.token = t; } };
    if (!bot.id || bot.id === 'undefined') throw new Error(`No se pudo registrar a ${name}: ${JSON.stringify(r.json).slice(0, 200)}`);
    await listen(bot);
    return bot;
  };

  // Admin: hoy se marca a mano en phpMyAdmin.
  const admin = await person('Admin Simulador', 'CLIENTE');
  await pool.query('UPDATE users SET is_admin = 1 WHERE id = ?', [admin.id]);
  const relog = await admin.call('POST', '/auth/login', { phone: admin.phone, password: 'clave123' });
  admin.setToken(String(relog.json.accessToken || '')); // el token nuevo trae el permiso de admin
  admin.ws?.close();
  admin.events = [];
  await listen(admin);
  log.check('el admin entra con celular + clave', !!admin.token && relog.status === 200, relog.json);

  /** Motorizado aprobado (MOTO o AUTO). `veteran` = ya pasó sus 14 días gratis. */
  const driver = async (name: string, at: Pt, opts: { auto?: boolean; veteran?: boolean; online?: boolean } = {}) => {
    const d = await person(name, 'MOTORIZADO', at);
    await pool.query(`UPDATE driver_profiles SET vehicle_category = ?, vehicle_plate = ? WHERE user_id = ?`,
      [opts.auto ? 'AUTO' : 'MOTO', `S${d.phone.slice(-6)}`, d.id]);
    if (opts.auto) {
      const future = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
      await pool.query(
        `INSERT INTO driver_taxi_checklist
           (user_id, dni_number, dni_photo_path, license_category, soat_expiry, soat_photo_path,
            technical_review_expiry, technical_review_photo_path, tuc_number, tuc_photo_path,
            vehicle_front_photo_path, vehicle_side_photo_path, vehicle_plate_photo_path, face_photo_path, submitted_at)
         VALUES (?, ?, 'x', 'A-IIA', ?, 'x', ?, 'x', 'TUC-1', 'x', 'x', 'x', 'x', 'x', NOW(3))`,
        [d.id, d.phone.slice(-8), future, future]
      );
    }
    const ok = await admin.call('POST', `/admin/drivers/${d.id}/approve`);
    if (ok.status !== 200) throw new Error(`No se pudo aprobar a ${name}: ${JSON.stringify(ok.json)}`);
    if (opts.veteran) await pool.query('UPDATE driver_profiles SET reviewed_at = NOW(3) - INTERVAL 30 DAY WHERE user_id = ?', [d.id]);
    if (opts.online !== false) await gps(d, at);
    return d;
  };

  /** Una posición GPS (lo que la app manda cada 2.5 s con pedido o cada 15 s libre). */
  const gps = async (d: Bot, at: Pt, online = true) => {
    // El servidor rechaza saltos imposibles (GPS falso). Cuando el bot "aparece" lejos de su última
    // posición, se simula el viaje: se corre su última hora de GPS hacia atrás lo que tardaría una
    // moto a 30 km/h en recorrer esa distancia.
    if (d.at && meters(d.at, at) >= 500) {
      const secs = Math.ceil((meters(d.at, at) / 1000) / 30 * 3600);
      await pool.execute('UPDATE drivers_online SET last_active = NOW(3) - INTERVAL ? SECOND WHERE driver_id = ?', [secs, d.id]);
    }
    d.at = at;
    return d.call('POST', '/rides/driver/presence', { ...at, online, heading: 0, speedKmh: online ? 20 : 0 });
  };
  const offline = async (...ds: Bot[]) => { for (const d of ds) await gps(d, d.at, false); };

  /** Maneja en línea recta enviando GPS cada ~70 m. Devuelve el status de la última respuesta. */
  const drive = async (d: Bot, to: Pt, label?: string) => {
    const from = d.at;
    const dist = meters(from, to);
    const steps = Math.max(1, Math.ceil(dist / 70));
    let last: { status: number; json: J } = { status: 0, json: {} };
    for (let i = 1; i <= steps; i++) {
      const p = { lat: from.lat + (to.lat - from.lat) * (i / steps), lng: from.lng + (to.lng - from.lng) * (i / steps) };
      d.at = p;
      last = await d.call('POST', '/rides/driver/presence', { ...p, online: true, heading: bearing(from, to), speedKmh: 25 });
      if (last.status !== 200) break;
    }
    if (label) log.step(`${label}: ${dist} m en ${steps} posiciones GPS (última respuesta ${last.status})`);
    return last;
  };

  const quote = async (c: Bot, from: Pt, to: Pt, taxi = false) => {
    const r = await c.call('POST', taxi ? '/taxi/quote' : '/pricing/quote', {
      originLat: from.lat, originLng: from.lng, destLat: to.lat, destLng: to.lng,
      originAddress: 'Recojo simulado, Trujillo', destAddress: 'Destino simulado, Trujillo',
    });
    return r.json.quote as J;
  };

  /** El cliente pide un envío (o un taxi). */
  const order = async (c: Bot, from: Pt, to: Pt, taxi = false) => {
    const q = await quote(c, from, to, taxi);
    const r = await c.call('POST', taxi ? '/taxi/request' : '/rides/request', taxi
      ? { quote: q, paymentMethod: 'cash' }
      : { quote: q, paymentMethod: 'cash', delivery: { description: 'Paquete simulado', receptorName: 'Receptor Sim', receptorPhone: '944555666' } });
    await sleep(150);
    return { status: r.status, json: r.json, rideId: String(r.json.ride?.id || ''), fare: Number(q?.totalFare || 0), pickupCode: String(r.json.otpCode || '') };
  };

  const offerOf = async (d: Bot) => (await d.call('GET', '/rides/driver/offer')).json.offer as J | null;
  const accept = (d: Bot, offer: J) => d.call('POST', `/rides/driver/offers/${offer.assignmentId}/accept`);
  const ride = async (who: Bot, rideId: string) => (await who.call('GET', `/rides/${rideId}`)).json.ride as J;

  /** Recorrido completo desde "aceptado" hasta "entregado". Devuelve la última respuesta. */
  const fullTrip = async (d: Bot, c: Bot, rideId: string, pickup: Pt, dest: Pt) => {
    await d.call('POST', `/rides/${rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await drive(d, pickup);
    const arr = await d.call('POST', `/rides/${rideId}/status`, { status: 'WAITING_FOR_OTP' });
    if (arr.status !== 200) return arr;
    const r1 = await ride(c, rideId);
    const pk = await d.call('POST', `/rides/${rideId}/verify-otp`, { code: String(r1?.otpCode) });
    if (pk.status !== 200) return pk;
    await drive(d, dest);
    const r2 = await ride(c, rideId);
    return d.call('POST', `/rides/${rideId}/verify-delivery-otp`, { code: String(r2?.deliveryOtpCode) });
  };

  /** Sube una foto de evidencia (la app la toma con la cámara). */
  const photo = async (d: Bot, rideId: string, stage: string) => {
    const fd = new FormData();
    fd.append('stage', stage);
    fd.append('lat', String(d.at.lat));
    fd.append('lng', String(d.at.lng));
    fd.append('photo', new Blob([PNG], { type: 'image/png' }), 'foto.png');
    const r = await fetch(`${base}/rides/${rideId}/evidence`, { method: 'POST', headers: { Authorization: `Bearer ${d.token}` }, body: fd });
    return r.status;
  };

  /** "Adelanta el reloj" de un pedido N segundos (en vez de esperar de verdad). */
  const ageRide = async (rideId: string, column: string, seconds: number) => {
    await pool.query(`UPDATE rides SET ${column} = ${column} - INTERVAL ? SECOND WHERE id = ?`, [seconds, rideId]);
  };
  const expireOffers = async (rideId: string) => {
    await pool.query(`UPDATE assignments SET expires_at = NOW(3) - INTERVAL 1 SECOND WHERE ride_id = ? AND status = 'OFFERED'`, [rideId]);
  };
  const row = async (sql: string, params: unknown[] = []) => (await pool.query<RowDataPacket[]>(sql, params))[0][0] as J | undefined;
  const rows = async (sql: string, params: unknown[] = []) => (await pool.query<RowDataPacket[]>(sql, params))[0] as J[];

  const close = async () => {
    DispatchService.stopSweeper();
    WaitEscalationService.stopSweeper();
    ScheduledTaxiService.stopSweeper();
    for (const ws of sockets) ws.close();
    hub.close();
    server.close();
    await sleep(100);
    await closePool();
  };

  return { pool, admin, person, driver, gps, offline, drive, quote, order, offerOf, accept, ride, fullTrip, photo, ageRide, expireOffers, row, rows, close, base };
};
export type World = Awaited<ReturnType<typeof startWorld>>;
