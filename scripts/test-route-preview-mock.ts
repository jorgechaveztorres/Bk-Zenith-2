/**
 * Prueba sin red ni base de datos de route-preview.service:
 * decodificación de polilínea, Google como fuente principal, respaldo Mapbox,
 * caché y key pública del mapa.  Ejecutar: npx tsx scripts/test-route-preview-mock.ts
 */
process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-server-key';
process.env.MAPBOX_TOKEN = 'test-mapbox';

const { setMapboxUsageGate } = await import('../server/services/mapbox-usage.service');
const svc = await import('../server/services/route-preview.service');

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean) => {
  if (ok) pass++; else { fail++; console.error('FALLA:', name); }
};

const calls: string[] = [];
setMapboxUsageGate(async (provider) => { calls.push(provider); });

// 1) Decodificación: ejemplo oficial de Google.
const pts = svc.decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
check('decodifica 3 puntos', pts.length === 3);
check('punto 1', pts[0][0] === 38.5 && pts[0][1] === -120.2);
check('punto 3', pts[2][0] === 43.252 && pts[2][1] === -126.453);

const realFetch = globalThis.fetch;
let mode: 'google' | 'google-403' = 'google';
globalThis.fetch = (async (url: string | URL) => {
  const u = String(url);
  if (u.includes('routes.googleapis.com')) {
    if (mode === 'google-403') return new Response('{"error":{}}', { status: 403 });
    return new Response(JSON.stringify({ routes: [{ distanceMeters: 2500, duration: '420s', polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' } }] }), { status: 200 });
  }
  if (u.includes('api.mapbox.com')) {
    return new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: 2600, duration: 500, geometry: { coordinates: [[-79.03, -8.11], [-79.02, -8.10]] }, legs: [] }] }), { status: 200 });
  }
  throw new Error('URL inesperada ' + u);
}) as typeof fetch;

// 2) Google OK.
const r1 = await svc.getRoutePreview(-8.11, -79.03, -8.10, -79.02);
check('fuente google', r1.source === 'google');
check('distancia google', r1.distanceM === 2500 && r1.durationS === 420);
check('freno google reservado', calls.includes('google_routes'));

// 3) Caché: misma ruta no vuelve a llamar.
const before = calls.length;
await svc.getRoutePreview(-8.11, -79.03, -8.10, -79.02);
check('usa caché', calls.length === before);

// 4) Google 403 -> Mapbox.
mode = 'google-403';
svc.clearRoutePreviewCache();
const r2 = await svc.getRoutePreview(-8.12, -79.04, -8.10, -79.02);
check('respaldo mapbox', r2.source === 'mapbox' && r2.geometry.length === 2 && r2.geometry[0][0] === -8.11);

// 5) Tope de Google alcanzado -> Mapbox.
mode = 'google';
svc.clearRoutePreviewCache();
setMapboxUsageGate(async (provider) => { if (provider === 'google_routes') throw new Error('tope'); });
const r3 = await svc.getRoutePreview(-8.13, -79.05, -8.10, -79.02);
check('tope google -> mapbox', r3.source === 'mapbox');

// 6) Coordenadas inválidas.
let bad = false;
try { await svc.getRoutePreview('x', 1, 2, 3); } catch { bad = true; }
check('rechaza coordenadas inválidas', bad);

// 7) Key pública del mapa.
delete process.env.GOOGLE_MAPS_BROWSER_KEY;
check('sin key pública -> null', (await svc.getMapConfig()).googleMapsKey === null);
process.env.GOOGLE_MAPS_BROWSER_KEY = 'browser-key';
setMapboxUsageGate(async () => {});
check('con key pública', (await svc.getMapConfig()).googleMapsKey === 'browser-key');
setMapboxUsageGate(async () => { throw new Error('tope'); });
check('tope de cargas -> null', (await svc.getMapConfig()).googleMapsKey === null);

globalThis.fetch = realFetch;
setMapboxUsageGate(null);
console.log(`route-preview: ${pass} OK, ${fail} fallas`);
process.exit(fail ? 1 : 0);
