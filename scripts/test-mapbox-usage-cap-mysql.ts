/**
 * Prueba del freno de gasto de Mapbox (api_usage_counters + app_settings) contra
 * MySQL/MariaDB real. Verifica que reserveMapboxCall():
 *  - deja pasar llamadas mientras no se llegó al límite del día,
 *  - corta en seco apenas se pasa del límite (sin dejar que se llegue a llamar a Mapbox),
 *  - no deja "basura": si corta, el contador queda igual que antes (no se cobra lo que no se usó),
 *  - cada proveedor (geocoding/directions) tiene su propio límite independiente.
 * Requiere: database/migrations/030_mapbox_usage_cap.sql aplicada y las variables DB_*.
 * Uso: npx tsx scripts/test-mapbox-usage-cap-mysql.ts
 */
import { getPool, closePool } from '../server/config/mysql';
import { clearSettingsCache } from '../server/services/settings.service';
import { reserveMapboxCall } from '../server/services/mapbox-usage.service';
import { HttpError } from '../server/services/http-error';

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
};

const PROVIDER = 'test_provider_cap';
const SETTING_KEY = 'test_provider_daily_cap';

const countFor = async (provider: string): Promise<number> => {
  const [rows] = await getPool().query<any[]>(
    'SELECT call_count FROM api_usage_counters WHERE provider = ? AND usage_day = CURDATE()', [provider]
  );
  return rows[0] ? Number(rows[0].call_count) : 0;
};

const setCap = async (value: number) => {
  await getPool().execute(
    `INSERT INTO app_settings (setting_key, setting_value, description) VALUES (?, ?, NULL)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [SETTING_KEY, JSON.stringify(String(value))]
  );
  clearSettingsCache();
};

(async () => {
  console.log('--- Freno de gasto de Mapbox ---');
  const pool = getPool();
  // Limpieza de corridas anteriores.
  await pool.execute('DELETE FROM api_usage_counters WHERE provider IN (?, ?)', [PROVIDER, `${PROVIDER}_b`]);
  await pool.execute('DELETE FROM app_settings WHERE setting_key = ?', [SETTING_KEY]);
  clearSettingsCache();

  // 1) Cap = 3: las primeras 3 llamadas pasan.
  await setCap(3);
  for (let i = 1; i <= 3; i++) {
    await reserveMapboxCall(PROVIDER, SETTING_KEY, 999);
  }
  check('Deja pasar las primeras 3 llamadas (cap=3)', (await countFor(PROVIDER)) === 3, { count: await countFor(PROVIDER) });

  // 2) La 4ta llamada debe cortar (HttpError 503) y el contador NO debe quedar en 4.
  let blocked = false;
  let statusCode = 0;
  try {
    await reserveMapboxCall(PROVIDER, SETTING_KEY, 999);
  } catch (err) {
    blocked = true;
    if (err instanceof HttpError) statusCode = err.statusCode;
  }
  check('La 4ta llamada corta (no llega a "llamar a Mapbox")', blocked);
  check('El error es HttpError 503 (no un 500 genérico)', statusCode === 503, { statusCode });
  check('El contador no quedó inflado por la llamada cortada (sigue en 3, no se "cobró" lo que no se usó)', (await countFor(PROVIDER)) === 3, { count: await countFor(PROVIDER) });

  // 3) Un proveedor distinto tiene su propio contador: no se bloquea por el otro.
  await reserveMapboxCall(`${PROVIDER}_b`, SETTING_KEY, 999);
  check('Otro proveedor (ej. geocoding vs. directions) no comparte el límite', (await countFor(`${PROVIDER}_b`)) === 1);

  // 4) Si no hay ajuste en app_settings, usa el valor por defecto que pasa el código (no inventa uno distinto).
  await pool.execute('DELETE FROM app_settings WHERE setting_key = ?', ['test_provider_no_setting_cap']);
  clearSettingsCache();
  await pool.execute('DELETE FROM api_usage_counters WHERE provider = ?', ['test_provider_default']);
  await reserveMapboxCall('test_provider_default', 'test_provider_no_setting_cap', 1);
  let blockedByDefault = false;
  try {
    await reserveMapboxCall('test_provider_default', 'test_provider_no_setting_cap', 1);
  } catch {
    blockedByDefault = true;
  }
  check('Sin ajuste guardado, usa el límite por defecto del código (cap=1 corta en la 2da)', blockedByDefault);

  // Limpieza final.
  await pool.execute('DELETE FROM api_usage_counters WHERE provider IN (?, ?, ?)', [PROVIDER, `${PROVIDER}_b`, 'test_provider_default']);
  await pool.execute('DELETE FROM app_settings WHERE setting_key IN (?, ?)', [SETTING_KEY, 'test_provider_no_setting_cap']);

  console.log(`\n${passed} pasaron, ${failed} fallaron.`);
  await closePool();
  process.exit(failed > 0 ? 1 : 0);
})().catch(async (err) => {
  console.error('Error inesperado:', err);
  await closePool();
  process.exit(1);
});
