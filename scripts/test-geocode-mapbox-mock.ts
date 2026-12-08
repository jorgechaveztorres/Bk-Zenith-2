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

const mockSingleResponse = {
  features: [
    {
      properties: {
        name: 'Av. Larco',
        place_formatted: 'Trujillo, La Libertad, Perú',
        full_address: 'Av. Larco 500, Trujillo, La Libertad, Perú',
        coordinates: { longitude: -79.0315, latitude: -8.1130 },
      },
    },
  ],
};

let lastUrl = '';
let nominatimCalls = 0;
const qOf = (url: string): string => new URL(url).searchParams.get('q') || '';
(globalThis as any).fetch = async (url: string) => {
  lastUrl = url;
  if (url.includes('nominatim.openstreetmap.org')) {
    nominatimCalls++;
    if (qOf(url).includes('FALLBACK_TEST')) {
      return {
        ok: true,
        json: async () => [
          { display_name: 'Urbanización Primavera Mz A Lt 5, Trujillo, Perú', lat: '-8.1300', lon: '-79.0450' },
        ],
      } as Response;
    }
    return { ok: true, json: async () => [] } as Response;
  }
  const body = url.includes('/forward')
    ? qOf(url).includes('zzz_no_existe') || qOf(url).includes('FALLBACK_TEST')
      ? mockEmptyResponse
      : qOf(url).includes('SINGLE_RESULT_TEST')
        ? mockSingleResponse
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
  check('usa Search Box API (searchbox/v1/forward)', lastUrl.includes('/search/searchbox/v1/forward'));
  check('URL incluye access_token', lastUrl.includes('access_token=fake-token-para-test'));
  check('URL incluye language=es', lastUrl.includes('language=es'));
  check('URL incluye country=PE', lastUrl.includes('country=PE'));
  check('URL incluye limit=5', lastUrl.includes('limit=5'));
  check('URL incluye proximity fijo de Trujillo', lastUrl.includes(encodeURIComponent('-79.0295,-8.1117')));
  check('URL incluye bbox fijo de Trujillo', lastUrl.includes(encodeURIComponent('-79.15,-8.20,-78.90,-8.02')));
  check('URL incluye types pedidos', lastUrl.includes(encodeURIComponent('address,place,poi,neighborhood,locality')));
  check('URL incluye auto_complete=true', lastUrl.includes('auto_complete=true'));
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
  check('reverso sigue en Geocoding v6 (no Search Box)', lastUrl.includes('/search/geocode/v6/reverse'));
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

  console.log('7) alias de Trujillo — UNT se expande antes de buscar');
  const aliasResults = await searchAddress('UNT');
  check('expandió UNT al nombre completo en la consulta a Mapbox', qOf(lastUrl).includes('Universidad Nacional de Trujillo'));
  check('alias -> sigue devolviendo resultados', aliasResults.length === 2);

  console.log('8) limpieza de Urb./Mz./Lt. — no estorban la búsqueda');
  await searchAddress('Urb. Las Flores Mz. A Lt. 5');
  const cleanedQ = qOf(lastUrl);
  check('quitó "Urb."', !/urb/i.test(cleanedQ));
  check('quitó "Mz."', !/\bmz\b/i.test(cleanedQ));
  check('quitó "Lt."', !/\blt\b/i.test(cleanedQ));
  check('conservó el resto de la dirección', cleanedQ.includes('Las Flores') && cleanedQ.includes('5'));

  console.log('9b) con 1 resultado de Mapbox YA NO cae a Nominatim (antes caía con <2)');
  const callsBeforeSingle = nominatimCalls;
  const single = await searchAddress('SINGLE_RESULT_TEST Av Larco');
  check('no llamó a Nominatim con 1 resultado de Mapbox', nominatimCalls === callsBeforeSingle);
  check('devuelve el único resultado de Mapbox', single.length === 1 && single[0].address.includes('Larco'));

  console.log('9) respaldo Nominatim — Mapbox sin resultados -> OpenStreetMap');
  const callsBefore = nominatimCalls;
  const fallback = await searchAddress('FALLBACK_TEST Urb. Primavera');
  check('sí llamó a Nominatim (Mapbox no encontró nada)', nominatimCalls === callsBefore + 1);
  check('devolvió el resultado de Nominatim', fallback.length === 1 && fallback[0].address.includes('Primavera'));
  check('lat/lng vienen de Nominatim (parseados de string a number)', fallback[0].lat === -8.13 && fallback[0].lng === -79.045);

  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error('Error inesperado:', e); process.exit(1); });
