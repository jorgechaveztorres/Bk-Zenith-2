/**
 * Prueba de punta a punta del SISTEMA DE RECOMPENSAS (motorizados/taxistas) contra
 * MySQL/MariaDB real. Cubre: puntos por viaje completado, 5 estrellas (+5), propina,
 * Ruta ZÉNITH de 4 paradas, cancelación del conductor, los 6 premios fijos
 * (200/400/600/1000/1500/2500 puntos) cada uno canjeable una sola vez para siempre
 * sin descontar puntos ni reiniciar ciclo, panel admin (pendientes + marcar entregado)
 * y el barrido semanal de "sin cancelar" (+50).
 * Requiere: database/schema.sql + migraciones hasta 025_driver_rewards_milestones.sql
 * y las variables DB_*, JWT_SECRET, OTP_SECRET (o sus *_FILE).
 * Uso: npx tsx scripts/test-driver-rewards-mysql.ts
 */
import type { AddressInfo } from 'net';
import type { RowDataPacket } from 'mysql2';
import { createApp } from '../server/app';
import { setEmailSender } from '../server/services/email.service';
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { setRouteProvider, MockRouteProvider } from '../server/services/routes.service';
import { DriverRewardsService } from '../server/services/driver-rewards.service';

const inbox = new Map<string, string>();
setEmailSender({ async send(to: string, _subject: string, text: string) { const m = text.match(/(\d{6})/); if (m) inbox.set(to, m[1]); } });
setRouteProvider(new MockRouteProvider({ distanceKm: 2.5, durationMinutes: 7 }));

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 500)); }
};

type J = Record<string, any>;
const EMAILS = [
  'prueba.clienterecompensa@zenith.test', 'prueba.motorecompensa@zenith.test',
  'prueba.motorecompensa2@zenith.test', 'prueba.adminrecompensa@zenith.test',
];
const PHONES = ['+51900000101', '+51900000102', '+51900000103'];
const LAT0 = -8.1116;
const LNG0 = -79.0288;
const PLAZA = { lat: LAT0, lng: LNG0 };
const DEST = { lat: -8.1000, lng: -79.0350 };
const R_KM = 6371;
const kmToLatStep = (km: number) => (km / R_KM) * (180 / Math.PI);

const cleanup = async () => {
  const pool = getPool();
  const [u] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM users WHERE email IN (${EMAILS.map(() => '?').join(',')})`, EMAILS
  );
  const ids = u.map((r) => r.id as string);
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const [rides] = await pool.query<RowDataPacket[]>(`SELECT id FROM rides WHERE passenger_id IN (${ph})`, ids);
    const rIds = rides.map((r) => r.id as string);
    const [routes] = await pool.query<RowDataPacket[]>(`SELECT id FROM zenith_routes WHERE requester_id IN (${ph})`, ids);
    const routeIds = routes.map((r) => r.id as string);
    if (rIds.length) {
      const rp = rIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM tips WHERE ride_id IN (${rp})`, rIds);
      for (const t of ['assignments', 'dispatch_logs', 'operational_events', 'wallet_movements']) {
        await pool.query(`DELETE FROM ${t} WHERE ride_id IN (${rp})`, rIds);
      }
      await pool.query(`DELETE FROM idempotency_keys WHERE resource_id IN (${rp})`, rIds);
      await pool.query(`DELETE FROM rides WHERE id IN (${rp})`, rIds);
    }
    if (routeIds.length) {
      const rp = routeIds.map(() => '?').join(',');
      await pool.query(`DELETE FROM wallet_movements WHERE ride_id IN (${rp})`, routeIds);
      await pool.query(`DELETE FROM zenith_route_stops WHERE route_id IN (${rp})`, routeIds);
      await pool.query(`DELETE FROM zenith_routes WHERE id IN (${rp})`, routeIds);
    }
    await pool.query(`DELETE FROM driver_reward_redemptions WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_reward_points_log WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM tip_benefits_redeemed WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM drivers_online WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM wallet_movements WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM wallets WHERE driver_id IN (${ph})`, ids);
    await pool.query(`DELETE FROM driver_profiles WHERE user_id IN (${ph})`, ids);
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
    await call('POST', '/auth/register/start', undefined, { email });
    const r = await call('POST', '/auth/register/verify', undefined, { email, phone, code: inbox.get(email), password: 'clave123', fullName: name, role });
    return { token: String(r.json.accessToken), id: String(r.json.user?.id) };
  };
  const quote = async (token: string) => (await call('POST', '/pricing/quote', token, {
    originLat: PLAZA.lat, originLng: PLAZA.lng, destLat: DEST.lat, destLng: DEST.lng,
    originAddress: 'Plaza de Armas, Trujillo', destAddress: 'Av. Larco 500, Trujillo',
  })).json.quote;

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
    const cli = await register(EMAILS[0], PHONES[0], 'Clienta Recompensa', 'CLIENTE');
    const drv = await register(EMAILS[1], PHONES[1], 'Moto Recompensa', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3) WHERE user_id = ?`, [drv.id]);

    console.log('Arranca en 0 puntos, próximo premio Bandana (nivel 1, 200 pts)');
    let r = await call('GET', '/driver-rewards/me', drv.token);
    check('arranca en 0 puntos', r.json.reward?.points === 0 && r.json.reward?.nextRewardLevel === 1, r.json);
    check('no puede canjear todavía', r.json.reward?.canRedeemNext === false, r.json.reward);

    console.log('Viaje completado: +10 puntos');
    let rideId = await completeARide(cli.token, drv.token);
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('10 puntos tras completar el pedido', r.json.reward?.points === 10, r.json.reward);

    console.log('Calificación 5 estrellas: +5 puntos extra');
    r = await call('POST', `/rides/${rideId}/rate`, cli.token, { rating: 5 });
    check('califica OK', r.status === 200, r.json);
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('15 puntos tras las 5 estrellas', r.json.reward?.points === 15, r.json.reward);

    console.log('Propina recibida en el mismo pedido: +10 puntos extra');
    r = await call('POST', `/tips/rides/${rideId}/tip`, cli.token, { amount: 2, custody: 'DIRECT' });
    check('propina aceptada', r.status === 201, r.json);
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('25 puntos tras la propina', r.json.reward?.points === 25, r.json.reward);

    console.log('Calificación con menos de 5 estrellas NO da puntos extra');
    rideId = await completeARide(cli.token, drv.token); // +10 -> 35
    r = await call('POST', `/rides/${rideId}/rate`, cli.token, { rating: 4 });
    check('califica OK con 4 estrellas', r.status === 200, r.json);
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('35 puntos (solo el +10 del viaje, sin bono de estrellas)', r.json.reward?.points === 35, r.json.reward);

    console.log('Cancelación del conductor: -20 puntos');
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    const q2 = await quote(cli.token);
    r = await call('POST', '/rides/request', cli.token, { quote: q2, delivery: { description: 'Paquete 2' } });
    const rideId2 = String(r.json.ride.id);
    await new Promise((res) => setTimeout(res, 300));
    const offer2 = await call('GET', '/rides/driver/offer', drv.token);
    await call('POST', `/rides/driver/offers/${offer2.json.offer.assignmentId}/accept`, drv.token);
    r = await call('POST', `/rides/${rideId2}/cancel`, drv.token, { reason: 'Se malogró la moto' });
    check('el motorizado cancela antes de iniciar', r.status === 200, r.json);
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('15 puntos tras la cancelación (35 - 20)', r.json.reward?.points === 15, r.json.reward);

    console.log('Cancelación del CLIENTE no resta puntos al conductor');
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    const q3 = await quote(cli.token);
    r = await call('POST', '/rides/request', cli.token, { quote: q3, delivery: { description: 'Paquete 3' } });
    const rideId3 = String(r.json.ride.id);
    await new Promise((res) => setTimeout(res, 300));
    const offer3 = await call('GET', '/rides/driver/offer', drv.token);
    await call('POST', `/rides/driver/offers/${offer3.json.offer.assignmentId}/accept`, drv.token);
    r = await call('POST', `/rides/${rideId3}/cancel`, cli.token, { reason: 'Ya no lo necesito' });
    check('el cliente cancela', r.status === 200, r.json);
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('sigue en 15 puntos (la cancelación del cliente no penaliza al conductor)', r.json.reward?.points === 15, r.json.reward);

    console.log('Ruta ZÉNITH de 4 paradas completada: +30 puntos');
    const pickup = { address: 'Recojo', lat: LAT0, lng: LNG0 };
    const dropoffs4 = [1.75, 1.75, 1.75, 1.75].reduce<{ address: string; lat: number; lng: number }[]>((acc, km, i) => {
      const prevLat = i === 0 ? pickup.lat : acc[i - 1].lat;
      acc.push({ address: `Entrega ${i + 1}`, lat: prevLat + kmToLatStep(km), lng: LNG0 });
      return acc;
    }, []);
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    r = await call('POST', '/zenith-route/request', cli.token, { pickup, dropoffs: dropoffs4 });
    const routeId = String(r.json.route.id);
    await call('POST', `/zenith-route/${routeId}/accept`, drv.token);
    await call('POST', `/zenith-route/${routeId}/start`, drv.token);
    for (let seq = 1; seq <= 4; seq++) {
      await call('POST', `/zenith-route/${routeId}/stops/${seq}/arrive`, drv.token);
      r = await call('POST', `/zenith-route/${routeId}/stops/${seq}/delivered`, drv.token);
    }
    check('la ruta de 4 paradas terminó COMPLETED', r!.json.route?.status === 'COMPLETED', r!.json.route);
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('45 puntos tras la Ruta ZÉNITH de 4 paradas (15 + 30)', r.json.reward?.points === 45, r.json.reward);

    console.log('Ruta ZÉNITH de 1 sola parada NO da el bono de 4 paradas');
    await call('POST', '/rides/driver/presence', drv.token, { ...PLAZA, online: true });
    const oneStop = [{ address: 'Única', lat: LAT0 + kmToLatStep(2), lng: LNG0 }];
    r = await call('POST', '/zenith-route/request', cli.token, { pickup, dropoffs: oneStop });
    const routeId1 = String(r.json.route.id);
    await call('POST', `/zenith-route/${routeId1}/accept`, drv.token);
    await call('POST', `/zenith-route/${routeId1}/start`, drv.token);
    await call('POST', `/zenith-route/${routeId1}/stops/1/arrive`, drv.token);
    r = await call('POST', `/zenith-route/${routeId1}/stops/1/delivered`, drv.token);
    check('ruta de 1 parada también COMPLETED', r.json.route?.status === 'COMPLETED', r.json.route);
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('sigue en 45 puntos (sin bono de 4 paradas)', r.json.reward?.points === 45, r.json.reward);

    console.log('No se puede canjear antes de llegar al umbral del siguiente premio');
    r = await call('POST', '/driver-rewards/redeem', drv.token);
    check('rechaza canje con solo 45 puntos (faltan para 200)', r.status === 400, r.json);

    console.log('Al llegar a 200 puntos, puede canjear el Nivel 1 (Bandana)');
    await pool.query(`UPDATE driver_profiles SET reward_points = 200 WHERE user_id = ?`, [drv.id]);
    r = await call('POST', '/driver-rewards/redeem', drv.token);
    check('canjea Nivel 1: Bandana ZÉNITH', r.status === 201 && r.json.redemption?.level === 1 && r.json.redemption?.rewardName === 'Bandana ZÉNITH', r.json);
    check('el canje NO consume los puntos (siguen en 200)', r.json.reward?.points === 200, r.json.reward);
    check('siguiente premio ahora es el nivel 2 (Guantes)', r.json.reward?.nextRewardLevel === 2, r.json.reward);
    const redemptionId1 = String(r.json.redemption.id);

    console.log('No puede volver a pedir Bandana (ya la reclamó): solo puede ir por Guantes');
    r = await call('POST', '/driver-rewards/redeem', drv.token);
    check('rechaza canjear de nuevo: aún no llega a 400 puntos para Guantes', r.status === 400 && /Guantes/.test(r.json.message), r.json);

    console.log('Con puntos de sobra, igual se reclama en orden: primero el de menor puntaje pendiente (otro conductor)');
    const drv2 = await register(EMAILS[2], PHONES[2], 'Moto Recompensa 2', 'MOTORIZADO');
    await pool.query(`UPDATE driver_profiles SET status = 'APPROVED', vehicle_category = 'MOTO', reviewed_at = NOW(3), reward_points = 3000 WHERE user_id = ?`, [drv2.id]);
    r = await call('POST', '/driver-rewards/redeem', drv2.token);
    check('con 3000 puntos reclama primero el Nivel 1 (el de menor puntaje aún pendiente)', r.status === 201 && r.json.redemption?.level === 1, r.json);
    check('los 3000 puntos no se tocan (no se consumen)', r.json.reward?.points === 3000, r.json.reward);
    check('siguiente premio pasa a ser el nivel 2', r.json.reward?.nextRewardLevel === 2, r.json.reward);

    console.log('No se puede canjear 2 veces el mismo premio para siempre (constraint de BD)');
    try {
      await pool.query(
        `INSERT INTO driver_reward_redemptions (id, driver_id, level, reward_name, points_at_redeem, status)
         VALUES (?, ?, 1, 'Bandana ZÉNITH', 200, 'PENDING')`, [`rwr_dup_${Date.now()}`, drv.id]
      );
      check('debió rechazar el duplicado por UNIQUE(driver_id, level)', false);
    } catch (err) {
      check('la BD rechaza el duplicado (driver_id, level)', /Duplicate entry/i.test((err as Error).message), (err as Error).message);
    }

    console.log('Reclama los 6 premios: ninguno descuenta puntos, ninguno se reinicia');
    await pool.query(`UPDATE driver_profiles SET reward_points = 400 WHERE user_id = ?`, [drv.id]);
    r = await call('POST', '/driver-rewards/redeem', drv.token);
    check('canjea Nivel 2: Guantes', r.json.redemption?.level === 2, r.json);
    await pool.query(`UPDATE driver_profiles SET reward_points = 600 WHERE user_id = ?`, [drv.id]);
    r = await call('POST', '/driver-rewards/redeem', drv.token);
    check('canjea Nivel 3: Gorra', r.json.redemption?.level === 3, r.json);
    await pool.query(`UPDATE driver_profiles SET reward_points = 1000 WHERE user_id = ?`, [drv.id]);
    r = await call('POST', '/driver-rewards/redeem', drv.token);
    check('canjea Nivel 4: Aceite Motul', r.json.redemption?.level === 4, r.json);
    await pool.query(`UPDATE driver_profiles SET reward_points = 1500 WHERE user_id = ?`, [drv.id]);
    r = await call('POST', '/driver-rewards/redeem', drv.token);
    check('canjea Nivel 5: Mantenimiento gratis', r.json.redemption?.level === 5, r.json);
    await pool.query(`UPDATE driver_profiles SET reward_points = 2500 WHERE user_id = ?`, [drv.id]);
    r = await call('POST', '/driver-rewards/redeem', drv.token);
    check('canjea Nivel 6: Kit completo', r.json.redemption?.level === 6, r.json);
    check('no queda siguiente premio (ya reclamó los 6)', r.json.reward?.nextRewardLevel === null, r.json.reward);
    check('los puntos siguen en 2500 (nunca se descontaron)', r.json.reward?.points === 2500, r.json.reward);

    console.log('Al reclamar los 6, un intento más de canjear se rechaza (no hay ciclos)');
    r = await call('POST', '/driver-rewards/redeem', drv.token);
    check('rechaza: ya no hay más premios por reclamar', r.status === 400, r.json);

    console.log('Historial de canjes del conductor');
    r = await call('GET', '/driver-rewards/mine', drv.token);
    check('trae todos sus canjes', Array.isArray(r.json.redemptions) && r.json.redemptions.length >= 6, { n: r.json.redemptions?.length });

    console.log('Panel admin: canjes pendientes + marcar entregado');
    const admin = await register(EMAILS[3], PHONES[0].replace('101', '104'), 'Admin Recompensa', 'CLIENTE');
    await pool.query(`UPDATE users SET is_admin = 1 WHERE id = ?`, [admin.id]);
    const adminLogin = await call('POST', '/auth/login', undefined, { email: EMAILS[3], password: 'clave123' });
    const adminToken = adminLogin.json.accessToken;
    r = await call('GET', '/admin/driver-rewards/pending', adminToken);
    check('ve canjes pendientes de ambos conductores', Array.isArray(r.json.redemptions) && r.json.redemptions.some((x: J) => x.id === redemptionId1), { n: r.json.redemptions?.length });
    r = await call('POST', `/admin/driver-rewards/${redemptionId1}/deliver`, adminToken);
    check('marca la Bandana del conductor 1 como entregada', r.status === 200 && r.json.redemption?.status === 'DELIVERED', r.json);
    r = await call('POST', `/admin/driver-rewards/${redemptionId1}/deliver`, adminToken);
    check('no deja marcar entregado 2 veces', r.status === 409, r.json);

    console.log('Barrido semanal "sin cancelar": +50 puntos si completó algo y no canceló nada esa semana');
    // Semana ISO ya cerrada (lunes-domingo anterior a la actual).
    const now = new Date();
    const dow = (now.getUTCDay() + 6) % 7;
    const thisMonday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - dow));
    const closedMonday = new Date(thisMonday); closedMonday.setUTCDate(closedMonday.getUTCDate() - 7);
    const midWeek = new Date(closedMonday); midWeek.setUTCDate(midWeek.getUTCDate() + 2); // miércoles de esa semana
    const midWeekSql = midWeek.toISOString().slice(0, 19).replace('T', ' ');

    await pool.query(`UPDATE rides SET completed_at = ? WHERE id = ?`, [midWeekSql, rideId]);
    await pool.query(`UPDATE driver_profiles SET reward_last_week_processed = NULL WHERE user_id = ?`, [drv.id]);
    r = await call('GET', '/driver-rewards/me', drv.token);
    const beforeSweep = Number(r.json.reward.points);
    const awarded = await DriverRewardsService.sweepWeeklyNoCancelBonus();
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('otorga +50 por la semana sin cancelar', Number(r.json.reward.points) === beforeSweep + 50, { antes: beforeSweep, despues: r.json.reward.points, awarded });

    console.log('El barrido no otorga el bono 2 veces para la misma semana ya procesada');
    const awarded2 = await DriverRewardsService.sweepWeeklyNoCancelBonus();
    r = await call('GET', '/driver-rewards/me', drv.token);
    check('los puntos no vuelven a subir al repetir el barrido', Number(r.json.reward.points) === beforeSweep + 50, r.json.reward);

    console.log('Conductor inactivo esa semana (drv2, sin viajes propios) no recibe el bono');
    await pool.query(`UPDATE driver_profiles SET reward_last_week_processed = NULL WHERE user_id = ?`, [drv2.id]);
    r = await call('GET', '/driver-rewards/me', drv2.token);
    const beforeSweep2 = Number(r.json.reward.points);
    await DriverRewardsService.sweepWeeklyNoCancelBonus();
    r = await call('GET', '/driver-rewards/me', drv2.token);
    check('conductor inactivo esa semana no gana el bono', Number(r.json.reward.points) === beforeSweep2, r.json.reward);
  } finally {
    await cleanup();
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  if (failed > 0) process.exit(1);
};

main().catch((err) => { console.error(err); process.exit(1); });
