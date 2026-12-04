/**
 * ZÉNITH — Mi Reputación (pasajero).
 * Nivel, puntos, beneficios y canje de viaje gratis.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { TipApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiReputation, TipLevel } from '../../api/types';

const LEVEL_LABEL: Record<TipLevel, string> = {
  BUENO: 'Buen pasajero',
  ESTRELLA: 'Pasajero estrella',
  SOLIDARIO: 'Pasajero solidario',
};

const LEVEL_ICON: Record<TipLevel, string> = {
  BUENO: 'thumb_up',
  ESTRELLA: 'star',
  SOLIDARIO: 'volunteer_activism',
};

export default function PassengerReputation() {
  const [rep, setRep] = useState<ApiReputation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [redeeming, setRedeeming] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRep(await TipApi.reputation());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const redeem = async () => {
    setRedeeming(true);
    setError('');
    try {
      await TipApi.redeemFreeRide();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRedeeming(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-10 h-10 border-2 border-secondary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!rep) {
    return <p className="text-error-container bg-zenith-error/90 rounded-zn-sm px-3 py-2 text-sm">{error || 'No se pudo cargar tu reputación.'}</p>;
  }

  const progressPct = rep.nextLevelAt ? Math.min(100, Math.round((rep.points / rep.nextLevelAt) * 100)) : 100;

  return (
    <div className="flex flex-col gap-4">
      {error && <p className="text-error-container bg-zenith-error/90 rounded-zn-sm px-3 py-2 text-sm">{error}</p>}

      <section className="rounded-zn-lg bg-surface text-on-surface p-5 flex flex-col items-center gap-2 text-center">
        <span className="material-symbols-outlined text-5xl text-primary" aria-hidden="true">{LEVEL_ICON[rep.level]}</span>
        <h2 className="text-lg font-bold">{rep.levelLabel || LEVEL_LABEL[rep.level]}</h2>
        <p className="text-sm text-muted-light tabular-nums">{rep.points} pts</p>
        {rep.nextLevelAt ? (
          <div className="w-full flex flex-col gap-1 mt-2">
            <div className="h-2 rounded-full bg-outline overflow-hidden">
              <div className="h-full bg-primary" style={{ width: `${progressPct}%` }} />
            </div>
            <span className="text-xs text-muted-light">Faltan {Math.max(0, rep.nextLevelAt - rep.points)} pts para el siguiente nivel</span>
          </div>
        ) : (
          <span className="text-xs text-muted-light mt-2">Nivel máximo alcanzado</span>
        )}
      </section>

      {rep.freeRideCredits > 0 && (
        <section className="rounded-zn-lg bg-secondary text-on-secondary p-4 flex items-center justify-between gap-3">
          <div className="flex flex-col">
            <span className="font-semibold">{rep.freeRideCredits} viaje{rep.freeRideCredits === 1 ? '' : 's'} gratis disponible{rep.freeRideCredits === 1 ? '' : 's'}</span>
            <span className="text-xs opacity-80">Canjéalo en tu próximo pedido de taxi</span>
          </div>
          <button
            type="button"
            onClick={() => void redeem()}
            disabled={redeeming}
            className="shrink-0 bg-primary text-on-primary font-semibold text-sm px-4 py-2 rounded-zn-md disabled:opacity-60"
          >
            {redeeming ? '…' : 'Canjear'}
          </button>
        </section>
      )}

      {rep.benefits && rep.benefits.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-on-primary/90 px-1">Beneficios de tu nivel</h3>
          {rep.benefits.map((b, i) => (
            <div key={i} className="rounded-zn-md bg-surface text-on-surface p-3 flex items-center gap-3">
              <span className="material-symbols-outlined text-primary" aria-hidden="true">check_circle</span>
              <span className="text-sm">{b.description}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
