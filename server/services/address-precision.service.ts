/**
 * ZÉNITH — Precisión de una dirección y referencia visual (fase 1 del buscador).
 *
 * El servidor decide si un punto es EXACTO o DUDOSO; el cliente no puede declararlo.
 * Cada resultado del buscador (detalles, búsqueda, reverso) sale con un sello HMAC que ata
 * la precisión a las coordenadas. Al pedir, el servidor revisa el sello contra el punto de
 * la cotización firmada: si no coincide, el punto cuenta como dudoso.
 *
 *   EXACT  -> número de casa o lugar con nombre (bodega, colegio, mall).
 *   APPROX -> solo calle, urbanización o zona: el motorizado no sabe cuál es la puerta.
 *   MANUAL -> el cliente tocó el mapa o usó el GPS.
 *
 * Cuando el punto no es EXACT, la referencia visual es obligatoria (delivery y comida).
 */
import crypto from 'crypto';
import { HttpError } from './http-error';

export type AddressPrecision = 'EXACT' | 'APPROX' | 'MANUAL';
const PRECISIONS: AddressPrecision[] = ['EXACT', 'APPROX', 'MANUAL'];

export const REFERENCE_MIN = 10;
export const REFERENCE_MAX = 120;
export const DETAIL_MAX = 60;

const precisionSecret = (): string => {
  const s = process.env.ADDRESS_PRECISION_SECRET || process.env.OTP_SECRET;
  if (!s && process.env.NODE_ENV === 'production') throw new Error('OTP_SECRET no configurado.');
  return s || 'ZENITH_DEV_ADDRESS_SECRET';
};

/** Misma normalización que la firma de la cotización: 5 decimales (~1 m). */
const coordKey = (lat: number, lng: number): string => `${lat.toFixed(5)},${lng.toFixed(5)}`;

const hmac = (precision: AddressPrecision, lat: number, lng: number): string =>
  crypto.createHmac('sha256', precisionSecret()).update(`ADDR|${precision}|${coordKey(lat, lng)}`).digest('hex').slice(0, 32);

/** Sello "EXACT.abc123…" que el cliente devuelve tal cual al pedir. */
export const signPrecision = (precision: AddressPrecision, lat: number, lng: number): string =>
  `${precision}.${hmac(precision, lat, lng)}`;

/**
 * Precisión real de un punto. Sello ausente, alterado o de otras coordenadas -> APPROX
 * (se trata como dudoso: se pide referencia, nunca se deja pasar sin ella).
 */
export const verifyPrecision = (token: unknown, lat: number, lng: number): AddressPrecision => {
  if (typeof token !== 'string' || token.length > 80) return 'APPROX';
  const [p, sig] = token.split('.');
  const precision = PRECISIONS.find((x) => x === p);
  if (!precision || !sig) return 'APPROX';
  const expected = hmac(precision, lat, lng);
  if (sig.length !== expected.length) return 'APPROX';
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) ? precision : 'APPROX';
};

/** Google Places (New): tiene número de casa o es un lugar con nombre. */
export const precisionFromGoogle = (
  types: unknown,
  addressComponents: unknown,
): AddressPrecision => {
  const placeTypes = Array.isArray(types) ? types.map(String) : [];
  const comps = Array.isArray(addressComponents) ? addressComponents as Array<{ types?: unknown }> : [];
  const hasNumber = comps.some((c) => Array.isArray(c?.types) && c.types.map(String).includes('street_number'));
  const named = placeTypes.some((t) => ['establishment', 'point_of_interest', 'premise', 'subpremise'].includes(t));
  return hasNumber || named ? 'EXACT' : 'APPROX';
};

/** Mapbox Search Box: dirección con número o lugar (poi). */
export const precisionFromMapbox = (featureType: unknown, addressNumber: unknown): AddressPrecision => {
  if (featureType === 'poi') return 'EXACT';
  if (featureType === 'address' && typeof addressNumber === 'string' && addressNumber.trim()) return 'EXACT';
  return 'APPROX';
};

/** Nominatim/OSM: casa o edificio con número, o un negocio/lugar con nombre. */
export const precisionFromNominatim = (category: unknown, type: unknown, houseNumber: unknown): AddressPrecision => {
  if (typeof houseNumber === 'string' && houseNumber.trim()) return 'EXACT';
  if (['amenity', 'shop', 'tourism', 'office', 'leisure', 'healthcare'].includes(String(category))) return 'EXACT';
  if (String(type) === 'house') return 'EXACT';
  return 'APPROX';
};

/**
 * Saca "Mz B Lt 12", "piso 2", "dpto 301", "int. 4" de lo que escribió el cliente,
 * para que no se pierda (el buscador no lo entiende y lo descarta).
 */
export const extractUnitDetail = (text: string): string => {
  const parts: string[] = [];
  const patterns: Array<[RegExp, string]> = [
    [/\b(?:mz|manzana)\.?\s*([a-z0-9]{1,4})\b/i, 'Mz'],
    [/\b(?:lt|lote)\.?\s*([a-z0-9]{1,4})\b/i, 'Lt'],
    [/\b(?:piso)\.?\s*([0-9]{1,2})\b/i, 'Piso'],
    [/\b(?:dpto|depto|departamento|dep)\.?\s*([a-z0-9]{1,5})\b/i, 'Dpto'],
    [/\b(?:int|interior)\.?\s*([a-z0-9]{1,4})\b/i, 'Int'],
  ];
  for (const [re, label] of patterns) {
    const m = re.exec(text);
    if (m) parts.push(`${label} ${m[1].toUpperCase()}`);
  }
  return parts.join(' ').slice(0, DETAIL_MAX);
};

const collapse = (v: string): string => v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

/** Mz/Lt/piso: texto corto y limpio, opcional. */
export const cleanDetail = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const v = collapse(raw).slice(0, DETAIL_MAX);
  return v || null;
};

/**
 * Referencia visual. Sin teléfonos, correos ni enlaces: es para describir el lugar, no a la
 * persona (Ley 29733). Devuelve null si viene vacía; lanza 400 si viene con algo no permitido.
 */
export const cleanReference = (raw: unknown, pointLabel: string): string | null => {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new HttpError(400, `La referencia del ${pointLabel} no es válida.`);
  const v = collapse(raw);
  if (!v) return null;
  const digitsOnly = v.replace(/[\s\-.()]/g, '');
  if (/\d{7,}/.test(digitsOnly)) {
    throw new HttpError(400, `La referencia del ${pointLabel} no puede llevar números de teléfono. Describe el lugar (color de la fachada, qué hay al frente).`);
  }
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(v) || /(https?:\/\/|www\.)/i.test(v)) {
    throw new HttpError(400, `La referencia del ${pointLabel} no puede llevar correos ni enlaces.`);
  }
  if (v.length < REFERENCE_MIN) {
    throw new HttpError(400, `La referencia del ${pointLabel} es muy corta. Escribe al menos ${REFERENCE_MIN} letras (ej. "rejas marrones").`);
  }
  return v.slice(0, REFERENCE_MAX);
};

export interface PointDetailInput {
  detail?: unknown;
  reference?: unknown;
  precisionToken?: unknown;
}

export interface PointDetail {
  detail: string | null;
  reference: string | null;
  precision: AddressPrecision | null;
}

/**
 * Resuelve el detalle de un punto del pedido.
 * - input ausente: app sin actualizar -> se guarda como antes (precisión desconocida, sin exigir).
 * - punto dudoso y referencia exigida sin referencia -> 400.
 */
export const resolvePointDetail = (
  input: PointDetailInput | undefined | null,
  lat: number,
  lng: number,
  opts: { requireReferenceIfUnsure: boolean; pointLabel: string },
): PointDetail => {
  if (!input || typeof input !== 'object') return { detail: null, reference: null, precision: null };
  const precision = verifyPrecision(input.precisionToken, lat, lng);
  const detail = cleanDetail(input.detail);
  const reference = cleanReference(input.reference, opts.pointLabel);
  if (opts.requireReferenceIfUnsure && precision !== 'EXACT' && !reference) {
    throw new HttpError(
      400,
      `No encontramos el punto exacto del ${opts.pointLabel}. Agrega una referencia para que el motorizado lo encuentre (ej. "rejas marrones, frente a bodega azul").`,
    );
  }
  return { detail, reference, precision };
};
