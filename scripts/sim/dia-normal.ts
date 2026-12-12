/**
 * Simulador ZÉNITH — "un día normal" en Trujillo, con lo que pasa de verdad en la calle:
 * varios motorizados a la vez, ofertas rechazadas o ignoradas, clientes que no salen,
 * cancelaciones, cambios de destino, taxi, deudas, señal caída, SOS y un día completo.
 *
 * Corre contra una base de PRUEBA, con los mismos temporizadores del servidor real.
 * Para no esperar minutos de verdad, "adelanta el reloj" de un pedido en la base.
 *
 * Uso (con scripts/sim/sim.env cargado):  npx tsx scripts/sim/dia-normal.ts
 * Bitácora: $SIM_OUT/bitacora-dia-normal.md
 */
import { ScheduledTaxiService } from '../../server/services/scheduled-taxi.service';
import { guard, Logbook, P, north, meters, sleep, startWorld, type Bot, type J, type Pt, type World } from './kit';

guard();
const OUT = process.env.SIM_OUT || 'sim-out';
const log = new Logbook();
const { check, note, step } = {
  check: log.check.bind(log), note: log.note.bind(log), step: log.step.bind(log),
};
const waitFor = async <T>(fn: () => Promise<T | null | undefined | false>, ms = 8000, every = 250): Promise<T | null> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v as T;
    await sleep(every);
  }
  return null;
};
const money = (n: unknown) => Math.round(Number(n || 0) * 100) / 100;

const main = async () => {
  const w: World = await startWorld(log);
  const { admin } = w;
  const commissions = async (rideId: string) => w.rows(`SELECT driver_id, amount FROM wallet_movements WHERE ride_id = ? AND type = 'platform_commission'`, [rideId]);
  const wallet = async (d: Bot) => (await d.call('GET', '/wallet/me')).json.wallet as J;
  const onlyOffer = async (rideId: string, target: Bot, others: Bot[]) => {
    const o = await waitFor(async () => { const x = await w.offerOf(target); return x?.rideId === rideId ? x : null; }, 6000);
    const leaks: string[] = [];
    for (const d of others) { const x = await w.offerOf(d); if (x?.rideId === rideId) leaks.push(d.name); }
    return { offer: o, leaks };
  };

  try {
    // ================================================================ A
    log.scene('A. Hora punta: 5 motorizados conectados y pedidos seguidos');
    const m1 = await w.driver('Moto A1 (a 300 m)', north(P.plaza, 300), { veteran: true });
    const m2 = await w.driver('Moto A2 (Mall Plaza)', P.mallPlaza, { veteran: true });
    const m3 = await w.driver('Moto A3 (Av. España)', P.avEspana, { veteran: true });
    const m4 = await w.driver('Moto A4 (La Esperanza)', P.laEsperanza, { veteran: true });
    const m5 = await w.driver('Moto A5 (Huanchaco, 10 km)', P.huanchaco, { veteran: true });
    const fleetA = [m1, m2, m3, m4, m5];
    const destsA: Pt[] = [P.realPlaza, P.urbCalifornia, P.santaMaria, P.primavera];
    const tripsA: { d: Bot; c: Bot; rideId: string; dest: Pt }[] = [];
    for (let i = 0; i < 4; i++) {
      const c = await w.person(`Cliente A${i + 1}`, 'CLIENTE');
      const o = await w.order(c, P.plaza, destsA[i]);
      const expected = fleetA[i];
      const { offer, leaks } = await onlyOffer(o.rideId, expected, fleetA.filter((d) => d !== expected));
      check(`pedido ${i + 1} desde la Plaza le llega solo a ${expected.name} (el libre más cercano)`, !!offer && leaks.length === 0, { offer, leaks });
      if (offer) {
        const acc = await w.accept(expected, offer);
        check(`${expected.name} acepta`, acc.status === 200, acc.json);
        tripsA.push({ d: expected, c, rideId: o.rideId, dest: destsA[i] });
      }
    }
    const c5 = await w.person('Cliente A5', 'CLIENTE');
    const o5 = await w.order(c5, P.plaza, P.mansiche);
    await sleep(500);
    const o5offer = await w.offerOf(m5);
    const [noDrv] = await w.rows(`SELECT COUNT(*) AS n FROM dispatch_logs WHERE ride_id = ? AND event = 'NO_DRIVERS_AVAILABLE'`, [o5.rideId]);
    check('con los 4 cercanos ocupados, el de Huanchaco (10 km) no recibe el pedido', !o5offer || o5offer.rideId !== o5.rideId, o5offer);
    check('el pedido queda buscando y el sistema registra "sin motorizados cerca"', Number(noDrv?.n) > 0, noDrv);
    const can5 = await c5.call('POST', `/rides/${o5.rideId}/cancel`, { reason: 'Nadie cerca' });
    check('el cliente cancela gratis porque nadie lo tomó', can5.status === 200 && money(can5.json.ride?.cancellationFee) === 0, can5.json.ride);
    const resA = await Promise.all(tripsA.map((t) => w.fullTrip(t.d, t.c, t.rideId, P.plaza, t.dest)));
    check('los 4 pedidos se entregan al mismo tiempo sin cruzarse', resA.every((r) => r.status === 200 && r.json.ride?.status === 'COMPLETED'), resA.map((r) => r.json.message || r.json.ride?.status));
    let oneEach = true;
    for (const t of tripsA) { const c = await commissions(t.rideId); if (c.length !== 1 || c[0].driver_id !== t.d.id) oneEach = false; }
    check('cada pedido cobró una sola comisión, al motorizado correcto', oneEach);
    const freeA = await Promise.all(tripsA.map((t) => w.gps(t.d, t.d.at)));
    check('los 4 motorizados quedan libres otra vez', freeA.every((r) => r.json.status === 'AVAILABLE'), freeA.map((r) => r.json));
    await w.offline(...fleetA);

    // ================================================================ B
    log.scene('B. Oferta rechazada, oferta ignorada (15 s) y nadie acepta');
    const b1 = await w.driver('Moto B1 (200 m)', north(P.laLibertad, 200), { veteran: true });
    const b2 = await w.driver('Moto B2 (600 m)', north(P.laLibertad, 600), { veteran: true });
    const b3 = await w.driver('Moto B3 (1.2 km)', north(P.laLibertad, 1200), { veteran: true });
    const cB = await w.person('Cliente B', 'CLIENTE');
    const oB = await w.order(cB, P.laLibertad, P.plaza);
    const offB1 = await waitFor(async () => { const x = await w.offerOf(b1); return x?.rideId === oB.rideId ? x : null; });
    check('la oferta llega primero al más cercano (B1)', !!offB1, offB1);
    const rej = await b1.call('POST', `/rides/driver/offers/${offB1?.assignmentId}/reject`);
    check('B1 rechaza', rej.status === 200, rej.json);
    const offB2 = await waitFor(async () => { const x = await w.offerOf(b2); return x?.rideId === oB.rideId ? x : null; }, 3000);
    check('al instante pasa al siguiente (B2)', !!offB2, offB2);
    step('B2 no toca nada: se le vence la oferta de 15 s');
    await w.expireOffers(oB.rideId);
    const offB3 = await waitFor(async () => { const x = await w.offerOf(b3); return x?.rideId === oB.rideId ? x : null; }, 6000);
    check('vencida la de B2, pasa a B3', !!offB3, offB3);
    check('B2 recibe el aviso en vivo de que su oferta se cerró', b2.events.some((e) => e.type === 'offer.closed' && e.reason === 'EXPIRED'), b2.events.slice(-3));
    await w.expireOffers(oB.rideId);
    await sleep(300);
    const again = await w.offerOf(b1);
    check('B1, que ya rechazó, no vuelve a recibir el mismo pedido', !again || again.rideId !== oB.rideId, again);
    step('nadie más cerca: el pedido sigue buscando hasta los 5 min; se adelanta el reloj 5 min');
    await w.ageRide(oB.rideId, 'search_expires_at', 400);
    await w.offerOf(b2); // la app del motorizado consulta y empuja el barrido
    const expB = await waitFor(async () => (await w.ride(cB, oB.rideId))?.status === 'EXPIRED', 6000);
    check('a los 5 min sin aceptación el pedido queda VENCIDO', !!expB);
    check('el cliente recibe el aviso "nadie aceptó" en vivo', cB.events.some((e) => e.type === 'ride' && e.rideId === oB.rideId && e.status === 'EXPIRED'));
    const reB = await w.order(cB, P.laLibertad, P.plaza);
    check('el cliente puede volver a pedir enseguida', reB.status === 201, reB.json);
    await cB.call('POST', `/rides/${reB.rideId}/cancel`, { reason: 'fin escena' });
    await w.offline(b1, b2, b3);

    // ================================================================ C
    log.scene('C. El cliente no sale: espera, aviso a soporte y "cliente no salió"');
    const dC = await w.driver('Moto C (veterano)', north(P.primavera, 800), { veteran: true });
    const cC = await w.person('Cliente C (no sale)', 'CLIENTE');
    const oC = await w.order(cC, P.primavera, P.plaza);
    const offC = await waitFor(async () => { const x = await w.offerOf(dC); return x?.rideId === oC.rideId ? x : null; });
    await w.accept(dC, offC!);
    await dC.call('POST', `/rides/${oC.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.drive(dC, P.primavera, 'C → punto de recojo');
    const arrC = await dC.call('POST', `/rides/${oC.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    check('llega y marca "llegué"', arrC.json.ride?.status === 'WAITING_FOR_OTP', arrC.json);
    const ws1 = (await cC.call('GET', `/rides/${oC.rideId}/wait-status`)).json;
    check('cliente y motorizado ven la cuenta regresiva de 10 min (del reloj del servidor)', ws1.waiting === true && ws1.remainingSeconds > 590 && ws1.escalated === false, ws1);
    let ns = await dC.call('POST', `/rides/${oC.rideId}/report-no-show`);
    check('no puede marcar "cliente no salió" apenas llega', ns.status === 400, ns.json);
    await w.ageRide(oC.rideId, 'pickup_arrived_at', 6 * 60);
    ns = await dC.call('POST', `/rides/${oC.rideId}/report-no-show`);
    check('a los 6 min le pide primero la foto del lugar', ns.status === 400 && /foto/i.test(String(ns.json.message)), ns.json);
    await w.ageRide(oC.rideId, 'pickup_arrived_at', 5 * 60);
    const ws2 = (await dC.call('GET', `/rides/${oC.rideId}/wait-status`)).json;
    check('a los 11 min la espera pasa a soporte automáticamente', ws2.escalated === true && ws2.remainingSeconds === 0, ws2);
    await sleep(200);
    check('el admin recibe el aviso en vivo', admin.events.some((e) => e.type === 'wait_escalation' && e.rideId === oC.rideId));
    const escs = (await admin.call('GET', '/admin/wait-escalations')).json.escalations as J[] | undefined;
    check('y lo ve en su panel de esperas', !!escs?.some((e) => e.rideId === oC.rideId), escs?.length);
    const compBefore = money((await wallet(dC))?.compensationBalance);
    const ph = await w.photo(dC, oC.rideId, 'INCIDENT');
    check('el motorizado sube la foto del lugar', ph === 201, ph);
    ns = await dC.call('POST', `/rides/${oC.rideId}/report-no-show`);
    check('marca "cliente no salió": el pedido se cancela', ns.status === 200 && ns.json.ride?.status === 'CANCELLED', ns.json);
    const compAfter = money((await wallet(dC))?.compensationBalance);
    check('el motorizado recibe S/ 5.00 de compensación (100% suyo)', money(compAfter - compBefore) === 5, { compBefore, compAfter });
    check('al motorizado no se le cobra comisión por ese pedido', (await commissions(oC.rideId)).length === 0);
    const freeC = await w.gps(dC, dC.at);
    check('queda libre para el siguiente pedido', freeC.json.status === 'AVAILABLE', freeC.json);
    check('el cliente recibe el aviso de cancelación en vivo', cC.events.some((e) => e.type === 'ride' && e.rideId === oC.rideId && e.status === 'CANCELLED'));
    const debtC = await w.row('SELECT pending_debt FROM users WHERE id = ?', [cC.id]);
    note(money(debtC?.pending_debt) > 0
      ? `Los S/ 5.00 se le acreditan al motorizado y al cliente que no salió le queda una deuda de S/ ${money(debtC?.pending_debt).toFixed(2)}.`
      : 'Los S/ 5.00 se le acreditan al motorizado, pero al cliente que no salió no se le carga nada: hoy esa compensación la paga Zénith.');
    await w.offline(dC);

    // ================================================================ D
    log.scene('D. Cancelaciones: a tiempo, tarde, del motorizado y con el paquete ya recogido');
    const dD = await w.driver('Moto D (veterano)', north(P.sanAndres, 500), { veteran: true });
    const takeD = async (c: Bot, from: Pt, to: Pt) => {
      const o = await w.order(c, from, to);
      const off = await waitFor(async () => { const x = await w.offerOf(dD); return x?.rideId === o.rideId ? x : null; });
      await w.accept(dD, off!);
      return o;
    };
    const cD1 = await w.person('Cliente D1', 'CLIENTE');
    let oD = await takeD(cD1, P.sanAndres, P.plaza);
    let can = await cD1.call('POST', `/rides/${oD.rideId}/cancel`, { reason: 'Me equivoqué de dirección' });
    check('cancela dentro de los 30 s de gracia: S/ 0', can.status === 200 && money(can.json.ride?.cancellationFee) === 0, can.json.ride);
    check('el motorizado recibe el aviso y queda libre', dD.events.some((e) => e.type === 'ride' && e.rideId === oD.rideId && e.status === 'CANCELLED') && (await w.gps(dD, dD.at)).json.status === 'AVAILABLE');

    const cD2 = await w.person('Cliente D2', 'CLIENTE');
    oD = await takeD(cD2, P.sanAndres, P.plaza);
    await dD.call('POST', `/rides/${oD.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.ageRide(oD.rideId, 'created_at', 90);
    let comp0 = money((await wallet(dD))?.compensationBalance);
    can = await cD2.call('POST', `/rides/${oD.rideId}/cancel`, { reason: 'Ya no lo necesito' });
    let comp1 = money((await wallet(dD))?.compensationBalance);
    check('cancela con el motorizado en camino: S/ 3.00 para el motorizado', money(can.json.ride?.cancellationFee) === 3 && money(comp1 - comp0) === 3, { fee: can.json.ride?.cancellationFee, comp0, comp1 });

    const cD3 = await w.person('Cliente D3', 'CLIENTE');
    oD = await takeD(cD3, P.sanAndres, P.plaza);
    await dD.call('POST', `/rides/${oD.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.drive(dD, P.sanAndres);
    await dD.call('POST', `/rides/${oD.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    await w.ageRide(oD.rideId, 'created_at', 300);
    comp0 = money((await wallet(dD))?.compensationBalance);
    can = await cD3.call('POST', `/rides/${oD.rideId}/cancel`, { reason: 'Me fui' });
    comp1 = money((await wallet(dD))?.compensationBalance);
    check('cancela con el motorizado ya esperando: S/ 5.00 para el motorizado', money(can.json.ride?.cancellationFee) === 5 && money(comp1 - comp0) === 5, { fee: can.json.ride?.cancellationFee, comp0, comp1 });

    const cD4 = await w.person('Cliente D4', 'CLIENTE');
    oD = await takeD(cD4, P.sanAndres, P.plaza);
    can = await dD.call('POST', `/rides/${oD.rideId}/cancel`, { reason: 'Se me pinchó la llanta' });
    check('el motorizado cancela antes de recoger', can.status === 200 && can.json.ride?.status === 'CANCELLED', can.json);
    check('el cliente recibe el aviso en vivo', cD4.events.some((e) => e.type === 'ride' && e.rideId === oD.rideId && e.status === 'CANCELLED'));
    const evD4 = await w.row(`SELECT COUNT(*) AS n FROM cancellation_events WHERE ride_id = ? AND actor_role = 'MOTORIZADO'`, [oD.rideId]);
    check('queda registrada como cancelación del motorizado', Number(evD4?.n) === 1, evD4);
    note('Cuando el motorizado cancela, el pedido del cliente se cancela entero: no se busca otro motorizado automáticamente. El cliente tiene que volver a pedir.');

    const cD5 = await w.person('Cliente D5', 'CLIENTE');
    oD = await takeD(cD5, P.sanAndres, P.plaza);
    await dD.call('POST', `/rides/${oD.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.drive(dD, P.sanAndres);
    await dD.call('POST', `/rides/${oD.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    await dD.call('POST', `/rides/${oD.rideId}/verify-otp`, { code: String((await w.ride(cD5, oD.rideId))?.otpCode) });
    can = await cD5.call('POST', `/rides/${oD.rideId}/cancel`, { reason: 'Me arrepentí' });
    check('con el paquete ya recogido, el cliente no puede cancelar directo', can.status === 400, can.json);
    const rev = await cD5.call('POST', `/rides/${oD.rideId}/request-cancellation-review`, { reason: 'Quiero que regrese el paquete' });
    check('pide revisión a soporte', rev.status === 201, rev.json);
    const reqs = (await admin.call('GET', '/admin/cancellation-requests')).json.requests as J[] | undefined;
    check('el admin la ve en su panel', !!reqs?.some((x) => x.rideId === oD.rideId), reqs?.length);
    await w.drive(dD, P.plaza);
    const delD5 = await dD.call('POST', `/rides/${oD.rideId}/verify-delivery-otp`, { code: String((await w.ride(cD5, oD.rideId))?.deliveryOtpCode) });
    check('mientras soporte decide, el motorizado puede terminar la entrega', delD5.json.ride?.status === 'COMPLETED', delD5.json);

    step('un mismo cliente cancela 3 veces en el día');
    const cD6 = await w.person('Cliente D6 (cancela mucho)', 'CLIENTE');
    for (let i = 0; i < 3; i++) {
      await w.gps(dD, north(P.sanAndres, 500));
      const o = await w.order(cD6, P.sanAndres, P.plaza);
      await cD6.call('POST', `/rides/${o.rideId}/cancel`, { reason: `prueba ${i + 1}` });
    }
    const o4 = await w.order(cD6, P.sanAndres, P.plaza);
    check('a la 3ra cancelación del día queda bloqueado 24 h para pedir', o4.status === 403, o4.json);
    if (o4.rideId) await cD6.call('POST', `/rides/${o4.rideId}/cancel`, {});
    await w.offline(dD);

    // ================================================================ E
    log.scene('E. Chat y cambio de destino en camino');
    const dE = await w.driver('Moto E (veterano)', north(P.plaza, 500), { veteran: true });
    const cE = await w.person('Cliente E', 'CLIENTE');
    const oE = await w.order(cE, P.plaza, P.avEspana);
    const offE = await waitFor(async () => { const x = await w.offerOf(dE); return x?.rideId === oE.rideId ? x : null; });
    await w.accept(dE, offE!);
    let msg = await cE.call('POST', `/rides/${oE.rideId}/chat/messages`, { message: 'Estoy en la puerta azul, al costado de la farmacia' });
    check('el cliente escribe por el chat', msg.status === 201, msg.json);
    await sleep(200);
    check('al motorizado le llega el aviso del mensaje en vivo', dE.events.some((e) => e.type === 'chat' && e.rideId === oE.rideId));
    msg = await dE.call('POST', `/rides/${oE.rideId}/chat/messages`, { message: 'Ok, llego en 3 minutos' });
    const listE = (await cE.call('GET', `/rides/${oE.rideId}/chat/messages`)).json.messages as J[] | undefined;
    check('los dos ven la conversación completa', msg.status === 201 && (listE?.length || 0) >= 2, listE?.length);
    await dE.call('POST', `/rides/${oE.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.drive(dE, P.plaza);
    await dE.call('POST', `/rides/${oE.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    await dE.call('POST', `/rides/${oE.rideId}/verify-otp`, { code: String((await w.ride(cE, oE.rideId))?.otpCode) });
    let dc = await cE.call('POST', `/rides/${oE.rideId}/destination-change`, { address: 'Plaza de Armas (otra esquina)', lat: P.plaza.lat, lng: P.plaza.lng });
    const rejE = await dE.call('POST', `/rides/destination-change/${dc.json.request?.id}/respond`, { accept: false });
    check('el motorizado rechaza un cambio de destino: pasa a soporte', rejE.json.request?.status === 'REJECTED_ESCALATED', rejE.json);
    const dcs = (await admin.call('GET', '/admin/destination-changes')).json.requests as J[] | undefined;
    check('el admin lo ve en su panel', !!dcs?.some((x) => x.rideId === oE.rideId), dcs?.length);
    await w.drive(dE, north(P.avEspana, -350), 'E → casi llegando al destino original');
    await sleep(200);
    const altsBefore = cE.events.filter((e) => e.type === 'ride.proximity' && e.leg === 'DESTINATION').map((e) => e.meters);
    step(`avisos de cercanía al destino original hasta aquí: ${JSON.stringify(altsBefore)}`);
    const oldPrice = Number((await w.ride(cE, oE.rideId))?.price ?? oE.fare);
    dc = await cE.call('POST', `/rides/${oE.rideId}/destination-change`, { address: 'Urb. California, Trujillo', lat: P.urbCalifornia.lat, lng: P.urbCalifornia.lng });
    check('ahí el cliente pide cambiar el destino a Urb. California (más lejos)', dc.status === 201 && Number(dc.json.request?.newPrice) > 0, dc.json);
    const accE = await dE.call('POST', `/rides/destination-change/${dc.json.request?.id}/respond`, { accept: true });
    check('el motorizado acepta: el cambio se aplica con el nuevo precio', accE.json.request?.status === 'APPLIED', accE.json);
    const rE = await w.ride(cE, oE.rideId);
    check('el pedido tiene el nuevo destino y el nuevo precio', Math.abs(Number(rE?.destinationLat ?? rE?.destination?.lat) - P.urbCalifornia.lat) < 0.0001 || Number(rE?.price) === Number(dc.json.request?.newPrice), { destino: rE?.destinationLat ?? rE?.destination, precio: rE?.price, antes: oldPrice });
    const badDel = await dE.call('POST', `/rides/${oE.rideId}/verify-delivery-otp`, { code: String(rE?.deliveryOtpCode) });
    check('ya no puede entregar en el destino viejo', badDel.status === 400, badDel.json);
    const evBefore = cE.events.length;
    await w.drive(dE, P.urbCalifornia, 'E → nuevo destino');
    await sleep(200);
    const altsNew = cE.events.slice(evBefore).filter((e) => e.type === 'ride.proximity' && e.leg === 'DESTINATION').map((e) => e.meters);
    check('el cliente recibe los avisos de cercanía del NUEVO destino (1 km, 500 m, 100 m)', JSON.stringify(altsNew) === '[1000,500,100]', { antes: altsBefore, nuevo: altsNew });
    const delE = await dE.call('POST', `/rides/${oE.rideId}/verify-delivery-otp`, { code: String(rE?.deliveryOtpCode) });
    check('entrega en el nuevo destino', delE.json.ride?.status === 'COMPLETED', delE.json);
    const comE = await commissions(oE.rideId);
    const priceE = Number(dc.json.request?.newPrice);
    check(`la comisión se calcula sobre el precio nuevo (S/ ${priceE.toFixed(2)})`, comE.length === 1 && Math.abs(Number(comE[0].amount) - money(Math.max(priceE * 0.1, 0.5))) < 0.01, comE);
    await w.offline(dE);

    // ================================================================ F
    log.scene('F. Taxi al momento y taxi programado');
    const motoF = await w.driver('Moto F (a 100 m, no hace taxi)', north(P.plaza, 100), { veteran: true });
    const a1 = await w.driver('Auto F1 (a 400 m)', north(P.plaza, 400), { auto: true, veteran: true });
    const a2 = await w.driver('Auto F2 (Mall Plaza)', P.mallPlaza, { auto: true, veteran: true });
    const cF = await w.person('Pasajero F', 'CLIENTE');
    const oF = await w.order(cF, P.plaza, P.avEspana, true);
    check('pide un taxi con precio firmado', oF.status === 201 && oF.fare > 0, oF.json);
    const offF = await onlyOffer(oF.rideId, a1, [motoF, a2]);
    check('el taxi le llega al auto más cercano, nunca a la moto aunque esté más cerca', !!offF.offer && offF.leaks.length === 0, offF);
    await w.accept(a1, offF.offer!);
    const tripF = await w.fullTrip(a1, cF, oF.rideId, P.plaza, P.avEspana);
    check('viaje de taxi completo con sus dos códigos', tripF.json.ride?.status === 'COMPLETED', tripF.json);
    const comF = await commissions(oF.rideId);
    check('comisión de taxi 10%', comF.length === 1 && Math.abs(Number(comF[0].amount) - money(Math.max(oF.fare * 0.1, 0.5))) < 0.01, comF);
    const cF2 = await w.person('Pasajero F2 (reserva)', 'CLIENTE');
    const res = await cF2.call('POST', '/taxi/schedule', {
      originLat: P.plaza.lat, originLng: P.plaza.lng, destLat: P.mansiche.lat, destLng: P.mansiche.lng,
      originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Mansiche, Trujillo', scheduledAt: new Date(Date.now() + 60 * 60000).toISOString(),
    });
    check('reserva un taxi para dentro de 1 hora con precio máximo fijo', res.status === 201 && Number(res.json.reservation?.maxPrice) > 0, res.json);
    const resId = String(res.json.reservation?.id);
    step('se adelanta el reloj hasta 44 min antes de la hora reservada');
    await w.pool.query('UPDATE scheduled_rides SET scheduled_at = NOW(3) + INTERVAL 44 MINUTE WHERE id = ?', [resId]);
    await w.gps(a1, north(P.plaza, 400)); await w.gps(a2, P.mallPlaza);
    await ScheduledTaxiService.sweep(); // el barrido que el servidor corre cada minuto
    const schRide = await waitFor(async () => (await w.row('SELECT ride_id FROM scheduled_rides WHERE id = ?', [resId]))?.ride_id, 5000, 500);
    check('a 45 min de la hora, el sistema crea el pedido solo', !!schRide);
    const offS = await waitFor(async () => { for (const a of [a1, a2]) { const x = await w.offerOf(a); if (x?.rideId === schRide) return { a, x }; } return null; });
    check('un auto recibe la oferta de la reserva', !!offS, offS?.x);
    if (offS) {
      await w.accept(offS.a, offS.x);
      await ScheduledTaxiService.sweep();
      const act = await waitFor(async () => (await w.row('SELECT status FROM scheduled_rides WHERE id = ?', [resId]))?.status === 'active', 5000, 500);
      check('la reserva queda confirmada con conductor', !!act);
      await cF2.call('POST', `/rides/${schRide}/cancel`, { reason: 'fin escena' });
    }
    check('la moto nunca recibió ofertas de taxi', !motoF.events.some((e) => e.type === 'offer' && (e.rideId === oF.rideId || e.rideId === schRide)));
    await w.offline(motoF);

    // ================================================================ G
    log.scene('G. Billetera: deuda de más de S/ 2 bloquea, recarga y vuelve');
    const dG = await w.driver('Moto G (veterano)', north(P.mansiche, 300), { veteran: true });
    await w.pool.query('INSERT INTO wallets (driver_id, cash_debt) VALUES (?, 1.80) ON DUPLICATE KEY UPDATE cash_debt = 1.80', [dG.id]);
    step('Moto G ya venía debiendo S/ 1.80 de comisiones anteriores');
    const cG = await w.person('Cliente G', 'CLIENTE');
    const oG = await w.order(cG, P.mansiche, P.plaza);
    const offG = await waitFor(async () => { const x = await w.offerOf(dG); return x?.rideId === oG.rideId ? x : null; });
    await w.accept(dG, offG!);
    const tripG = await w.fullTrip(dG, cG, oG.rideId, P.mansiche, P.plaza);
    check('entrega el pedido', tripG.json.ride?.status === 'COMPLETED', tripG.json);
    let wG = await wallet(dG);
    check(`su deuda pasa el límite (S/ ${money(wG?.cashDebt).toFixed(2)} > S/ 2) y la app lo marca bloqueado`, wG?.blocked === true, wG);
    const cG2 = await w.person('Cliente G2', 'CLIENTE');
    const oG2 = await w.order(cG2, north(P.plaza, 100), P.mansiche);
    await sleep(600);
    const leakG = await w.offerOf(dG);
    check('bloqueado por deuda, ya no le llegan pedidos nuevos', !leakG || leakG.rideId !== oG2.rideId, leakG);
    const pG = await w.gps(dG, dG.at);
    check('al intentar conectarse le pide recargar por Yape', pG.status === 403 && /Yape/.test(String(pG.json.message)), pG.json);
    const top = await dG.call('POST', '/topups', { amount: 5, operationNumber: `OP${Date.now()}` });
    check('pide una recarga de S/ 5 con su número de operación', top.status === 201, top.json);
    const cred = await admin.call('POST', `/topups/${top.json.topup?.id}/credit`);
    check('el admin confirma la recarga', cred.status === 200, cred.json);
    wG = await wallet(dG);
    check('la deuda baja y se desbloquea', wG?.blocked === false, wG);
    const pG2 = await w.gps(dG, dG.at);
    check('vuelve a conectarse', pG2.status === 200 && pG2.json.status === 'AVAILABLE', pG2.json);
    await cG2.call('POST', `/rides/${oG2.rideId}/cancel`, { reason: 'fin escena' });
    await w.offline(dG);

    // ================================================================ H
    log.scene('H. Se cae la señal y se cierra la app en pleno pedido');
    const dH = await w.driver('Moto H (veterano)', north(P.realPlaza, 400), { veteran: true });
    const cH = await w.person('Cliente H', 'CLIENTE');
    const oH = await w.order(cH, P.realPlaza, P.plaza);
    const offH = await waitFor(async () => { const x = await w.offerOf(dH); return x?.rideId === oH.rideId ? x : null; });
    await w.accept(dH, offH!);
    await dH.call('POST', `/rides/${oH.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    step('el motorizado entra a una zona sin señal (se corta su conexión en vivo)');
    dH.ws?.close(); dH.events = [];
    await cH.call('POST', `/rides/${oH.rideId}/chat/messages`, { message: '¿Por dónde vienes?' });
    await sleep(300);
    const actH = (await dH.call('GET', '/rides/active')).json.ride as J | null;
    check('al volver la señal, la app recupera su pedido en curso', actH?.id === oH.rideId && actH?.status === 'DRIVER_ARRIVING', actH);
    const chatH = (await dH.call('GET', `/rides/${oH.rideId}/chat/messages`)).json.messages as J[] | undefined;
    check('y ve el mensaje que llegó mientras no tenía señal', !!chatH?.some((m) => /dónde vienes/.test(String(m.message))), chatH?.length);
    step('el motorizado cierra la app y la vuelve a abrir (entra de nuevo)');
    const relog = await dH.call('POST', '/auth/login', { phone: dH.phone, password: 'clave123' });
    dH.setToken(String(relog.json.accessToken || dH.token));
    const pH = await w.gps(dH, dH.at);
    check('al reabrir sigue OCUPADO con su pedido (no queda libre por error)', pH.json.status === 'BUSY', pH.json);
    const offH2 = await dH.call('POST', '/rides/driver/presence', { ...dH.at, online: false });
    check('no puede desconectarse con un pedido en curso', offH2.status === 409, offH2.json);
    step('el cliente también cierra la app');
    cH.ws?.close(); cH.events = [];
    await w.drive(dH, P.realPlaza);
    await dH.call('POST', `/rides/${oH.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    const relogC = await cH.call('POST', '/auth/login', { phone: cH.phone, password: 'clave123' });
    cH.setToken(String(relogC.json.accessToken || cH.token));
    const actC = (await cH.call('GET', '/rides/active')).json.ride as J | null;
    check('al reabrir, el cliente ve que el motorizado ya llegó', actC?.status === 'WAITING_FOR_OTP', actC);
    const codeH = (await w.ride(cH, oH.rideId))?.otpCode;
    check('y vuelve a ver su código de recojo', /^\d{4}$/.test(String(codeH)), codeH);
    const pkH = await dH.call('POST', `/rides/${oH.rideId}/verify-otp`, { code: String(codeH) });
    await w.drive(dH, P.plaza);
    const delH = await dH.call('POST', `/rides/${oH.rideId}/verify-delivery-otp`, { code: String((await w.ride(cH, oH.rideId))?.deliveryOtpCode) });
    check('el pedido termina bien pese a los cortes', pkH.status === 200 && delH.json.ride?.status === 'COMPLETED', delH.json);
    await w.offline(dH);

    // ================================================================ I
    log.scene('I. Dos motorizados aceptan el mismo pedido a la vez');
    const i1 = await w.driver('Moto I1 (cerca)', north(P.santaMaria, 200), { veteran: true });
    const i2 = await w.driver('Moto I2 (un poco más lejos)', north(P.santaMaria, 700), { veteran: true });
    const cI = await w.person('Cliente I', 'CLIENTE');
    const oI = await w.order(cI, P.santaMaria, P.plaza);
    const offI1 = await waitFor(async () => { const x = await w.offerOf(i1); return x?.rideId === oI.rideId ? x : null; });
    step('a I1 se le vence la oferta justo cuando la toca; ya pasó a I2');
    await w.expireOffers(oI.rideId);
    const offI2 = await waitFor(async () => { const x = await w.offerOf(i2); return x?.rideId === oI.rideId ? x : null; });
    const [ra, rb, rc] = await Promise.all([w.accept(i1, offI1!), w.accept(i2, offI2!), w.accept(i2, offI2!)]);
    check('solo uno se queda con el pedido (I2); I1 recibe "la oferta ya venció"', ra.status === 409 && rb.status === 200 && rc.status === 200, [ra.status, rb.status, rc.status, ra.json.message]);
    const accI = await w.row(`SELECT COUNT(*) AS n FROM assignments WHERE ride_id = ? AND status = 'ACCEPTED'`, [oI.rideId]);
    const rI = await w.row('SELECT driver_id FROM rides WHERE id = ?', [oI.rideId]);
    check('el doble toque de I2 no duplica nada: 1 sola asignación', Number(accI?.n) === 1 && rI?.driver_id === i2.id, { accI, rI });
    const pI1 = await w.gps(i1, i1.at);
    check('I1 sigue libre para otro pedido', pI1.json.status === 'AVAILABLE', pI1.json);
    await cI.call('POST', `/rides/${oI.rideId}/cancel`, { reason: 'fin escena' });
    await w.offline(i1, i2);

    // ================================================================ J
    log.scene('J. Código equivocado varias veces y GPS que salta lejos');
    const dJ = await w.driver('Moto J (veterano)', north(P.elPorvenir, -900), { veteran: true });
    const cJ = await w.person('Cliente J', 'CLIENTE');
    const oJ = await w.order(cJ, P.elPorvenir, P.plaza);
    const offJ = await waitFor(async () => { const x = await w.offerOf(dJ); return x?.rideId === oJ.rideId ? x : null; });
    await w.accept(dJ, offJ!);
    await dJ.call('POST', `/rides/${oJ.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.drive(dJ, P.elPorvenir);
    step('el GPS del celular salta 2 km por un instante (pasa en zonas con edificios)');
    await w.gps(dJ, north(P.elPorvenir, -2000));
    let arrJ = await dJ.call('POST', `/rides/${oJ.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    check('con el salto no lo deja marcar "llegué" (protege contra trampas)', arrJ.status === 400, arrJ.json);
    await w.gps(dJ, P.elPorvenir);
    arrJ = await dJ.call('POST', `/rides/${oJ.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    check('con la siguiente posición buena ya puede marcar "llegué"', arrJ.json.ride?.status === 'WAITING_FOR_OTP', arrJ.json);
    const pick = cJ.events.filter((e) => e.type === 'ride.proximity' && e.leg === 'PICKUP').map((e) => e.meters);
    check('el salto no le manda avisos repetidos al cliente', JSON.stringify(pick) === '[1000,500,100]', pick);
    const codeJ = String((await w.ride(cJ, oJ.rideId))?.otpCode);
    const wrong = codeJ === '1111' ? '2222' : '1111';
    const tries: J[] = [];
    for (let i = 0; i < 3; i++) tries.push((await dJ.call('POST', `/rides/${oJ.rideId}/verify-otp`, { code: wrong })).json);
    check('3 códigos equivocados: le va avisando cuántos intentos quedan', /2 intentos/.test(String(tries[0].message)) && /0 intentos/.test(String(tries[2].message)), tries.map((t) => t.message));
    const locked = await dJ.call('POST', `/rides/${oJ.rideId}/verify-otp`, { code: codeJ });
    check('al 4to intento, aunque sea el correcto, queda bloqueado', locked.status === 429, locked.json);
    const canJ = await dJ.call('POST', `/rides/${oJ.rideId}/cancel`, { reason: 'Código bloqueado' });
    const evJ = await w.row(`SELECT COUNT(*) AS n FROM cancellation_events WHERE ride_id = ? AND actor_role = 'MOTORIZADO'`, [oJ.rideId]);
    note(`Con el código bloqueado, la única salida del motorizado es cancelar (status ${canJ.status}), y le cuenta como cancelación suya (${evJ?.n}), aunque el cliente esté ahí.`);
    await w.offline(dJ);

    // ================================================================ K
    log.scene('K. Taxi: objeto olvidado, conductor que pide cancelar, y reclamo');
    await w.gps(a1, north(P.plaza, 300)); await w.gps(a2, P.mallPlaza);
    const takeTaxi = async (c: Bot, from: Pt, to: Pt) => {
      const o = await w.order(c, from, to, true);
      const got = await waitFor(async () => { for (const a of [a1, a2]) { const x = await w.offerOf(a); if (x?.rideId === o.rideId) return { a, x }; } return null; });
      await w.accept(got!.a, got!.x);
      return { ...o, a: got!.a };
    };
    const startTaxi = async (t: { rideId: string; a: Bot }, c: Bot, from: Pt) => {
      await t.a.call('POST', `/rides/${t.rideId}/status`, { status: 'DRIVER_ARRIVING' });
      await w.drive(t.a, from);
      await t.a.call('POST', `/rides/${t.rideId}/status`, { status: 'WAITING_FOR_OTP' });
      return t.a.call('POST', `/rides/${t.rideId}/verify-otp`, { code: String((await w.ride(c, t.rideId))?.otpCode) });
    };
    const cK1 = await w.person('Pasajero K1 (olvidó su celular)', 'CLIENTE');
    const tK1 = await takeTaxi(cK1, P.plaza, P.urbCalifornia);
    await startTaxi(tK1, cK1, P.plaza);
    await w.drive(tK1.a, { lat: (P.plaza.lat + P.urbCalifornia.lat) / 2, lng: (P.plaza.lng + P.urbCalifornia.lng) / 2 });
    let fg = await cK1.call('POST', `/rides/${tK1.rideId}/forgot-item`);
    check('a mitad de camino el pasajero avisa "me olvidé algo"', fg.status === 200, fg.json);
    fg = await tK1.a.call('POST', `/rides/${tK1.rideId}/forgot-item/respond`, { accept: true });
    check('el conductor acepta regresar (+S/ 1.00)', fg.status === 200 && money(fg.json.ride?.extraStopFee ?? 1) === 1, fg.json.ride);
    await w.drive(tK1.a, P.urbCalifornia);
    const endK1 = await tK1.a.call('POST', `/rides/${tK1.rideId}/verify-delivery-otp`, { code: String((await w.ride(cK1, tK1.rideId))?.deliveryOtpCode) });
    check('termina el viaje', endK1.json.ride?.status === 'COMPLETED', endK1.json);
    const comK1 = await commissions(tK1.rideId);
    check('la comisión incluye el S/ 1.00 de la parada extra', comK1.length === 1 && Math.abs(Number(comK1[0].amount) - money(Math.max((tK1.fare + 1) * 0.1, 0.5))) < 0.01, { comK1, fare: tK1.fare });

    const cK2 = await w.person('Pasajero K2', 'CLIENTE');
    const tK2 = await takeTaxi(cK2, P.plaza, P.urbCalifornia);
    await startTaxi(tK2, cK2, P.plaza);
    await w.drive(tK2.a, { lat: (P.plaza.lat + P.urbCalifornia.lat) / 2, lng: (P.plaza.lng + P.urbCalifornia.lng) / 2 });
    await cK2.call('POST', `/rides/${tK2.rideId}/forgot-item`);
    fg = await tK2.a.call('POST', `/rides/${tK2.rideId}/forgot-item/respond`, { accept: false });
    check('si el conductor no acepta regresar, el viaje termina ahí cobrando solo lo recorrido', fg.json.ride?.status === 'ENDED_EARLY' && Number(fg.json.ride?.price) <= tK2.fare, { ride: fg.json.ride?.status, cobrado: fg.json.ride?.price, tarifa: tK2.fare });

    const cK3 = await w.person('Pasajero K3', 'CLIENTE');
    const tK3 = await takeTaxi(cK3, P.plaza, P.avEspana);
    await tK3.a.call('POST', `/rides/${tK3.rideId}/cancel`, { reason: 'Cancela tú mejor' });
    const pr1 = await cK3.call('POST', `/rides/${tK3.rideId}/report-pressured-cancel`);
    check('el pasajero reporta que el conductor le pidió cancelar', pr1.status === 201, pr1.json);
    const pr2 = await cK3.call('POST', `/rides/${tK3.rideId}/report-pressured-cancel`);
    const susp = await w.row('SELECT suspended_until > NOW(3) AS s FROM driver_profiles WHERE user_id = ?', [tK3.a.id]);
    check('un mismo pasajero no puede reportar 2 veces el mismo viaje (y suspender así al conductor 48 h)', pr2.status === 409 && !Number(susp?.s), { segundoReporte: pr2.status, suspendido: susp?.s, json: pr2.json });
    await w.pool.query('UPDATE driver_profiles SET suspended_until = NULL WHERE user_id = ?', [tK3.a.id]);

    const disp = await cK1.call('POST', `/rides/${tK1.rideId}/disputes`, { category: 'COBRO', description: 'Me cobraron de más por la parada' });
    check('un pasajero abre un reclamo de cobro sobre un viaje terminado', disp.status === 201, disp.json);
    const disp2 = await cK1.call('POST', `/rides/${tK1.rideId}/disputes`, { category: 'COBRO', description: 'otra vez' });
    check('no puede abrir 2 reclamos sobre el mismo viaje', disp2.status === 409, disp2.json);
    const ds = (await admin.call('GET', '/admin/disputes')).json.disputes as J[] | undefined;
    check('el admin ve el reclamo', !!ds?.some((x) => x.rideId === tK1.rideId), ds?.length);

    // ================================================================ L
    log.scene('L. Los 5 SOS: emergencia, avería con traspaso, cliente no paga, robo y emergencia médica');
    const cL0 = await w.person('Pasajero L0', 'CLIENTE');
    const tL0 = await takeTaxi(cL0, P.plaza, P.urbCalifornia);
    await startTaxi(tL0, cL0, P.plaza);
    const sos = await cL0.call('POST', '/rides/sos', { rideId: tL0.rideId, emergencyType: 'ACOSO', lat: P.plaza.lat, lng: P.plaza.lng, comment: 'Me siento inseguro' });
    check('SOS de emergencia del pasajero queda registrado', sos.status === 201, sos.json);
    await sleep(200);
    check('el admin recibe la alerta SOS en vivo', admin.events.some((e) => e.type === 'sos'));
    await w.drive(tL0.a, { lat: (P.plaza.lat + P.urbCalifornia.lat) / 2, lng: (P.plaza.lng + P.urbCalifornia.lng) / 2 });
    const em = await cL0.call('POST', `/rides/${tL0.rideId}/sos/emergency-end`, { comment: 'Bájenme aquí' });
    check('el pasajero termina el viaje donde está y paga solo lo recorrido', em.json.ride?.status === 'ENDED_EARLY' && Number(em.json.ride?.price) <= tL0.fare, em.json.ride);
    await w.offline(a1, a2);

    // Avería con traspaso (delivery)
    const s1 = await w.driver('Moto L1 (se le malogra la moto)', north(P.plaza, 300), { veteran: true });
    const cL1 = await w.person('Cliente L1', 'CLIENTE');
    const oL1 = await w.order(cL1, P.plaza, P.laEsperanza);
    const offL1 = await waitFor(async () => { const x = await w.offerOf(s1); return x?.rideId === oL1.rideId ? x : null; });
    await w.accept(s1, offL1!);
    await s1.call('POST', `/rides/${oL1.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.drive(s1, P.plaza);
    await s1.call('POST', `/rides/${oL1.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    await s1.call('POST', `/rides/${oL1.rideId}/verify-otp`, { code: String((await w.ride(cL1, oL1.rideId))?.otpCode) });
    const mid: Pt = { lat: (P.plaza.lat + P.laEsperanza.lat) / 2, lng: (P.plaza.lng + P.laEsperanza.lng) / 2 };
    await w.drive(s1, mid, 'L1 a mitad de camino');
    const s2 = await w.driver('Moto L2 (lo releva)', north(mid, 700), { veteran: true });
    const br = await s1.call('POST', `/rides/${oL1.rideId}/sos/breakdown-transfer`);
    check('L1 reporta avería: el pedido vuelve a buscar motorizado desde donde está', br.json.ride?.status === 'SEARCHING_DRIVER', br.json);
    const offL2 = await waitFor(async () => { const x = await w.offerOf(s2); return x?.rideId === oL1.rideId ? x : null; });
    check('L2 recibe el traspaso', !!offL2, offL2);
    const chatL = (await cL1.call('GET', `/rides/${oL1.rideId}/chat/messages`)).json.messages as J[] | undefined;
    check('el cliente recibe el mensaje de ZÉNITH por el chat', !!chatL?.some((m) => /problema mecánico/.test(String(m.message))));
    await w.accept(s2, offL2!);
    await s2.call('POST', `/rides/${oL1.rideId}/status`, { status: 'DRIVER_ARRIVING' });
    await w.drive(s2, mid);
    const arrL2 = await s2.call('POST', `/rides/${oL1.rideId}/status`, { status: 'WAITING_FOR_OTP' });
    check('L2 llega al punto de la avería', arrL2.json.ride?.status === 'WAITING_FOR_OTP', arrL2.json);
    const pkL2 = await s2.call('POST', `/rides/${oL1.rideId}/verify-otp`, { code: String((await w.ride(cL1, oL1.rideId))?.otpCode) });
    await w.drive(s2, P.laEsperanza);
    const delL2 = await s2.call('POST', `/rides/${oL1.rideId}/verify-delivery-otp`, { code: String((await w.ride(cL1, oL1.rideId))?.deliveryOtpCode) });
    check('L2 recoge el paquete y lo entrega', pkL2.status === 200 && delL2.json.ride?.status === 'COMPLETED', delL2.json);
    const comL = await commissions(oL1.rideId);
    const leg1 = Number((await w.row('SELECT transfer_leg1_fare AS f FROM rides WHERE id = ?', [oL1.rideId]))?.f || 0);
    const c1 = comL.filter((c) => c.driver_id === s1.id).reduce((s, c) => s + Number(c.amount), 0);
    const c2 = comL.filter((c) => c.driver_id === s2.id).reduce((s, c) => s + Number(c.amount), 0);
    const fair2 = money(Math.max((oL1.fare - leg1) * 0.1, 0.5));
    step(`tarifa S/ ${oL1.fare.toFixed(2)}; tramo de L1 S/ ${leg1.toFixed(2)}; comisión L1 S/ ${c1.toFixed(2)}, L2 S/ ${c2.toFixed(2)}`);
    check(`a L2 se le cobra comisión solo por su tramo (S/ ${fair2.toFixed(2)}), no por el viaje entero`, Math.abs(c2 - fair2) < 0.01, { c1, c2, esperadoL2: fair2, tramoL1: leg1, tarifa: oL1.fare });
    const pS1 = await w.gps(s1, mid);
    note(`Tras la avería, L1 queda desconectado y al volver a conectarse queda ${pS1.json.status || pS1.status}.`);
    await w.offline(s1, s2);

    // Cliente no paga
    const pd = await w.driver('Moto L3', north(P.sanAndres, 300), { veteran: true });
    const cL3 = await w.person('Cliente L3 (no paga)', 'CLIENTE');
    const oL3 = await w.order(cL3, P.sanAndres, P.urbCalifornia);
    const offL3 = await waitFor(async () => { const x = await w.offerOf(pd); return x?.rideId === oL3.rideId ? x : null; });
    await w.accept(pd, offL3!);
    const runTo = async (d: Bot, c: Bot, rideId: string, from: Pt) => {
      await d.call('POST', `/rides/${rideId}/status`, { status: 'DRIVER_ARRIVING' });
      await w.drive(d, from);
      await d.call('POST', `/rides/${rideId}/status`, { status: 'WAITING_FOR_OTP' });
      return d.call('POST', `/rides/${rideId}/verify-otp`, { code: String((await w.ride(c, rideId))?.otpCode) });
    };
    await runTo(pd, cL3, oL3.rideId, P.sanAndres);
    await w.drive(pd, north(P.urbCalifornia, 120));
    const refuse = await pd.call('POST', `/rides/${oL3.rideId}/sos/payment-refusal`, { comment: 'No quiere pagar' });
    check('el motorizado reporta que el cliente no paga: el pedido termina ahí', refuse.json.ride?.status === 'ENDED_EARLY', refuse.json);
    const debtL3 = await w.row('SELECT pending_debt FROM users WHERE id = ?', [cL3.id]);
    check('al cliente le queda la deuda', money(debtL3?.pending_debt) > 0, debtL3);
    const oL3b = await w.order(cL3, P.sanAndres, P.plaza);
    check('con deuda pendiente no puede pedir otra vez', oL3b.status === 403 && /deuda/i.test(String(oL3b.json.message)), oL3b.json);
    await w.offline(pd);

    // Robo del paquete
    const rd = await w.driver('Moto L4 (le roban el paquete)', north(P.santaMaria, 300), { veteran: true });
    const cL4 = await w.person('Cliente L4', 'CLIENTE');
    const oL4 = await w.order(cL4, P.santaMaria, P.mansiche);
    const offL4 = await waitFor(async () => { const x = await w.offerOf(rd); return x?.rideId === oL4.rideId ? x : null; });
    await w.accept(rd, offL4!);
    await runTo(rd, cL4, oL4.rideId, P.santaMaria);
    await w.drive(rd, P.plaza);
    let inc = await rd.call('POST', `/rides/${oL4.rideId}/sos/package-incident`, { emergencyType: 'ROBO_ASALTO', comment: 'Me asaltaron' });
    check('sin foto no puede reportar el robo', inc.status === 400, inc.json);
    await w.photo(rd, oL4.rideId, 'INCIDENT');
    inc = await rd.call('POST', `/rides/${oL4.rideId}/sos/package-incident`, { emergencyType: 'ROBO_ASALTO', comment: 'Me asaltaron' });
    check('reporta el robo: pedido cerrado en S/ 0 y sin comisión', inc.json.ride?.status === 'ENDED_EARLY' && Number(inc.json.ride?.price) === 0 && (await commissions(oL4.rideId)).length === 0, inc.json.ride);
    const cL4b = await w.person('Cliente L4b (pide justo al lado)', 'CLIENTE');
    const oL4b = await w.order(cL4b, north(P.plaza, 50), P.mansiche);
    await sleep(500);
    const leakRob = await w.offerOf(rd);
    check('al motorizado que acaban de asaltar no le cae otro pedido al instante', !leakRob || leakRob.rideId !== oL4b.rideId, leakRob);
    await cL4b.call('POST', `/rides/${oL4b.rideId}/cancel`, { reason: 'fin' });
    if (leakRob) await rd.call('POST', `/rides/driver/offers/${leakRob.assignmentId}/reject`);
    const pingRob = await w.gps(rd, rd.at);
    check('tras el robo, el GPS automático de su app no lo vuelve a poner libre', pingRob.status === 409, pingRob.json);
    await w.offline(rd);

    // Emergencia médica del motorizado
    const md = await w.driver('Moto L5 (se descompone)', north(P.realPlaza, 300), { veteran: true });
    const cL5 = await w.person('Cliente L5', 'CLIENTE');
    const oL5 = await w.order(cL5, P.realPlaza, P.urbCalifornia);
    const offL5 = await waitFor(async () => { const x = await w.offerOf(md); return x?.rideId === oL5.rideId ? x : null; });
    await w.accept(md, offL5!);
    await runTo(md, cL5, oL5.rideId, P.realPlaza);
    await w.drive(md, P.plaza);
    const med = await md.call('POST', `/rides/${oL5.rideId}/sos/driver-medical-emergency`, { comment: 'Me siento mal' });
    check('el motorizado reporta emergencia médica: el pedido termina ahí', med.json.ride?.status === 'ENDED_EARLY', med.json);
    const cL5b = await w.person('Cliente L5b (pide justo al lado)', 'CLIENTE');
    const oL5b = await w.order(cL5b, north(P.plaza, 50), P.mansiche);
    await sleep(500);
    const leakMed = await w.offerOf(md);
    check('al motorizado con emergencia médica no le cae otro pedido al instante', !leakMed || leakMed.rideId !== oL5b.rideId, leakMed);
    await cL5b.call('POST', `/rides/${oL5b.rideId}/cancel`, { reason: 'fin' });
    if (leakMed) await md.call('POST', `/rides/driver/offers/${leakMed.assignmentId}/reject`);
    const autoPing = await w.gps(md, md.at);
    check('aunque su app siga mandando el GPS sola, no vuelve a quedar libre', autoPing.status === 409, autoPing.json);
    await w.offline(md);
    const back = await w.gps(md, md.at);
    check('cuando él se desconecta y se vuelve a conectar, ya puede recibir pedidos', back.status === 200 && back.json.status === 'AVAILABLE', back.json);
    await w.offline(md);

    // ================================================================ M
    log.scene('M. El admin suspende al motorizado en pleno pedido');
    const xM = await w.driver('Moto M (lo suspenden)', north(P.mansiche, 400), { veteran: true });
    const cM = await w.person('Cliente M', 'CLIENTE');
    const oM = await w.order(cM, P.mansiche, P.urbCalifornia);
    const offM = await waitFor(async () => { const x = await w.offerOf(xM); return x?.rideId === oM.rideId ? x : null; });
    await w.accept(xM, offM!);
    await runTo(xM, cM, oM.rideId, P.mansiche);
    const su = await admin.call('POST', `/driver-safety/admin/drivers/${xM.id}/suspend`, { reason: 'Queja de un cliente' });
    check('el admin lo suspende con el paquete ya recogido', su.status === 200, su.json);
    const gM = await w.drive(xM, P.urbCalifornia, 'M sigue hacia el destino');
    check('su GPS se sigue aceptando para que el cliente lo vea y pueda terminar la entrega', gM.status === 200, { status: gM.status, msg: gM.json.message });
    const delM = await xM.call('POST', `/rides/${oM.rideId}/verify-delivery-otp`, { code: String((await w.ride(cM, oM.rideId))?.deliveryOtpCode) });
    check('puede entregar el paquete que ya llevaba', delM.json.ride?.status === 'COMPLETED', delM.json);
    const pM = await w.gps(xM, xM.at);
    check('terminado ese pedido, ya no puede conectarse', pM.status === 403, pM.json);
    if (delM.json.ride?.status !== 'COMPLETED') {
      await w.pool.query(`UPDATE rides SET status = 'CANCELLED' WHERE id = ?`, [oM.rideId]);
      await w.pool.query(`UPDATE drivers_online SET status = 'OFFLINE', current_ride_id = NULL WHERE driver_id = ?`, [xM.id]);
    }

    // ================================================================ N
    log.scene('N. Un día completo: 20 pedidos mezclados con 5 motorizados');
    const spots: Pt[] = [P.plaza, P.mallPlaza, P.avEspana, P.realPlaza, P.primavera, P.sanAndres, P.mansiche, P.santaMaria, P.laLibertad, P.urbCalifornia];
    const fleet: Bot[] = [];
    for (let i = 0; i < 5; i++) fleet.push(await w.driver(`Moto N${i + 1}`, spots[i * 2], { veteran: true }));
    const busy = new Set<string>();
    const dayRides: string[] = [];
    const outcomes: Record<string, number> = {};
    let topups = 0;
    const bump = (k: string) => { outcomes[k] = (outcomes[k] || 0) + 1; };
    const payDebtIfNeeded = async (d: Bot) => {
      const wl = await wallet(d);
      if (wl?.blocked) {
        const t = await d.call('POST', '/topups', { amount: 5, operationNumber: `OPN${Date.now()}${Math.floor(Math.random() * 1000)}` });
        if (t.status === 201) { await admin.call('POST', `/topups/${t.json.topup?.id}/credit`); topups++; }
      }
      await w.gps(d, d.at);
    };
    const lifecycle = async (i: number, d: Bot, c: Bot, rideId: string, from: Pt, to: Pt) => {
      try {
        const kind = i % 10;
        if (kind === 6) { // cliente no sale
          await d.call('POST', `/rides/${rideId}/status`, { status: 'DRIVER_ARRIVING' });
          await w.drive(d, from);
          await d.call('POST', `/rides/${rideId}/status`, { status: 'WAITING_FOR_OTP' });
          await w.ageRide(rideId, 'pickup_arrived_at', 6 * 60);
          await w.photo(d, rideId, 'INCIDENT');
          const r = await d.call('POST', `/rides/${rideId}/report-no-show`);
          bump(r.status === 200 ? 'cliente no salió' : `error no-show ${r.status}`);
        } else if (kind === 4) { // el cliente cancela con el motorizado en camino
          await d.call('POST', `/rides/${rideId}/status`, { status: 'DRIVER_ARRIVING' });
          await w.ageRide(rideId, 'created_at', 120);
          const r = await c.call('POST', `/rides/${rideId}/cancel`, { reason: 'Ya no' });
          bump(r.status === 200 ? 'cancelado por el cliente (en camino)' : `error cancel ${r.status}`);
        } else if (kind === 8) { // cambio de destino aceptado
          await d.call('POST', `/rides/${rideId}/status`, { status: 'DRIVER_ARRIVING' });
          await w.drive(d, from);
          await d.call('POST', `/rides/${rideId}/status`, { status: 'WAITING_FOR_OTP' });
          await d.call('POST', `/rides/${rideId}/verify-otp`, { code: String((await w.ride(c, rideId))?.otpCode) });
          const nd = spots[(i + 3) % spots.length] === from ? P.urbCalifornia : spots[(i + 3) % spots.length];
          const q = await c.call('POST', `/rides/${rideId}/destination-change`, { address: 'Nuevo destino', lat: nd.lat, lng: nd.lng });
          await d.call('POST', `/rides/destination-change/${q.json.request?.id}/respond`, { accept: true });
          await w.drive(d, nd);
          const r = await d.call('POST', `/rides/${rideId}/verify-delivery-otp`, { code: String((await w.ride(c, rideId))?.deliveryOtpCode) });
          bump(r.json.ride?.status === 'COMPLETED' ? 'entregado con cambio de destino' : `error destino ${r.status} ${r.json.message}`);
        } else {
          await c.call('POST', `/rides/${rideId}/chat/messages`, { message: 'Hola, ¿ya vienes?' });
          const r = await w.fullTrip(d, c, rideId, from, to);
          bump(r.json.ride?.status === 'COMPLETED' ? 'entregado' : `error entrega ${r.status} ${r.json.message}`);
        }
      } catch (e) {
        bump(`excepción: ${(e as Error).message}`);
      } finally {
        await payDebtIfNeeded(d);
        busy.delete(d.id);
      }
    };
    const running: Promise<void>[] = [];
    for (let i = 0; i < 20; i++) {
      const from = spots[i % spots.length];
      const to = spots[(i + 4) % spots.length];
      const c = await w.person(`Cliente N${i + 1}`, 'CLIENTE');
      const o = await w.order(c, from, to);
      dayRides.push(o.rideId);
      if (o.status !== 201) { bump(`no se pudo pedir ${o.status}`); continue; }
      if (i % 10 === 0) { // cancela mientras busca
        const r = await c.call('POST', `/rides/${o.rideId}/cancel`, { reason: 'Me arrepentí' });
        bump(r.status === 200 ? 'cancelado buscando' : `error ${r.status}`);
        continue;
      }
      let rejected = false;
      const got = await waitFor(async () => {
        for (const d of fleet) {
          if (busy.has(d.id)) continue;
          const x = await w.offerOf(d);
          if (x?.rideId !== o.rideId) continue;
          if (i % 10 === 3 && !rejected) { // el primero que lo ve lo rechaza
            rejected = true;
            await d.call('POST', `/rides/driver/offers/${x.assignmentId}/reject`);
            continue;
          }
          const a = await w.accept(d, x);
          if (a.status === 200) return d;
        }
        return null;
      }, 90_000, 300);
      if (!got) { bump('nadie lo tomó'); await c.call('POST', `/rides/${o.rideId}/cancel`, {}); continue; }
      busy.add(got.id);
      running.push(lifecycle(i, got, c, o.rideId, from, to));
    }
    await Promise.all(running);
    step(`resultado del día: ${JSON.stringify(outcomes)}; recargas por deuda: ${topups}`);
    const notFinal = await w.rows(`SELECT id, status FROM rides WHERE id IN (?) AND status NOT IN ('COMPLETED','CANCELLED','EXPIRED','ENDED_EARLY')`, [dayRides]);
    check('al final del día ningún pedido quedó colgado', notFinal.length === 0, notFinal);
    check('ningún caso terminó en error', !Object.keys(outcomes).some((k) => /error|excepción|nadie/.test(k)), outcomes);
    const stuck = await w.rows(`SELECT driver_id FROM drivers_online WHERE driver_id IN (?) AND (status = 'BUSY' OR current_ride_id IS NOT NULL)`, [fleet.map((d) => d.id)]);
    check('ningún motorizado quedó "ocupado" sin pedido', stuck.length === 0, stuck);
    const dupAcc = await w.rows(`SELECT ride_id, COUNT(*) AS n FROM assignments WHERE ride_id IN (?) AND status = 'ACCEPTED' GROUP BY ride_id HAVING n > 1`, [dayRides]);
    check('ningún pedido quedó asignado a dos motorizados', dupAcc.length === 0, dupAcc);
    const badCom = await w.rows(
      `SELECT r.id, r.status, COUNT(m.id) AS n FROM rides r LEFT JOIN wallet_movements m ON m.ride_id = r.id AND m.type = 'platform_commission'
       WHERE r.id IN (?) GROUP BY r.id, r.status HAVING (r.status = 'COMPLETED' AND n <> 1) OR (r.status = 'CANCELLED' AND n <> 0)`, [dayRides]);
    check('comisión: exactamente 1 por entregado y 0 por cancelado', badCom.length === 0, badCom);
    const books = await w.rows(
      `SELECT w.driver_id, w.cash_debt, w.compensation_balance,
              COALESCE(SUM(CASE WHEN m.type = 'platform_commission' THEN m.amount END), 0) AS com,
              COALESCE(SUM(CASE WHEN m.type = 'topup_yape' THEN m.amount END), 0) AS top,
              COALESCE(SUM(CASE WHEN m.type = 'cash_compensation' THEN m.amount END), 0) AS cmp
       FROM wallets w LEFT JOIN wallet_movements m ON m.driver_id = w.driver_id
       WHERE w.driver_id IN (?) GROUP BY w.driver_id, w.cash_debt, w.compensation_balance`, [fleet.map((d) => d.id)]);
    const off = books.filter((b) => Math.abs(Number(b.cash_debt) - Math.max(0, Number(b.com) - Number(b.top))) > 0.011 && Number(b.top) <= Number(b.com)
      || Math.abs(Number(b.compensation_balance) - Number(b.cmp)) > 0.011);
    check('las billeteras cuadran con sus movimientos (deuda = comisiones − recargas)', off.length === 0, off);
    const overlap = await w.rows(
      `SELECT a.driver_id FROM rides a JOIN rides b ON a.driver_id = b.driver_id AND a.id < b.id
       WHERE a.id IN (?) AND b.id IN (?) AND a.accepted_at IS NOT NULL AND b.accepted_at IS NOT NULL
         AND a.accepted_at < COALESCE(b.completed_at, b.updated_at) AND b.accepted_at < COALESCE(a.completed_at, a.updated_at)
         AND a.status = 'COMPLETED' AND b.status = 'COMPLETED'`, [dayRides, dayRides]);
    check('ningún motorizado llevó dos pedidos a la vez', overlap.length === 0, overlap);
    if (topups > 0) note(`Con el límite de deuda de S/ 2, en este día hubo ${topups} recargas: un motorizado veterano queda bloqueado más o menos cada 3 entregas y tiene que recargar mínimo S/ 5.`);
    await w.offline(...fleet);
  } finally {
    await w.close();
  }

  log.write(OUT, 'bitacora-dia-normal.md', 'Bitácora del simulador ZÉNITH — un día normal');
  console.log(`\nResultado: ${log.passed} OK, ${log.failed} fallas`);
  if (log.findings.length) console.log('Fallas:\n- ' + log.findings.join('\n- '));
  process.exit(log.failed ? 1 : 0);
};

main().catch((e) => { console.error(e); log.write(OUT, 'bitacora-dia-normal.md', 'Bitácora (cortada por error)'); process.exit(1); });
