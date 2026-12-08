/**
 * ZÉNITH — Vista previa de ruta para el mapa del cliente (polilínea por calles).
 *
 * Fuente principal: Google Routes API (computeRoutes). Si Google falla o llegó a su
 * tope diario, se usa la ruta de Mapbox (route.service). La respuesta se guarda en
 * caché para no volver a pagar si los puntos no cambian.
 *
 * También entrega la key PÚBLICA del mapa de Google (GOOGLE_MAPS_BROWSER_KEY), con su
 * propio freno diario de cargas de mapa. Si no hay key o se pasó el tope, la app
 * vuelve sola al mapa gratis (OpenStreetMap).
 */
import { HttpError } from './http-error';
import { reserveMapboxCall } from './mapbox-usage.service';
import { getDrivingRoute } from './route.service';

export interface RoutePreview {
  distanceM: number;
  durationS: number;
  /** [lat, lng] en orden, listo para dibujar. */
  geometry: [number, number][];
  source: 'google' | 'mapbox';
}

const ROUTES_URL = process.env.GOOGLE_ROUTES_URL || 'https://routes.googleapis.com/directions/v2:computeRoutes';
const serverKey = (): string => process.env.GOOGLE_MAPS_PLATFORM_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; value: RoutePreview }>();

/** Decodifica el formato "encoded polyline" de Google a [lat, lng][]. */
export const decodePolyline = (encoded: string): [number, number][] => {
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length) throw new Error('Polilínea incompleta.');
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lng += next();
    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
};

interface GoogleRoutesResponse {
  routes?: { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string } }[];
}

const validCoord = (lat: number, lng: number): boolean =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

const fromGoogle = async (oLat: number, oLng: number, dLat: number, dLng: number): Promise<RoutePreview> => {
  const key = serverKey();
  if (!key) throw new Error('Sin key de Google en el servidor.');
  await reserveMapboxCall('google_routes', 'google_routes_daily_cap', 300);
  const res = await fetch(ROUTES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: oLat, longitude: oLng } } },
      destination: { location: { latLng: { latitude: dLat, longitude: dLng } } },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
      languageCode: 'es',
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Google Routes respondió ${res.status}`);
  const data = (await res.json()) as GoogleRoutesResponse;
  const route = data.routes?.[0];
  const encoded = route?.polyline?.encodedPolyline;
  if (!route || !encoded) throw new Error('Google Routes no devolvió ruta.');
  const geometry = decodePolyline(encoded);
  if (geometry.length < 2) throw new Error('Google Routes devolvió una ruta vacía.');
  return {
    distanceM: Number(route.distanceMeters) || 0,
    durationS: Number.parseInt(String(route.duration || '0').replace('s', ''), 10) || 0,
    geometry,
    source: 'google',
  };
};

export const getRoutePreview = async (
  originLat: unknown, originLng: unknown, destLat: unknown, destLng: unknown,
): Promise<RoutePreview> => {
  const oLat = Number(originLat);
  const oLng = Number(originLng);
  const dLat = Number(destLat);
  const dLng = Number(destLng);
  if (!validCoord(oLat, oLng) || !validCoord(dLat, dLng)) throw new HttpError(400, 'Coordenadas inválidas.');

  const cacheKey = `${oLat.toFixed(4)},${oLng.toFixed(4)}|${dLat.toFixed(4)},${dLng.toFixed(4)}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  let value: RoutePreview;
  try {
    value = await fromGoogle(oLat, oLng, dLat, dLng);
  } catch (err) {
    console.warn('[ROUTE-PREVIEW] Google no disponible, se usa Mapbox:', err instanceof Error ? err.message : err);
    const mb = await getDrivingRoute(oLat, oLng, dLat, dLng);
    value = { distanceM: mb.distanceM, durationS: mb.durationS, geometry: mb.geometry, source: 'mapbox' };
  }

  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(cacheKey, { at: Date.now(), value });
  return value;
};

/**
 * Key pública del mapa de Google para la app. Cada pedido cuenta como una carga de
 * mapa contra el tope diario; si no hay key o se pasó el tope, devuelve null y la
 * app usa el mapa gratis.
 */
export const getMapConfig = async (): Promise<{ googleMapsKey: string | null }> => {
  const key = process.env.GOOGLE_MAPS_BROWSER_KEY || '';
  if (!key) return { googleMapsKey: null };
  try {
    await reserveMapboxCall('google_maps_load', 'google_maps_load_daily_cap', 300);
  } catch {
    return { googleMapsKey: null };
  }
  return { googleMapsKey: key };
};

/** Solo para pruebas. */
export const clearRoutePreviewCache = (): void => cache.clear();
