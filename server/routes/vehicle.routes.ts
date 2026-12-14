/**
 * ZÉNITH TAXI — rutas del conductor para registrar su vehículo (Fase 1, PRIMA).
 * Montado en /api/vehicles.
 */
import { Router, Request, Response } from 'express';
import multer from 'multer';
import { requireSession, requireAppRole, SessionRequest } from '../middlewares/session.middleware';
import { HttpError } from '../services/http-error';
import { VehicleAdmissionService } from '../services/vehicle-admission.service';
import { VehicleCatalogService } from '../services/vehicle-catalog.service';
import { MAX_FILE_BYTES } from '../services/vehicle-files';

const router = Router();
router.use(requireSession);

const uid = (req: Request) => (req as SessionRequest).session?.sub || '';

export const handle = (tag: string, fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    const data = await fn(req);
    res.json({ success: true, ...(data && typeof data === 'object' && !Array.isArray(data) ? data : { items: data }) });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    console.error(`[${tag}] Error inesperado:`, err);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

/** Un archivo en memoria (para calcular su huella antes de guardarlo). */
export const singleFile = (field: string) => {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1 } }).single(field);
  return (req: Request, res: Response, next: () => void) => upload(req, res, (err: unknown) => {
    if (err) {
      const msg = (err as { code?: string }).code === 'LIMIT_FILE_SIZE' ? 'El archivo pesa más de 5 MB.' : 'No se pudo leer el archivo.';
      return res.status(400).json({ success: false, message: msg });
    }
    next();
  });
};

const driverOnly = requireAppRole(['driver']);

router.get('/catalog', driverOnly, handle('VEHICLES', async (req) => ({
  catalog: await VehicleCatalogService.list({ forDrivers: true, search: String(req.query.q || '') }),
})));

router.get('/mine', driverOnly, handle('VEHICLES', (req) => VehicleAdmissionService.getMine(uid(req))));
router.post('/mine', driverOnly, handle('VEHICLES', (req) => VehicleAdmissionService.saveMine(uid(req), req.body || {})));
router.post('/mine/documents', driverOnly, singleFile('file'),
  handle('VEHICLES', (req) => VehicleAdmissionService.addDocument(uid(req), req.body || {}, req.file)));
router.post('/mine/photos', driverOnly, singleFile('file'),
  handle('VEHICLES', (req) => VehicleAdmissionService.addPhoto(uid(req), req.body || {}, req.file)));
router.post('/mine/submit', driverOnly, handle('VEHICLES', (req) => VehicleAdmissionService.submit(uid(req))));

router.get('/mine/files/:kind/:fileId', driverOnly, async (req: Request, res: Response) => {
  try {
    const kind = req.params.kind === 'photo' ? 'photo' : req.params.kind === 'document' ? 'document' : null;
    if (!kind) throw new HttpError(400, 'Archivo no válido.');
    res.sendFile(await VehicleAdmissionService.resolveDriverFile(uid(req), kind, String(req.params.fileId)));
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
});

export default router;
