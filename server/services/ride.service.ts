/**
 * ZÉNITH — PEDIDOS (MySQL)
 *
 * Ciclo de vida:
 *   SEARCHING_DRIVER -> (motorizado acepta oferta) DRIVER_ASSIGNED -> DRIVER_ARRIVING
 *   -> WAITING_FOR_OTP -> (código correcto) IN_PROGRESS -> COMPLETED
 *   En cualquier punto antes de terminar: CANCELLED. Sin aceptación a tiempo: EXPIRED.
 */
import crypto from 'crypto';
import { assertCanOrder } from './identity.service';
import { recordCancellation, applyClientCancelPolicy, applyDriverCancelPolicy } from './cancellation-policy.service';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { recordRideStatus, HistoryActor } from './ride-history.service';
import { verifyQuoteSignature, ServerQuoteResult, getGeodesicDistance, validShadowMultiplier } from './pricing.service';
import { resolveCityFromCoordinates, coverageProblem } from './geo.service';
import { DispatchService } from './dispatch.service';
import { getNumberSetting } from './settings.service';
import { WalletService } from './wallet.service';
import { DriverRewardsService } from './driver-rewards.service';
import { resolvePointDetail, PointDetailInput, AddressPrecision } from './address-precision.service';
import { HttpError } from './http-error';
import { notify, PendingNotice } from '../realtime/bus';

/**
 * Candado GPS: el motorizado no puede marcar "llegué" ni cerrar la entrega si su
 * última ubicación conocida está a más de este radio del punto correspondiente.
 */
const GEOFENCE_RADIUS_KM = 0.15;

const assertWithinGeofence = (
  ride: RowDataPacket,
  point: { lat: number; lng: number },
  errorLabel: string
): void => {
  const driverLat = ride.driver_lat === null || ride.driver_lat === undefined ? null : Number(ride.driver_lat);
  const driverLng = ride.driver_lng === null || ride.driver_lng === undefined ? null : Number(ride.driver_lng);
  if (driverLat === null || driverLng === null || Number.isNaN(driverLat) || Number.isNaN(driverLng)) {
    throw new HttpError(400, `No tenemos tu ubicación GPS. Activa el GPS y espera unos segundos antes de confirmar ${errorLabel}.`);
  }
  const distanceKm = getGeodesicDistance(driverLat, driverLng, point.lat, point.lng);
  if (distanceKm > GEOFENCE_RADIUS_KM) {
    const meters = Math.round(distanceKm * 1000);
    throw new HttpError(400, `Estás a ${meters} m de ${errorLabel}. Acércate a menos de 150 m para confirmar.`);
  }
};

/** Aviso "el pedido cambió" para el cliente y el motorizado asignado. */
const rideNotices = (v: RideView): PendingNotice[] => {
  const ev = { type: 'ride' as const, rideId: v.id, status: v.status };
  const out: PendingNotice[] = [{ userId: v.passengerId, event: ev }];
  if (v.driverId) out.push({ userId: v.driverId, event: ev });
  return out;
};

export type RideStatus =
  | 'SEARCHING_DRIVER' | 'DRIVER_ASSIGNED' | 'DRIVER_ARRIVING' | 'WAITING_FOR_OTP'
  | 'IN_PROGRESS' | 'ENDED_EARLY' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';

/**
 * Cambios que el motorizado puede pedir directamente.
 * IN_PROGRESS -> COMPLETED no está aquí a propósito: solo verifyDeliveryOtp() puede
 * cerrar el pedido, igual que solo verifyOtp() puede pasar de WAITING_FOR_OTP a IN_PROGRESS.
 */
export const DRIVER_TRANSITIONS: Record<string, RideStatus[]> = {
  DRIVER_ASSIGNED: ['DRIVER_ARRIVING'],
  DRIVER_ARRIVING: ['WAITING_FOR_OTP'],
};

const OTP_MAX_ATTEMPTS = 3;

/** Exportado para que el validador de arranque (server/config/env-check.ts) reutilice esta misma lógica. */
export const otpSecret = (): string => {
  const s = process.env.OTP_SECRET;
  if (!s && process.env.NODE_ENV === 'production') throw new Error('OTP_SECRET no configurado.');
  return s || 'ZENITH_DEV_OTP_SECRET';
};

export const hashOtp = (rideId: string, code: string): string =>
  crypto.createHmac('sha256', otpSecret()).update(`${rideId}:${code}`).digest('hex');

/** PIN de entrega: hash con dominio separado del de recojo (misma clave, distinta sal textual). */
export const hashDeliveryOtp = (rideId: string, code: string): string =>
  crypto.createHmac('sha256', otpSecret()).update(`${rideId}:DELIVERY:${code}`).digest('hex');

export interface DeliveryDetails {
  description?: string;
  receptorName?: string;
  receptorPhone?: string;
  notes?: string;
}

/** Ítem de comida tal como quedó fijado al momento del pedido (precio congelado). */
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

export type OrderType = 'DELIVERY' | 'FOOD' | 'TAXI';

export interface RequestRideInput {
  quote: ServerQuoteResult;
  passengerId: string;
  paymentMethod?: string;
  idempotencyKey?: string;
  delivery?: DeliveryDetails;
  orderType?: OrderType;
  restaurantId?: string;
  food?: FoodOrderDetails;
  isEntrepreneurDelivery?: boolean;
  /** Mz/Lt, referencia y sello de precisión de cada punto (apps desde la fase 1 del buscador). */
  addressDetails?: { origin?: PointDetailInput; destination?: PointDetailInput };
}

/** Lo que el motorizado necesita para encontrar la puerta, además del pin. */
export interface RidePoint {
  address: string;
  lat: number;
  lng: number;
  /** Mz/Lt/piso que escribió el cliente. */
  detail?: string | null;
  /** Referencia visual. Solo mientras el pedido está activo. */
  reference?: string | null;
  precision?: AddressPrecision | null;
}

export interface RideView {
  id: string;
  status: RideStatus;
  passengerId: string;
  passengerName: string | null;
  driverId: string | null;
  driverName: string | null;
  /** Siempre null fuera del admin: el cliente solo ve nombre y placa del motorizado (Ley 29733). */
  driverPhone: string | null;
  driverPlate: string | null;
  /** Aviso tras cancelar (alerta o bloqueo por cancelaciones). Solo en la respuesta de cancelar. */
  cancelWarning?: string | null;
  origin: RidePoint;
  destination: RidePoint;
  driverLocation: { lat: number; lng: number } | null;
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
  isEntrepreneurDelivery: boolean;
  entrepreneurQrPath: string | null;
  entrepreneurQrProvider: string | null;
  entrepreneurPaymentStatus: 'pending' | 'announced' | 'confirmed' | null;
}

/** Estados finales: ya no cambian, son los que se listan en el historial. */
const TERMINAL_STATUSES: RideStatus[] = ['COMPLETED', 'CANCELLED', 'EXPIRED', 'ENDED_EARLY'];
const HISTORY_PAGE_SIZE_MAX = 50;

const toNum = (v: unknown): number => Number(v);
const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
const parseJson = <T>(v: unknown): T | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    try { return JSON.parse(v) as T; } catch { return null; }
  }
  return v as T;
};

const PRECISION_VALUES: AddressPrecision[] = ['EXACT', 'APPROX', 'MANUAL'];

/**
 * Punto del pedido con su detalle. La referencia describe la casa del cliente: se deja de
 * mostrar en cuanto el pedido termina (historial), y nunca va en la oferta previa a aceptar.
 */
const toRidePoint = (r: RowDataPacket, prefix: 'origin' | 'destination', terminal: boolean): RidePoint => {
  const precision = PRECISION_VALUES.find((p) => p === r[`${prefix}_precision`]) ?? null;
  return {
    address: String(r[`${prefix}_address`]),
    lat: toNum(r[`${prefix}_lat`]),
    lng: toNum(r[`${prefix}_lng`]),
    detail: r[`${prefix}_detail`] ?? null,
    reference: terminal ? null : (r[`${prefix}_reference`] ?? null),
    precision,
  };
};

export const toRideView = (r: RowDataPacket): RideView => {
  const orderType = (r.order_type === 'FOOD' ? 'FOOD' : r.order_type === 'TAXI' ? 'TAXI' : 'DELIVERY') as OrderType;
  const isFood = orderType === 'FOOD';
  const terminal = TERMINAL_STATUSES.includes(r.status as RideStatus);
  return {
    id: String(r.id),
    status: r.status as RideStatus,
    passengerId: String(r.passenger_id),
    passengerName: r.passenger_name ?? null,
    driverId: r.driver_id ?? null,
    driverName: r.driver_name ?? null,
    driverPhone: null,
    driverPlate: r.driver_plate ?? null,
    origin: toRidePoint(r, 'origin', terminal),
    destination: toRidePoint(r, 'destination', terminal),
    driverLocation: r.driver_lat !== null && r.driver_lat !== undefined ? { lat: toNum(r.driver_lat), lng: toNum(r.driver_lng) } : null,
    price: toNum(r.protected_price),
    distanceKm: r.distance_km !== null ? toNum(r.distance_km) : null,
    paymentMethod: String(r.payment_method),
    delivery: orderType === 'DELIVERY' ? parseJson<DeliveryDetails>(r.package_info) : null,
    orderType,
    food: isFood ? parseJson<FoodOrderDetails>(r.package_info) : null,
    restaurantId: r.restaurant_id ?? null,
    createdAt: toIso(r.created_at) || '',
    acceptedAt: toIso(r.accepted_at),
    startedAt: toIso(r.started_at),
    completedAt: toIso(r.completed_at),
    rating: r.rating !== null && r.rating !== undefined ? toNum(r.rating) : null,
    feedback: r.feedback ?? null,
    cancelledBy: r.cancelled_by ?? null,
    cancelReason: r.cancel_reason ?? null,
    cancellationFee: r.cancellation_fee !== null && r.cancellation_fee !== undefined ? toNum(r.cancellation_fee) : 0,
    cancellationFeeReason: (r.cancellation_fee_reason as RideView['cancellationFeeReason']) ?? null,
    endReason: (r.end_reason as RideView['endReason']) ?? null,
    pausedReason: (r.paused_reason as RideView['pausedReason']) ?? null,
    forgotItemStatus: (r.forgot_item_status as RideView['forgotItemStatus']) ?? 'NONE',
    extraStopFee: r.extra_stop_fee !== null && r.extra_stop_fee !== undefined ? toNum(r.extra_stop_fee) : 0,
    isEntrepreneurDelivery: r.is_entrepreneur_delivery === 1 || r.is_entrepreneur_delivery === true,
    entrepreneurQrPath: r.entrepreneur_qr_path ?? null,
    entrepreneurQrProvider: r.entrepreneur_qr_provider ?? null,
    entrepreneurPaymentStatus: (r.entrepreneur_payment_status as RideView['entrepreneurPaymentStatus']) ?? null,
  };
};

const lockRide = async (conn: PoolConnection, rideId: string): Promise<RowDataPacket> => {
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT *, (otp_expires_at IS NOT NULL AND otp_expires_at <= NOW(3)) AS otp_expired FROM rides WHERE id = ? FOR UPDATE', [rideId]
  );
  if (!rows[0]) throw new HttpError(404, 'Pedido no encontrado.');
  return rows[0];
};

const event = async (
  conn: PoolConnection, rideId: string, actorRole: 'SOLICITANTE' | 'MOTORIZADO' | 'SYSTEM',
  actorId: string, action: string, result = 'OK'
) => {
  await conn.execute(
    'INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)',
    [rideId, actorRole, actorId, action, result]
  );
};

const cleanText = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

export class RideService {
  /** El cliente confirma la cotización firmada y se crea el pedido. */
  static async requestRide(input: RequestRideInput): Promise<{ ride: RideView; otpCode: string; idempotent: boolean }> {
    const { quote } = input;
    if (!quote || typeof quote !== 'object') throw new HttpError(400, 'Falta la cotización.');

    const check = verifyQuoteSignature(quote);
    if (!check.valid) throw new HttpError(400, `Cotización no válida: ${check.reason}. Vuelve a cotizar.`);

    // Candado explícito: una cotización TAXI no puede canjearse como DELIVERY/FOOD ni viceversa.
    // (El HMAC ya ata serviceType a la firma; esto solo da un mensaje claro en vez de un 400 genérico).
    const quoteServiceType = (quote as ServerQuoteResult).serviceType;
    const wantsTaxi = input.orderType === 'TAXI';
    const quoteIsTaxi = quoteServiceType === 'TAXI';
    if (wantsTaxi !== quoteIsTaxi) {
      throw new HttpError(400, 'La cotización no corresponde al tipo de servicio solicitado.');
    }

    const outside = coverageProblem(quoteIsTaxi ? 'TAXI' : 'MOTO', quote.origin.lat, quote.origin.lng, quote.destination.lat, quote.destination.lng);
    if (outside) throw new HttpError(400, outside);

    const paymentMethod = ['cash', 'yape', 'plin'].includes(String(input.paymentMethod)) ? String(input.paymentMethod) : 'cash';
    const idemKey = (cleanText(input.idempotencyKey, 120) || quote.quoteId).slice(0, 120);
    const payloadHash = crypto.createHash('sha256')
      .update(JSON.stringify({ p: input.passengerId, q: quote.quoteId, f: quote.totalFare.toFixed(2) }))
      .digest('hex');

    const orderType: OrderType = input.orderType === 'FOOD' ? 'FOOD' : input.orderType === 'TAXI' ? 'TAXI' : 'DELIVERY';

    const delivery: DeliveryDetails | null = orderType === 'DELIVERY' && input.delivery ? {
      description: cleanText(input.delivery.description, 300),
      receptorName: cleanText(input.delivery.receptorName, 150),
      receptorPhone: cleanText(input.delivery.receptorPhone, 20),
      notes: cleanText(input.delivery.notes, 300),
    } : null;

    if (orderType === 'FOOD' && !input.food) throw new HttpError(400, 'Falta el detalle del pedido de comida.');
    const food: FoodOrderDetails | null = orderType === 'FOOD' && input.food ? input.food : null;
    const packageInfo = orderType === 'FOOD' ? food : delivery;

    const wantsEntrepreneur = orderType === 'DELIVERY' && !!input.isEntrepreneurDelivery;

    // Referencia obligatoria si el punto es dudoso: delivery (recojo y entrega) y comida (entrega).
    // El recojo de comida es el restaurante (punto fijo) y el taxi la guarda solo si el cliente la escribe.
    const originPoint = resolvePointDetail(input.addressDetails?.origin, quote.origin.lat, quote.origin.lng, {
      requireReferenceIfUnsure: orderType === 'DELIVERY',
      pointLabel: 'recojo',
    });
    const destinationPoint = resolvePointDetail(input.addressDetails?.destination, quote.destination.lat, quote.destination.lng, {
      requireReferenceIfUnsure: orderType === 'DELIVERY' || orderType === 'FOOD',
      pointLabel: orderType === 'TAXI' ? 'destino' : 'punto de entrega',
    });

    const searchSeconds = await getNumberSetting('search_timeout_seconds', 300);
    const otpMinutes = await getNumberSetting('pickup_otp_minutes', 60);

    const result = await withTransaction(async (conn) => {
      // Primero se bloquea la fila del cliente: así dos toques seguidos del mismo cliente van en fila
      // (uno espera al otro) y pedidos de clientes distintos no se estorban.
      // Antes se bloqueaba idempotency_keys con FOR UPDATE sobre una clave que aún no existe; eso toma un
      // "candado de hueco" y dos pedidos a la vez se trababan entre sí (ER_LOCK_DEADLOCK -> "Error del servidor").
      const [users] = await conn.query<RowDataPacket[]>(
        'SELECT full_name, phone, is_blocked, blocked_until, pending_debt FROM users WHERE id = ? FOR UPDATE', [input.passengerId]
      );
      const user = users[0];
      if (!user || user.is_blocked) throw new HttpError(403, 'Cuenta no disponible.');

      const [idem] = await conn.query<RowDataPacket[]>(
        'SELECT resource_id, payload_hash FROM idempotency_keys WHERE idem_key = ?', [idemKey]
      );
      if (idem[0]) {
        if (idem[0].payload_hash !== payloadHash) throw new HttpError(409, 'Esta cotización ya se usó para otro pedido.');
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [idem[0].resource_id]);
        if (!rows[0]) throw new HttpError(409, 'Pedido no disponible.');
        return { ride: toRideView(rows[0]), otpCode: String(rows[0].otp_code || ''), idempotent: true };
      }

      // Una cotización sirve para un solo pedido. Si el cliente cancela y vuelve a pedir con la misma
      // cotización (otra clave de reintento), se le pide cotizar de nuevo: el precio no queda congelado.
      const [usedQuote] = await conn.query<RowDataPacket[]>(
        'SELECT id FROM rides WHERE quote_id = ? LIMIT 1', [quote.quoteId]
      );
      if (usedQuote[0]) throw new HttpError(409, 'Esta cotización ya se usó. Vuelve a cotizar.');

      // Un cliente no puede tener dos pedidos activos a la vez.
      const [active] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM rides WHERE passenger_id = ?
         AND status IN ('SEARCHING_DRIVER','DRIVER_ASSIGNED','DRIVER_ARRIVING','WAITING_FOR_OTP','IN_PROGRESS') LIMIT 1`,
        [input.passengerId]
      );
      if (active[0]) throw new HttpError(409, 'Ya tienes un pedido en curso.');

      if (user.blocked_until && new Date(user.blocked_until).getTime() > Date.now()) {
        throw new HttpError(403, 'Tu cuenta está bloqueada temporalmente por cancelaciones repetidas. Intenta más tarde o contacta a soporte.');
      }
      await assertCanOrder(conn, input.passengerId);
      if (Number(user.pending_debt) > 0) {
        throw new HttpError(403, `Tienes una deuda pendiente de S/ ${Number(user.pending_debt).toFixed(2)} por un pedido anterior no pagado. Contacta a soporte para resolverla.`);
      }

      let entrepreneurQrPath: string | null = null;
      let entrepreneurQrProvider: string | null = null;
      if (wantsEntrepreneur) {
        const [qrRows] = await conn.query<RowDataPacket[]>(
          'SELECT provider, qr_path FROM entrepreneur_qr WHERE user_id = ?', [input.passengerId]
        );
        if (!qrRows[0]) throw new HttpError(400, 'Debes subir tu QR de cobro antes de pedir un Envío Emprendedor.');
        entrepreneurQrPath = String(qrRows[0].qr_path);
        entrepreneurQrProvider = String(qrRows[0].provider);
      }

      const rideId = crypto.randomUUID();
      const otpCode = crypto.randomInt(1000, 10000).toString();
      // PIN de entrega: independiente del de recojo (requisito: deben ser diferentes).
      let deliveryOtpCode = crypto.randomInt(1000, 10000).toString();
      while (deliveryOtpCode === otpCode) deliveryOtpCode = crypto.randomInt(1000, 10000).toString();
      const city = quote.marketZone?.city || resolveCityFromCoordinates(quote.origin.lat, quote.origin.lng, quote.origin.address).city;

      await conn.execute(
        `INSERT INTO rides (
           id, passenger_id, passenger_name, passenger_phone, status, order_type, restaurant_id, city,
           origin_address, origin_lat, origin_lng, origin_detail, origin_reference, origin_precision,
           destination_address, destination_lat, destination_lng, destination_detail, destination_reference, destination_precision,
           distance_km, duration_min, protected_price, normal_fare, multiplier, shadow_multiplier, payment_method,
           pricing_seal, pricing_version, quote_id, solicitude_status, package_info,
           otp_code, otp_hash, otp_expires_at, search_expires_at, delivery_otp_code, delivery_otp_hash,
           is_entrepreneur_delivery, entrepreneur_qr_path, entrepreneur_qr_provider, entrepreneur_payment_status)
         VALUES (?, ?, ?, ?, 'SEARCHING_DRIVER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REQUESTED', ?,
                 ?, ?, NOW(3) + INTERVAL ? MINUTE, NOW(3) + INTERVAL ? SECOND, ?, ?,
                 ?, ?, ?, ?)`,
        [
          rideId, input.passengerId, user.full_name, user.phone, orderType, input.restaurantId ?? null, city,
          quote.origin.address.slice(0, 255), quote.origin.lat, quote.origin.lng,
          originPoint.detail, originPoint.reference, originPoint.precision,
          quote.destination.address.slice(0, 255), quote.destination.lat, quote.destination.lng,
          destinationPoint.detail, destinationPoint.reference, destinationPoint.precision,
          quote.distance, quote.duration ?? null, quote.totalFare, quote.normalFare, quote.multiplier,
          orderType === 'TAXI' ? validShadowMultiplier(quote.shadowMultiplier) : null, paymentMethod,
          quote.pricingSeal, quote.pricingVersion, quote.quoteId, packageInfo ? JSON.stringify(packageInfo) : null,
          otpCode, hashOtp(rideId, otpCode), otpMinutes, searchSeconds,
          deliveryOtpCode, hashDeliveryOtp(rideId, deliveryOtpCode),
          wantsEntrepreneur ? 1 : 0, entrepreneurQrPath, entrepreneurQrProvider, wantsEntrepreneur ? 'pending' : null,
        ]
      );
      try {
        await conn.execute(
          `INSERT INTO idempotency_keys (idem_key, user_id, scope, resource_id, payload_hash) VALUES (?, ?, 'RIDE_REQUEST', ?, ?)`,
          [idemKey, input.passengerId, rideId, payloadHash]
        );
      } catch (err) {
        // Otra cuenta ya usó esta misma clave en el mismo instante: se responde 409, no 500.
        if ((err as { code?: string }).code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Esta cotización ya se usó para otro pedido.');
        throw err;
      }
      await event(conn, rideId, 'SOLICITANTE', input.passengerId, 'RIDE_REQUESTED');
      await recordRideStatus(conn, rideId, null, 'SEARCHING_DRIVER', 'passenger', input.passengerId);
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return { ride: toRideView(rows[0]), otpCode, idempotent: false };
    });

    if (!result.idempotent) {
      DispatchService.runDispatchCycle(result.ride.id).catch((err) =>
        console.error('[DISPATCH] No se pudo iniciar despacho:', (err as Error).message)
      );
    }
    return result;
  }

  /** Datos del pedido para cliente o motorizado asignado. */
  static async getRide(rideId: string, userId: string, isAdmin = false): Promise<RideView & { otpCode?: string; deliveryOtpCode?: string }> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
    const r = rows[0];
    if (!r) throw new HttpError(404, 'Pedido no encontrado.');
    const isPassenger = r.passenger_id === userId;
    if (!isPassenger && r.driver_id !== userId && !isAdmin) throw new HttpError(403, 'No tienes acceso a este pedido.');
    const view = toRideView(r);
    if (!isPassenger) return view; // el motorizado nunca ve ningún PIN, de recojo ni de entrega.
    // El código de recojo solo lo ve el cliente, y solo mientras sirve.
    if (!Number(r.otp_verified) && ['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP', 'SEARCHING_DRIVER'].includes(String(r.status))) {
      return { ...view, otpCode: String(r.otp_code || '') };
    }
    // El código de entrega solo se revela al cliente tras confirmarse el recojo, y solo
    // mientras el servicio sigue activo (no se regenera al consultarlo).
    if (!Number(r.delivery_otp_verified) && r.status === 'IN_PROGRESS') {
      return { ...view, deliveryOtpCode: String(r.delivery_otp_code || '') };
    }
    return view;
  }

  /** Pedido activo del usuario (cliente o motorizado), para reanudar la pantalla al abrir la app. */
  static async getActiveRide(userId: string): Promise<RideView | null> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM rides WHERE (passenger_id = ? OR driver_id = ?)
       AND status IN ('SEARCHING_DRIVER','DRIVER_ASSIGNED','DRIVER_ARRIVING','WAITING_FOR_OTP','IN_PROGRESS')
       ORDER BY created_at DESC LIMIT 1`,
      [userId, userId]
    );
    return rows[0] ? toRideView(rows[0]) : null;
  }

  /**
   * Historial de pedidos terminados (entregado, cancelado o vencido) del cliente o del
   * motorizado. Paginado por fecha descendente, igual sirve para delivery que para comida.
   */
  static async getHistory(
    userId: string, page = 1, pageSize = 20
  ): Promise<{ items: RideView[]; page: number; pageSize: number; total: number; hasMore: boolean }> {
    const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
    const safeSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.min(Math.floor(pageSize), HISTORY_PAGE_SIZE_MAX) : 20;
    const offset = (safePage - 1) * safeSize;
    const statusPlaceholders = TERMINAL_STATUSES.map(() => '?').join(',');

    const [countRows] = await getPool().query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM rides WHERE (passenger_id = ? OR driver_id = ?) AND status IN (${statusPlaceholders})`,
      [userId, userId, ...TERMINAL_STATUSES]
    );
    const total = Number(countRows[0]?.n || 0);

    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT * FROM rides WHERE (passenger_id = ? OR driver_id = ?) AND status IN (${statusPlaceholders})
       ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [userId, userId, ...TERMINAL_STATUSES, safeSize, offset]
    );
    return {
      items: rows.map(toRideView),
      page: safePage,
      pageSize: safeSize,
      total,
      hasMore: offset + rows.length < total,
    };
  }

  /** El motorizado acepta la oferta que se le hizo. */
  static async acceptOffer(assignmentId: string, driverId: string): Promise<RideView> {
    const view = await withTransaction(async (conn) => {
      const [pre] = await conn.query<RowDataPacket[]>('SELECT ride_id, driver_id FROM assignments WHERE id = ?', [assignmentId]);
      if (!pre[0] || pre[0].driver_id !== driverId) throw new HttpError(404, 'Oferta no encontrada.');

      // Bloquear primero el pedido y recién después releer la oferta: si el motorizado
      // toca "aceptar" dos veces a la vez, el segundo toque ve el resultado del primero.
      const ride = await lockRide(conn, String(pre[0].ride_id));
      const [asg] = await conn.query<RowDataPacket[]>(
        'SELECT id, status, expires_at > NOW(3) AS alive FROM assignments WHERE id = ? FOR UPDATE', [assignmentId]
      );
      const a = asg[0];
      if (a.status === 'ACCEPTED' && ride.driver_id === driverId) return toRideView(ride); // reintento seguro
      if (a.status !== 'OFFERED' || !Number(a.alive)) throw new HttpError(409, 'La oferta ya venció.');
      if (ride.status !== 'SEARCHING_DRIVER') throw new HttpError(409, 'El pedido ya no está disponible.');

      const [drv] = await conn.query<RowDataPacket[]>(
        `SELECT d.status, u.full_name, u.phone, d.lat, d.lng, p.vehicle_plate FROM drivers_online d JOIN users u ON u.id = d.driver_id
         LEFT JOIN driver_profiles p ON p.user_id = d.driver_id
         WHERE d.driver_id = ? FOR UPDATE`, [driverId]
      );
      const d = drv[0];
      if (!d || d.status !== 'AVAILABLE') throw new HttpError(409, 'Debes estar disponible para aceptar.');
      if (await WalletService.isBlockedByDebt(conn, driverId)) {
        throw new HttpError(403, 'Tienes una deuda de comisión pendiente. Recarga por Yape para seguir recibiendo pedidos.');
      }

      await conn.execute(`UPDATE assignments SET status = 'ACCEPTED', responded_at = NOW(3) WHERE id = ?`, [assignmentId]);
      await conn.execute(
        `UPDATE rides SET status = 'DRIVER_ASSIGNED', solicitude_status = 'ASSIGNED', transit_status = 'TO_PICKUP',
           driver_id = ?, driver_name = ?, driver_phone = ?, driver_plate = ?, driver_lat = ?, driver_lng = ?, accepted_at = NOW(3)
         WHERE id = ?`,
        [driverId, d.full_name, d.phone, d.vehicle_plate ?? null, d.lat, d.lng, ride.id]
      );
      await conn.execute(`UPDATE drivers_online SET status = 'BUSY', current_ride_id = ? WHERE driver_id = ?`, [ride.id, driverId]);
      await conn.execute(
        `INSERT INTO dispatch_logs (ride_id, driver_id, assignment_id, event, details) VALUES (?, ?, ?, 'ASSIGNMENT_ACCEPTED', 'Aceptado por el motorizado')`,
        [ride.id, driverId, assignmentId]
      );
      await event(conn, String(ride.id), 'MOTORIZADO', driverId, 'OFFER_ACCEPTED');
      await recordRideStatus(conn, String(ride.id), String(ride.status), 'DRIVER_ASSIGNED', 'driver', driverId);
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [ride.id]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }

  /** El motorizado rechaza: se ofrece al siguiente al instante. */
  static async rejectOffer(assignmentId: string, driverId: string): Promise<void> {
    const rideId = await withTransaction(async (conn) => {
      const [asg] = await conn.query<RowDataPacket[]>('SELECT ride_id, driver_id, status FROM assignments WHERE id = ? FOR UPDATE', [assignmentId]);
      const a = asg[0];
      if (!a || a.driver_id !== driverId) throw new HttpError(404, 'Oferta no encontrada.');
      if (a.status !== 'OFFERED') return String(a.ride_id);
      await conn.execute(`UPDATE assignments SET status = 'REJECTED', responded_at = NOW(3) WHERE id = ?`, [assignmentId]);
      await conn.execute(
        `INSERT INTO dispatch_logs (ride_id, driver_id, assignment_id, event, details) VALUES (?, ?, ?, 'ASSIGNMENT_REJECTED', 'Rechazado por el motorizado')`,
        [a.ride_id, driverId, assignmentId]
      );
      return String(a.ride_id);
    });
    await DispatchService.runDispatchCycle(rideId);
  }

  /** Avance del motorizado: en camino -> llegué (pide código) -> entregado. */
  static async updateStatus(rideId: string, driverId: string, next: string): Promise<RideView> {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      const allowed = DRIVER_TRANSITIONS[String(ride.status)] || [];
      if (!allowed.includes(next as RideStatus)) {
        throw new HttpError(400, next === 'IN_PROGRESS'
          ? 'Para iniciar el viaje debes ingresar el código del cliente.'
          : `No se puede pasar de ${ride.status} a ${next}.`);
      }
      if (next === 'WAITING_FOR_OTP') {
        assertWithinGeofence(ride, { lat: Number(ride.origin_lat), lng: Number(ride.origin_lng) }, 'el punto de recojo');
      }
      const extra: Record<string, string> = {
        DRIVER_ARRIVING: ", transit_status = 'TO_PICKUP'",
        WAITING_FOR_OTP: ", transit_status = 'AT_PICKUP', pickup_arrived_at = NOW(3)",
      };
      await conn.execute(`UPDATE rides SET status = ?${extra[next] || ''} WHERE id = ?`, [next, rideId]);
      await event(conn, rideId, 'MOTORIZADO', driverId, `STATUS_${next}`);
      await recordRideStatus(conn, rideId, String(ride.status), next, 'driver', driverId);
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }

  /** El motorizado ingresa el código que le dicta el cliente. 3 intentos. */
  static async verifyOtp(rideId: string, driverId: string, code: unknown): Promise<RideView> {
    const outcome = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.status !== 'WAITING_FOR_OTP') throw new HttpError(400, 'Primero marca que llegaste al punto de recojo.');
      if (Number(ride.otp_attempts) >= OTP_MAX_ATTEMPTS) throw new HttpError(429, 'Código bloqueado por intentos. Contacta a soporte.');
      if (Number(ride.otp_expired)) throw new HttpError(400, 'El código venció. Contacta a soporte.');

      const given = typeof code === 'string' ? code.trim() : '';
      const ok = /^\d{4}$/.test(given) &&
        crypto.timingSafeEqual(Buffer.from(hashOtp(rideId, given), 'hex'), Buffer.from(String(ride.otp_hash), 'hex'));
      if (!ok) {
        await conn.execute('UPDATE rides SET otp_attempts = otp_attempts + 1 WHERE id = ?', [rideId]);
        await event(conn, rideId, 'MOTORIZADO', driverId, 'OTP_CHECK', 'WRONG');
        return { ok: false as const, left: OTP_MAX_ATTEMPTS - Number(ride.otp_attempts) - 1 };
      }
      await conn.execute(
        `UPDATE rides SET status = 'IN_PROGRESS', otp_verified = 1, transit_status = 'IN_TRANSIT',
           solicitude_status = 'ACTIVE', started_at = NOW(3), driver_started_trip_at = NOW(3) WHERE id = ?`, [rideId]
      );
      await event(conn, rideId, 'MOTORIZADO', driverId, 'OTP_CHECK', 'OK');
      await recordRideStatus(conn, rideId, String(ride.status), 'IN_PROGRESS', 'driver', driverId, 'PICKUP_CODE_OK');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return { ok: true as const, ride: toRideView(rows[0]) };
    });
    // El intento fallido se guarda (fuera del rollback) y luego se informa.
    if (!outcome.ok) throw new HttpError(400, `Código incorrecto. Te quedan ${Math.max(0, outcome.left)} intentos.`);
    notify(rideNotices(outcome.ride));
    return outcome.ride;
  }

  /**
   * El motorizado ingresa el código que le dicta el CLIENTE al momento de la entrega.
   * Es el único camino que puede cerrar el pedido (ver DRIVER_TRANSITIONS). 3 intentos,
   * independientes del PIN de recojo.
   */
  static async verifyDeliveryOtp(rideId: string, driverId: string, code: unknown): Promise<RideView> {
    const outcome = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.status === 'COMPLETED') throw new HttpError(400, 'Este pedido ya fue entregado.');
      if (ride.status !== 'IN_PROGRESS') throw new HttpError(400, 'Primero debes iniciar el viaje con el código de recojo.');
      if (ride.is_entrepreneur_delivery === 1 && ride.entrepreneur_payment_status !== 'confirmed') {
        throw new HttpError(400, 'Falta la confirmación de pago del emprendedor antes de entregar.');
      }
      if (Number(ride.delivery_otp_attempts) >= OTP_MAX_ATTEMPTS) {
        throw new HttpError(429, 'Código de entrega bloqueado por intentos. Contacta a soporte.');
      }
      assertWithinGeofence(ride, { lat: Number(ride.destination_lat), lng: Number(ride.destination_lng) }, 'el destino');

      const given = typeof code === 'string' ? code.trim() : '';
      const ok = /^\d{4}$/.test(given) &&
        crypto.timingSafeEqual(Buffer.from(hashDeliveryOtp(rideId, given), 'hex'), Buffer.from(String(ride.delivery_otp_hash), 'hex'));
      if (!ok) {
        await conn.execute('UPDATE rides SET delivery_otp_attempts = delivery_otp_attempts + 1 WHERE id = ?', [rideId]);
        await event(conn, rideId, 'MOTORIZADO', driverId, 'DELIVERY_OTP_CHECK', 'WRONG');
        return { ok: false as const, left: OTP_MAX_ATTEMPTS - Number(ride.delivery_otp_attempts) - 1 };
      }
      await conn.execute(
        `UPDATE rides SET status = 'COMPLETED', delivery_otp_verified = 1, delivery_status = 'DELIVERED_OTP',
           transit_status = 'AT_DESTINATION', solicitude_status = 'COMPLETED',
           destination_arrived_at = NOW(3), completed_at = NOW(3) WHERE id = ?`, [rideId]
      );
      await recordRideStatus(conn, rideId, String(ride.status), 'COMPLETED', 'driver', driverId, 'DELIVERY_CODE_OK');
      await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [driverId]);
      // + extra_stop_fee: parada extra por "me olvidé algo" aceptada (Fase 2 SOS pasajero, solo TAXI).
      // En un traspaso por avería, el primer tramo ya se le cobró al motorizado anterior.
      await WalletService.chargeRideCommission(
        conn, rideId, driverId, RideService.currentDriverShare(ride, Number(ride.protected_price) + Number(ride.extra_stop_fee || 0)), String(ride.order_type)
      );
      await DriverRewardsService.recordRideCompleted(conn, driverId, rideId);
      await event(conn, rideId, 'MOTORIZADO', driverId, 'DELIVERY_OTP_CHECK', 'OK');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return { ok: true as const, ride: toRideView(rows[0]) };
    });
    if (!outcome.ok) throw new HttpError(400, `Código incorrecto. Te quedan ${Math.max(0, outcome.left)} intentos.`);
    notify(rideNotices(outcome.ride));
    return outcome.ride;
  }

  /**
   * El cliente califica al motorizado (1 a 5 estrellas) tras un pedido entregado.
   * Una sola vez por pedido; recalcula el promedio del motorizado al vuelo.
   */
  static async rateRide(rideId: string, passengerId: string, rating: unknown, feedback?: unknown): Promise<RideView> {
    const stars = Number(rating);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
      throw new HttpError(400, 'La calificación debe ser un número entero de 1 a 5.');
    }
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.passenger_id !== passengerId) throw new HttpError(403, 'Solo el cliente puede calificar este pedido.');
      if (ride.status !== 'COMPLETED') throw new HttpError(400, 'Solo se puede calificar un pedido ya entregado.');
      if (ride.rating !== null) throw new HttpError(409, 'Ya calificaste este pedido.');
      if (!ride.driver_id) throw new HttpError(400, 'Este pedido no tiene motorizado asociado.');

      await conn.execute('UPDATE rides SET rating = ?, feedback = ? WHERE id = ?', [stars, cleanText(feedback, 500) ?? null, rideId]);

      const [avg] = await conn.query<RowDataPacket[]>(
        'SELECT ROUND(AVG(rating), 2) AS avg_rating FROM rides WHERE driver_id = ? AND rating IS NOT NULL', [ride.driver_id]
      );
      const newAverage = Number(avg[0]?.avg_rating ?? stars);
      await conn.execute('UPDATE driver_profiles SET rating = ? WHERE user_id = ?', [newAverage, ride.driver_id]);
      await conn.execute('UPDATE users SET rating = ? WHERE id = ?', [newAverage, ride.driver_id]);
      if (stars === 5) await DriverRewardsService.recordFiveStarRating(conn, String(ride.driver_id), rideId);

      await event(conn, rideId, 'SOLICITANTE', passengerId, 'RIDE_RATED');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }

  /**
   * Penalidad al cliente por cancelar tarde (migración 027). Primeros `cancel_grace_seconds`
   * desde que pidió: gratis. Si todavía no hay motorizado asignado: gratis (nadie gastó nada).
   * Con motorizado en camino: `cancel_fee_en_route`. Con motorizado ya esperando: `cancel_fee_arrived`.
   * 100% de ese monto se acredita al motorizado (ver WalletService.compensateDriver), Zénith no cobra comisión sobre él.
   */
  private static async computeClientCancellationFee(
    ride: RowDataPacket
  ): Promise<{ fee: number; reason: 'GRACE' | 'EN_ROUTE' | 'ARRIVED' }> {
    const graceSeconds = await getNumberSetting('cancel_grace_seconds', 30);
    const elapsedSeconds = (Date.now() - new Date(ride.created_at).getTime()) / 1000;
    if (elapsedSeconds <= graceSeconds || !ride.driver_id) return { fee: 0, reason: 'GRACE' };
    if (ride.status === 'WAITING_FOR_OTP') {
      return { fee: await getNumberSetting('cancel_fee_arrived', 5), reason: 'ARRIVED' };
    }
    if (ride.status === 'DRIVER_ASSIGNED' || ride.status === 'DRIVER_ARRIVING') {
      return { fee: await getNumberSetting('cancel_fee_en_route', 3), reason: 'EN_ROUTE' };
    }
    return { fee: 0, reason: 'GRACE' };
  }

  /** Cancelar: el cliente o el motorizado asignado, antes de que termine. */
  static async cancelRide(rideId: string, userId: string, reason?: string): Promise<RideView> {
    const offerClosed: PendingNotice[] = [];
    let cancelWarning: string | null = null;
    const view = await withTransaction(async (conn) => {
      offerClosed.length = 0;
      cancelWarning = null;
      const ride = await lockRide(conn, rideId);
      const isPassenger = ride.passenger_id === userId;
      const isDriver = ride.driver_id === userId;
      if (!isPassenger && !isDriver) throw new HttpError(403, 'No puedes cancelar este pedido.');
      if (['COMPLETED', 'CANCELLED', 'EXPIRED', 'ENDED_EARLY'].includes(String(ride.status))) throw new HttpError(400, 'El pedido ya terminó.');
      if (ride.status === 'IN_PROGRESS') throw new HttpError(400, 'El pedido ya está en camino; contacta a soporte.');

      let fee = 0;
      let feeReason: 'GRACE' | 'EN_ROUTE' | 'ARRIVED' = 'GRACE';
      if (isPassenger) ({ fee, reason: feeReason } = await RideService.computeClientCancellationFee(ride));

      await conn.execute(
        `UPDATE rides SET status = 'CANCELLED', solicitude_status = 'CANCELLED', cancelled_by = ?, cancel_reason = ?,
           cancelled_at = NOW(3), cancellation_fee = ?, cancellation_fee_reason = ? WHERE id = ?`,
        [userId, cleanText(reason, 255) ?? null, fee, fee > 0 ? feeReason : null, rideId]
      );
      // El motivo escrito por la persona no va al historial (puede traer datos personales): solo un código.
      await recordRideStatus(conn, rideId, String(ride.status), 'CANCELLED', isPassenger ? 'passenger' : 'driver', userId,
        isPassenger ? (fee > 0 ? `PASSENGER_CANCEL_${feeReason}` : 'PASSENGER_CANCEL') : 'DRIVER_CANCEL');
      const [openOffers] = await conn.query<RowDataPacket[]>(`SELECT id, driver_id FROM assignments WHERE ride_id = ? AND status = 'OFFERED'`, [rideId]);
      for (const o of openOffers) {
        offerClosed.push({ userId: String(o.driver_id), event: { type: 'offer.closed', assignmentId: String(o.id), reason: 'CANCELLED' } });
      }
      await conn.execute(`UPDATE assignments SET status = 'CANCELLED', responded_at = NOW(3) WHERE ride_id = ? AND status = 'OFFERED'`, [rideId]);
      if (ride.driver_id) {
        await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [ride.driver_id]);
      }
      if (isDriver) await DriverRewardsService.recordDriverCancellation(conn, userId, rideId);
      if (fee > 0 && ride.driver_id) {
        const label = feeReason === 'ARRIVED' ? 'ya había llegado a esperarte' : 'ya iba en camino';
        await WalletService.compensateDriver(
          conn, String(ride.driver_id), rideId, fee, `Compensación por cancelación del cliente (${label}), pedido #${rideId.slice(0, 8)}`
        );
        await conn.execute(
          `INSERT INTO client_cancellation_log (id, passenger_id, ride_id, fee, reason) VALUES (?, ?, ?, ?, ?)`,
          [crypto.randomUUID(), userId, rideId, fee, feeReason]
        );
      }
      // Migración 031: TODA cancelación queda registrada y cuenta para las reglas (con o sin penalidad).
      await recordCancellation(conn, {
        rideId, userId, actor: isPassenger ? 'SOLICITANTE' : 'MOTORIZADO',
        statusBefore: String(ride.status), reason: cleanText(reason, 255) ?? null, fee,
      });
      cancelWarning = isPassenger
        ? await applyClientCancelPolicy(conn, userId)
        : await applyDriverCancelPolicy(conn, userId);
      await event(conn, rideId, isPassenger ? 'SOLICITANTE' : 'MOTORIZADO', userId, 'RIDE_CANCELLED');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify([...rideNotices(view), ...offerClosed]);
    return { ...view, cancelWarning };
  }

  /**
   * El motorizado marca que, tras esperar lo suficiente en el punto de recojo, el cliente
   * no salió. Cuenta como cancelación del cliente (tarifa `cancel_fee_arrived`, 100% para
   * el motorizado) y exige que ya haya subido al menos una foto de evidencia del lugar.
   */
  static async reportNoShow(rideId: string, driverId: string): Promise<RideView> {
    const offerClosed: PendingNotice[] = [];
    const view = await withTransaction(async (conn) => {
      offerClosed.length = 0;
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.status !== 'WAITING_FOR_OTP') throw new HttpError(400, 'Solo puedes marcar esto cuando ya llegaste al punto de recojo.');
      if (!ride.pickup_arrived_at) throw new HttpError(400, 'No se registró tu hora de llegada. Contacta a soporte.');

      const waitMinutes = await getNumberSetting('no_show_wait_minutes', 5);
      const waitedMinutes = (Date.now() - new Date(ride.pickup_arrived_at).getTime()) / 60_000;
      if (waitedMinutes < waitMinutes) {
        throw new HttpError(400, `Debes esperar al menos ${waitMinutes} minutos antes de marcar "Cliente no salió".`);
      }
      const [evid] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM ride_evidence WHERE ride_id = ? AND uploaded_by = ? AND stage = 'INCIDENT' LIMIT 1`, [rideId, driverId]
      );
      if (!evid[0]) throw new HttpError(400, 'Sube primero una foto de evidencia del lugar (categoría "Incidente").');

      const fee = await getNumberSetting('cancel_fee_arrived', 5);
      await conn.execute(
        `UPDATE rides SET status = 'CANCELLED', solicitude_status = 'CANCELLED', cancelled_by = ?, cancel_reason = 'Cliente no salió',
           cancelled_at = NOW(3), cancellation_fee = ?, cancellation_fee_reason = 'NO_SHOW' WHERE id = ?`,
        [driverId, fee, rideId]
      );
      await recordRideStatus(conn, rideId, String(ride.status), 'CANCELLED', 'driver', driverId, 'NO_SHOW');
      await conn.execute(`UPDATE drivers_online SET status = 'AVAILABLE', current_ride_id = NULL WHERE driver_id = ?`, [driverId]);
      await WalletService.compensateDriver(
        conn, driverId, rideId, fee, `Compensación: cliente no salió a recoger, pedido #${rideId.slice(0, 8)}`
      );
      await conn.execute(
        `INSERT INTO client_cancellation_log (id, passenger_id, ride_id, fee, reason) VALUES (?, ?, ?, ?, 'NO_SHOW')`,
        [crypto.randomUUID(), ride.passenger_id, rideId, fee]
      );
      // Cuenta como cancelación del cliente (migración 031).
      await recordCancellation(conn, {
        rideId, userId: String(ride.passenger_id), actor: 'SOLICITANTE',
        statusBefore: String(ride.status), reason: 'Cliente no salió (marcado por el motorizado)', fee,
      });
      await applyClientCancelPolicy(conn, String(ride.passenger_id));
      await event(conn, rideId, 'MOTORIZADO', driverId, 'RIDE_CANCELLED', 'NO_SHOW');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify([...rideNotices(view), ...offerClosed]);
    return view;
  }

  /**
   * Termina un viaje TAXI en curso ANTES de llegar al destino (emergencia del
   * pasajero, o "me olvidé algo" cuando el conductor no acepta regresar).
   * Cobra tarifa prorrateada por la distancia realmente recorrida (origen -> última
   * posición GPS conocida del conductor), nunca más que la tarifa protegida completa,
   * con piso en la tarifa mínima de taxi. Deja al conductor disponible de inmediato.
   */
  /**
   * Calcula la tarifa prorrateada hasta la última posición GPS conocida del
   * conductor. `transfer_base_km` suma los km ya recorridos en un trasbordo
   * previo (si lo hubo), para que el prorrateo siga sumando sobre el trayecto
   * COMPLETO del pasajero y no solo sobre el tramo del conductor actual.
   */
  private static proratedFareSoFar(ride: RowDataPacket): { fraction: number; totalKm: number; baseKm: number } {
    const totalKm = ride.distance_km !== null ? Number(ride.distance_km) : 0;
    const driverLat = ride.driver_lat === null || ride.driver_lat === undefined ? null : Number(ride.driver_lat);
    const driverLng = ride.driver_lng === null || ride.driver_lng === undefined ? null : Number(ride.driver_lng);
    const legKm = driverLat !== null && driverLng !== null
      ? getGeodesicDistance(Number(ride.origin_lat), Number(ride.origin_lng), driverLat, driverLng)
      : 0;
    const baseKm = Number(ride.transfer_base_km || 0) + legKm;
    const fraction = totalKm > 0 ? Math.min(1, Math.max(0, baseKm / totalKm)) : 0;
    return { fraction, totalKm, baseKm };
  }

  /** Lo que le corresponde al motorizado actual: en un traspaso, sin el tramo ya cobrado al anterior. */
  private static currentDriverShare(ride: RowDataPacket, gross: number): number {
    const leg1 = ride.transfer_leg1_driver_id && String(ride.transfer_leg1_driver_id) !== String(ride.driver_id)
      ? Number(ride.transfer_leg1_fare || 0) : 0;
    return Math.max(0, Number((gross - leg1).toFixed(2)));
  }

  private static async endRideEarly(
    conn: PoolConnection, ride: RowDataPacket,
    reason: 'EMERGENCY' | 'FORGOT_ITEM_DECLINED' | 'BREAKDOWN_NO_TRANSFER' | 'DRIVER_MEDICAL_EMERGENCY' | 'PASSENGER_PAYMENT_REFUSAL' | 'PACKAGE_LOST_OR_DAMAGED',
    opts: { skipDriverPayout?: boolean; zeroPrice?: boolean; actor?: { role: HistoryActor; id: string | null } } = {}
  ): Promise<number> {
    const rideId = String(ride.id);
    const driverId = ride.driver_id ? String(ride.driver_id) : null;
    let proratedFare = 0;
    // zeroPrice: pérdida total (paquete robado/dañado) — no se prorratea nada, el
    // pedido no genera cobro ni compensación, queda en S/ 0.00 a la espera de que
    // soporte lo revise con el emprendedor.
    if (!opts.zeroPrice) {
      const { fraction } = RideService.proratedFareSoFar(ride);
      // Piso del cobro prorrateado: el taxi usa su mínimo (taxi_min); delivery y comida conservan
      // su piso de S/ 6.00 de siempre, para que el mínimo del taxi no cambie el delivery.
      const floor = String(ride.order_type) === 'TAXI' ? await getNumberSetting('taxi_min', 5.00) : 6.00;
      const protectedPrice = Number(ride.protected_price) + Number(ride.extra_stop_fee || 0);
      proratedFare = Math.min(protectedPrice, Math.max(floor, Number((protectedPrice * fraction).toFixed(2))));
    }

    await conn.execute(
      `UPDATE rides SET status = 'ENDED_EARLY', end_reason = ?, paused_at = NULL, paused_reason = NULL,
         protected_price = ?, solicitude_status = 'COMPLETED', completed_at = NOW(3) WHERE id = ?`,
      [reason, proratedFare, rideId]
    );
    await recordRideStatus(conn, rideId, String(ride.status), 'ENDED_EARLY',
      opts.actor?.role ?? 'system', opts.actor?.id ?? null, reason);
    if (driverId) {
      // Tras un robo/accidente con el paquete o una emergencia médica del motorizado, queda
      // desconectado: no debe caerle otro pedido al instante. Se vuelve a conectar él mismo.
      const goOffline = reason === 'DRIVER_MEDICAL_EMERGENCY' || reason === 'PACKAGE_LOST_OR_DAMAGED';
      await conn.execute(`UPDATE drivers_online SET status = ?, current_ride_id = NULL WHERE driver_id = ?`, [goOffline ? 'OFFLINE' : 'AVAILABLE', driverId]);
      if (goOffline) await conn.execute('UPDATE driver_profiles SET availability = 0 WHERE user_id = ?', [driverId]);
      // En "pasajero no quiere pagar" el conductor cobra igual: la deuda queda del
      // lado del pasajero (pending_debt), nunca se le descuenta al conductor.
      if (!opts.skipDriverPayout && !opts.zeroPrice) {
        await WalletService.chargeRideCommission(conn, rideId, driverId, RideService.currentDriverShare(ride, proratedFare), String(ride.order_type));
      }
    }
    return proratedFare;
  }

  /**
   * El pasajero (TAXI, viaje en curso) declara una emergencia personal: el viaje
   * termina donde esté el conductor ahora mismo, se cobra solo lo recorrido y
   * queda registrado como evento de emergencia para que soporte lo vea.
   */
  static async passengerEmergencyEnd(rideId: string, passengerId: string, comment: unknown): Promise<RideView> {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.passenger_id !== passengerId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (String(ride.order_type) !== 'TAXI') throw new HttpError(400, 'Esta opción es solo para viajes TAXI.');
      if (ride.status !== 'IN_PROGRESS') throw new HttpError(400, 'Solo puedes hacer esto con el viaje en curso.');

      await RideService.endRideEarly(conn, ride, 'EMERGENCY', { actor: { role: 'passenger', id: passengerId } });
      await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, comment)
         VALUES (?, ?, 'SOLICITANTE', 'EMERGENCIA_PASAJERO', ?, ?, ?)`,
        [rideId, passengerId, Number(ride.origin_lat), Number(ride.origin_lng), cleanText(comment, 500) ?? null]
      );
      await event(conn, rideId, 'SOLICITANTE', passengerId, 'RIDE_ENDED_EMERGENCY');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }

  /**
   * El pasajero (TAXI, viaje en curso) pide regresar porque se le olvidó algo.
   * No cancela nada todavía: solo pausa el viaje y avisa al conductor por el chat
   * (el mensaje mismo lo manda el route handler, reusando chat.service.ts).
   */
  static async requestForgotItem(rideId: string, passengerId: string): Promise<RideView> {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.passenger_id !== passengerId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (String(ride.order_type) !== 'TAXI') throw new HttpError(400, 'Esta opción es solo para viajes TAXI.');
      if (ride.status !== 'IN_PROGRESS') throw new HttpError(400, 'Solo puedes hacer esto con el viaje en curso.');
      if (ride.forgot_item_status === 'PENDING_DRIVER') throw new HttpError(409, 'Ya le avisamos al conductor, espera su respuesta.');

      await conn.execute(
        `UPDATE rides SET paused_at = NOW(3), paused_reason = 'FORGOT_ITEM', forgot_item_status = 'PENDING_DRIVER' WHERE id = ?`,
        [rideId]
      );
      await event(conn, rideId, 'SOLICITANTE', passengerId, 'FORGOT_ITEM_REQUESTED');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }

  /** El conductor acepta (regresa, +S/1.00 de parada extra) o rechaza (soporte cierra el viaje donde está, cobrando solo lo recorrido). */
  static async respondForgotItem(rideId: string, driverId: string, accept: unknown): Promise<RideView> {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.forgot_item_status !== 'PENDING_DRIVER') throw new HttpError(400, 'No hay ninguna solicitud de "olvidé algo" pendiente.');

      if (accept === true) {
        await conn.execute(
          `UPDATE rides SET forgot_item_status = 'ACCEPTED', paused_at = NULL, paused_reason = NULL,
             extra_stop_fee = extra_stop_fee + 1.00 WHERE id = ?`,
          [rideId]
        );
        await event(conn, rideId, 'MOTORIZADO', driverId, 'FORGOT_ITEM_ACCEPTED');
      } else {
        await conn.execute(`UPDATE rides SET forgot_item_status = 'DECLINED' WHERE id = ?`, [rideId]);
        await RideService.endRideEarly(conn, ride, 'FORGOT_ITEM_DECLINED', { actor: { role: 'driver', id: driverId } });
        await event(conn, rideId, 'MOTORIZADO', driverId, 'FORGOT_ITEM_DECLINED');
      }
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }

  /**
   * El pasajero reporta que el conductor le pidió cancelar el pedido (para esquivar
   * la comisión, como en InDrive). -20 puntos de conducta al conductor; a la 2da vez,
   * restricción de 48h (reutiliza driver_profiles.suspended_until, ya filtrado por
   * dispatch.service.ts). Queda en un log inmutable, nunca se edita ni se borra.
   */
  static async reportPressuredCancel(rideId: string, passengerId: string): Promise<{ reportCount: number; suspended: boolean }> {
    return withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (ride.passenger_id !== passengerId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (!ride.driver_id) throw new HttpError(400, 'Este pedido no tiene conductor asignado.');
      const driverId = String(ride.driver_id);
      const [dup] = await conn.query<RowDataPacket[]>(
        `SELECT 1 FROM driver_pressured_cancel_reports WHERE ride_id = ? AND reported_by = ? LIMIT 1`, [rideId, passengerId]
      );
      if (dup[0]) throw new HttpError(409, 'Ya reportaste esto en este viaje.');

      await conn.execute(
        `INSERT INTO driver_pressured_cancel_reports (id, driver_id, ride_id, reported_by) VALUES (?, ?, ?, ?)`,
        [crypto.randomUUID(), driverId, rideId, passengerId]
      );
      await conn.execute(
        `UPDATE driver_profiles SET conduct_points = GREATEST(0, conduct_points - 20) WHERE user_id = ?`, [driverId]
      );
      const [cnt] = await conn.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS n FROM driver_pressured_cancel_reports WHERE driver_id = ?`, [driverId]
      );
      const reportCount = Number(cnt[0]?.n || 0);
      let suspended = false;
      if (reportCount >= 2) {
        await conn.execute(
          `UPDATE driver_profiles SET suspended_until = NOW(3) + INTERVAL 48 HOUR WHERE user_id = ?`, [driverId]
        );
        suspended = true;
      }
      await event(conn, rideId, 'SOLICITANTE', passengerId, 'DRIVER_PRESSURED_CANCEL_REPORTED');
      return { reportCount, suspended };
    });
  }

  /**
   * El conductor (TAXI, viaje en curso) reporta avería/trasbordo: el viaje se
   * pausa, se avisa al pasajero por el chat, y vuelve a SEARCHING_DRIVER desde
   * el punto GPS actual (no desde el origen) para que otro motorizado lo tome
   * SIN que el pasajero pierda su pedido ni la tarifa ya acordada. Al conductor
   * que se averió se le paga su tramo (prorrateado) de inmediato. Si nadie toma
   * el trasbordo antes de que venza la búsqueda, dispatch.service.ts cierra el
   * viaje como ENDED_EARLY/BREAKDOWN_NO_TRANSFER (ver ese archivo).
   */
  static async requestBreakdownTransfer(rideId: string, driverId: string): Promise<RideView> {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (!['TAXI', 'DELIVERY'].includes(String(ride.order_type))) throw new HttpError(400, 'Esta opción es solo para viajes TAXI o pedidos DELIVERY.');
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.status !== 'IN_PROGRESS') throw new HttpError(400, 'Solo puedes hacer esto con el viaje en curso.');

      const { baseKm } = RideService.proratedFareSoFar(ride);
      const totalKm = ride.distance_km !== null ? Number(ride.distance_km) : 0;
      const fraction = totalKm > 0 ? Math.min(1, Math.max(0, baseKm / totalKm)) : 0;
      const protectedPrice = Number(ride.protected_price) + Number(ride.extra_stop_fee || 0);
      const leg1Fare = Math.min(protectedPrice, Math.max(0, Number((protectedPrice * fraction).toFixed(2))));
      const driverLat = ride.driver_lat === null || ride.driver_lat === undefined ? Number(ride.origin_lat) : Number(ride.driver_lat);
      const driverLng = ride.driver_lng === null || ride.driver_lng === undefined ? Number(ride.origin_lng) : Number(ride.driver_lng);

      const searchSeconds = await getNumberSetting('search_timeout_seconds', 300);
      const otpMinutes = await getNumberSetting('pickup_otp_minutes', 60);
      const newOtpCode = crypto.randomInt(1000, 10000).toString();

      await conn.execute(
        `UPDATE rides SET status = 'SEARCHING_DRIVER', solicitude_status = 'REQUESTED', transit_status = NULL,
           paused_at = NOW(3), paused_reason = 'BREAKDOWN_TRANSFER',
           origin_lat = ?, origin_lng = ?, origin_address = 'Punto de trasbordo (avería del motorizado anterior)',
           transfer_base_km = ?, transfer_leg1_driver_id = ?, transfer_leg1_fare = ?,
           driver_id = NULL, driver_name = NULL, driver_phone = NULL, driver_plate = NULL, accepted_at = NULL,
           otp_code = ?, otp_hash = ?, otp_attempts = 0, otp_verified = 0,
           otp_expires_at = NOW(3) + INTERVAL ? MINUTE, search_expires_at = NOW(3) + INTERVAL ? SECOND
         WHERE id = ?`,
        [driverLat, driverLng, baseKm, driverId, leg1Fare,
          newOtpCode, hashOtp(rideId, newOtpCode), otpMinutes, searchSeconds, rideId]
      );
      await conn.execute(`UPDATE drivers_online SET status = 'OFFLINE', current_ride_id = NULL WHERE driver_id = ?`, [driverId]);
      if (leg1Fare > 0) {
        await WalletService.chargeRideCommission(conn, rideId, driverId, leg1Fare, String(ride.order_type));
      }
      const breakdownMsg = String(ride.order_type) === 'DELIVERY'
        ? 'Tu motorizado tuvo un problema mecánico y no puede continuar. Estamos buscando otro para seguir con tu pedido, sin costo adicional.'
        : 'Tu conductor tuvo un problema mecánico y no puede continuar. Estamos buscando otro motorizado para seguir tu viaje, sin costo adicional.';
      await conn.execute(
        `INSERT INTO chat_messages (ride_id, sender_id, sender_name, sender_role, message)
         VALUES (?, 'system', 'ZÉNITH', 'SYSTEM', ?)`,
        [rideId, breakdownMsg]
      );
      await event(conn, rideId, 'MOTORIZADO', driverId, 'RIDE_BREAKDOWN_TRANSFER_REQUESTED');
      await recordRideStatus(conn, rideId, String(ride.status), 'SEARCHING_DRIVER', 'driver', driverId, 'BREAKDOWN_TRANSFER');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    DispatchService.runDispatchCycle(rideId).catch((err) =>
      console.error('[DISPATCH] No se pudo iniciar el trasbordo:', (err as Error).message)
    );
    return view;
  }

  /**
   * El conductor (TAXI, viaje en curso) declara una emergencia de salud propia:
   * el viaje termina donde esté, se cobra solo lo recorrido (igual que la
   * emergencia del pasajero, Fase 2), y queda registrado para soporte.
   */
  static async driverMedicalEmergencyEnd(rideId: string, driverId: string, comment: unknown): Promise<RideView> {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (!['TAXI', 'DELIVERY'].includes(String(ride.order_type))) throw new HttpError(400, 'Esta opción es solo para viajes TAXI o pedidos DELIVERY.');
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.status !== 'IN_PROGRESS') throw new HttpError(400, 'Solo puedes hacer esto con el viaje en curso.');

      await RideService.endRideEarly(conn, ride, 'DRIVER_MEDICAL_EMERGENCY', { actor: { role: 'driver', id: driverId } });
      await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, comment)
         VALUES (?, ?, 'MOTORIZADO', 'EMERGENCIA_MEDICA', ?, ?, ?)`,
        [rideId, driverId, Number(ride.driver_lat ?? ride.origin_lat), Number(ride.driver_lng ?? ride.origin_lng), cleanText(comment, 500) ?? null]
      );
      await event(conn, rideId, 'MOTORIZADO', driverId, 'RIDE_ENDED_DRIVER_EMERGENCY');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }

  /**
   * El conductor (TAXI, viaje en curso) reporta que el pasajero se niega a pagar.
   * El viaje termina donde esté (tarifa prorrateada, igual fórmula que las otras
   * emergencias). Al conductor se le paga igual (compensación ZÉNITH, no se le
   * cobra comisión sobre algo que nunca cobró). La deuda queda del PASAJERO
   * (pending_debt): no puede pedir otro viaje hasta pagar o que soporte lo resuelva.
   */
  static async reportPaymentRefusal(rideId: string, driverId: string, comment: unknown): Promise<RideView> {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (!['TAXI', 'DELIVERY'].includes(String(ride.order_type))) throw new HttpError(400, 'Esta opción es solo para viajes TAXI o pedidos DELIVERY.');
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.status !== 'IN_PROGRESS') throw new HttpError(400, 'Solo puedes hacer esto con el viaje en curso.');
      const passengerId = String(ride.passenger_id);
      // En Envío Emprendedor, el "passenger_id" del pedido es el EMPRENDEDOR (dueño de
      // la cuenta que pidió el envío), no quien recibe el paquete en la puerta — ese
      // receptor normalmente ni siquiera tiene cuenta ZÉNITH. La deuda por el producto
      // no cobrado es del receptor con el emprendedor, nunca de la cuenta del
      // emprendedor ni del motorizado: no se le carga pending_debt a nadie aquí, solo
      // se deja el reporte para que soporte coordine con el emprendedor.
      const isEntrepreneur = String(ride.order_type) === 'DELIVERY' && ride.is_entrepreneur_delivery === 1;

      const proratedFare = await RideService.endRideEarly(conn, ride, 'PASSENGER_PAYMENT_REFUSAL', { skipDriverPayout: true, actor: { role: 'driver', id: driverId } });
      await WalletService.compensateDriver(
        conn, driverId, rideId, proratedFare,
        isEntrepreneur ? 'Cliente no pagó al emprendedor — compensación ZÉNITH por el reparto' : 'Pasajero no pagó — compensación ZÉNITH'
      );
      await conn.execute(
        `INSERT INTO driver_payment_refusal_reports (id, driver_id, passenger_id, ride_id, amount) VALUES (?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), driverId, passengerId, rideId, isEntrepreneur ? 0 : proratedFare]
      );
      if (!isEntrepreneur) {
        await conn.execute(
          `UPDATE users SET pending_debt = pending_debt + ?, pending_debt_reason = ? WHERE id = ?`,
          [proratedFare, `No pagó el pedido #${rideId.slice(0, 8)} (S/ ${proratedFare.toFixed(2)})`, passengerId]
        );
      }
      await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, comment)
         VALUES (?, ?, 'MOTORIZADO', 'PROBLEMA_CON_CLIENTE', ?, ?, ?)`,
        [rideId, driverId, Number(ride.driver_lat ?? ride.origin_lat), Number(ride.driver_lng ?? ride.origin_lng),
          cleanText(comment, 500) ?? (isEntrepreneur ? 'El receptor no quiso pagar el pedido del emprendedor (QR); el motorizado regresó el paquete.' : `Se negó a pagar S/ ${proratedFare.toFixed(2)}`)]
      );
      await event(conn, rideId, 'MOTORIZADO', driverId, 'PASSENGER_PAYMENT_REFUSAL_REPORTED');
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }

  /**
   * El conductor (DELIVERY, pedido en curso) reporta que le robaron el paquete o
   * tuvo un accidente que lo perdió/dañó. A diferencia de la avería del vehículo,
   * aquí el PRODUCTO se pierde: el pedido no cobra nada (ni comisión ni
   * compensación) y queda abierto para que soporte lo revise con el emprendedor y
   * el cliente antes de resolverlo — no es una cancelación por gusto del
   * motorizado. Exige una foto de evidencia ya subida (categoría "Incidente").
   */
  static async reportPackageIncident(
    rideId: string, driverId: string, emergencyType: 'ROBO_ASALTO' | 'ACCIDENTE', comment: unknown
  ): Promise<RideView> {
    const view = await withTransaction(async (conn) => {
      const ride = await lockRide(conn, rideId);
      if (String(ride.order_type) !== 'DELIVERY') throw new HttpError(400, 'Esta opción es solo para pedidos DELIVERY.');
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.status !== 'IN_PROGRESS') throw new HttpError(400, 'Solo puedes hacer esto con el pedido en curso.');
      if (emergencyType !== 'ROBO_ASALTO' && emergencyType !== 'ACCIDENTE') throw new HttpError(400, 'Tipo inválido.');

      const [evid] = await conn.query<RowDataPacket[]>(
        `SELECT id FROM ride_evidence WHERE ride_id = ? AND uploaded_by = ? AND stage = 'INCIDENT' LIMIT 1`, [rideId, driverId]
      );
      if (!evid[0]) throw new HttpError(400, 'Sube primero una foto de evidencia (categoría "Incidente").');

      await RideService.endRideEarly(conn, ride, 'PACKAGE_LOST_OR_DAMAGED', { skipDriverPayout: true, zeroPrice: true, actor: { role: 'driver', id: driverId } });
      await conn.execute(
        `INSERT INTO emergency_events (ride_id, user_id, user_role, emergency_type, lat, lng, comment)
         VALUES (?, ?, 'MOTORIZADO', ?, ?, ?, ?)`,
        [rideId, driverId, emergencyType, Number(ride.driver_lat ?? ride.origin_lat), Number(ride.driver_lng ?? ride.origin_lng), cleanText(comment, 500) ?? null]
      );
      await event(conn, rideId, 'MOTORIZADO', driverId, 'RIDE_ENDED_PACKAGE_INCIDENT', emergencyType);
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM rides WHERE id = ?', [rideId]);
      return toRideView(rows[0]);
    });
    notify(rideNotices(view));
    return view;
  }
}
