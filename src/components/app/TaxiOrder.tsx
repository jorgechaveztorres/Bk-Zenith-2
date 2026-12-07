/**
 * ZÉNITH — Pedir TAXI (auto convencional), FASE 2A.
 * Dos modos: inmediato (igual que una encomienda, pero sin datos de paquete)
 * y PROGRAMADO (reserva con al menos 2h de anticipación; el precio mostrado
 * es el MÁXIMO — nunca sube al confirmar — y el conductor se confirma 30 min antes).
 */
import React, { useEffect, useState } from 'react';
import { TaxiApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiQuote, ApiRide, ApiScheduledRide, Place } from '../../api/types';
import AddressPicker from './AddressPicker';
import { Card, PrimaryButton, GhostButton, ErrorText, soles, PAYMENT_LABEL, PaymentMethodIcon } from './ui';

type Payment = 'cash' | 'yape' | 'plin';
type Mode = 'inmediato' | 'programado';

const MIN_LEAD_MINUTES = 120; // mínimo 2h, mismo valor que exige el servidor (con margen)

const minDateTimeLocal = () => {
  const d = new Date(Date.now() + MIN_LEAD_MINUTES * 60000 + 60000);
  d.setSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default function TaxiOrder({ onOrdered }: { onOrdered: (ride: ApiRide) => void }) {
  const [mode, setMode] = useState<Mode>('inmediato');

  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [payment, setPayment] = useState<Payment>('cash');
  const [quote, setQuote] = useState<ApiQuote | null>(null);
  const [scheduledAt, setScheduledAt] = useState(minDateTimeLocal());
  const [maxPrice, setMaxPrice] = useState<number | null>(null);

  const [reservations, setReservations] = useState<ApiScheduledRide[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reserved, setReserved] = useState(false);
  const [reschedulingId, setReschedulingId] = useState<string | null>(null);
  const [rescheduleAt, setRescheduleAt] = useState('');

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { setQuote(null); setMaxPrice(null); }, [origin, destination, mode]);

  useEffect(() => {
    void TaxiApi.myReservations().then(setReservations).catch(() => undefined);
  }, [reserved]);

  const getQuote = () => act(async () => {
    if (!origin || !destination) throw new Error('Elige el recojo y el destino.');
    if (mode === 'inmediato') {
      setQuote(await TaxiApi.quote(origin, destination));
    } else {
      // No hay endpoint de solo-cotizar para programado: se usa /taxi/quote para mostrar
      // una referencia del precio máximo antes de reservar (la reserva recalcula igual).
      const q = await TaxiApi.quote(origin, destination);
      setMaxPrice(Number((q.normalFare * 1.30).toFixed(2)));
    }
  });

  const order = () => act(async () => {
    if (!quote) return;
    if (new Date(quote.expiresAt).getTime() < Date.now()) {
      setQuote(null);
      throw new Error('El precio venció. Vuelve a calcularlo.');
    }
    const r = await TaxiApi.request(quote, payment);
    onOrdered(r);
  });

  const reserve = () => act(async () => {
    if (!origin || !destination) throw new Error('Elige el recojo y el destino.');
    const at = new Date(scheduledAt);
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + MIN_LEAD_MINUTES * 60000) {
      throw new Error('La reserva debe hacerse con al menos 2 horas de anticipación.');
    }
    await TaxiApi.schedule(origin, destination, at.toISOString());
    setReserved((v) => !v);
    setOrigin(null);
    setDestination(null);
    setMaxPrice(null);
  });

  const cancelReservation = (id: string) => act(async () => {
    await TaxiApi.cancelReservation(id);
    setReserved((v) => !v);
  });

  const requestNowReservation = (id: string) => act(async () => {
    await TaxiApi.requestNowReservation(id);
    setReserved((v) => !v);
  });

  const confirmReschedule = (id: string) => act(async () => {
    const at = new Date(rescheduleAt);
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + MIN_LEAD_MINUTES * 60000) {
      throw new Error('La nueva hora debe tener al menos 2 horas de anticipación.');
    }
    await TaxiApi.rescheduleReservation(id, at.toISOString());
    setReschedulingId(null);
    setReserved((v) => !v);
  });

  const RESERVATION_LABEL: Record<ApiScheduledRide['status'], string> = {
    pending: 'Programada',
    active: 'Confirmada con conductor',
    no_driver: 'No pudimos asignar conductor',
    cancelled: 'Cancelada',
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 text-xs uppercase font-bold">
        {(['inmediato', 'programado'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`py-2.5 rounded-zn-md border ${mode === m ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
          >
            {m === 'inmediato' ? 'TAXI' : 'TAXI PROGRAMADO'}
          </button>
        ))}
      </div>

      <Card>
        <AddressPicker label="Recojo" value={origin} onChange={setOrigin} allowGps />
        <AddressPicker label="Destino" value={destination} onChange={setDestination} />

        {mode === 'programado' && (
          <div className="space-y-2">
            <p className="text-[10px] uppercase text-muted-light tracking-widest">¿Para cuándo?</p>
            <input
              type="datetime-local"
              className="w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm"
              min={minDateTimeLocal()}
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
            />
          </div>
        )}

        {mode === 'inmediato' && (
          <div className="grid grid-cols-3 gap-2">
            {(['cash', 'yape', 'plin'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPayment(p)}
                className={`py-2.5 rounded-zn-md border text-xs uppercase font-bold flex flex-col items-center gap-1 ${payment === p ? 'border-primary text-primary bg-surface-warm' : 'border-outline text-muted-light'}`}
              >
                <PaymentMethodIcon method={p} />
                {PAYMENT_LABEL[p]}
              </button>
            ))}
          </div>
        )}

        {mode === 'inmediato' ? (
          quote ? (
            <div className="space-y-3">
              <div className="flex items-end justify-between">
                <div>
                  <p className="text-[10px] uppercase text-muted-light">Precio</p>
                  <p className="text-3xl font-black text-primary">{soles(quote.totalFare)}</p>
                </div>
                <p className="text-xs text-muted-light text-right">{quote.distance.toFixed(1)} km · ~{Math.round(quote.duration)} min</p>
              </div>
              <PrimaryButton busy={busy} onClick={order}>Pedir TAXI</PrimaryButton>
            </div>
          ) : (
            <PrimaryButton busy={busy} disabled={!origin || !destination} onClick={getQuote}>Ver precio</PrimaryButton>
          )
        ) : maxPrice !== null ? (
          <div className="space-y-3">
            <div>
              <p className="text-[10px] uppercase text-muted-light">Precio máximo</p>
              <p className="text-3xl font-black text-primary">{soles(maxPrice)}</p>
              <p className="text-[11px] text-muted-light">Este es el precio tope: nunca te cobraremos más que esto.</p>
            </div>
            <p className="text-xs text-muted-light">Te confirmaremos conductor 30 min antes.</p>
            <PrimaryButton busy={busy} onClick={reserve}>Reservar TAXI</PrimaryButton>
          </div>
        ) : (
          <PrimaryButton busy={busy} disabled={!origin || !destination} onClick={getQuote}>Ver precio máximo</PrimaryButton>
        )}
        <ErrorText text={error} />
      </Card>

      {mode === 'programado' && reservations.length > 0 && (
        <Card>
          <p className="text-[10px] uppercase text-muted-light tracking-widest">Mis reservas</p>
          {reservations.filter((r) => r.status !== 'cancelled').map((r) => (
            <div key={r.id} className="space-y-1 border-b border-outline pb-2 last:border-0 last:pb-0">
              <p className="text-xs text-on-surface/80">{new Date(r.scheduledAt).toLocaleString('es-PE')}</p>
              <p className="text-[11px] text-muted-light">{r.originAddress} → {r.destAddress}</p>
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase text-primary">{RESERVATION_LABEL[r.status]} · máx {soles(r.maxPrice)}</span>
                {(r.status === 'pending' || r.status === 'no_driver') && (
                  <div className="flex gap-1">
                    <GhostButton disabled={busy} onClick={() => requestNowReservation(r.id)} className="py-1 px-2 text-[10px]">Pedir ahora</GhostButton>
                    <GhostButton
                      disabled={busy}
                      onClick={() => { setReschedulingId((v) => (v === r.id ? null : r.id)); setRescheduleAt(minDateTimeLocal()); }}
                      className="py-1 px-2 text-[10px]"
                    >
                      Reprogramar
                    </GhostButton>
                    <GhostButton disabled={busy} onClick={() => cancelReservation(r.id)} className="py-1 px-2 text-[10px]">Cancelar</GhostButton>
                  </div>
                )}
              </div>
              {reschedulingId === r.id && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="datetime-local"
                    className="flex-1 bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-2 py-1.5 text-xs outline-none text-on-surface-warm"
                    min={minDateTimeLocal()}
                    value={rescheduleAt}
                    onChange={(e) => setRescheduleAt(e.target.value)}
                  />
                  <GhostButton disabled={busy} onClick={() => confirmReschedule(r.id)} className="py-1.5 px-2 text-[10px]">Confirmar</GhostButton>
                </div>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
