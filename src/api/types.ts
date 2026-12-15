/**
 * ZÉNITH — Tipos que devuelve la API MySQL (espejo de server/services/*).
 * Si cambia el servidor, cambiar aquí también.
 */

export type AppRole = 'passenger' | 'driver';

export interface ApiUser {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  role: AppRole;
  isAdmin: boolean;
  kycStatus: string;
  emergencyContactPhone: string | null;
  /** Migración 031: celular verificado por WhatsApp, estado de la verificación y si ya tiene DNI. */
  phoneVerified: boolean;
  identityStatus: IdentityStatus;
  hasDni: boolean;
}

export type IdentityStatus = 'INCOMPLETE' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
export type IdentityDocKind = 'DNI_FRONT' | 'DNI_BACK' | 'SELFIE_DNI' | 'PLATE';

/** Estado de mi verificación (DNI y celular enmascarados). */
export interface ApiIdentity {
  role: string;
  dniMasked: string | null;
  hasDni: boolean;
  phoneMasked: string | null;
  phoneVerified: boolean;
  requiredDocs: IdentityDocKind[];
  uploadedDocs: IdentityDocKind[];
  status: IdentityStatus;
  rejectionReason: string | null;
  complete: boolean;
}

/** Fila del panel admin de verificaciones (aquí sí van DNI y celular completos). */
export interface ApiIdentityReviewItem {
  userId: string;
  fullName: string;
  role: string;
  dni: string | null;
  phone: string | null;
  phoneVerified: boolean;
  status: IdentityStatus;
  uploadedDocs: IdentityDocKind[];
  submittedAt: string | null;
}

export interface ApiSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: ApiUser;
}

export type ApiRideStatus =
  | 'SEARCHING_DRIVER'
  | 'DRIVER_ASSIGNED'
  | 'DRIVER_ARRIVING'
  | 'WAITING_FOR_OTP'
  | 'IN_PROGRESS'
  | 'ENDED_EARLY'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';

export const ACTIVE_RIDE_STATUSES: ApiRideStatus[] = [
  'SEARCHING_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP', 'IN_PROGRESS',
];

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface ApiRouteStep {
  instruction: string;
  distanceM: number;
  durationS: number;
  maneuverLat: number;
  maneuverLng: number;
}

export interface ApiDrivingRoute {
  distanceM: number;
  durationS: number;
  geometry: [number, number][];
  steps: ApiRouteStep[];
}

/** Polilínea por calles para el mapa del cliente (Google Routes o respaldo Mapbox). */
export interface ApiRoutePreview {
  distanceM: number;
  durationS: number;
  geometry: [number, number][];
  source: 'google' | 'mapbox';
}

/** Qué tan seguro es el punto. EXACT: número o lugar con nombre; APPROX: solo calle o zona; MANUAL: tocó el mapa o GPS. */
export type AddressPrecision = 'EXACT' | 'APPROX' | 'MANUAL';

export interface Place extends GeoPoint {
  address: string;
  /** Lo decide el servidor; viene sellado en precisionToken. */
  precision?: AddressPrecision;
  precisionToken?: string;
  /** Mz/Lt/piso que escribe el cliente (el buscador no lo guarda). */
  detail?: string;
  /** Referencia visual: "rejas marrones, frente a bodega azul". */
  reference?: string;
}

/** Lo que se manda al pedir, por cada punto. */
export interface PointDetailPayload {
  detail?: string;
  reference?: string;
  precisionToken?: string;
}

export interface AddressDetailsPayload {
  origin?: PointDetailPayload;
  destination?: PointDetailPayload;
}

/** Punto de un pedido ya creado: el motorizado ve el detalle y la referencia mientras está activo. */
export interface RidePlace extends Place {
  detail?: string | null;
  reference?: string | null;
  precision?: AddressPrecision | null;
}

/** Sugerencia de autocompletado (sin coordenadas; se resuelven al elegirla con GeoApi.details). */
export interface PlaceSuggestion {
  placeId: string;
  address: string;
}

export interface DeliveryDetails {
  description?: string;
  receptorName?: string;
  receptorPhone?: string;
  notes?: string;
}

export type OrderType = 'DELIVERY' | 'FOOD' | 'TAXI';

export interface FoodOrderItem {
  menuItemId: string;
  name: string;
  price: number;
  quantity: number;
}

export interface FoodOrderDetails {
  restaurantId: string;
  restaurantName: string;
  items: FoodOrderItem[];
  subtotal: number;
  notes?: string;
}

export interface ApiRestaurant {
  id: string;
  ownerUserId: string;
  name: string;
  phone: string | null;
  address: string;
  lat: number;
  lng: number;
  city: string | null;
  photoUrl: string | null;
  isOpen: boolean;
  isActive: boolean;
  createdAt: string;
}

export type DriverReviewStatus = 'PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export type CancellationRequestStatus = 'PENDING' | 'RESOLVED_CONTINUE' | 'RESOLVED_CANCELLED' | 'RESOLVED_OTHER';

export interface ApiCancellationRequest {
  id: string;
  rideId: string;
  requestedBy: string;
  requesterRole: 'SOLICITANTE' | 'MOTORIZADO';
  reason: string | null;
  status: CancellationRequestStatus;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface ApiChatMessage {
  id: string;
  rideId: string;
  senderId: string;
  senderName: string | null;
  senderRole: 'SOLICITANTE' | 'MOTORIZADO' | 'SYSTEM';
  message: string;
  createdAt: string;
}

export interface ApiDashboardSummary {
  ridesToday: number;
  revenueToday: number;
  activeDrivers: number;
  pendingDriverApprovals: number;
  pendingTopups: number;
  openSosEvents: number;
  pendingCancellations: number;
  pendingWaitEscalations: number;
}

export interface ApiRideListItem {
  id: string;
  status: string;
  orderType: string | null;
  passengerName: string | null;
  driverName: string | null;
  protectedPrice: number;
  originAddress: string;
  destinationAddress: string;
  createdAt: string;
}

export interface ApiAppSetting {
  key: string;
  value: string;
  description: string | null;
  updatedAt: string;
}

export interface ApiRestaurantAdmin {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  city: string | null;
  isOpen: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface ApiWalletDebt {
  driverId: string;
  fullName: string;
  phone: string | null;
  cashDebt: number;
  availableBalance: number;
  tipCustodyPending: number;
}

export interface ApiBankMovement {
  id: string;
  source: string;
  amount: number;
  payerName: string;
  operationNumber: string | null;
  status: string;
  confirmedAt: string;
}

export interface ApiCustodyTipDriver {
  driverId: string;
  fullName: string;
  phone: string | null;
  tipCustodyPending: number;
}

export interface ApiAuditLog {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface ApiLiveDriver {
  driverId: string;
  fullName: string;
  phone: string | null;
  status: 'AVAILABLE' | 'BUSY';
  currentRideId: string | null;
  lat: number;
  lng: number;
  heading: number | null;
  speedKmh: number | null;
  city: string | null;
  lastActive: string;
}

export interface ApiChatThread {
  rideId: string;
  status: string;
  passengerName: string | null;
  driverName: string | null;
  messageCount: number;
  lastMessage: string | null;
  lastMessageAt: string | null;
}

export type EmergencyType =
  | 'ACCIDENTE' | 'ROBO_ASALTO' | 'ACOSO' | 'AVERIA_VEHICULO'
  | 'PROBLEMA_CON_CLIENTE' | 'PROBLEMA_CON_MOTORIZADO' | 'OTRO'
  | 'INSEGURIDAD' | 'AMENAZA' | 'EMERGENCIA_PASAJERO' | 'EMERGENCIA_MEDICA';

export interface ApiSosEvent {
  id: string;
  rideId: string | null;
  userId: string;
  userRole: 'SOLICITANTE' | 'MOTORIZADO';
  emergencyType: EmergencyType;
  lat: number;
  lng: number;
  address: string | null;
  comment: string | null;
  resolved: boolean;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface ApiWaitStatus {
  waiting: boolean;
  arrivedAt: string | null;
  waitMinutes: number;
  remainingSeconds: number | null;
  escalated: boolean;
}

export type WaitEscalationStatus = 'PENDING' | 'RESOLVED';

export interface ApiWaitEscalation {
  id: string;
  rideId: string;
  status: WaitEscalationStatus;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface ApiDriverApplication {
  userId: string;
  fullName: string;
  phone: string | null;
  status: DriverReviewStatus;
  isBlocked: boolean;
  vehicle: {
    category: string | null;
    plate: string | null;
    brand: string | null;
    model: string | null;
    year: number | null;
    color: string | null;
  };
  licenseNumber: string | null;
  licenseExpiry: string | null;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  hasLicensePhoto: boolean;
  hasVehiclePhoto: boolean;
  documentsSubmittedAt: string | null;
  rating: number;
}

export interface ApiUserAccount {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  dni: string | null;
  role: 'passenger' | 'driver';
  isBlocked: boolean;
  kycStatus: string;
  rating: number;
  pendingDebt: number;
  createdAt: string;
}

export interface ApiDriverProfile {
  userId: string;
  status: DriverReviewStatus;
  vehicle: {
    category: string | null;
    plate: string | null;
    brand: string | null;
    model: string | null;
    year: number | null;
    color: string | null;
  };
  licenseNumber: string | null;
  licenseExpiry: string | null;
  yapePlinPhone: string | null;
  hasLicensePhoto: boolean;
  hasVehiclePhoto: boolean;
  documentsSubmittedAt: string | null;
  rejectionReason: string | null;
}

export interface ApiMenuItem {
  id: string;
  name: string;
  description: string | null;
  price: number;
  photoUrl: string | null;
  isAvailable: boolean;
  sortOrder: number;
}

export interface ApiRide {
  id: string;
  status: ApiRideStatus;
  passengerId: string;
  passengerName: string | null;
  driverId: string | null;
  driverName: string | null;
  /** Siempre null para el cliente (solo ve nombre y placa del motorizado). */
  driverPhone: string | null;
  driverPlate: string | null;
  /** Aviso tras cancelar: alerta o bloqueo por cancelaciones. */
  cancelWarning?: string | null;
  origin: RidePlace;
  destination: RidePlace;
  driverLocation: GeoPoint | null;
  price: number;
  distanceKm: number | null;
  paymentMethod: string;
  delivery: DeliveryDetails | null;
  orderType: OrderType;
  food: FoodOrderDetails | null;
  restaurantId: string | null;
  createdAt: string;
  acceptedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  rating: number | null;
  feedback: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  cancellationFee: number;
  cancellationFeeReason: 'EN_ROUTE' | 'ARRIVED' | 'NO_SHOW' | null;
  endReason: 'EMERGENCY' | 'FORGOT_ITEM_DECLINED' | 'BREAKDOWN_NO_TRANSFER' | 'DRIVER_MEDICAL_EMERGENCY' | 'PASSENGER_PAYMENT_REFUSAL' | 'PACKAGE_LOST_OR_DAMAGED' | null;
  pausedReason: 'FORGOT_ITEM' | 'BREAKDOWN_TRANSFER' | null;
  forgotItemStatus: 'NONE' | 'PENDING_DRIVER' | 'ACCEPTED' | 'DECLINED';
  extraStopFee: number;
  /** Solo para el cliente, mientras el código de recojo sirve. */
  otpCode?: string;
  deliveryOtpCode?: string;
  isEntrepreneurDelivery: boolean;
  entrepreneurQrPath: string | null;
  entrepreneurQrProvider: string | null;
  entrepreneurPaymentStatus: 'pending' | 'announced' | 'confirmed' | null;
}

export type QrProvider = 'YAPE' | 'PLIN';

export interface ApiEntrepreneurQr {
  provider: QrProvider;
  updatedAt: string;
}

export interface ApiZenithRouteStopInput {
  address: string;
  lat: number;
  lng: number;
}

export interface ApiZenithRouteQuote {
  totalKm: number;
  stopsCount: number;
  basePrice: number;
  extraKmPrice: number;
  extraStopsPrice: number;
  quotedPrice: number;
  commissionRate: number;
  driverNetEstimate: number;
}

export type ApiZenithRouteStatus =
  | 'SEARCHING_DRIVER' | 'OFFERED' | 'DRIVER_ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'NO_DRIVER';

export interface ApiZenithRouteStop {
  seq: number;
  kind: 'PICKUP' | 'DROPOFF' | 'RETURN';
  address: string;
  lat: number;
  lng: number;
  status: 'PENDING' | 'ARRIVED' | 'WAITING' | 'DELIVERED' | 'NOT_DELIVERED';
  waitSeconds: number;
  evidencePhotoPath: string | null;
  deliveredAt: string | null;
}

export type TipCustody = 'DIRECT' | 'CUSTODY';
export type TipLevel = 'BUENO' | 'ESTRELLA' | 'SOLIDARIO';

export interface ApiTipBenefit {
  title: string;
  description: string;
  minLevel: TipLevel;
}

export interface ApiReputation {
  points: number;
  level: TipLevel;
  levelLabel: string;
  freeRideCredits: number;
  nextLevelAt: number | null;
  benefits: ApiTipBenefit[];
}

export interface ApiTip {
  id: string;
  rideId: string;
  passengerId: string;
  driverId: string;
  amount: number;
  custody: TipCustody;
  points: number;
  thanked: boolean;
  createdAt: string;
}

export interface ApiDriverRewardLadderItem {
  level: number;
  name: string;
  threshold: number;
  claimed: boolean;
  claimedAt: string | null;
}

export interface ApiDriverReward {
  points: number;
  nextRewardLevel: number | null;
  nextRewardName: string | null;
  nextRewardThreshold: number | null;
  pointsRemaining: number;
  progressRatio: number;
  canRedeemNext: boolean;
  ladder: ApiDriverRewardLadderItem[];
}

export type ApiDriverRewardRedemptionStatus = 'PENDING' | 'DELIVERED';

export interface ApiDriverRewardRedemption {
  id: string;
  driverId: string;
  level: number;
  rewardName: string;
  pointsAtRedeem: number;
  status: ApiDriverRewardRedemptionStatus;
  redeemedAt: string;
  deliveredAt: string | null;
}

export interface ApiZenithRoute {
  id: string;
  requesterId: string;
  driverId: string | null;
  status: ApiZenithRouteStatus;
  totalKm: number;
  stopsCount: number;
  basePrice: number;
  extraKmPrice: number;
  extraStopsPrice: number;
  waitPrice: number;
  returnPrice: number;
  quotedPrice: number;
  totalPrice: number;
  commissionRate: number;
  driverNet: number;
  currentStopSeq: number;
  offeredDriverId: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  stops: ApiZenithRouteStop[];
}

export interface ApiRideHistoryPage {
  items: ApiRide[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface ApiQuote {
  quoteId: string;
  origin: Place;
  destination: Place;
  distance: number;
  duration: number;
  normalFare: number;
  pressure: number;
  multiplier: number;
  totalFare: number;
  currency: 'PEN';
  pricingVersion: string;
  expiresAt: string;
  pricingSeal: string;
  marketZone: string;
  status: string;
}

export interface ApiOffer {
  assignmentId: string;
  rideId: string;
  expiresInSeconds: number;
  distanceToPickupKm: number;
  price: number;
  origin: Place;
  destination: Place;
  tripDistanceKm: number | null;
  paymentMethod: string;
  passengerReputation: 'BUENO' | 'REGULAR' | 'TIRANO';
  /** Taxi cuyo destino sale de la ciudad: se muestra antes de aceptar. */
  outOfCity?: boolean;
  outOfCityNotice?: string | null;
}

export interface ApiWallet {
  driverId: string;
  cashDebt: number;
  accumulatedCommission: number;
  compensationBalance: number;
  debtLimit: number;
  blocked: boolean;
  freeUntil: string | null;
  isInFreePeriod: boolean;
}

export interface ApiWalletMovement {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  description: string | null;
  rideId: string | null;
  topupId: string | null;
  createdAt: string;
}

export type TopupStatus = 'RECEIPT_SUBMITTED' | 'REJECTED' | 'CREDITED';

export interface ApiTopup {
  id: string;
  driverId: string;
  driverName: string | null;
  driverPhone: string | null;
  requestedAmount: number;
  operationNumber: string | null;
  paymentMethod: 'YAPE_MANUAL' | 'CULQI';
  grossAmount: number | null;
  feeAmount: number | null;
  status: TopupStatus;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  creditedAt: string | null;
  createdAt: string;
}

export type RealtimeEvent =
  | { type: 'offer'; rideId: string; assignmentId: string }
  | { type: 'offer.closed'; assignmentId: string; reason: string }
  | { type: 'ride'; rideId: string; status: string }
  | { type: 'ride.location'; rideId: string; lat: number; lng: number; heading: number | null }
  | { type: 'chat'; rideId: string }
  | { type: 'destination_change'; rideId: string }
  | { type: 'account_status'; status: 'DRIVER_APPROVED' | 'DRIVER_REJECTED' }
  | { type: 'ride.proximity'; rideId: string; leg: 'PICKUP' | 'DESTINATION'; meters: 1000 | 500 | 100 };

// --------------------------------------------- Evidencia fotográfica (Bloque A)
export type EvidenceStage = 'PICKUP' | 'DELIVERY' | 'INCIDENT' | 'CUSTODY' | 'RETURN';
export interface ApiEvidence {
  id: string;
  rideId: string;
  uploadedBy: string;
  stage: EvidenceStage;
  lat: number | null;
  lng: number | null;
  createdAt: string;
}

// --------------------------------------------- Seguridad del motorizado (Bloque B)
export type IncidentCategory = 'CONDUCTA_INAPROPIADA' | 'MANEJO_TEMERARIO' | 'ALTERACION_PEDIDO' | 'AGRESION' | 'FRAUDE' | 'OTRO';
export type IncidentStatus = 'PENDING' | 'UNDER_REVIEW' | 'CONFIRMED' | 'DISMISSED' | 'FALSE_REPORT';
export interface ApiSafetyIncident {
  id: string;
  driverId: string;
  rideId: string | null;
  reportedBy: string;
  reporterRole: 'SOLICITANTE' | 'ADMIN' | 'SYSTEM';
  category: IncidentCategory;
  description: string;
  status: IncidentStatus;
  driverResponse: string | null;
  driverRespondedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}
export interface ApiDriverRestriction {
  id: string;
  driverId: string;
  incidentId: string | null;
  reason: string;
  appliedBy: string;
  startsAt: string;
  endsAt: string;
  extended: boolean;
  liftedAt: string | null;
  active: boolean;
  createdAt: string;
}

// --------------------------------------------- Cambio de destino (Bloque C)
export type DestinationChangeStatus = 'PENDING' | 'APPLIED' | 'REJECTED_ESCALATED' | 'CANCELLED';
export interface ApiDestinationChange {
  id: string;
  rideId: string;
  requestedBy: string;
  requesterRole: 'SOLICITANTE' | 'MOTORIZADO';
  originalDestination: { address: string; lat: number; lng: number };
  newDestination: { address: string; lat: number; lng: number };
  newDistanceKm: number | null;
  newPrice: number | null;
  passengerAccepted: boolean | null;
  driverAccepted: boolean | null;
  status: DestinationChangeStatus;
  createdAt: string;
}

// --------------------------------------------- Disputas y apelaciones (Bloque D)
export type DisputeCategory = 'COBRO' | 'SERVICIO' | 'SEGURIDAD' | 'PRODUCTO' | 'OTRO';
export type DisputeStatus = 'OPEN' | 'DECIDED' | 'APPEALED_SUPERVISOR' | 'APPEALED_ADMIN' | 'CLOSED';
export interface ApiDispute {
  id: string;
  rideId: string;
  filedBy: string;
  filerRole: 'SOLICITANTE' | 'MOTORIZADO';
  category: DisputeCategory;
  description: string;
  proposedAdjustment: number | null;
  status: DisputeStatus;
  decision: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNotifiedAt: string | null;
  createdAt: string;
}
export interface ApiDisputeAppeal {
  id: string;
  disputeId: string;
  level: 'SUPERVISOR' | 'ADMIN_SUPERIOR';
  filedBy: string;
  reason: string;
  status: 'PENDING' | 'DECIDED';
  decision: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

// --------------------------------------------- Tracking / desvío de ruta (Bloque E)
export interface ApiRouteDeviationAlert {
  id: string;
  rideId: string;
  driverId: string;
  deviationKm: number;
  status: 'OPEN' | 'ACKNOWLEDGED';
  note: string | null;
  createdAt: string;
}

// --------------------------------------------- TAXI programado (Fase 2A)
export interface ApiScheduledRide {
  id: string;
  status: 'pending' | 'active' | 'cancelled' | 'no_driver';
  scheduledAt: string;
  maxPrice: number;
  rideId: string | null;
  originAddress: string;
  destAddress: string;
}

// --------------------------------------------- Checklist TAXI del motorizado (Fase 2A)
export interface ApiTaxiChecklist {
  userId: string;
  dniNumber: string | null;
  licenseCategory: string | null;
  soatExpiry: string | null;
  technicalReviewExpiry: string | null;
  tucNumber: string | null;
  hasAllPhotos: boolean;
  complete: boolean;
  submittedAt: string | null;
}

/** Panel admin: error de la app agrupado (sin datos personales). */
export interface ApiClientErrorGroup {
  fingerprint: string;
  kind: string;
  screen: string | null;
  message: string;
  total: number;
  users: number;
  roles: string[];
  versions: string[];
  firstSeen: string;
  lastSeen: string;
}

/** Panel admin: el caso más reciente de un error. */
export interface ApiClientErrorDetail {
  created_at: string;
  kind: string;
  role: string | null;
  app_version: string | null;
  platform: string | null;
  screen: string | null;
  message: string;
  stack: string | null;
}

/** Panel admin: un cambio de estado del viaje. */
export interface ApiRideHistoryEntry {
  at: string;
  fromStatus: string | null;
  toStatus: string;
  actor: 'passenger' | 'driver' | 'admin' | 'system';
  actorId: string | null;
  reason: string | null;
  secondsSincePrevious: number | null;
}
