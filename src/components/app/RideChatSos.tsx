/**
 * ZÉNITH — Chat del pedido + botón de emergencia (SOS), compartido por cliente y motorizado.
 * Reemplaza en los hechos a Chat.tsx/SOSButton.tsx (huérfanos, Firestore, nunca montados:
 * App.tsx ya es "versión MySQL/cPanel, sin Firebase"): este es el que de verdad se usa,
 * sobre los endpoints MySQL que soporte también puede leer desde el panel admin.
 *
 * Nota sobre llamadas telefónicas (#9 del audit): no existe infraestructura de
 * enmascaramiento de números (tipo proxy/Twilio) y este módulo no la inventa. El chat
 * de aquí es la vía recomendada; la llamada directa (tel:) sigue disponible tal cual
 * estaba, con esa limitación conocida y documentada.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { MessageCircle, Siren, Send, CheckCircle2 } from 'lucide-react';
import { RidesApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import { useRealtime, usePolling } from '../../api/hooks';
import { currentFix } from '../../api/gps';
import type { ApiChatMessage, EmergencyType } from '../../api/types';
import { GhostButton, ErrorText } from './ui';

const SOS_TYPES: { key: EmergencyType; label: string }[] = [
  { key: 'ACCIDENTE', label: 'Accidente' },
  { key: 'ROBO_ASALTO', label: 'Robo o asalto' },
  { key: 'ACOSO', label: 'Acoso' },
  { key: 'AVERIA_VEHICULO', label: 'Avería del vehículo' },
  { key: 'PROBLEMA_CON_CLIENTE', label: 'Problema con el cliente' },
  { key: 'PROBLEMA_CON_MOTORIZADO', label: 'Problema con el motorizado' },
  { key: 'OTRO', label: 'Otro' },
];

interface Props {
  rideId: string;
  myUserId: string;
  /** Ubicación de respaldo si el GPS falla al reportar un SOS (ej. el origen del pedido). */
  fallbackLat: number;
  fallbackLng: number;
}

export default function RideChatSos({ rideId, myUserId, fallbackLat, fallbackLng }: Props) {
  const [open, setOpen] = useState<'chat' | 'sos' | null>(null);
  const [messages, setMessages] = useState<ApiChatMessage[]>([]);
  const [canSend, setCanSend] = useState(true);
  const [closesAt, setClosesAt] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sosSent, setSosSent] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await RidesApi.chatMessages(rideId);
      setMessages(r.messages);
      setCanSend(r.canSend);
      setClosesAt(r.closesAt);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [rideId]);

  useEffect(() => { if (open === 'chat') void load(); }, [open, load]);
  useRealtime((ev) => { if (ev.type === 'chat' && ev.rideId === rideId) void load(); });
  usePolling(() => load(), open === 'chat', 5000, 15000);

  const send = async () => {
    const msg = text.trim();
    if (!msg || busy) return;
    setBusy(true);
    setError('');
    try {
      await RidesApi.sendChatMessage(rideId, msg);
      setText('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reportSos = async (type: EmergencyType) => {
    setBusy(true);
    setError('');
    try {
      let lat = fallbackLat;
      let lng = fallbackLng;
      try {
        const fix = await currentFix();
        lat = fix.lat;
        lng = fix.lng;
      } catch {
        // Sin GPS disponible: se reporta igual con la ubicación de respaldo, no se bloquea la emergencia.
      }
      await RidesApi.reportSos({ rideId, emergencyType: type, lat, lng });
      setSosSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <GhostButton type="button" onClick={() => setOpen(open === 'chat' ? null : 'chat')}>
          <MessageCircle size={14} />Chat
        </GhostButton>
        <GhostButton
          type="button"
          className="!border-red-500/40 !text-red-400"
          onClick={() => setOpen(open === 'sos' ? null : 'sos')}
        >
          <Siren size={14} />Emergencia
        </GhostButton>
      </div>

      {open === 'chat' && (
        <div className="bg-white/5 border border-white/10 rounded-xl p-3 space-y-2">
          <div className="max-h-48 overflow-y-auto space-y-1.5">
            {messages.length === 0 && <p className="text-xs text-gray-500 text-center py-2">Sin mensajes todavía.</p>}
            {messages.map((m) => (
              <div
                key={m.id}
                className={`text-xs rounded-lg px-2.5 py-1.5 max-w-[85%] ${m.senderId === myUserId ? 'ml-auto bg-[#39FF14]/15 text-[#39FF14]' : 'bg-white/10 text-gray-200'}`}
              >
                <p>{m.message}</p>
              </div>
            ))}
          </div>
          {canSend ? (
            <div className="flex gap-2">
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void send(); }}
                maxLength={1000}
                placeholder="Escribe un mensaje…"
                className="flex-1 bg-white/5 border border-white/10 focus:border-[#39FF14]/60 rounded-xl px-3 py-2 text-xs outline-none"
              />
              <button
                type="button"
                disabled={busy}
                onClick={send}
                className="shrink-0 bg-[#39FF14] disabled:opacity-50 text-black px-3 rounded-xl flex items-center justify-center"
              >
                <Send size={14} />
              </button>
            </div>
          ) : (
            <p className="text-[10px] font-mono uppercase text-gray-500 text-center">
              {closesAt ? 'El chat de este pedido ya cerró.' : 'El chat aún no está disponible.'}
            </p>
          )}
        </div>
      )}

      {open === 'sos' && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 space-y-2">
          {sosSent ? (
            <div className="flex items-start gap-2 text-red-300">
              <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
              <p className="text-xs">Soporte fue notificado con tu ubicación. Si es un riesgo inmediato, llama también a la Policía (105) o SAMU (106).</p>
            </div>
          ) : (
            <>
              <p className="text-xs text-red-300">¿Qué está pasando?</p>
              <div className="grid grid-cols-2 gap-1.5">
                {SOS_TYPES.map((t) => (
                  <GhostButton
                    key={t.key}
                    type="button"
                    disabled={busy}
                    className="!border-red-500/40 !text-red-300 !text-[10px] !py-2"
                    onClick={() => reportSos(t.key)}
                  >
                    {t.label}
                  </GhostButton>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      <ErrorText text={error} />
    </div>
  );
}
