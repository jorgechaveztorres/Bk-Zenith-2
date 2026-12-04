/**
 * ZÉNITH — Mis Propinas (conductor).
 * Lista de propinas recibidas; permite agradecer (dispara aviso al cliente).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { TipApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiTip } from '../../api/types';

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function DriverTips() {
  const [tips, setTips] = useState<ApiTip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setTips(await TipApi.myTips());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const thank = async (tipId: string) => {
    setBusyId(tipId);
    setError('');
    try {
      await TipApi.thank(tipId);
      setTips((prev) => prev.map((t) => (t.id === tipId ? { ...t, thanked: true } : t)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const todayTotal = tips
    .filter((t) => new Date(t.createdAt).toDateString() === new Date().toDateString())
    .reduce((sum, t) => sum + t.amount, 0);

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-zn-lg bg-surface text-on-surface p-4 flex items-center justify-between">
        <div className="flex flex-col">
          <span className="text-xs text-muted-light">Propinas de hoy</span>
          <span className="text-2xl font-bold tabular-nums">S/ {todayTotal.toFixed(2)}</span>
        </div>
        <span className="material-symbols-outlined text-3xl text-primary" aria-hidden="true">volunteer_activism</span>
      </section>

      {error && <p className="text-error-container bg-zenith-error/90 rounded-zn-sm px-3 py-2 text-sm">{error}</p>}

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-10 h-10 border-2 border-secondary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : tips.length === 0 ? (
        <p className="text-on-primary/80 text-sm">Todavía no has recibido propinas.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {tips.map((t) => (
            <article key={t.id} className="rounded-zn-lg bg-surface text-on-surface p-4 flex items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold tabular-nums">S/ {t.amount.toFixed(2)}</span>
                <span className="text-xs text-muted-light">{t.custody === 'CUSTODY' ? 'En custodia hasta fin de turno' : 'Directa'} · {formatDateTime(t.createdAt)}</span>
              </div>
              {t.thanked ? (
                <span className="text-xs font-semibold text-primary shrink-0">Agradecida</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void thank(t.id)}
                  disabled={busyId === t.id}
                  className="shrink-0 bg-secondary text-on-secondary font-semibold text-sm px-4 py-2 rounded-zn-md disabled:opacity-60"
                >
                  {busyId === t.id ? '…' : 'Decir gracias'}
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
