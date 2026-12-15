/**
 * Prueba: historial de estados del viaje (taxi y delivery) y hora de cancelación.
 * Correr DESPUÉS de una simulación (dia-normal y/o al-limite) sobre la base de prueba,
 * con la migración 036. Revisa todos los viajes que dejó la simulación.
 * Uso: npx tsx scripts/test-ride-history-mysql.ts
 */
import type { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';
import { createApp } from '../server/app';
import { getPool, closePool } from '../server/config/mysql';
import { jwtSecret } from '../server/services/auth.service';
import { recordRideStatus } from '../server/services/ride-history.service';

let pass = 0;
let fail = 0;
const ok = (cond: boolean, name: string, extra?: unknown) => {
  if (cond) { pass++; console.log(`  [OK] ${name}`); } else { fail++; console.log(`  [FAIL] ${name}`, extra ?? ''); }
};

(async () => {
  if (!process.env.DB_NAME || !/sim|test/.test(process.env.DB_NAME)) throw new Error('Usa la base de prueba (sim.env).');
  const pool = getPool();
  const server = createApp().listen(0);
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/api`;
  const tok = (claims: object) => jwt.sign(claims, jwtSecret(), { expiresIn: '1h', issuer: 'zenith' });
  try {
    const [rides] = await pool.query<any[]>(
      `SELECT r.id, r.status, r.order_type, r.cancelled_at, r.cancel_reason,
              (SELECT to_status FROM ride_status_history h WHERE h.ride_id = r.id ORDER BY h.id DESC LIMIT 1) AS last_status,
              (SELECT to_status FROM ride_status_history h WHERE h.ride_id = r.id ORDER BY h.id ASC LIMIT 1) AS first_status,
              (SELECT COUNT(*) FROM ride_status_history h WHERE h.ride_id = r.id) AS n
         FROM rides r`);
    ok(rides.length > 50, `hay viajes de la simulación para revisar (${rides.length})`);
    const types = new Set(rides.filter((r) => Number(r.n) > 0).map((r) => String(r.order_type)));
    ok(types.size >= 2, `el historial cubre taxi y delivery (${[...types].join(', ')})`);

    const noHistory = rides.filter((r) => Number(r.n) === 0);
    ok(noHistory.length === 0, 'todo viaje tiene historial', noHistory.slice(0, 5).map((r) => r.id));
    const badFirst = rides.filter((r) => Number(r.n) > 0 && r.first_status !== 'SEARCHING_DRIVER');
    ok(badFirst.length === 0, 'el historial empieza en "buscando conductor"', badFirst.slice(0, 5));
    const mismatch = rides.filter((r) => Number(r.n) > 0 && r.last_status !== r.status);
    ok(mismatch.length === 0, 'el último registro coincide con el estado actual del viaje', mismatch.slice(0, 5).map((r) => [r.id, r.status, r.last_status]));

    // Cadena continua: cada "desde" es el "hacia" anterior
    const [hist] = await pool.query<any[]>('SELECT ride_id, from_status, to_status FROM ride_status_history ORDER BY ride_id, id');
    let broken = 0; let prevRide = ''; let prevTo: string | null = null;
    for (const h of hist) {
      if (h.ride_id !== prevRide) { prevRide = h.ride_id; prevTo = null; }
      if ((h.from_status ?? null) !== prevTo) broken++;
      prevTo = h.to_status;
    }
    ok(broken === 0, 'la cadena de estados no tiene saltos', broken);

    const cancelled = rides.filter((r) => r.status === 'CANCELLED');
    ok(cancelled.length > 0 && cancelled.every((r) => r.cancelled_at), `todos los cancelados tienen hora de cancelación (${cancelled.length})`,
      cancelled.filter((r) => !r.cancelled_at).map((r) => r.id).slice(0, 5));
    ok(rides.filter((r) => r.status !== 'CANCELLED').every((r) => !r.cancelled_at), 'los no cancelados no tienen hora de cancelación');

    // Sin datos personales: solo códigos, nunca el texto libre del motivo
    const [reasons] = await pool.query<any[]>('SELECT DISTINCT reason_code FROM ride_status_history WHERE reason_code IS NOT NULL');
    ok(reasons.every((r) => /^[A-Z0-9_]{1,40}$/.test(r.reason_code)), 'los motivos son solo códigos', reasons.map((r) => r.reason_code));
    const freeTexts = new Set(rides.map((r) => r.cancel_reason).filter((t) => t && !/^[A-Z0-9_]+$/.test(t)));
    ok(![...reasons].some((r) => freeTexts.has(r.reason_code)), 'el texto que escribe la persona no pasa al historial');
    const [cols] = await pool.query<any[]>("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ride_status_history'");
    const names = cols.map((c) => c.COLUMN_NAME).join(',');
    ok(!/lat|lng|phone|name|email|address/i.test(names), 'la tabla no tiene columnas de ubicación ni de contacto', names);
    const [sys] = await pool.query<any[]>("SELECT COUNT(*) n FROM ride_status_history WHERE actor_role = 'system' AND actor_id IS NOT NULL");
    ok(Number(sys[0].n) === 0, 'los cambios automáticos no llevan id de persona');

    // Código de motivo saneado y sin duplicados cuando no cambia el estado
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await recordRideStatus(conn, 'prueba-x', 'IN_PROGRESS', 'IN_PROGRESS', 'driver', 'd1', 'X');
      await recordRideStatus(conn, 'prueba-x', 'IN_PROGRESS', 'CANCELLED', 'admin', 'a1', 'llamó Juan al 987 654 321!!');
      const [x] = await conn.query<any[]>("SELECT * FROM ride_status_history WHERE ride_id = 'prueba-x'");
      ok(x.length === 1, 'si el estado no cambia, no se registra');
      ok(/^[A-Z0-9_]+$/.test(x[0]?.reason_code ?? ''), 'un motivo con texto queda convertido en código', x[0]?.reason_code);
      await conn.rollback();
    } finally { conn.release(); }

    // Consulta del historial desde el panel admin
    const rideId = String(rides.find((r) => Number(r.n) >= 4)?.id);
    const get = async (token?: string) => {
      const r = await fetch(`${base}/admin/rides/${rideId}/history`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      return { status: r.status, json: (await r.json().catch(() => null)) as any };
    };
    ok((await get()).status === 401, 'sin sesión no se puede ver el historial');
    ok((await get(tok({ sub: 'u-cond', role: 'driver', adm: false }))).status === 403, 'un conductor no puede ver el historial');
    const a = await get(tok({ sub: 'u-admin', role: 'passenger', adm: true }));
    const h = a.json?.history ?? [];
    ok(a.status === 200 && h.length >= 4, `el admin ve el historial (${h.length} cambios)`, a);
    ok(h[0]?.secondsSincePrevious === null && h.slice(1).every((e: any) => typeof e.secondsSincePrevious === 'number'), 'cada cambio trae los segundos desde el anterior');
  } finally {
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${pass} OK, ${fail} fallas`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error(e); await closePool().catch(() => {}); process.exit(1); });
