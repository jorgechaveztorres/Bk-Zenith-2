/**
 * Pruebas obligatorias del módulo TAXI (Fase 1) contra MySQL/MariaDB real.
 * Requiere schema.sql + migraciones 002..018 aplicadas.
 * Uso: npx tsx scripts/test-taxi-mysql.ts
 */
import type { AddressInfo } from 'net';
import { registerVerified } from './lib/verified-register';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { getPool, closePool } from '../server/config/mysql';
import { DispatchService } from '../server/services/dispatch.service';
import { clearSettingsCache } from '../server/services/settings.service';
import { calculateTaxiFare, calculateNormalFare, calculateServerQuote } from '../server/services/pricing.service';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 3.2, durationMinutes: 9 }));

let passed = 0;
let failed = 0;
let stopped = false;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

type J = Record<string, any>;
const PHONES = ['+51900001001', '+51900001002', '+51900001003', '+51900001004'];
const EMAILS = ['prueba.taxicliente@zenith.test', 'prueba.taximoto@zenith.test', 'prueba.taxiauto@zenith.test', 'prueba.taxisincat@zenith.test'];

const PLAZA = { lat: -8.1116, lng: -79.0288 };
const NEAR = { lat: -8.1150, lng: -79.0300 };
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
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements']) await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    await pool.query(`DELETE FROM drivers_online WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM audit_logs WHERE actor_id IN (${ph})`, ids);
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
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  let server2: import('http').Server | undefined;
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
  const taxiQuote = async (token: string) => (await call('POST', '/taxi/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
  })).json.quote;
  const deliveryQuote = async (token: string) => (await call('POST', '/pricing/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
  })).json.quote;
  const pool = getPool();

  try {
    const cli = await register(EMAILS[0], PHONES[0], 'Cliente Taxi', 'CLIENTE');
    const dMoto = await register(EMAILS[1], PHONES[1], 'Solo Moto', 'MOTORIZADO');
    const dAuto = await register(EMAILS[2], PHONES[2], 'Solo Auto', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED' WHERE user_id IN (?, ?)`, [dMoto.id, dAuto.id]);
    await pool.query(`UPDATE driver_profiles SET vehicle_category = 'MOTO' WHERE user_id = ?`, [dMoto.id]);
    await pool.query(`UPDATE driver_profiles SET vehicle_category = 'AUTO' WHERE user_id = ?`, [dAuto.id]);
    // Desde Fase 2A, TAXI exige además el checklist documental completo y vigente.
    const farFuture = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
    await pool.query(
      `INSERT INTO driver_taxi_checklist
         (user_id, dni_number, dni_photo_path, license_category, soat_expiry, soat_photo_path,
          technical_review_expiry, technical_review_photo_path, tuc_number, tuc_photo_path,
          vehicle_front_photo_path, vehicle_side_photo_path, vehicle_plate_photo_path, face_photo_path, submitted_at)
       VALUES (?, '12345678', 'x', 'A-IIA', ?, 'x', ?, 'x', 'TUC-1', 'x', 'x', 'x', 'x', 'x', NOW(3))`,
      [dAuto.id, farFuture, farFuture]
    );

    await call('POST', '/rides/driver/presence', dMoto.token, { ...NEAR, online: true });
    await call('POST', '/rides/driver/presence', dAuto.token, { ...NEAR, online: true });

    // --- Prueba 1 y 2: filtro por categoría de vehículo ---
    console.log('Prueba 1/2: filtro MOTO/AUTO');
    const qTaxi1 = await taxiQuote(cli.token);
    let r = await call('POST', '/taxi/request', cli.token, { quote: qTaxi1 });
    check('pedido TAXI creado', r.status === 201 && r.json.ride?.status === 'SEARCHING_DRIVER', r.json);
    const rideTaxi = String(r.json.ride?.id);
    const [shRow] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT multiplier, shadow_multiplier FROM rides WHERE id = ?', [rideTaxi]);
    check('el viaje TAXI guarda el multiplicador sombra y cobra x1.00',
      Number(shRow[0]?.multiplier) === 1 && shRow[0]?.shadow_multiplier !== null, shRow[0]);
    await new Promise((res) => setTimeout(res, 300));
    const offMoto1 = await call('GET', '/rides/driver/offer', dMoto.token);
    const offAuto1 = await call('GET', '/rides/driver/offer', dAuto.token);
    check('Moto NUNCA recibe oferta TAXI', offMoto1.json.offer === null, offMoto1.json);
    check('Auto SÍ recibe la oferta TAXI', offAuto1.json.offer?.rideId === rideTaxi, offAuto1.json);
    if (failed > 0) { stopped = true; throw new Error('STOP: prueba 1/2 falló'); }
    await call('POST', `/rides/${rideTaxi}/cancel`, cli.token, { reason: 'fin prueba' });

    const qDel1 = await deliveryQuote(cli.token);
    r = await call('POST', '/rides/request', cli.token, { quote: qDel1, delivery: { description: 'Paquete', receptorName: 'Ana', receptorPhone: '944555666' } });
    check('pedido DELIVERY creado', r.status === 201, r.json);
    const rideDel = String(r.json.ride?.id);
    await new Promise((res) => setTimeout(res, 300));
    const offMoto2 = await call('GET', '/rides/driver/offer', dMoto.token);
    const offAuto2 = await call('GET', '/rides/driver/offer', dAuto.token);
    check('Auto NUNCA recibe oferta DELIVERY', offAuto2.json.offer === null, offAuto2.json);
    check('Moto SÍ recibe la oferta DELIVERY', offMoto2.json.offer?.rideId === rideDel, offMoto2.json);
    if (failed > 0) { stopped = true; throw new Error('STOP: prueba 1/2 falló'); }
    await call('POST', `/rides/${rideDel}/cancel`, cli.token, { reason: 'fin prueba' });

    // --- Prueba 3: cotización TAXI no canjea como DELIVERY (y viceversa) ---
    console.log('Prueba 3: HMAC cruzado TAXI/DELIVERY');
    const qTaxi2 = await taxiQuote(cli.token);
    r = await call('POST', '/rides/request', cli.token, { quote: qTaxi2 });
    check('cotización TAXI rechazada en /rides/request (genérico=DELIVERY)', r.status === 400, r.json);
    const qDel2 = await deliveryQuote(cli.token);
    r = await call('POST', '/taxi/request', cli.token, { quote: qDel2 });
    check('cotización DELIVERY rechazada en /taxi/request', r.status === 400, r.json);
    // Alterar pricingVersion/serviceType manualmente también debe fallar la firma.
    const tampered = { ...qTaxi2, serviceType: 'MOTO_DELIVERY' };
    r = await call('POST', '/taxi/request', cli.token, { quote: tampered });
    check('alterar serviceType invalida la firma HMAC', r.status === 400, r.json);
    if (failed > 0) { stopped = true; throw new Error('STOP: prueba 3 falló'); }

    // --- Prueba 4: precio TAXI cambia desde settings sin tocar código ---
    console.log('Prueba 4: precio TAXI configurable por settings');
    const [kmRow] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT setting_value FROM app_settings WHERE setting_key = 'taxi_price_km'`);
    const originalKm = String(kmRow[0]?.setting_value ?? '2.00');
    const before = await taxiQuote(cli.token);
    await pool.query(`UPDATE app_settings SET setting_value = '2.60' WHERE setting_key = 'taxi_price_km'`);
    clearSettingsCache();
    const after = await taxiQuote(cli.token);
    check('tarifa TAXI cambia al cambiar taxi_price_km (sin tocar código)', after.totalFare > before.totalFare, { before: before.totalFare, after: after.totalFare });
    await pool.query(`UPDATE app_settings SET setting_value = ? WHERE setting_key = 'taxi_price_km'`, [originalKm]);
    clearSettingsCache();
    if (failed > 0) { stopped = true; throw new Error('STOP: prueba 4 falló'); }

    // --- Prueba 4b: tarifa de lanzamiento Modelo B (migración 034) ---
    console.log('Prueba 4b: tarifa TAXI Modelo B (S/ 2.00 por km, mínimo S/ 5)');
    check('Moche a Plaza de Armas, 8.14 km en 19 min = S/ 16.28', (await calculateTaxiFare(8.14, 19)) === 16.28);
    check('carrera de 2 km en 6 min = S/ 5.00 (mínimo)', (await calculateTaxiFare(2, 6)) === 5.00);
    check('carrera de 2.5 km = S/ 5.00 exacto', (await calculateTaxiFare(2.5, 7)) === 5.00);
    check('el tiempo ya no cambia el precio (8.14 km en 19 min y en 45 min)', (await calculateTaxiFare(8.14, 45)) === 16.28);
    check('el delivery en moto no cambia (4.50 km = S/ 6.00)', calculateNormalFare(4.50) === 6.00);
    if (failed > 0) { stopped = true; throw new Error('STOP: prueba 4b falló'); }

    // --- Prueba 4c: dinámico del TAXI apagado (taxi_dynamic_enabled = 0), el delivery sigue igual ---
    console.log('Prueba 4c: dinámico del taxi apagado, se anota sin cobrar');
    const busy = { originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
      originAddress: 'Plaza de Armas', destAddress: 'Destino', pendingOrders: 10, availableDrivers: 1 };
    const tOff = await calculateServerQuote({ ...busy, serviceType: 'TAXI' });
    check('con mucha demanda el taxi cobra x1.00 (precio = tarifa base)', tOff.multiplier === 1 && tOff.totalFare === tOff.normalFare, tOff);
    check('el taxi anota x1.30 como multiplicador sombra', tOff.shadowMultiplier === 1.3, tOff);
    const dBusy = await calculateServerQuote({ ...busy });
    check('el delivery con la misma demanda sigue cobrando x1.30', dBusy.multiplier === 1.3 && dBusy.shadowMultiplier === undefined, dBusy);
    await pool.query(`UPDATE app_settings SET setting_value = '1' WHERE setting_key = 'taxi_dynamic_enabled'`);
    clearSettingsCache();
    const tOn = await calculateServerQuote({ ...busy, serviceType: 'TAXI' });
    check('si se vuelve a encender (taxi_dynamic_enabled = 1) el taxi cobra x1.30', tOn.multiplier === 1.3, tOn);
    await pool.query(`UPDATE app_settings SET setting_value = '0' WHERE setting_key = 'taxi_dynamic_enabled'`);
    clearSettingsCache();
    if (failed > 0) { stopped = true; throw new Error('STOP: prueba 4c falló'); }

    // --- Prueba 5: 10 viajes TAXI simulados sin error de cobro ---
    // Servidor aparte: el limitador general (100 req/15min, no relacionado a TAXI)
    // comparte estado por instancia; 10 viajes seguidos de prueba lo agotarían.
    console.log('Prueba 5: 10 viajes TAXI simulados');
    server2 = createApp().listen(0);
    const base2 = `http://127.0.0.1:${(server2.address() as AddressInfo).port}/api`;
    const call2 = async (method: string, path: string, token?: string, body?: unknown) => {
      const resp = await fetch(base2 + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: resp.status, json: (await resp.json()) as J };
    };
    const taxiQuote2 = async (token: string) => (await call2('POST', '/taxi/quote', token, {
      originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
      originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. España 1200, Trujillo',
    })).json.quote;
    for (let i = 0; i < 10; i++) {
      const q = await taxiQuote2(cli.token);
      r = await call2('POST', '/taxi/request', cli.token, { quote: q });
      if (r.status !== 201) { check(`viaje TAXI #${i + 1} creado`, false, r.json); break; }
      const rideId = String(r.json.ride?.id);
      const otp = String(r.json.otpCode);
      await new Promise((res) => setTimeout(res, 250));
      const off = await call2('GET', '/rides/driver/offer', dAuto.token);
      if (off.json.offer?.rideId !== rideId) { check(`viaje TAXI #${i + 1}: oferta al auto`, false, off.json); break; }
      await call2('POST', `/rides/driver/offers/${off.json.offer.assignmentId}/accept`, dAuto.token);
      await call2('POST', `/rides/${rideId}/status`, dAuto.token, { status: 'DRIVER_ARRIVING' });
      await call2('POST', `/rides/${rideId}/status`, dAuto.token, { status: 'WAITING_FOR_OTP' });
      await call2('POST', `/rides/${rideId}/verify-otp`, dAuto.token, { code: otp });
      const info = await call2('GET', `/rides/${rideId}`, cli.token);
      const deliveryOtp = String(info.json.ride?.deliveryOtpCode || '');
      const comp = await call2('POST', `/rides/${rideId}/verify-delivery-otp`, dAuto.token, { code: deliveryOtp });
      const ok = comp.status === 200 && comp.json.ride?.status === 'COMPLETED' && typeof q.totalFare === 'number' && q.totalFare > 0;
      check(`viaje TAXI #${i + 1} completado sin error de cobro (S/ ${q.totalFare})`, ok, comp.json);
      if (!ok) break;
    }

    // --- Parche 1.5 / Prueba 6: comisión bifurcada por orderType (taxi_commission vs platform_commission_rate) ---
    console.log('Prueba 6: comisión TAXI (10%) vs DELIVERY (tasa global)');
    await pool.query(`UPDATE app_settings SET setting_value = '0.10' WHERE setting_key = 'taxi_commission'`);
    await pool.query(`UPDATE app_settings SET setting_value = '0.17' WHERE setting_key = 'platform_commission_rate'`);
    clearSettingsCache();

    const commissionOf = async (driverId: string, rideId: string) => {
      const [rows] = await pool.query<import('mysql2').RowDataPacket[]>(
        `SELECT amount FROM wallet_movements WHERE driver_id = ? AND ride_id = ? AND type = 'platform_commission'`, [driverId, rideId]
      );
      return rows[0] ? Number(rows[0].amount) : null;
    };

    // Viaje TAXI con dAuto.
    const qTaxi6 = await taxiQuote(cli.token);
    r = await call('POST', '/taxi/request', cli.token, { quote: qTaxi6 });
    const rideTaxi6 = String(r.json.ride?.id);
    const otpTaxi6 = String(r.json.otpCode);
    await new Promise((res) => setTimeout(res, 300));
    const offTaxi6 = await call('GET', '/rides/driver/offer', dAuto.token);
    await call('POST', `/rides/driver/offers/${offTaxi6.json.offer.assignmentId}/accept`, dAuto.token);
    await call('POST', `/rides/${rideTaxi6}/status`, dAuto.token, { status: 'DRIVER_ARRIVING' });
    await call('POST', `/rides/${rideTaxi6}/status`, dAuto.token, { status: 'WAITING_FOR_OTP' });
    await call('POST', `/rides/${rideTaxi6}/verify-otp`, dAuto.token, { code: otpTaxi6 });
    const infoTaxi6 = await call('GET', `/rides/${rideTaxi6}`, cli.token);
    await call('POST', `/rides/${rideTaxi6}/verify-delivery-otp`, dAuto.token, { code: String(infoTaxi6.json.ride?.deliveryOtpCode) });
    const taxiCommission = await commissionOf(dAuto.id, rideTaxi6);
    const taxiExpected = Math.round(qTaxi6.totalFare * 0.10 * 100) / 100;
    check('viaje TAXI cobra taxi_commission (10%)', taxiCommission !== null && Math.abs(taxiCommission - taxiExpected) < 0.02, { taxiCommission, taxiExpected });

    // Viaje DELIVERY con dMoto.
    const qDel6 = await deliveryQuote(cli.token);
    r = await call('POST', '/rides/request', cli.token, { quote: qDel6, delivery: { description: 'Paquete', receptorName: 'Ana', receptorPhone: '944555666' } });
    const rideDel6 = String(r.json.ride?.id);
    const otpDel6 = String(r.json.otpCode);
    await new Promise((res) => setTimeout(res, 300));
    const offDel6 = await call('GET', '/rides/driver/offer', dMoto.token);
    await call('POST', `/rides/driver/offers/${offDel6.json.offer.assignmentId}/accept`, dMoto.token);
    await call('POST', `/rides/${rideDel6}/status`, dMoto.token, { status: 'DRIVER_ARRIVING' });
    await call('POST', `/rides/${rideDel6}/status`, dMoto.token, { status: 'WAITING_FOR_OTP' });
    await call('POST', `/rides/${rideDel6}/verify-otp`, dMoto.token, { code: otpDel6 });
    const infoDel6 = await call('GET', `/rides/${rideDel6}`, cli.token);
    await call('POST', `/rides/${rideDel6}/verify-delivery-otp`, dMoto.token, { code: String(infoDel6.json.ride?.deliveryOtpCode) });
    const delCommission = await commissionOf(dMoto.id, rideDel6);
    const delExpected = Math.round(qDel6.totalFare * 0.17 * 100) / 100;
    check('viaje DELIVERY cobra platform_commission_rate (tasa global)', delCommission !== null && Math.abs(delCommission - delExpected) < 0.02, { delCommission, delExpected });

    await pool.query(`UPDATE app_settings SET setting_value = '0.10' WHERE setting_key = 'platform_commission_rate'`);
    clearSettingsCache();
    if (failed > 0) { stopped = true; throw new Error('STOP: prueba 6 falló'); }

    // --- Parche 1.5 / Prueba 7: sin categoría de vehículo elegida -> nunca recibe ofertas ---
    console.log('Prueba 7: conductor sin categoría nunca recibe ofertas');
    const dSinCat = await register(EMAILS[3], PHONES[3], 'Sin Categoria', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED' WHERE user_id = ?`, [dSinCat.id]);
    const [catRow] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT vehicle_category FROM driver_profiles WHERE user_id = ?', [dSinCat.id]);
    check('conductor nuevo nace con vehicle_category = NULL (sin default MOTO)', catRow[0]?.vehicle_category === null, catRow[0]);
    await call('POST', '/rides/driver/presence', dSinCat.token, { ...NEAR, online: true });

    const qTaxi7 = await taxiQuote(cli.token);
    r = await call('POST', '/taxi/request', cli.token, { quote: qTaxi7 });
    const rideTaxi7 = String(r.json.ride?.id);
    const qDel7 = await deliveryQuote(cli.token);
    const rDel7 = await call('POST', '/rides/request', cli.token, { quote: qDel7, delivery: { description: 'Paquete', receptorName: 'Ana', receptorPhone: '944555666' } });
    await new Promise((res) => setTimeout(res, 300));
    const offSinCat = await call('GET', '/rides/driver/offer', dSinCat.token);
    check('conductor sin categoría NUNCA recibe oferta (ni TAXI ni DELIVERY)', offSinCat.json.offer === null, offSinCat.json);
    await call('POST', `/rides/${rideTaxi7}/cancel`, cli.token, { reason: 'fin prueba' });
    await call('POST', `/rides/${String(rDel7.json.ride?.id)}/cancel`, cli.token, { reason: 'fin prueba' });
    if (failed > 0) { stopped = true; throw new Error('STOP: prueba 7 falló'); }

    // --- Parche 1.5 / Prueba 8: verificación TAXI (APPROVED + sin suspensión + documentos TAXI completos) ---
    console.log('Prueba 8: verificación habilitado-TAXI');
    // 8a) APPROVED pero sin documentos TAXI (vehicle_category NULL, caso ya cubierto por dSinCat): no recibe TAXI.
    const qTaxi8a = await taxiQuote(cli.token);
    r = await call('POST', '/taxi/request', cli.token, { quote: qTaxi8a });
    const rideTaxi8a = String(r.json.ride?.id);
    await new Promise((res) => setTimeout(res, 300));
    const offSinCat8a = await call('GET', '/rides/driver/offer', dSinCat.token);
    check('APPROVED sin documentos TAXI (sin categoría): no recibe TAXI', offSinCat8a.json.offer === null, offSinCat8a.json);
    await call('POST', `/rides/${rideTaxi8a}/cancel`, cli.token, { reason: 'fin prueba' });

    // 8b) SUSPENDED: no recibe nada (ni TAXI ni DELIVERY), aunque tenga categoría y documentos completos.
    await pool.query(`UPDATE driver_profiles SET status = 'SUSPENDED', suspended_until = NOW(3) + INTERVAL 1 DAY WHERE user_id = ?`, [dAuto.id]);
    const qTaxi8b = await taxiQuote(cli.token);
    r = await call('POST', '/taxi/request', cli.token, { quote: qTaxi8b });
    const rideTaxi8b = String(r.json.ride?.id);
    await new Promise((res) => setTimeout(res, 300));
    const offSuspended = await call('GET', '/rides/driver/offer', dAuto.token);
    check('conductor SUSPENDED no recibe oferta TAXI', offSuspended.json.offer === null, offSuspended.json);
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', suspended_until = NULL WHERE user_id = ?`, [dAuto.id]);
    await call('POST', `/rides/${rideTaxi8b}/cancel`, cli.token, { reason: 'fin prueba' });
    if (failed > 0) { stopped = true; throw new Error('STOP: prueba 8 falló'); }
  } finally {
    if (!stopped || true) await cleanup();
    server.close();
    try { server2!.close(); } catch {}
  }
};

main()
  .then(async () => {
    console.log(`\nTotal: ${passed} pasadas, ${failed} fallidas`);
    await closePool();
    process.exit(failed > 0 ? 1 : 0);
  })
  .catch(async (err) => {
    console.error('ERROR FATAL:', err instanceof Error ? err.message : err);
    console.log(`\nTotal: ${passed} pasadas, ${failed} fallidas`);
    try { await closePool(); } catch {}
    process.exit(1);
  });
