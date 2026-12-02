/**
 * ZÉNITH — Panel admin: solicitudes de cancelación post-recojo (IN_PROGRESS).
 * Soporte revisa y resuelve: continuar, cancelar, u otra solución.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Check, X, PlayCircle } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiCancellationRequest, CancellationRequestStatus } from '../../api/types';
import { Card, PrimaryButton, GhostButton, ErrorText, Row } from './ui';

const TABS: { key: CancellationRequestStatus; label: string }[] = [
  { key: 'PENDING', label: 'Pendientes' },
  { key: 'RESOLVED_CONTINUE', label: 'Continuadas' },
  { key: 'RESOLVED_CANCELLED', label: 'Canceladas' },
  { key: 'RESOLVED_OTHER', label: 'Otras' },
];

const ROLE_LABEL: Record<string, string> = { SOLICITANTE: 'Cliente', MOTORIZADO: 'Motorizado' };

export default function AdminCancellations() {
  const [tab, setTab] = useState<CancellationRequestStatus>('PENDING');
  const [requests, setRequests] = useState<ApiCancellationRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [noting, setNoting] = useState<{ id: string; resolution: 'CONTINUE' | 'CANCEL' | 'OTHER' } | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async (status: CancellationRequestStatus) => {
    setLoading(true);
    setError('');
    try {
      setRequests(await AdminApi.cancellationRequests(status));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(tab); }, [tab, load]);

  const confirmResolve = (requestId: string, resolution: 'CONTINUE' | 'CANCEL' | 'OTHER') => {
    setBusyId(requestId);
    setError('');
    AdminApi.resolveCancellationRequest(requestId, resolution, note.trim() || undefined)
      .then(() => {
        setNoting(null);
        setNote('');
        return load(tab);
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-1 text-[9px] font-mono uppercase font-bold">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`py-2 rounded-lg border ${tab === t.key ? 'border-[#39FF14] text-[#39FF14] bg-[#39FF14]/10' : 'border-white/10 text-gray-400'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <ErrorText text={error} />

      {loading ? (
        <p className="text-sm text-gray-500 font-mono">Cargando…</p>
      ) : requests.length === 0 ? (
        <Card><p className="text-sm text-gray-400 text-center">No hay solicitudes en este estado.</p></Card>
      ) : (
        <div className="space-y-3">
          {requests.map((r) => (
            <div key={r.id}>
              <Card>
                <Row label="Pedido" value={r.rideId} />
                <Row label="Solicitante" value={ROLE_LABEL[r.requesterRole] || r.requesterRole} />
                {r.reason && <Row label="Motivo" value={r.reason} />}
                <Row label="Pedida" value={new Date(r.createdAt).toLocaleString('es-PE')} />
                {r.status !== 'PENDING' && r.resolutionNote && (
                  <p className="text-xs text-gray-400 font-mono">Nota: {r.resolutionNote}</p>
                )}
                {r.status !== 'PENDING' && r.resolvedAt && (
                  <Row label="Resuelta" value={new Date(r.resolvedAt).toLocaleString('es-PE')} />
                )}

                {r.status === 'PENDING' && (
                  noting?.id === r.id ? (
                    <div className="space-y-2">
                      <input
                        autoFocus
                        className="w-full bg-white/5 border border-white/20 focus:border-[#39FF14]/60 rounded-xl px-3 py-2.5 text-sm outline-none"
                        placeholder="Nota de la resolución (opcional)"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        maxLength={500}
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <GhostButton onClick={() => { setNoting(null); setNote(''); }}>Cancelar</GhostButton>
                        <PrimaryButton
                          busy={busyId === r.id}
                          className={noting.resolution === 'CANCEL' ? '!bg-red-500 hover:!bg-red-600' : undefined}
                          onClick={() => confirmResolve(r.id, noting.resolution)}
                        >
                          Confirmar
                        </PrimaryButton>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2">
                      <GhostButton busy={busyId === r.id} onClick={() => { setNoting({ id: r.id, resolution: 'CONTINUE' }); setNote(''); setError(''); }}>
                        <PlayCircle size={14} />Continuar
                      </GhostButton>
                      <GhostButton busy={busyId === r.id} onClick={() => { setNoting({ id: r.id, resolution: 'OTHER' }); setNote(''); setError(''); }}>
                        <Check size={14} />Otra
                      </GhostButton>
                      <PrimaryButton busy={busyId === r.id} className="!bg-red-500 hover:!bg-red-600" onClick={() => { setNoting({ id: r.id, resolution: 'CANCEL' }); setNote(''); setError(''); }}>
                        <X size={14} />Cancelar
                      </PrimaryButton>
                    </div>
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
