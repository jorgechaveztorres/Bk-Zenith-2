/**
 * ZÉNITH — Admin: canjes de recompensas de conductores.
 * Lista los canjes PENDING para marcar como entregados (físicamente, en oficina).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { AdminDriverRewardsApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiDriverRewardRedemption } from '../../api/types';

type Row = ApiDriverRewardRedemption & { driverName: string | null; driverPhone: string | null };

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function AdminRewardRedemptions() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRows(await AdminDriverRewardsApi.pending());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const markDelivered = async (id: string) => {
    setBusyId(id);
    setError('');
    try {
      await AdminDriverRewardsApi.deliver(id);
      setRows((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-lg text-on-primary">Canjes de recompensas pendientes</h2>
        <span className="rounded-full bg-secondary text-on-secondary px-3 py-1 text-sm font-semibold tabular-nums">{rows.length}</span>
      </div>

      {error && <p className="text-error-container bg-zenith-error/90 rounded-zn-sm px-3 py-2 text-sm">{error}</p>}

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-10 h-10 border-2 border-secondary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : rows.length === 0 ? (
        <p className="text-on-primary/80 text-sm">No hay canjes pendientes de entrega.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((r) => (
            <article key={r.id} className="rounded-zn-lg bg-surface text-on-surface p-4 flex items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="font-semibold truncate">{r.driverName ?? 'Conductor'}</span>
                <span className="text-sm text-muted-light">{r.rewardName} · {r.pointsAtRedeem.toLocaleString('es-PE')} pts</span>
                <span className="text-xs text-muted-light">{r.driverPhone ?? 'Sin teléfono'} · Solicitado {formatDateTime(r.redeemedAt)}</span>
              </div>
              <button
                type="button"
                onClick={() => void markDelivered(r.id)}
                disabled={busyId === r.id}
                className="shrink-0 bg-primary text-on-primary font-semibold text-sm px-4 py-2 rounded-zn-md disabled:opacity-60"
              >
                {busyId === r.id ? 'Guardando…' : 'Marcar entregado'}
              </button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
