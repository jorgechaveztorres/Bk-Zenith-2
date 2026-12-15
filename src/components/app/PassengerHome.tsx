/**
 * ZÉNITH — Pantalla del cliente sobre la API MySQL.
 * Recojo + entrega -> precio firmado por el servidor -> pedir -> seguir al motorizado.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Wifi, WifiOff, CheckCircle2, XCircle } from 'lucide-react';
import { RidesApi, PricingApi, GeoApi, EntrepreneurApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import { useRealtime, useRealtimeConnected, usePolling } from '../../api/hooks';
import { ACTIVE_RIDE_STATUSES, ApiQuote, ApiRide, ApiUser, GeoPoint, Place } from '../../api/types';
import AddressPicker from './AddressPicker';
import { referenceProblem, pointPayload } from '../../utils/addressDetail';
import ZenithMap from './ZenithMap';
import FoodOrder from './FoodOrder';
import TaxiOrder from './TaxiOrder';
import { Card, PrimaryButton, GhostButton, ErrorText, Row, PlaceLine, soles, STATUS_LABEL, PAYMENT_LABEL, PaymentMethodIcon, Avatar, askCancelReason } from './ui';
import TipScreen from './TipScreen';
import RideChatSos from './RideChatSos';
import WaitTimer from './WaitTimer';
import DestinationChangePanel from './DestinationChangePanel';
import DisputeForm from './DisputeForm';
import ReportDriverForm from './ReportDriverForm';

type Payment = 'cash' | 'yape' | 'plin';

const smallInput = 'w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm placeholder:text-muted-light';

export default function PassengerHome({ user }: { user: ApiUser }) {
  const live = useRealtimeConnected();
  const [loading, setLoading] = useState(true);
  const [ride, setRide] = useState<ApiRide | null>(null);
  const [finished, setFinished] = useState<ApiRide | null>(null);
  const [proximityMsg, setProximityMsg] = useState('');
  const [tab, setTab] = useState<'encomienda' | 'comida' | 'taxi'>('encomienda');

  // Formulario
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [tapTarget, setTapTarget] = useState<'origin' | 'destination'>('origin');
  const [description, setDescription] = useState('');
  const [receptorName, setReceptorName] = useState('');
  const [receptorPhone, setReceptorPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [payment, setPayment] = useState<Payment>('cash');
  const [isEntrepreneur, setIsEntrepreneur] = useState(false);
  const [quote, setQuote] = useState<ApiQuote | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cxRequested, setCxRequested] = useState(false);
  const cxRideId = useRef<string | null>(null);
  if (ride?.id !== cxRideId.current) {
    cxRideId.current = ride?.id ?? null;
    if (cxRequested) setCxRequested(false);
  }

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

  // ------------------------------------------------------------ Pedido activo
  const refresh = useCallback(async (rideId?: string) => {
    try {
      const r = rideId ? await RidesApi.get(rideId) : await RidesApi.active();
      if (!r) {
        setRide(null);
        return;
      }
      if (ACTIVE_RIDE_STATUSES.includes(r.status)) {
        // Los códigos (recojo y entrega) solo vienen en GET /rides/:id; se conservan si la respuesta no los trae.
        setRide((prev) => ({
          ...r,
          otpCode: r.otpCode ?? (prev?.id === r.id ? prev.otpCode : undefined),
          deliveryOtpCode: r.deliveryOtpCode ?? (prev?.id === r.id ? prev.deliveryOtpCode : undefined),
        }));
      } else {
        setRide(null);
        setFinished(r);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const active = await RidesApi.active();
        // /rides/active no trae el código: pedir el detalle.
        if (active && active.passengerId === user.id) await refresh(active.id);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, [refresh, user.id]);

  useRealtime((ev) => {
    if (!ride) return;
    if (ev.type === 'ride' && ev.rideId === ride.id) void refresh(ride.id);
    if (ev.type === 'ride.location' && ev.rideId === ride.id) {
      setRide((r) => (r && r.id === ev.rideId ? { ...r, driverLocation: { lat: ev.lat, lng: ev.lng } } : r));
    }
    if (ev.type === 'ride.proximity' && ev.rideId === ride.id) {
      const place = ev.leg === 'PICKUP' ? 'del punto de recojo' : 'de tu destino';
      setProximityMsg(`El motorizado está a ${ev.meters} m ${place}.`);
    }
  });

  usePolling(() => (ride ? refresh(ride.id) : undefined), !!ride, 4000, 20000);

  // Cambiar un punto invalida el precio (escribir Mz/Lt o la referencia no).
  useEffect(() => setQuote(null), [origin?.lat, origin?.lng, origin?.address, destination?.lat, destination?.lng, destination?.address]);
  useEffect(() => setProximityMsg(''), [ride?.status]);

  // ------------------------------------------------------------ Acciones
  const pickOnMap = (p: GeoPoint) => act(async () => {
    const place = await GeoApi.reverse(p.lat, p.lng);
    // Ajustar el pin no borra el Mz/Lt ni la referencia ya escritos.
    const keep = (prev: Place | null): Place => ({ ...place, detail: prev?.detail, reference: prev?.reference });
    if (tapTarget === 'origin') {
      setOrigin(keep(origin));
      if (!destination) setTapTarget('destination');
    } else setDestination(keep(destination));
  });

  const getQuote = () => act(async () => {
    if (!origin || !destination) throw new Error('Elige el recojo y la entrega.');
    setQuote(await PricingApi.quote(origin, destination));
  });

  const order = () => act(async () => {
    if (!quote) return;
    if (new Date(quote.expiresAt).getTime() < Date.now()) {
      setQuote(null);
      throw new Error('El precio venció. Vuelve a calcularlo.');
    }
    if (receptorPhone && !/^9\d{8}$/.test(receptorPhone)) throw new Error('El celular de quien recibe debe tener 9 dígitos.');
    const refProblem = referenceProblem(origin, true, 'recojo') || referenceProblem(destination, true, 'punto de entrega');
    if (refProblem) throw new Error(refProblem);
    const r = await RidesApi.request(quote, payment, {
      description: description.trim() || undefined,
      receptorName: receptorName.trim() || undefined,
      receptorPhone: receptorPhone || undefined,
      notes: notes.trim() || undefined,
    }, undefined, isEntrepreneur, { origin: pointPayload(origin), destination: pointPayload(destination) });
    setRide(r);
    setQuote(null);
  });

  const cancel = () => ride && act(async () => {
    const elapsedSeconds = (Date.now() - new Date(ride.createdAt).getTime()) / 1000;
    let warning = '¿Cancelar el pedido?';
    if (elapsedSeconds > 30 && ride.driverId) {
      if (ride.status === 'WAITING_FOR_OTP') warning = 'Tu motorizado ya llegó y te espera. Si cancelas ahora, pagas S/ 5.00 para él. ¿Continuar?';
      else if (ride.status === 'DRIVER_ASSIGNED' || ride.status === 'DRIVER_ARRIVING') warning = 'Tu motorizado ya va en camino. Si cancelas ahora, pagas S/ 3.00 para él. ¿Continuar?';
    }
    if (!window.confirm(warning)) return;
    const reason = askCancelReason('Cancelado por el cliente');
    if (reason === null) return;
    const r = await RidesApi.cancel(ride.id, reason);
    setRide(null);
    setFinished(r);
    if (r.cancelWarning) window.alert(r.cancelWarning);
  });

  const requestCx = () => ride && act(async () => {
    const reason = window.prompt('Explica brevemente el motivo para soporte:') || undefined;
    await RidesApi.requestCancellationReview(ride.id, reason);
    setCxRequested(true);
  });

  const newOrder = () => {
    setFinished(null);
    setProximityMsg('');
    setDestination(null);
    setDescription('');
    setReceptorName('');
    setReceptorPhone('');
    setNotes('');
    setTapTarget('destination');
  };

  // ------------------------------------------------------------ Vista
  const conn = (
    <div className="flex items-center gap-2 text-xs uppercase text-on-primary/70">
      {live ? <Wifi size={12} className="text-secondary" /> : <WifiOff size={12} className="text-secondary/60" />}
      {live ? 'Avisos al instante' : 'Avisos por consulta'}
    </div>
  );

  if (loading) return <p className="text-sm text-on-primary/70">Cargando…</p>;

  if (finished) {
    const ok = finished.status === 'COMPLETED';
    return (
      <Card>
        <div className={`flex items-center gap-3 ${ok ? 'text-primary' : 'text-zenith-error'}`}>
          {ok ? <CheckCircle2 size={28} /> : <XCircle size={28} />}
          <h2 className="text-xl font-bold">{STATUS_LABEL[finished.status]}</h2>
        </div>
        <PlaceLine tag="Entrega" address={finished.destination.address} />
        {finished.cancellationFee > 0 && (
          <p className="text-xs text-[#B8860B]">
            Se cobró {soles(finished.cancellationFee)} por cancelar {finished.cancellationFeeReason === 'ARRIVED' ? 'con el motorizado ya esperando' : finished.cancellationFeeReason === 'NO_SHOW' ? 'por no salir a recoger el pedido' : 'con el motorizado en camino'}, para compensarlo.
          </p>
        )}
        {finished.status === 'ENDED_EARLY' && (
          <p className="text-xs text-[#B8860B]">
            {finished.endReason === 'PACKAGE_LOST_OR_DAMAGED'
              ? 'El pedido no pudo completarse: el motorizado reportó un robo o accidente con el paquete. No se cobró nada; soporte lo está revisando contigo.'
              : finished.endReason === 'PASSENGER_PAYMENT_REFUSAL' && finished.isEntrepreneurDelivery
              ? 'El cliente final no quiso pagar al recibir el pedido y el motorizado regresó el paquete. Coordina directo con tu cliente; a ZÉNITH no le debe nada por esto.'
              : <>
                  El viaje terminó antes de llegar {
                    finished.endReason === 'EMERGENCY' ? 'por tu emergencia'
                      : finished.endReason === 'BREAKDOWN_NO_TRANSFER' ? 'porque no encontramos otro motorizado a tiempo tras la avería del conductor'
                      : finished.endReason === 'DRIVER_MEDICAL_EMERGENCY' ? 'por una emergencia de salud del conductor'
                      : finished.endReason === 'PASSENGER_PAYMENT_REFUSAL' ? 'por un problema de pago'
                      : 'porque el conductor no pudo regresar por lo que olvidaste'
                  }. Se cobró solo lo recorrido.
                </>}
          </p>
        )}
        {finished.extraStopFee > 0 && (
          <p className="text-xs text-muted-light">Incluye {soles(finished.extraStopFee)} de parada extra.</p>
        )}
        {ok && (
          <Row
            label="Total"
            value={
              <span className="inline-flex items-center gap-1.5">
                <PaymentMethodIcon method={finished.paymentMethod} size={16} />
                {soles(finished.food ? finished.food.subtotal + finished.price : finished.price)} · {PAYMENT_LABEL[finished.paymentMethod] || finished.paymentMethod}
              </span>
            }
          />
        )}
        {ok && finished.driverId && <TipScreen rideId={finished.id} />}
        <DisputeForm rideId={finished.id} />
        {finished.driverId && <ReportDriverForm driverId={finished.driverId} rideId={finished.id} />}
        <PrimaryButton onClick={newOrder}>Hacer otro pedido</PrimaryButton>
      </Card>
    );
  }

  if (ride) {
    const showOtp = ride.otpCode && ['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP'].includes(ride.status);
    const showDeliveryOtp = ride.deliveryOtpCode && ride.status === 'IN_PROGRESS';
    const showCxRequest = ride.status === 'IN_PROGRESS';
    return (
      <div className="space-y-4">
        {conn}
        <ZenithMap origin={ride.origin} destination={ride.destination} driver={ride.driverLocation} />
        <Card>
          <p className="text-xs uppercase font-semibold text-primary tracking-wide">{STATUS_LABEL[ride.status]}</p>
          {ride.status === 'SEARCHING_DRIVER' && <p className="text-xs text-muted-light">Estamos avisando al conductor más cercano…</p>}
          {proximityMsg && <p className="text-xs font-semibold text-primary">{proximityMsg}</p>}
          <WaitTimer rideId={ride.id} active={ride.status === 'WAITING_FOR_OTP'} />
          {showOtp && (
            <div className="text-center bg-surface-warm border border-outline-warm rounded-zn-md py-3">
              <p className="text-[10px] uppercase text-muted-light">Código de recojo (dáselo al conductor)</p>
              <p className="text-4xl font-black tracking-[0.4em] text-primary">{ride.otpCode}</p>
            </div>
          )}
          {showDeliveryOtp && (
            <div className="text-center bg-surface-warm border border-outline-warm rounded-zn-md py-3">
              <p className="text-[10px] uppercase text-muted-light">Código de entrega (dalo solo al recibir el pedido)</p>
              <p className="text-4xl font-black tracking-[0.4em] text-primary">{ride.deliveryOtpCode}</p>
            </div>
          )}
          {ride.isEntrepreneurDelivery && ride.status === 'IN_PROGRESS' && ride.entrepreneurPaymentStatus === 'announced' && (
            <div className="bg-surface-warm border border-outline-warm rounded-zn-md p-3 space-y-2 text-center">
              <p className="text-sm font-semibold text-on-surface">El motorizado avisó que tu cliente ya pagó.</p>
              <p className="text-xs text-muted-light">Revisa tu Yape/Plin. Confirma solo cuando veas el dinero en tu cuenta.</p>
              <PrimaryButton busy={busy} onClick={() => act(async () => setRide(await EntrepreneurApi.confirmPayment(ride.id)))}>
                Sí, ya me llegó el pago
              </PrimaryButton>
            </div>
          )}
          {ride.isEntrepreneurDelivery && ride.status === 'IN_PROGRESS' && ride.entrepreneurPaymentStatus === 'confirmed' && (
            <p className="text-xs uppercase text-primary text-center">Pago confirmado. Esperando que el motorizado entregue.</p>
          )}
          {ride.driverName && (
            <Row
              label="Conductor"
              value={(
                <span className="inline-flex items-center gap-2">
                  <Avatar name={ride.driverName} size={24} />
                  {ride.driverName}{ride.driverPlate ? ` · Placa ${ride.driverPlate}` : ''}
                </span>
              )}
            />
          )}
          {ride.food ? (
            <>
              <PlaceLine tag="Recojo" address={`${ride.food.restaurantName} — ${ride.origin.address}`} />
              <PlaceLine tag="Entrega" address={ride.destination.address} />
              <div className="space-y-1">
                {ride.food.items.map((it) => (
                  <React.Fragment key={it.menuItemId}>
                    <Row label={`${it.quantity}x ${it.name}`} value={soles(it.price * it.quantity)} />
                  </React.Fragment>
                ))}
                <Row label="Comida" value={soles(ride.food.subtotal)} />
                <Row label="Envío" value={soles(ride.price)} />
              </div>
            </>
          ) : (
            <>
              <PlaceLine tag="Recojo" address={ride.origin.address} />
              <PlaceLine tag="Entrega" address={ride.destination.address} />
            </>
          )}
          <Row label="Total" value={`${soles(ride.food ? ride.food.subtotal + ride.price : ride.price)} · ${PAYMENT_LABEL[ride.paymentMethod] || ride.paymentMethod}`} />
          {ride.status !== 'IN_PROGRESS' && <GhostButton disabled={busy} onClick={cancel}>Cancelar pedido</GhostButton>}
          {showCxRequest && (
            cxRequested ? (
              <p className="text-xs uppercase text-[#B8860B] text-center">Solicitud enviada a soporte, en revisión</p>
            ) : (
              <GhostButton disabled={busy} onClick={requestCx}>Pedir cancelación a soporte</GhostButton>
            )
          )}
          <ErrorText text={error} />
        </Card>
        <DestinationChangePanel
          rideId={ride.id}
          myUserId={user.id}
          active={['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'WAITING_FOR_OTP', 'IN_PROGRESS'].includes(ride.status)}
        />
        <RideChatSos
          rideId={ride.id} myUserId={user.id} fallbackLat={ride.origin.lat} fallbackLng={ride.origin.lng}
          orderType={ride.orderType} role="passenger" rideStatus={ride.status} forgotItemStatus={ride.forgotItemStatus}
          emergencyContactPhone={user.emergencyContactPhone} onRideChanged={() => void refresh(ride.id)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {conn}
      <div className="grid grid-cols-3 gap-2 text-xs uppercase font-bold">
        {(['encomienda', 'comida', 'taxi'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`py-2.5 rounded-zn-md border ${tab === t ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
          >
            {t === 'encomienda' ? 'Enviar algo' : t === 'comida' ? 'Pedir comida' : 'Taxi'}
          </button>
        ))}
      </div>

      {tab === 'comida' ? (
        <FoodOrder onOrdered={(r) => setRide(r)} />
      ) : tab === 'taxi' ? (
        <TaxiOrder onOrdered={(r) => setRide(r)} />
      ) : (
      <>
      <ZenithMap origin={origin} destination={destination} onPick={pickOnMap} />
      <div className="flex gap-2 text-[11px] uppercase">
        <span className="text-on-primary/70 self-center">Tocar el mapa para:</span>
        {(['origin', 'destination'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTapTarget(t)}
            className={`px-3 py-1.5 rounded-zn-sm border ${tapTarget === t ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
          >
            {t === 'origin' ? 'Recojo' : 'Entrega'}
          </button>
        ))}
      </div>

      <Card>
        <AddressPicker label="Recojo" value={origin} onChange={setOrigin} allowGps onUseMap={() => setTapTarget('origin')} withDetails requireReference />
        <AddressPicker label="Entrega" value={destination} onChange={setDestination} onUseMap={() => setTapTarget('destination')} withDetails requireReference />

        <div className="space-y-2">
          <p className="text-[10px] uppercase text-muted-light tracking-widest">Datos del envío (opcional)</p>
          <input className={smallInput} placeholder="¿Qué envías? (ej. 1 caja de zapatos)" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} />
          <div className="grid grid-cols-2 gap-2">
            <input className={smallInput} placeholder="Quién recibe" value={receptorName} onChange={(e) => setReceptorName(e.target.value)} maxLength={100} />
            <input className={smallInput} placeholder="Su celular" inputMode="numeric" value={receptorPhone} onChange={(e) => setReceptorPhone(e.target.value.replace(/\D/g, '').slice(0, 9))} />
          </div>
          <input className={smallInput} placeholder="Nota para el conductor" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
          <label className="flex items-start gap-2 text-xs text-on-surface-warm pt-1">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={isEntrepreneur}
              onChange={(e) => setIsEntrepreneur(e.target.checked)}
            />
            <span>Es un Envío Emprendedor (a ti te pagan por Yape/Plin, no al conductor). Sube tu QR en "Mi QR de cobro" antes de pedir.</span>
          </label>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {(['cash', 'yape', 'plin'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPayment(p)}
              className={`py-2.5 rounded-zn-md border text-xs uppercase font-bold flex flex-col items-center gap-1 ${payment === p ? 'border-primary text-primary bg-surface-warm' : 'border-outline text-muted-light'}`}
            >
              <PaymentMethodIcon method={p} />
              {PAYMENT_LABEL[p]}
            </button>
          ))}
        </div>

        {quote ? (
          <div className="space-y-3">
            <div className="flex items-end justify-between">
              <div>
                <p className="text-[10px] uppercase text-muted-light">Precio</p>
                <p className="text-3xl font-black text-primary">{soles(quote.totalFare)}</p>
              </div>
              <p className="text-xs text-muted-light text-right">{quote.distance.toFixed(1)} km · ~{Math.round(quote.duration)} min</p>
            </div>
            <PrimaryButton busy={busy} onClick={order}>Pedir conductor</PrimaryButton>
          </div>
        ) : (
          <PrimaryButton busy={busy} disabled={!origin || !destination} onClick={getQuote}>Ver precio</PrimaryButton>
        )}
        <ErrorText text={error} />
      </Card>
      </>
      )}
    </div>
  );
}
