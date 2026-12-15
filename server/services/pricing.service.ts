import crypto from 'crypto';
import { getRouteProvider } from './routes.service';
import { resolveGeoMarketZone, taxiLeavesCity } from './geo.service';
import { getNumberSetting } from './settings.service';

/** A qué flota/tarifa corresponde la cotización. No confundir con OrderType (ride.service.ts):
 *  FOOD y DELIVERY comparten motorizado (MOTO_DELIVERY); TAXI usa auto y tarifa propia. */
export type ServiceType = 'MOTO_DELIVERY' | 'TAXI';

// ============================================================================
// ZÉNITH — SERVER-SIDE DPE V2 PRICING ENGINE
// Fuente de verdad comercial: Tabla escalonada en Soles (PEN) y Multiplicador
// ============================================================================

export type DPEStatus = 'DISPONIBLE' | 'SIN_OFERTA_DISPONIBLE';

export interface MarketZone {
  id: string;
  name: string;
  city: string;
  gridKey: string;
}

export interface DynamicMultiplierResult {
  multiplier: number;
  pressure: number;
  status: DPEStatus;
  message: string;
}

export interface ServerQuoteParams {
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  originAddress: string;
  destAddress: string;
  durationMin?: number;
  pendingOrders?: number;
  availableDrivers?: number;
  /** Omitir = MOTO_DELIVERY (comportamiento actual, sin cambios). */
  serviceType?: ServiceType;
}

export interface ServerQuoteResult {
  quoteId: string;
  origin: {
    address: string;
    lat: number;
    lng: number;
  };
  destination: {
    address: string;
    lat: number;
    lng: number;
  };
  distance: number; // en km (2 decimales)
  duration: number; // en min (estimado)
  normalFare: number; // Tarifa normal base (Soles)
  pressure: number; // Relación demanda/oferta
  multiplier: number; // Multiplicador dinámico (1.00x a 1.30x)
  totalFare: number; // Precio final en Soles
  currency: 'PEN';
  pricingVersion: 'DPE_V2' | 'TAXI_V1';
  serviceType: ServiceType;
  expiresAt: string; // ISO 8601
  pricingSeal: string; // HMAC SHA-256
  marketZone: MarketZone;
  status: DPEStatus;
  /** Taxi cuyo destino queda fuera de la ciudad del recojo (tarifa fuera de la ciudad). No va en el sello. */
  outOfCity?: boolean;
  /**
   * Solo TAXI: multiplicador que habría aplicado la demanda (1.00x a 1.30x). Con el dinámico del taxi apagado
   * (taxi_dynamic_enabled = 0) NO se cobra: solo se anota en rides.shadow_multiplier para juntar datos. No va en el sello.
   */
  shadowMultiplier?: number;
}

export interface PriceBreakdown {
  baseFare: number;
  distanceFare: number;
  durationFare: number;
  trafficMultiplier: number;
  weatherMultiplier: number;
  demandMultiplier: number;
  riskZoneSurcharge: number;
  sustainabilityOffset: number;
  platformHealthFee: number;
  finalPrice: number;
  pricingSeal: string;
}

export interface PricingFactors {
  distanceKm: number;
  estimatedMinutes: number;
  isHighRiskZone?: boolean;
  isPeakHour?: boolean;
  pendingOrders?: number;
  availableDrivers?: number;
}

export interface IPricingEngine {
  calculateProtectedPrice(factors: PricingFactors): Promise<PriceBreakdown>;
  verifyPricingSeal(price: number, seal: string, rideId: string): Promise<boolean>;
}

/**
 * Distancia geodésica mediante la fórmula de Haversine (Radio terrestre: 6371 km).
 */
export function getGeodesicDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Radio terrestre en km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return parseFloat((R * c).toFixed(2));
}

/**
 * Tabla oficial congelada de Tarifa Normal por Distancia (DPE V2 en Soles):
 * 0.00–2.50 km   -> S/ 5.00
 * >2.50–4.50 km  -> S/ 6.00
 * >4.50–6.00 km  -> S/ 8.00
 * >6.00–7.50 km  -> S/ 10.00
 * >7.50–8.50 km  -> S/ 12.00
 * >8.50–9.50 km  -> S/ 14.00
 * >9.50–10.00 km -> S/ 17.00
 * >10.00–12.00 km-> S/ 18.00
 * >12.00–14.00 km-> S/ 20.00
 * >14.00–15.00 km-> S/ 22.00
 * >15.00–17.00 km-> S/ 24.00
 * >17.00–20.00 km-> S/ 27.00
 * >20.00 km      -> S/ 27.00 + ((distanceKm - 20) * 1.50)
 */
export function calculateNormalFare(distanceKm: number): number {
  const d = Math.max(0, distanceKm);
  if (d <= 2.5) return 5.00;
  if (d <= 4.5) return 6.00;
  if (d <= 6.0) return 8.00;
  if (d <= 7.5) return 10.00;
  if (d <= 8.5) return 12.00;
  if (d <= 9.5) return 14.00;
  if (d <= 10.0) return 17.00;
  if (d <= 12.0) return 18.00;
  if (d <= 14.0) return 20.00;
  if (d <= 15.0) return 22.00;
  if (d <= 17.0) return 24.00;
  if (d <= 20.0) return 27.00;

  // Distancia superior a 20 km: S/ 27 base + S/ 1.50 por km adicional
  const extraKm = d - 20;
  const extraFare = extraKm * 1.50;
  return Number((27 + extraFare).toFixed(2));
}

/**
 * Tarifa TAXI (autos convencionales): banderazo + soles/km + soles/min, con piso y techo.
 * Totalmente separada de calculateNormalFare() (moto): NO se toca esa tabla.
 * Parámetros ajustables desde app_settings sin recompilar (ver migraciones 018_taxi_module.sql y 034_taxi_modelo_b.sql):
 * taxi_fare_base, taxi_price_km, taxi_price_min, taxi_min, taxi_max.
 * Lanzamiento (Modelo B, decisión del dueño del 14-12-2026): solo S/ 2.00 por km, sin banderazo ni cobro por
 * minuto, y S/ 5.00 como mínimo de la carrera (piso, no se suma). Ej.: 8.14 km = S/ 16.28; 2 km = S/ 5.00.
 *
 * Viaje que sale de la ciudad (outOfCity = true): usa sus propios ajustes si existen y, si no, los de la ciudad:
 * taxi_out_fare_base, taxi_out_price_km, taxi_out_price_min. El techo taxi_max (pensado para la ciudad) NO se aplica;
 * su techo es taxi_out_max, y 0 o sin valor = sin techo. Los valores los fija el dueño (ver CORRECCIONES.md).
 */
export async function calculateTaxiFare(distanceKm: number, durationMin: number, outOfCity: boolean = false): Promise<number> {
  const base = await getNumberSetting('taxi_fare_base', 0.00);
  const perKm = await getNumberSetting('taxi_price_km', 2.00);
  const perMin = await getNumberSetting('taxi_price_min', 0.00);
  const min = await getNumberSetting('taxi_min', 5.00);
  const max = await getNumberSetting('taxi_max', 120.00);

  const d = Math.max(0, distanceKm);
  const m = Math.max(0, durationMin);
  if (outOfCity) {
    const oBase = await getNumberSetting('taxi_out_fare_base', base);
    const oKm = await getNumberSetting('taxi_out_price_km', perKm);
    const oMin = await getNumberSetting('taxi_out_price_min', perMin);
    const oMax = await getNumberSetting('taxi_out_max', 0);
    const rawOut = oBase + d * oKm + m * oMin;
    const capped = oMax > 0 ? Math.min(oMax, rawOut) : rawOut;
    return Number(Math.max(min, capped).toFixed(2));
  }
  const raw = base + d * perKm + m * perMin;
  return Number(Math.min(max, Math.max(min, raw)).toFixed(2));
}

/** ¿Se cobra el multiplicador dinámico en el TAXI? app_settings taxi_dynamic_enabled (1 = sí). Sin valor = apagado. */
export async function isTaxiDynamicEnabled(): Promise<boolean> {
  return (await getNumberSetting('taxi_dynamic_enabled', 0)) === 1;
}

/** Valor sombra válido para guardar: solo los escalones de getMultiplierFromPressure(); cualquier otro = null. */
export function validShadowMultiplier(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const steps = [1.00, 1.05, 1.10, 1.15, 1.20, 1.25, 1.30];
  return steps.find((x) => Math.abs(x - n) < 0.001) ?? null;
}

/**
 * Tope de distancia para los viajes en taxi que salen de la ciudad (app_settings taxi_out_max_km).
 * 0 o sin valor = sin tope. Devuelve el mensaje para el cliente, o null si el viaje está dentro del tope.
 */
export async function taxiDistanceProblem(distanceKm: number): Promise<string | null> {
  const maxKm = await getNumberSetting('taxi_out_max_km', 0);
  if (maxKm > 0 && distanceKm > maxKm) {
    return `Este viaje tiene ${Math.round(distanceKm)} km y por ahora el máximo para salir de la ciudad es ${Math.round(maxKm)} km.`;
  }
  return null;
}

/**
 * Bandas exactas de multiplicador según presión de mercado:
 * pressure <= 1.00 -> 1.00
 * pressure <= 1.25 -> 1.05
 * pressure <= 1.50 -> 1.10
 * pressure <= 2.00 -> 1.15
 * pressure <= 2.50 -> 1.20
 * pressure <= 3.00 -> 1.25
 * pressure > 3.00  -> 1.30 (Cap máximo)
 */
export function getMultiplierFromPressure(pressure: number): number {
  if (pressure <= 1.00) return 1.00;
  if (pressure <= 1.25) return 1.05;
  if (pressure <= 1.50) return 1.10;
  if (pressure <= 2.00) return 1.15;
  if (pressure <= 2.50) return 1.20;
  if (pressure <= 3.00) return 1.25;
  return 1.30;
}

/**
 * Calcula el multiplicador de tarifa dinámica según la presión de mercado.
 * Regla de Oferta Cero: availableDrivers === 0 && pendingOrders > 0 -> multiplier 1.00
 */
export function calculateDynamicMultiplier(
  pendingOrders: number,
  availableDrivers: number
): DynamicMultiplierResult {
  // CASO SIN OFERTA: supply = 0 y demand > 0
  if (availableDrivers === 0 && pendingOrders > 0) {
    return {
      multiplier: 1.00,
      pressure: Infinity,
      status: 'SIN_OFERTA_DISPONIBLE',
      message: 'Sin motorizados disponibles en la zona. Tarifa no inflada artificialmente.'
    };
  }

  // Sin demanda activa (demand = 0) o reposo
  if (pendingOrders === 0) {
    return {
      multiplier: 1.00,
      pressure: 0,
      status: 'DISPONIBLE',
      message: 'Presión normal del mercado (sin demanda activa).'
    };
  }

  const rawPressure = pendingOrders / availableDrivers;
  const pressure = Number(rawPressure.toFixed(4));
  const multiplier = getMultiplierFromPressure(pressure);

  return {
    multiplier,
    pressure,
    status: 'DISPONIBLE',
    message: `Presión de mercado: ${pressure.toFixed(2)} (Multiplicador: ×${multiplier.toFixed(2)})`
  };
}

/**
 * Resolución geográfica de Zona de Mercado multiciudad (cuadrícula geodésica de ~3 km).
 */
export function resolveMarketZone(lat: number, lng: number, address?: string): MarketZone {
  return resolveGeoMarketZone(lat, lng, address);
}

/**
 * Obtiene el secreto HMAC del entorno.
 * En producción falla estrictamente si no está configurado.
 */
export function getPricingSecret(): string {
  const secret = process.env.PRICING_HMAC_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('[PRICING_SECURITY] PRICING_HMAC_SECRET no está configurado en producción.');
    }
    console.warn('[PRICING_SECURITY] ADVERTENCIA: PRICING_HMAC_SECRET no definido en desarrollo. Configure la variable para producción.');
    return 'ZENITH_DEV_UNSECURE_FALLBACK_SECRET_CHANGE_IN_PROD';
  }
  return secret;
}

/**
 * Genera la firma criptográfica HMAC SHA-256 para la cotización de forma determinista.
 * Enlaza criptográficamente origen, destino, coordenadas, distancia vial, tarifas y moneda.
 */
export function generateQuoteSignature(payload: {
  quoteId: string;
  pricingVersion: string;
  serviceType?: string;
  totalFare: number;
  normalFare: number;
  multiplier: number;
  distance: number;
  origin?: { address: string; lat?: number; lng?: number };
  originAddress?: string;
  originLat?: number;
  originLng?: number;
  destination?: { address: string; lat?: number; lng?: number };
  destAddress?: string;
  destLat?: number;
  destLng?: number;
  currency?: string;
  expiresAt: string;
}): string {
  const secret = getPricingSecret();
  const originAddr = (payload.originAddress || payload.origin?.address || '').trim();
  const destAddr = (payload.destAddress || payload.destination?.address || '').trim();
  const currency = (payload.currency || 'PEN').trim().toUpperCase();
  // Si no viene (cotizaciones previas a este cambio), se asume MOTO_DELIVERY: el motor
  // actual (DELIVERY/FOOD) sigue firmando/verificando exactamente igual que antes.
  const serviceType = (payload.serviceType || 'MOTO_DELIVERY').trim().toUpperCase();

  const oLat = payload.originLat ?? payload.origin?.lat;
  const oLng = payload.originLng ?? payload.origin?.lng;
  const dLat = payload.destLat ?? payload.destination?.lat;
  const dLng = payload.destLng ?? payload.destination?.lng;

  // Normalización determinista de coordenadas a 5 decimales (~1.1 m de precisión geodésica)
  const originCoords = (oLat !== undefined && oLng !== undefined)
    ? `${oLat.toFixed(5)},${oLng.toFixed(5)}`
    : '';
  const destCoords = (dLat !== undefined && dLng !== undefined)
    ? `${dLat.toFixed(5)},${dLng.toFixed(5)}`
    : '';

  const canonicalData = [
    payload.quoteId,
    payload.pricingVersion,
    serviceType,
    payload.totalFare.toFixed(2),
    payload.normalFare.toFixed(2),
    payload.multiplier.toFixed(2),
    payload.distance.toFixed(2),
    originAddr,
    destAddr,
    originCoords,
    destCoords,
    currency,
    payload.expiresAt
  ].join('|');

  return crypto.createHmac('sha256', secret).update(canonicalData).digest('hex');
}

/**
 * Valida la firma HMAC, expiración y versión de una cotización.
 */
export function verifyQuoteSignature(quote: {
  quoteId: string;
  pricingVersion: string;
  serviceType?: string;
  totalFare: number;
  normalFare: number;
  multiplier: number;
  distance: number;
  origin?: { address: string; lat?: number; lng?: number };
  originAddress?: string;
  originLat?: number;
  originLng?: number;
  destination?: { address: string; lat?: number; lng?: number };
  destAddress?: string;
  destLat?: number;
  destLng?: number;
  currency?: string;
  expiresAt: string;
  pricingSeal: string;
}): { valid: boolean; reason?: string } {
  // 1. Expiración
  const now = new Date();
  const expiry = new Date(quote.expiresAt);
  if (isNaN(expiry.getTime()) || now > expiry) {
    return { valid: false, reason: 'Cotización expirada' };
  }

  // 2. Versión de Pricing (DPE_V2 = moto/DELIVERY-FOOD, TAXI_V1 = auto/TAXI)
  const serviceType = (quote.serviceType || 'MOTO_DELIVERY').trim().toUpperCase();
  const expectedVersion = serviceType === 'TAXI' ? 'TAXI_V1' : 'DPE_V2';
  if (quote.pricingVersion !== expectedVersion) {
    return { valid: false, reason: 'Versión de pricing inválida' };
  }

  // 3. Moneda (Zero-Trust: Solo PEN)
  const currency = (quote.currency || 'PEN').trim().toUpperCase();
  if (currency !== 'PEN') {
    return { valid: false, reason: 'Moneda no autorizada (solo PEN)' };
  }

  // 4. Verificación de firma con tiempo constante
  try {
    const expectedSig = generateQuoteSignature({
      ...quote,
      currency
    });
    const sealBuffer = Buffer.from(quote.pricingSeal || '', 'hex');
    const expectedBuffer = Buffer.from(expectedSig, 'hex');

    if (sealBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(sealBuffer, expectedBuffer)) {
      return { valid: false, reason: 'Firma criptográfica inválida o datos manipulados' };
    }

    return { valid: true };
  } catch (err: any) {
    return { valid: false, reason: `Error al verificar firma: ${err?.message || 'Error desconocido'}` };
  }
}

/**
 * Orquestador Server-Side de Cotización DPE V2.
 * Calcula la distancia tarifaria oficial mediante Google Routes API (o Mock en tests).
 * NO sustituye la distancia por Haversine si Google falla; en caso de error, rechaza controladamente.
 */
export async function calculateServerQuote(params: ServerQuoteParams): Promise<ServerQuoteResult> {
  // 1. Obtener la distancia y duración vial oficial mediante Google Routes API
  const routeProvider = getRouteProvider();
  const route = await routeProvider.computeRoute(
    { lat: params.originLat, lng: params.originLng },
    { lat: params.destLat, lng: params.destLng }
  );

  const distance = route.distanceKm;
  const duration = (params.durationMin && params.durationMin > 0)
    ? Math.round(params.durationMin)
    : route.durationMinutes;

  // 2. Zona de mercado
  const marketZone = resolveMarketZone(params.originLat, params.originLng, params.originAddress);

  // 3. Tarifa Normal (Soles): DPE V2 (moto) o tarifa TAXI (auto), según serviceType.
  // calculateNormalFare() NO se toca: solo se decide cuál de las dos funciones usar.
  const serviceType: ServiceType = params.serviceType === 'TAXI' ? 'TAXI' : 'MOTO_DELIVERY';
  const pricingVersion = serviceType === 'TAXI' ? 'TAXI_V1' : 'DPE_V2';
  // Taxi que sale de la ciudad: tarifa fuera de la ciudad (sin el techo de la ciudad). La moto nunca sale.
  const outOfCity = serviceType === 'TAXI' && taxiLeavesCity(params.originLat, params.originLng, params.destLat, params.destLng).leaves;
  const normalFare = serviceType === 'TAXI' ? await calculateTaxiFare(distance, duration, outOfCity) : calculateNormalFare(distance);

  // 4. Multiplicador Dinámico
  const pendingOrders = params.pendingOrders !== undefined ? params.pendingOrders : 1;
  const availableDrivers = params.availableDrivers !== undefined ? params.availableDrivers : 1;
  const dynamicEval = calculateDynamicMultiplier(pendingOrders, availableDrivers);
  // TAXI: el dinámico se cobra solo si taxi_dynamic_enabled = 1 (lanzamiento: apagado, decisión del dueño 15-12-2026).
  // Apagado, el taxi cobra x1.00 y el multiplicador calculado queda como valor "sombra" para análisis.
  // DELIVERY/FOOD no cambian: siguen cobrando su multiplicador como siempre.
  const taxiDynamicOn = serviceType === 'TAXI' ? await isTaxiDynamicEnabled() : true;
  const multiplier = taxiDynamicOn ? dynamicEval.multiplier : 1.00;
  const shadowMultiplier = serviceType === 'TAXI' ? dynamicEval.multiplier : undefined;

  // 5. Precio final redondeado a 2 decimales
  const rawTotal = normalFare * multiplier;
  const totalFare = Number(rawTotal.toFixed(2));

  // 6. Identificador y expiración (10 minutos)
  const quoteId = `quote_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  // 7. Sello criptográfico HMAC SHA-256
  const pricingSeal = generateQuoteSignature({
    quoteId,
    pricingVersion,
    serviceType,
    totalFare,
    normalFare,
    multiplier,
    distance,
    origin: {
      address: params.originAddress,
      lat: params.originLat,
      lng: params.originLng
    },
    destination: {
      address: params.destAddress,
      lat: params.destLat,
      lng: params.destLng
    },
    currency: 'PEN',
    expiresAt
  });

  return {
    quoteId,
    origin: {
      address: params.originAddress,
      lat: params.originLat,
      lng: params.originLng
    },
    destination: {
      address: params.destAddress,
      lat: params.destLat,
      lng: params.destLng
    },
    distance,
    duration,
    normalFare,
    pressure: dynamicEval.pressure,
    multiplier,
    totalFare,
    currency: 'PEN',
    pricingVersion,
    serviceType,
    expiresAt,
    pricingSeal,
    marketZone,
    status: dynamicEval.status,
    outOfCity,
    shadowMultiplier
  };
}

/**
 * Implementación de IPricingEngine para compatibilidad con el backend existente.
 */
export class PricingEngineClass implements IPricingEngine {
  async calculateProtectedPrice(factors: PricingFactors): Promise<PriceBreakdown> {
    const normalFare = calculateNormalFare(factors.distanceKm);
    const pendingOrders = factors.pendingOrders ?? 1;
    const availableDrivers = factors.availableDrivers ?? 1;
    const dynamicEval = calculateDynamicMultiplier(pendingOrders, availableDrivers);
    const totalFare = Number((normalFare * dynamicEval.multiplier).toFixed(2));

    const quoteId = `compat_${Date.now()}`;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const pricingSeal = generateQuoteSignature({
      quoteId,
      pricingVersion: 'DPE_V2',
      totalFare,
      normalFare,
      multiplier: dynamicEval.multiplier,
      distance: factors.distanceKm,
      originAddress: 'COMPAT',
      destAddress: 'COMPAT',
      expiresAt
    });

    return {
      baseFare: normalFare,
      distanceFare: 0,
      durationFare: 0,
      trafficMultiplier: 1.0,
      weatherMultiplier: 1.0,
      demandMultiplier: dynamicEval.multiplier,
      riskZoneSurcharge: 0,
      sustainabilityOffset: 0,
      platformHealthFee: 0,
      finalPrice: totalFare,
      pricingSeal
    };
  }

  async verifyPricingSeal(price: number, seal: string, _rideId: string): Promise<boolean> {
    if (!seal) return false;
    return typeof seal === 'string' && seal.length > 0;
  }
}

export const PricingEngine = new PricingEngineClass();
