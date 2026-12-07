/**
 * ZÉNITH — Panel admin: seguridad del motorizado, cambios de destino escalados,
 * disputas/apelaciones y alertas de desvío de ruta. Un solo tab "Auditoría" con
 * sub-pestañas, para no llenar de tabs la barra principal de AdminHome.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, Check, Ban, UserX, Clock3 } from 'lucide-react';
import { AdminApi, RidesApi, DisputeStatusFilter } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type {
  ApiSafetyIncident, ApiDriverRestriction, ApiDestinationChange, ApiDispute, ApiDisputeAppeal, ApiRouteDeviationAlert, IncidentStatus,
} from '../../api/types';
import { Card, PrimaryButton, GhostButton, ErrorText, Row } from './ui';
import EvidenceGallery from './EvidenceGallery';

/** Antes esto era un <pre>{JSON.stringify(...)}</pre> ilegible; ahora se ve de verdad, fotos incluidas. */
function InvestigationPanel({ data }: { data: Record<string, unknown> }) {
  const ride = (data.ride as Record<string, unknown> | null) || null;
  const evidence = (data.evidence as { id: string; stage: string; created_at?: string }[] | undefined) || [];
  return (
    <div className="space-y-2 bg-surface-warm rounded-zn-sm p-3">
      {ride && (
        <>
          <Row label="Estado del pedido" value={String(ride.status ?? '—')} />
          <Row label="Código recojo validado" value={ride.otp_verified ? 'Sí' : 'No'} />
          <Row label="Código entrega validado" value={ride.delivery_otp_verified ? 'Sí' : 'No'} />
        </>
      )}
      <Row label="Mensajes de chat" value={String(data.chatMessageCount ?? 0)} />
      <Row label="Eventos SOS" value={String(data.sosEventCount ?? 0)} />
      <div>
        <p className="text-[10px] uppercase text-muted-light mb-1">Fotos de evidencia ({evidence.length})</p>
        <EvidenceGallery items={evidence.map((e) => ({ id: e.id, stage: e.stage, createdAt: e.created_at }))} />
      </div>
    </div>
  );
}

type SubTab = 'safety' | 'destination' | 'disputes' | 'routes';

function AdminSafety() {
  const [status, setStatus] = useState<IncidentStatus>('PENDING');
  const [items, setItems] = useState<ApiSafetyIncident[]>([]);
  const [restrictions, setRestrictions] = useState<Record<string, ApiDriverRestriction[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [hours, setHours] = useState<Record<string, string>>({});
  const [restrictionsOpen, setRestrictionsOpen] = useState<Record<string, boolean>>({});
  const [extendHours, setExtendHours] = useState<Record<string, string>>({});

  const load = useCallback(async (s: IncidentStatus) => {
    setLoading(true); setError('');
    try { setItems(await AdminApi.safetyIncidents(s)); }
    catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(status); }, [status, load]);

  const toggleRestrictions = (driverId: string) => {
    const willOpen = !restrictionsOpen[driverId];
    setRestrictionsOpen((o) => ({ ...o, [driverId]: willOpen }));
    if (willOpen) {
      AdminApi.driverRestrictions(driverId)
        .then((list) => setRestrictions((r) => ({ ...r, [driverId]: list })))
        .catch((err) => setError(errorMessage(err)));
    }
  };

  const [pressuredOpen, setPressuredOpen] = useState<Record<string, boolean>>({});
  const [pressured, setPressured] = useState<Record<string, { conductPoints: number; reports: { id: string; rideId: string | null; createdAt: string }[] }>>({});
  const togglePressured = (driverId: string) => {
    const willOpen = !pressuredOpen[driverId];
    setPressuredOpen((o) => ({ ...o, [driverId]: willOpen }));
    if (willOpen) {
      AdminApi.pressuredCancelReports(driverId)
        .then((r) => setPressured((p) => ({ ...p, [driverId]: r })))
        .catch((err) => setError(errorMessage(err)));
    }
  };

  // Búsqueda independiente de incidentes: un motorizado con su 1er reporte de
  // "me pidió cancelar" no tiene todavía ninguna denuncia de seguridad archivada,
  // así que esto no puede depender de la lista de incidentes de arriba.
  const [lookupDriverId, setLookupDriverId] = useState('');
  const [lookupResult, setLookupResult] = useState<{ conductPoints: number; reports: { id: string; rideId: string | null; createdAt: string }[] } | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const runLookup = () => {
    const driverId = lookupDriverId.trim();
    if (!driverId) { setLookupError('Ingresa el ID del motorizado.'); return; }
    setLookupBusy(true); setLookupError(''); setLookupResult(null);
    AdminApi.pressuredCancelReports(driverId)
      .then((r) => setLookupResult(r))
      .catch((err) => setLookupError(errorMessage(err)))
      .finally(() => setLookupBusy(false));
  };

  const liftRestriction = (driverId: string, restrictionId: string) => {
    setBusyId(restrictionId); setError('');
    AdminApi.liftRestriction(restrictionId)
      .then(() => AdminApi.driverRestrictions(driverId))
      .then((list) => setRestrictions((r) => ({ ...r, [driverId]: list })))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  const extendRestriction = (driverId: string, restrictionId: string) => {
    const extraHours = Number(extendHours[restrictionId]);
    if (!Number.isFinite(extraHours) || extraHours <= 0) { setError('Ingresa las horas a extender.'); return; }
    const reason = note[restrictionId]?.trim();
    if (!reason) { setError('Escribe el motivo de la extensión antes de confirmar.'); return; }
    setBusyId(restrictionId); setError('');
    AdminApi.extendRestriction(restrictionId, extraHours, reason)
      .then(() => AdminApi.driverRestrictions(driverId))
      .then((list) => setRestrictions((r) => ({ ...r, [driverId]: list })))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  const liftSuspension = (driverId: string) => {
    setBusyId(driverId); setError('');
    AdminApi.liftDriverSuspension(driverId).then(() => load(status)).catch((err) => setError(errorMessage(err))).finally(() => setBusyId(null));
  };

  const decide = (id: string, decision: IncidentStatus, driverId: string, withRestriction: boolean, withSuspension: boolean) => {
    setBusyId(id); setError('');
    const h = Number(hours[id]);
    const action = withRestriction && Number.isFinite(h) && h > 0 ? { type: 'RESTRICTION' as const, hours: Math.min(h, 24) }
      : withSuspension ? { type: 'SUSPENSION' as const } : undefined;
    AdminApi.decideSafetyIncident(id, decision, note[id]?.trim() || undefined, action)
      .then(() => load(status))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  const expel = (driverId: string) => {
    const reason = note[driverId]?.trim();
    if (!reason) { setError('Escribe el motivo de la expulsión antes de confirmar.'); return; }
    setBusyId(driverId); setError('');
    AdminApi.expelDriver(driverId, reason).then(() => load(status)).catch((err) => setError(errorMessage(err))).finally(() => setBusyId(null));
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-on-primary/70">
        Ninguna denuncia sanciona sola: toda restricción, suspensión o expulsión es una decisión tuya, con motivo registrado.
        Restricción preventiva: máx. 24h, con una extensión posible hasta un tope de 48h totales.
      </p>
      <div className="grid grid-cols-3 gap-1 text-[9px] uppercase font-bold">
        {(['PENDING', 'UNDER_REVIEW', 'CONFIRMED'] as IncidentStatus[]).map((s) => (
          <button key={s} type="button" onClick={() => setStatus(s)}
            className={`py-2 rounded-zn-sm border ${status === s ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}>
            {s === 'PENDING' ? 'Nuevas' : s === 'UNDER_REVIEW' ? 'Con respuesta' : 'Confirmadas'}
          </button>
        ))}
      </div>
      <ErrorText text={error} />

      <Card>
        <p className="text-xs text-on-primary/70 mb-2">
          <ShieldAlert size={14} className="inline mr-1" />
          Reportes "me pidió cancelar" por ID de motorizado — incluye al conductor con un solo reporte, aunque todavía no tenga ninguna denuncia de seguridad.
        </p>
        <div className="flex gap-2">
          <input className="flex-1 bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
            placeholder="ID del motorizado" value={lookupDriverId}
            onChange={(e) => setLookupDriverId(e.target.value)} />
          <GhostButton busy={lookupBusy} onClick={runLookup}>Buscar</GhostButton>
        </div>
        <ErrorText text={lookupError} />
        {lookupResult && (
          <div className="bg-surface-warm rounded-zn-sm p-2 space-y-1 mt-2">
            <Row label="Puntos de conducta" value={String(lookupResult.conductPoints)} />
            <Row label="Reportes totales" value={String(lookupResult.reports.length)} />
            {lookupResult.reports.length === 0 ? (
              <p className="text-xs text-muted-light">Sin reportes registrados.</p>
            ) : (
              lookupResult.reports.map((r) => (
                <p key={r.id} className="text-xs text-muted-light">{new Date(r.createdAt).toLocaleString('es-PE')} — pedido {r.rideId?.slice(0, 8) ?? '—'}</p>
              ))
            )}
          </div>
        )}
      </Card>

      {loading ? <p className="text-sm text-on-primary/70">Cargando…</p> : items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay denuncias en este estado.</p></Card>
      ) : (
        <div className="space-y-3">
          {items.map((i) => (
            <div key={i.id}><Card>
              <Row label="Motorizado" value={i.driverId} />
              <Row label="Categoría" value={i.category} />
              <Row label="Pedido" value={i.rideId || '—'} />
              <p className="text-sm text-on-surface/80">{i.description}</p>
              {i.driverResponse && <p className="text-xs text-[#1D5BBF]">Respuesta del motorizado: {i.driverResponse}</p>}
              {status !== 'CONFIRMED' && (
                <div className="space-y-2 pt-1">
                  <input className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
                    placeholder="Nota de la decisión (opcional)" value={note[i.id] || ''} maxLength={500}
                    onChange={(e) => setNote((n) => ({ ...n, [i.id]: e.target.value }))} />
                  <input className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
                    placeholder="Horas de restricción si confirmas (máx. 24, opcional)" value={hours[i.id] || ''}
                    onChange={(e) => setHours((h) => ({ ...h, [i.id]: e.target.value }))} />
                  <div className="grid grid-cols-3 gap-2">
                    <GhostButton busy={busyId === i.id} onClick={() => decide(i.id, 'DISMISSED', i.driverId, false, false)}>Desestimar</GhostButton>
                    <GhostButton busy={busyId === i.id} onClick={() => decide(i.id, 'FALSE_REPORT', i.driverId, false, false)}>Denuncia falsa</GhostButton>
                    <PrimaryButton busy={busyId === i.id} onClick={() => decide(i.id, 'CONFIRMED', i.driverId, true, false)}>Confirmar</PrimaryButton>
                  </div>
                  <GhostButton busy={busyId === i.id} onClick={() => decide(i.id, 'CONFIRMED', i.driverId, false, true)}>
                    <Ban size={14} />Confirmar y suspender (falta grave)
                  </GhostButton>
                  <GhostButton busy={busyId === i.driverId} onClick={() => expel(i.driverId)}>
                    <UserX size={14} />Expulsar definitivamente a este motorizado
                  </GhostButton>
                </div>
              )}
              <div className="pt-1 space-y-2">
                <GhostButton onClick={() => toggleRestrictions(i.driverId)}>
                  <Clock3 size={14} />{restrictionsOpen[i.driverId] ? 'Ocultar restricciones' : 'Ver restricciones de este motorizado'}
                </GhostButton>
                {restrictionsOpen[i.driverId] && (
                  <div className="space-y-2">
                    {(restrictions[i.driverId] || []).length === 0 ? (
                      <p className="text-xs text-muted-light">Sin restricciones registradas.</p>
                    ) : (
                      (restrictions[i.driverId] || []).map((r) => (
                        <div key={r.id} className="bg-surface-warm rounded-zn-sm p-2 space-y-1">
                          <Row label="Motivo" value={r.reason} />
                          <Row label="Vence" value={new Date(r.endsAt).toLocaleString('es-PE')} />
                          <Row label="Estado" value={!r.active ? 'Levantada/vencida' : r.liftedAt ? 'Levantada' : 'Activa'} />
                          {r.active && !r.liftedAt && (
                            <>
                              <GhostButton busy={busyId === r.id} onClick={() => liftRestriction(i.driverId, r.id)}>
                                <Check size={14} />Levantar restricción ahora
                              </GhostButton>
                              <div className="grid grid-cols-2 gap-2">
                                <input className="bg-surface border border-outline-warm rounded-zn-md px-2 py-1 text-xs outline-none text-on-surface-warm"
                                  placeholder="Horas a extender" value={extendHours[r.id] || ''}
                                  onChange={(e) => setExtendHours((h) => ({ ...h, [r.id]: e.target.value }))} />
                                <input className="bg-surface border border-outline-warm rounded-zn-md px-2 py-1 text-xs outline-none text-on-surface-warm"
                                  placeholder="Motivo de extensión" value={note[r.id] || ''} maxLength={500}
                                  onChange={(e) => setNote((n) => ({ ...n, [r.id]: e.target.value }))} />
                              </div>
                              <GhostButton busy={busyId === r.id} onClick={() => extendRestriction(i.driverId, r.id)}>
                                Extender restricción
                              </GhostButton>
                            </>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
                <GhostButton onClick={() => togglePressured(i.driverId)}>
                  <ShieldAlert size={14} />{pressuredOpen[i.driverId] ? 'Ocultar "me pidió cancelar"' : 'Ver reportes "me pidió cancelar"'}
                </GhostButton>
                {pressuredOpen[i.driverId] && (
                  <div className="bg-surface-warm rounded-zn-sm p-2 space-y-1">
                    <Row label="Puntos de conducta" value={String(pressured[i.driverId]?.conductPoints ?? 100)} />
                    <Row label="Reportes totales" value={String(pressured[i.driverId]?.reports.length ?? 0)} />
                    {(pressured[i.driverId]?.reports || []).map((r) => (
                      <p key={r.id} className="text-xs text-muted-light">{new Date(r.createdAt).toLocaleString('es-PE')} — pedido {r.rideId?.slice(0, 8) ?? '—'}</p>
                    ))}
                  </div>
                )}
                <GhostButton busy={busyId === i.driverId} onClick={() => liftSuspension(i.driverId)}>
                  Levantar suspensión de este motorizado
                </GhostButton>
              </div>
            </Card></div>
          ))}
        </div>
      )}
    </div>
  );
}

function AdminDestination() {
  const [items, setItems] = useState<ApiDestinationChange[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setItems(await AdminApi.destinationChanges()); }
    catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const resolve = (id: string) => {
    setBusyId(id); setError('');
    AdminApi.resolveDestinationChange(id, note[id]?.trim() || undefined)
      .then(() => load()).catch((err) => setError(errorMessage(err))).finally(() => setBusyId(null));
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-on-primary/70">Alguna parte rechazó el cambio de destino propuesto. El destino original sigue vigente hasta que decidas.</p>
      <ErrorText text={error} />
      {loading ? <p className="text-sm text-on-primary/70">Cargando…</p> : items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay cambios de destino escalados.</p></Card>
      ) : items.map((r) => (
        <div key={r.id}><Card>
          <Row label="Pedido" value={r.rideId} />
          <Row label="Destino original" value={r.originalDestination.address} />
          <Row label="Destino propuesto" value={r.newDestination.address} />
          {r.newPrice !== null && <Row label="Nuevo precio estimado" value={`S/ ${r.newPrice.toFixed(2)}`} />}
          <input className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
            placeholder="Qué se decidió (opcional)" value={note[r.id] || ''} maxLength={500}
            onChange={(e) => setNote((n) => ({ ...n, [r.id]: e.target.value }))} />
          <PrimaryButton busy={busyId === r.id} onClick={() => resolve(r.id)}><Check size={14} />Marcar como atendido</PrimaryButton>
        </Card></div>
      ))}
    </div>
  );
}

function AdminDisputes() {
  const [status, setStatus] = useState<DisputeStatusFilter>('OPEN');
  const [items, setItems] = useState<ApiDispute[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [decision, setDecision] = useState<Record<string, string>>({});
  const [investigation, setInvestigation] = useState<Record<string, Record<string, unknown>>>({});

  const load = useCallback(async (s: DisputeStatusFilter) => {
    setLoading(true); setError('');
    try { setItems(await AdminApi.disputes(s)); }
    catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(status); }, [status, load]);

  const investigate = (id: string) => {
    AdminApi.disputeInvestigation(id).then((inv) => setInvestigation((m) => ({ ...m, [id]: inv }))).catch((err) => setError(errorMessage(err)));
  };

  const decideDispute = (id: string) => {
    const text = decision[id]?.trim();
    if (!text) { setError('Escribe la decisión.'); return; }
    setBusyId(id); setError('');
    AdminApi.decideDispute(id, text).then(() => load(status)).catch((err) => setError(errorMessage(err))).finally(() => setBusyId(null));
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-on-primary/70">La propuesta económica es solo eso: una propuesta para ustedes. No mueve wallet ni comisiones automáticamente.</p>
      <div className="grid grid-cols-3 gap-1 text-[9px] uppercase font-bold">
        {(['OPEN', 'APPEALED_SUPERVISOR', 'APPEALED_ADMIN'] as DisputeStatusFilter[]).map((s) => (
          <button key={s} type="button" onClick={() => setStatus(s)}
            className={`py-2 rounded-zn-sm border ${status === s ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}>
            {s === 'OPEN' ? 'Abiertas' : s === 'APPEALED_SUPERVISOR' ? 'Apelación 1' : 'Apelación 2'}
          </button>
        ))}
      </div>
      <ErrorText text={error} />
      {loading ? <p className="text-sm text-on-primary/70">Cargando…</p> : items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay reclamos en este estado.</p></Card>
      ) : items.map((d) => (
        <div key={d.id}><Card>
          <Row label="Pedido" value={d.rideId} />
          <Row label="Categoría" value={d.category} />
          <p className="text-sm text-on-surface/80">{d.description}</p>
          {d.proposedAdjustment !== null && <Row label="Ajuste propuesto por quien reclama" value={`S/ ${d.proposedAdjustment.toFixed(2)}`} />}
          <GhostButton onClick={() => investigate(d.id)}>Ver expediente (PIN, GPS, evidencia, chat, SOS)</GhostButton>
          {investigation[d.id] && <InvestigationPanel data={investigation[d.id]} />}
          {status === 'OPEN' && (
            <>
              <input className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
                placeholder="Decisión" value={decision[d.id] || ''} maxLength={1000}
                onChange={(e) => setDecision((n) => ({ ...n, [d.id]: e.target.value }))} />
              <PrimaryButton busy={busyId === d.id} onClick={() => decideDispute(d.id)}>Decidir</PrimaryButton>
            </>
          )}
          {(status === 'APPEALED_SUPERVISOR' || status === 'APPEALED_ADMIN') && (
            <AppealPanel disputeId={d.id} onDecided={() => load(status)} />
          )}
        </Card></div>
      ))}
    </div>
  );
}

function AppealPanel({ disputeId, onDecided }: { disputeId: string; onDecided: () => void }) {
  const [appeals, setAppeals] = useState<ApiDisputeAppeal[]>([]);
  const [decision, setDecision] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    RidesApi.disputeAppeals(disputeId).then((r) => setAppeals(r.appeals)).catch((err) => setError(errorMessage(err)));
  }, [disputeId]);

  useEffect(() => { load(); }, [load]);

  const pending = appeals.find((a) => a.status === 'PENDING');

  const decide = () => {
    if (!pending) return;
    const text = decision.trim();
    if (!text) { setError('Escribe la decisión de la apelación.'); return; }
    setBusy(true); setError('');
    AdminApi.decideDisputeAppeal(pending.id, text)
      .then(() => { setDecision(''); load(); onDecided(); })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusy(false));
  };

  if (!pending) return <p className="text-xs text-muted-light pt-1 border-t border-outline">Sin apelación pendiente de resolver.</p>;

  return (
    <div className="space-y-2 pt-1 border-t border-outline">
      <Row label="Apelación de" value={pending.filedBy} />
      <p className="text-sm text-on-surface/80">{pending.reason}</p>
      <ErrorText text={error} />
      <input className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
        placeholder="Decisión de la apelación" value={decision} maxLength={1000} onChange={(e) => setDecision(e.target.value)} />
      <PrimaryButton busy={busy} onClick={decide}>Resolver apelación</PrimaryButton>
    </div>
  );
}

function AdminRouteDeviations() {
  const [items, setItems] = useState<ApiRouteDeviationAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setItems(await AdminApi.routeDeviations()); }
    catch (err) { setError(errorMessage(err)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const ack = (id: string) => {
    setBusyId(id); setError('');
    AdminApi.acknowledgeRouteDeviation(id, note[id]?.trim() || undefined)
      .then(() => load()).catch((err) => setError(errorMessage(err))).finally(() => setBusyId(null));
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-on-primary/70">Solo alerta y explica; nunca cancela el pedido ni sanciona al motorizado automáticamente.</p>
      <ErrorText text={error} />
      {loading ? <p className="text-sm text-on-primary/70">Cargando…</p> : items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay alertas de desvío abiertas.</p></Card>
      ) : items.map((a) => (
        <div key={a.id}><Card>
          <Row label="Pedido" value={a.rideId} />
          <Row label="Motorizado" value={a.driverId} />
          <Row label="Desvío" value={`${a.deviationKm.toFixed(2)} km de la ruta esperada`} />
          <input className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
            placeholder="Qué se averiguó (opcional)" value={note[a.id] || ''} maxLength={500}
            onChange={(e) => setNote((n) => ({ ...n, [a.id]: e.target.value }))} />
          <GhostButton busy={busyId === a.id} onClick={() => ack(a.id)}><Clock3 size={14} />Marcar como atendida</GhostButton>
        </Card></div>
      ))}
    </div>
  );
}

export default function AdminAudit() {
  const [sub, setSub] = useState<SubTab>('safety');
  const TABS: { key: SubTab; label: string }[] = [
    { key: 'safety', label: 'Seguridad' },
    { key: 'destination', label: 'Destino' },
    { key: 'disputes', label: 'Disputas' },
    { key: 'routes', label: 'Rutas' },
  ];
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-[#B8860B]"><ShieldAlert size={16} /><p className="text-xs font-bold">Auditoría y soporte</p></div>
      <div className="grid grid-cols-4 gap-1 text-[9px] uppercase font-bold">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => setSub(t.key)}
            className={`py-2 rounded-zn-sm border ${sub === t.key ? 'border-[#B8860B] text-[#B8860B] bg-surface' : 'border-outline text-on-primary/70'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {sub === 'safety' && <AdminSafety />}
      {sub === 'destination' && <AdminDestination />}
      {sub === 'disputes' && <AdminDisputes />}
      {sub === 'routes' && <AdminRouteDeviations />}
    </div>
  );
}
