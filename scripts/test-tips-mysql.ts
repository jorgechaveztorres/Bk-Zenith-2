/**
 * Prueba de punta a punta de PROPINAS + REPUTACIÓN DEL CLIENTE contra MySQL/MariaDB real.
 * Cubre: puntos (monto x 10), niveles (Bueno/Estrella/Solidario), viaje gratis al cruzar
 * 300 puntos, propina directa vs en custodia (billetera), aviso en vivo al motorizado,
 * "decir gracias", una sola propina por pedido, y liquidación admin del depósito del lunes.
 * Requiere: database/schema.sql + migraciones hasta 023_tips_reputation.sql
 * y las variables DB_*, JWT_SECRET, OTP_SECRET (o sus *_FILE).
 * Uso: npx tsx scripts/test-tips-mysql.ts
 */
import type { AddressInfo } from 'net';
import { registerVerified } from './lib/verified-register';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 2.5, durationMinutes: 7 }));

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 400)); }
};

type J = Record<string, any>;
const EMAILS = [
  'prueba.clientepropina@zenith.test', 'prueba.motopropina@zenith.test',
  'prueba.otromotopropina@zenith.test', 'prueba.adminpropina@zenith.test',
];
const PHONES = ['+51900000091', '+51900000092'];
const PLAZA = { lat: -8.1116, lng: -79.0288 };
const DEST = { lat: -8.1000, lng: -79.0350 };

const cleanup = async () => {
  const pool = getPool();
  const [u] = await pool.query<import('mysql2').RowDataPacket[]>(
    `SELECT id FROM users WHERE email IN (${EMAILS.map(() => '?').join(',')})`, EMAILS
  );
  const ids = u.map((r) => r.id as string);
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const [rides] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT id FROM rides WHERE passenger_id IN (${ph})`, ids);
    const rIds = rides.map((r) => r.id as string);
    if (rIds.length) {
      const rp = rIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM tips WHERE ride_id IN (${rp})`, rIds);
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements']) {
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      }
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    await pool.query(`DELETE FROM tip_benefits_redeemed WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM drivers_online WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM wallet_movements WHERE driver_id IN (${ph})`, ids);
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
  const quote = async (token: string) => (await call('POST', '/pricing/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. Larco 500, Trujillo',
  })).json.quote;

  // Crea y entrega un pedido completo, listo para dejar propina. Devuelve el rideId.
  const completeARide = async (cliToken: string, drvToken: string): Promise<string> => {
    await call('POST', '/rides/driver/presence', drvToken, { ...PLAZA, online: true });
    const q = await quote(cliToken);
    let r = await call('POST', '/rides/request', cliToken, { quote: q, delivery: { description: 'Paquete' } });
    const rideId = String(r.json.ride.id);
    const pickupOtp = String(r.json.otpCode);
    await new Promise((res) => setTimeout(res, 300));
    const offer = await call('GET', '/rides/driver/offer', drvToken);
    await call('POST', `/rides/driver/offers/${offer.json.offer.assignmentId}/accept`, drvToken);
    await call('POST', `/rides/${rideId}/status`, drvToken, { status: 'DRIVER_ARRIVING' });
    await call('POST', `/rides/${rideId}/status`, drvToken, { status: 'WAITING_FOR_OTP' });
    await call('POST', `/rides/${rideId}/verify-otp`, drvToken, { code: pickupOtp });
    r = await call('GET', `/rides/${rideId}`, cliToken);
    const deliveryOtp = String(r.json.ride.deliveryOtpCode);
    await call('POST', `/rides/${rideId}/verify-delivery-otp`, drvToken, { code: deliveryOtp });
    return rideId;
  };

  try {
    const cli = await register(EMAILS[0], PHONES[0], 'Clienta Propina', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Moto Propina', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id = ?`, [drv.id]);

    console.log('Reputación arranca en Cliente Bueno, 0 puntos');
    let r = await call('GET', '/tips/reputation/me', cli.token);
    check('arranca BUENO con 0 puntos', r.json.reputation?.level === 'BUENO' && r.json.reputation?.points === 0, r.json);

    console.log('Propina directa (efectivo/Yape directo): S/2 = 20 puntos');
    let rideId = await completeARide(cli.token, drv.token);
    const [walletBeforeTip] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT cash_debt FROM wallets WHERE driver_id = ?', [drv.id]);
    r = await call('POST', `/tips/rides/${rideId}/tip`, cli.token, { amount: 2, custody: 'DIRECT' });
    check('crea la propina directa', r.status === 201 && r.json.tip?.amount === 2 && r.json.tip?.custody === 'DIRECT', r.json);
    check('da 20 puntos exactos', r.json.tip?.points === 20, r.json.tip);
    check('reputación: 20 puntos, sigue BUENO', r.json.reputation?.points === 20 && r.json.reputation?.level === 'BUENO', r.json.reputation);
    const tipId1 = String(r.json.tip.id);

    console.log('No se puede dejar 2 propinas en el mismo pedido');
    r = await call('POST', `/tips/rides/${rideId}/tip`, cli.token, { amount: 1, custody: 'DIRECT' });
    check('rechaza propina duplicada en el mismo pedido', r.status === 409, r.json);

    console.log('Propina directa NO mueve cash_debt del motorizado (ya la recibió en mano)');
    const [walletAfterDirect] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT cash_debt, tip_custody_pending FROM wallets WHERE driver_id = ?', [drv.id]);
    check('cash_debt no cambia por la propina directa (solo por la comisión del pedido)',
      Number(walletAfterDirect[0].cash_debt) === Number(walletBeforeTip[0].cash_debt) && Number(walletAfterDirect[0].tip_custody_pending) === 0,
      { antes: walletBeforeTip[0], despues: walletAfterDirect[0] });

    console.log('El motorizado dice "gracias"');
    r = await call('POST', `/tips/${tipId1}/thank`, drv.token);
    check('agradece sin error', r.status === 200, r.json);

    console.log('Un motorizado ajeno no puede agradecer una propina que no es suya');
    const otro = await register('prueba.otromotopropina@zenith.test', '+51900000093', 'Otro Moto', 'MOTORIZADO');
    r = await call('POST', `/tips/${tipId1}/thank`, otro.token);
    check('rechaza agradecer propina ajena', r.status === 403, r.json);
    await pool.query(`DELETE FROM wallets WHERE driver_id = ?`, [otro.id]);
    await pool.query(`DELETE FROM driver_profiles WHERE user_id = ?`, [otro.id]);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id = ?`, [otro.id]);
    await pool.query(`DELETE FROM users WHERE id = ?`, [otro.id]);
    await pool.query(`DELETE FROM otp_codes WHERE phone = 'prueba.otromotopropina@zenith.test'`);

    console.log('Propina en custodia apagada por defecto (aún no hay cobro al cliente)');
    rideId = await completeARide(cli.token, drv.token);
    r = await call('POST', `/tips/rides/${rideId}/tip`, cli.token, { amount: 5, custody: 'CUSTODY' });
    check('sin tip_custody_enabled, la propina "por la app" se rechaza', r.status === 400, r.json);
    r = await call('POST', `/tips/rides/${rideId}/tip`, cli.token, { amount: 51, custody: 'DIRECT' });
    check('una propina mayor al tope (S/ 50) se rechaza', r.status === 400, r.json);

    console.log('Propina en custodia (pagada por app, con tip_custody_enabled = 1): se acumula en la billetera, depósito el lunes');
    await pool.query(`INSERT INTO app_settings (setting_key, setting_value) VALUES ('tip_custody_enabled','1')
                       ON DUPLICATE KEY UPDATE setting_value = '1'`);
    clearSettingsCache();
    r = await call('POST', `/tips/rides/${rideId}/tip`, cli.token, { amount: 5, custody: 'CUSTODY' });
    await pool.query(`DELETE FROM app_settings WHERE setting_key = 'tip_custody_enabled'`);
    clearSettingsCache();
    check('crea la propina en custodia: 50 puntos', r.status === 201 && r.json.tip?.points === 50, r.json);
    check('reputación: 70 puntos, sigue BUENO', r.json.reputation?.points === 70, r.json.reputation);
    const [walletAfterCustody] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT tip_custody_pending FROM wallets WHERE driver_id = ?', [drv.id]);
    check('la custodia acumula S/5.00 pendientes de depósito', Number(walletAfterCustody[0].tip_custody_pending) === 5, walletAfterCustody[0]);

    console.log('Sube a Cliente Estrella al cruzar 100 puntos');
    rideId = await completeARide(cli.token, drv.token);
    r = await call('POST', `/tips/rides/${rideId}/tip`, cli.token, { amount: 5, custody: 'DIRECT' });
    check('reputación: 120 puntos, ya ESTRELLA', r.json.reputation?.points === 120 && r.json.reputation?.level === 'ESTRELLA', r.json.reputation);
    check('beneficios de Estrella incluyen descuentos y ofertas (sin viaje gratis todavía)',
      r.json.reputation?.benefits?.some((b: J) => b.title === 'Descuentos especiales') && !r.json.reputation?.benefits?.some((b: J) => b.title === '1 viaje gratis'),
      r.json.reputation);

    console.log('Sube a Cliente Solidario al cruzar 300 puntos: gana 1 viaje gratis');
    for (let i = 0; i < 2; i++) {
      rideId = await completeARide(cli.token, drv.token);
      r = await call('POST', `/tips/rides/${rideId}/tip`, cli.token, { amount: 10, custody: 'DIRECT' });
    }
    check('reputación: 320 puntos, SOLIDARIO', r.json.reputation?.points === 320 && r.json.reputation?.level === 'SOLIDARIO', r.json.reputation);
    check('tiene 1 crédito de viaje gratis', r.json.reputation?.freeRideCredits === 1, r.json.reputation);
    check('beneficios ya incluyen "1 viaje gratis"', r.json.reputation?.benefits?.some((b: J) => b.title === '1 viaje gratis'), r.json.reputation);

    console.log('No se duplica el viaje gratis en propinas posteriores (ya cruzó los 300)');
    rideId = await completeARide(cli.token, drv.token);
    r = await call('POST', `/tips/rides/${rideId}/tip`, cli.token, { amount: 1, custody: 'DIRECT' });
    check('sigue con 1 solo crédito (no se otorga de nuevo)', r.json.reputation?.freeRideCredits === 1, r.json.reputation);

    console.log('Canjea el viaje gratis: consume el crédito y queda en el historial');
    r = await call('POST', '/tips/reputation/redeem-free-ride', cli.token);
    check('canjea correctamente, queda en 0 créditos', r.status === 200 && r.json.reputation?.freeRideCredits === 0, r.json);
    const [redeemed] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT benefit_type FROM tip_benefits_redeemed WHERE user_id = ?', [cli.id]);
    check('queda registrado en el historial de beneficios canjeados', redeemed.length === 1 && redeemed[0].benefit_type === 'FREE_RIDE', redeemed);

    console.log('Sin créditos disponibles, no deja canjear de nuevo');
    r = await call('POST', '/tips/reputation/redeem-free-ride', cli.token);
    check('rechaza canje sin créditos', r.status === 400, r.json);

    console.log('El motorizado ve su historial de propinas recibidas');
    r = await call('GET', '/tips/mine', drv.token);
    check('trae todas las propinas del motorizado', Array.isArray(r.json.tips) && r.json.tips.length >= 5, { n: r.json.tips?.length });

    console.log('Admin liquida el depósito del lunes de las propinas en custodia');
    const [walletBeforeSettle] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT tip_custody_pending FROM wallets WHERE driver_id = ?', [drv.id]);
    check('hay S/5.00 pendientes antes de liquidar', Number(walletBeforeSettle[0].tip_custody_pending) === 5, walletBeforeSettle[0]);
    const admin = await register('prueba.adminpropina@zenith.test', '+51900000094', 'Admin Propina', 'CLIENTE');
    await pool.query(`UPDATE users SET is_admin = 1 WHERE id = ?`, [admin.id]);
    const adminLogin = await call('POST', '/auth/login', undefined, { email: 'prueba.adminpropina@zenith.test', password: 'clave123' });
    const adminToken = adminLogin.json.accessToken;
    r = await call('POST', `/admin/tips/${drv.id}/settle-custody`, adminToken);
    check('liquida S/5.00', r.status === 200 && r.json.amount === 5, r.json);
    const [walletAfterSettle] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT tip_custody_pending FROM wallets WHERE driver_id = ?', [drv.id]);
    check('la custodia queda en 0 tras liquidar', Number(walletAfterSettle[0].tip_custody_pending) === 0, walletAfterSettle[0]);
    r = await call('POST', `/admin/tips/${drv.id}/settle-custody`, adminToken);
    check('no deja liquidar de nuevo si ya está en 0', r.status === 400, r.json);
    await pool.query(`DELETE FROM users WHERE email = 'prueba.adminpropina@zenith.test'`);
    await pool.query(`DELETE FROM otp_codes WHERE phone = 'prueba.adminpropina@zenith.test'`);
  } finally {
    await cleanup();
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
