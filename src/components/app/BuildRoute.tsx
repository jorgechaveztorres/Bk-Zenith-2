/**
 * ZÉNITH — Ruta ZÉNITH Multipuntos: arma una ruta con recojo + varias entregas,
 * cotiza y la solicita.
 */
import React, { useState } from 'react';
import AddressPicker from './AddressPicker';
import { ZenithRouteApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiZenithRoute, ApiZenithRouteQuote, Place } from '../../api/types';

interface Props {
  onRequested?: (route: ApiZenithRoute) => void;
}

export default function BuildRoute({ onRequested }: Props) {
  const [pickup, setPickup] = useState<Place | null>(null);
  const [dropoffs, setDropoffs] = useState<(Place | null)[]>([null]);
  const [quote, setQuote] = useState<ApiZenithRouteQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState('');

  const validDropoffs = dropoffs.filter((d): d is Place => d !== null);
  const canQuote = pickup !== null && validDropoffs.length > 0;

  const addStop = () => setDropoffs((d) => [...d, null]);
  const removeStop = (idx: number) => setDropoffs((d) => d.filter((_, i) => i !== idx));
  const setStop = (idx: number) => (p: Place) => setDropoffs((d) => d.map((x, i) => (i === idx ? p : x)));

  const getQuote = async () => {
    if (!pickup || validDropoffs.length === 0) return;
    setBusy(true);
    setError('');
    setQuote(null);
    try {
      const q = await ZenithRouteApi.quote(pickup, validDropoffs);
      setQuote(q);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!pickup || validDropoffs.length === 0) return;
    setRequesting(true);
    setError('');
    try {
      const route = await ZenithRouteApi.request(pickup, validDropoffs);
      onRequested?.(route);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <span className="material-symbols-outlined text-primary" aria-hidden="true">route</span>
        <h2 className="text-lg font-bold">Ruta ZÉNITH</h2>
      </div>
      <p className="text-sm text-on-primary/80">Arma una ruta con un recojo y varias entregas, cotiza y pide tu motorizado.</p>

      {error && <p className="text-error-container bg-zenith-error/90 rounded-zn-sm px-3 py-2 text-sm">{error}</p>}

      <section className="zn-card p-4 flex flex-col gap-4">
        <AddressPicker label="Punto de recojo" value={pickup} onChange={setPickup} allowGps />

        {dropoffs.map((d, idx) => (
          <div key={idx} className="flex items-start gap-2">
            <div className="flex-1">
              <AddressPicker label={`Entrega ${idx + 1}`} value={d} onChange={setStop(idx)} />
            </div>
            {dropoffs.length > 1 && (
              <button
                type="button"
                onClick={() => removeStop(idx)}
                className="mt-6 zn-btn-icon"
                aria-label="Quitar parada"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
              </button>
            )}
          </div>
        ))}

        <button type="button" onClick={addStop} className="zn-btn-outline text-sm self-start">
          + Agregar otra entrega
        </button>

        <button
          type="button"
          onClick={() => void getQuote()}
          disabled={!canQuote || busy}
          className="zn-btn-primary disabled:opacity-60"
        >
          {busy ? 'Cotizando…' : 'Cotizar ruta'}
        </button>
      </section>

      {quote && (
        <section className="zn-card p-4 flex flex-col gap-2">
          <h3 className="font-semibold text-on-surface">Resumen de la cotización</h3>
          <div className="flex justify-between text-sm"><span className="text-muted-light">Distancia total</span><span className="tabular-nums">{quote.totalKm.toFixed(1)} km</span></div>
          <div className="flex justify-between text-sm"><span className="text-muted-light">Paradas</span><span className="tabular-nums">{quote.stopsCount}</span></div>
          <div className="flex justify-between text-sm"><span className="text-muted-light">Tarifa base</span><span className="tabular-nums">S/ {quote.basePrice.toFixed(2)}</span></div>
          {quote.extraKmPrice > 0 && <div className="flex justify-between text-sm"><span className="text-muted-light">Km extra</span><span className="tabular-nums">S/ {quote.extraKmPrice.toFixed(2)}</span></div>}
          {quote.extraStopsPrice > 0 && <div className="flex justify-between text-sm"><span className="text-muted-light">Paradas extra</span><span className="tabular-nums">S/ {quote.extraStopsPrice.toFixed(2)}</span></div>}
          <div className="flex justify-between text-base font-bold border-t border-outline pt-2 mt-1">
            <span>Total</span><span className="tabular-nums">S/ {quote.quotedPrice.toFixed(2)}</span>
          </div>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={requesting}
            className="zn-btn-primary mt-2 disabled:opacity-60"
          >
            {requesting ? 'Solicitando…' : 'Pedir ruta'}
          </button>
        </section>
      )}
    </div>
  );
}
