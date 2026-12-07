/**
 * ZÉNITH — Propina al terminar el pedido.
 * Antes no existía ningún paso para esto (el backend ya tenía TipApi.give, pero
 * ninguna pantalla lo llamaba). El cliente elige un monto y cómo se la da al
 * motorizado: en mano (efectivo/Yape/Plin directo) o por la app (se le deposita
 * el lunes junto con lo demás en custodia — mismo patrón que la comisión).
 */
import React, { useState } from 'react';
import { TipApi } from '../../api/endpoints';
import { errorMessage, ApiError } from '../../api/http';
import { soles, PaymentMethodIcon, PrimaryButton, GhostButton, ErrorText } from './ui';

const QUICK_AMOUNTS = [2, 5, 10];

export default function TipScreen({ rideId }: { rideId: string }) {
  const [amount, setAmount] = useState<number | null>(null);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<'given' | 'skipped' | 'already' | null>(null);

  if (done) {
    return (
      <div className="rounded-zn-lg bg-surface-warm border border-outline-warm p-4 text-center text-sm text-on-surface">
        {done === 'given' && '¡Gracias por tu propina!'}
        {done === 'skipped' && 'Sin propina esta vez, gracias por viajar con ZÉNITH.'}
        {done === 'already' && 'Ya dejaste propina en este pedido.'}
      </div>
    );
  }

  const chosen = custom.trim() ? Number(custom) : amount;
  const validAmount = typeof chosen === 'number' && Number.isFinite(chosen) && chosen > 0;

  const give = async (custody: 'DIRECT' | 'CUSTODY') => {
    if (!validAmount) return;
    setBusy(true);
    setError('');
    try {
      await TipApi.give(rideId, Math.round(chosen * 100) / 100, custody);
      setDone('given');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setDone('already');
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-zn-lg bg-surface-warm border border-outline-warm p-4 flex flex-col gap-3">
      <p className="text-sm font-bold text-on-surface">¿Le dejas propina al motorizado?</p>

      <div className="grid grid-cols-4 gap-2">
        {QUICK_AMOUNTS.map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => { setAmount(n); setCustom(''); }}
            className={`py-2 rounded-zn-md border text-sm font-bold ${amount === n && !custom ? 'border-primary text-primary bg-surface' : 'border-outline text-muted-light'}`}
          >
            {soles(n)}
          </button>
        ))}
        <input
          value={custom}
          onChange={(e) => { setCustom(e.target.value.replace(/[^0-9.]/g, '')); setAmount(null); }}
          placeholder="Otro"
          inputMode="decimal"
          className={`py-2 rounded-zn-md border text-sm font-bold text-center ${custom ? 'border-primary text-primary bg-surface' : 'border-outline text-muted-light'}`}
        />
      </div>

      <ErrorText text={error} />

      <div className="grid grid-cols-2 gap-2">
        <GhostButton disabled={!validAmount || busy} onClick={() => void give('DIRECT')} className="flex-col gap-1.5 py-3">
          <span className="flex items-center gap-1">
            <PaymentMethodIcon method="cash" size={16} /><PaymentMethodIcon method="yape" size={16} /><PaymentMethodIcon method="plin" size={16} />
          </span>
          <span className="normal-case">En mano (efectivo/Yape/Plin)</span>
        </GhostButton>
        <PrimaryButton disabled={!validAmount} busy={busy} onClick={() => void give('CUSTODY')} className="flex-col gap-1.5 py-3">
          <span className="normal-case">Por la app (se la pagamos el lunes)</span>
        </PrimaryButton>
      </div>

      <button type="button" disabled={busy} className="text-xs text-muted-light underline self-center" onClick={() => setDone('skipped')}>
        Sin propina, gracias
      </button>
    </div>
  );
}
