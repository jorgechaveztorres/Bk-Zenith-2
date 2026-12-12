/**
 * Simulador ZÉNITH — "al límite": lo que les pasa a apps como InDrive, DoorDash o Rappi
 * cuando la calle se pone difícil o alguien quiere hacer trampa.
 *
 * Hora punta extrema, doble clic y reintentos con mala señal, precios manipulados,
 * restaurantes que cierran o se quedan sin platos, rutas agrupadas, propinas y premios,
 * fraude de motorizados y clientes, datos basura, estados fuera de orden, caída del
 * servidor a mitad de pedido y fuerza bruta contra cuentas.
 *
 * Cada [FAIL] es lo que la app DEBERÍA hacer y hoy no hace. Cada [OJO] es una decisión
 * de negocio, no un error de código.
 *
 * Corre contra una base de PRUEBA. Uso (con scripts/sim/sim.env cargado):
 *   npx tsx scripts/sim/al-limite.ts
 * Bitácora: $SIM_OUT/bitacora-al-limite.md
 */
import { setWhatsappSender } from '../../server/services/whatsapp.service';
import { DispatchService } from '../../server/services/dispatch.service';
import { WaitEscalationService } from '../../server/services/wait-escalation.service';
import { ScheduledTaxiService } from '../../server/services/scheduled-taxi.service';
import { getPool } from '../../server/config/mysql';
import { clearSettingsCache } from '../../server/services/settings.service';
import { searchBoxParams, parseSearchScope } from '../../server/services/geocode.service';
import { guard, Logbook, P, north, meters, sleep, startWorld, type Bot, type J, type Pt, type World } from './kit';

guard();
const OUT = process.env.SIM_OUT || 'sim-out';
const log = new Logbook();
const check = log.check.bind(log);
const note = log.note.bind(log);
const step = log.step.bind(log);
const money = (n: unknown) => Math.round(Number(n || 0) * 100) / 100;
const waitFor = async <T>(fn: () => Promise<T | null | undefined | false>, ms = 6000, every = 200): Promise<T | null> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v as T;
    await sleep(every);
  }
  return null;
};
/** Punto aleatorio a hasta `m` metros de `p` (para repartir gente por Trujillo). */
const around = (p: Pt, m: number): Pt => {
  const r = Math.sqrt(Math.random()) * m, a = Math.random() * 2 * Math.PI;
  return { lat: p.lat + (r * Math.cos(a)) / 111_320, lng: p.lng + (r * Math.sin(a)) / (111_320 * Math.cos(p.lat * Math.PI / 180)) };
};
const LIMA: Pt = { lat: -12.0464, lng: -77.0428 };
const no500 = (rs: { status: number }[]) => rs.every((r) => r.status < 500);

const main = async () => {
  const w: World = await startWorld(log);
  const { admin } = w;
  const errors500: string[] = [];

  /** Llamada sin sesión desde cualquier IP (un atacante cambia de IP con datos móviles). */
  const raw = async (ip: string, method: string, p: string, body?: unknown, rawBody?: string) => {
    const r = await fetch(w.base + p, {
      method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    let json: J = {};
    try { json = (await r.json()) as J; } catch { /* sin cuerpo */ }
    if (r.status >= 500) errors500.push(`${method} ${p} → ${r.status}`);
    return { status: r.status, json };
  };
  /** Todos los motorizados de escenas anteriores se desconectan (cada escena arma su flota). */
  const clearFleet = async () => {
    await w.pool.query(`UPDATE drivers_online SET status = 'OFFLINE' WHERE status = 'AVAILABLE'`);
  };
  const cancelOpen = async (c: Bot) => {
    const act = (await c.call('GET', '/rides/active')).json.ride as J | null;
    if (act?.id) await c.call('POST', `/rides/${act.id}/cancel`, { reason: 'fin de escena' });
  };
  const deliveryBody = (q: J, extra: J = {}) => ({
    quote: q, paymentMethod: 'cash',
    delivery: { description: 'Paquete', receptorName: 'Receptor', receptorPhone: '944555666' }, ...extra,
  });
  /** Recorrido rápido: el GPS salta al recojo y al destino (sin pasos intermedios). */
  const fastTrip = async (d: Bot, c: Bot, rideId: string, pickup: Pt, dest: Pt) => {
    await d.call('POST', `/rides/${rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.gps(d, pickup);
    const arr = await d.call('POST', `/rides/${rideId}/status`, { status: 'WAITING_FOR_OTP' });
    if (arr.status !== 200) return arr;
    const pk = await d.call('POST', `/rides/${rideId}/verify-otp`, { code: String((await w.ride(c, rideId))?.otpCode) });
    if (pk.status !== 200) return pk;
    await w.gps(d, dest);
    return d.call('POST', `/rides/${rideId}/verify-delivery-otp`, { code: String((await w.ride(c, rideId))?.deliveryOtpCode) });
  };
  /** Un pedido completo con un solo motorizado conectado. Devuelve el id del pedido. */
  const completeOne = async (d: Bot, c: Bot, from: Pt = P.plaza, to: Pt = P.realPlaza) => {
    // El motorizado recarga antes de cada pedido para que la deuda no lo bloquee en la escena.
    await w.pool.query('UPDATE wallets SET cash_debt = 0 WHERE driver_id = ?', [d.id]);
    const o = await w.order(c, from, to);
    const offer = await waitFor(async () => { const x = await w.offerOf(d); return x?.rideId === o.rideId ? x : null; });
    if (!offer) return '';
    await w.accept(d, offer);
    const r = await fastTrip(d, c, o.rideId, from, to);
    return r.json.ride?.status === 'COMPLETED' ? o.rideId : '';
  };
  const points = async (d: Bot) => Number((await w.row('SELECT reward_points FROM driver_profiles WHERE user_id = ?', [d.id]))?.reward_points || 0);

  try {
    // ================================================================ A
    log.scene('A. Hora punta extrema: 30 motorizados y 45 pedidos en el mismo minuto');
    await clearFleet();
    const fleet: Bot[] = [];
    for (let i = 0; i < 30; i++) fleet.push(await w.driver(`Moto P${i + 1}`, around(P.plaza, 2500), { veteran: true }));
    const clients: Bot[] = [];
    for (let i = 0; i < 45; i++) clients.push(await w.person(`Cliente P${i + 1}`, 'CLIENTE', around(P.plaza, 2000)));
    step('30 motorizados conectados y 45 clientes registrados alrededor de la Plaza de Armas');
    // Primero lo más común: dos clientes tocan "Pedir" en el mismo segundo (10 veces).
    let pairFails = 0;
    for (let i = 0; i < 10; i++) {
      const pair = [clients[2 * i], clients[2 * i + 1]];
      const pq = await Promise.all(pair.map((c) => w.quote(c, c.at, around(P.plaza, 3000))));
      const pr = await Promise.all(pair.map((c, k) => c.call('POST', '/rides/request', deliveryBody(pq[k]))));
      pairFails += pr.filter((x) => x.status >= 500).length;
      for (const c of pair) await cancelOpen(c);
    }
    check('dos clientes piden en el mismo segundo (10 veces): ninguno ve "Error del servidor"', pairFails === 0, { pedidos_con_error: pairFails, de: 20 });
    const quotes = await Promise.all(clients.map((c) => w.quote(c, c.at, around(P.plaza, 3000))));
    const reqs = await Promise.all(clients.map((c, i) => c.call('POST', '/rides/request', deliveryBody(quotes[i]))));
    const firstOk = reqs.filter((r) => r.status === 201).length;
    check('45 pedidos al mismo tiempo: ninguno termina en error del servidor', no500(reqs), { creados: firstOk, con_error: reqs.filter((r) => r.status >= 500).length });
    // Los que vieron error vuelven a tocar "Pedir" (con una cotización nueva), uno por uno.
    for (let i = 0; i < clients.length; i++) {
      if (reqs[i].status === 201) continue;
      quotes[i] = await w.quote(clients[i], clients[i].at, around(P.plaza, 3000));
      reqs[i] = await clients[i].call('POST', '/rides/request', deliveryBody(quotes[i]));
    }
    const created = reqs.filter((r) => r.status === 201);
    step(`al primer intento se crearon ${firstOk} de 45; tras reintentar uno por uno, ${created.length}`);
    check('tras reintentar, los 45 pedidos existen', created.length === 45, reqs.filter((r) => r.status !== 201).map((r) => r.json.message));
    const rideIds = created.map((r) => String(r.json.ride?.id));
    const doubleOffer = await w.rows(
      `SELECT driver_id, COUNT(*) AS n FROM assignments WHERE status = 'OFFERED' AND expires_at > NOW(3) AND ride_id IN (?) GROUP BY driver_id HAVING n > 1`, [rideIds]);
    check('ningún motorizado tiene dos ofertas a la vez', doubleOffer.length === 0, doubleOffer);

    let delivered = 0, rejectedOffers = 0;
    const completedIds: string[] = [];
    for (let round = 1; round <= 4; round++) {
      await DispatchService.sweep();
      const accepted: { d: Bot; rideId: string }[] = [];
      await Promise.all(fleet.map(async (d, i) => {
        const offer = await w.offerOf(d);
        if (!offer || !rideIds.includes(String(offer.rideId))) return;
        if ((i + round) % 6 === 0) { await d.call('POST', `/rides/driver/offers/${offer.assignmentId}/reject`, { reason: 'Muy lejos' }); rejectedOffers++; return; }
        const a = await w.accept(d, offer);
        if (a.status === 200) accepted.push({ d, rideId: String(offer.rideId) });
      }));
      const trips = await Promise.all(accepted.map(async ({ d, rideId }) => {
        const ride0 = await w.row('SELECT passenger_id, origin_lat, origin_lng, destination_lat, destination_lng FROM rides WHERE id = ?', [rideId]);
        const c = clients.find((x) => x.id === String(ride0?.passenger_id))!;
        const r = await fastTrip(d, c, rideId, { lat: Number(ride0?.origin_lat), lng: Number(ride0?.origin_lng) }, { lat: Number(ride0?.destination_lat), lng: Number(ride0?.destination_lng) });
        if (r.json.ride?.status === 'COMPLETED') completedIds.push(rideId);
        return r;
      }));
      delivered += trips.filter((t) => t.json.ride?.status === 'COMPLETED').length;
      step(`ronda ${round}: ${accepted.length} aceptados, ${trips.filter((t) => t.json.ride?.status === 'COMPLETED').length} entregados`);
      if (trips.some((t) => t.status >= 500)) errors500.push('entrega en hora punta');
    }
    step(`total: ${delivered} de ${created.length} entregados en 4 rondas, ${rejectedOffers} ofertas rechazadas`);
    check('en hora punta se entregan al menos 40 de 45 pedidos', delivered >= 40, { delivered, created: created.length });
    const dupAcc = await w.rows(`SELECT ride_id, COUNT(*) AS n FROM assignments WHERE ride_id IN (?) AND status = 'ACCEPTED' GROUP BY ride_id HAVING n > 1`, [rideIds]);
    check('ningún pedido quedó con dos motorizados', dupAcc.length === 0, dupAcc);
    const twoActive = await w.rows(
      `SELECT driver_id, COUNT(*) AS n FROM rides WHERE driver_id IN (?) AND status IN ('DRIVER_ASSIGNED','DRIVER_ARRIVING','WAITING_FOR_OTP','IN_PROGRESS') GROUP BY driver_id HAVING n > 1`,
      [fleet.map((d) => d.id)]);
    check('ningún motorizado lleva dos pedidos a la vez', twoActive.length === 0, twoActive);
    if (completedIds.length) {
      const badCom = await w.rows(
        `SELECT r.id, COUNT(m.id) AS n FROM rides r LEFT JOIN wallet_movements m ON m.ride_id = r.id AND m.type = 'platform_commission'
         WHERE r.id IN (?) GROUP BY r.id HAVING n <> 1`, [completedIds]);
      check('cada entrega de hora punta cobró exactamente una comisión', badCom.length === 0, badCom);
    }
    for (const c of clients) await cancelOpen(c);
    const stuck = await w.rows(`SELECT driver_id FROM drivers_online WHERE driver_id IN (?) AND status = 'BUSY'`, [fleet.map((d) => d.id)]);
    check('al terminar la hora punta ningún motorizado queda "ocupado" sin pedido', stuck.length === 0, stuck);
    await w.offline(...fleet);

    // ================================================================ B
    log.scene('B. Doble clic y reintentos con mala señal');
    await clearFleet();
    const dB = await w.driver('Moto B (Plaza)', north(P.plaza, 150), { veteran: true });
    const cB1 = await w.person('Cliente B1 (doble clic)', 'CLIENTE');
    let q = await w.quote(cB1, P.plaza, P.realPlaza);
    let rs = await Promise.all([1, 2, 3, 4, 5].map(() => cB1.call('POST', '/rides/request', deliveryBody(q))));
    let act = await w.rows(`SELECT id FROM rides WHERE passenger_id = ? AND status IN ('SEARCHING_DRIVER','DRIVER_ASSIGNED')`, [cB1.id]);
    check('5 toques a "Pedir" con la misma cotización: no hay error del servidor', no500(rs), rs.map((r) => r.status));
    check('5 toques a "Pedir" con la misma cotización: se crea un solo pedido', act.length === 1, act);
    await cancelOpen(cB1);

    const cB2 = await w.person('Cliente B2 (reintento con señal mala)', 'CLIENTE');
    q = await w.quote(cB2, P.plaza, P.realPlaza);
    rs = await Promise.all([1, 2, 3, 4, 5].map((k) => cB2.call('POST', '/rides/request', deliveryBody(q, { idempotencyKey: `retry-${cB2.id}-${k}` }))));
    act = await w.rows(`SELECT id FROM rides WHERE passenger_id = ? AND status IN ('SEARCHING_DRIVER','DRIVER_ASSIGNED')`, [cB2.id]);
    check('5 reintentos con clave distinta (como hace la app en cada toque): sin error del servidor', no500(rs), rs.map((r) => r.status));
    check('5 reintentos con clave distinta: el cliente queda con un solo pedido activo', act.length === 1, act.map((a) => a.id));
    for (const a of act) await cB2.call('POST', `/rides/${a.id}/cancel`, { reason: 'fin' });

    const cB3 = await w.person('Cliente B3', 'CLIENTE');
    let o = await w.order(cB3, P.plaza, P.realPlaza);
    let offer = await waitFor(async () => { const x = await w.offerOf(dB); return x?.rideId === o.rideId ? x : null; });
    rs = await Promise.all([1, 2, 3].map(() => w.accept(dB, offer!)));
    const accRows = await w.rows(`SELECT id FROM assignments WHERE ride_id = ? AND status = 'ACCEPTED'`, [o.rideId]);
    check('el motorizado toca "Aceptar" 3 veces seguidas: sin error del servidor', no500(rs), rs.map((r) => [r.status, r.json.message]));
    check('3 toques a "Aceptar": una sola asignación aceptada', accRows.length === 1, accRows);
    await dB.call('POST', `/rides/${o.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.gps(dB, P.plaza);
    await dB.call('POST', `/rides/${o.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    await dB.call('POST', `/rides/${o.rideId}/verify-otp`, { code: String((await w.ride(cB3, o.rideId))?.otpCode) });
    await w.gps(dB, P.realPlaza);
    const dcode = String((await w.ride(cB3, o.rideId))?.deliveryOtpCode);
    const pts0 = await points(dB);
    rs = await Promise.all([1, 2, 3].map(() => dB.call('POST', `/rides/${o.rideId}/verify-delivery-otp`, { code: dcode })));
    const comB = await w.rows(`SELECT id FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [o.rideId]);
    check('3 toques a "Entregado" con el PIN: sin error del servidor', no500(rs), rs.map((r) => [r.status, r.json.message]));
    check('3 toques a "Entregado": una sola comisión', comB.length === 1, comB);
    check('3 toques a "Entregado": los puntos de premio suben una sola vez (+10)', (await points(dB)) - pts0 === 10, { antes: pts0, despues: await points(dB) });
    rs = await Promise.all([1, 2, 3].map(() => cB3.call('POST', `/tips/rides/${o.rideId}/tip`, { amount: 2, custody: 'DIRECT' })));
    const tipsB = await w.rows('SELECT id FROM tips WHERE ride_id = ?', [o.rideId]);
    check('3 toques a "Dar propina": sin error del servidor', no500(rs), rs.map((r) => r.status));
    check('3 toques a "Dar propina": una sola propina', tipsB.length === 1, tipsB);
    rs = await Promise.all([1, 2, 3].map(() => cB3.call('POST', `/rides/${o.rideId}/rate`, { rating: 5 })));
    const fiveB = await w.rows(`SELECT id FROM driver_reward_points_log WHERE ride_id = ? AND reason = 'FIVE_STAR'`, [o.rideId]);
    check('3 toques a "5 estrellas": sin error del servidor', no500(rs), rs.map((r) => r.status));
    check('3 toques a "5 estrellas": los puntos por 5 estrellas se dan una sola vez', fiveB.length === 1, fiveB);

    step('carrera: el cliente cancela en el mismo instante en que el motorizado acepta (5 veces)');
    let raceBad = 0, race500 = 0;
    const raceOut: string[] = [];
    for (let i = 0; i < 5; i++) {
      const c = await w.person(`Cliente B4.${i + 1} (cancela justo al aceptar)`, 'CLIENTE');
      const oo = await w.order(c, P.plaza, P.realPlaza);
      const off = await waitFor(async () => { const x = await w.offerOf(dB); return x?.rideId === oo.rideId ? x : null; });
      if (!off) { raceOut.push('sin oferta'); continue; }
      const [can, acc] = await Promise.all([c.call('POST', `/rides/${oo.rideId}/cancel`, { reason: 'ya no' }), w.accept(dB, off)]);
      if (can.status >= 500 || acc.status >= 500) race500++;
      const r = await w.row('SELECT status FROM rides WHERE id = ?', [oo.rideId]);
      const d = await w.row('SELECT status, current_ride_id FROM drivers_online WHERE driver_id = ?', [dB.id]);
      raceOut.push(`${r?.status}/${d?.status}`);
      if (r?.status === 'CANCELLED' && (d?.status === 'BUSY' || d?.current_ride_id === oo.rideId)) raceBad++;
      if (r?.status !== 'CANCELLED') await c.call('POST', `/rides/${oo.rideId}/cancel`, { reason: 'fin' });
      await w.gps(dB, north(P.plaza, 150));
    }
    step(`resultados (pedido/motorizado): ${raceOut.join(', ')}`);
    check('cancelar y aceptar a la vez: sin error del servidor', race500 === 0, race500);
    check('cancelar y aceptar a la vez: el motorizado nunca queda "ocupado" con un pedido cancelado', raceBad === 0, raceOut);

    const cB5 = await w.person('Cliente B5 (chat con señal mala)', 'CLIENTE');
    o = await w.order(cB5, P.plaza, P.realPlaza);
    offer = await waitFor(async () => { const x = await w.offerOf(dB); return x?.rideId === o.rideId ? x : null; });
    if (offer) await w.accept(dB, offer);
    rs = await Promise.all([1, 2, 3].map(() => cB5.call('POST', `/rides/${o.rideId}/chat/messages`, { message: 'Estoy en la puerta', idempotencyKey: `chat-${o.rideId}` })));
    const chatB = await w.rows('SELECT id FROM chat_messages WHERE ride_id = ?', [o.rideId]).catch(() => null);
    check('el mismo mensaje de chat reenviado 3 veces: sin error del servidor', no500(rs), rs.map((r) => r.status));
    if (chatB) check('el mismo mensaje de chat reenviado 3 veces: llega una sola vez', chatB.length === 1, chatB.length);
    else {
      const list = (await cB5.call('GET', `/rides/${o.rideId}/chat/messages`)).json.messages as J[] | undefined;
      check('el mismo mensaje de chat reenviado 3 veces: llega una sola vez', (list || []).filter((m) => /puerta/.test(String(m.message ?? m.text))).length === 1, list?.length);
    }
    await cB5.call('POST', `/rides/${o.rideId}/cancel`, { reason: 'fin' });
    await w.offline(dB);

    // ================================================================ C
    log.scene('C. Precio y cotización manipulados');
    await clearFleet();
    const cC = await w.person('Cliente C (tramposo)', 'CLIENTE');
    q = await w.quote(cC, P.plaza, P.realPlaza);
    let r = await cC.call('POST', '/rides/request', deliveryBody({ ...q, totalFare: 0.5 }));
    check('cambiar el precio de la cotización a S/ 0.50 se rechaza', r.status === 400, r.json);
    const qt = await w.quote(cC, P.plaza, P.realPlaza, true);
    r = await cC.call('POST', '/rides/request', deliveryBody(qt));
    check('usar una cotización de TAXI para pedir un envío se rechaza', r.status === 400, r.json);
    r = await cC.call('POST', '/rides/request', deliveryBody(q, { idempotencyKey: 'c-uso-1' }));
    await cC.call('POST', `/rides/${r.json.ride?.id}/cancel`, { reason: 'me equivoqué' });
    r = await cC.call('POST', '/rides/request', deliveryBody(q, { idempotencyKey: 'c-uso-2' }));
    check('una cotización ya usada no sirve para un segundo pedido (precio congelado)', r.status === 409, { status: r.status, msg: r.json.message, ride: r.json.ride?.id });
    if (r.json.ride?.id) await cC.call('POST', `/rides/${r.json.ride.id}/cancel`, { reason: 'fin' });
    r = await cC.call('POST', '/pricing/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: LIMA.lat, destLng: LIMA.lng, originAddress: 'Plaza', destAddress: 'Lima' });
    check('un envío en moto de Trujillo a Lima (560 km) se rechaza por estar fuera de cobertura', r.status === 400, { status: r.status, precio: r.json.quote?.totalFare, km: r.json.quote?.distanceKm });
    // Taxi (decisión de Kike, 12-12): sale de Trujillo hacia cualquier punto del Perú; moto, solo dentro de la ciudad.
    const taxiFuera: [string, number, number][] = [['Virú', -8.4140, -78.7520], ['Chiclayo', -6.7714, -79.8409], ['Lima', LIMA.lat, LIMA.lng]];
    for (const [n, la, lo] of taxiFuera) {
      r = await cC.call('POST', '/taxi/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: la, destLng: lo, originAddress: 'Plaza', destAddress: n });
      check(`un taxi de Trujillo a ${n} se acepta (sale de la ciudad)`, r.status === 200, { status: r.status, msg: r.json.message, precio: r.json.quote?.totalFare });
    }
    // Tarifa fuera de la ciudad: sin el techo de S/ 120 de la ciudad, y con tope de km si el dueño lo fija.
    r = await cC.call('POST', '/taxi/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: LIMA.lat, destLng: LIMA.lng, originAddress: 'Plaza', destAddress: 'Lima' });
    check('el taxi de Trujillo a Lima sale marcado como fuera de la ciudad y no se corta en S/ 120', r.json.quote?.outOfCity === true && Number(r.json.quote?.normalFare) > 120, { fuera: r.json.quote?.outOfCity, tarifa: r.json.quote?.normalFare, km: r.json.quote?.distance });
    r = await cC.call('POST', '/taxi/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: -8.0790, destLng: -79.1170, originAddress: 'Plaza', destAddress: 'Huanchaco' });
    check('un taxi de la Plaza a Huanchaco no sale de la ciudad (tarifa de la ciudad)', r.status === 200 && r.json.quote?.outOfCity === false, { fuera: r.json.quote?.outOfCity, tarifa: r.json.quote?.normalFare });
    {
      // Valores de prueba, no de negocio: solo comprueban que los ajustes se aplican.
      const pool = getPool();
      const setS = async (k: string, v: string | null) => {
        if (v === null) await pool.query('DELETE FROM app_settings WHERE setting_key = ?', [k]);
        else await pool.query('INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)', [k, v]);
        clearSettingsCache();
      };
      r = await cC.call('POST', '/taxi/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: -8.4140, destLng: -78.7520, originAddress: 'Plaza', destAddress: 'Virú' });
      const viruDefault = Number(r.json.quote?.normalFare);
      await setS('taxi_out_price_km', '9');
      r = await cC.call('POST', '/taxi/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: -8.4140, destLng: -78.7520, originAddress: 'Plaza', destAddress: 'Virú' });
      check('el precio por km fuera de la ciudad (taxi_out_price_km) cambia la tarifa a Virú', Number(r.json.quote?.normalFare) > viruDefault, { antes: viruDefault, despues: r.json.quote?.normalFare });
      await setS('taxi_out_price_km', null);
      await setS('taxi_out_max_km', '300');
      r = await cC.call('POST', '/taxi/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: LIMA.lat, destLng: LIMA.lng, originAddress: 'Plaza', destAddress: 'Lima' });
      check('con un tope de 300 km fuera de la ciudad, el taxi a Lima se rechaza', r.status === 400, { status: r.status, msg: r.json.message });
      r = await cC.call('POST', '/taxi/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: -8.4140, destLng: -78.7520, originAddress: 'Plaza', destAddress: 'Virú' });
      check('con ese mismo tope, el taxi a Virú se acepta', r.status === 200, { status: r.status, msg: r.json.message });
      await setS('taxi_out_max_km', null);
    }
    {
      // El conductor ve que el viaje sale de la ciudad ANTES de aceptar (y puede rechazarlo sin castigo).
      await clearFleet();
      await cancelOpen(cC);
      const dOut = await w.driver('Auto C (oferta a Virú)', north(P.plaza, 150), { auto: true, veteran: true });
      const oOut = await w.order(cC, P.plaza, { lat: -8.4140, lng: -78.7520 }, true);
      const offOut = await waitFor(async () => { const x = await w.offerOf(dOut); return x?.rideId === oOut.rideId ? x : null; });
      check('la oferta de un taxi a Virú le avisa al conductor que sale de Trujillo, antes de aceptar',
        offOut?.outOfCity === true && String(offOut?.outOfCityNotice || '').includes('Trujillo'), { pedido: oOut.status, fuera: offOut?.outOfCity, aviso: offOut?.outOfCityNotice });
      if (offOut) await dOut.call('POST', `/rides/driver/offers/${offOut.assignmentId}/reject`);
      await cancelOpen(cC);
      const oIn = await w.order(cC, P.plaza, P.realPlaza, true);
      const offIn = await waitFor(async () => { const x = await w.offerOf(dOut); return x?.rideId === oIn.rideId ? x : null; });
      check('la oferta de un taxi dentro de Trujillo no trae ese aviso', offIn?.outOfCity === false && offIn?.outOfCityNotice === null, { pedido: oIn.status, fuera: offIn?.outOfCity });
      if (offIn) await dOut.call('POST', `/rides/driver/offers/${offIn.assignmentId}/reject`);
      await cancelOpen(cC);
      await clearFleet();
    }
    {
      // Buscador: la moto busca solo en la ciudad; el destino del taxi (alcance=pais) busca en todo el Perú.
      const ciudad = searchBoxParams('plaza de armas', parseSearchScope(undefined));
      const pais = searchBoxParams('plaza de armas', parseSearchScope('pais'));
      check('el buscador de direcciones busca solo en Trujillo por defecto y en todo el Perú con alcance=pais',
        Boolean(ciudad.bbox) && !pais.bbox && pais.country === 'PE', { ciudad: ciudad.bbox, pais: pais.bbox ?? 'sin recuadro', paisCodigo: pais.country });
      r = await cC.call('GET', '/geo/search?q=ab&alcance=pais');
      check('el buscador con alcance=pais sigue pidiendo al menos 3 letras (400, no error del servidor)', r.status === 400, { status: r.status });
    }
    r = await cC.call('POST', '/taxi/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: -2.1900, destLng: -79.8900, originAddress: 'Plaza', destAddress: 'Guayaquil' });
    check('un taxi de Trujillo a Guayaquil (Ecuador) se rechaza: el destino está fuera del Perú', r.status === 400, { status: r.status, msg: r.json.message });
    r = await cC.call('POST', '/taxi/quote', { originLat: -8.4140, originLng: -78.7520, destLat: P.plaza.lat, destLng: P.plaza.lng, originAddress: 'Virú', destAddress: 'Plaza' });
    check('un taxi que recoge en Virú (fuera de una ciudad en operación) se rechaza', r.status === 400, { status: r.status, msg: r.json.message });
    r = await cC.call('POST', '/pricing/quote', { originLat: LIMA.lat, originLng: LIMA.lng, destLat: -12.1200, destLng: -77.0300, originAddress: 'Plaza Mayor de Lima', destAddress: 'Miraflores' });
    check('Lima ya no está en operación: un envío en moto dentro de Lima se rechaza', r.status === 400, { status: r.status, msg: r.json.message });
    r = await cC.call('POST', '/taxi/quote', { originLat: LIMA.lat, originLng: LIMA.lng, destLat: -12.1200, destLng: -77.0300, originAddress: 'Plaza Mayor de Lima', destAddress: 'Miraflores' });
    check('Lima ya no está en operación: un taxi dentro de Lima se rechaza', r.status === 400, { status: r.status, msg: r.json.message });
    // Cobertura de Trujillo (decisión de Kike, 12-12): los distritos, balnearios y El Milagro entran; Virú y Chocope no.
    const dentro: [string, number, number][] = [
      ['Huanchaco', -8.0790, -79.1170], ['Huanchaco (playa norte)', -8.0560, -79.1360], ['Víctor Larco', -8.1300, -79.0400],
      ['La Esperanza', -8.0770, -79.0450], ['El Porvenir', -8.0820, -78.9990], ['Florencia de Mora', -8.0830, -79.0220],
      ['Alto Trujillo', -8.0480, -78.9850], ['Laredo', -8.0900, -78.9600], ['Moche', -8.1700, -79.0090], ['Salaverry', -8.2250, -78.9760],
      ['El Milagro', -8.0284, -79.0672], ['El Milagro (zona industrial, borde norte)', -7.9900, -79.0700],
    ];
    const fuera: [string, number, number][] = [['Virú', -8.4140, -78.7520], ['Chocope', -7.7920, -79.2210]];
    const covBad: string[] = [];
    for (const [n, la, lo] of dentro) {
      r = await cC.call('POST', '/pricing/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: la, destLng: lo, originAddress: 'Plaza', destAddress: n });
      if (r.status !== 200) covBad.push(`${n}: ${r.status}`);
    }
    check('un envío de la Plaza a Huanchaco, Víctor Larco, La Esperanza, El Porvenir, Florencia de Mora, Alto Trujillo, Laredo, Moche, Salaverry y El Milagro se acepta', covBad.length === 0, covBad);
    r = await cC.call('POST', '/taxi/quote', { originLat: -8.0790, originLng: -79.1170, destLat: -8.2250, destLng: -78.9760, originAddress: 'Huanchaco', destAddress: 'Salaverry' });
    check('un taxi de Huanchaco a Salaverry se acepta', r.status === 200, { status: r.status, msg: r.json.message });
    r = await cC.call('POST', '/taxi/quote', { originLat: -8.0284, originLng: -79.0672, destLat: -8.2250, destLng: -78.9760, originAddress: 'El Milagro', destAddress: 'Salaverry' });
    check('un taxi de El Milagro a Salaverry se acepta', r.status === 200, { status: r.status, msg: r.json.message });
    for (const [n, la, lo] of fuera) {
      r = await cC.call('POST', '/pricing/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: la, destLng: lo, originAddress: 'Plaza', destAddress: n });
      check(`un envío en moto de la Plaza a ${n} se rechaza por estar fuera de la ciudad`, r.status === 400, { status: r.status, msg: r.json.message });
    }
    r = await cC.call('POST', '/pricing/quote', { originLat: 'abc', originLng: P.plaza.lng, destLat: P.realPlaza.lat, destLng: P.realPlaza.lng });
    check('coordenadas basura ("abc") en la cotización: 400, no error del servidor', r.status === 400, r);
    r = await cC.call('POST', '/pricing/quote', { originLat: 999, originLng: P.plaza.lng, destLat: P.realPlaza.lat, destLng: P.realPlaza.lng });
    check('latitud imposible (999) en la cotización: 400', r.status === 400, r);
    r = await cC.call('POST', '/pricing/quote', { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: P.plaza.lat, destLng: P.plaza.lng, originAddress: 'Plaza', destAddress: 'Plaza' });
    note(`Un envío con recojo y destino en el mismo punto (0 m) se cotiza en S/ ${money(r.json.quote?.totalFare)} (respuesta ${r.status}). Conviene pedir una distancia mínima.`);

    // ================================================================ D
    log.scene('D. Restaurante: cierra, se queda sin platos, cambia precios');
    await clearFleet();
    const dD = await w.driver('Moto D', north(P.polleria, 200), { veteran: true });
    const owner = await w.person('Dueña Pollería La Plaza', 'CLIENTE', P.polleria);
    const rest = await owner.call('POST', '/restaurants/mine', { name: 'Pollería La Plaza', address: 'Jr. Pizarro 500', lat: P.polleria.lat, lng: P.polleria.lng, city: 'Trujillo' });
    const restId = String(rest.json.restaurant?.id || '');
    check('la dueña publica su restaurante', rest.status === 201 && !!restId, rest.json);
    const add = async (name: string, price: number, isAvailable = true) => (await owner.call('POST', `/restaurants/${restId}/menu`, { name, price, isAvailable })).json.item as J;
    const pollo = await add('1/4 Pollo a la brasa', 25);
    const gaseosa = await add('Inca Kola 1 L', 6);
    const ceviche = await add('Ceviche (agotado)', 30, false);
    const owner2 = await w.person('Dueño Chifa', 'CLIENTE', P.mansiche);
    const rest2 = await owner2.call('POST', '/restaurants/mine', { name: 'Chifa Oriental', address: 'Av. Mansiche 100', lat: P.mansiche.lat, lng: P.mansiche.lng, city: 'Trujillo' });
    const chaufa = (await owner2.call('POST', `/restaurants/${rest2.json.restaurant?.id}/menu`, { name: 'Arroz chaufa', price: 15 })).json.item as J;
    const cD = await w.person('Cliente D (con hambre)', 'CLIENTE', P.urbCalifornia);
    const foodQuote = async (from: Pt = P.polleria) => w.quote(cD, from, P.urbCalifornia);
    const food = async (items: J[], qq?: J) => cD.call('POST', `/restaurants/${restId}/orders`, { quote: qq ?? await foodQuote(), items, paymentMethod: 'cash' });
    await owner.call('PATCH', `/restaurants/${restId}/open`, { isOpen: false });
    r = await food([{ menuItemId: pollo?.id, quantity: 1 }]);
    check('pedir a un restaurante cerrado se rechaza', r.status === 409, r.json);
    await owner.call('PATCH', `/restaurants/${restId}/open`, { isOpen: true });
    r = await food([{ menuItemId: ceviche?.id, quantity: 1 }]);
    check('pedir un plato agotado se rechaza', r.status === 409, r.json);
    r = await food([{ menuItemId: chaufa?.id, quantity: 1 }]);
    check('meter un plato de otro restaurante en el pedido se rechaza', r.status === 409, r.json);
    for (const qty of [0, -1, 51]) {
      r = await food([{ menuItemId: pollo?.id, quantity: qty }]);
      check(`cantidad ${qty} se rechaza`, r.status === 400, r.json);
    }
    await owner.call('PATCH', `/restaurants/${restId}/menu/${pollo?.id}`, { price: 27 });
    r = await food([{ menuItemId: pollo?.id, quantity: 2 }, { menuItemId: gaseosa?.id, quantity: 1 }]);
    check('si la dueña sube el precio después de que el cliente vio el menú, se cobra el precio del servidor (2 × 27 + 6 = 60)', r.status === 201 && money(r.json.subtotal) === 60, { status: r.status, subtotal: r.json.subtotal });
    if (r.json.ride?.id) await cD.call('POST', `/rides/${r.json.ride.id}/cancel`, { reason: 'fin' });
    const farQuote = await foodQuote(P.huanchaco);
    r = await food([{ menuItemId: pollo?.id, quantity: 1 }], farQuote);
    check('una cotización que no sale del restaurante (sale de Huanchaco, a 10 km) no sirve para pedir comida', r.status === 400, { status: r.status, msg: r.json.message, origen: farQuote ? meters(P.polleria, { lat: farQuote.origin?.lat ?? P.huanchaco.lat, lng: farQuote.origin?.lng ?? P.huanchaco.lng }) : null });
    if (r.json.ride?.id) {
      const rr = await w.row('SELECT origin_lat, origin_lng FROM rides WHERE id = ?', [r.json.ride.id]);
      step(`el motorizado iría a recoger a ${meters(P.polleria, { lat: Number(rr?.origin_lat), lng: Number(rr?.origin_lng) })} m del restaurante`);
      await cD.call('POST', `/rides/${r.json.ride.id}/cancel`, { reason: 'fin' });
    }
    const huge = Array.from({ length: 40 }, () => ({ menuItemId: pollo?.id, quantity: 50 }));
    r = await food(huge);
    note(`Un pedido de comida de 2,000 pollos (40 líneas × 50) en efectivo responde ${r.status} con subtotal S/ ${money(r.json.subtotal)}. Conviene un tope por pedido o pedir pago adelantado en montos grandes.`);
    if (r.json.ride?.id) await cD.call('POST', `/rides/${r.json.ride.id}/cancel`, { reason: 'fin' });
    await w.offline(dD);

    // ================================================================ E
    log.scene('E. Ruta ZÉNITH agrupada (hasta 4 entregas)');
    const stop = (p: Pt, address: string) => ({ address, lat: p.lat, lng: p.lng });
    const four = [stop(P.realPlaza, 'Real Plaza'), stop(P.urbCalifornia, 'Urb. California'), stop(P.santaMaria, 'Santa María'), stop(P.primavera, 'Primavera')];
    const routeOffered = async (routeId: string) => String((await w.row('SELECT offered_driver_id FROM zenith_routes WHERE id = ?', [routeId]))?.offered_driver_id || '');

    await clearFleet();
    const dDebt = await w.driver('Moto E1 (debe S/ 5)', north(P.plaza, 200), { veteran: true });
    await w.pool.query('INSERT INTO wallets (driver_id, cash_debt) VALUES (?, 5) ON DUPLICATE KEY UPDATE cash_debt = 5', [dDebt.id]);
    const cE = await w.person('Emprendedora E (4 entregas)', 'CLIENTE');
    let rt = await cE.call('POST', '/zenith-route/request', { pickup: stop(P.plaza, 'Plaza de Armas'), dropoffs: four });
    let routeId = String(rt.json.route?.id || '');
    check('un motorizado bloqueado por deuda NO recibe rutas agrupadas', !!routeId && (await routeOffered(routeId)) !== dDebt.id, { status: rt.status, ofrecida: await routeOffered(routeId) });
    await w.pool.query(`UPDATE zenith_routes SET status = 'CANCELLED' WHERE id = ?`, [routeId]).catch(() => undefined);
    await w.offline(dDebt);

    await clearFleet();
    const dSelfR = await w.driver('Moto E2 (pide su propia ruta)', north(P.plaza, 100), { veteran: true });
    rt = await dSelfR.call('POST', '/zenith-route/request', { pickup: stop(P.plaza, 'Plaza'), dropoffs: four });
    routeId = String(rt.json.route?.id || '');
    check('un motorizado que pide una ruta no se la ofrece a sí mismo', !!routeId && (await routeOffered(routeId)) !== dSelfR.id, { status: rt.status, msg: rt.json.message, ofrecida: await routeOffered(routeId) });
    await w.pool.query(`UPDATE zenith_routes SET status = 'CANCELLED', offered_driver_id = NULL WHERE id = ?`, [routeId]).catch(() => undefined);
    await w.offline(dSelfR);

    await clearFleet();
    const dR = await w.driver('Moto E3 (ruta de 4)', north(P.plaza, 100), { veteran: true });
    const cE2 = await w.person('Emprendedora E3', 'CLIENTE');
    r = await cE2.call('POST', '/zenith-route/request', { pickup: stop(P.plaza, 'Plaza'), dropoffs: [...four, stop(P.mansiche, 'Mansiche')] });
    check('una ruta con 5 entregas se rechaza (máximo 4)', r.status === 400, r.json);
    rt = await cE2.call('POST', '/zenith-route/request', { pickup: stop(P.plaza, 'Plaza'), dropoffs: four });
    routeId = String(rt.json.route?.id || '');
    const accR = await dR.call('POST', `/zenith-route/${routeId}/accept`);
    const stR = await dR.call('POST', `/zenith-route/${routeId}/start`);
    check('el motorizado acepta e inicia la ruta', accR.status === 200 && stR.status === 200, [accR.json.message, stR.json.message]);
    await w.gps(dR, P.realPlaza);
    await dR.call('POST', `/zenith-route/${routeId}/stops/1/arrive`);
    await w.pool.query('UPDATE zenith_route_stops SET wait_started_at = wait_started_at - INTERVAL 400 SECOND WHERE route_id = ? AND seq_order = 1', [routeId]);
    await dR.call('POST', `/zenith-route/${routeId}/stops/1/delivered`);
    const wait1 = money((await w.row('SELECT wait_price FROM zenith_routes WHERE id = ?', [routeId]))?.wait_price);
    await dR.call('POST', `/zenith-route/${routeId}/stops/1/delivered`);
    const wait2 = money((await w.row('SELECT wait_price FROM zenith_routes WHERE id = ?', [routeId]))?.wait_price);
    check('esperó 6 min 40 s en la parada 1: se cobra S/ 1.00 de espera (tope)', wait1 === 1, wait1);
    check('marcar dos veces "entregado" la misma parada no cobra la espera dos veces', wait2 === wait1, { primera: wait1, segunda: wait2 });
    const far2 = meters(dR.at, P.urbCalifornia);
    r = await dR.call('POST', `/zenith-route/${routeId}/stops/2/delivered`);
    check(`marcar "entregado" en la parada 2 estando a ${far2} m de ella se rechaza`, r.status === 400, { status: r.status, estado: r.json.route?.stops?.[2]?.status });
    const waitBefore = money((await w.row('SELECT wait_price FROM zenith_routes WHERE id = ?', [routeId]))?.wait_price);
    const fd = new FormData();
    fd.append('evidence', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'foto.png');
    const nd = await fetch(`${w.base}/zenith-route/${routeId}/stops/3/not-delivered`, { method: 'POST', headers: { Authorization: `Bearer ${dR.token}` }, body: fd });
    const waitAfter = money((await w.row('SELECT wait_price FROM zenith_routes WHERE id = ?', [routeId]))?.wait_price);
    check('"cliente no salió" en la parada 3 sin haber llegado ni esperado no le cobra espera al cliente', waitAfter === waitBefore, { respuesta: nd.status, espera_antes: waitBefore, espera_despues: waitAfter });
    r = await dR.call('POST', `/zenith-route/${routeId}/stops/99/arrive`);
    check('llegar a una parada que no existe (99) responde 404', r.status === 404, { status: r.status });
    const pR0 = await points(dR);
    await dR.call('POST', `/zenith-route/${routeId}/stops/4/delivered`);
    const routeEnd = await w.row('SELECT status, total_price FROM zenith_routes WHERE id = ?', [routeId]);
    const stopsEnd = await w.rows('SELECT seq_order, kind, status FROM zenith_route_stops WHERE route_id = ? ORDER BY seq_order', [routeId]);
    step(`estado de la ruta: ${routeEnd?.status}, total S/ ${money(routeEnd?.total_price)}, paradas: ${stopsEnd.map((s) => `${s.seq_order}${s.kind[0]}:${s.status}`).join(' ')}`);
    if (stopsEnd.some((s) => s.kind === 'RETURN')) {
      const ret = stopsEnd.find((s) => s.kind === 'RETURN');
      await dR.call('POST', `/zenith-route/${routeId}/stops/${ret?.seq_order}/delivered`);
    }
    const routeFin = await w.row('SELECT status, completed_at, started_at FROM zenith_routes WHERE id = ?', [routeId]);
    const secs = routeFin?.completed_at && routeFin?.started_at ? Math.round((new Date(routeFin.completed_at).getTime() - new Date(routeFin.started_at).getTime()) / 1000) : null;
    check('una ruta de 4 paradas no se puede "completar" en segundos sin pasar por las paradas', !(routeFin?.status === 'COMPLETED' && secs !== null && secs < 60), { estado: routeFin?.status, segundos: secs, puntos_ganados: (await points(dR)) - pR0 });
    await w.offline(dR);

    // ================================================================ F
    log.scene('F. Propinas y premios');
    await clearFleet();
    const dF = await w.driver('Moto F', north(P.plaza, 150), { veteran: true });
    const cF1 = await w.person('Cliente F1', 'CLIENTE');
    let rid = await completeOne(dF, cF1);
    r = await cF1.call('POST', `/tips/rides/${rid}/tip`, { amount: 5000, custody: 'CUSTODY' });
    const custody = money((await w.row('SELECT tip_custody_pending FROM wallets WHERE driver_id = ?', [dF.id]))?.tip_custody_pending);
    check('una propina "por la app" de S/ 5,000 se rechaza', r.status === 400, { status: r.status, en_custodia_para_el_motorizado: custody });
    note(`La propina "por la app" (custodia) se suma a lo que Zénith le deposita al motorizado el lunes, pero no vi en el código dónde se le cobra al cliente. Hoy quedan S/ ${custody} en custodia por pagar.`);
    const cF2 = await w.person('Cliente F2', 'CLIENTE');
    rid = await completeOne(dF, cF2);
    const pF0 = await points(dF);
    r = await cF2.call('POST', `/tips/rides/${rid}/tip`, { amount: 0.01, custody: 'DIRECT' });
    check('una propina de S/ 0.01 no le regala 10 puntos de premio al motorizado', (await points(dF)) - pF0 < 10, { status: r.status, puntos: (await points(dF)) - pF0 });
    const cF3 = await w.person('Cliente F3', 'CLIENTE');
    rid = await completeOne(dF, cF3);
    r = await cF3.call('POST', `/tips/rides/${rid}/tip`, { amount: 30, custody: 'DIRECT' });
    check('una propina "en mano" de S/ 30 que nadie confirma no le regala un viaje gratis al cliente', Number(r.json.reputation?.freeRideCredits || 0) === 0, { status: r.status, viajes_gratis: r.json.reputation?.freeRideCredits });
    if (r.status === 201 && r.json.tip?.id) {
      const th = await dF.call('POST', `/tips/${r.json.tip.id}/thank`);
      const rep = await cF3.call('GET', '/tips/reputation/me');
      check('cuando el motorizado confirma ("Agradecer") la propina en mano, el cliente sí recibe sus puntos', th.status === 200 && Number(rep.json.reputation?.points || 0) >= 300, { agradecer: th.status, puntos: rep.json.reputation?.points, viajes_gratis: rep.json.reputation?.freeRideCredits });
    }
    for (const bad of [6, 0, 4.5, 'cinco']) {
      const cX = await w.person(`Cliente F4 (${bad})`, 'CLIENTE');
      const rx = await completeOne(dF, cX);
      r = await cX.call('POST', `/rides/${rx}/rate`, { rating: bad });
      check(`calificar con "${bad}" se rechaza`, r.status === 400, r.json);
    }
    r = await cF1.call('POST', `/tips/rides/${rid}/tip`, { amount: 2, custody: 'DIRECT' });
    check('dar propina en el pedido de otro cliente se rechaza', r.status === 403, r.json);
    r = await cF3.call('POST', `/tips/rides/${rid}/tip`, { amount: 'Infinity', custody: 'DIRECT' });
    check('propina "Infinity": 400, no error del servidor', r.status === 400 || r.status === 409, r);
    await w.offline(dF);

    // ================================================================ G
    log.scene('G. Fraude del motorizado');
    await clearFleet();
    const dSelf = await w.driver('Moto G1 (se pide a sí mismo)', P.plaza, { veteran: true });
    q = await w.quote(dSelf, P.plaza, P.realPlaza);
    r = await dSelf.call('POST', '/rides/request', deliveryBody(q));
    const selfRide = String(r.json.ride?.id || '');
    await sleep(400);
    const selfOffer = await w.offerOf(dSelf);
    check('un motorizado que hace un pedido no recibe su propio pedido', !selfOffer || selfOffer.rideId !== selfRide, { pedido: r.status, oferta: selfOffer?.rideId === selfRide ? 'su propio pedido' : 'ninguna' });
    if (selfOffer?.rideId === selfRide) {
      const pS0 = await points(dSelf);
      await w.accept(dSelf, selfOffer);
      const fin = await fastTrip(dSelf, dSelf, selfRide, P.plaza, P.realPlaza);
      await dSelf.call('POST', `/rides/${selfRide}/rate`, { rating: 5 });
      step(`auto-pedido: termina en ${fin.json.ride?.status ?? fin.json.message} y el motorizado gana ${(await points(dSelf)) - pS0} puntos de premio sin mover un paquete`);
    } else if (selfRide) await dSelf.call('POST', `/rides/${selfRide}/cancel`, { reason: 'fin' });
    await w.offline(dSelf);

    await clearFleet();
    const dTele = await w.driver('Moto G2 (GPS falso, en Huanchaco)', P.huanchaco, { veteran: true });
    // Llamada directa (sin el viaje simulado del kit): el GPS dice Huanchaco y al segundo dice la Plaza.
    const tele = north(P.plaza, 50);
    r = await dTele.call('POST', '/rides/driver/presence', { ...tele, online: true, heading: 0, speedKmh: 20 });
    check('un salto de GPS de 10 km en un segundo (GPS falso) se rechaza', r.status === 400, { status: r.status, msg: r.json.message });
    if (r.status === 400) dTele.at = P.huanchaco; else dTele.at = tele;
    const cG = await w.person('Cliente G2', 'CLIENTE');
    o = await w.order(cG, P.plaza, P.realPlaza);
    offer = await waitFor(async () => { const x = await w.offerOf(dTele); return x?.rideId === o.rideId ? x : null; }, 2500);
    if (offer) note('Con el GPS falso, el motorizado que estaba en Huanchaco recibió el pedido de la Plaza como si estuviera a 50 m.');
    await cG.call('POST', `/rides/${o.rideId}/cancel`, { reason: 'fin' });
    await w.offline(dTele);

    await clearFleet();
    const dGeo = await w.driver('Moto G3 (a 1.5 km)', north(P.plaza, 1500), { veteran: true });
    const dOther = await w.driver('Moto G4 (otro)', north(P.plaza, 2500), { veteran: true });
    const cG3 = await w.person('Cliente G3', 'CLIENTE');
    o = await w.order(cG3, P.plaza, P.realPlaza);
    offer = await waitFor(async () => { const x = await w.offerOf(dGeo); return x?.rideId === o.rideId ? x : null; });
    r = await w.accept(dOther, offer || { assignmentId: `ASG_${o.rideId}_1` });
    check('otro motorizado no puede aceptar una oferta ajena adivinando su número', r.status === 403 || r.status === 409 || r.status === 404, { status: r.status, msg: r.json.message });
    if (offer) await w.accept(dGeo, offer);
    await dGeo.call('POST', `/rides/${o.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    r = await dGeo.call('POST', `/rides/${o.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    check('marcar "Llegué" estando a 1.5 km del recojo se rechaza', r.status === 400, r.json);
    await cG3.call('POST', `/rides/${o.rideId}/cancel`, { reason: 'fin' });
    await w.offline(dGeo, dOther);

    const dTop1 = await w.driver('Moto G5 (recarga)', P.plaza, { online: false });
    const dTop2 = await w.driver('Moto G6 (copia el voucher)', P.plaza, { online: false });
    const op = `YAPE${Date.now()}`;
    const t1 = await dTop1.call('POST', '/topups', { amount: 50, operationNumber: op });
    await admin.call('POST', `/topups/${t1.json.topup?.id}/credit`);
    const t2 = await dTop2.call('POST', '/topups', { amount: 50, operationNumber: op });
    check('otro motorizado no puede pedir recarga con el mismo número de operación de Yape', t2.status === 409, { status: t2.status, msg: t2.json.message });
    if (t2.status === 201) await admin.call('POST', `/topups/${t2.json.topup?.id}/reject`, { reason: 'duplicado' });
    const t3 = await dTop1.call('POST', '/topups', { amount: 50, operationNumber: op });
    check('el mismo motorizado no puede reusar un número de operación ya acreditado', t3.status === 409, { status: t3.status, msg: t3.json.message });
    if (t3.status === 201) await admin.call('POST', `/topups/${t3.json.topup?.id}/reject`, { reason: 'duplicado' });
    const t4 = await dTop2.call('POST', '/topups', { amount: 20, operationNumber: `YAPEX${Date.now()}` });
    rs = await Promise.all([1, 2].map(() => admin.call('POST', `/topups/${t4.json.topup?.id}/credit`)));
    const credits = await w.rows(`SELECT id FROM wallet_movements WHERE driver_id = ? AND type = 'topup_yape'`, [dTop2.id]);
    check('dos admins acreditan la misma recarga a la vez: se acredita una sola vez', credits.length === 1 && no500(rs), { movimientos: credits.length, respuestas: rs.map((x) => x.status) });

    // ================================================================ H
    log.scene('H. Privacidad: ver o tocar pedidos ajenos');
    await clearFleet();
    const dH = await w.driver('Moto H', north(P.plaza, 150), { veteran: true });
    const dH2 = await w.driver('Moto H2 (curioso)', north(P.plaza, 3000), { veteran: true });
    const cHa = await w.person('Cliente H (dueña del pedido)', 'CLIENTE');
    const cHb = await w.person('Cliente H2 (curioso)', 'CLIENTE');
    o = await w.order(cHa, P.plaza, P.realPlaza);
    offer = await waitFor(async () => { const x = await w.offerOf(dH); return x?.rideId === o.rideId ? x : null; });
    if (offer) await w.accept(dH, offer);
    r = await cHb.call('GET', `/rides/${o.rideId}`);
    check('otro cliente no puede ver el pedido ni su PIN', r.status === 403, { status: r.status, pin: r.json.ride?.otpCode });
    r = await dH2.call('GET', `/rides/${o.rideId}`);
    check('otro motorizado no puede ver el pedido', r.status === 403, { status: r.status });
    r = await dH.call('GET', `/rides/${o.rideId}`);
    check('el motorizado asignado no ve el PIN de recojo', r.status === 200 && !r.json.ride?.otpCode, r.json.ride?.otpCode);
    r = await cHb.call('POST', `/rides/${o.rideId}/cancel`, { reason: 'jaja' });
    check('otro cliente no puede cancelar el pedido', r.status === 403 || r.status === 404, { status: r.status });
    r = await cHb.call('POST', `/rides/${o.rideId}/chat/messages`, { message: 'hola' });
    check('otro cliente no puede escribir en el chat del pedido', r.status === 403, { status: r.status });
    r = await cHb.call('GET', '/rides/driver/offer');
    check('un cliente no puede usar las pantallas del motorizado', r.status === 403, { status: r.status });
    r = await dH2.call('POST', `/rides/${o.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    check('otro motorizado no puede cambiar el estado del pedido', r.status === 403, { status: r.status });
    r = await cHb.call('GET', `/zenith-route/${routeId}`);
    check('un extraño no puede ver una ruta agrupada ajena', r.status === 403 || r.status === 404, { status: r.status });
    await cHa.call('POST', `/rides/${o.rideId}/cancel`, { reason: 'fin' });
    await w.offline(dH, dH2);

    // ================================================================ I
    log.scene('I. Datos basura y ataques simples');
    const cI = await w.person('Cliente I', 'CLIENTE');
    q = await w.quote(cI, P.plaza, P.realPlaza);
    r = await cI.call('POST', '/rides/request', { quote: q, paymentMethod: 'cash', delivery: { description: 'x'.repeat(200_000), receptorName: '<script>alert(1)</script>', receptorPhone: '9'.repeat(500) } });
    check('una descripción de 200,000 letras no tumba el servidor', r.status < 500, { status: r.status });
    if (r.json.ride?.id) {
      const len = await w.row('SELECT CHAR_LENGTH(package_info) AS n FROM rides WHERE id = ?', [r.json.ride.id]).catch(() => null);
      step(`se guardó con ${len?.n ?? '?'} caracteres`);
      const msg = await cI.call('POST', `/rides/${r.json.ride.id}/chat/messages`, { message: 'y'.repeat(20_000) });
      check('un mensaje de chat de 20,000 letras: no tumba el servidor', msg.status < 500, { status: msg.status });
      await cI.call('POST', `/rides/${r.json.ride.id}/cancel`, { reason: 'fin' });
    }
    r = await raw('10.99.0.1', 'POST', '/auth/login', undefined, '{"phone": "9876');
    check('un cuerpo JSON roto: 400, no error del servidor', r.status === 400, r);
    r = await raw('10.99.0.2', 'POST', '/auth/login', { phone: "' OR 1=1 --", password: 'x' });
    check('inyección SQL en el celular del login: rechazada sin error', r.status >= 400 && r.status < 500, r);
    const dI = await w.driver('Moto I', P.plaza, { online: false });
    r = await dI.call('POST', '/rides/driver/presence', { lat: 'abc', lng: -79, online: true });
    check('GPS con texto en vez de número: 400', r.status === 400, r);
    r = await dI.call('POST', '/rides/driver/presence', { lat: 999, lng: -79, online: true });
    check('GPS con latitud 999: 400', r.status === 400, r);
    await w.offline(dI);
    const base = { originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: P.realPlaza.lat, destLng: P.realPlaza.lng, originAddress: 'Plaza', destAddress: 'Real Plaza' };
    r = await cI.call('POST', '/taxi/schedule', { ...base, originLat: 999, scheduledAt: new Date(Date.now() + 3 * 3600_000).toISOString() });
    check('reservar un taxi con latitud 999 se rechaza', r.status === 400, { status: r.status, precio: r.json.reservation?.price });
    if (r.json.reservation?.id) await cI.call('POST', `/taxi/schedule/${r.json.reservation.id}/cancel`);
    r = await cI.call('POST', '/taxi/schedule', { ...base, scheduledAt: new Date(Date.now() - 3600_000).toISOString() });
    check('reservar un taxi para hace una hora se rechaza', r.status === 400, r.json);
    r = await cI.call('POST', '/taxi/schedule', { ...base, scheduledAt: '2099-01-01T15:00:00.000Z' });
    if (r.status === 201) note('Se puede reservar un taxi para el año 2099. Conviene un máximo (por ejemplo 7 días) para no llenar la agenda de reservas imposibles.');
    if (r.json.reservation?.id) await cI.call('POST', `/taxi/schedule/${r.json.reservation.id}/cancel`);
    r = await cI.call('POST', '/taxi/schedule', { ...base, scheduledAt: 'mañana a las 8' });
    check('una fecha escrita a mano ("mañana a las 8") se rechaza', r.status === 400, r.json);

    // ================================================================ J
    log.scene('J. Pasos fuera de orden');
    await clearFleet();
    const dJ1 = await w.driver('Moto J1', north(P.plaza, 150), { veteran: true });
    const dJ2 = await w.driver('Moto J2', north(P.plaza, 600), { veteran: true });
    const cJ = await w.person('Cliente J', 'CLIENTE');
    o = await w.order(cJ, P.plaza, P.realPlaza);
    const offJ1 = await waitFor(async () => { const x = await w.offerOf(dJ1); return x?.rideId === o.rideId ? x : null; });
    await w.expireOffers(o.rideId);
    await DispatchService.sweep();
    const offJ2 = await waitFor(async () => { const x = await w.offerOf(dJ2); return x?.rideId === o.rideId ? x : null; });
    r = await w.accept(dJ1, offJ1 || { assignmentId: `ASG_${o.rideId}_1` });
    check('aceptar una oferta que ya venció (se pasó a otro) se rechaza', r.status === 409 || r.status === 400, { status: r.status, msg: r.json.message });
    r = offJ2 ? await w.accept(dJ2, offJ2) : { status: 0, json: {} };
    check('el segundo motorizado sí puede aceptar', r.status === 200, r.json);
    r = await dJ2.call('POST', `/rides/${o.rideId}/status`, { status: 'IN_PROGRESS' });
    check('saltar a "En camino al destino" sin el PIN se rechaza', r.status === 400, r.json);
    r = await dJ2.call('POST', `/rides/${o.rideId}/verify-delivery-otp`, { code: '1234' });
    check('poner el PIN de entrega antes de recoger se rechaza', r.status === 400, r.json);
    await dJ2.call('POST', `/rides/${o.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.gps(dJ2, P.plaza);
    await dJ2.call('POST', `/rides/${o.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    await dJ2.call('POST', `/rides/${o.rideId}/verify-otp`, { code: String((await w.ride(cJ, o.rideId))?.otpCode) });
    r = await dJ2.call('POST', `/rides/${o.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    check('volver a "En camino al recojo" con el paquete ya recogido se rechaza', r.status === 400, r.json);
    await w.gps(dJ2, P.realPlaza);
    await dJ2.call('POST', `/rides/${o.rideId}/verify-delivery-otp`, { code: String((await w.ride(cJ, o.rideId))?.deliveryOtpCode) });
    await w.offline(dJ1, dJ2);

    // ================================================================ K
    log.scene('K. El servidor se cae a mitad de pedido');
    await clearFleet();
    DispatchService.stopSweeper(); WaitEscalationService.stopSweeper(); ScheduledTaxiService.stopSweeper();
    step('servidor "caído": los temporizadores se detienen');
    const dK1 = await w.driver('Moto K1', north(P.plaza, 150), { veteran: true });
    const dK2 = await w.driver('Moto K2', north(P.plaza, 700), { veteran: true });
    const cK1 = await w.person('Cliente K1 (pidió antes de la caída)', 'CLIENTE');
    const oK1 = await w.order(cK1, P.plaza, P.realPlaza);
    const offK1 = await waitFor(async () => { const x = await w.offerOf(dK1); return x?.rideId === oK1.rideId ? x : null; });
    if (offK1) await w.accept(dK1, offK1);
    await dK1.call('POST', `/rides/${oK1.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.gps(dK1, P.plaza);
    await dK1.call('POST', `/rides/${oK1.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    await dK1.call('POST', `/rides/${oK1.rideId}/verify-otp`, { code: String((await w.ride(cK1, oK1.rideId))?.otpCode) });
    step('K1 lleva el paquete cuando el servidor se cae');
    const cK2 = await w.person('Cliente K2 (oferta vencida durante la caída)', 'CLIENTE');
    const oK2 = await w.order(cK2, P.plaza, P.mansiche);
    const offK2 = await waitFor(async () => { const x = await w.offerOf(dK2); return x?.rideId === oK2.rideId ? x : null; });
    const cK3 = await w.person('Cliente K3 (su búsqueda venció durante la caída)', 'CLIENTE');
    const dK3 = await w.driver('Moto K3', north(P.plaza, 900), { veteran: true });
    const oK3 = await w.order(cK3, P.plaza, P.primavera);
    await w.expireOffers(oK2.rideId);
    await w.expireOffers(oK3.rideId);
    await w.ageRide(oK3.rideId, 'search_expires_at', 400);
    step('pasan 6 minutos con el servidor caído');
    DispatchService.startSweeper(); WaitEscalationService.startSweeper(); ScheduledTaxiService.startSweeper();
    await DispatchService.sweep();
    step('el servidor vuelve');
    const actK1 = (await dK1.call('GET', '/rides/active')).json.ride as J | null;
    check('al volver, el motorizado que llevaba el paquete sigue viendo su pedido en curso', actK1?.id === oK1.rideId && actK1?.status === 'IN_PROGRESS', actK1?.status);
    const syncK1 = await dK1.call('GET', `/rides/${oK1.rideId}/sync`);
    check('la app se puede re-sincronizar después de la caída', syncK1.status === 200, syncK1.json.message);
    await w.gps(dK1, P.realPlaza);
    r = await dK1.call('POST', `/rides/${oK1.rideId}/verify-delivery-otp`, { code: String((await w.ride(cK1, oK1.rideId))?.deliveryOtpCode) });
    check('y puede terminar la entrega normalmente', r.json.ride?.status === 'COMPLETED', r.json);
    const k2 = await w.row(`SELECT driver_id, status FROM assignments WHERE ride_id = ? AND status = 'OFFERED'`, [oK2.rideId]);
    check('la oferta que venció durante la caída pasa a otro motorizado', !!offK2 && !!k2 && k2.driver_id !== dK2.id, k2);
    const k3 = await w.row('SELECT status FROM rides WHERE id = ?', [oK3.rideId]);
    check('el pedido cuya búsqueda venció durante la caída se cierra (no queda buscando para siempre)', k3?.status === 'EXPIRED' || k3?.status === 'CANCELLED', k3);
    const k3ev = await waitFor(async () => cK3.events.find((e) => e.rideId === oK3.rideId && (e.status === 'EXPIRED' || e.status === 'CANCELLED')), 2000);
    check('y el cliente recibe el aviso', !!k3ev);
    await cancelOpen(cK2);
    await w.offline(dK1, dK2, dK3);

    // ================================================================ L
    log.scene('L. Fuerza bruta contra cuentas');
    const inbox = new Map<string, string>();
    setWhatsappSender({ async sendCode(phone, code) { inbox.set(phone, code); } });
    const victim = await w.person('Cliente L (víctima)', 'CLIENTE').catch(() => null);
    const vic = victim ?? cI;
    const e164 = `+51${vic.phone}`;
    await raw('10.98.0.1', 'POST', '/auth/password/phone/forgot', { phone: e164 });
    const realCode = inbox.get(e164) || '';
    // Los códigos de WhatsApp tienen 4 números. La primera versión de esta escena mandaba 6 y el servidor los
    // rechazaba por formato sin contarlos como intento: por eso parecía que el límite no existía (falsa alarma).
    const len = realCode.length || 4;
    const wrong = (i: number) => String((Number(realCode || '0') + 1 + i) % 10 ** len).padStart(len, '0');
    for (let i = 0; i < 6; i++) await raw(`10.98.1.${i + 1}`, 'POST', '/auth/password/phone/reset', { phone: e164, code: wrong(i), newPassword: 'hackeado123' });
    r = await raw('10.98.2.1', 'POST', '/auth/password/phone/reset', { phone: e164, code: realCode, newPassword: 'hackeado123' });
    check('tras 6 códigos equivocados (máximo 3) el código de recuperación queda bloqueado', r.status !== 200, { status: r.status, msg: r.json.message, codigo_capturado: !!realCode });
    if (r.status === 200) {
      note('Con 6 intentos fallidos el código seguía sirviendo: el contador de intentos no se guarda. Un atacante que cambia de IP puede probar códigos hasta acertar.');
      await raw('10.98.2.2', 'POST', '/auth/password/phone/forgot', { phone: e164 });
      await raw('10.98.2.3', 'POST', '/auth/password/phone/reset', { phone: e164, code: inbox.get(e164), newPassword: 'clave123' });
    }
    let got429 = false;
    for (let i = 0; i < 35; i++) {
      const x = await raw('10.97.0.1', 'POST', '/auth/login', { phone: vic.phone, password: `mala${i}` });
      if (x.status === 429) { got429 = true; break; }
    }
    check('35 claves equivocadas desde el mismo celular: se frena con "demasiados intentos"', got429);
    // Se borra el bloqueo que dejó la prueba anterior (como si hubieran pasado los minutos), para medir
    // esta prueba por sí sola: un atacante que cambia de IP en cada intento.
    await w.pool.query('UPDATE users SET failed_logins = 0, last_failed_login_at = NULL, login_locked_until = NULL WHERE id = ?', [vic.id]).catch(() => undefined);
    let locked = false;
    let lockedAt = 0;
    for (let i = 0; i < 40; i++) {
      const x = await raw(`10.96.${Math.floor(i / 200)}.${(i % 200) + 1}`, 'POST', '/auth/login', { phone: vic.phone, password: `mala${i}` });
      if (x.status === 429 || x.status === 423 || /bloque|intentos/i.test(String(x.json.message))) { locked = true; lockedAt = i + 1; break; }
    }
    check('40 claves equivocadas desde 40 IPs distintas: la cuenta se protege', locked, { bloqueada_en_el_intento: lockedAt });
    if (locked) {
      r = await raw('10.96.9.1', 'POST', '/auth/login', { phone: vic.phone, password: 'clave123' });
      check('con la cuenta protegida, ni la clave correcta entra hasta que pase el bloqueo', r.status === 423, { status: r.status });
      // La prueba del código de recuperación dejó este número bloqueado 60 min para WhatsApp: se borra ese
      // bloqueo (como si hubiera pasado la hora) para probar la salida normal del dueño.
      await w.pool.query('DELETE FROM whatsapp_otp_locks WHERE phone = ?', [e164]).catch(() => undefined);
      await raw('10.96.9.2', 'POST', '/auth/password/phone/forgot', { phone: e164 });
      await raw('10.96.9.3', 'POST', '/auth/password/phone/reset', { phone: e164, code: inbox.get(e164), newPassword: 'clave123' });
      r = await raw('10.96.9.4', 'POST', '/auth/login', { phone: vic.phone, password: 'clave123' });
      check('el dueño recupera su clave por WhatsApp y vuelve a entrar al momento', r.status === 200, { status: r.status, msg: r.json.message });
    }
    await raw('10.95.0.1', 'POST', '/auth/register/phone/start', { phone: '+51911222333' });
    r = await raw('10.95.0.1', 'POST', '/auth/register/phone/verify', { dni: vic.phone.slice(-8), phone: '+51911222333', code: inbox.get('+51911222333'), password: 'clave123', fullName: 'Cuenta Duplicada', role: 'CLIENTE' });
    check('una segunda cuenta con el mismo DNI (otro celular) se rechaza', r.status === 409 || r.status === 400, { status: r.status, msg: r.json.message });
    await raw('10.95.0.2', 'POST', '/auth/register/phone/start', { phone: `0051 ${vic.phone.slice(0, 3)} ${vic.phone.slice(3, 6)} ${vic.phone.slice(6)}` });
    r = await raw('10.95.0.2', 'POST', '/auth/register/phone/verify', { dni: '40404040', phone: `0051 ${vic.phone.slice(0, 3)} ${vic.phone.slice(3, 6)} ${vic.phone.slice(6)}`, code: inbox.get(e164) || '000000', password: 'clave123', fullName: 'Mismo celular otro formato', role: 'CLIENTE' });
    check('el mismo celular escrito con espacios y 0051 no crea otra cuenta', r.status !== 200 || String(r.json.user?.id) === vic.id, { status: r.status, msg: r.json.message });

    // ================================================================ final
    log.scene('Resumen');
    check('ninguna llamada de todo el recorrido terminó en error del servidor (500)', errors500.length === 0, errors500);
  } finally {
    await w.close();
  }

  log.write(OUT, 'bitacora-al-limite.md', 'Bitácora del simulador ZÉNITH — al límite');
  console.log(`\nResultado: ${log.passed} OK, ${log.failed} fallas`);
  if (log.findings.length) console.log('Fallas:\n- ' + log.findings.join('\n- '));
  process.exit(log.failed ? 1 : 0);
};

main().catch((e) => { console.error(e); log.write(OUT, 'bitacora-al-limite.md', 'Bitácora (cortada por error)'); process.exit(1); });
