import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { requireSession } from '../middlewares/session.middleware';
import { searchAddress, reverseGeocode, autocompleteAddress, getPlaceDetails, withPrecisionToken } from '../services/geocode.service';
import { getDrivingRoute } from '../services/route.service';
import { HttpError } from '../services/http-error';
import { getRoutePreview, getMapConfig } from '../services/route-preview.service';

const router = Router();
router.use(requireSession);
router.use(rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Demasiadas búsquedas. Espera un momento.' },
}));

const handle = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    res.json({ success: true, ...(await fn(req) as object) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error('[GEO] Error inesperado:', err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

/**
 * GET /api/geo/search?q=av españa 123[&alcance=pais]
 * Sin alcance: solo direcciones de la ciudad (moto). alcance=pais: todo el Perú (destino del taxi fuera de la ciudad).
 */
router.get('/search', handle(async (req) => ({
  results: (await searchAddress(req.query.q, req.query.alcance)).map(withPrecisionToken),
})));

/** GET /api/geo/reverse?lat=-8.11&lng=-79.02 */
router.get('/reverse', handle(async (req) => ({ place: withPrecisionToken(await reverseGeocode(req.query.lat, req.query.lng)) })));

/** GET /api/geo/autocomplete?q=av españa 123&sessionToken=...&free=1 (free=1: el celular muestra el mapa gratis) */
router.get('/autocomplete', handle(async (req) => ({
  suggestions: await autocompleteAddress(req.query.q, req.query.sessionToken, req.query.free),
})));

/** GET /api/geo/details?placeId=...&sessionToken=... (cierra la sesión de Autocomplete; esta sí tiene costo) */
router.get('/details', handle(async (req) => ({
  place: withPrecisionToken(await getPlaceDetails(req.query.placeId, req.query.sessionToken)),
})));

/** GET /api/geo/route?originLat=&originLng=&destLat=&destLng= — ruta en auto para navegar dentro de la app. */
router.get('/route', handle(async (req) => ({
  route: await getDrivingRoute(req.query.originLat, req.query.originLng, req.query.destLat, req.query.destLng),
})));

/** GET /api/geo/route-preview?originLat=&originLng=&destLat=&destLng= — polilínea por calles (Google, respaldo Mapbox). */
router.get('/route-preview', handle(async (req) => ({
  route: await getRoutePreview(req.query.originLat, req.query.originLng, req.query.destLat, req.query.destLng),
})));

/** GET /api/geo/map-config — key pública del mapa de Google (o null para usar el mapa gratis). */
router.get('/map-config', handle(async () => getMapConfig()));

export default router;
