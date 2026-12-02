/**
 * ZÉNITH — Panel admin: eventos SOS y lectura del chat de un pedido (soporte).
 * Mismo patrón que AdminCancellations.tsx / AdminTopups.tsx.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiSosEvent, ApiChatMessage } from '../../api/types';
import { Card, PrimaryButton, GhostButton, ErrorText, Row } from './ui';

const TABS: { key: 'PENDING' | 'RESOLVED'; label: string }[] = [
  { key: 'PENDING', label: 'Pendientes' },
  { key: 'RESOLVED', label: 'Atendidas' },
];

const TYPE_LABEL: Record<string, string> = {
  ACCIDENTE: 'Accidente',
  ROBO_ASALTO: 'Robo o asalto',
  ACOSO: 'Acoso',
  AVERIA_VEHICULO: 'Avería del vehículo',
  PROBLEMA_CON_CLIENTE: 'Problema con el cliente',
  PROBLEMA_CON_MOTORIZADO: 'Problema con el motorizado',
  OTRO: 'Otro',
};

const ROLE_LABEL: Record<string, string> = { SOLICITANTE: 'Cliente', MOTORIZADO: 'Motorizado' };

export default function AdminSos() {
  const [tab, setTab] = useState<'PENDING' | 'RESOLVED'>('PENDING');
  const [events, setEvents] = useState<ApiSosEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [resolving, setResolving] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(async (status: 'PENDING' | 'RESOLVED') => {
    setLoading(true);
    setError('');
    try {
      setEvents(await AdminApi.sosEvents(status));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(tab); }, [tab, load]);

  const confirmResolve = (eventId: string) => {
    setBusyId(eventId);
    setError('');
    AdminApi.resolveSosEvent(eventId, note.trim() || undefined)
      .then(() => { setResolving(null); setNote(''); return load(tab); })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  // ------------------------------------------------------------ Lector de chat por pedido
  const [rideIdLookup, setRideIdLookup] = useState('');
  const [chatMessages, setChatMessages] = useState<ApiChatMessage[] | null>(null);
  const [chatError, setChatError] = useState('');
  const [chatBusy, setChatBusy] = useState(false);

  const lookupChat = async () => {
    const rideId = rideIdLookup.trim();
    if (!rideId) return;
    setChatBusy(true);
    setChatError('');
    setChatMessages(null);
    try {
      setChatMessages(await AdminApi.rideChatMessages(rideId));
    } catch (err) {
      setChatError(errorMessage(err));
    } finally {
      setChatBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-black uppercase text-red-400 mb-2">Eventos SOS</h3>
        <div className="grid grid-cols-2 gap-1 text-[9px] font-mono uppercase font-bold mb-3">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`py-2 rounded-lg border ${tab === t.key ? 'border-red-400 text-red-400 bg-red-400/10' : 'border-white/10 text-gray-400'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <ErrorText text={error} />

        {loading ? (
          <p className="text-sm text-gray-500 font-mono">Cargando…</p>
        ) : events.length === 0 ? (
          <Card><p className="text-sm text-gray-400 text-center">No hay eventos en este estado.</p></Card>
        ) : (
          <div className="space-y-3">
            {events.map((e) => (
              <div key={e.id}>
                <Card>
                  <Row label="Tipo" value={TYPE_LABEL[e.emergencyType] || e.emergencyType} />
                  <Row label="Reportó" value={ROLE_LABEL[e.userRole] || e.userRole} />
                  {e.rideId && <Row label="Pedido" value={e.rideId} />}
                  <Row label="Ubicación" value={`${e.lat.toFixed(5)}, ${e.lng.toFixed(5)}`} />
                  {e.comment && <Row label="Comentario" value={e.comment} />}
                  <Row label="Reportado" value={new Date(e.createdAt).toLocaleString('es-PE')} />
                  {e.resolved && e.resolutionNote && <p className="text-xs text-gray-400 font-mono">Nota: {e.resolutionNote}</p>}
                  {e.resolved && e.resolvedAt && <Row label="Atendida" value={new Date(e.resolvedAt).toLocaleString('es-PE')} />}

                  {!e.resolved && (
                    resolving === e.id ? (
                      <div className="space-y-2">
                        <input
                          autoFocus
                          className="w-full bg-white/5 border border-white/20 focus:border-[#39FF14]/60 rounded-xl px-3 py-2.5 text-sm outline-none"
                          placeholder="Nota de atención (opcional)"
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
                        <Check size={14} />Marcar como atendida
                      </GhostButton>
                    )
                  )}
                </Card>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 className="text-sm font-black uppercase text-[#39FF14] mb-2">Leer chat de un pedido</h3>
        <div className="flex gap-2 mb-3">
          <input
            value={rideIdLookup}
            onChange={(e) => setRideIdLookup(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void lookupChat(); }}
            placeholder="ID del pedido"
            className="flex-1 bg-white/5 border border-white/10 focus:border-[#39FF14]/60 rounded-xl px-3 py-2.5 text-sm outline-none font-mono"
          />
          <button
            type="button"
            disabled={chatBusy}
            onClick={lookupChat}
            className="shrink-0 bg-[#39FF14] disabled:opacity-50 text-black px-4 rounded-xl flex items-center justify-center"
          >
            <Search size={16} />
          </button>
        </div>
        <ErrorText text={chatError} />
        {chatMessages && (
          <Card>
            {chatMessages.length === 0 ? (
              <p className="text-sm text-gray-400 text-center">Este pedido no tiene mensajes.</p>
            ) : (
              <div className="space-y-1.5 max-h-72 overflow-y-auto">
                {chatMessages.map((m) => (
                  <div key={m.id} className="text-xs bg-white/5 rounded-lg px-2.5 py-1.5">
                    <p className="text-[10px] font-mono uppercase text-gray-500">{ROLE_LABEL[m.senderRole] || m.senderRole} · {new Date(m.createdAt).toLocaleString('es-PE')}</p>
                    <p>{m.message}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
