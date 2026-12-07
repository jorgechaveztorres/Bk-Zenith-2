/**
 * ZÉNITH — Panel admin: chat de soporte en vivo. Lista pedidos con chat activo
 * (o recién cerrado, dentro de los 30 min de gracia) para entrar a leer sin
 * necesitar el ID del pedido de antemano. Solo lectura (ver chat.service.ts:
 * soporte lee pero no escribe en el chat del pedido).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { MessageSquare, ArrowLeft, RefreshCw } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiChatThread, ApiChatMessage } from '../../api/types';
import { Card, ErrorText, GhostButton } from './ui';

const STATUS_LABEL: Record<string, string> = {
  DRIVER_ASSIGNED: 'Conductor asignado',
  DRIVER_ARRIVING: 'Conductor en camino',
  WAITING_FOR_OTP: 'En el punto de recojo',
  IN_PROGRESS: 'En curso',
  COMPLETED: 'Entregado (cerrando pronto)',
  CANCELLED: 'Cancelado (cerrando pronto)',
};

function ThreadView({ rideId, onBack }: { rideId: string; onBack: () => void }) {
  const [messages, setMessages] = useState<ApiChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setMessages(await AdminApi.rideChatMessages(rideId));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [rideId]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <GhostButton onClick={onBack} className="!py-1.5 !px-3 !text-xs"><ArrowLeft size={14} />Volver</GhostButton>
        <GhostButton onClick={load} busy={loading} className="!py-1.5 !px-3 !text-xs"><RefreshCw size={14} />Actualizar</GhostButton>
      </div>
      <ErrorText text={error} />
      <Card>
        <p className="text-[10px] uppercase text-muted-light">Pedido {rideId}</p>
        <div className="space-y-2 max-h-[60vh] overflow-y-auto">
          {messages.length === 0 && !loading ? (
            <p className="text-sm text-muted-light text-center">Sin mensajes.</p>
          ) : messages.map((m) => (
            <div key={m.id} className={`rounded-zn-md px-3 py-2 text-xs max-w-[85%] ${m.senderRole === 'SOLICITANTE' ? 'bg-surface-warm self-start' : m.senderRole === 'SYSTEM' ? 'bg-muted-light/20 mx-auto text-center' : 'bg-primary/10 ml-auto'}`}>
              <p className="font-bold text-[10px] uppercase text-muted-light">
                {m.senderRole === 'SOLICITANTE' ? 'Cliente' : m.senderRole === 'SYSTEM' ? 'Sistema' : 'Conductor'} · {m.senderName || '—'}
              </p>
              <p className="text-on-surface">{m.message}</p>
              <p className="text-[9px] text-muted-light">{new Date(m.createdAt).toLocaleString('es-PE')}</p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

export default function AdminChats() {
  const [threads, setThreads] = useState<ApiChatThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openRideId, setOpenRideId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setThreads(await AdminApi.activeChatThreads());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (openRideId) return <ThreadView rideId={openRideId} onBack={() => setOpenRideId(null)} />;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs uppercase font-bold text-muted-light flex items-center gap-1.5"><MessageSquare size={14} />Chats activos</p>
        <GhostButton onClick={load} busy={loading} className="!py-1.5 !px-3 !text-xs"><RefreshCw size={14} />Actualizar</GhostButton>
      </div>

      <ErrorText text={error} />

      {loading ? (
        <p className="text-sm text-on-primary/70">Cargando…</p>
      ) : threads.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay chats activos ahora mismo.</p></Card>
      ) : (
        <div className="space-y-2">
          {threads.map((t) => (
            <button key={t.rideId} type="button" onClick={() => setOpenRideId(t.rideId)} className="w-full text-left">
              <Card className="!gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-sm truncate">{t.passengerName || 'Cliente'} ↔ {t.driverName || 'Conductor'}</p>
                  <span className="text-[9px] uppercase text-muted-light shrink-0">{t.messageCount} msj.</span>
                </div>
                <p className="text-[10px] uppercase text-primary">{STATUS_LABEL[t.status] || t.status}</p>
                {t.lastMessage && <p className="text-xs text-muted-light truncate">{t.lastMessage}</p>}
                {t.lastMessageAt && <p className="text-[9px] text-muted-light">{new Date(t.lastMessageAt).toLocaleString('es-PE')}</p>}
              </Card>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
