/**
 * ZÉNITH — Panel admin: pasos de un pedido, uno debajo del otro, con la hora,
 * quién lo hizo y cuánto pasó desde el paso anterior.
 */
import React, { useEffect, useState } from 'react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiRideHistoryEntry } from '../../api/types';
import { ErrorText } from './ui';

export const STATUS_LABEL: Record<string, string> = {
  SEARCHING_DRIVER: 'Buscando motorizado',
  DRIVER_ASSIGNED: 'Motorizado asignado',
  DRIVER_ARRIVING: 'En camino al recojo',
  WAITING_FOR_OTP: 'Esperando código de recojo',
  IN_PROGRESS: 'En curso',
  COMPLETED: 'Completado',
  CANCELLED: 'Cancelado',
  EXPIRED: 'Venció la búsqueda',
  ENDED_EARLY: 'Terminado antes',
};

const ACTOR_LABEL: Record<ApiRideHistoryEntry['actor'], string> = {
  passenger: 'Cliente',
  driver: 'Motorizado',
  admin: 'Soporte',
  system: 'Sistema',
};

export const REASON_LABEL: Record<string, string> = {
  PICKUP_CODE_OK: 'código de recojo correcto',
  DELIVERY_CODE_OK: 'código de entrega correcto',
  PASSENGER_CANCEL: 'canceló el cliente',
  PASSENGER_CANCEL_EN_ROUTE: 'canceló el cliente con el motorizado en camino',
  PASSENGER_CANCEL_ARRIVED: 'canceló el cliente con el motorizado ya en el punto',
  DRIVER_CANCEL: 'canceló el motorizado',
  NO_SHOW: 'el cliente no salió',
  SUPPORT_CANCEL: 'cancelado por soporte',
  SEARCH_TIMEOUT: 'nadie aceptó a tiempo',
  BREAKDOWN_TRANSFER: 'avería, se busca otro motorizado',
  BREAKDOWN_NO_TRANSFER: 'avería, sin otro motorizado',
  EMERGENCY: 'emergencia del cliente',
  DRIVER_MEDICAL_EMERGENCY: 'emergencia médica del motorizado',
  FORGOT_ITEM_DECLINED: 'objeto olvidado, no se volvió',
  PASSENGER_PAYMENT_REFUSAL: 'el cliente no quiso pagar',
  PACKAGE_LOST_OR_DAMAGED: 'paquete perdido o dañado',
};

export const waitText = (s: number | null) => {
  if (s === null) return '';
  if (s < 60) return `+${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `+${m} min`;
  return `+${Math.floor(m / 60)} h ${m % 60} min`;
};

export default function RideHistoryTimeline({ rideId }: { rideId: string }) {
  const [entries, setEntries] = useState<ApiRideHistoryEntry[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    AdminApi.rideHistory(rideId)
      .then((h) => { if (alive) setEntries(h); })
      .catch((err) => { if (alive) setError(errorMessage(err)); });
    return () => { alive = false; };
  }, [rideId]);

  if (error) return <ErrorText text={error} />;
  if (!entries) return <p className="text-xs text-muted-light">Cargando pasos…</p>;
  if (entries.length === 0) {
    return <p className="text-xs text-muted-light">Este pedido no tiene pasos guardados (es anterior al historial).</p>;
  }
  return (
    <ol className="mt-1 border-l border-outline-warm pl-3 space-y-1.5" aria-label="Pasos del pedido">
      {entries.map((e, i) => (
        <li key={i} className="text-xs">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-bold">{STATUS_LABEL[e.toStatus] ?? e.toStatus}</span>
            <span className="text-[10px] text-muted-light shrink-0">
              {new Date(e.at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              {e.secondsSincePrevious !== null ? ` · ${waitText(e.secondsSincePrevious)}` : ''}
            </span>
          </div>
          <p className="text-[11px] text-muted-light">
            {ACTOR_LABEL[e.actor]}
            {e.reason ? ` · ${REASON_LABEL[e.reason] ?? e.reason}` : ''}
          </p>
        </li>
      ))}
    </ol>
  );
}
