/**
 * ZÉNITH — Mis rutas (Ruta ZÉNITH multipuntos).
 * Pasajero: arma una ruta nueva y ve el estado de las que pidió.
 * Motorizado: ve rutas ofrecidas (aceptar/rechazar) y la que tiene en curso (avanzar parada a parada).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import BuildRoute from './BuildRoute';
import { ZenithRouteApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiZenithRoute, ApiZenithRouteStatus } from '../../api/types';

interface Props {
  isDriver: boolean;
}

const STATUS_LABEL: Record<ApiZenithRouteStatus, string> = {
  SEARCHING_DRIVER: 'Buscando motorizado',
  OFFERED: 'Ofrecida',
  DRIVER_ASSIGNED: 'Motorizado asignado',
  IN_PROGRESS: 'En curso',
  COMPLETED: 'Completada',
  CANCELLED: 'Cancelada',
  NO_DRIVER: 'Sin motorizado disponible',
};

function stopIcon(status: string) {
  if (status === 'DELIVERED') return 'check_circle';
  if (status === 'NOT_DELIVERED') return 'cancel';
  if (status === 'ARRIVED' || status === 'WAITING') return 'pin_drop';
  return 'radio_button_unchecked';
}

export default function MyRoutes({ isDriver }: Props) {
  const [tab, setTab] = useState<'list' | 'build'>('list');
  const [routes, setRoutes] = useState<ApiZenithRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const notDeliveredFile = useRef<File | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRoutes(await ZenithRouteApi.mine());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const act = async (fn: () => Promise<unknown>, id: string) => {
    setBusyId(id);
    setError('');
    try {
      await fn();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const onRequested = () => {
    setTab('list');
    void load();
  };

  const notDelivered = (routeId: string, seq: number) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return;
      notDeliveredFile.current = f;
      void act(() => ZenithRouteApi.notDelivered(routeId, seq, f), routeId);
    };
    input.click();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <span className="material-symbols-outlined text-primary" aria-hidden="true">route</span>
        <h2 className="text-lg font-bold">Ruta ZÉNITH</h2>
      </div>

      {!isDriver && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('list')}
            className={`flex-1 py-2 rounded-zn-md text-sm font-semibold ${tab === 'list' ? 'bg-primary text-on-primary' : 'bg-surface text-on-surface'}`}
          >
            Mis rutas
          </button>
          <button
            type="button"
            onClick={() => setTab('build')}
            className={`flex-1 py-2 rounded-zn-md text-sm font-semibold ${tab === 'build' ? 'bg-primary text-on-primary' : 'bg-surface text-on-surface'}`}
          >
            Armar ruta
          </button>
        </div>
      )}

      {error && <p className="text-error-container bg-zenith-error/90 rounded-zn-sm px-3 py-2 text-sm">{error}</p>}

      {tab === 'build' && !isDriver ? (
        <BuildRoute onRequested={onRequested} />
      ) : loading ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-10 h-10 border-2 border-secondary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : routes.length === 0 ? (
        <p className="text-on-primary/80 text-sm">
          {isDriver ? 'No tienes rutas ofrecidas ni en curso.' : 'Todavía no has pedido ninguna ruta.'}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {routes.map((r) => {
            const currentStop = r.stops.find((s) => s.seq === r.currentStopSeq) || r.stops[0];
            const isBusy = busyId === r.id;
            return (
              <article key={r.id} className="zn-card p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-on-surface">{STATUS_LABEL[r.status]}</span>
                  <span className="font-bold tabular-nums text-on-surface">S/ {r.quotedPrice.toFixed(2)}</span>
                </div>
                <p className="text-xs text-muted-light">{r.stopsCount} parada{r.stopsCount === 1 ? '' : 's'} · {r.totalKm.toFixed(1)} km</p>

                <div className="flex flex-col gap-1.5">
                  {r.stops.map((s) => (
                    <div key={s.seq} className="flex items-center gap-2 text-sm">
                      <span className={`material-symbols-outlined text-[18px] ${s.status === 'DELIVERED' ? 'text-primary' : s.status === 'NOT_DELIVERED' ? 'text-zenith-error' : 'text-muted-light'}`} aria-hidden="true">
                        {stopIcon(s.status)}
                      </span>
                      <span className="text-on-surface truncate">{s.kind === 'PICKUP' ? 'Recojo' : 'Entrega'}: {s.address}</span>
                    </div>
                  ))}
                </div>

                {isDriver && r.status === 'OFFERED' && (
                  <div className="flex gap-2">
                    <button type="button" disabled={isBusy} onClick={() => void act(() => ZenithRouteApi.accept(r.id), r.id)} className="zn-btn-primary flex-1 disabled:opacity-60">
                      {isBusy ? '…' : 'Aceptar'}
                    </button>
                    <button type="button" disabled={isBusy} onClick={() => void act(() => ZenithRouteApi.reject(r.id), r.id)} className="zn-btn-outline flex-1 disabled:opacity-60">
                      Rechazar
                    </button>
                  </div>
                )}

                {isDriver && r.status === 'DRIVER_ASSIGNED' && (
                  <button type="button" disabled={isBusy} onClick={() => void act(() => ZenithRouteApi.start(r.id), r.id)} className="zn-btn-primary disabled:opacity-60">
                    {isBusy ? '…' : 'Iniciar ruta'}
                  </button>
                )}

                {isDriver && r.status === 'IN_PROGRESS' && currentStop && (
                  <div className="flex flex-col gap-2">
                    <p className="text-xs text-muted-light">Parada actual: {currentStop.kind === 'PICKUP' ? 'Recojo' : 'Entrega'} #{currentStop.seq}</p>
                    {currentStop.status === 'PENDING' && (
                      <button type="button" disabled={isBusy} onClick={() => void act(() => ZenithRouteApi.arrive(r.id, currentStop.seq), r.id)} className="zn-btn-primary disabled:opacity-60">
                        {isBusy ? '…' : 'Llegué'}
                      </button>
                    )}
                    {(currentStop.status === 'ARRIVED' || currentStop.status === 'WAITING') && currentStop.kind !== 'PICKUP' && (
                      <div className="flex gap-2">
                        <button type="button" disabled={isBusy} onClick={() => void act(() => ZenithRouteApi.delivered(r.id, currentStop.seq), r.id)} className="zn-btn-primary flex-1 disabled:opacity-60">
                          {isBusy ? '…' : 'Entregado'}
                        </button>
                        <button type="button" disabled={isBusy} onClick={() => notDelivered(r.id, currentStop.seq)} className="zn-btn-outline flex-1 disabled:opacity-60">
                          No entregado
                        </button>
                      </div>
                    )}
                    {(currentStop.status === 'ARRIVED' || currentStop.status === 'WAITING') && currentStop.kind === 'PICKUP' && (
                      <button type="button" disabled={isBusy} onClick={() => void act(() => ZenithRouteApi.delivered(r.id, currentStop.seq), r.id)} className="zn-btn-primary disabled:opacity-60">
                        {isBusy ? '…' : 'Recogido, continuar'}
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
