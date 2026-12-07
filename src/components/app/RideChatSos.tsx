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
import { MessageCircle, Siren, Send, CheckCircle2, PhoneCall, ShieldAlert } from 'lucide-react';
import { RidesApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import { useRealtime, usePolling } from '../../api/hooks';
import { currentFix } from '../../api/gps';
import type { ApiChatMessage, EmergencyType, OrderType, ApiRideStatus } from '../../api/types';
import { GhostButton, ErrorText } from './ui';
import EvidenceUpload from './EvidenceUpload';

const SOS_TYPES: { key: EmergencyType; label: string }[] = [
  { key: 'ACCIDENTE', label: 'Accidente' },
  { key: 'ROBO_ASALTO', label: 'Robo o asalto' },
  { key: 'ACOSO', label: 'Acoso' },
  { key: 'AVERIA_VEHICULO', label: 'Avería del vehículo' },
  { key: 'PROBLEMA_CON_CLIENTE', label: 'Problema con el cliente' },
  { key: 'PROBLEMA_CON_MOTORIZADO', label: 'Problema con el conductor' },
  { key: 'OTRO', label: 'Otro' },
];

interface Props {
  rideId: string;
  myUserId: string;
  /** Ubicación de respaldo si el GPS falla al reportar un SOS (ej. el origen del pedido). */
  fallbackLat: number;
  fallbackLng: number;
  /** TAXI (pasajero, viaje en curso) usa el menú de 4 opciones de la Fase 2; todo lo demás, el genérico. */
  orderType?: OrderType;
  role?: 'passenger' | 'driver';
  rideStatus?: ApiRideStatus;
  forgotItemStatus?: 'NONE' | 'PENDING_DRIVER' | 'ACCEPTED' | 'DECLINED';
  /** Para el botón "Llamar a mi contacto" del SOS rojo. */
  emergencyContactPhone?: string | null;
  onRideChanged?: () => void;
}

export default function RideChatSos({
  rideId, myUserId, fallbackLat, fallbackLng,
  orderType, role = 'passenger', rideStatus, forgotItemStatus = 'NONE', emergencyContactPhone, onRideChanged,
}: Props) {
  const [open, setOpen] = useState<'chat' | 'sos' | null>(null);
  const [messages, setMessages] = useState<ApiChatMessage[]>([]);
  const [canSend, setCanSend] = useState(true);
  const [closesAt, setClosesAt] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sosSent, setSosSent] = useState(false);
  const [threatMode, setThreatMode] = useState(false);
  const [pressuredSent, setPressuredSent] = useState(false);
  const [paymentRefusalSent, setPaymentRefusalSent] = useState(false);
  const [confirmingPaymentRefusal, setConfirmingPaymentRefusal] = useState(false);
  const [packageIncidentMenuOpen, setPackageIncidentMenuOpen] = useState(false);
  const [packageIncidentType, setPackageIncidentType] = useState<'ROBO_ASALTO' | 'ACCIDENTE' | null>(null);
  const [packageIncidentSent, setPackageIncidentSent] = useState(false);
  const isTaxiPassenger = role === 'passenger' && orderType === 'TAXI';
  const isTaxiDriver = role === 'driver' && orderType === 'TAXI';
  const isDeliveryDriver = role === 'driver' && orderType === 'DELIVERY';
  const isDeliveryPassenger = role === 'passenger' && orderType === 'DELIVERY';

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

  /** "No me siento segura" / "Me siento amenazada": reporta SOS pero NO termina el viaje (soporte solo acompaña). */
  const reportSosAlert = (type: EmergencyType) => reportSos(type);

  const emergencyEnd = async () => {
    setBusy(true);
    setError('');
    try {
      await RidesApi.emergencyEnd(rideId);
      setOpen(null);
      onRideChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const forgotItem = async () => {
    setBusy(true);
    setError('');
    try {
      await RidesApi.requestForgotItem(rideId);
      onRideChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const respondForgotItem = async (accept: boolean) => {
    setBusy(true);
    setError('');
    try {
      await RidesApi.respondForgotItem(rideId, accept);
      onRideChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reportPressuredCancel = async () => {
    setBusy(true);
    setError('');
    try {
      await RidesApi.reportPressuredCancel(rideId);
      setPressuredSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const breakdownTransfer = async () => {
    setBusy(true);
    setError('');
    try {
      await RidesApi.breakdownTransfer(rideId);
      setOpen(null);
      onRideChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const driverMedicalEmergencyEnd = async () => {
    setBusy(true);
    setError('');
    try {
      await RidesApi.driverMedicalEmergency(rideId);
      setOpen(null);
      onRideChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmPaymentRefusal = async () => {
    setBusy(true);
    setError('');
    try {
      await RidesApi.reportPaymentRefusal(rideId);
      setPaymentRefusalSent(true);
      onRideChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmPackageIncident = async () => {
    if (!packageIncidentType) return;
    setBusy(true);
    setError('');
    try {
      await RidesApi.reportPackageIncident(rideId, packageIncidentType);
      setPackageIncidentSent(true);
      onRideChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {role === 'driver' && orderType === 'TAXI' && forgotItemStatus === 'PENDING_DRIVER' && (
        <div className="bg-error-container border border-zenith-error/30 rounded-zn-md p-3 space-y-2">
          <p className="text-xs text-on-error-container">El cliente dice que se le olvidó algo y pide regresar. Si aceptas, se agrega S/ 1.00 de parada extra.</p>
          <div className="grid grid-cols-2 gap-2">
            <GhostButton type="button" disabled={busy} onClick={() => respondForgotItem(true)}>Regresar (+S/ 1.00)</GhostButton>
            <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-zenith-error" onClick={() => respondForgotItem(false)}>
              No puedo, seguir viaje
            </GhostButton>
          </div>
        </div>
      )}
      {role === 'passenger' && orderType === 'TAXI' && forgotItemStatus === 'PENDING_DRIVER' && (
        <p className="text-[10px] uppercase text-muted-light text-center">Avisamos al conductor, esperando su respuesta…</p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <GhostButton type="button" onClick={() => setOpen(open === 'chat' ? null : 'chat')}>
          <MessageCircle size={14} />Chat
        </GhostButton>
        <GhostButton
          type="button"
          className="!border-zenith-error/40 !text-zenith-error"
          onClick={() => setOpen(open === 'sos' ? null : 'sos')}
        >
          <Siren size={14} />Emergencia
        </GhostButton>
      </div>

      {open === 'chat' && (
        <div className="bg-surface border border-outline rounded-zn-md p-3 space-y-2">
          <div className="max-h-48 overflow-y-auto space-y-1.5">
            {messages.length === 0 && <p className="text-xs text-muted-light text-center py-2">Sin mensajes todavía.</p>}
            {messages.map((m) => (
              <div
                key={m.id}
                className={`text-xs rounded-zn-sm px-2.5 py-1.5 max-w-[85%] ${m.senderId === myUserId ? 'ml-auto bg-primary/15 text-primary' : 'bg-surface-warm text-on-surface-warm'}`}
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
                className="flex-1 bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2 text-xs outline-none text-on-surface-warm placeholder:text-muted-light"
              />
              <button
                type="button"
                disabled={busy}
                onClick={send}
                className="shrink-0 bg-primary disabled:opacity-50 text-on-primary px-3 rounded-zn-md flex items-center justify-center"
              >
                <Send size={14} />
              </button>
            </div>
          ) : (
            <p className="text-[10px] uppercase text-muted-light text-center">
              {closesAt ? 'El chat de este pedido ya cerró.' : 'El chat aún no está disponible.'}
            </p>
          )}
        </div>
      )}

      {open === 'sos' && (
        <div className="bg-error-container border border-zenith-error/30 rounded-zn-md p-3 space-y-2">
          {isTaxiDriver ? (
            threatMode ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-on-error-container">Soporte ya fue avisado con tu ubicación en vivo.</p>
                <a href="tel:105" className="flex items-center justify-center gap-2 bg-zenith-error text-on-zenith-error rounded-zn-md py-2.5 text-xs font-semibold">
                  <PhoneCall size={14} />Llamar 105 (Policía)
                </a>
                {emergencyContactPhone && (
                  <a href={`tel:${emergencyContactPhone}`} className="flex items-center justify-center gap-2 border border-zenith-error/40 text-on-error-container rounded-zn-md py-2.5 text-xs font-semibold">
                    <PhoneCall size={14} />Llamar a mi contacto de emergencia
                  </a>
                )}
                <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setOpen('chat')}>
                  Hablar con soporte
                </GhostButton>
              </div>
            ) : paymentRefusalSent ? (
              <div className="flex items-start gap-2 text-on-error-container">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
                <p className="text-xs">Viaje cerrado. El reporte quedó registrado y la deuda queda a nombre del pasajero, no tuya.</p>
              </div>
            ) : confirmingPaymentRefusal ? (
              <div className="space-y-2">
                <p className="text-xs text-on-error-container">
                  Esto termina el viaje donde estás ahora mismo y cobra solo lo recorrido. A ti te pagamos igual; la deuda
                  queda a nombre del pasajero, no tuya. ¿Confirmas?
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <GhostButton type="button" disabled={busy} onClick={() => setConfirmingPaymentRefusal(false)}>Cancelar</GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-zenith-error" onClick={confirmPaymentRefusal}>
                    Sí, confirmar
                  </GhostButton>
                </div>
              </div>
            ) : (
              <>
                <p className="text-xs text-on-error-container">¿Qué está pasando?</p>
                <div className="grid grid-cols-1 gap-1.5">
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={breakdownTransfer}>
                    Avería / necesito un trasbordo
                  </GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={driverMedicalEmergencyEnd}>
                    Tengo una emergencia de salud
                  </GhostButton>
                  <GhostButton
                    type="button"
                    disabled={busy}
                    className="!border-zenith-error !text-on-zenith-error !bg-zenith-error !text-xs !py-2.5"
                    onClick={() => { void reportSosAlert('AMENAZA'); setThreatMode(true); }}
                  >
                    <ShieldAlert size={14} className="inline mr-1" />El pasajero me amenaza (SOS)
                  </GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setConfirmingPaymentRefusal(true)}>
                    El pasajero no quiere pagar
                  </GhostButton>
                </div>
              </>
            )
          ) : isDeliveryDriver ? (
            paymentRefusalSent ? (
              <div className="flex items-start gap-2 text-on-error-container">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
                <p className="text-xs">Pedido cerrado. Regresaste el paquete; esa deuda es del cliente con el emprendedor, no tuya.</p>
              </div>
            ) : confirmingPaymentRefusal ? (
              <div className="space-y-2">
                <p className="text-xs text-on-error-container">
                  Esto cierra el pedido ahora mismo: no entregas el paquete, lo regresas. Igual te pagamos el reparto;
                  la deuda del cobro queda del cliente con el emprendedor, no tuya. ¿Confirmas?
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <GhostButton type="button" disabled={busy} onClick={() => setConfirmingPaymentRefusal(false)}>Cancelar</GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-zenith-error" onClick={confirmPaymentRefusal}>
                    Sí, confirmar
                  </GhostButton>
                </div>
              </div>
            ) : packageIncidentSent ? (
              <div className="flex items-start gap-2 text-on-error-container">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
                <p className="text-xs">Reporte enviado. No se cobra comisión por este pedido; soporte lo revisa con el emprendedor.</p>
              </div>
            ) : packageIncidentType ? (
              <div className="space-y-2">
                <p className="text-xs text-on-error-container">
                  Sube una foto del robo/accidente antes de confirmar. No se te cobra comisión por este pedido.
                </p>
                <EvidenceUpload rideId={rideId} stage="INCIDENT" label="Foto del robo/accidente" />
                <div className="grid grid-cols-2 gap-2">
                  <GhostButton type="button" disabled={busy} onClick={() => setPackageIncidentType(null)}>Cancelar</GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-zenith-error" onClick={confirmPackageIncident}>
                    Ya subí la foto, confirmar
                  </GhostButton>
                </div>
              </div>
            ) : packageIncidentMenuOpen ? (
              <div className="space-y-2">
                <p className="text-xs text-on-error-container">¿Qué pasó con el paquete?</p>
                <div className="grid grid-cols-1 gap-1.5">
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setPackageIncidentType('ROBO_ASALTO')}>
                    Me robaron el paquete
                  </GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setPackageIncidentType('ACCIDENTE')}>
                    Tuve un accidente con el paquete
                  </GhostButton>
                  <GhostButton type="button" disabled={busy} onClick={() => setPackageIncidentMenuOpen(false)}>Cancelar</GhostButton>
                </div>
              </div>
            ) : (
              <>
                <p className="text-xs text-on-error-container">¿Qué está pasando?</p>
                <div className="grid grid-cols-1 gap-1.5">
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={breakdownTransfer}>
                    Avería / necesito reasignación
                  </GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setPackageIncidentMenuOpen(true)}>
                    Me robaron / tuve accidente con el paquete
                  </GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={driverMedicalEmergencyEnd}>
                    Tengo una emergencia de salud
                  </GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setConfirmingPaymentRefusal(true)}>
                    El cliente no quiere pagar
                  </GhostButton>
                </div>
              </>
            )
          ) : isTaxiPassenger ? (
            threatMode ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-on-error-container">Soporte y tu contacto ya fueron avisados con tu ubicación en vivo.</p>
                <a href="tel:105" className="flex items-center justify-center gap-2 bg-zenith-error text-on-zenith-error rounded-zn-md py-2.5 text-xs font-semibold">
                  <PhoneCall size={14} />Llamar 105 (Policía)
                </a>
                {emergencyContactPhone && (
                  <a href={`tel:${emergencyContactPhone}`} className="flex items-center justify-center gap-2 border border-zenith-error/40 text-on-error-container rounded-zn-md py-2.5 text-xs font-semibold">
                    <PhoneCall size={14} />Llamar a mi contacto
                  </a>
                )}
              </div>
            ) : sosSent ? (
              <div className="flex items-start gap-2 text-on-error-container">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
                <p className="text-xs">Soporte fue notificado con tu ubicación. Te sigue acompañando en vivo.</p>
              </div>
            ) : (
              <>
                <p className="text-xs text-on-error-container">¿Qué está pasando?</p>
                <div className="grid grid-cols-1 gap-1.5">
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={forgotItem}>
                    Me olvidé algo
                  </GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={emergencyEnd}>
                    Tengo una emergencia
                  </GhostButton>
                  <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => reportSosAlert('INSEGURIDAD')}>
                    No me siento segura/o
                  </GhostButton>
                  <GhostButton
                    type="button"
                    disabled={busy}
                    className="!border-zenith-error !text-on-zenith-error !bg-zenith-error !text-xs !py-2.5"
                    onClick={() => { void reportSosAlert('AMENAZA'); setThreatMode(true); }}
                  >
                    <ShieldAlert size={14} className="inline mr-1" />Me siento amenazada/o (SOS)
                  </GhostButton>
                </div>
                {pressuredSent ? (
                  <p className="text-[10px] uppercase text-on-error-container text-center pt-1">Reporte enviado a soporte.</p>
                ) : (
                  <button type="button" disabled={busy} onClick={reportPressuredCancel} className="w-full text-[10px] uppercase text-on-error-container underline pt-1">
                    El conductor me pidió cancelar
                  </button>
                )}
              </>
            )
          ) : isDeliveryPassenger ? (
            <>
              <p className="text-xs text-on-error-container">¿Qué está pasando con tu pedido?</p>
              <div className="grid grid-cols-1 gap-1.5">
                <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setOpen('chat')}>
                  Mi paquete no llegó
                </GhostButton>
                <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setOpen('chat')}>
                  Se equivocó de dirección
                </GhostButton>
                <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setOpen('chat')}>
                  Mi paquete llegó dañado
                </GhostButton>
                <GhostButton type="button" disabled={busy} className="!border-zenith-error/40 !text-on-error-container !text-xs !py-2.5" onClick={() => setOpen('chat')}>
                  Quiero cambiar la dirección
                </GhostButton>
              </div>
            </>
          ) : sosSent ? (
            <div className="flex items-start gap-2 text-on-error-container">
              <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
              <p className="text-xs">Soporte fue notificado con tu ubicación. Si es un riesgo inmediato, llama también a la Policía (105) o SAMU (106).</p>
            </div>
          ) : (
            <>
              <p className="text-xs text-on-error-container">¿Qué está pasando?</p>
              <div className="grid grid-cols-2 gap-1.5">
                {SOS_TYPES.map((t) => (
                  <GhostButton
                    key={t.key}
                    type="button"
                    disabled={busy}
                    className="!border-zenith-error/40 !text-on-error-container !text-[10px] !py-2"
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
