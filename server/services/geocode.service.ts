/**
 * ZÉNITH — Buscador de direcciones (Mapbox Geocoding v6).
 *
 * Mismo contrato de salida que antes (GeoResult{address,lat,lng}) para que
 * AddressPicker.tsx y el resto del frontend no necesiten cambios.
 * Guarda en memoria las respuestas repetidas (24 h) para ahorrar consultas pagadas.
 */
import { HttpError } from './http-error';
import { reserveMapboxCall } from './mapbox-usage.service';

export interface GeoResult {
  address: string;
  lat: number;
  lng: number;
}

const BASE = process.env.MAPBOX_GEOCODING_URL || 'https://api.mapbox.com/search/geocode/v6';
const TOKEN = process.env.MAPBOX_TOKEN || '';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 2000;

/** Punto de preferencia: centro de Trujillo (no excluye otras zonas). */
const TRUJILLO_PROXIMITY = '-79.0290,-8.1116';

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

const call = async (path: string, params: Record<string, string>): Promise<unknown> => {
  if (!TOKEN) throw new HttpError(502, 'El buscador de direcciones no está configurado. Intenta más tarde.');
  await reserveMapboxCall('mapbox_geocoding', 'mapbox_geocoding_daily_cap', 2000);
  const url = `${BASE}${path}?${new URLSearchParams({ language: 'es', access_token: TOKEN, ...params })}`;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  } catch {
    throw new HttpError(502, 'El buscador de direcciones no responde. Intenta de nuevo.');
  }
  if (!res.ok) throw new HttpError(502, 'El buscador de direcciones no responde. Intenta de nuevo.');
  return res.json();
};

const toResult = (f: MapboxFeature): GeoResult => ({
  address: shortAddress(f),
  lat: f.properties.coordinates.latitude,
  lng: f.properties.coordinates.longitude,
});

export const searchAddress = async (rawQuery: unknown): Promise<GeoResult[]> => {
  const q = typeof rawQuery === 'string' ? rawQuery.trim().replace(/\s+/g, ' ').slice(0, 120) : '';
  if (q.length < 3) throw new HttpError(400, 'Escribe al menos 3 letras.');
  return cached(`s:${q.toLowerCase()}`, async () => {
    const data = (await call('/forward', { q, country: 'pe', proximity: TRUJILLO_PROXIMITY, limit: '6' })) as MapboxFeatureCollection;
    const features = Array.isArray(data?.features) ? data.features : [];
    return features.map(toResult).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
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
    const data = (await call('/reverse', { longitude: String(lng), latitude: String(lat), limit: '1' })) as MapboxFeatureCollection;
    const feature = data?.features?.[0];
    if (!feature) return [{ address: `Punto en el mapa (${lat.toFixed(5)}, ${lng.toFixed(5)})`, lat, lng }];
    return [{ ...toResult(feature), lat, lng }];
  });
  return hit;
};
