/**
 * ZÉNITH — Ruta de manejo real (Mapbox Directions v5).
 *
 * Da la geometría de la vía (para dibujar en el mapa), distancia, tiempo
 * estimado y los pasos de giro por giro (para la navegación propia dentro
 * de la app, sin depender de Waze/Google Maps).
 */
import { HttpError } from './http-error';
import { reserveMapboxCall } from './mapbox-usage.service';

export interface RouteStep {
  instruction: string;
  distanceM: number;
  durationS: number;
  maneuverLat: number;
  maneuverLng: number;
}

export interface DrivingRoute {
  distanceM: number;
  durationS: number;
  /** [lat, lng] en orden, listo para dibujar en Leaflet. */
  geometry: [number, number][];
  steps: RouteStep[];
}

const BASE = process.env.MAPBOX_DIRECTIONS_URL || 'https://api.mapbox.com/directions/v5/mapbox';
const TOKEN = process.env.MAPBOX_TOKEN || '';
const CACHE_TTL_MS = 60 * 1000; // la posición del conductor cambia seguido; caché corto
const CACHE_MAX = 500;

const cache = new Map<string, { at: number; value: DrivingRoute }>();

interface MapboxManeuver {
  instruction: string;
  location: [number, number]; // [lng, lat]
}

interface MapboxStep {
  distance: number;
  duration: number;
  maneuver: MapboxManeuver;
}

interface MapboxLeg {
  steps: MapboxStep[];
}

interface MapboxRoute {
  distance: number;
  duration: number;
  geometry: { coordinates: [number, number][] }; // [lng, lat][]
  legs: MapboxLeg[];
}

interface MapboxDirectionsResponse {
  code: string;
  routes: MapboxRoute[];
}

const validCoord = (lat: unknown, lng: unknown): lat is number =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat as number) <= 90 && Math.abs(lng as number) <= 180;

export const getDrivingRoute = async (
  originLat: unknown, originLng: unknown, destLat: unknown, destLng: unknown,
): Promise<DrivingRoute> => {
  const oLat = Number(originLat);
  const oLng = Number(originLng);
  const dLat = Number(destLat);
  const dLng = Number(destLng);
  if (!validCoord(oLat, oLng) || !validCoord(dLat, dLng)) throw new HttpError(400, 'Coordenadas inválidas.');
  if (!TOKEN) throw new HttpError(502, 'La ruta no está configurada. Intenta más tarde.');

  // ~11 m de precisión en la llave: aprovecha el caché cuando el GPS casi no se movió.
  const key = `${oLat.toFixed(4)},${oLng.toFixed(4)}|${dLat.toFixed(4)},${dLng.toFixed(4)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  await reserveMapboxCall('mapbox_directions', 'mapbox_directions_daily_cap', 1500);

  const coords = `${oLng},${oLat};${dLng},${dLat}`;
  const url = `${BASE}/driving/${coords}?${new URLSearchParams({
    access_token: TOKEN,
    geometries: 'geojson',
    overview: 'full',
    steps: 'true',
    language: 'es',
  })}`;

  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  } catch {
    throw new HttpError(502, 'El cálculo de ruta no responde. Intenta de nuevo.');
  }
  if (!res.ok) throw new HttpError(502, 'El cálculo de ruta no responde. Intenta de nuevo.');
  const data = (await res.json()) as MapboxDirectionsResponse;

  const route = data?.routes?.[0];
  if (data?.code !== 'Ok' || !route) throw new HttpError(404, 'No encontramos una ruta en auto entre esos dos puntos.');

  const steps: RouteStep[] = (route.legs || []).flatMap((leg) =>
    (leg.steps || []).map((s) => ({
      instruction: s.maneuver.instruction,
      distanceM: s.distance,
      durationS: s.duration,
      maneuverLat: s.maneuver.location[1],
      maneuverLng: s.maneuver.location[0],
    })),
  );

  const value: DrivingRoute = {
    distanceM: route.distance,
    durationS: route.duration,
    geometry: (route.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]),
    steps,
  };

  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
  return value;
};
