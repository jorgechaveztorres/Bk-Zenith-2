/**
 * ZÉNITH — Panel admin: escalamientos por espera del cliente en el recojo (10 min).
 * Mismo patrón que AdminCancellations.tsx / AdminSos.tsx.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiWaitEscalation, WaitEscalationStatus } from '../../api/types';
import { Card, PrimaryButton, GhostButton, ErrorText, Row } from './ui';

const TABS: { key: WaitEscalationStatus; label: string }[] = [
  { key: 'PENDING', label: 'Pendientes' },
  { key: 'RESOLVED', label: 'Atendidos' },
];

export default function AdminWaitEscalations() {
  const [tab, setTab] = useState<WaitEscalationStatus>('PENDING');
  const [items, setItems] = useState<ApiWaitEscalation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [resolving, setResolving] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async (status: WaitEscalationStatus) => {
    setLoading(true);
    setError('');
    try {
      setItems(await AdminApi.waitEscalations(status));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(tab); }, [tab, load]);

  const confirmResolve = (id: string) => {
    setBusyId(id);
    setError('');
    AdminApi.resolveWaitEscalation(id, note.trim() || undefined)
      .then(() => { setResolving(null); setNote(''); return load(tab); })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-on-primary/70">
        El motorizado llegó al recojo y el cliente no confirmó en 10 minutos. El pedido NO se cancela solo; aquí decides cómo seguir
        (si hace falta cancelarlo, se hace con el flujo normal de cancelación).
      </p>
      <div className="grid grid-cols-2 gap-1 text-[9px] uppercase font-bold">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`py-2 rounded-zn-sm border ${tab === t.key ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <ErrorText text={error} />

      {loading ? (
        <p className="text-sm text-on-primary/70">Cargando…</p>
      ) : items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay escalamientos en este estado.</p></Card>
      ) : (
        <div className="space-y-3">
          {items.map((e) => (
            <div key={e.id}>
              <Card>
                <Row label="Pedido" value={e.rideId} />
                <Row label="Escalado" value={new Date(e.createdAt).toLocaleString('es-PE')} />
                {e.status === 'RESOLVED' && e.resolutionNote && <p className="text-xs text-muted-light">Nota: {e.resolutionNote}</p>}
                {e.status === 'RESOLVED' && e.resolvedAt && <Row label="Atendido" value={new Date(e.resolvedAt).toLocaleString('es-PE')} />}

                {e.status === 'PENDING' && (
                  resolving === e.id ? (
                    <div className="space-y-2">
                      <input
                        autoFocus
                        className="w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm"
                        placeholder="Qué se decidió (opcional)"
                        value={note}
                        onChange={(ev) => setNote(ev.target.value)}
                        maxLength={500}
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <GhostButton onClick={() => { setResolving(null); setNote(''); }}>Cancelar</GhostButton>
                        <PrimaryButton busy={busyId === e.id} onClick={() => confirmResolve(e.id)}>Confirmar</PrimaryButton>
                      </div>
                    </div>
                  ) : (
                    <GhostButton busy={busyId === e.id} onClick={() => { setResolving(e.id); setNote(''); setError(''); }}>
                      <Check size={14} />Marcar como atendido
                    </GhostButton>
                  )
                )}
              </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
