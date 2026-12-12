/**
 * Prueba de punta a punta de RUTA ZÉNITH MULTIPUNTOS contra MySQL/MariaDB real.
 * Valida la fórmula de precio contra el ejemplo del cliente (4 paradas, 7 km, sin
 * espera = S/14.00 / S/12.60), el cargo por espera, y el retorno al emprendedor
 * cuando una parada queda "No entregado".
 * Requiere: database/schema.sql + migraciones hasta 022_zenith_route.sql
 * y las variables DB_*, JWT_SECRET, OTP_SECRET (o sus *_FILE).
 * Uso: npx tsx scripts/test-zenith-route-mysql.ts
 */
import type { AddressInfo } from 'net';
import { registerVerified } from './lib/verified-register';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 500)); }
};

type J = Record<string, any>;
const EMAILS = ['prueba.rutacliente@zenith.test', 'prueba.rutamoto@zenith.test'];
const PHONES = ['+51900000081', '+51900000082'];

// Un grado de latitud recorrido en línea recta reproduce EXACTO el haversine del
// servicio (sin término de longitud), así podemos fabricar distancias exactas en km.
const R_KM = 6371;
const kmToLatStep = (km: number) => (km / R_KM) * (180 / Math.PI);
const LAT0 = -8.1116;
const LNG0 = -79.0288;
const stepAt = (km: number, n: number) => ({ address: `Parada ${n}`, lat: LAT0 + kmToLatStep(km) * n, lng: LNG0 });

const cleanup = async () => {
  const pool = getPool();
  const [u] = await pool.query<import('mysql2').RowDataPacket[]>(
    `SELECT id FROM users WHERE email IN (${EMAILS.map(() => '?').join(',')})`, EMAILS
  );
  const ids = u.map((r) => r.id as string);
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const [routes] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM zenith_routes WHERE requester_id IN (${ph})`, ids);
    const rIds = routes.map((r) => r.id as string);
    if (rIds.length) {
      const rp = rIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM wallet_movements WHERE ride_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM zenith_route_stops WHERE route_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM zenith_routes WHERE id IN (${rp})`, rIds);
    }
    await pool.query(`DELETE FROM drivers_online WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM wallets WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_profiles WHERE user_id IN (${ph})`, ids);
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
    return { status: r.status, json: (await r.json()) as J };
  };
  const register = async (email: string, phone: string, name: string, role: 'CLIENTE' | 'MOTORIZADO') => {
    const r = await registerVerified(call, email, phone, name, role);
    return { token: String(r.json.accessToken), id: String(r.json.user?.id) };
  };
  const notDelivered = async (token: string, routeId: string, seq: number) => {
    const form = new FormData();
    form.set('evidence', new Blob([Buffer.from('fake-jpg-bytes')], { type: 'image/jpeg' }), 'evidencia.jpg');
    const r = await fetch(`${base}/zenith-route/${routeId}/stops/${seq}/not-delivered`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    return { status: r.status, json: (await r.json()) as J };
  };
  const goOnline = async (token: string) => {
    await pool.query('UPDATE drivers_online SET last_active = NOW(3) - INTERVAL 10 MINUTE'); // vuelve manejando (ver moveTo)
    return call('POST', '/rides/driver/presence', token, { lat: LAT0, lng: LNG0, online: true });
  };
  // Candado GPS de 150 m en cada parada: el motorizado tiene que estar ahí para llegar o cerrarla.
  // El servidor rechaza saltos de GPS imposibles (GPS falso). Para "manejar" hasta la parada en la prueba,
  // se corre hacia atrás la última hora de GPS del motorizado (10 min) antes de mandar la nueva posición.
  const moveTo = async (token: string, p: { lat: number; lng: number }) => {
    await pool.query('UPDATE drivers_online SET last_active = NOW(3) - INTERVAL 10 MINUTE');
    return call('POST', '/rides/driver/presence', token, { lat: p.lat, lng: p.lng, online: true });
  };

  try {
    const cli = await register(EMAILS[0], PHONES[0], 'Contratante Ruta', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Moto Ruta', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id = ?`, [drv.id]);

    // ---------------------------------------------------------------- A) Fórmula de precio
    console.log('Validación de fórmula: 4 paradas, 7 km, sin espera = S/14.00 cliente, S/12.60 motorizado');
    const pickup = { address: 'Recojo', lat: LAT0, lng: LNG0 };
    const dropoffs4 = [1.75, 1.75, 1.75, 1.75].reduce<{ address: string; lat: number; lng: number }[]>((acc, km, i) => {
      const prevLat = i === 0 ? pickup.lat : acc[i - 1].lat;
      acc.push({ address: `Entrega ${i + 1}`, lat: prevLat + kmToLatStep(km), lng: LNG0 });
      return acc;
    }, []);
    let r = await call('POST', '/zenith-route/quote', cli.token, { pickup, dropoffs: dropoffs4 });
    check('4 paradas detectadas', r.json.quote?.stopsCount === 4, r.json);
    check('7.00 km total (±1cm de margen por redondeo)', Math.abs(r.json.quote?.totalKm - 7) < 0.01, r.json.quote);
    check('precio cerrado S/14.00', r.json.quote?.quotedPrice === 14, r.json.quote);
    check('ganancia neta del motorizado S/12.60 (comisión 10%)', r.json.quote?.driverNetEstimate === 12.6, r.json.quote);

    // ---------------------------------------------------------------- B) Ruta completa sin espera ni incidencias
    console.log('Ruta completa de punta a punta: oferta, aceptar, iniciar y entregar las 4 paradas');
    await goOnline(drv.token);
    r = await call('POST', '/zenith-route/request', cli.token, { pickup, dropoffs: dropoffs4 });
    check('crea la ruta y la ofrece a un motorizado', r.status === 201 && r.json.route?.status === 'OFFERED', r.json);
    const routeId = String(r.json.route.id);

    r = await call('POST', `/zenith-route/${routeId}/accept`, drv.token);
    check('el motorizado acepta', r.status === 200 && r.json.route?.status === 'DRIVER_ASSIGNED', r.json);
    const [busyRow] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT status, current_ride_id FROM drivers_online WHERE driver_id = ?', [drv.id]);
    check('el motorizado queda BUSY para el despacho normal mientras hace la ruta', busyRow[0]?.status === 'BUSY' && busyRow[0]?.current_ride_id === routeId, busyRow[0]);

    r = await call('POST', `/zenith-route/${routeId}/start`, drv.token);
    check('inicia la ruta', r.status === 200 && r.json.route?.status === 'IN_PROGRESS', r.json);

    for (let seq = 1; seq <= 4; seq++) {
      await moveTo(drv.token, dropoffs4[seq - 1]);
      await call('POST', `/zenith-route/${routeId}/stops/${seq}/arrive`, drv.token);
      r = await call('POST', `/zenith-route/${routeId}/stops/${seq}/delivered`, drv.token);
      check(`parada ${seq} entregada`, r.status === 200 && r.json.route?.stops?.find((s: J) => s.seq === seq)?.status === 'DELIVERED', r.json);
    }
    check('la ruta terminó COMPLETED', r!.json.route?.status === 'COMPLETED', r!.json.route);
    check('precio final exacto: S/14.00 (sin cargos de espera)', r!.json.route?.totalPrice === 14, r!.json.route);
    check('ganancia neta final: S/12.60', r!.json.route?.driverNet === 12.6, r!.json.route);
    const [movs] = await pool.query<import('mysql2').RowDataPacket[]>(
      `SELECT amount FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [routeId]
    );
    check('se cobró la comisión del 10% (S/1.40) al motorizado', Number(movs[0]?.amount) === 1.40, movs[0]);
    const [onlineAfter] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT status FROM drivers_online WHERE driver_id = ?', [drv.id]);
    check('el motorizado vuelve a AVAILABLE tras completar', onlineAfter[0]?.status === 'AVAILABLE', onlineAfter[0]);

    // ---------------------------------------------------------------- C) Cargo por espera
    console.log('Cargo por espera: 4 min de espera en una parada = S/0.50 extra');
    await goOnline(drv.token);
    const single = [stepAt(2, 1)]; // 2 km exactos: cabe en la base, sin km extra
    r = await call('POST', '/zenith-route/request', cli.token, { pickup, dropoffs: single });
    const routeId2 = String(r.json.route.id);
    await call('POST', `/zenith-route/${routeId2}/accept`, drv.token);
    await call('POST', `/zenith-route/${routeId2}/start`, drv.token);
    await moveTo(drv.token, single[0]);
    await call('POST', `/zenith-route/${routeId2}/stops/1/arrive`, drv.token);
    // Simula que ya pasaron 4 minutos esperando (min 4-5 = S/0.50/min).
    await pool.query(`UPDATE zenith_route_stops SET wait_started_at = NOW(3) - INTERVAL 4 MINUTE WHERE route_id = ? AND seq_order = 1`, [routeId2]);
    r = await call('POST', `/zenith-route/${routeId2}/stops/1/delivered`, drv.token);
    check('cobra S/0.50 por el minuto 4 de espera', r.json.route?.waitPrice === 0.5, r.json.route);
    check('precio final = base (S/5.00) + espera (S/0.50) = S/5.50', r.json.route?.totalPrice === 5.5, r.json.route);
    check('la ruta de 1 parada también COMPLETED', r.json.route?.status === 'COMPLETED', r.json.route);

    // ---------------------------------------------------------------- D) "Cliente no salió" + retorno
    console.log('"Cliente no salió": tope 5 min, evidencia, retorno al emprendedor como parada extra');
    await goOnline(drv.token);
    r = await call('POST', '/zenith-route/request', cli.token, { pickup, dropoffs: single });
    const routeId3 = String(r.json.route.id);
    await call('POST', `/zenith-route/${routeId3}/accept`, drv.token);
    await call('POST', `/zenith-route/${routeId3}/start`, drv.token);
    await moveTo(drv.token, single[0]);
    await call('POST', `/zenith-route/${routeId3}/stops/1/arrive`, drv.token);
    await pool.query(`UPDATE zenith_route_stops SET wait_started_at = NOW(3) - INTERVAL 6 MINUTE WHERE route_id = ? AND seq_order = 1`, [routeId3]);
    r = await notDelivered(drv.token, routeId3, 1);
    check('la parada queda "No entregado" con foto de evidencia', r.status === 200 && r.json.route?.stops?.[1]?.status === 'NOT_DELIVERED' && !!r.json.route?.stops?.[1]?.evidencePhotoPath, r.json);
    check('la espera se topa en 5 min = S/1.00 (2 min facturables)', r.json.route?.waitPrice === 1, r.json.route);
    check('la ruta sigue en curso: se generó una parada de RETORNO', r.json.route?.status === 'IN_PROGRESS' && r.json.route?.stops?.some((s: J) => s.kind === 'RETURN'), r.json.route);
    const returnStop = r.json.route.stops.find((s: J) => s.kind === 'RETURN');
    await moveTo(drv.token, pickup);
    r = await call('POST', `/zenith-route/${routeId3}/stops/${returnStop.seq}/delivered`, drv.token);
    check('al cerrar el retorno, la ruta termina COMPLETED', r.json.route?.status === 'COMPLETED', r.json.route);
    check('precio final: base S/5.00 + espera S/1.00 + retorno S/1.00 = S/7.00', r.json.route?.totalPrice === 7, r.json.route);
  } finally {
    await cleanup();
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
