/**
 * ZÉNITH — Cambio de destino durante un pedido activo (Bloque C del cierre integral).
 * Cualquiera de las dos partes puede proponerlo; la otra debe aceptar o rechazar
 * explícitamente. Si rechaza, queda escalado a soporte y el destino original sigue
 * vigente — este panel no cambia nada por su cuenta.
 */
import React, { useCallback, useState } from 'react';
import { MapPinned, Check, X } from 'lucide-react';
import { RidesApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import { usePolling, useRealtime } from '../../api/hooks';
import type { ApiDestinationChange, Place } from '../../api/types';
import AddressPicker from './AddressPicker';
import { Card, PrimaryButton, GhostButton, ErrorText, Row, soles } from './ui';

export default function DestinationChangePanel({ rideId, myUserId, active }: { rideId: string; myUserId: string; active: boolean }) {
  const [req, setReq] = useState<ApiDestinationChange | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [newPlace, setNewPlace] = useState<Place | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!active) return;
    try { setReq(await RidesApi.pendingDestinationChange(rideId)); } catch { /* silencioso: no bloquear la pantalla */ }
  }, [rideId, active]);

  usePolling(load, active, 6000, 10000);
  useRealtime((ev) => {
    if (ev.type === 'destination_change' && ev.rideId === rideId) void load();
  });

  if (!active) return null;

  const submit = () => {
    if (!newPlace) { setError('Elige la nueva dirección de destino.'); return; }
    setBusy(true); setError('');
    RidesApi.requestDestinationChange(rideId, newPlace.address, newPlace.lat, newPlace.lng)
      .then((r) => { setReq(r); setShowForm(false); setNewPlace(null); })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusy(false));
  };

  const respond = (accept: boolean) => {
    if (!req) return;
    setBusy(true); setError('');
    RidesApi.respondDestinationChange(req.id, accept)
      .then((r) => setReq(r))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusy(false));
  };

  if (req && req.status === 'PENDING') {
    const iAccepted = (req.requestedBy === myUserId);
    const myTurn = !iAccepted;
    return (
      <Card>
        <div className="flex items-center gap-2 text-yellow-400"><MapPinned size={16} /><p className="text-xs font-bold">Cambio de destino propuesto</p></div>
        <Row label="Nuevo destino" value={req.newDestination.address} />
        {req.newPrice !== null && <Row label="Nuevo precio estimado" value={soles(req.newPrice)} />}
        <ErrorText text={error} />
        {myTurn ? (
          <div className="grid grid-cols-2 gap-2">
            <GhostButton busy={busy} onClick={() => respond(false)}><X size={14} />Rechazar</GhostButton>
            <PrimaryButton busy={busy} onClick={() => respond(true)}><Check size={14} />Aceptar</PrimaryButton>
          </div>
        ) : (
          <p className="text-[10px] font-mono uppercase text-gray-500 text-center">Esperando respuesta de la otra parte…</p>
        )}
      </Card>
    );
  }

  if (req && req.status === 'REJECTED_ESCALATED') {
    return <p className="text-[10px] font-mono uppercase text-yellow-500 text-center">Cambio de destino rechazado; soporte lo está revisando.</p>;
  }

  return showForm ? (
    <Card>
      <AddressPicker label="Nuevo destino" value={newPlace} onChange={setNewPlace} />
      <ErrorText text={error} />
      <div className="grid grid-cols-2 gap-2">
        <GhostButton onClick={() => { setShowForm(false); setNewPlace(null); setError(''); }}>Cancelar</GhostButton>
        <PrimaryButton busy={busy} onClick={submit}>Proponer cambio</PrimaryButton>
      </div>
    </Card>
  ) : (
    <GhostButton onClick={() => setShowForm(true)}><MapPinned size={14} />Cambiar destino</GhostButton>
  );
}
