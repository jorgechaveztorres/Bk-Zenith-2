/**
 * Prueba de geocode.service.ts (Mapbox) con fetch simulado — no usa red real ni token real,
 * y tampoco necesita base de datos: el freno de gasto (mapbox-usage.service.ts) se
 * desactiva aquí a propósito. Esa parte (que si corta de verdad) se prueba aparte,
 * contra MySQL real, en scripts/test-mapbox-usage-cap-mysql.ts.
 */
import { setMapboxUsageGate } from '../server/services/mapbox-usage.service';
setMapboxUsageGate(async () => {}); // sin base de datos en esta prueba: no reserva cupo, no corta.

process.env.MAPBOX_TOKEN = 'fake-token-para-test';

const mockForwardResponse = {
  features: [
    {
      properties: {
        name: 'Av. España',
        place_formatted: 'Trujillo, La Libertad, Perú',
        full_address: 'Av. España 123, Centro, Trujillo, La Libertad, Perú',
        coordinates: { longitude: -79.0301, latitude: -8.1125 },
      },
    },
    {
      properties: {
        name: 'Av. España (otro tramo)',
        place_formatted: 'Trujillo, La Libertad, Perú',
        coordinates: { longitude: -79.031, latitude: -8.111 },
      },
    },
  ],
};

const mockReverseResponse = {
  features: [
    {
      properties: {
        name: 'Plaza de Armas',
        place_formatted: 'Trujillo, La Libertad, Perú',
        full_address: 'Plaza de Armas, Centro, Trujillo, La Libertad, Perú',
        coordinates: { longitude: -79.0299, latitude: -8.1116 },
      },
    },
  ],
};

const mockEmptyResponse = { features: [] };

let lastUrl = '';
(globalThis as any).fetch = async (url: string) => {
  lastUrl = url;
  const body = url.includes('/forward')
    ? url.includes('q=zzz_no_existe')
      ? mockEmptyResponse
      : mockForwardResponse
    : mockReverseResponse;
  return { ok: true, json: async () => body } as Response;
};

let passed = 0;
let failed = 0;
const check = (label: string, cond: boolean) => {
  if (cond) { passed++; console.log(`  OK  ${label}`); }
  else { failed++; console.log(`  FALLA  ${label}`); }
};

async function main() {
  const { searchAddress, reverseGeocode } = await import('../server/services/geocode.service');

  console.log('1) searchAddress — construye bien la URL y el contrato de salida');
  const results = await searchAddress('Av España Trujillo');
  check('URL usa /forward', lastUrl.includes('/forward'));
  check('URL incluye access_token', lastUrl.includes('access_token=fake-token-para-test'));
  check('URL incluye country=pe', lastUrl.includes('country=pe'));
  check('devuelve 2 resultados', results.length === 2);
  check('address = full_address cuando existe', results[0].address === 'Av. España 123, Centro, Trujillo, La Libertad, Perú');
  check('address cae a name+place_formatted si no hay full_address', results[1].address === 'Av. España (otro tramo), Trujillo, La Libertad, Perú');
  check('lat/lng correctos (coordinates.latitude/longitude)', results[0].lat === -8.1125 && results[0].lng === -79.0301);

  console.log('2) searchAddress — valida longitud mínima');
  let threw = false;
  try { await searchAddress('ab'); } catch (e: any) { threw = true; check('q corta -> HttpError 400', e.statusCode === 400); }
  check('lanzó error con q corta', threw);

  console.log('3) searchAddress — sin resultados');
  const empty = await searchAddress('zzz_no_existe');
  check('devuelve array vacío sin resultados', Array.isArray(empty) && empty.length === 0);

  console.log('4) reverseGeocode — contrato de salida');
  const place = await reverseGeocode(-8.1116, -79.0299);
  check('URL usa /reverse', lastUrl.includes('/reverse'));
  check('URL incluye longitude/latitude', lastUrl.includes('longitude=-79.0299') && lastUrl.includes('latitude=-8.1116'));
  check('address correcto', place.address === 'Plaza de Armas, Centro, Trujillo, La Libertad, Perú');
  check('lat/lng = los enviados (no los de Mapbox)', place.lat === -8.1116 && place.lng === -79.0299);

  console.log('5) reverseGeocode — coordenadas inválidas');
  let threw2 = false;
  try { await reverseGeocode(999, -79); } catch (e: any) { threw2 = true; check('lat fuera de rango -> HttpError 400', e.statusCode === 400); }
  check('lanzó error con lat inválida', threw2);

  console.log('6) caché — segunda llamada igual no vuelve a llamar fetch');
  let fetchCalls = 0;
  const realFetch = (globalThis as any).fetch;
  (globalThis as any).fetch = async (...args: any[]) => { fetchCalls++; return realFetch(...args); };
  await searchAddress('Av España Trujillo'); // ya en caché de la llamada 1, no debería llamar fetch
  check('no llamó fetch (hit de caché)', fetchCalls === 0);

  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error('Error inesperado:', e); process.exit(1); });
