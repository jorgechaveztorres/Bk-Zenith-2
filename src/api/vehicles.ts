/**
 * ZÉNITH TAXI — API del catálogo y la admisión de vehículos (Fase 1, PRIMA).
 * Servidor: server/routes/vehicle.routes.ts y server/routes/staff-vehicles.routes.ts.
 */
import { api, apiUpload, fetchProtectedImageUrl } from './http';

export type VehicleStatus =
  | 'DRAFT' | 'RECEIVED' | 'IN_REVIEW' | 'OBSERVED' | 'INSPECTION_PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'EXPIRED';
export type VehicleDocType = 'TIV' | 'SOAT' | 'CITV' | 'TUC' | 'TECH_SHEET' | 'OWNER_AUTH' | 'OTHER';
export type VehiclePhotoSlot = 'FRONT' | 'REAR' | 'LEFT' | 'RIGHT' | 'DASHBOARD' | 'FRONT_SEATS' | 'REAR_SEATS' | 'TRUNK';
export type CatalogStatus = 'IN_EVALUATION' | 'ACTIVE' | 'INACTIVE' | 'NOT_ADMITTED';

export const VEHICLE_STATUS_LABEL: Record<VehicleStatus, string> = {
  DRAFT: 'Borrador', RECEIVED: 'Recibido', IN_REVIEW: 'En revisión', OBSERVED: 'Observado',
  INSPECTION_PENDING: 'Inspección pendiente', APPROVED: 'Aprobado', REJECTED: 'Rechazado', SUSPENDED: 'Suspendido', EXPIRED: 'Vencido',
};
export const DOC_LABEL: Record<VehicleDocType, string> = {
  TIV: 'Tarjeta de identificación vehicular', SOAT: 'SOAT', CITV: 'Revisión técnica', TUC: 'TUC',
  TECH_SHEET: 'Ficha técnica', OWNER_AUTH: 'Autorización del propietario', OTHER: 'Otro documento',
};
export const SLOT_LABEL: Record<VehiclePhotoSlot, string> = {
  FRONT: 'Frente', REAR: 'Atrás con placa', LEFT: 'Lado izquierdo', RIGHT: 'Lado derecho',
  DASHBOARD: 'Tablero encendido', FRONT_SEATS: 'Asientos delanteros', REAR_SEATS: 'Asientos traseros', TRUNK: 'Maletera',
};
export const PHOTO_SLOTS: VehiclePhotoSlot[] = ['FRONT', 'REAR', 'LEFT', 'RIGHT', 'DASHBOARD', 'FRONT_SEATS', 'REAR_SEATS', 'TRUNK'];
export const CATALOG_STATUS_LABEL: Record<CatalogStatus, string> = {
  IN_EVALUATION: 'En evaluación', ACTIVE: 'Activo', INACTIVE: 'Inactivo', NOT_ADMITTED: 'No admitido',
};

export interface ApiVehicleCategory {
  code: string; name: string; description: string | null; rankOrder: number; status: 'ACTIVE' | 'RESERVED' | 'INACTIVE';
  minModelYear: number | null; minSeats: number | null; minDoors: number | null; bodyTypes: string[] | null;
  requiredEquipment: string[] | null; inspectionIntervalDays: number | null;
}
export interface ApiCatalogItem {
  id: string; brand: string; model: string; version: string; yearFrom: number | null; yearTo: number | null;
  vehicleClass: string | null; powertrain: string | null; fuelTypes: string[] | null; displacementCc: number | null;
  netWeightKg: number | null; evRangeKm: number | null; evPowerKw: number | null; doors: number | null; seatsInclDriver: number | null;
  bodyType: string | null; equipment: string[] | null; candidateCategory: string | null; status: CatalogStatus;
  techSource: string | null; techSourceUrl: string | null; verifiedAt: string | null; verifiedBy: string | null; notes: string | null;
}
export interface ApiVehicle {
  id: string; plate: string; catalogId: string | null; catalogNotFound: boolean; brand: string | null; model: string | null;
  version: string | null; modelYear: number | null; color: string | null; vinLast4: string | null; vehicleClass: string | null;
  powertrain: string | null; fuelType: string | null; displacementCc: number | null; netWeightKg: number | null;
  evRangeKm: number | null; evPowerKw: number | null; doors: number | null; seatsInclDriver: number | null; mileageKm: number | null;
  ownerType: 'SELF' | 'THIRD_PARTY'; requestedCategory: string | null; assignedCategory: string | null; status: VehicleStatus;
  statusReason: string | null; approvalValidUntil: string | null; lastInspectionAt: string | null; nextInspectionDue: string | null;
  submittedAt: string | null; approvedAt: string | null;
}
export interface ApiVehicleDoc {
  id: string; docType: VehicleDocType; docNumber: string | null; issuedAt: string | null; expiresAt: string | null;
  status: 'PENDING' | 'VALID' | 'OBSERVED' | 'REJECTED' | 'EXPIRED'; reviewNote: string | null; isCurrent: boolean; createdAt: string | null;
}
export interface ApiVehiclePhoto { id: string; slot: VehiclePhotoSlot; capturedAt: string | null; source: string; isCurrent: boolean; inspectionId: string | null }
export interface ApiMyVehicle {
  vehicle: ApiVehicle | null; licenseCategory: string | null; documents: ApiVehicleDoc[]; photos: ApiVehiclePhoto[];
  missing: string[]; categories: ApiVehicleCategory[]; history: Array<{ from: string | null; to: string; reason: string | null; at: string | null }>;
}
export interface ApiQueueItem {
  id: string; plate: string; title: string; status: VehicleStatus; requestedCategory: string | null; catalogNotFound: boolean;
  submittedAt: string | null; approvalValidUntil: string | null; driverName: string | null; alerts: string[];
}
export interface ApiInspectionSummary {
  id: string; kind: string; mode: string; reason: string | null; inspectorId: string; status: string; recommendation: string | null;
  odometerKm: number | null; notes: string | null; scheduledFor: string | null; submittedAt: string | null;
  items: Array<{ key: string; result: string; comment: string | null }>;
}
export interface ApiVehicleDetail {
  vehicle: ApiVehicle; hasFullVin: boolean; catalog: ApiCatalogItem | null; category: ApiVehicleCategory | null;
  drivers: Array<{ driverId: string; name: string | null; relation: string; licenseCategory: string | null; isActive: boolean;
    identityStatus: string | null; driverStatus: string | null; licenseNumber: string | null; licenseExpiry: string | null }>;
  documents: ApiVehicleDoc[]; photos: ApiVehiclePhoto[]; inspections: ApiInspectionSummary[];
  events: Array<{ from: string | null; to: string; actorRole: string; reason: string | null; at: string | null }>;
  checks: { legal: string[]; catalogMismatches: string[]; category: string[];
    reusedPhotos: Array<{ slot: string; otherPlate: string }>; approvalBlockers: string[] };
  warnings?: string[];
}
export interface ApiInspectionDetail {
  inspection: { id: string; vehicleId: string; kind: string; mode: string; status: string; recommendation: string | null;
    odometerKm: number | null; notes: string | null; reason: string | null; scheduledFor: string | null };
  checklist: Array<{ key: string; label: string; group: string; result: string | null; comment: string | null }>;
  photos: Array<{ id: string; slot: string }>;
}

export interface SaveVehicleInput {
  plate?: string; catalogId?: string | null; catalogNotFound?: boolean; brand?: string; model?: string; version?: string;
  modelYear?: number | string; color?: string; vin?: string; vehicleClass?: string; powertrain?: string; fuelType?: string;
  displacementCc?: number | string; netWeightKg?: number | string; evRangeKm?: number | string; evPowerKw?: number | string;
  doors?: number | string; seatsInclDriver?: number | string; mileageKm?: number | string; ownerType?: 'SELF' | 'THIRD_PARTY';
  requestedCategory?: string; licenseCategory?: string;
}

const fileForm = (fields: Record<string, string | undefined>, file: Blob, name: string) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== '') form.set(k, v);
  form.set('file', file, name);
  return form;
};

/** Conductor: su vehículo. */
export const VehiclesApi = {
  catalog: async (q = '') => (await api<{ catalog: ApiCatalogItem[] }>('GET', `/vehicles/catalog?q=${encodeURIComponent(q)}`)).catalog,
  mine: () => api<ApiMyVehicle>('GET', '/vehicles/mine'),
  save: (input: SaveVehicleInput) => api<ApiMyVehicle>('POST', '/vehicles/mine', input),
  addDocument: (input: { docType: VehicleDocType; docNumber?: string; issuedAt?: string; expiresAt?: string }, file: File) =>
    apiUpload<ApiMyVehicle>('/vehicles/mine/documents', fileForm(input, file, file.name)),
  addPhoto: (slot: VehiclePhotoSlot, photo: Blob, capturedAt: string) =>
    apiUpload<ApiMyVehicle>('/vehicles/mine/photos', fileForm({ slot, capturedAt, source: 'CAMERA' }, photo, `${slot.toLowerCase()}.jpg`)),
  submit: () => api<ApiMyVehicle>('POST', '/vehicles/mine/submit'),
  fileUrl: (kind: 'photo' | 'document', id: string) => fetchProtectedImageUrl(`/vehicles/mine/files/${kind}/${id}`),
};

/** Panel: admin y personal con rol. */
export const StaffVehiclesApi = {
  me: () => api<{ isAdmin: boolean; roles: string[]; canApprove: boolean }>('GET', '/staff/vehicles/me'),
  categories: async () => (await api<{ categories: ApiVehicleCategory[] }>('GET', '/staff/vehicles/categories')).categories,
  updateCategory: async (code: string, input: Partial<ApiVehicleCategory>) =>
    (await api<{ category: ApiVehicleCategory }>('PATCH', `/staff/vehicles/categories/${code}`, input)).category,
  catalog: async (status = '', q = '') =>
    (await api<{ catalog: ApiCatalogItem[] }>('GET', `/staff/vehicles/catalog?status=${status}&q=${encodeURIComponent(q)}`)).catalog,
  createCatalog: async (input: Partial<ApiCatalogItem>) => (await api<{ item: ApiCatalogItem }>('POST', '/staff/vehicles/catalog', input)).item,
  updateCatalog: async (id: string, input: Partial<ApiCatalogItem>) =>
    (await api<{ item: ApiCatalogItem }>('PATCH', `/staff/vehicles/catalog/${id}`, input)).item,
  setCatalogStatus: async (id: string, status: CatalogStatus, note?: string) =>
    (await api<{ item: ApiCatalogItem }>('POST', `/staff/vehicles/catalog/${id}/status`, { status, note })).item,
  queue: async (status = '') => (await api<{ vehicles: ApiQueueItem[] }>('GET', `/staff/vehicles/queue${status ? `?status=${status}` : ''}`)).vehicles,
  expiring: async () => (await api<{ vehicles: Array<{ id: string; plate: string; title: string; approvalValidUntil: string | null; driverName: string | null }> }>('GET', '/staff/vehicles/expiring')).vehicles,
  detail: (id: string) => api<ApiVehicleDetail>('GET', `/staff/vehicles/${id}`),
  startReview: (id: string) => api<ApiVehicleDetail>('POST', `/staff/vehicles/${id}/start-review`),
  reviewDocument: (id: string, docId: string, status: 'VALID' | 'OBSERVED' | 'REJECTED', note?: string) =>
    api<ApiVehicleDetail>('POST', `/staff/vehicles/${id}/documents/${docId}/review`, { status, note }),
  linkCatalog: (id: string, catalogId: string) => api<ApiVehicleDetail>('POST', `/staff/vehicles/${id}/link-catalog`, { catalogId }),
  observe: (id: string, reason: string) => api<ApiVehicleDetail>('POST', `/staff/vehicles/${id}/observe`, { reason }),
  scheduleInspection: (id: string, input: { kind?: string; mode?: string; reason?: string; scheduledFor?: string; inspectorId?: string }) =>
    api<ApiVehicleDetail>('POST', `/staff/vehicles/${id}/schedule-inspection`, input),
  reject: (id: string, reason: string) => api<ApiVehicleDetail>('POST', `/staff/vehicles/${id}/reject`, { reason }),
  approve: (id: string, note?: string) => api<ApiVehicleDetail>('POST', `/staff/vehicles/${id}/approve`, { note }),
  suspend: (id: string, reason: string) => api<ApiVehicleDetail>('POST', `/staff/vehicles/${id}/suspend`, { reason }),
  reactivate: (id: string, reason: string) => api<ApiVehicleDetail>('POST', `/staff/vehicles/${id}/reactivate`, { reason }),
  vin: async (id: string) => (await api<{ vin: string }>('GET', `/staff/vehicles/${id}/vin`)).vin,
  fileUrl: (vehicleId: string, kind: 'photo' | 'document', fileId: string) =>
    fetchProtectedImageUrl(`/staff/vehicles/${vehicleId}/files/${kind}/${fileId}`),
  myInspections: async () => (await api<{ inspections: Array<{ id: string; kind: string; status: string; plate: string; title: string; scheduledFor: string | null }> }>('GET', '/staff/vehicles/inspections/mine')).inspections,
  inspection: (id: string) => api<ApiInspectionDetail>('GET', `/staff/vehicles/inspections/${id}`),
  startInspection: (id: string) => api<ApiInspectionDetail>('POST', `/staff/vehicles/inspections/${id}/start`),
  saveInspectionItems: (id: string, items: Array<{ key: string; result: string; comment?: string }>) =>
    api<ApiInspectionDetail>('POST', `/staff/vehicles/inspections/${id}/items`, { items }),
  inspectionPhoto: (id: string, slot: VehiclePhotoSlot, photo: Blob) =>
    apiUpload<ApiInspectionDetail>(`/staff/vehicles/inspections/${id}/photos`, fileForm({ slot }, photo, `${slot.toLowerCase()}.jpg`)),
  submitInspection: (id: string, input: { recommendation: string; odometerKm?: number; notes?: string }) =>
    api<ApiInspectionDetail>('POST', `/staff/vehicles/inspections/${id}/submit`, input),
  staffList: async () => (await api<{ staff: Array<{ userId: string; role: string; canApprove: boolean; name: string; email: string | null }> }>('GET', '/staff/vehicles/staff/list')).staff,
  grant: (email: string, role: string, canApprove: boolean) => api<{ ok: true }>('POST', '/staff/vehicles/staff/grant', { email, role, canApprove }),
  revoke: (userId: string, role: string) => api<{ ok: true }>('POST', '/staff/vehicles/staff/revoke', { userId, role }),
};
