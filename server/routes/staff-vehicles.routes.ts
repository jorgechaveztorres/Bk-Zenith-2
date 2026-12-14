/**
 * ZÉNITH TAXI — panel de catálogo, admisión e inspección de vehículos.
 * Montado en /api/staff/vehicles. Entra el admin o quien tenga un rol en staff_roles;
 * cada acción vuelve a revisar el permiso en el servidor.
 */
import { Router, Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import { requireSession } from '../middlewares/session.middleware';
import { requireStaff, requireStaffRole, StaffRequest, StaffContext } from '../middlewares/staff-permission.middleware';
import { HttpError } from '../services/http-error';
import { VehicleAdmissionService } from '../services/vehicle-admission.service';
import { VehicleCatalogService } from '../services/vehicle-catalog.service';
import { VehicleInspectionService } from '../services/vehicle-inspection.service';
import { VehicleExpiryService } from '../services/vehicle-expiry.service';
import { handle, singleFile } from './vehicle.routes';

const router = Router();
router.use(requireSession, requireStaff);

const staff = (req: Request): StaffContext => (req as StaffRequest).staff!;
const h = (fn: (req: Request) => Promise<unknown>) => handle('STAFF_VEHICLES', fn);
const reviewers = requireStaffRole(['REVIEWER', 'INSPECTOR']);
const inspectors = requireStaffRole(['INSPECTOR']);
const catalogEditors = requireStaffRole(['CATALOG_EDITOR']);
const adminOnly = requireStaffRole('ADMIN');

router.get('/me', h(async (req) => {
  const s = staff(req);
  return { isAdmin: s.isAdmin, roles: [...s.roles], canApprove: s.canApprove };
}));

// ---------------------------------------------------------------- categorías y catálogo
router.get('/categories', h(async () => ({ categories: await VehicleCatalogService.listCategories() })));
router.patch('/categories/:code', adminOnly, h(async (req) => ({
  category: await VehicleCatalogService.updateCategory(String(req.params.code), req.body || {}, staff(req).userId),
})));
router.get('/catalog', h(async (req) => ({
  catalog: await VehicleCatalogService.list({ status: String(req.query.status || ''), search: String(req.query.q || '') }),
})));
router.post('/catalog', catalogEditors, h(async (req) => ({ item: await VehicleCatalogService.create(req.body || {}, staff(req).userId) })));
router.patch('/catalog/:id', catalogEditors, h(async (req) => ({
  item: await VehicleCatalogService.update(String(req.params.id), req.body || {}, staff(req).userId),
})));
// Activar o desactivar un modelo decide qué autos pueden postular: solo el admin.
router.post('/catalog/:id/status', adminOnly, h(async (req) => ({
  item: await VehicleCatalogService.setStatus(String(req.params.id), String(req.body?.status || ''), staff(req).userId, req.body?.note),
})));

// ---------------------------------------------------------------- cola y ficha
router.get('/queue', reviewers, h(async (req) => ({ vehicles: await VehicleAdmissionService.queue(req.query.status as string | undefined) })));
router.get('/expiring', reviewers, h(async (req) => ({ vehicles: await VehicleAdmissionService.expiring(Number(req.query.days) || undefined) })));
router.get('/inspection-items', h(async () => ({ items: VehicleInspectionService.items() })));
router.get('/inspections/mine', inspectors, h(async (req) => ({ inspections: await VehicleInspectionService.mine(staff(req)) })));
router.get('/inspections/:id', inspectors, h((req) => VehicleInspectionService.get(String(req.params.id), staff(req))));
router.post('/inspections/:id/start', inspectors, h((req) => VehicleInspectionService.start(String(req.params.id), staff(req))));
router.post('/inspections/:id/items', inspectors, h((req) => VehicleInspectionService.saveItems(String(req.params.id), staff(req), req.body?.items)));
router.post('/inspections/:id/photos', inspectors, singleFile('file'),
  h((req) => VehicleInspectionService.addPhoto(String(req.params.id), staff(req), req.body?.slot, req.file)));
router.post('/inspections/:id/submit', inspectors, h((req) => VehicleInspectionService.submit(String(req.params.id), staff(req), req.body || {})));

router.get('/:id', reviewers, h((req) => VehicleAdmissionService.detail(String(req.params.id), staff(req))));
router.post('/:id/start-review', reviewers, h((req) => VehicleAdmissionService.startReview(String(req.params.id), staff(req))));
router.post('/:id/documents/:docId/review', reviewers, h((req) =>
  VehicleAdmissionService.reviewDocument(String(req.params.id), String(req.params.docId), staff(req), req.body?.status, req.body?.note)));
router.post('/:id/link-catalog', reviewers, h((req) => VehicleAdmissionService.linkCatalog(String(req.params.id), staff(req), req.body?.catalogId)));
router.post('/:id/observe', reviewers, h((req) => VehicleAdmissionService.observe(String(req.params.id), staff(req), req.body?.reason)));
router.post('/:id/schedule-inspection', reviewers, h((req) => VehicleAdmissionService.scheduleInspection(String(req.params.id), staff(req), req.body || {})));
router.post('/:id/reject', reviewers, h((req) => VehicleAdmissionService.reject(String(req.params.id), staff(req), req.body?.reason)));
router.post('/:id/approve', reviewers, h((req) => VehicleAdmissionService.approve(String(req.params.id), staff(req), req.body || {})));
router.post('/:id/suspend', adminOnly, h((req) => VehicleAdmissionService.suspend(String(req.params.id), staff(req), req.body?.reason)));
router.post('/:id/reactivate', adminOnly, h((req) => VehicleAdmissionService.reactivate(String(req.params.id), staff(req), req.body?.reason)));
router.get('/:id/vin', adminOnly, h((req) => VehicleAdmissionService.revealVin(String(req.params.id), staff(req))));

router.get('/:id/files/:kind/:fileId', reviewers, async (req: Request, res: Response) => {
  try {
    const kind = req.params.kind === 'photo' ? 'photo' : req.params.kind === 'document' ? 'document' : null;
    if (!kind) throw new HttpError(400, 'Archivo no válido.');
    res.sendFile(await VehicleAdmissionService.resolveFile(String(req.params.id), kind, String(req.params.fileId)));
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.statusCode).json({ success: false, message: err.message });
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
});

// ---------------------------------------------------------------- barrido manual y personal (solo admin)
router.post('/maintenance/expiry-sweep', adminOnly, h(async () => VehicleExpiryService.sweep()));

router.get('/staff/list', adminOnly, h(async () => {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT s.user_id, s.role, s.can_approve, s.granted_at, u.full_name, u.email
     FROM staff_roles s JOIN users u ON u.id = s.user_id WHERE s.revoked_at IS NULL ORDER BY u.full_name, s.role`
  );
  return { staff: rows.map((r) => ({ userId: r.user_id, role: r.role, canApprove: Number(r.can_approve) === 1, name: r.full_name, email: r.email })) };
}));

router.post('/staff/grant', adminOnly, h(async (req) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const role = String(req.body?.role || '').toUpperCase();
  if (!['INSPECTOR', 'REVIEWER', 'CATALOG_EDITOR'].includes(role)) throw new HttpError(400, 'Rol no válido.');
  const [u] = await getPool().query<RowDataPacket[]>('SELECT id FROM users WHERE LOWER(email) = ?', [email]);
  if (!u[0]) throw new HttpError(404, 'No hay una cuenta con ese correo.');
  const canApprove = role === 'INSPECTOR' && req.body?.canApprove === true ? 1 : 0;
  await getPool().execute(
    `INSERT INTO staff_roles (user_id, role, can_approve, granted_by) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE can_approve = VALUES(can_approve), granted_by = VALUES(granted_by), granted_at = NOW(3), revoked_at = NULL`,
    [u[0].id, role, canApprove, staff(req).userId]
  );
  await getPool().execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [staff(req).userId, 'ADMIN', 'STAFF_ROLE_GRANTED', 'user', u[0].id, JSON.stringify({ role, canApprove })]
  );
  return { ok: true };
}));

router.post('/staff/revoke', adminOnly, h(async (req) => {
  const userId = String(req.body?.userId || '');
  const role = String(req.body?.role || '').toUpperCase();
  await getPool().execute('UPDATE staff_roles SET revoked_at = NOW(3) WHERE user_id = ? AND role = ? AND revoked_at IS NULL', [userId, role]);
  await getPool().execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [staff(req).userId, 'ADMIN', 'STAFF_ROLE_REVOKED', 'user', userId, JSON.stringify({ role })]
  );
  return { ok: true };
}));

export default router;
