/**
 * ZÉNITH — Buscador de direcciones.
 * Búsqueda (forward) con Mapbox Search Box API; reverso (tocar el mapa) sigue
 * con Mapbox Geocoding v6, sin cambios. Mismo token de siempre (MAPBOX_TOKEN
 * en el .env de cPanel) para ambas.
 *
 * Mismo contrato de salida que antes (GeoResult{address,lat,lng}) para que
 * AddressPicker.tsx y el resto del frontend no necesiten cambios.
 * Guarda en memoria las respuestas repetidas (24 h) para ahorrar consultas pagadas.
 */
import { HttpError } from './http-error';
import { reserveMapboxCall, isDailyCapReached } from './mapbox-usage.service';
import {
  AddressPrecision, signPrecision, verifyPrecision,
  precisionFromGoogle, precisionFromMapbox, precisionFromNominatim,
} from './address-precision.service';

export interface GeoResult {
  address: string;
  lat: number;
  lng: number;
  /** Qué tan seguro es el punto (lo decide el servidor). Ver address-precision.service.ts. */
  precision?: AddressPrecision;
}

/** Sugerencia de Google Places Autocomplete (New): sin coordenadas, se resuelven solo al elegirla. */
export interface GeoSuggestion {
  placeId: string;
  address: string;
}

// ---------------------------------------------------------------- Google Places (buscador de direcciones)
// Autocomplete (New) + Place Details (New), con sessionToken. Precio vigente (dic 2026):
// las primeras 12 búsquedas de cada sesión se cobran (Autocomplete Requests, 10.000 gratis
// al mes), la 13 en adelante no, y el detalle al elegir se cobra como Place Details Essentials
// (10.000 gratis al mes). Por eso las DOS llamadas tienen tope diario.
const PLACES_BASE = process.env.GOOGLE_PLACES_URL || 'https://places.googleapis.com/v1';
const GOOGLE_PLACES_KEY = process.env.GOOGLE_MAPS_PLATFORM_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
/** Centro de Trujillo + 25 km de radio: mismo criterio que TRUJILLO_PROXIMITY/TRUJILLO_BBOX de Mapbox. */
const TRUJILLO_CIRCLE = { latitude: -8.1118, longitude: -79.0286, radius: 25000.0 };

// ---- Respaldo: si Google falla, el buscador usa Mapbox/Nominatim (searchAddress).
// La sugerencia de respaldo ya trae sus coordenadas dentro del placeId ("fb:..."),
// así que al elegirla no se llama a Google ni se cobra nada.
const FALLBACK_PREFIX = 'fb:';
/** Tras un fallo de Google, no se le vuelve a llamar durante este tiempo (evita esperar en cada letra). */
const GOOGLE_COOLDOWN_MS = 5 * 60 * 1000;
let googleDownUntil = 0;

/** Topes diarios (se pueden cambiar con una fila en app_settings). 320/día ≈ 9.900 al mes: dentro de lo gratis. */
const DETAILS_PROVIDER = 'google_places_details';
const DETAILS_CAP_KEY = 'google_places_details_daily_cap';
const DETAILS_DEFAULT_CAP = 300;
const AUTOCOMPLETE_PROVIDER = 'google_places_autocomplete';
const AUTOCOMPLETE_CAP_KEY = 'google_places_autocomplete_daily_cap';
const AUTOCOMPLETE_DEFAULT_CAP = 320;

// La precisión viaja sellada dentro del placeId: el cliente no puede subirla de APPROX a EXACT.
const encodeFallback = (r: GeoResult): string =>
  FALLBACK_PREFIX + Buffer.from(JSON.stringify({
    a: r.address, lat: r.lat, lng: r.lng, p: signPrecision(r.precision ?? 'APPROX', r.lat, r.lng),
  }), 'utf8').toString('base64url');

const decodeFallback = (placeId: string): GeoResult => {
  try {
    const raw = JSON.parse(Buffer.from(placeId.slice(FALLBACK_PREFIX.length), 'base64url').toString('utf8')) as { a?: unknown; lat?: unknown; lng?: unknown; p?: unknown };
    const lat = Number(raw.lat);
    const lng = Number(raw.lng);
    const address = typeof raw.a === 'string' ? raw.a.trim().slice(0, 255) : '';
    if (address && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { address, lat, lng, precision: verifyPrecision(raw.p, lat, lng) };
    }
  } catch {
    // cae al error de abajo
  }
  throw new HttpError(400, 'No se pudo ubicar esa dirección. Busca de nuevo.');
};

const fallbackSuggestions = async (query: string): Promise<GeoSuggestion[]> => {
  const results = await searchAddress(query);
  return results.map((r) => ({ placeId: encodeFallback(r), address: r.address.slice(0, 255) }));
};

const markGoogleDown = (reason: string): void => {
  googleDownUntil = Date.now() + GOOGLE_COOLDOWN_MS;
  console.warn(`[GEO] Google Places no disponible (${reason}); se usa el buscador de respaldo por 5 min.`);
};

/** Solo para pruebas. */
export const resetGooglePlacesCooldown = (): void => {
  googleDownUntil = 0;
};

/**
 * Plan B: se usa el buscador gratis (Mapbox/OpenStreetMap) en vez de Google cuando:
 *  - el celular está mostrando el mapa gratis (regla de Google: sus resultados solo
 *    pueden verse sobre un mapa de Google),
 *  - no hay llave de Google o Google falló hace menos de 5 min,
 *  - ya se llegó al tope diario de detalles (si no, la sugerencia fallaría al elegirla),
 *  - ya se llegó al tope diario de búsquedas en Google.
 */
export const autocompleteAddress = async (rawQuery: unknown, rawSessionToken: unknown, rawFreeMap?: unknown): Promise<GeoSuggestion[]> => {
  const query = typeof rawQuery === 'string' ? rawQuery.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
  const sessionToken = typeof rawSessionToken === 'string' ? rawSessionToken.slice(0, 100) : '';
  if (query.length < 3) throw new HttpError(400, 'Escribe al menos 3 letras.');
  if (!sessionToken) throw new HttpError(400, 'Falta el token de sesión.');
  const freeMap = rawFreeMap === '1' || rawFreeMap === 'true' || rawFreeMap === true;
  if (freeMap || !GOOGLE_PLACES_KEY || Date.now() < googleDownUntil) return fallbackSuggestions(query);

  const detailsFull = await isDailyCapReached(DETAILS_PROVIDER, DETAILS_CAP_KEY, DETAILS_DEFAULT_CAP).catch(() => true);
  if (detailsFull) return fallbackSuggestions(query);
  try {
    await reserveMapboxCall(AUTOCOMPLETE_PROVIDER, AUTOCOMPLETE_CAP_KEY, AUTOCOMPLETE_DEFAULT_CAP);
  } catch {
    return fallbackSuggestions(query);
  }

  const google = await googleAutocomplete(query, sessionToken).catch((err: unknown) => {
    markGoogleDown(err instanceof Error ? err.message : 'error');
    return null;
  });
  return google ?? fallbackSuggestions(query);
};

const googleAutocomplete = async (query: string, sessionToken: string): Promise<GeoSuggestion[]> => {
  let res: Response;
  try {
    res = await fetch(`${PLACES_BASE}/places:autocomplete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': GOOGLE_PLACES_KEY },
      body: JSON.stringify({
        input: query,
        sessionToken,
        languageCode: 'es',
        includedRegionCodes: ['pe'],
        locationBias: { circle: TRUJILLO_CIRCLE },
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error('sin respuesta');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  interface AutocompleteResponse {
    suggestions?: Array<{ placePrediction?: { placeId?: string; text?: { text?: string } } }>;
  }
  const data = (await res.json().catch(() => null)) as AutocompleteResponse | null;
  const suggestions = Array.isArray(data?.suggestions) ? data.suggestions : [];
  return suggestions
    .map((s) => ({ placeId: s.placePrediction?.placeId || '', address: (s.placePrediction?.text?.text || '').slice(0, 255) }))
    .filter((s) => s.placeId && s.address);
};

export const getPlaceDetails = async (rawPlaceId: unknown, rawSessionToken: unknown): Promise<GeoResult> => {
  const placeId = typeof rawPlaceId === 'string' ? rawPlaceId.trim().slice(0, 1200) : '';
  const sessionToken = typeof rawSessionToken === 'string' ? rawSessionToken.slice(0, 100) : '';
  if (!placeId) throw new HttpError(400, 'Falta el lugar elegido.');
  if (placeId.startsWith(FALLBACK_PREFIX)) return decodeFallback(placeId);
  if (!sessionToken) throw new HttpError(400, 'Falta el token de sesión.');
  if (!GOOGLE_PLACES_KEY) throw new HttpError(502, 'El buscador de direcciones no está configurado. Intenta más tarde.');

  // Freno de gasto del detalle (Place Details Essentials).
  await reserveMapboxCall(DETAILS_PROVIDER, DETAILS_CAP_KEY, DETAILS_DEFAULT_CAP);

  let res: Response;
  try {
    res = await fetch(`${PLACES_BASE}/places/${encodeURIComponent(placeId)}?${new URLSearchParams({ sessionToken, languageCode: 'es' })}`, {
      headers: { 'X-Goog-Api-Key': GOOGLE_PLACES_KEY, 'X-Goog-FieldMask': 'formattedAddress,location,addressComponents,types' },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new HttpError(502, 'El buscador de direcciones no responde. Intenta de nuevo.');
  }
  if (!res.ok) throw new HttpError(502, 'El buscador de direcciones no responde. Intenta de nuevo.');

  // addressComponents y types están en el mismo nivel de cobro (Place Details Essentials) que
  // formattedAddress y location: pedirlos no sube el costo de la consulta.
  interface DetailsResponse {
    formattedAddress?: string;
    location?: { latitude?: number; longitude?: number };
    addressComponents?: unknown;
    types?: unknown;
  }
  const data = (await res.json().catch(() => null)) as DetailsResponse | null;
  const lat = Number(data?.location?.latitude);
  const lng = Number(data?.location?.longitude);
  if (!data?.formattedAddress || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new HttpError(502, 'No se pudo ubicar esa dirección. Intenta de nuevo.');
  }
  return {
    address: data.formattedAddress.slice(0, 255),
    lat,
    lng,
    precision: precisionFromGoogle(data.types, data.addressComponents),
  };
};

/** Geocoding v6 — solo lo usa reverseGeocode() (tocar el mapa). No tocar. */
const GEOCODING_BASE = process.env.MAPBOX_GEOCODING_URL || 'https://api.mapbox.com/search/geocode/v6';
/** Search Box API — lo usa searchAddress() (buscar lugares). */
const SEARCHBOX_BASE = process.env.MAPBOX_SEARCHBOX_URL || 'https://api.mapbox.com/search/searchbox/v1';
const TOKEN = process.env.MAPBOX_TOKEN || '';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 2000;

/** Parámetros fijos de cada búsqueda en Trujillo (pedido exacto del dueño). */
const TRUJILLO_PROXIMITY = '-79.0295,-8.1117';
const TRUJILLO_BBOX = '-79.15,-8.20,-78.90,-8.02';

/**
 * Alcance del buscador. 'ciudad' (por defecto): solo direcciones de la ciudad (envíos en moto).
 * 'pais': cualquier lugar del Perú (destino de un taxi que sale de la ciudad), ordenado por cercanía.
 */
export type SearchScope = 'ciudad' | 'pais';
export const parseSearchScope = (raw: unknown): SearchScope => (raw === 'pais' || raw === 'país' ? 'pais' : 'ciudad');

/** Parámetros fijos de Mapbox Search Box según el alcance (exportado para las pruebas). */
export const searchBoxParams = (q: string, scope: SearchScope): Record<string, string> => ({
  q,
  language: 'es',
  country: 'PE',
  limit: '5',
  proximity: TRUJILLO_PROXIMITY,
  ...(scope === 'ciudad' ? { bbox: TRUJILLO_BBOX } : {}),
  types: SEARCH_TYPES,
  auto_complete: 'true',
});
const SEARCH_TYPES = 'address,place,poi,neighborhood,locality';

/**
 * Alias/siglas de Trujillo que la gente escribe tal cual y que un geocodificador
 * no entiende por sí solo. Se expanden al nombre completo ANTES de buscar (no son
 * coordenadas fijas: el geocodificador sigue siendo el que ubica el punto).
 */
const TRUJILLO_ALIASES: Record<string, string> = {
  UNT: 'Universidad Nacional de Trujillo, Av. Juan Pablo II',
  UPAO: 'Universidad Privada Antenor Orrego, Av. América Sur 3145',
  HRDT: 'Hospital Regional Docente de Trujillo',
  'PARQUE CALIFORNIA': 'Parque California, Trujillo',
  'MALL AVENTURA': 'Mall Aventura Plaza Trujillo',
  'REAL PLAZA': 'Real Plaza Trujillo',
  'MERCADO CENTRAL': 'Mercado Central de Trujillo',
};

const ALIAS_REGEX = new RegExp(
  `\\b(${Object.keys(TRUJILLO_ALIASES)
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')})\\b`,
  'i',
);

/** "unt" -> "Universidad Nacional de Trujillo, Av. Juan Pablo II" (reemplaza solo la sigla, conserva el resto). */
const expandAliases = (q: string): string => {
  const m = ALIAS_REGEX.exec(q);
  if (!m) return q;
  const expansion = TRUJILLO_ALIASES[m[1].toUpperCase()];
  if (!expansion) return q;
  return `${q.slice(0, m.index)}${expansion}${q.slice(m.index + m[0].length)}`;
};

/** "Urb.", "Urbanización", "Mz.", "Lt.", "s/n" estorban más de lo que ayudan al geocodificador. */
const NOISE_WORDS = /\b(urbanizaci[oó]n|urb|mz|manzana|lt|lote|s\/n)\.?(?=[\s,]|$)/gi;
const stripNoise = (q: string): string =>
  q.replace(NOISE_WORDS, ' ').replace(/\s*,\s*,/g, ',').replace(/\s{2,}/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '');

const cache = new Map<string, { at: number; value: GeoResult[] }>();

const cached = async (key: string, fn: () => Promise<GeoResult[]>): Promise<GeoResult[]> => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const value = await fn();
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
  return value;
};

interface MapboxFeature {
  properties: {
    name?: string;
    place_formatted?: string;
    full_address?: string;
    feature_type?: string;
    context?: { address?: { address_number?: string } };
    coordinates: { longitude: number; latitude: number };
  };
}

interface MapboxFeatureCollection {
  features: MapboxFeature[];
}

/** "Av. España 123, Centro, Trujillo" en vez del texto largo de Mapbox. */
const shortAddress = (f: MapboxFeature): string => {
  const p = f.properties;
  const text = p.full_address || [p.name, p.place_formatted].filter(Boolean).join(', ') || p.place_formatted || p.name || '';
  return text.slice(0, 255);
};

const request = async (url: string): Promise<unknown> => {
  if (!TOKEN) throw new HttpError(502, 'El buscador de direcciones no está configurado. Intenta más tarde.');
  await reserveMapboxCall('mapbox_geocoding', 'mapbox_geocoding_daily_cap', 2000);
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  } catch {
    throw new HttpError(502, 'El buscador de direcciones no responde. Intenta de nuevo.');
  }
  if (!res.ok) throw new HttpError(502, 'El buscador de direcciones no responde. Intenta de nuevo.');
  return res.json();
};

/** Geocoding v6 (reverso — tocar el mapa). */
const callGeocoding = (path: string, params: Record<string, string>): Promise<unknown> =>
  request(`${GEOCODING_BASE}${path}?${new URLSearchParams({ language: 'es', access_token: TOKEN, ...params })}`);

/** Search Box API (búsqueda de lugares): en la ciudad, dentro del recuadro de Trujillo; en el país, todo el Perú. */
const callSearchBox = (q: string, scope: SearchScope = 'ciudad'): Promise<unknown> =>
  request(`${SEARCHBOX_BASE}/forward?${new URLSearchParams({ ...searchBoxParams(q, scope), access_token: TOKEN })}`);

const toResult = (f: MapboxFeature): GeoResult => ({
  address: shortAddress(f),
  lat: f.properties.coordinates.latitude,
  lng: f.properties.coordinates.longitude,
  precision: precisionFromMapbox(f.properties.feature_type, f.properties.context?.address?.address_number),
});

// ---------------------------------------------------------------- Respaldo: Nominatim/OpenStreetMap
// Mapbox a veces no tiene direcciones informales reales de Trujillo (urbanizaciones,
// asentamientos humanos). Cuando da 0 resultados, se completa con Nominatim,
// sin costo (servidor público de OSM) pero con su política de uso: máx. 1 solicitud
// por segundo y un User-Agent identificando la app.
const NOMINATIM_BASE = process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org';
const NOMINATIM_USER_AGENT = process.env.NOMINATIM_USER_AGENT || 'ZenithApp-Trujillo/1.0 (delivery app)';
let lastNominatimCall = 0;

interface NominatimItem {
  display_name: string;
  lat: string;
  lon: string;
  category?: string;
  type?: string;
  address?: { house_number?: string };
}

const searchNominatim = async (q: string): Promise<GeoResult[]> => {
  const wait = 1100 - (Date.now() - lastNominatimCall);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatimCall = Date.now();

  const url = `${NOMINATIM_BASE}/search?${new URLSearchParams({
    q, format: 'jsonv2', countrycodes: 'pe', limit: '6', addressdetails: '1',
  })}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': NOMINATIM_USER_AGENT }, signal: AbortSignal.timeout(8000) });
  } catch {
    return [];
  }
  if (!res.ok) return [];
  const data = (await res.json().catch(() => null)) as NominatimItem[] | null;
  if (!Array.isArray(data)) return [];
  return data
    .map((it) => ({
      address: String(it.display_name || '').slice(0, 255),
      lat: Number(it.lat),
      lng: Number(it.lon),
      precision: precisionFromNominatim(it.category, it.type, it.address?.house_number),
    }))
    .filter((r) => r.address && Number.isFinite(r.lat) && Number.isFinite(r.lng));
};

export const searchAddress = async (rawQuery: unknown, rawScope?: unknown): Promise<GeoResult[]> => {
  const scope = parseSearchScope(rawScope);
  const raw = typeof rawQuery === 'string' ? rawQuery.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
  if (raw.length < 3) throw new HttpError(400, 'Escribe al menos 3 letras.');
  const q = stripNoise(expandAliases(raw));
  if (q.length < 3) throw new HttpError(400, 'Escribe al menos 3 letras.');

  return cached(`s:${scope}:${q.toLowerCase()}`, async () => {
    let mapboxResults: GeoResult[] = [];
    try {
      const data = (await callSearchBox(q, scope)) as MapboxFeatureCollection;
      const features = Array.isArray(data?.features) ? data.features : [];
      mapboxResults = features.map(toResult).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
    } catch {
      mapboxResults = []; // Mapbox falló (o cortó por el freno de gasto): se intenta igual con Nominatim.
    }
    if (mapboxResults.length > 0) return mapboxResults;

    const osmResults = await searchNominatim(q).catch(() => [] as GeoResult[]);
    if (osmResults.length === 0) return mapboxResults;

    const merged = [...mapboxResults];
    for (const o of osmResults) {
      const dup = merged.some((m) => Math.abs(m.lat - o.lat) < 0.0003 && Math.abs(m.lng - o.lng) < 0.0003);
      if (!dup) merged.push(o);
    }
    return merged.slice(0, 6);
  });
};

export const reverseGeocode = async (rawLat: unknown, rawLng: unknown): Promise<GeoResult> => {
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new HttpError(400, 'Ubicación inválida.');
  }
  // ~11 m de precisión en la llave para aprovechar el caché.
  const key = `r:${lat.toFixed(4)},${lng.toFixed(4)}`;
  const [hit] = await cached(key, async () => {
    const data = (await callGeocoding('/reverse', { longitude: String(lng), latitude: String(lat), limit: '1' })) as MapboxFeatureCollection;
    const feature = data?.features?.[0];
    if (!feature) return [{ address: `Punto en el mapa (${lat.toFixed(5)}, ${lng.toFixed(5)})`, lat, lng, precision: 'MANUAL' as const }];
    return [{ ...toResult(feature), lat, lng, precision: 'MANUAL' as const }];
  });
  return hit;
};

/**
 * Agrega el sello de precisión a un resultado antes de mandarlo al cliente.
 * Sin precisión conocida -> APPROX (dudoso), nunca EXACT por defecto.
 */
export const withPrecisionToken = <T extends GeoResult>(r: T): T & { precision: AddressPrecision; precisionToken: string } => {
  const precision = r.precision ?? 'APPROX';
  return { ...r, precision, precisionToken: signPrecision(precision, r.lat, r.lng) };
};
