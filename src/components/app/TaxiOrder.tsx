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
import { Card, PrimaryButton, GhostButton, ErrorText, soles, PAYMENT_LABEL } from './ui';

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

  const RESERVATION_LABEL: Record<ApiScheduledRide['status'], string> = {
    pending: 'Programada',
    active: 'Confirmada con conductor',
    no_driver: 'No pudimos asignar conductor',
    cancelled: 'Cancelada',
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 text-xs font-mono uppercase font-bold">
        {(['inmediato', 'programado'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`py-2.5 rounded-xl border ${mode === m ? 'border-[#39FF14] text-[#39FF14] bg-[#39FF14]/10' : 'border-white/10 text-gray-400'}`}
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
            <p className="text-[10px] font-mono uppercase text-gray-500 tracking-widest">¿Para cuándo?</p>
            <input
              type="datetime-local"
              className="w-full bg-white/5 border border-white/10 focus:border-[#39FF14]/60 rounded-xl px-3 py-2.5 text-sm outline-none"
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
                className={`py-2.5 rounded-xl border text-xs font-mono uppercase font-bold ${payment === p ? 'border-[#39FF14] text-[#39FF14] bg-[#39FF14]/10' : 'border-white/10 text-gray-400'}`}
              >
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
                  <p className="text-[10px] font-mono uppercase text-gray-500">Precio</p>
                  <p className="text-3xl font-black text-[#39FF14]">{soles(quote.totalFare)}</p>
                </div>
                <p className="text-xs text-gray-400 font-mono text-right">{quote.distance.toFixed(1)} km · ~{Math.round(quote.duration)} min</p>
              </div>
              <PrimaryButton busy={busy} onClick={order}>Pedir TAXI</PrimaryButton>
            </div>
          ) : (
            <PrimaryButton busy={busy} disabled={!origin || !destination} onClick={getQuote}>Ver precio</PrimaryButton>
          )
        ) : maxPrice !== null ? (
          <div className="space-y-3">
            <div>
              <p className="text-[10px] font-mono uppercase text-gray-500">Precio máximo</p>
              <p className="text-3xl font-black text-[#39FF14]">{soles(maxPrice)}</p>
              <p className="text-[11px] text-gray-400">Este es el precio tope: nunca te cobraremos más que esto.</p>
            </div>
            <p className="text-xs text-gray-400 font-mono">Te confirmaremos conductor 30 min antes.</p>
            <PrimaryButton busy={busy} onClick={reserve}>Reservar TAXI</PrimaryButton>
          </div>
        ) : (
          <PrimaryButton busy={busy} disabled={!origin || !destination} onClick={getQuote}>Ver precio máximo</PrimaryButton>
        )}
        <ErrorText text={error} />
      </Card>

      {mode === 'programado' && reservations.length > 0 && (
        <Card>
          <p className="text-[10px] font-mono uppercase text-gray-500 tracking-widest">Mis reservas</p>
          {reservations.filter((r) => r.status !== 'cancelled').map((r) => (
            <div key={r.id} className="space-y-1 border-b border-white/10 pb-2 last:border-0 last:pb-0">
              <p className="text-xs text-gray-300">{new Date(r.scheduledAt).toLocaleString('es-PE')}</p>
              <p className="text-[11px] text-gray-500">{r.originAddress} → {r.destAddress}</p>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase text-[#39FF14]">{RESERVATION_LABEL[r.status]} · máx {soles(r.maxPrice)}</span>
                {(r.status === 'pending' || r.status === 'no_driver') && (
                  <GhostButton disabled={busy} onClick={() => cancelReservation(r.id)} className="py-1 px-2 text-[10px]">Cancelar</GhostButton>
                )}
              </div>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
