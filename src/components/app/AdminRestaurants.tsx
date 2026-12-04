/**
 * ZÉNITH — Panel admin: moderación de restaurantes (el dueño crea/edita el suyo;
 * admin solo activa/desactiva en la plataforma).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Store, Power } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiRestaurantAdmin } from '../../api/types';
import { Card, ErrorText, GhostButton, PrimaryButton } from './ui';

export default function AdminRestaurants() {
  const [restaurants, setRestaurants] = useState<ApiRestaurantAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setRestaurants(await AdminApi.restaurants());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const toggle = (r: ApiRestaurantAdmin) => {
    setBusyId(r.id);
    setError('');
    (r.isActive ? AdminApi.deactivateRestaurant(r.id) : AdminApi.activateRestaurant(r.id))
      .then(() => load())
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  return (
    <div className="space-y-3">
      <p className="text-xs uppercase font-bold text-muted-light flex items-center gap-1.5"><Store size={14} />Restaurantes</p>
      <ErrorText text={error} />
      {loading ? (
        <p className="text-sm text-on-primary/70">Cargando…</p>
      ) : restaurants.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay restaurantes registrados todavía.</p></Card>
      ) : (
        <div className="space-y-2">
          {restaurants.map((r) => (
            <div key={r.id}>
              <Card className="!gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-sm truncate">{r.name}</p>
                  {!r.isActive && <span className="text-[9px] uppercase text-zenith-error border border-zenith-error/40 rounded-zn-sm px-2 py-1 shrink-0">Desactivado</span>}
                </div>
                <p className="text-xs text-muted-light truncate">{r.address}{r.city ? ` · ${r.city}` : ''}</p>
                {r.phone && <p className="text-xs text-muted-light">{r.phone}</p>}
                <p className="text-[9px] text-muted-light">{r.isOpen ? 'Abierto por el dueño' : 'Cerrado por el dueño'}</p>
                {r.isActive ? (
                  <GhostButton busy={busyId === r.id} onClick={() => toggle(r)} className="!bg-zenith-error/10 !text-zenith-error">
                    <Power size={14} />Desactivar
                  </GhostButton>
                ) : (
                  <PrimaryButton busy={busyId === r.id} onClick={() => toggle(r)}>
                    <Power size={14} />Activar
                  </PrimaryButton>
                )}
              </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
