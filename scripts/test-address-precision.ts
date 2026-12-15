/**
 * Prueba de la fase 1 del buscador: precisión del punto (sello), Mz/Lt y referencia visual.
 * Sin base de datos ni red: el fetch de Google/Mapbox/Nominatim es simulado.
 * Uso: npx tsx scripts/test-address-precision.ts
 */
import { setMapboxUsageGate } from '../server/services/mapbox-usage.service';
setMapboxUsageGate(async () => {});

process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-google-key-para-test';
process.env.MAPBOX_TOKEN = 'fake-mapbox-token-para-test';

let passed = 0;
let failed = 0;
const check = (label: string, cond: boolean, extra?: unknown) => {
  if (cond) { passed++; console.log(`  OK  ${label}`); }
  else { failed++; console.log(`  FALLA  ${label}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)); }
};
const throwsMsg = (fn: () => unknown): string => {
  try { fn(); return ''; } catch (e) { return (e as Error).message; }
};

const googleWithNumber = {
  formattedAddress: 'Av. España 123, Trujillo, Perú',
  location: { latitude: -8.1125, longitude: -79.0301 },
  types: ['street_address'],
  addressComponents: [{ types: ['street_number'], longText: '123' }, { types: ['route'], longText: 'Av. España' }],
};
const googleStreetOnly = {
  formattedAddress: 'Calle Los Pinos, Trujillo, Perú',
  location: { latitude: -8.10, longitude: -79.04 },
  types: ['route'],
  addressComponents: [{ types: ['route'], longText: 'Calle Los Pinos' }],
};
const googleShop = {
  formattedAddress: 'Bodega Don Lucho, Trujillo, Perú',
  location: { latitude: -8.105, longitude: -79.035 },
  types: ['grocery_store', 'establishment', 'point_of_interest'],
  addressComponents: [{ types: ['route'], longText: 'Jr. Pizarro' }],
};

let googleDown = false;
let lastFieldMask = '';
(globalThis as any).fetch = async (url: string, options?: any) => {
  if (url.includes(':autocomplete')) {
    if (googleDown) return { ok: false, status: 503, json: async () => ({}) } as Response;
    return { ok: true, json: async () => ({ suggestions: [] }) } as Response;
  }
  if (url.includes('/places/')) {
    lastFieldMask = options?.headers?.['X-Goog-FieldMask'] || '';
    const body = url.includes('NUM') ? googleWithNumber : url.includes('SHOP') ? googleShop : googleStreetOnly;
    return { ok: true, json: async () => body } as Response;
  }
  if (url.includes('/searchbox/')) {
    return {
      ok: true,
      json: async () => ({
        features: [
          { properties: { name: 'Jr. Bolívar 450', feature_type: 'address', context: { address: { address_number: '450' } }, coordinates: { latitude: -8.111, longitude: -79.028 } } },
          { properties: { name: 'Urb. Los Pinos', feature_type: 'neighborhood', coordinates: { latitude: -8.09, longitude: -79.05 } } },
        ],
      }),
    } as Response;
  }
  if (url.includes('/reverse')) {
    return { ok: true, json: async () => ({ features: [{ properties: { name: 'Calle X', coordinates: { latitude: -8.1, longitude: -79.0 } } }] }) } as Response;
  }
  return { ok: false, status: 404, json: async () => ({}) } as Response;
};

async function main() {
  const ap = await import('../server/services/address-precision.service');
  const geo = await import('../server/services/geocode.service');

  console.log('1) Sello de precisión');
  const t = ap.signPrecision('EXACT', -8.1125, -79.0301);
  check('sello válido devuelve EXACT', ap.verifyPrecision(t, -8.1125, -79.0301) === 'EXACT');
  check('sello tolera diferencias menores a 5 decimales', ap.verifyPrecision(t, -8.112500001, -79.030100002) === 'EXACT');
  check('sello de otras coordenadas -> APPROX', ap.verifyPrecision(t, -8.2, -79.0301) === 'APPROX');
  check('cambiar APPROX por EXACT en el sello -> APPROX', ap.verifyPrecision(ap.signPrecision('APPROX', -8.1, -79.0).replace('APPROX', 'EXACT'), -8.1, -79.0) === 'APPROX');
  check('sin sello -> APPROX', ap.verifyPrecision(undefined, -8.1, -79) === 'APPROX');
  check('basura -> APPROX', ap.verifyPrecision('EXACT.zzz', -8.1, -79) === 'APPROX');
  check('MANUAL se conserva', ap.verifyPrecision(ap.signPrecision('MANUAL', -8.1, -79), -8.1, -79) === 'MANUAL');

  console.log('2) Clasificación por proveedor');
  check('Google con número -> EXACT', ap.precisionFromGoogle(googleWithNumber.types, googleWithNumber.addressComponents) === 'EXACT');
  check('Google solo calle -> APPROX', ap.precisionFromGoogle(googleStreetOnly.types, googleStreetOnly.addressComponents) === 'APPROX');
  check('Google negocio con nombre -> EXACT', ap.precisionFromGoogle(googleShop.types, googleShop.addressComponents) === 'EXACT');
  check('Google sin datos -> APPROX', ap.precisionFromGoogle(undefined, undefined) === 'APPROX');
  check('Mapbox dirección con número -> EXACT', ap.precisionFromMapbox('address', '450') === 'EXACT');
  check('Mapbox dirección sin número -> APPROX', ap.precisionFromMapbox('address', '') === 'APPROX');
  check('Mapbox poi -> EXACT', ap.precisionFromMapbox('poi', undefined) === 'EXACT');
  check('Mapbox barrio -> APPROX', ap.precisionFromMapbox('neighborhood', undefined) === 'APPROX');
  check('OSM con número -> EXACT', ap.precisionFromNominatim('highway', 'residential', '12') === 'EXACT');
  check('OSM tienda -> EXACT', ap.precisionFromNominatim('shop', 'convenience', undefined) === 'EXACT');
  check('OSM calle -> APPROX', ap.precisionFromNominatim('highway', 'residential', undefined) === 'APPROX');

  console.log('3) Mz/Lt que el buscador descarta');
  check('"urb los pinos mz b lt 12" -> "Mz B Lt 12"', ap.extractUnitDetail('urb los pinos mz b lt 12') === 'Mz B Lt 12');
  check('"Manzana C Lote 4 piso 2" -> "Mz C Lt 4 Piso 2"', ap.extractUnitDetail('Manzana C Lote 4 piso 2') === 'Mz C Lt 4 Piso 2');
  check('"Av España 123" -> vacío', ap.extractUnitDetail('Av España 123') === '');
  check('"dpto 301" -> "Dpto 301"', ap.extractUnitDetail('Jr Pizarro 450 dpto 301') === 'Dpto 301');
  const { extractUnitDetail: clientExtract } = await import('../src/utils/addressDetail');
  check('la app y el servidor sacan lo mismo', clientExtract('urb los pinos mz b lt 12 piso 2') === ap.extractUnitDetail('urb los pinos mz b lt 12 piso 2'));

  console.log('4) Referencia visual');
  check('referencia normal pasa', ap.cleanReference('  rejas   marrones,  frente a bodega azul ', 'punto de entrega') === 'rejas marrones, frente a bodega azul');
  check('vacía -> null', ap.cleanReference('   ', 'punto de entrega') === null);
  check('celular -> rechazada', /teléfono/.test(throwsMsg(() => ap.cleanReference('llamar al 987 654 321 al llegar', 'punto de entrega'))));
  check('celular con guiones -> rechazada', /teléfono/.test(throwsMsg(() => ap.cleanReference('casa verde 987-654-321', 'punto de entrega'))));
  check('correo -> rechazada', /correos/.test(throwsMsg(() => ap.cleanReference('escribir a juan@gmail.com', 'punto de entrega'))));
  check('enlace -> rechazada', /enlaces/.test(throwsMsg(() => ap.cleanReference('ver https://maps.app/x casa', 'punto de entrega'))));
  check('muy corta -> rechazada', /muy corta/.test(throwsMsg(() => ap.cleanReference('azul', 'punto de entrega'))));
  check('Mz 12 Lt 3 no cuenta como teléfono', ap.cleanReference('Mz 12 Lt 3, reja negra', 'punto de entrega') === 'Mz 12 Lt 3, reja negra');
  check('se corta en 120 letras', (ap.cleanReference('x'.repeat(300), 'punto de entrega') || '').length === 120);

  console.log('5) Regla de obligatoriedad');
  const approx = ap.signPrecision('APPROX', -8.1, -79.0);
  const exact = ap.signPrecision('EXACT', -8.1, -79.0);
  const opts = { requireReferenceIfUnsure: true, pointLabel: 'punto de entrega' };
  check('dudoso sin referencia -> 400', /Agrega una referencia/.test(throwsMsg(() => ap.resolvePointDetail({ precisionToken: approx }, -8.1, -79.0, opts))));
  const ok = ap.resolvePointDetail({ precisionToken: approx, reference: 'rejas marrones', detail: ' Mz B  Lt 12 ' }, -8.1, -79.0, opts);
  check('dudoso con referencia -> pasa y guarda', ok.precision === 'APPROX' && ok.reference === 'rejas marrones' && ok.detail === 'Mz B Lt 12', ok);
  check('exacto sin referencia -> pasa', ap.resolvePointDetail({ precisionToken: exact }, -8.1, -79.0, opts).precision === 'EXACT');
  check('sello robado de otro punto -> pide referencia', /Agrega una referencia/.test(throwsMsg(() => ap.resolvePointDetail({ precisionToken: exact }, -8.3, -79.0, opts))));
  check('sin exigir (taxi) -> pasa sin referencia', ap.resolvePointDetail({ precisionToken: approx }, -8.1, -79.0, { ...opts, requireReferenceIfUnsure: false }).precision === 'APPROX');
  const legacy = ap.resolvePointDetail(undefined, -8.1, -79.0, opts);
  check('app sin actualizar -> no exige, precisión desconocida', legacy.precision === null && legacy.reference === null);

  console.log('6) Buscador: cada resultado sale con su precisión sellada');
  const num = geo.withPrecisionToken(await geo.getPlaceDetails('NUM1', 'sess'));
  check('Google pide addressComponents y types', lastFieldMask === 'formattedAddress,location,addressComponents,types', lastFieldMask);
  check('Google con número -> EXACT + sello válido', num.precision === 'EXACT' && ap.verifyPrecision(num.precisionToken, num.lat, num.lng) === 'EXACT');
  const street = geo.withPrecisionToken(await geo.getPlaceDetails('STREET1', 'sess'));
  check('Google solo calle -> APPROX', street.precision === 'APPROX' && ap.verifyPrecision(street.precisionToken, street.lat, street.lng) === 'APPROX');
  const shop = geo.withPrecisionToken(await geo.getPlaceDetails('SHOP1', 'sess'));
  check('Google bodega -> EXACT', shop.precision === 'EXACT');

  googleDown = true;
  geo.resetGooglePlacesCooldown();
  const fb = await geo.autocompleteAddress('Jr Bolivar 450', 'sess');
  check('respaldo Mapbox entrega sugerencias', fb.length === 2, fb);
  const fbNum = geo.withPrecisionToken(await geo.getPlaceDetails(fb[0].placeId, 'sess'));
  const fbHood = geo.withPrecisionToken(await geo.getPlaceDetails(fb[1].placeId, 'sess'));
  check('respaldo con número -> EXACT', fbNum.precision === 'EXACT', fbNum);
  check('respaldo barrio -> APPROX', fbHood.precision === 'APPROX', fbHood);
  // El cliente intenta subir el barrio a EXACT editando el placeId.
  const raw = JSON.parse(Buffer.from(fb[1].placeId.slice(3), 'base64url').toString('utf8'));
  raw.p = String(raw.p).replace('APPROX', 'EXACT');
  const forged = 'fb:' + Buffer.from(JSON.stringify(raw), 'utf8').toString('base64url');
  check('placeId de respaldo alterado -> sigue APPROX', (await geo.getPlaceDetails(forged, 'sess')).precision === 'APPROX');

  const rev = geo.withPrecisionToken(await geo.reverseGeocode(-8.1001, -79.0002));
  check('tocar el mapa / GPS -> MANUAL', rev.precision === 'MANUAL' && ap.verifyPrecision(rev.precisionToken, -8.1001, -79.0002) === 'MANUAL');

  console.log(`\nResultado: ${passed} OK, ${failed} FALLA`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
