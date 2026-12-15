/**
 * ZÉNITH — Panel admin: historial completo de pedidos (buscar por ID, nombre, dirección o estado).
 */
import React, { useCallback, useState } from 'react';
import { Search } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiRideListItem } from '../../api/types';
import { Card, ErrorText, soles } from './ui';
import RideHistoryTimeline from './RideHistoryTimeline';

const STATUSES = ['', 'REQUESTED', 'SEARCHING_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP', 'IN_PROGRESS', 'ENDED_EARLY', 'COMPLETED', 'CANCELLED', 'EXPIRED'];

export default function AdminRides() {
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [rides, setRides] = useState<ApiRideListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const [openHistory, setOpenHistory] = useState<string | null>(null);

  const load = useCallback(async (s: string, q: string) => {
    setLoading(true);
    setError('');
    try {
      setRides(await AdminApi.rides({ status: s || undefined, search: q.trim() || undefined }));
      setSearched(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const runSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void load(status, search);
  };

  return (
    <div className="space-y-3">
      <form onSubmit={runSearch} className="space-y-2">
        <div className="flex gap-2">
          <input
            className="flex-1 bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm placeholder:text-muted-light"
            placeholder="ID, nombre o dirección"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="submit" className="zn-btn-icon" aria-label="Buscar"><Search size={18} /></button>
        </div>
        <select
          className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-xs outline-none text-on-surface-warm"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          {STATUSES.map((s) => <option key={s} value={s}>{s || 'Todos los estados'}</option>)}
        </select>
      </form>

      <ErrorText text={error} />

      {loading ? (
        <p className="text-sm text-on-primary/70">Buscando…</p>
      ) : !searched ? (
        <Card><p className="text-sm text-muted-light text-center">Busca por ID, nombre, dirección o filtra por estado.</p></Card>
      ) : rides.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">Sin resultados.</p></Card>
      ) : (
        <div className="space-y-2">
          {rides.map((r) => (
            <div key={r.id}>
              <Card className="!gap-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] text-muted-light truncate">{r.id}</p>
                  <span className="text-[9px] uppercase text-primary shrink-0">{r.status}</span>
                </div>
                <p className="text-sm font-bold truncate">{r.passengerName || '—'} {r.driverName ? `↔ ${r.driverName}` : ''}</p>
                <p className="text-xs text-muted-light truncate">{r.originAddress} → {r.destinationAddress}</p>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-primary">{soles(r.protectedPrice)}</p>
                  <p className="text-[9px] text-muted-light">{new Date(r.createdAt).toLocaleString('es-PE')}</p>
                </div>
                <button
                  type="button"
                  className="self-start text-[11px] underline text-primary"
                  aria-expanded={openHistory === r.id}
                  onClick={() => setOpenHistory(openHistory === r.id ? null : r.id)}
                >
                  {openHistory === r.id ? 'Ocultar pasos' : 'Ver pasos del pedido'}
                </button>
                {openHistory === r.id && <RideHistoryTimeline rideId={r.id} />}
              </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
