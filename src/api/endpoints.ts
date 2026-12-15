/**
 * ZÉNITH — Llamadas a la API, agrupadas por tema.
 * Rutas del servidor: server/routes/auth.routes.ts, ride.routes.ts, pricing.routes.ts.
 */
import { api, apiUpload, saveSession, clearSession, getRefreshToken, updateSessionUser, fetchProtectedImageUrl } from './http';
import type { ApiClientErrorGroup, ApiClientErrorDetail, ApiRideHistoryEntry,
  ApiSession, ApiUser, AppRole, ApiRide, ApiQuote, ApiOffer, DeliveryDetails, Place, AddressDetailsPayload,
  ApiRestaurant, ApiMenuItem, ApiDriverApplication, ApiUserAccount, ApiChatThread, ApiLiveDriver, DriverReviewStatus,
  ApiDashboardSummary, ApiRideListItem, ApiAppSetting, ApiRestaurantAdmin, ApiWalletDebt, ApiBankMovement, ApiCustodyTipDriver, ApiAuditLog,
  ApiWallet, ApiWalletMovement, ApiTopup, TopupStatus, ApiDriverProfile, ApiRideHistoryPage,
  ApiCancellationRequest, CancellationRequestStatus,
  ApiChatMessage, ApiSosEvent, EmergencyType,
  ApiWaitStatus, ApiWaitEscalation, WaitEscalationStatus,
  ApiEvidence, EvidenceStage,
  ApiSafetyIncident, IncidentStatus, IncidentCategory, ApiDriverRestriction,
  ApiDestinationChange,
  ApiDispute, ApiDisputeAppeal, DisputeCategory,
  ApiRouteDeviationAlert,
  ApiScheduledRide, ApiTaxiChecklist,
  ApiEntrepreneurQr, QrProvider,
  ApiZenithRoute, ApiZenithRouteQuote, ApiZenithRouteStopInput,
  ApiReputation, ApiTip, TipCustody,
  ApiDriverReward, ApiDriverRewardRedemption,
  GeoPoint, ApiDrivingRoute, ApiRoutePreview, PlaceSuggestion,
  ApiIdentity, ApiIdentityReviewItem, IdentityDocKind,
} from './types';

export const MIN_PASSWORD = 6;

// ---------------------------------------------------------------- Cuenta
export const AuthApi = {
  /** Registro, paso 1: manda el código de 4 dígitos por WhatsApp al celular. */
  startPhoneRegistration: (phone: string) =>
    api<{ message: string }>('POST', '/auth/register/phone/start', { phone }, { auth: false }),

  /** Registro, paso 2: DNI + celular + código + nombre + clave (correo opcional) -> crea la cuenta y entra. */
  async completePhoneRegistration(input: {
    dni: string; phone: string; code: string; fullName: string; password: string; role: AppRole; email?: string;
  }) {
    const s = await api<ApiSession>('POST', '/auth/register/phone/verify', input, { auth: false });
    saveSession(s);
    return s.user;
  },

  /** Entrar con celular + clave (o correo + clave en cuentas antiguas). Sin código. */
  async login(identifier: string, password: string) {
    const s = await api<ApiSession>('POST', '/auth/login', { identifier, password }, { auth: false });
    saveSession(s);
    return s.user;
  },

  /** Olvidé mi clave: código por WhatsApp al celular. */
  startPhonePasswordReset: (phone: string) =>
    api<{ message: string }>('POST', '/auth/password/phone/forgot', { phone }, { auth: false }),

  async completePhonePasswordReset(phone: string, code: string, newPassword: string) {
    const s = await api<ApiSession>('POST', '/auth/password/phone/reset', { phone, code, newPassword }, { auth: false });
    saveSession(s);
    return s.user;
  },

  /** Cuentas antiguas sin celular verificado: recuperar clave por correo. */
  startPasswordReset: (email: string) =>
    api<{ message: string }>('POST', '/auth/password/forgot', { email }, { auth: false }),

  async completePasswordReset(email: string, code: string, newPassword: string) {
    const s = await api<ApiSession>('POST', '/auth/password/reset', { email, code, newPassword }, { auth: false });
    saveSession(s);
    return s.user;
  },

  async me() {
    const r = await api<{ user: ApiUser }>('GET', '/auth/me');
    updateSessionUser(r.user);
    return r.user;
  },

  /** Cambia de rol (cliente <-> motorizado) en la misma cuenta. */
  async switchRole() {
    const s = await api<ApiSession>('POST', '/auth/switch-role', {});
    saveSession(s);
    return s.user;
  },

  /** Contacto de emergencia para el SOS "amenazada" en TAXI. */
  async setEmergencyContact(phone: string) {
    const r = await api<{ user: ApiUser }>('POST', '/auth/emergency-contact', { phone });
    updateSessionUser(r.user);
    return r.user;
  },

  async logout() {
    const refreshToken = getRefreshToken();
    clearSession();
    if (refreshToken) {
      // Si falla (sin internet), la sesión del teléfono ya quedó cerrada igual.
      await api('POST', '/auth/logout', { refreshToken }, { auth: false }).catch(() => undefined);
    }
  },
};

// ---------------------------------------------------------------- Precio
export const PricingApi = {
  quote: async (origin: Place, destination: Place) => {
    const r = await api<{ quote: ApiQuote }>('POST', '/pricing/quote', {
      originLat: origin.lat, originLng: origin.lng, originAddress: origin.address,
      destLat: destination.lat, destLng: destination.lng, destAddress: destination.address,
    });
    return r.quote;
  },
};

// ---------------------------------------------------------------- Pedidos (cliente y ambos)
const newIdempotencyKey = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const RidesApi = {
  request: async (
    quote: ApiQuote, paymentMethod: string, delivery?: DeliveryDetails, idempotencyKey = newIdempotencyKey(),
    isEntrepreneurDelivery?: boolean, addressDetails?: AddressDetailsPayload,
  ) => {
    const r = await api<{ ride: ApiRide; otpCode: string }>('POST', '/rides/request', {
      quote, paymentMethod, delivery, idempotencyKey, isEntrepreneurDelivery, addressDetails,
    });
    return { ...r.ride, otpCode: r.otpCode };
  },
  active: async () => (await api<{ ride: ApiRide | null }>('GET', '/rides/active')).ride,
  /** Historial de pedidos terminados (entregados, cancelados o vencidos), paginado. */
  history: (page = 1, pageSize = 20) =>
    api<ApiRideHistoryPage>('GET', `/rides/history?page=${page}&pageSize=${pageSize}`),
  get: async (rideId: string) => (await api<{ ride: ApiRide }>('GET', `/rides/${encodeURIComponent(rideId)}`)).ride,
  cancel: async (rideId: string, reason?: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/cancel`, { reason })).ride,
  /** El motorizado marca "cliente no salió" tras esperar el mínimo y subir una foto del lugar (categoría "Incidente"). */
  reportNoShow: async (rideId: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/report-no-show`)).ride,
  /** SOS pasajero en TAXI: "tengo una emergencia" — termina el viaje donde esté, cobra solo lo recorrido. */
  emergencyEnd: async (rideId: string, comment?: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/sos/emergency-end`, { comment })).ride,
  /** SOS pasajero en TAXI: "me olvidé algo" — pausa el viaje y avisa al conductor. */
  requestForgotItem: async (rideId: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/forgot-item`)).ride,
  /** El conductor acepta (regresa, +S/1.00) o rechaza (se cobra solo lo recorrido). */
  respondForgotItem: async (rideId: string, accept: boolean) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/forgot-item/respond`, { accept })).ride,
  /** El pasajero reporta que el conductor le pidió cancelar (-20 puntos de conducta al conductor). */
  reportPressuredCancel: (rideId: string) =>
    api<{ reportCount: number; suspended: boolean }>('POST', `/rides/${encodeURIComponent(rideId)}/report-pressured-cancel`),
  /** SOS conductor en TAXI (Fase 3): "avería/trasbordo" — reasigna el viaje a otro motorizado. */
  breakdownTransfer: async (rideId: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/sos/breakdown-transfer`)).ride,
  /** SOS conductor en TAXI: emergencia de salud propia — termina el viaje donde esté. */
  driverMedicalEmergency: async (rideId: string, comment?: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/sos/driver-medical-emergency`, { comment })).ride,
  /** SOS conductor en TAXI/DELIVERY: "no quiere pagar" — termina el pedido; ver endReason/comentario para a quién le queda la deuda. */
  reportPaymentRefusal: async (rideId: string, comment?: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/sos/payment-refusal`, { comment })).ride,
  /** SOS conductor en DELIVERY (Fase 4): robo o accidente que pierde/daña el paquete — no cobra nada, soporte lo revisa. */
  reportPackageIncident: async (rideId: string, emergencyType: 'ROBO_ASALTO' | 'ACCIDENTE', comment?: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/sos/package-incident`, { emergencyType, comment })).ride,
  /** Pedido ya recogido (IN_PROGRESS): no se cancela directo, se pide revisión a soporte. */
  requestCancellationReview: async (rideId: string, reason?: string) =>
    (await api<{ request: ApiCancellationRequest }>('POST', `/rides/${encodeURIComponent(rideId)}/request-cancellation-review`, { reason })).request,
  /** El cliente califica al motorizado (1 a 5) tras un pedido entregado. */
  rate: async (rideId: string, rating: number, feedback?: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/rate`, { rating, feedback })).ride,
  /** Chat del pedido: disponible entre asignación y recojo, y hasta 30 min tras finalizar. */
  chatMessages: (rideId: string) =>
    api<{ messages: ApiChatMessage[]; canSend: boolean; closesAt: string | null }>('GET', `/rides/${encodeURIComponent(rideId)}/chat/messages`),
  sendChatMessage: async (rideId: string, message: string, idempotencyKey = newIdempotencyKey()) =>
    (await api<{ message: ApiChatMessage }>('POST', `/rides/${encodeURIComponent(rideId)}/chat/messages`, { message, idempotencyKey })).message,
  /** Botón de emergencia: rideId es opcional (puede reportarse sin un pedido activo). */
  reportSos: async (
    input: { rideId?: string; emergencyType: EmergencyType; lat: number; lng: number; address?: string; comment?: string },
    idempotencyKey = newIdempotencyKey(),
  ) => (await api<{ event: ApiSosEvent }>('POST', '/rides/sos', { ...input, idempotencyKey })).event,
  /** Espera de 10 min en el punto de recojo: tiempo restante, calculado por el servidor. */
  waitStatus: (rideId: string) =>
    api<ApiWaitStatus>('GET', `/rides/${encodeURIComponent(rideId)}/wait-status`),

  /** Resumen para "ponerse al día" tras reconectar. */
  sync: (rideId: string) =>
    api<{ openDeviationAlert: ApiRouteDeviationAlert | null }>('GET', `/rides/${encodeURIComponent(rideId)}/sync`),

  // ---- Evidencia fotográfica (Bloque A) ----
  evidenceList: async (rideId: string) =>
    (await api<{ evidence: ApiEvidence[] }>('GET', `/rides/${encodeURIComponent(rideId)}/evidence`)).evidence,
  evidenceRecommended: async (rideId: string) =>
    (await api<{ recommended: boolean }>('GET', `/rides/${encodeURIComponent(rideId)}/evidence-recommended`)).recommended,
  uploadEvidence: async (rideId: string, stage: EvidenceStage, photo: File, lat?: number, lng?: number) => {
    const form = new FormData();
    form.set('stage', stage);
    if (lat !== undefined) form.set('lat', String(lat));
    if (lng !== undefined) form.set('lng', String(lng));
    form.set('photo', photo);
    return (await apiUpload<{ evidence: ApiEvidence }>(`/rides/${encodeURIComponent(rideId)}/evidence`, form)).evidence;
  },
  evidenceFileUrl: (evidenceId: string) => `/rides/evidence/${encodeURIComponent(evidenceId)}/file`,

  // ---- Cambio de destino (Bloque C) ----
  pendingDestinationChange: async (rideId: string) =>
    (await api<{ request: ApiDestinationChange | null }>('GET', `/rides/${encodeURIComponent(rideId)}/destination-change`)).request,
  requestDestinationChange: async (rideId: string, address: string, lat: number, lng: number) =>
    (await api<{ request: ApiDestinationChange }>('POST', `/rides/${encodeURIComponent(rideId)}/destination-change`, { address, lat, lng })).request,
  respondDestinationChange: async (requestId: string, accept: boolean) =>
    (await api<{ request: ApiDestinationChange }>('POST', `/rides/destination-change/${encodeURIComponent(requestId)}/respond`, { accept })).request,

  // ---- Disputas y apelaciones (Bloque D) ----
  fileDispute: async (rideId: string, category: DisputeCategory, description: string, proposedAdjustment?: number) =>
    (await api<{ dispute: ApiDispute }>('POST', `/rides/${encodeURIComponent(rideId)}/disputes`, { category, description, proposedAdjustment })).dispute,
  myDisputes: async () => (await api<{ disputes: ApiDispute[] }>('GET', '/rides/disputes/mine')).disputes,
  disputeAppeals: (disputeId: string) =>
    api<{ dispute: ApiDispute; appeals: ApiDisputeAppeal[] }>('GET', `/rides/disputes/${encodeURIComponent(disputeId)}/appeals`),
  appealDispute: async (disputeId: string, reason: string) =>
    (await api<{ appeal: ApiDisputeAppeal }>('POST', `/rides/disputes/${encodeURIComponent(disputeId)}/appeal`, { reason })).appeal,

  // ---- Denuncias de seguridad contra un motorizado (Bloque B) ----
  fileSafetyIncident: async (driverId: string, category: IncidentCategory, description: string, rideId?: string) =>
    (await api<{ incident: ApiSafetyIncident }>('POST', '/driver-safety/incidents', { driverId, category, description, rideId })).incident,
};

// ---------------------------------------------------------------- TAXI (autos) — Fase 2A
export const TaxiApi = {
  quote: async (origin: Place, destination: Place) => {
    const r = await api<{ quote: ApiQuote }>('POST', '/taxi/quote', {
      originLat: origin.lat, originLng: origin.lng, originAddress: origin.address,
      destLat: destination.lat, destLng: destination.lng, destAddress: destination.address,
    });
    return r.quote;
  },
  request: async (quote: ApiQuote, paymentMethod: string, idempotencyKey = newIdempotencyKey()) => {
    const r = await api<{ ride: ApiRide; otpCode: string }>('POST', '/taxi/request', { quote, paymentMethod, idempotencyKey });
    return { ...r.ride, otpCode: r.otpCode };
  },
  /** TAXI programado: precio = máximo (nunca sube al confirmar). Mínimo 2h de anticipación. */
  schedule: async (origin: Place, destination: Place, scheduledAt: string) =>
    (await api<{ reservation: ApiScheduledRide }>('POST', '/taxi/schedule', {
      originLat: origin.lat, originLng: origin.lng, originAddress: origin.address,
      destLat: destination.lat, destLng: destination.lng, destAddress: destination.address,
      scheduledAt,
    })).reservation,
  myReservations: async () => (await api<{ reservations: ApiScheduledRide[] }>('GET', '/taxi/schedule')).reservations,
  cancelReservation: async (id: string) =>
    (await api<{ reservation: ApiScheduledRide }>('POST', `/taxi/schedule/${encodeURIComponent(id)}/cancel`)).reservation,
  rescheduleReservation: async (id: string, scheduledAt: string) =>
    (await api<{ reservation: ApiScheduledRide }>('POST', `/taxi/schedule/${encodeURIComponent(id)}/reschedule`, { scheduledAt })).reservation,
  requestNowReservation: async (id: string) =>
    (await api<{ reservation: ApiScheduledRide }>('POST', `/taxi/schedule/${encodeURIComponent(id)}/request-now`)).reservation,
};

export const PushApi = {
  vapidPublicKey: async () => (await api<{ publicKey: string | null }>('GET', '/push/vapid-public-key')).publicKey,
  subscribe: (subscription: PushSubscriptionJSON) => api('POST', '/push/subscribe', { subscription }),
  unsubscribe: (endpoint: string) => api('POST', '/push/unsubscribe', { endpoint }),
};

// ---------------------------------------------------------------- Marketplace de comida
export interface MenuItemInput {
  name: string;
  description?: string;
  price: number;
  photoUrl?: string;
  isAvailable?: boolean;
  sortOrder?: number;
}

export const FoodApi = {
  /** Restaurantes abiertos para pedir comida. */
  listOpen: async (city?: string) =>
    (await api<{ restaurants: ApiRestaurant[] }>('GET', `/restaurants${city ? `?city=${encodeURIComponent(city)}` : ''}`)).restaurants,

  menu: async (restaurantId: string) =>
    (await api<{ menu: ApiMenuItem[] }>('GET', `/restaurants/${encodeURIComponent(restaurantId)}/menu`)).menu,

  /** Crea el pedido de comida: la cotización es la misma de /pricing/quote (origin=restaurante, destination=cliente). */
  order: async (
    restaurantId: string,
    quote: ApiQuote,
    items: Array<{ menuItemId: string; quantity: number }>,
    paymentMethod: string,
    notes?: string,
    idempotencyKey = newIdempotencyKey(),
    addressDetails?: AddressDetailsPayload,
  ) => {
    const r = await api<{ ride: ApiRide; otpCode: string; subtotal: number }>(
      'POST', `/restaurants/${encodeURIComponent(restaurantId)}/orders`,
      { quote, items, paymentMethod, notes, idempotencyKey, addressDetails }
    );
    return { ride: { ...r.ride, otpCode: r.otpCode }, subtotal: r.subtotal };
  },

  // ---- Dueño del restaurante ----
  mine: async () => (await api<{ restaurant: ApiRestaurant | null }>('GET', '/restaurants/mine')).restaurant,

  create: async (input: { name: string; address: string; lat: number; lng: number; city?: string; phone?: string; photoUrl?: string }) =>
    (await api<{ restaurant: ApiRestaurant }>('POST', '/restaurants/mine', input)).restaurant,

  setOpen: async (restaurantId: string, isOpen: boolean) =>
    (await api<{ restaurant: ApiRestaurant }>('PATCH', `/restaurants/${encodeURIComponent(restaurantId)}/open`, { isOpen })).restaurant,

  myMenu: async (restaurantId: string) =>
    (await api<{ menu: ApiMenuItem[] }>('GET', `/restaurants/${encodeURIComponent(restaurantId)}/menu/mine`)).menu,

  addMenuItem: async (restaurantId: string, input: MenuItemInput) =>
    (await api<{ item: ApiMenuItem }>('POST', `/restaurants/${encodeURIComponent(restaurantId)}/menu`, input)).item,

  updateMenuItem: async (restaurantId: string, itemId: string, input: Partial<MenuItemInput>) =>
    (await api<{ item: ApiMenuItem }>('PATCH', `/restaurants/${encodeURIComponent(restaurantId)}/menu/${encodeURIComponent(itemId)}`, input)).item,
};

// ---------------------------------------------------------------- Panel admin (solo users.is_admin)
export const AdminApi = {
  drivers: async (status?: DriverReviewStatus) =>
    (await api<{ drivers: ApiDriverApplication[] }>('GET', `/admin/drivers${status ? `?status=${status}` : ''}`)).drivers,

  approveDriver: async (driverId: string) =>
    (await api<{ driver: ApiDriverApplication }>('POST', `/admin/drivers/${encodeURIComponent(driverId)}/approve`)).driver,

  rejectDriver: async (driverId: string, reason: string) =>
    (await api<{ driver: ApiDriverApplication }>('POST', `/admin/drivers/${encodeURIComponent(driverId)}/reject`, { reason })).driver,

  /** Usuarios (clientes y motorizados) para bloquear/desbloquear cuentas. */
  users: async (opts?: { role?: 'passenger' | 'driver'; search?: string; blockedOnly?: boolean }) => {
    const params = new URLSearchParams();
    if (opts?.role) params.set('role', opts.role);
    if (opts?.search) params.set('search', opts.search);
    if (opts?.blockedOnly) params.set('blockedOnly', '1');
    const qs = params.toString();
    return (await api<{ users: ApiUserAccount[] }>('GET', `/admin/users${qs ? `?${qs}` : ''}`)).users;
  },

  blockUser: async (userId: string, reason?: string) =>
    (await api<{ user: ApiUserAccount }>('POST', `/admin/users/${encodeURIComponent(userId)}/block`, { reason })).user,

  unblockUser: async (userId: string) =>
    (await api<{ user: ApiUserAccount }>('POST', `/admin/users/${encodeURIComponent(userId)}/unblock`)).user,

  /** "Pasajero no quiere pagar" (Fase 3 SOS conductor): soporte resuelve la deuda pendiente. */
  resolveDebt: async (userId: string, note?: string) =>
    (await api<{ user: ApiUserAccount }>('POST', `/admin/users/${encodeURIComponent(userId)}/resolve-debt`, { note })).user,

  /** Posiciones en vivo de conductores conectados (mapa de seguimiento). */
  liveDrivers: async () =>
    (await api<{ drivers: ApiLiveDriver[] }>('GET', '/admin/drivers/live')).drivers,

  /** Resumen del día (dashboard). */
  dashboardSummary: async () =>
    (await api<{ summary: ApiDashboardSummary }>('GET', '/admin/dashboard')).summary,

  /** Historial completo de pedidos. */
  rides: async (opts?: { status?: string; search?: string }) => {
    const params = new URLSearchParams();
    if (opts?.status) params.set('status', opts.status);
    if (opts?.search) params.set('search', opts.search);
    const qs = params.toString();
    return (await api<{ rides: ApiRideListItem[] }>('GET', `/admin/rides${qs ? `?${qs}` : ''}`)).rides;
  },

  /** Pasos de un pedido: cada cambio de estado con hora y quién lo hizo. */
  rideHistory: async (rideId: string) =>
    (await api<{ history: ApiRideHistoryEntry[] }>('GET', `/admin/rides/${encodeURIComponent(rideId)}/history`)).history,

  /** Errores de la app del celular, agrupados. */
  clientErrors: async (days = 7) =>
    (await api<{ errors: ApiClientErrorGroup[] }>('GET', `/admin/client-errors?days=${days}`)).errors,
  clientError: async (fingerprint: string) =>
    (await api<{ error: ApiClientErrorDetail | null }>('GET', `/admin/client-errors/${encodeURIComponent(fingerprint)}`)).error,

  /** Ajustes de la app (app_settings). */
  settings: async () =>
    (await api<{ settings: ApiAppSetting[] }>('GET', '/admin/settings')).settings,
  updateSetting: async (key: string, value: string) =>
    (await api<{ setting: ApiAppSetting }>('POST', `/admin/settings/${encodeURIComponent(key)}`, { value })).setting,

  /** Moderación de restaurantes. */
  restaurants: async () =>
    (await api<{ restaurants: ApiRestaurantAdmin[] }>('GET', '/admin/restaurants')).restaurants,
  activateRestaurant: async (id: string) =>
    (await api<{ restaurant: ApiRestaurantAdmin }>('POST', `/admin/restaurants/${encodeURIComponent(id)}/activate`)).restaurant,
  deactivateRestaurant: async (id: string) =>
    (await api<{ restaurant: ApiRestaurantAdmin }>('POST', `/admin/restaurants/${encodeURIComponent(id)}/deactivate`)).restaurant,

  /** Finanzas: deudas de billetera, movimientos bancarios y propinas en custodia. */
  walletDebts: async () =>
    (await api<{ debts: ApiWalletDebt[] }>('GET', '/admin/wallets/debts')).debts,
  bankMovements: async () =>
    (await api<{ movements: ApiBankMovement[] }>('GET', '/admin/bank-movements')).movements,
  custodyTips: async () =>
    (await api<{ drivers: ApiCustodyTipDriver[] }>('GET', '/admin/tips/custody')).drivers,
  settleCustodyTips: async (driverId: string) =>
    (await api<{ amount: number }>('POST', `/admin/tips/${encodeURIComponent(driverId)}/settle-custody`)).amount,

  /** Bitácora de auditoría. */
  auditLogs: async (opts?: { search?: string }) => {
    const params = new URLSearchParams();
    if (opts?.search) params.set('search', opts.search);
    const qs = params.toString();
    return (await api<{ logs: ApiAuditLog[] }>('GET', `/admin/audit-logs${qs ? `?${qs}` : ''}`)).logs;
  },

  topups: async (status?: TopupStatus) =>
    (await api<{ topups: ApiTopup[] }>('GET', `/topups${status ? `?status=${status}` : ''}`)).topups,

  creditTopup: async (topupId: string) =>
    (await api<{ topup: ApiTopup }>('POST', `/topups/${encodeURIComponent(topupId)}/credit`)).topup,

  rejectTopup: async (topupId: string, reason: string) =>
    (await api<{ topup: ApiTopup }>('POST', `/topups/${encodeURIComponent(topupId)}/reject`, { reason })).topup,

  /** Solicitudes de cancelación post-recojo pendientes de revisión. */
  cancellationRequests: async (status?: CancellationRequestStatus) =>
    (await api<{ requests: ApiCancellationRequest[] }>('GET', `/admin/cancellation-requests${status ? `?status=${status}` : ''}`)).requests,
  resolveCancellationRequest: async (requestId: string, resolution: 'CONTINUE' | 'CANCEL' | 'OTHER', note?: string) =>
    (await api<{ request: ApiCancellationRequest }>('POST', `/admin/cancellation-requests/${encodeURIComponent(requestId)}/resolve`, { resolution, note })).request,

  /** Pedidos con chat activo (o recién cerrado), para entrar a leer sin saber el ID. */
  activeChatThreads: async () =>
    (await api<{ threads: ApiChatThread[] }>('GET', '/admin/chats/active')).threads,

  /** Soporte lee el chat de un pedido (sin ser parte de él). */
  rideChatMessages: async (rideId: string) =>
    (await api<{ messages: ApiChatMessage[] }>('GET', `/admin/rides/${encodeURIComponent(rideId)}/chat-messages`)).messages,

  /** Eventos SOS para atención de soporte. */
  sosEvents: async (status?: 'PENDING' | 'RESOLVED') =>
    (await api<{ events: ApiSosEvent[] }>('GET', `/admin/sos-events${status ? `?status=${status}` : ''}`)).events,
  resolveSosEvent: async (eventId: string, note?: string) =>
    (await api<{ event: ApiSosEvent }>('POST', `/admin/sos-events/${encodeURIComponent(eventId)}/resolve`, { note })).event,

  /** Escalamientos por espera del cliente en el recojo (10 min). */
  waitEscalations: async (status?: WaitEscalationStatus) =>
    (await api<{ escalations: ApiWaitEscalation[] }>('GET', `/admin/wait-escalations${status ? `?status=${status}` : ''}`)).escalations,
  resolveWaitEscalation: async (escalationId: string, note?: string) =>
    (await api<{ escalation: ApiWaitEscalation }>('POST', `/admin/wait-escalations/${encodeURIComponent(escalationId)}/resolve`, { note })).escalation,

  /** Cambios de destino escalados a soporte (alguna parte rechazó). */
  destinationChanges: async () =>
    (await api<{ requests: ApiDestinationChange[] }>('GET', '/admin/destination-changes')).requests,
  resolveDestinationChange: async (requestId: string, note?: string) =>
    (await api<{ request: ApiDestinationChange }>('POST', `/admin/destination-changes/${encodeURIComponent(requestId)}/resolve`, { note })).request,

  /** Disputas / reclamaciones. */
  disputes: async (status?: DisputeStatusFilter) =>
    (await api<{ disputes: ApiDispute[] }>('GET', `/admin/disputes${status ? `?status=${status}` : ''}`)).disputes,
  disputeInvestigation: async (disputeId: string) =>
    (await api<{ investigation: Record<string, unknown> }>('GET', `/admin/disputes/${encodeURIComponent(disputeId)}/investigation`)).investigation,
  decideDispute: async (disputeId: string, decision: string) =>
    (await api<{ dispute: ApiDispute }>('POST', `/admin/disputes/${encodeURIComponent(disputeId)}/decide`, { decision })).dispute,
  decideDisputeAppeal: async (appealId: string, decision: string) =>
    (await api<{ appeal: ApiDisputeAppeal }>('POST', `/admin/disputes/appeals/${encodeURIComponent(appealId)}/decide`, { decision })).appeal,

  /** Alertas de desvío de ruta. */
  routeDeviations: async () => (await api<{ alerts: ApiRouteDeviationAlert[] }>('GET', '/admin/route-deviations')).alerts,
  acknowledgeRouteDeviation: async (alertId: string, note?: string) =>
    (await api<{ alert: ApiRouteDeviationAlert }>('POST', `/admin/route-deviations/${encodeURIComponent(alertId)}/acknowledge`, { note })).alert,

  // ---- Seguridad del motorizado: denuncias, restricciones, suspensión, expulsión ----
  safetyIncidents: async (status?: IncidentStatus) =>
    (await api<{ incidents: ApiSafetyIncident[] }>('GET', `/driver-safety/admin/incidents${status ? `?status=${status}` : ''}`)).incidents,
  driverIncidents: async (driverId: string) =>
    (await api<{ incidents: ApiSafetyIncident[] }>('GET', `/driver-safety/admin/drivers/${encodeURIComponent(driverId)}/incidents`)).incidents,
  driverRestrictions: async (driverId: string) =>
    (await api<{ restrictions: ApiDriverRestriction[] }>('GET', `/driver-safety/admin/drivers/${encodeURIComponent(driverId)}/restrictions`)).restrictions,
  /** SOS pasajero en TAXI (Fase 2): reportes "me pidió cancelar" y puntos de conducta. */
  pressuredCancelReports: (driverId: string) =>
    api<{ conductPoints: number; reports: { id: string; rideId: string | null; reportedBy: string; createdAt: string }[] }>(
      'GET', `/driver-safety/admin/drivers/${encodeURIComponent(driverId)}/pressured-cancel-reports`
    ),
  decideSafetyIncident: async (incidentId: string, decision: IncidentStatus, note?: string, action?: { type: 'RESTRICTION'; hours: number } | { type: 'SUSPENSION' }) =>
    (await api<{ incident: ApiSafetyIncident }>('POST', `/driver-safety/admin/incidents/${encodeURIComponent(incidentId)}/decide`, { decision, note, action })).incident,
  restrictDriver: async (driverId: string, hours: number, reason: string) =>
    (await api<{ restriction: ApiDriverRestriction }>('POST', `/driver-safety/admin/drivers/${encodeURIComponent(driverId)}/restrict`, { hours, reason })).restriction,
  extendRestriction: async (restrictionId: string, extraHours: number, reason: string) =>
    (await api<{ restriction: ApiDriverRestriction }>('POST', `/driver-safety/admin/restrictions/${encodeURIComponent(restrictionId)}/extend`, { extraHours, reason })).restriction,
  liftRestriction: async (restrictionId: string) =>
    (await api<{ restriction: ApiDriverRestriction }>('POST', `/driver-safety/admin/restrictions/${encodeURIComponent(restrictionId)}/lift`)).restriction,
  suspendDriver: async (driverId: string, reason: string) =>
    api<Record<string, never>>('POST', `/driver-safety/admin/drivers/${encodeURIComponent(driverId)}/suspend`, { reason }),
  liftDriverSuspension: async (driverId: string) =>
    api<Record<string, never>>('POST', `/driver-safety/admin/drivers/${encodeURIComponent(driverId)}/lift-suspension`),
  expelDriver: async (driverId: string, reason: string) =>
    api<Record<string, never>>('POST', `/driver-safety/admin/drivers/${encodeURIComponent(driverId)}/expel`, { reason }),
};

export type DisputeStatusFilter = 'OPEN' | 'DECIDED' | 'APPEALED_SUPERVISOR' | 'APPEALED_ADMIN' | 'CLOSED';

/** Lo que el motorizado ve/hace sobre denuncias en su contra (derecho de respuesta). */
export const DriverSafetyApi = {
  myIncidents: async () => (await api<{ incidents: ApiSafetyIncident[] }>('GET', '/driver-safety/incidents/mine')).incidents,
  respond: async (incidentId: string, response: string) =>
    (await api<{ incident: ApiSafetyIncident }>('POST', `/driver-safety/incidents/${encodeURIComponent(incidentId)}/respond`, { response })).incident,
};

// ---------------------------------------------------------------- Documentos del motorizado
export interface DriverDocumentsInput {
  vehicleCategory?: string;
  vehiclePlate: string;
  vehicleBrand?: string;
  vehicleModel?: string;
  vehicleYear?: string;
  vehicleColor?: string;
  licenseNumber: string;
  licenseExpiry?: string;
  yapePlinPhone?: string;
  licensePhoto?: File | null;
  vehiclePhoto?: File | null;
}

export const DriverDocumentsApi = {
  myProfile: async () => (await api<{ profile: ApiDriverProfile }>('GET', '/driver/profile')).profile,

  submit: async (input: DriverDocumentsInput) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(input)) {
      if (k === 'licensePhoto' || k === 'vehiclePhoto') continue;
      if (v !== undefined && v !== null) form.set(k, String(v));
    }
    if (input.licensePhoto) form.set('licensePhoto', input.licensePhoto);
    if (input.vehiclePhoto) form.set('vehiclePhoto', input.vehiclePhoto);
    return (await apiUpload<{ profile: ApiDriverProfile }>('/driver/profile', form)).profile;
  },

  documentPath: (driverId: string, kind: 'license' | 'vehicle') =>
    `/driver/documents/${encodeURIComponent(driverId)}/${kind}`,
};

// ---------------------------------------------------------------- Checklist TAXI del motorizado (Fase 2A)
export interface TaxiChecklistInput {
  dniNumber: string;
  licenseCategory: string;
  soatExpiry: string;
  technicalReviewExpiry: string;
  tucNumber: string;
  dniPhoto?: File | null;
  soatPhoto?: File | null;
  technicalReviewPhoto?: File | null;
  tucPhoto?: File | null;
  vehicleFrontPhoto?: File | null;
  vehicleSidePhoto?: File | null;
  vehiclePlatePhoto?: File | null;
  facePhoto?: File | null;
}

const TAXI_CHECKLIST_FILE_FIELDS = [
  'dniPhoto', 'soatPhoto', 'technicalReviewPhoto', 'tucPhoto',
  'vehicleFrontPhoto', 'vehicleSidePhoto', 'vehiclePlatePhoto', 'facePhoto',
] as const;

export const TaxiChecklistApi = {
  myChecklist: async () => (await api<{ checklist: ApiTaxiChecklist }>('GET', '/driver/taxi-checklist')).checklist,
  submit: async (input: TaxiChecklistInput) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(input)) {
      if ((TAXI_CHECKLIST_FILE_FIELDS as readonly string[]).includes(k)) continue;
      if (v !== undefined && v !== null) form.set(k, String(v));
    }
    for (const field of TAXI_CHECKLIST_FILE_FIELDS) {
      const file = input[field];
      if (file) form.set(field, file);
    }
    return (await apiUpload<{ checklist: ApiTaxiChecklist }>('/driver/taxi-checklist', form)).checklist;
  },
};

// ---------------------------------------------------------------- Billetera del motorizado
export const WalletApi = {
  me: async () => (await api<{ wallet: ApiWallet }>('GET', '/wallet/me')).wallet,
  movements: async () => (await api<{ movements: ApiWalletMovement[] }>('GET', '/wallet/movements')).movements,
  requestTopup: async (amount: number, operationNumber: string) =>
    (await api<{ topup: ApiTopup }>('POST', '/topups', { amount, operationNumber })).topup,
  myTopups: async () => (await api<{ topups: ApiTopup[] }>('GET', '/topups/mine')).topups,
  culqiConfig: () => api<{ enabled: boolean; publicKey: string | null }>('GET', '/topups/culqi/config'),
  culqiCharge: async (token: string, amount: number, email?: string) =>
    (await api<{ topup: ApiTopup }>('POST', '/topups/culqi/charge', { token, amount, email })).topup,
};

// ---------------------------------------------------------------- Motorizado
export type DriverStatusStep = 'DRIVER_ARRIVING' | 'WAITING_FOR_OTP';

export const DriverApi = {
  presence: (p: { lat: number; lng: number; online: boolean; heading?: number | null; speedKmh?: number | null }) =>
    api<{ status: string }>('POST', '/rides/driver/presence', p),
  offer: async () => (await api<{ offer: ApiOffer | null }>('GET', '/rides/driver/offer')).offer,
  accept: async (assignmentId: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/driver/offers/${encodeURIComponent(assignmentId)}/accept`)).ride,
  reject: (assignmentId: string) =>
    api<Record<string, never>>('POST', `/rides/driver/offers/${encodeURIComponent(assignmentId)}/reject`),
  setStatus: async (rideId: string, status: DriverStatusStep) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/status`, { status })).ride,
  verifyOtp: async (rideId: string, code: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/verify-otp`, { code })).ride,
  verifyDeliveryOtp: async (rideId: string, code: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/verify-delivery-otp`, { code })).ride,
  /** Envío Emprendedor: el motorizado avisa que el cliente final dijo "ya pagué". */
  entrepreneurAnnounce: async (rideId: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/entrepreneur/announce`)).ride,
};

// ---------------------------------------------------------------- Envío Emprendedor
export const EntrepreneurApi = {
  getQr: async () => (await api<{ qr: ApiEntrepreneurQr | null }>('GET', '/entrepreneur/qr')).qr,
  uploadQr: async (provider: QrProvider, photo: File) => {
    const form = new FormData();
    form.set('provider', provider);
    form.set('qr', photo);
    return (await apiUpload<{ qr: ApiEntrepreneurQr }>('/entrepreneur/qr', form)).qr;
  },
  qrFileUrl: (userId: string) => `/entrepreneur/qr/${encodeURIComponent(userId)}/file`,
  /** Solo el emprendedor (pasajero que pidió el envío) confirma, tras ver que le llegó a su Yape/Plin. */
  confirmPayment: async (rideId: string) =>
    (await api<{ ride: ApiRide }>('POST', `/rides/${encodeURIComponent(rideId)}/entrepreneur/confirm`)).ride,
};

// ---------------------------------------------------------------- Ruta ZÉNITH Multipuntos
export const ZenithRouteApi = {
  quote: async (pickup: ApiZenithRouteStopInput, dropoffs: ApiZenithRouteStopInput[]) =>
    (await api<{ quote: ApiZenithRouteQuote }>('POST', '/zenith-route/quote', { pickup, dropoffs })).quote,
  request: async (pickup: ApiZenithRouteStopInput, dropoffs: ApiZenithRouteStopInput[]) =>
    (await api<{ route: ApiZenithRoute }>('POST', '/zenith-route/request', { pickup, dropoffs })).route,
  mine: async () => (await api<{ routes: ApiZenithRoute[] }>('GET', '/zenith-route/mine')).routes,
  get: async (routeId: string) =>
    (await api<{ route: ApiZenithRoute }>('GET', `/zenith-route/${encodeURIComponent(routeId)}`)).route,
  accept: async (routeId: string) =>
    (await api<{ route: ApiZenithRoute }>('POST', `/zenith-route/${encodeURIComponent(routeId)}/accept`)).route,
  reject: (routeId: string) =>
    api<Record<string, never>>('POST', `/zenith-route/${encodeURIComponent(routeId)}/reject`),
  start: async (routeId: string) =>
    (await api<{ route: ApiZenithRoute }>('POST', `/zenith-route/${encodeURIComponent(routeId)}/start`)).route,
  arrive: async (routeId: string, seq: number) =>
    (await api<{ route: ApiZenithRoute }>('POST', `/zenith-route/${encodeURIComponent(routeId)}/stops/${seq}/arrive`)).route,
  delivered: async (routeId: string, seq: number) =>
    (await api<{ route: ApiZenithRoute }>('POST', `/zenith-route/${encodeURIComponent(routeId)}/stops/${seq}/delivered`)).route,
  notDelivered: async (routeId: string, seq: number, evidence: File) => {
    const form = new FormData();
    form.set('evidence', evidence);
    return (await apiUpload<{ route: ApiZenithRoute }>(`/zenith-route/${encodeURIComponent(routeId)}/stops/${seq}/not-delivered`, form)).route;
  },
};

// ---------------------------------------------------------------- Propinas + reputación del cliente
export const TipApi = {
  /** El cliente deja propina al terminar el pedido (junto con la calificación). */
  give: (rideId: string, amount: number, custody: TipCustody) =>
    api<{ tip: ApiTip; reputation: ApiReputation }>('POST', `/tips/rides/${encodeURIComponent(rideId)}/tip`, { amount, custody }),
  /** El motorizado agradece la propina (dispara el aviso al cliente). */
  thank: (tipId: string) => api<Record<string, never>>('POST', `/tips/${encodeURIComponent(tipId)}/thank`),
  reputation: async () => (await api<{ reputation: ApiReputation }>('GET', '/tips/reputation/me')).reputation,
  redeemFreeRide: async () => (await api<{ reputation: ApiReputation }>('POST', '/tips/reputation/redeem-free-ride')).reputation,
  myTips: async () => (await api<{ tips: ApiTip[] }>('GET', '/tips/mine')).tips,
};

// ---------------------------------------------------------------- Recompensas en escalera (motorizados/taxistas)
export const DriverRewardsApi = {
  /** Puntos actuales, siguiente premio, barra de progreso, ciclo actual. */
  me: async () => (await api<{ reward: ApiDriverReward }>('GET', '/driver-rewards/me')).reward,
  /** Canjea el siguiente premio de la escalera (nunca otro, nunca repetido en el mismo ciclo). */
  redeem: (): Promise<{ reward: ApiDriverReward; redemption: ApiDriverRewardRedemption }> =>
    api<{ reward: ApiDriverReward; redemption: ApiDriverRewardRedemption }>('POST', '/driver-rewards/redeem'),
  myRedemptions: async () => (await api<{ redemptions: ApiDriverRewardRedemption[] }>('GET', '/driver-rewards/mine')).redemptions,
};

// ---------------------------------------------------------------- Panel admin: recompensas de conductores
export const AdminDriverRewardsApi = {
  pending: async () => (await api<{ redemptions: (ApiDriverRewardRedemption & { driverName: string | null; driverPhone: string | null })[] }>(
    'GET', '/admin/driver-rewards/pending'
  )).redemptions,
  deliver: (redemptionId: string) =>
    api<{ redemption: ApiDriverRewardRedemption }>('POST', `/admin/driver-rewards/${encodeURIComponent(redemptionId)}/deliver`),
};

// ---------------------------------------------------------------- Direcciones (OpenStreetMap vía servidor)
export const GeoApi = {
  /** alcance 'pais': todo el Perú (destino de un taxi que sale de la ciudad). Sin alcance: solo la ciudad. */
  search: async (q: string, alcance?: 'pais') =>
    (await api<{ results: Place[] }>('GET', `/geo/search?q=${encodeURIComponent(q)}${alcance ? `&alcance=${alcance}` : ''}`)).results,
  reverse: async (lat: number, lng: number) =>
    (await api<{ place: Place }>('GET', `/geo/reverse?lat=${lat}&lng=${lng}`)).place,
  /** Autocompletado Google Places (sin costo dentro de la sesión de sessionToken). */
  /** freeMap: la app muestra el mapa gratis, así que el servidor no debe usar Google (regla de Google). */
  autocomplete: async (q: string, sessionToken: string, freeMap = false) =>
    (await api<{ suggestions: PlaceSuggestion[] }>(
      'GET', `/geo/autocomplete?q=${encodeURIComponent(q)}&sessionToken=${encodeURIComponent(sessionToken)}${freeMap ? '&free=1' : ''}`,
    )).suggestions,
  /** Resuelve coordenadas al elegir una sugerencia; cierra la sesión de Autocomplete (esta sí tiene costo). */
  details: async (placeId: string, sessionToken: string) =>
    (await api<{ place: Place }>(
      'GET', `/geo/details?placeId=${encodeURIComponent(placeId)}&sessionToken=${encodeURIComponent(sessionToken)}`,
    )).place,
  /** Ruta en auto (para dibujar en el mapa y navegar dentro de la app, sin salir a Waze/Google Maps). */
  route: async (origin: GeoPoint, destination: GeoPoint) =>
    (await api<{ route: ApiDrivingRoute }>(
      'GET',
      `/geo/route?originLat=${origin.lat}&originLng=${origin.lng}&destLat=${destination.lat}&destLng=${destination.lng}`,
    )).route,
  /** Polilínea por calles para el mapa del cliente (Google Routes; respaldo Mapbox). */
  routePreview: async (origin: GeoPoint, destination: GeoPoint) =>
    (await api<{ route: ApiRoutePreview }>(
      'GET',
      `/geo/route-preview?originLat=${origin.lat}&originLng=${origin.lng}&destLat=${destination.lat}&destLng=${destination.lng}`,
    )).route,
  /** Key pública del mapa de Google; null = usar el mapa gratis. */
  mapConfig: () => api<{ googleMapsKey: string | null }>('GET', '/geo/map-config'),
};

// ---------------------------------------------------------------- Verificación de identidad (migración 031)
export type IdentityPhotoField = 'dniFront' | 'dniBack' | 'selfieDni' | 'plate';
export const PHOTO_FIELD_BY_KIND: Record<IdentityDocKind, IdentityPhotoField> = {
  DNI_FRONT: 'dniFront',
  DNI_BACK: 'dniBack',
  SELFIE_DNI: 'selfieDni',
  PLATE: 'plate',
};

export const IdentityApi = {
  status: async () => (await api<{ identity: ApiIdentity }>('GET', '/identity/status')).identity,
  /** Cuentas antiguas: código por WhatsApp para verificar el celular. */
  startPhone: (phone: string) => api<{ message: string }>('POST', '/identity/phone/start', { phone }),
  verifyPhone: async (dni: string, phone: string, code: string) =>
    (await api<{ identity: ApiIdentity }>('POST', '/identity/phone/verify', { dni, phone, code })).identity,
  uploadPhotos: async (photos: Partial<Record<IdentityPhotoField, File>>) => {
    const form = new FormData();
    for (const [field, file] of Object.entries(photos)) if (file) form.append(field, file);
    return (await apiUpload<{ identity: ApiIdentity }>('/identity/photos', form)).identity;
  },
  // Solo admin
  adminList: async (status: string) =>
    (await api<{ items: ApiIdentityReviewItem[] }>('GET', `/identity/admin/list?status=${encodeURIComponent(status)}`)).items,
  adminPhotoUrl: (userId: string, kind: IdentityDocKind) =>
    fetchProtectedImageUrl(`/identity/admin/${encodeURIComponent(userId)}/photo/${kind}`),
  adminReview: (userId: string, approve: boolean, reason?: string) =>
    api<Record<string, never>>('POST', `/identity/admin/${encodeURIComponent(userId)}/review`, { approve, reason }),
  adminBan: (userId: string, reason: string) =>
    api<Record<string, never>>('POST', `/identity/admin/${encodeURIComponent(userId)}/ban`, { reason }),
};
