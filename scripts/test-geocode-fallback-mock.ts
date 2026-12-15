/**
 * Prueba sin red del respaldo del buscador: si Google Places falla (403, caída, sin key),
 * las sugerencias salen de Mapbox y al elegirlas se devuelven sus coordenadas sin
 * llamar a Google.  Ejecutar: npx tsx scripts/test-geocode-fallback-mock.ts
 */
process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-google-key';
process.env.MAPBOX_TOKEN = 'fake-mapbox-token';

const { setMapboxUsageGate, setUsageCapPeek } = await import('../server/services/mapbox-usage.service');
const geo = await import('../server/services/geocode.service');

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean) => {
  if (ok) { pass++; console.log('  OK ', name); } else { fail++; console.error('  FALLA', name); }
};

const gate: string[] = [];
setMapboxUsageGate(async (provider) => { gate.push(provider); });
// Sin base de datos: ningún tope diario está lleno.
setUsageCapPeek(async () => false);

let googleCalls = 0;
let googleMode: 'forbidden' | 'ok' = 'forbidden';
(globalThis as { fetch: typeof fetch }).fetch = (async (url: string | URL) => {
  const u = String(url);
  if (u.includes('places.googleapis.com')) {
    googleCalls++;
    if (googleMode === 'forbidden') return new Response('{"error":{"status":"PERMISSION_DENIED"}}', { status: 403 });
    return new Response(JSON.stringify({ suggestions: [{ placePrediction: { placeId: 'G1', text: { text: 'Óvalo Mochica, Trujillo' } } }] }), { status: 200 });
  }
  if (u.includes('api.mapbox.com/search/searchbox')) {
    return new Response(JSON.stringify({
      features: [{ properties: { name: 'Óvalo Mochica', place_formatted: 'Trujillo, La Libertad', coordinates: { latitude: -8.1201, longitude: -79.0105 } } }],
    }), { status: 200 });
  }
  throw new Error('URL inesperada ' + u);
}) as typeof fetch;

console.log('1) Google responde 403 -> sugerencias de Mapbox');
const s1 = await geo.autocompleteAddress('ovalo mochica', 'tok-1');
check('devuelve 1 sugerencia', s1.length === 1);
check('texto de Mapbox', s1[0]?.address === 'Óvalo Mochica, Trujillo, La Libertad');
check('id de respaldo', s1[0]?.placeId.startsWith('fb:') === true);
check('sí intentó Google una vez', googleCalls === 1);

console.log('2) Elegir la sugerencia de respaldo no llama a Google ni al freno');
const gateBefore = gate.filter((g) => g === 'google_places_details').length;
const callsBefore = googleCalls;
const d1 = await geo.getPlaceDetails(s1[0].placeId, 'tok-1');
check('coordenadas correctas', d1.lat === -8.1201 && d1.lng === -79.0105);
check('dirección correcta', d1.address === 'Óvalo Mochica, Trujillo, La Libertad');
check('no llamó a Google', googleCalls === callsBefore);
check('no gastó freno de Google', gate.filter((g) => g === 'google_places_details').length === gateBefore);

console.log('3) Durante la pausa de 5 min no se vuelve a llamar a Google');
await geo.autocompleteAddress('ovalo larco', 'tok-2');
check('Google no se llamó otra vez', googleCalls === callsBefore);

console.log('4) Id de respaldo manipulado -> 400');
let rejected = false;
try { await geo.getPlaceDetails('fb:no-es-json', 'tok'); } catch (e) { rejected = (e as { statusCode?: number }).statusCode === 400; }
check('rechaza id inválido', rejected);

console.log('5) Pasada la pausa y Google OK -> vuelve a usar Google');
geo.resetGooglePlacesCooldown();
googleMode = 'ok';
const s2 = await geo.autocompleteAddress('ovalo mochica', 'tok-3');
check('sugerencia de Google', s2[0]?.placeId === 'G1');

setMapboxUsageGate(null);
setUsageCapPeek(null);
console.log(`\nResultado: ${pass} OK, ${fail} fallas`);
process.exit(fail ? 1 : 0);
