/**
 * ZÉNITH — Pantalla del motorizado sobre la API MySQL.
 * Conectarse (GPS) -> recibir oferta (15 s) -> aceptar -> en camino -> llegué ->
 * código de recojo del cliente -> entregado.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Power, Navigation, MapPin, Clock, CheckCircle2, X, Wifi, WifiOff } from 'lucide-react';
import { DriverApi, RidesApi, GeoApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import { useRealtime, useRealtimeConnected, usePolling } from '../../api/hooks';
import { currentFix, watchFix, navUrl, distanceMeters, Fix } from '../../api/gps';
import { speak } from '../../api/voice';
import { ACTIVE_RIDE_STATUSES, ApiOffer, ApiRide, ApiUser, ApiDrivingRoute, RidePlace } from '../../api/types';
import { Card, PrimaryButton, GhostButton, ErrorText, Row, PlaceLine, soles, STATUS_LABEL, PAYMENT_LABEL, Avatar, askCancelReason } from './ui';
import ZenithMap from './ZenithMap';
import RideChatSos from './RideChatSos';
import WaitTimer from './WaitTimer';
import DestinationChangePanel from './DestinationChangePanel';
import EvidenceUpload from './EvidenceUpload';
import EntrepreneurPaymentPanel from './EntrepreneurPaymentPanel';

const PRESENCE_EVERY_MS = 15_000;

export default function DriverHome({ user }: { user: ApiUser }) {
  const live = useRealtimeConnected();
  const [online, setOnline] = useState(false);
  const [offer, setOffer] = useState<ApiOffer | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [ride, setRide] = useState<ApiRide | null>(null);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<ApiRide | null>(null);
  const [cxRequested, setCxRequested] = useState(false);
  const [route, setRoute] = useState<ApiDrivingRoute | null>(null);
  const [driverPos, setDriverPos] = useState<Fix | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [voiceOn, setVoiceOn] = useState(true);
  const announcedFar = useRef(-1);
  const announcedNear = useRef(-1);

  const lastFix = useRef<Fix | null>(null);
  const lastSent = useRef(0);
  const lastSentPos = useRef<{ lat: number; lng: number } | null>(null);
  const stopWatch = useRef<(() => void) | null>(null);
  const cxRideId = useRef<string | null>(null);
  if (ride?.id !== cxRideId.current) {
    cxRideId.current = ride?.id ?? null;
    if (cxRequested) setCxRequested(false);
  }

  // ------------------------------------------------------------ Carga inicial
  const loadRide = useCallback(async () => {
    try {
      const r = await RidesApi.active();
      setRide(r && r.driverId === user.id ? r : null);
      if (r && r.driverId === user.id) setOnline(true);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [user.id]);

  useEffect(() => {
    void loadRide();
  }, [loadRide]);

  const loadOffer = useCallback(async () => {
    try {
      const o = await DriverApi.offer();
      setOffer(o);
      if (o) setSecondsLeft(o.expiresInSeconds);
    } catch {
      // se reintenta en la siguiente vuelta
    }
  }, []);

  // ------------------------------------------------------------ Presencia (GPS)
  const sendPresence = useCallback(async (fix: Fix, wantOnline: boolean) => {
    lastSent.current = Date.now();
    await DriverApi.presence({ lat: fix.lat, lng: fix.lng, online: wantOnline, heading: fix.heading, speedKmh: fix.speedKmh });
  }, []);

  const goOnline = async () => {
    setBusy(true);
    setError('');
    try {
      const fix = await currentFix();
      lastFix.current = fix;
      await sendPresence(fix, true);
      setOnline(true);
      void loadOffer();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const goOffline = async () => {
    setBusy(true);
    setError('');
    try {
      const fix = lastFix.current ?? (await currentFix());
      await sendPresence(fix, false);
      setOnline(false);
      setOffer(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const hasRide = ride !== null;

  // Mientras está conectado: seguir el GPS y avisar al servidor.
  // Sin pedido: cada 15 s alcanza (nadie lo está mirando moverse en un mapa).
  // Con pedido: el pasajero lo ve en vivo, así que se manda apenas se mueve >15 m
  // (mínimo 1 s entre envíos) o, si no se mueve, igual cada 2.5 s de refresco.
  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    void watchFix(
      (fix) => {
        lastFix.current = fix;
        if (hasRide) setDriverPos(fix);
        const elapsed = Date.now() - lastSent.current;
        const movedM = lastSentPos.current ? distanceMeters(lastSentPos.current, fix) : Infinity;
        const due = hasRide
          ? elapsed > 2500 || (elapsed > 1000 && movedM > 15)
          : elapsed > PRESENCE_EVERY_MS;
        if (due) {
          lastSentPos.current = { lat: fix.lat, lng: fix.lng };
          void sendPresence(fix, true).catch((err: unknown) => setError(errorMessage(err)));
        }
      },
      (msg) => setError(msg)
    ).then((stop) => {
      if (cancelled) stop();
      else stopWatch.current = stop;
    }).catch((err: unknown) => setError(errorMessage(err)));

    // Latido aunque no se mueva (el servidor descarta motorizados sin señal > 120 s).
    const beat = setInterval(() => {
      if (lastFix.current && Date.now() - lastSent.current > PRESENCE_EVERY_MS) {
        void sendPresence(lastFix.current, true).catch(() => undefined);
      }
    }, PRESENCE_EVERY_MS);

    return () => {
      cancelled = true;
      clearInterval(beat);
      stopWatch.current?.();
      stopWatch.current = null;
    };
  }, [online, hasRide, sendPresence]);

  // Trae el pedido por su id (a diferencia de /rides/active, funciona aunque ya haya
  // terminado) y, si terminó antes de tiempo (avería, emergencia, no pago), muestra la
  // pantalla de "viaje terminado" en vez de hacerlo desaparecer sin explicación.
  const refreshRide = useCallback(async (rideId: string) => {
    try {
      const r = await RidesApi.get(rideId);
      if (ACTIVE_RIDE_STATUSES.includes(r.status)) {
        // Si el viaje sigue activo pero ya no es de este conductor (ej. avería con
        // trasbordo: se reasigna a otro motorizado), este conductor vuelve a "conectado".
        setRide(r.driverId === user.id ? r : null);
      } else {
        setRide(null);
        if (r.status === 'CANCELLED') setError('El cliente canceló el pedido.');
        else setDone(r);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [user.id]);

  // ------------------------------------------------------------ Avisos
  useRealtime((ev) => {
    if (ev.type === 'offer' && online && !ride) void loadOffer();
    if (ev.type === 'offer.closed' && offer?.assignmentId === ev.assignmentId) setOffer(null);
    if (ev.type === 'ride' && ride && ev.rideId === ride.id) void refreshRide(ride.id);
  });

  // Red de seguridad si el WebSocket está caído.
  usePolling(loadOffer, online && !ride && !offer, 4000, 30000);
  usePolling(loadRide, !!ride, 5000, 30000);

  // ------------------------------------------------------------ Ruta propia (Mapbox Directions)
  // Se recalcula al cambiar de etapa (recojo -> entrega) o cuando el conductor avanzó bastante
  // (>80 m) y ya pasó un mínimo de tiempo; con un techo de 45 s aunque se mueva poco.
  // Esto + el freno de gasto del servidor (mapbox-usage.service) evitan que un error aquí
  // vuelva a generar un gasto descontrolado en Mapbox.
  const navTarget = ride ? (ride.status === 'IN_PROGRESS' ? ride.destination : ride.origin) : null;
  const lastRouteAt = useRef(0);
  const lastRouteOrigin = useRef<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    if (!navTarget || !driverPos) return;
    const now = Date.now();
    const elapsed = now - lastRouteAt.current;
    const movedM = lastRouteOrigin.current ? distanceMeters(lastRouteOrigin.current, driverPos) : Infinity;
    const shouldRefetch = elapsed > 45_000 || (elapsed > 15_000 && movedM > 80);
    if (!shouldRefetch) return;
    lastRouteAt.current = now;
    lastRouteOrigin.current = { lat: driverPos.lat, lng: driverPos.lng };
    GeoApi.route({ lat: driverPos.lat, lng: driverPos.lng }, { lat: navTarget.lat, lng: navTarget.lng })
      .then(setRoute)
      .catch(() => setRoute(null)); // sin ruta propia: el mapa cae a la línea recta y quedan los botones de Waze/Google Maps
  }, [navTarget?.lat, navTarget?.lng, driverPos, ride?.status]);

  useEffect(() => {
    setRoute(null);
    lastRouteAt.current = 0;
    lastRouteOrigin.current = null;
  }, [ride?.id, ride?.status]);

  // Cada vez que llega una ruta nueva, el paso 0 ya corresponde al siguiente giro
  // desde la posición actual (Mapbox recalcula desde ahí), así que se reinicia el avance.
  useEffect(() => {
    setStepIdx(0);
    announcedFar.current = -1;
    announcedNear.current = -1;
  }, [route]);

  // Voz: avisa el giro con anticipación (~250 m) y otra vez justo antes (~35 m),
  // y recién ahí avanza al siguiente paso. Nunca llama a Mapbox: solo lee los
  // pasos que ya vinieron en la ruta y usa la voz del teléfono.
  useEffect(() => {
    if (!voiceOn || !route || !driverPos || route.steps.length === 0) return;
    const i = Math.min(stepIdx, route.steps.length - 1);
    const step = route.steps[i];
    const d = distanceMeters(driverPos, { lat: step.maneuverLat, lng: step.maneuverLng });
    if (d < 250 && announcedFar.current !== i) {
      announcedFar.current = i;
      speak(`En ${Math.round(d / 10) * 10} metros, ${step.instruction}`);
    }
    if (d < 35 && announcedNear.current !== i) {
      announcedNear.current = i;
      speak(step.instruction);
      setStepIdx((n) => Math.min(n + 1, route.steps.length - 1));
    }
  }, [driverPos, route, stepIdx, voiceOn]);

  // Cuenta regresiva de la oferta.
  useEffect(() => {
    if (!offer) return;
    const t = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          setOffer(null);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [offer]);

  // ------------------------------------------------------------ Acciones
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const accept = () => offer && act(async () => {
    const r = await DriverApi.accept(offer.assignmentId);
    setOffer(null);
    setRide(r);
  });

  const reject = () => offer && act(async () => {
    await DriverApi.reject(offer.assignmentId);
    setOffer(null);
  });

  const step = (status: 'DRIVER_ARRIVING' | 'WAITING_FOR_OTP') => ride && act(async () => {
    const r = await DriverApi.setStatus(ride.id, status);
    if (r.status === 'COMPLETED') {
      setRide(null);
      setDone(r);
    } else setRide(r);
  });

  const verify = () => ride && act(async () => {
    if (otp.length !== 4) throw new Error('El código tiene 4 dígitos.');
    setRide(await DriverApi.verifyOtp(ride.id, otp));
    setOtp('');
  });

  const verifyDelivery = () => ride && act(async () => {
    if (otp.length !== 4) throw new Error('El código tiene 4 dígitos.');
    const r = await DriverApi.verifyDeliveryOtp(ride.id, otp);
    setOtp('');
    setRide(null);
    setDone(r);
  });

  const cancel = () => ride && act(async () => {
    if (!window.confirm('¿Cancelar este pedido? Puede contar como penalidad.')) return;
    const reason = askCancelReason('Cancelado por el motorizado');
    if (reason === null) return;
    const r = await RidesApi.cancel(ride.id, reason);
    setRide(null);
    if (r.cancelWarning) window.alert(r.cancelWarning);
  });

  const noShow = () => ride && act(async () => {
    const msg = ride.isEntrepreneurDelivery
      ? '¿El emprendedor no te entregó el paquete? Esto cierra el pedido, sin penalidad para ti, y se te compensa.'
      : '¿El cliente no salió? Esto cancela el pedido y se te compensa.';
    if (!window.confirm(msg)) return;
    await RidesApi.reportNoShow(ride.id);
    setRide(null);
  });

  const requestCx = () => ride && act(async () => {
    const reason = window.prompt('Explica brevemente el motivo para soporte:') || undefined;
    await RidesApi.requestCancellationReview(ride.id, reason);
    setCxRequested(true);
  });

  // ------------------------------------------------------------ Vista
  const conn = (
    <div className="flex items-center gap-2 text-xs uppercase text-on-primary/70">
      {live ? <Wifi size={12} className="text-secondary" /> : <WifiOff size={12} className="text-secondary/60" />}
      {live ? 'Avisos al instante' : 'Avisos por consulta'}
    </div>
  );

  if (done) {
    const endedEarly = done.status === 'ENDED_EARLY';
    return (
      <Card>
        <div className={`flex items-center gap-3 ${endedEarly ? 'text-zenith-error' : 'text-primary'}`}>
          {endedEarly ? <X size={28} /> : <CheckCircle2 size={28} />}
          <h2 className="text-xl font-bold">{endedEarly ? 'Viaje terminado antes de tiempo' : 'Pedido entregado'}</h2>
        </div>
        {endedEarly && (
          <p className="text-xs text-[#B8860B]">
            {done.endReason === 'BREAKDOWN_NO_TRANSFER' ? 'No encontramos otro motorizado a tiempo tras tu avería. Se te pagó lo recorrido hasta ahí.'
              : done.endReason === 'DRIVER_MEDICAL_EMERGENCY' ? 'Se registró tu emergencia de salud. Se te pagó lo recorrido hasta ahí.'
              : done.endReason === 'PACKAGE_LOST_OR_DAMAGED' ? 'Se registró el robo/accidente con el paquete. No se cobra comisión por este pedido; soporte lo revisa con el emprendedor y el cliente.'
              : done.endReason === 'PASSENGER_PAYMENT_REFUSAL' ? (
                  done.isEntrepreneurDelivery
                    ? 'El cliente no quiso pagar: regresaste el paquete. Igual te pagamos el reparto; esa deuda es del cliente con el emprendedor, no tuya.'
                    : 'Se registró que el pasajero no quiso pagar. ZÉNITH te compensó lo recorrido y la deuda queda a cargo del pasajero.'
                )
              : 'El viaje terminó antes de llegar al destino. Se te pagó lo recorrido.'}
          </p>
        )}
        <Row label="Cobro" value={`${soles(done.price)} · ${PAYMENT_LABEL[done.paymentMethod] || done.paymentMethod}`} />
        <PrimaryButton onClick={() => setDone(null)}>Seguir recibiendo pedidos</PrimaryButton>
      </Card>
    );
  }

  if (ride) {
    const target = ride.status === 'IN_PROGRESS' ? ride.destination : ride.origin;
    return (
      <div className="space-y-4">
        {conn}
        <Card>
          <p className="text-xs uppercase font-semibold text-primary tracking-wide">{STATUS_LABEL[ride.status]}</p>
          <PlaceLine tag="Recojo" address={withDetail(ride.origin)} />
          <PlaceLine tag="Entrega" address={withDetail(ride.destination)} />
          <Row label="Cobrar" value={`${soles(ride.price)} · ${PAYMENT_LABEL[ride.paymentMethod] || ride.paymentMethod}`} />
          {ride.passengerName && (
            <Row label="Cliente" value={<span className="inline-flex items-center gap-2"><Avatar name={ride.passengerName} size={24} />{ride.passengerName}</span>} />
          )}
          {ride.delivery?.description && <Row label="Paquete" value={ride.delivery.description} />}
          {ride.delivery?.receptorName && (
            <Row
              label="Recibe"
              value={ride.delivery.receptorPhone
                ? <a className="text-primary underline" href={`tel:${ride.delivery.receptorPhone}`}>{ride.delivery.receptorName}</a>
                : ride.delivery.receptorName}
            />
          )}
          {ride.delivery?.notes && <Row label="Nota" value={ride.delivery.notes} />}

          <HowToArrive
            point={target}
            kind={ride.status === 'IN_PROGRESS' ? 'Entrega' : 'Recojo'}
            lastStep={route?.steps.length ? route.steps[route.steps.length - 1].instruction : null}
          />

          <ZenithMap
            driver={driverPos ? { lat: driverPos.lat, lng: driverPos.lng } : null}
            destination={target}
            route={route?.geometry}
            height={200}
          />
          {route && (
            <>
              <p className="text-xs text-muted-light text-center">
                {(route.distanceM / 1000).toFixed(1)} km · ~{Math.round(route.durationS / 60)} min por ZÉNITH
              </p>
              {route.steps[Math.min(stepIdx, route.steps.length - 1)] && (
                <div className="flex items-center justify-between gap-2 bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2">
                  <p className="text-sm font-semibold text-on-surface-warm">
                    {route.steps[Math.min(stepIdx, route.steps.length - 1)].instruction}
                  </p>
                  <button
                    type="button"
                    onClick={() => setVoiceOn((v) => !v)}
                    className="shrink-0 text-xs uppercase font-bold text-primary"
                  >
                    {voiceOn ? '🔊 Voz' : '🔇 Voz'}
                  </button>
                </div>
              )}
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            <a href={navUrl(target.lat, target.lng, 'google')} target="_blank" rel="noreferrer">
              <GhostButton type="button"><Navigation size={14} /> Google Maps</GhostButton>
            </a>
            <a href={navUrl(target.lat, target.lng, 'waze')} target="_blank" rel="noreferrer">
              <GhostButton type="button"><Navigation size={14} /> Waze</GhostButton>
            </a>
          </div>

          {ride.status === 'DRIVER_ASSIGNED' && <PrimaryButton busy={busy} onClick={() => step('DRIVER_ARRIVING')}>Voy en camino al recojo</PrimaryButton>}
          {ride.status === 'DRIVER_ARRIVING' && <PrimaryButton busy={busy} onClick={() => step('WAITING_FOR_OTP')}>Llegué al recojo</PrimaryButton>}
          {ride.status === 'WAITING_FOR_OTP' && (
            <div className="space-y-3">
              <WaitTimer rideId={ride.id} active={ride.status === 'WAITING_FOR_OTP'} />
              <p className="text-xs text-muted-light">Pide al cliente su código de 4 dígitos para iniciar.</p>
              <input
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
                inputMode="numeric"
                placeholder="• • • •"
                className="w-full text-center text-3xl tracking-[0.6em] bg-surface-warm border border-outline-warm rounded-zn-md py-3 outline-none focus:border-primary text-on-surface-warm"
              />
              <EvidenceUpload rideId={ride.id} stage="PICKUP" label="Foto del recojo" />
              <PrimaryButton busy={busy} onClick={verify}>Validar código e iniciar</PrimaryButton>
              <div className="pt-1 space-y-2 border-t border-outline">
                <p className="text-[10px] uppercase text-muted-light">
                  {ride.isEntrepreneurDelivery ? '¿El emprendedor no te entregó el paquete? Sube una foto del lugar y márcalo' : '¿El cliente no sale? Sube una foto del lugar y márcalo'}
                </p>
                <EvidenceUpload rideId={ride.id} stage="INCIDENT" label={ride.isEntrepreneurDelivery ? 'Foto de evidencia (emprendedor no entregó)' : 'Foto de evidencia (cliente no sale)'} />
                <GhostButton disabled={busy} onClick={noShow}>{ride.isEntrepreneurDelivery ? 'Emprendedor no entregó' : 'Cliente no salió'}</GhostButton>
              </div>
            </div>
          )}
          {ride.status === 'IN_PROGRESS' && (
            <div className="space-y-3">
              {ride.isEntrepreneurDelivery && (
                <EntrepreneurPaymentPanel ride={ride} onUpdate={setRide} />
              )}
              <EvidenceUpload rideId={ride.id} stage="DELIVERY" label="Foto de la entrega" />
              <p className="text-xs text-muted-light">Pide al cliente su código de entrega (distinto del de recojo) para finalizar.</p>
              <input
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
                inputMode="numeric"
                placeholder="• • • •"
                className="w-full text-center text-3xl tracking-[0.6em] bg-surface-warm border border-outline-warm rounded-zn-md py-3 outline-none focus:border-primary text-on-surface-warm"
              />
              {ride.isEntrepreneurDelivery && ride.entrepreneurPaymentStatus !== 'confirmed' ? (
                <p className="text-xs text-muted-light text-center">Falta que confirmen el pago del Envío Emprendedor arriba para poder finalizar.</p>
              ) : (
                <PrimaryButton busy={busy} onClick={verifyDelivery}>Validar código y finalizar</PrimaryButton>
              )}
              {cxRequested ? (
                <p className="text-xs uppercase text-[#B8860B] text-center">Solicitud enviada a soporte, en revisión</p>
              ) : (
                <GhostButton disabled={busy} onClick={requestCx}>Pedir cancelación a soporte</GhostButton>
              )}
            </div>
          )}
          {ride.status !== 'IN_PROGRESS' && <GhostButton disabled={busy} onClick={cancel}>Cancelar pedido</GhostButton>}
          <ErrorText text={error} />
        </Card>
        <DestinationChangePanel
          rideId={ride.id}
          myUserId={user.id}
          active={['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP', 'IN_PROGRESS'].includes(ride.status)}
        />
        <RideChatSos
          rideId={ride.id} myUserId={user.id} fallbackLat={ride.origin.lat} fallbackLng={ride.origin.lng}
          orderType={ride.orderType} role="driver" rideStatus={ride.status} forgotItemStatus={ride.forgotItemStatus}
          emergencyContactPhone={user.emergencyContactPhone}
          onRideChanged={() => void refreshRide(ride.id)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {conn}
      <Card>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] uppercase text-muted-light">Estado</p>
            <p className={`text-lg font-bold uppercase ${online ? 'text-primary' : 'text-muted-light'}`}>
              {online ? 'Conectado' : 'Desconectado'}
            </p>
          </div>
          <Power size={28} className={online ? 'text-primary' : 'text-outline'} />
        </div>
        {online
          ? <GhostButton disabled={busy} onClick={goOffline}>Desconectarme</GhostButton>
          : <PrimaryButton busy={busy} onClick={goOnline}>Conectarme y recibir pedidos</PrimaryButton>}
        {online && !offer && <p className="text-xs text-muted-light">Esperando pedidos cerca de ti…</p>}
        <ErrorText text={error} />
      </Card>

      {offer && (
        <Card className="border border-primary/50">
          <div className="flex items-center justify-between">
            <p className="text-2xl font-black text-primary">{soles(offer.price)}</p>
            <span className="flex items-center gap-1 text-sm text-[#B8860B]"><Clock size={14} /> {secondsLeft}s</span>
          </div>
          <Row label="Al recojo" value={`${offer.distanceToPickupKm.toFixed(1)} km`} />
          {offer.tripDistanceKm !== null && <Row label="Recorrido" value={`${offer.tripDistanceKm.toFixed(1)} km`} />}
          <Row label="Pago" value={PAYMENT_LABEL[offer.paymentMethod] || offer.paymentMethod} />
          <PlaceLine tag="Recojo" address={offer.origin.address} />
          <PlaceLine tag="Entrega" address={offer.destination.address} />
          {offer.outOfCity && offer.outOfCityNotice && (
            <p className="rounded-lg border border-[#B8860B] bg-[#B8860B]/10 p-2 text-sm font-bold text-[#B8860B]">
              {offer.outOfCityNotice}
            </p>
          )}
          {offer.passengerReputation !== 'BUENO' && (
            <p className="text-xs text-zenith-error">
              {offer.passengerReputation === 'TIRANO' ? 'Este cliente cancela mucho.' : 'Este cliente ha cancelado antes.'}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <GhostButton disabled={busy} onClick={reject}><X size={14} /> Rechazar</GhostButton>
            <PrimaryButton busy={busy} onClick={accept}><MapPin size={14} /> Aceptar</PrimaryButton>
          </div>
        </Card>
      )}
    </div>
  );
}

/** "Urb. Los Pinos, Trujillo · Mz B Lt 12" */
const withDetail = (p: RidePlace): string => (p.detail ? `${p.address} · ${p.detail}` : p.address);

/**
 * Cómo llegar a la puerta, además del pin: Mz/Lt, referencia del cliente y el último tramo de la ruta.
 * Solo aparece si hay algo que decir; el pin y los botones de Google Maps/Waze siguen igual.
 */
function HowToArrive({ point, kind, lastStep }: { point: RidePlace; kind: 'Recojo' | 'Entrega'; lastStep: string | null }) {
  const unsure = point.precision === 'APPROX' || point.precision === 'MANUAL';
  if (!point.detail && !point.reference && !unsure) return null;
  return (
    <div className="bg-surface-warm border border-primary/40 rounded-zn-md px-3 py-2 space-y-1">
      <p className="text-[10px] uppercase font-black text-primary tracking-widest">Cómo llegar · {kind}</p>
      {point.detail && <p className="text-sm font-semibold text-on-surface-warm">{point.detail}</p>}
      {point.reference && <p className="text-sm text-on-surface-warm">{point.reference}</p>}
      {lastStep && <p className="text-xs text-muted-light">Último tramo: {lastStep}</p>}
      {unsure && (
        <p className="text-xs text-muted-light">
          {point.precision === 'MANUAL' ? 'El cliente marcó este punto en el mapa: guíate por la referencia.' : 'Dirección sin número exacto: guíate por la referencia.'}
        </p>
      )}
    </div>
  );
}
