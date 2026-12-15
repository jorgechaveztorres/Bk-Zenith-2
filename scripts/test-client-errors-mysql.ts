/**
 * Prueba: la app del celular reporta errores al servidor propio, sin datos personales.
 * Necesita MySQL de prueba (scripts/sim/sim.env) con la migración 035.
 * Uso: npx tsx scripts/test-client-errors-mysql.ts
 */
import type { AddressInfo } from 'net';
import jwt from 'jsonwebtoken';
import { createApp } from '../server/app';
import { getPool, closePool } from '../server/config/mysql';
import { jwtSecret } from '../server/services/auth.service';
import { scrubText, scrubScreen } from '../server/services/client-error.service';

let pass = 0;
let fail = 0;
const ok = (cond: boolean, name: string, extra?: unknown) => {
  if (cond) { pass++; console.log(`  [OK] ${name}`); } else { fail++; console.log(`  [FAIL] ${name}`, extra ?? ''); }
};

(async () => {
  if (!process.env.DB_NAME || !/sim|test/.test(process.env.DB_NAME)) throw new Error('Usa la base de prueba (sim.env).');
  const pool = getPool();
  await pool.query('DELETE FROM client_errors');
  const server = createApp().listen(0);
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/api`;
  const tok = (claims: object) => jwt.sign(claims, jwtSecret(), { expiresIn: '1h', issuer: 'zenith' });
  const driverTok = tok({ sub: 'u-conductor-1', role: 'driver', adm: false });
  const adminTok = tok({ sub: 'u-admin-1', role: 'passenger', adm: true });
  const post = async (body: unknown, token?: string, ip = '10.0.0.1') => {
    const r = await fetch(`${base}/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const get = async (path: string, token?: string) => {
    const r = await fetch(`${base}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };

  try {
    // 1. Limpieza del texto
    const dirty = 'TypeError en pedido de kike.prueba@gmail.com tel +51 987 654 321 en -8.111612,-79.028712 token eyJhbGciOi.eyJzdWIiOi.abc123 url https://shocos.nom.pe/zenith-api/api/rides?phone=987654321';
    const clean = scrubText(dirty, 500);
    ok(!clean.includes('kike.prueba') && clean.includes('[correo]'), 'quita correos', clean);
    ok(!/987\s?654/.test(clean), 'quita teléfonos', clean);
    ok(!clean.includes('-8.111612') && clean.includes('[coord]'), 'quita coordenadas', clean);
    ok(!clean.includes('eyJhbGciOi'), 'quita tokens', clean);
    ok(!clean.includes('?phone='), 'quita parámetros de URL', clean);
    ok(scrubScreen('https://app/rides/3f2a1b4c-1111-2222-3333-444455556666/track?x=1') === '/rides/:id/track', 'pantalla sin ids ni parámetros');

    // 2. Reporte con sesión de conductor
    let r = await post({ kind: 'crash', message: 'TypeError: no se pudo leer lat de kike.prueba@gmail.com', stack: 'at RideScreen (app.js:10:5)\nat x', screen: '/conductor/viaje/3f2a1b4c-1111-2222-3333-444455556666?d=1', appVersion: '1.0', platform: 'android' }, driverTok);
    ok(r.status === 201, 'conductor reporta un cierre: 201', r);
    const [rows] = await pool.query<any[]>('SELECT * FROM client_errors ORDER BY id DESC LIMIT 1');
    const row = rows[0] ?? {};
    ok(row.role === 'driver' && row.user_id === 'u-conductor-1', 'guarda rol e id interno, no nombre', row);
    ok(!String(row.message).includes('kike.prueba') && row.screen === '/conductor/viaje/:id', 'mensaje y pantalla limpios', row);
    ok(row.app_version === '1.0' && row.platform === 'android', 'guarda versión y plataforma', row);

    // 3. Sin sesión (error antes del login) también se guarda
    r = await post({ kind: 'js_error', message: 'ReferenceError: x is not defined', screen: '/login' });
    ok(r.status === 201, 'sin sesión: 201', r);
    const [anon] = await pool.query<any[]>("SELECT role, user_id FROM client_errors WHERE screen = '/login'");
    ok(anon[0] && anon[0].role === null && anon[0].user_id === null, 'sin sesión: sin rol ni id', anon[0]);

    // 4. Token falso no rompe ni se usa
    r = await post({ kind: 'unhandled', message: 'falla', screen: '/' }, 'token-falso');
    ok(r.status === 201, 'token inválido: se guarda sin sesión', r);

    // 5. Datos malos
    r = await post({ kind: 'otro', message: 'x' });
    ok(r.status === 400, 'tipo inválido: 400', r);
    r = await post({ kind: 'crash', message: '' });
    ok(r.status === 400, 'sin mensaje: 400', r);
    r = await post({ kind: 'crash', message: 'x'.repeat(5000), stack: 'y'.repeat(20000) });
    const [[big]] = await pool.query<any[]>('SELECT CHAR_LENGTH(message) m, CHAR_LENGTH(stack) s FROM client_errors ORDER BY id DESC LIMIT 1');
    ok(r.status === 201 && big.m <= 500 && big.s <= 4000, 'texto largo se recorta', big);

    // 6. Agrupado para el admin
    for (let i = 0; i < 3; i++) await post({ kind: 'crash', message: `TypeError: fallo ${i + 7}`, stack: 'at Mapa (map.js:1:1)', screen: '/cliente/mapa' }, driverTok, '10.0.0.2');
    const sum = await get('/admin/client-errors?days=7', adminTok);
    const grp = (sum.json?.errors ?? []).find((e: any) => e.screen === '/cliente/mapa');
    ok(sum.status === 200 && grp && grp.total === 3, 'admin ve el error agrupado 3 veces', sum.json);
    const one = await get(`/admin/client-errors/${grp?.fingerprint}`, adminTok);
    ok(one.status === 200 && String(one.json?.error?.stack).includes('map.js'), 'admin ve el último caso con su pila', one.json);
    const noAdmin = await get('/admin/client-errors', driverTok);
    ok(noAdmin.status === 403, 'un conductor no puede ver los errores: 403', noAdmin.status);

    // 7. Límite: un celular en bucle no llena la tabla
    let limited = 0;
    for (let i = 0; i < 35; i++) {
      const x = await post({ kind: 'js_error', message: `bucle ${i}` }, undefined, '10.0.0.9');
      if (x.status === 429) limited++;
    }
    ok(limited > 0, 'más de 30 reportes en 15 min: 429', limited);
  } finally {
    server.close();
    await closePool();
  }
  console.log(`\nResultado: ${pass} OK, ${fail} fallas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
