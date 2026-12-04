/**
 * ZÉNITH — Mis Recompensas (conductor).
 * 6 premios fijos por puntos acumulados (200/400/600/1000/1500/2500).
 * Cada premio se canjea una sola vez, para siempre; los puntos no vencen ni se reinician.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { DriverRewardsApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiDriverReward, ApiDriverRewardRedemption } from '../../api/types';

const LEVEL_ICON: Record<number, string> = {
  1: 'checkroom',
  2: 'back_hand',
  3: 'sports_baseball',
  4: 'oil_barrel',
  5: 'build',
  6: 'backpack',
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function DriverRewards() {
  const [reward, setReward] = useState<ApiDriverReward | null>(null);
  const [redemptions, setRedemptions] = useState<ApiDriverRewardRedemption[]>([]);
  const [tab, setTab] = useState<'ladder' | 'history'>('ladder');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [redeeming, setRedeeming] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [r, h] = await Promise.all([DriverRewardsApi.me(), DriverRewardsApi.myRedemptions()]);
      setReward(r);
      setRedemptions(h);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const handleRedeem = async () => {
    if (!reward || redeeming) return;
    setRedeeming(true);
    setError('');
    try {
      await DriverRewardsApi.redeem();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRedeeming(false);
    }
  };

  if (loading && !reward) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-10 h-10 border-2 border-secondary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!reward) {
    return <p className="text-on-primary/80">{error || 'No se pudo cargar tus recompensas.'}</p>;
  }

  return (
    <div className="flex flex-col gap-5">
      <div role="tablist" aria-label="Recompensas" className="grid grid-cols-2 gap-1 bg-primary-soft rounded-zn-md p-1">
        <button
          role="tab"
          aria-selected={tab === 'ladder'}
          onClick={() => setTab('ladder')}
          className={`py-2 rounded-zn-sm text-sm font-semibold ${tab === 'ladder' ? 'bg-secondary text-on-secondary' : 'text-on-primary'}`}
        >
          Mis recompensas
        </button>
        <button
          role="tab"
          aria-selected={tab === 'history'}
          onClick={() => setTab('history')}
          className={`py-2 rounded-zn-sm text-sm font-semibold ${tab === 'history' ? 'bg-secondary text-on-secondary' : 'text-on-primary'}`}
        >
          Historial de canjes
        </button>
      </div>

      {error && <p className="text-error-container bg-zenith-error/90 rounded-zn-sm px-3 py-2 text-sm">{error}</p>}

      {tab === 'ladder' ? (
        <>
          <section className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-green">Puntos acumulados</span>
            <h1 className="text-3xl font-bold tabular-nums">{reward.points.toLocaleString('es-PE')} puntos</h1>
            <p className="text-sm text-muted-green">Tus puntos nunca vencen ni se reinician</p>
          </section>

          {reward.nextRewardName && (
            <article className="rounded-zn-lg bg-secondary text-on-secondary p-5 shadow-[0_14px_34px_-6px_rgba(8,46,33,0.38)] flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-zn-lg bg-surface text-on-surface flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-2xl" aria-hidden="true">
                    {LEVEL_ICON[reward.nextRewardLevel ?? 1] ?? 'emoji_events'}
                  </span>
                </div>
                <div className="flex flex-col">
                  <span className="text-xs font-medium text-on-surface/70">Próxima recompensa</span>
                  <h2 className="text-lg font-bold">{reward.nextRewardName}</h2>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="w-full h-3 rounded-full bg-surface overflow-hidden" role="progressbar" aria-valuenow={reward.points} aria-valuemin={0} aria-valuemax={reward.nextRewardThreshold ?? 0}>
                  <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.round(reward.progressRatio * 100))}%` }} />
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="tabular-nums font-medium">{reward.points.toLocaleString('es-PE')} / {reward.nextRewardThreshold?.toLocaleString('es-PE')}</span>
                  <span className="tabular-nums text-on-surface/70">Faltan {reward.pointsRemaining.toLocaleString('es-PE')} puntos</span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleRedeem}
                disabled={!reward.canRedeemNext || redeeming}
                className="w-full min-h-12 rounded-zn-lg bg-surface text-on-surface font-semibold flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {!reward.canRedeemNext && <span className="material-symbols-outlined text-lg" aria-hidden="true">lock</span>}
                {redeeming ? 'Canjeando…' : 'Canjear'}
              </button>
            </article>
          )}

          <section className="flex flex-col gap-2">
            <h2 className="font-bold">Tus 6 recompensas</h2>
            <p className="text-sm text-muted-green">Cada premio se entrega una sola vez. No hay ciclos: tus puntos siguen sumando para siempre.</p>
            <ol className="flex flex-col gap-2">
              {reward.ladder.map((item) => {
                const isCurrent = reward.nextRewardLevel === item.level;
                return (
                  <li
                    key={item.level}
                    className={`rounded-zn-lg p-4 flex items-center justify-between gap-3 ${
                      isCurrent ? 'bg-secondary text-on-secondary ring-2 ring-surface' : 'bg-surface text-on-surface'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-11 h-11 rounded-zn-lg flex items-center justify-center shrink-0 ${
                        item.claimed ? 'bg-muted-green text-primary' : isCurrent ? 'bg-surface text-on-surface' : 'bg-outline text-muted-light'
                      }`}>
                        <span className="material-symbols-outlined" aria-hidden="true">{LEVEL_ICON[item.level] ?? 'military_tech'}</span>
                      </div>
                      <div className="flex flex-col">
                        <span className="font-semibold">{item.name}</span>
                        <span className="text-sm opacity-80 tabular-nums">{item.threshold.toLocaleString('es-PE')} puntos</span>
                      </div>
                    </div>
                    {item.claimed ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-muted-green text-primary text-xs font-semibold shrink-0">
                        <span className="material-symbols-outlined text-sm" aria-hidden="true">check_circle</span>
                        Reclamada
                      </span>
                    ) : isCurrent ? (
                      <span className="inline-flex items-center px-3 py-1 rounded-full bg-primary text-on-primary text-xs font-semibold shrink-0">Actual</span>
                    ) : (
                      <span className="w-9 h-9 rounded-full bg-outline text-muted-light flex items-center justify-center shrink-0" aria-label="Bloqueado">
                        <span className="material-symbols-outlined text-lg" aria-hidden="true">lock</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>

          <p className="text-xs text-muted-green">Los puntos se ganan trabajando: viajes completados, 5 estrellas, propinas, Ruta ZÉNITH y semanas sin cancelar.</p>
        </>
      ) : (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-muted-green">Premios reclamados</span>
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-secondary text-on-secondary text-sm font-semibold">
              <span className="material-symbols-outlined text-base" aria-hidden="true">emoji_events</span>
              {redemptions.length} de 6
            </span>
          </div>
          {redemptions.length === 0 ? (
            <p className="text-on-primary/80 text-sm">Todavía no has canjeado ninguna recompensa.</p>
          ) : (
            redemptions.map((r) => (
              <article key={r.id} className="rounded-zn-lg bg-surface text-on-surface p-4 flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-zn-lg bg-secondary text-on-secondary flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined" aria-hidden="true">{LEVEL_ICON[r.level] ?? 'military_tech'}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="font-semibold">{r.rewardName}</span>
                      <span className="text-sm text-muted-light tabular-nums">{r.pointsAtRedeem.toLocaleString('es-PE')} puntos</span>
                    </div>
                  </div>
                  <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold shrink-0 ${
                    r.status === 'DELIVERED' ? 'bg-muted-green text-primary' : 'bg-surface-warm text-on-surface-warm'
                  }`}>
                    {r.status === 'DELIVERED' ? 'Entregado' : 'Pendiente de entrega'}
                  </span>
                </div>
                <div className="pt-2 border-t border-outline text-sm text-muted-light">
                  Canjeado el {formatDate(r.redeemedAt)}
                </div>
              </article>
            ))
          )}
        </section>
      )}
    </div>
  );
}
