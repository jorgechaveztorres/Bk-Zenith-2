/**
 * Prueba de punta a punta de la fase 1 del buscador (Mz/Lt + referencia visual), contra MySQL/MariaDB de PRUEBA.
 * Cubre: referencia obligatoria si el punto es dudoso, rechazo de teléfonos, sello falso, app sin actualizar,
 * taxi (referencia opcional), qué ve el motorizado en la oferta y en el viaje, y que la referencia se oculta al terminar.
 * Requiere la migración 037 y las variables de scripts/sim/sim.env.
 * Uso: npx tsx scripts/test-direcciones-referencia-mysql.ts
 */
import { guard, Logbook, startWorld, P, sleep, type J, type Pt } from './sim/kit';
import { signPrecision } from '../server/services/address-precision.service';

guard();
const log = new Logbook();

async function main() {
  const w = await startWorld(log);
  try {
    const client = await w.person('Cliente Direcciones', 'CLIENTE', P.plaza);

    const from = P.plaza;
    const to = P.urbCalifornia;
    const delivery = { description: 'Paquete de prueba', receptorName: 'Receptor Sim', receptorPhone: '944555666' };
    const tok = (p: 'EXACT' | 'APPROX' | 'MANUAL', pt: Pt) => signPrecision(p, pt.lat, pt.lng);

    // Cada pedido que se crea y se cancela usa su propio cliente: varias cancelaciones seguidas bloquearían a uno solo.
    let owner = client;
    const request = async (addressDetails: J | undefined, pts: { from: Pt; to: Pt } = { from, to }) => {
      owner = await w.person(`Cliente Direcciones ${Math.random().toString(36).slice(2, 6)}`, 'CLIENTE', P.plaza);
      const q = await w.quote(owner, pts.from, pts.to);
      const body: J = { quote: q, paymentMethod: 'cash', delivery };
      if (addressDetails) body.addressDetails = addressDetails;
      return owner.call('POST', '/rides/request', body);
    };
    const cancel = async (rideId: string) => {
      const r = await owner.call('POST', `/rides/${rideId}/cancel`, { reason: 'prueba' });
      log.check('el pedido de prueba se cancela por la app', r.status === 200, r);
    };
    const saved = (rideId: string) => w.row(
      `SELECT origin_detail, origin_reference, origin_precision, destination_detail, destination_reference, destination_precision
         FROM rides WHERE id = ?`, [rideId]);

    log.scene('1. Punto dudoso sin referencia: no deja pedir');
    const r1 = await request({ origin: { precisionToken: tok('EXACT', from) }, destination: { precisionToken: tok('APPROX', to) } });
    log.check('responde 400', r1.status === 400, r1);
    log.check('el mensaje pide una referencia del punto de entrega', /referencia/i.test(String(r1.json.error || r1.json.message || '')) && /entrega/i.test(String(r1.json.error || r1.json.message || '')), r1.json);
    const recojoDudoso = await request({ origin: { precisionToken: tok('MANUAL', from) }, destination: { precisionToken: tok('EXACT', to) } });
    log.check('recojo tocado en el mapa sin referencia también se frena', recojoDudoso.status === 400 && /recojo/i.test(JSON.stringify(recojoDudoso.json)), recojoDudoso);

    log.scene('2. Referencia con teléfono: se rechaza');
    const r2 = await request({
      origin: { precisionToken: tok('EXACT', from) },
      destination: { precisionToken: tok('APPROX', to), reference: 'llamar al 987 654 321 cuando llegues' },
    });
    log.check('responde 400 por el teléfono', r2.status === 400 && /tel[eé]fono/i.test(JSON.stringify(r2.json)), r2);

    log.scene('3. Sello de otro punto: el servidor no se deja engañar');
    const r3 = await request({ origin: { precisionToken: tok('EXACT', from) }, destination: { precisionToken: tok('EXACT', P.mallPlaza) } });
    log.check('un sello EXACT de otro lugar se trata como dudoso (400)', r3.status === 400, r3);
    const r3b = await request({ origin: { precisionToken: tok('EXACT', from) }, destination: { precisionToken: 'EXACT.inventado' } });
    log.check('un sello inventado también (400)', r3b.status === 400, r3b);

    log.scene('4. Punto exacto sin referencia: pasa');
    const r4 = await request({ origin: { precisionToken: tok('EXACT', from) }, destination: { precisionToken: tok('EXACT', to), detail: 'Dpto 301' } });
    log.check('responde 201', r4.status === 201, r4);
    const s4 = await saved(String(r4.json.ride?.id));
    log.check('guarda EXACT/EXACT y el Dpto', s4?.origin_precision === 'EXACT' && s4?.destination_precision === 'EXACT' && s4?.destination_detail === 'Dpto 301' && s4?.destination_reference === null, s4);
    await cancel(String(r4.json.ride?.id));

    log.scene('5. App sin actualizar (sin addressDetails): sigue funcionando');
    const r5 = await request(undefined);
    log.check('responde 201', r5.status === 201, r5);
    const s5 = await saved(String(r5.json.ride?.id));
    log.check('precisión queda vacía (desconocida)', s5?.origin_precision === null && s5?.destination_precision === null, s5);
    await cancel(String(r5.json.ride?.id));

    log.scene('6. Taxi: la referencia es opcional');
    owner = await w.person('Pasajero Direcciones', 'CLIENTE', P.plaza);
    const qt = await w.quote(owner, from, to, true);
    if (!qt) log.note('el taxi no cotizó en esta base (sin autos o fuera de horario); se salta la escena');
    else {
      const rt = await owner.call('POST', '/taxi/request', {
        quote: qt, paymentMethod: 'cash',
        addressDetails: { origin: { precisionToken: tok('APPROX', from) }, destination: { precisionToken: tok('APPROX', to) } },
      });
      log.check('taxi dudoso sin referencia: no se frena por la referencia', rt.status !== 400 || !/referencia/i.test(JSON.stringify(rt.json)), rt);
      if (rt.json.ride?.id) {
        const st = await saved(String(rt.json.ride.id));
        log.check('taxi guarda APPROX', st?.destination_precision === 'APPROX', st);
        await cancel(String(rt.json.ride.id));
      }
    }

    log.scene('7. Pedido válido con Mz/Lt y referencia, de punta a punta');
    const buyer = await w.person('Cliente Entrega Real', 'CLIENTE', P.plaza);
    const moto = await w.driver('Moto Direcciones', P.plaza, { veteran: true });
    const q7 = await w.quote(buyer, from, to);
    const r7 = await buyer.call('POST', '/rides/request', { quote: q7, paymentMethod: 'cash', delivery, addressDetails: {
      origin: { precisionToken: tok('EXACT', from) },
      destination: { precisionToken: tok('APPROX', to), detail: 'Mz B Lt 12', reference: '  rejas marrones,   frente a bodega azul ' },
    } });
    log.check('responde 201', r7.status === 201, r7);
    const rideId = String(r7.json.ride?.id || '');
    const s7 = await saved(rideId);
    log.check('guarda Mz/Lt, referencia limpia y APPROX', s7?.destination_detail === 'Mz B Lt 12'
      && s7?.destination_reference === 'rejas marrones, frente a bodega azul' && s7?.destination_precision === 'APPROX', s7);
    log.check('el cliente ve su referencia en el pedido', r7.json.ride?.destination?.reference === 'rejas marrones, frente a bodega azul', r7.json.ride?.destination);

    await sleep(400);
    let offer = await w.offerOf(moto);
    for (let i = 0; !offer && i < 30; i++) { await sleep(300); offer = await w.offerOf(moto); }
    log.check('el motorizado recibe la oferta', !!offer, offer);
    if (offer) {
      const s = JSON.stringify(offer);
      log.check('la oferta NO muestra la referencia ni el Mz/Lt (aún no aceptó)', !s.includes('rejas marrones') && !s.includes('Mz B Lt 12'), offer);
      const acc = await w.accept(moto, offer);
      log.check('acepta', acc.status === 200, acc);
      const seen = await w.ride(moto, rideId);
      log.check('ya aceptado, ve Mz/Lt y referencia del destino', seen?.destination?.detail === 'Mz B Lt 12'
        && seen?.destination?.reference === 'rejas marrones, frente a bodega azul' && seen?.destination?.precision === 'APPROX', seen?.destination);
      const end = await w.fullTrip(moto, buyer, rideId, from, to);
      log.check('viaje completo', end.status === 200, end);
      const after = await w.ride(buyer, rideId);
      log.check('terminado: la referencia ya no se muestra, el Mz/Lt sí', after?.destination?.reference === null && after?.destination?.detail === 'Mz B Lt 12', after?.destination);
    }
    // El motorizado de prueba se desconecta para no recibir ofertas de las pruebas que corren después.
    await w.offline(moto);
  } finally {
    await w.close();
  }
  console.log(`\nResultado: ${log.passed} PASS, ${log.failed} FAIL`);
  process.exit(log.failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
