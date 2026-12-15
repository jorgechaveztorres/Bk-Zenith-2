/**
 * Prueba de autocompleteAddress/getPlaceDetails (Google Places) con fetch simulado —
 * no usa red real ni llave real, y tampoco necesita base de datos: el freno de gasto
 * (mapbox-usage.service.ts, reutilizado para 'google_places_details') se reemplaza aquí
 * por un contador en memoria para verificar que SOLO getPlaceDetails lo invoca.
 */
import { setMapboxUsageGate, setUsageCapPeek } from '../server/services/mapbox-usage.service';

let gateCalls: { provider: string; capSettingKey: string; defaultCap: number }[] = [];
let blockedProviders = new Set<string>();
setMapboxUsageGate(async (provider, capSettingKey, defaultCap) => {
  if (blockedProviders.has(provider)) {
    const err: any = new Error('tope diario');
    err.statusCode = 503;
    throw err;
  }
  gateCalls.push({ provider, capSettingKey, defaultCap });
});
let fullProviders = new Set<string>();
setUsageCapPeek(async (provider) => fullProviders.has(provider));

process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-google-key-para-test';

const mockAutocompleteResponse = {
  suggestions: [
    { placePrediction: { place: 'places/ABC123', placeId: 'ABC123', text: { text: 'Av. España 123, Trujillo, Perú' } } },
    { placePrediction: { place: 'places/DEF456', placeId: 'DEF456', text: { text: 'Av. España 456, Trujillo, Perú' } } },
  ],
};

const mockDetailsResponse = {
  formattedAddress: 'Av. España 123, Centro, Trujillo, La Libertad, Perú',
  location: { latitude: -8.1125, longitude: -79.0301 },
};

let lastUrl = '';
let lastOptions: any = null;
let fetchUrls: string[] = [];
(globalThis as any).fetch = async (url: string, options?: any) => {
  lastUrl = url;
  fetchUrls.push(url);
  lastOptions = options;
  if (url.includes(':autocomplete')) {
    if (JSON.parse(options.body).input.includes('ZZZ_SIN_RESULTADOS')) return { ok: true, json: async () => ({ suggestions: [] }) } as Response;
    return { ok: true, json: async () => mockAutocompleteResponse } as Response;
  }
  if (url.includes('/places/')) {
    if (url.includes('BAD_PLACE')) return { ok: true, json: async () => ({}) } as Response;
    return { ok: true, json: async () => mockDetailsResponse } as Response;
  }
  return { ok: false, json: async () => ({}) } as Response;
};

let passed = 0;
let failed = 0;
const check = (label: string, cond: boolean) => {
  if (cond) { passed++; console.log(`  OK  ${label}`); }
  else { failed++; console.log(`  FALLA  ${label}`); }
};

async function main() {
  const { autocompleteAddress, getPlaceDetails } = await import('../server/services/geocode.service');

  console.log('1) autocompleteAddress — construye bien la petición y el contrato de salida');
  const suggestions = await autocompleteAddress('Av España', 'session-abc');
  check('usa el endpoint autocomplete (New)', lastUrl.includes('places:autocomplete'));
  check('método POST', lastOptions.method === 'POST');
  check('header X-Goog-Api-Key presente', lastOptions.headers['X-Goog-Api-Key'] === 'fake-google-key-para-test');
  const body = JSON.parse(lastOptions.body);
  check('body incluye input', body.input === 'Av España');
  check('body incluye sessionToken', body.sessionToken === 'session-abc');
  check('body incluye languageCode es', body.languageCode === 'es');
  check('body incluye includedRegionCodes pe', Array.isArray(body.includedRegionCodes) && body.includedRegionCodes.includes('pe'));
  check('body incluye locationBias circular de Trujillo', body.locationBias?.circle?.latitude === -8.1118 && body.locationBias?.circle?.longitude === -79.0286 && body.locationBias?.circle?.radius === 25000.0);
  check('devuelve 2 sugerencias', suggestions.length === 2);
  check('sugerencia trae placeId', suggestions[0].placeId === 'ABC123');
  check('sugerencia trae address (texto, sin coordenadas)', suggestions[0].address === 'Av. España 123, Trujillo, Perú');
  // Las primeras 12 búsquedas de cada sesión SÍ se cobran: tienen su propio tope diario.
  check('reservó cupo de búsqueda (google_places_autocomplete)', gateCalls.length === 1 && gateCalls[0].provider === 'google_places_autocomplete');
  check('tope de búsquedas con capSettingKey correcto', gateCalls[0]?.capSettingKey === 'google_places_autocomplete_daily_cap');
  check('tope de búsquedas por defecto de 320/día', gateCalls[0]?.defaultCap === 320);

  console.log('2) autocompleteAddress — valida longitud mínima y sessionToken obligatorio');
  let threwShort = false;
  try { await autocompleteAddress('ab', 'session-abc'); } catch (e: any) { threwShort = true; check('q corta -> HttpError 400', e.statusCode === 400); }
  check('lanzó error con q corta', threwShort);
  let threwNoToken = false;
  try { await autocompleteAddress('Av España', ''); } catch (e: any) { threwNoToken = true; check('sin sessionToken -> HttpError 400', e.statusCode === 400); }
  check('lanzó error sin sessionToken', threwNoToken);

  console.log('3) autocompleteAddress — sin resultados');
  const empty = await autocompleteAddress('ZZZ_SIN_RESULTADOS', 'session-abc');
  check('devuelve array vacío sin resultados', Array.isArray(empty) && empty.length === 0);

  console.log('4) getPlaceDetails — construye bien la petición y el contrato de salida');
  gateCalls = [];
  const place = await getPlaceDetails('ABC123', 'session-abc');
  check('usa el endpoint places/{placeId} (New)', lastUrl.includes('/places/ABC123'));
  check('URL incluye sessionToken', lastUrl.includes('sessionToken=session-abc'));
  // addressComponents y types están en el mismo nivel de cobro (Place Details Essentials) que formattedAddress/location.
  check('header X-Goog-FieldMask exacto (solo campos Essentials)', lastOptions.headers['X-Goog-FieldMask'] === 'formattedAddress,location,addressComponents,types');
  check('address correcto', place.address === 'Av. España 123, Centro, Trujillo, La Libertad, Perú');
  check('lat/lng correctos (location.latitude/longitude)', place.lat === -8.1125 && place.lng === -79.0301);
  check('SÍ llamó al freno de gasto', gateCalls.length === 1);
  check('freno de gasto con provider google_places_details', gateCalls[0].provider === 'google_places_details');
  check('freno de gasto con capSettingKey correcto', gateCalls[0].capSettingKey === 'google_places_details_daily_cap');
  check('freno de gasto con tope por defecto de 300/día', gateCalls[0].defaultCap === 300);

  console.log('5) getPlaceDetails — valida placeId/sessionToken obligatorios');
  let threwNoPlace = false;
  try { await getPlaceDetails('', 'session-abc'); } catch (e: any) { threwNoPlace = true; check('sin placeId -> HttpError 400', e.statusCode === 400); }
  check('lanzó error sin placeId', threwNoPlace);

  console.log('6) getPlaceDetails — respuesta de Google sin dirección/coordenadas válidas');
  let threwBad = false;
  try { await getPlaceDetails('BAD_PLACE', 'session-abc'); } catch (e: any) { threwBad = true; check('respuesta incompleta -> HttpError 502', e.statusCode === 502); }
  check('lanzó error con respuesta incompleta', threwBad);

  console.log('7) Plan B — cuándo NO se usa Google');
  const usedGoogle = () => fetchUrls.some((u) => u.includes('places:autocomplete'));

  fetchUrls = []; gateCalls = [];
  await autocompleteAddress('Av España', 'session-b1', '1');
  check('mapa gratis (free=1): no llama a Google', !usedGoogle());
  check('mapa gratis: no gasta cupo de Google', !gateCalls.some((g) => g.provider.startsWith('google_')));

  fetchUrls = []; gateCalls = [];
  fullProviders = new Set(['google_places_details']);
  await autocompleteAddress('Av España', 'session-b2');
  check('tope de detalles lleno: no muestra sugerencias de Google', !usedGoogle());
  check('tope de detalles lleno: no gasta cupo de búsqueda', !gateCalls.some((g) => g.provider === 'google_places_autocomplete'));
  fullProviders = new Set();

  fetchUrls = []; gateCalls = [];
  blockedProviders = new Set(['google_places_autocomplete']);
  let threwCap = false;
  try { await autocompleteAddress('Av España', 'session-b3'); } catch { threwCap = true; }
  check('tope de búsquedas lleno: no falla, pasa al buscador gratis', !threwCap);
  check('tope de búsquedas lleno: no llama a Google', !usedGoogle());
  blockedProviders = new Set();

  fetchUrls = []; gateCalls = [];
  await autocompleteAddress('Av España', 'session-b4', 'false');
  check('con mapa de Google y cupo libre: sí usa Google', usedGoogle());

  console.log(`\nResultado: ${passed} OK, ${failed} fallas`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error('Error inesperado:', e); process.exit(1); });
