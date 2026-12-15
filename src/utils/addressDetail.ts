/**
 * Detalle de una dirección en la app (fase 1 del buscador): Mz/Lt/piso y referencia visual.
 * Las reglas finales las aplica el servidor (address-precision.service.ts); aquí solo se
 * avisa antes de pedir para no hacer esperar al cliente con un error del servidor.
 */
import type { Place, PointDetailPayload } from '../api/types';

export const REFERENCE_MIN = 10;
export const REFERENCE_MAX = 120;
export const DETAIL_MAX = 60;

/** "urb los pinos mz b lt 12" -> "Mz B Lt 12" (lo que el buscador descarta y el motorizado necesita). */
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

/** El punto es dudoso: sin precisión EXACT del servidor. */
export const isUnsure = (place: Place | null | undefined): boolean => !!place && place.precision !== 'EXACT';

/** Mensaje si falta la referencia (o null si está bien). */
export const referenceProblem = (place: Place | null | undefined, required: boolean, label: string): string | null => {
  if (!place) return null;
  const ref = (place.reference || '').trim();
  if (ref && ref.replace(/[\s\-.()]/g, '').match(/\d{7,}/)) {
    return `La referencia del ${label} no puede llevar números de teléfono.`;
  }
  if (required && isUnsure(place) && ref.length < REFERENCE_MIN) {
    return `Agrega una referencia del ${label} (al menos ${REFERENCE_MIN} letras) para que el motorizado encuentre la puerta.`;
  }
  if (ref && ref.length < REFERENCE_MIN) return `La referencia del ${label} es muy corta.`;
  return null;
};

/** Lo que se manda al servidor por cada punto. */
export const pointPayload = (place: Place | null | undefined): PointDetailPayload | undefined => {
  if (!place) return undefined;
  return {
    detail: place.detail?.trim() || undefined,
    reference: place.reference?.trim() || undefined,
    precisionToken: place.precisionToken,
  };
};

/** Chips para empezar la referencia con un toque. */
export const REFERENCE_CHIPS = ['Rejas ', 'Fachada color ', 'Puerta ', 'Frente a ', 'Al costado de ', 'Esquina con '];
