/**
 * ZÉNITH TAXI — Panel de vehículos: cola de admisión, ficha con chequeos, vencimientos,
 * catálogo maestro, categorías, inspecciones y roles del personal.
 * El servidor decide permisos (staff-permission.middleware.ts); aquí solo se ocultan botones.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Eye } from 'lucide-react';
import {
  ApiCatalogItem, ApiInspectionDetail, ApiQueueItem, ApiVehicleCategory, ApiVehicleDetail, CATALOG_STATUS_LABEL, CatalogStatus,
  DOC_LABEL, PHOTO_SLOTS, SLOT_LABEL, StaffVehiclesApi, VEHICLE_STATUS_LABEL, VehicleStatus,
} from '../../api/vehicles';
import { errorMessage } from '../../api/http';
import { Card, PrimaryButton, GhostButton, ErrorText, Row } from './ui';
import VehiclePhotoCapture from './VehiclePhotoCapture';

const input = 'w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm placeholder:text-muted-light disabled:opacity-60';
const chip = (active: boolean) =>
  `px-3 py-1.5 rounded-zn-sm border text-xs ${active ? 'border-primary text-primary bg-surface' : 'border-outline text-on-surface/70'}`;

type Tab = 'queue' | 'expiring' | 'inspections' | 'catalog' | 'categories' | 'staff';
type Me = { isAdmin: boolean; roles: string[]; canApprove: boolean };

const QUEUE_FILTERS: Array<[string, string]> = [
  ['', 'Por revisar'], ['OBSERVED', 'Observados'], ['APPROVED', 'Aprobados'], ['SUSPENDED', 'Suspendidos'], ['EXPIRED', 'Vencidos'], ['REJECTED', 'Rechazados'],
];

/** Pide un texto obligatorio; null si la persona cancela. */
const ask = (label: string): string | null => {
  const v = window.prompt(label);
  if (v === null) return null;
  return v.trim() ? v.trim() : ask(`${label} (no puede quedar vacío)`);
};

function ProtectedThumb({ load, label }: { load: () => Promise<string>; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const open = async () => {
    try { setUrl(await load()); } catch { setFailed(true); }
  };
  if (url) return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={label} className="w-full h-24 object-cover rounded-zn-sm" /></a>;
  return (
    <button type="button" onClick={open} className="h-24 w-full rounded-zn-sm border border-outline text-xs text-muted-light flex items-center justify-center gap-1">
      <Eye size={12} />{failed ? 'No se pudo abrir' : label}
    </button>
  );
}

function VehicleDetail({ id, me, onBack }: { id: string; me: Me; onBack: () => void }) {
  const [d, setD] = useState<ApiVehicleDetail | null>(null);
  const [catalog, setCatalog] = useState<ApiCatalogItem[]>([]);
  const [vin, setVin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setD(await StaffVehiclesApi.detail(id));
      setCatalog(await StaffVehiclesApi.catalog('ACTIVE'));
    } catch (err) { setError(errorMessage(err)); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const act = async (fn: () => Promise<ApiVehicleDetail>) => {
    setBusy(true);
    setError('');
    try { setD(await fn()); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  if (!d) return <Card><GhostButton onClick={onBack}><ArrowLeft size={14} />Volver</GhostButton><ErrorText text={error} /></Card>;
  const v = d.vehicle;
  const st = v.status as VehicleStatus;
  const reviewing = st === 'RECEIVED' || st === 'IN_REVIEW' || st === 'INSPECTION_PENDING';
  const checks = d.checks;

  return (
    <div className="flex flex-col gap-4">
      <GhostButton onClick={onBack}><ArrowLeft size={14} />Volver a la lista</GhostButton>
      <Card>
        <div className="flex items-center justify-between">
          <p className="text-base font-bold text-on-surface">{v.plate} · {[v.brand, v.model, v.version].filter(Boolean).join(' ')}</p>
          <span className="text-[10px] uppercase font-bold text-primary">{VEHICLE_STATUS_LABEL[st]}</span>
        </div>
        {v.statusReason && <p className="text-xs text-muted-light">{v.statusReason}</p>}
        <Row label="Año" value={v.modelYear ?? '—'} />
        <Row label="Motor / combustible" value={`${v.powertrain || '—'} / ${v.fuelType || '—'}`} />
        <Row label="Peso neto" value={v.netWeightKg ? `${v.netWeightKg} kg` : '—'} />
        <Row label="Puertas / asientos" value={`${v.doors ?? '—'} / ${v.seatsInclDriver ?? '—'}`} />
        <Row label="Propietario" value={v.ownerType === 'SELF' ? 'El conductor' : 'Otra persona'} />
        <Row label="Modelo del catálogo" value={d.catalog ? `${d.catalog.brand} ${d.catalog.model} ${d.catalog.version}` : v.catalogNotFound ? 'No lo encontró en la lista' : '—'} />
        <Row label="Habilitado hasta" value={v.approvalValidUntil || '—'} />
        <Row label="VIN" value={vin || (v.vinLast4 ? `…${v.vinLast4}` : '—')} />
        {me.isAdmin && d.hasFullVin && !vin && (
          <GhostButton disabled={busy} onClick={async () => { try { setVin(await StaffVehiclesApi.vin(id)); } catch (err) { setError(errorMessage(err)); } }}>Ver VIN completo (queda registrado)</GhostButton>
        )}
      </Card>

      {(checks.legal.length + checks.catalogMismatches.length + checks.category.length + checks.reusedPhotos.length + checks.approvalBlockers.length) > 0 && (
        <Card>
          <p className="text-sm font-bold text-on-surface flex items-center gap-2"><AlertTriangle size={14} />Chequeos</p>
          {checks.legal.map((x) => <p key={`l${x}`} className="text-xs text-zenith-error">Legal: {x}</p>)}
          {checks.catalogMismatches.map((x) => <p key={`m${x}`} className="text-xs text-zenith-error">No coincide con el catálogo: {x}</p>)}
          {checks.category.map((x) => <p key={`c${x}`} className="text-xs text-zenith-error">PRIMA: {x}</p>)}
          {checks.reusedPhotos.map((x) => <p key={`r${x.slot}${x.otherPlate}`} className="text-xs text-zenith-error">Foto {SLOT_LABEL[x.slot as keyof typeof SLOT_LABEL] || x.slot} repetida en la placa {x.otherPlate}</p>)}
          {checks.approvalBlockers.map((x) => <p key={`b${x}`} className="text-xs text-muted-light">Falta para aprobar: {x}</p>)}
        </Card>
      )}

      <Card>
        <p className="text-sm font-bold text-on-surface">Conductores</p>
        {d.drivers.map((dr) => (
          <div key={dr.driverId} className="text-xs text-on-surface">
            {dr.name || dr.driverId} · licencia {dr.licenseCategory || '—'} · identidad {dr.identityStatus || '—'} · cuenta {dr.driverStatus || '—'}
          </div>
        ))}
      </Card>

      <Card>
        <p className="text-sm font-bold text-on-surface">Documentos</p>
        {d.documents.filter((doc) => doc.isCurrent).map((doc) => (
          <div key={doc.id} className="flex flex-col gap-2 border-b border-outline pb-2">
            <div className="flex justify-between text-sm">
              <span>{DOC_LABEL[doc.docType]} {doc.docNumber ? `· ${doc.docNumber}` : ''}</span>
              <span className="text-xs text-muted-light">{doc.status}{doc.expiresAt ? ` · vence ${doc.expiresAt}` : ''}</span>
            </div>
            {doc.reviewNote && <p className="text-xs text-muted-light">{doc.reviewNote}</p>}
            <div className="grid grid-cols-3 gap-2 items-center">
              <ProtectedThumb label="Abrir" load={() => StaffVehiclesApi.fileUrl(id, 'document', doc.id)} />
              {doc.status !== 'VALID' && <GhostButton disabled={busy} onClick={() => act(() => StaffVehiclesApi.reviewDocument(id, doc.id, 'VALID'))}>Válido</GhostButton>}
              {doc.status !== 'OBSERVED' && <GhostButton disabled={busy} onClick={() => { const n = ask('¿Qué debe corregir?'); if (n) void act(() => StaffVehiclesApi.reviewDocument(id, doc.id, 'OBSERVED', n)); }}>Observar</GhostButton>}
            </div>
          </div>
        ))}
      </Card>

      <Card>
        <p className="text-sm font-bold text-on-surface">Fotos</p>
        <div className="grid grid-cols-2 gap-2">
          {d.photos.filter((p) => p.isCurrent).map((p) => (
            <div key={p.id} className="flex flex-col gap-1">
              <span className="text-[10px] text-muted-light">{SLOT_LABEL[p.slot] || p.slot}{p.inspectionId ? ' (inspección)' : ''}</span>
              <ProtectedThumb label="Ver foto" load={() => StaffVehiclesApi.fileUrl(id, 'photo', p.id)} />
            </div>
          ))}
        </div>
      </Card>

      {d.inspections.length > 0 && (
        <Card>
          <p className="text-sm font-bold text-on-surface">Inspecciones</p>
          {d.inspections.map((i) => (
            <div key={i.id} className="text-xs text-on-surface">
              {i.kind} · {i.mode} · {i.status}{i.recommendation ? ` · recomienda ${i.recommendation}` : ''}{i.scheduledFor ? ` · ${i.scheduledFor}` : ''}
              {i.items.filter((it) => it.result !== 'APPROVED').map((it) => <p key={it.key} className="text-muted-light pl-2">{it.key}: {it.result}{it.comment ? ` (${it.comment})` : ''}</p>)}
            </div>
          ))}
        </Card>
      )}

      <Card>
        <p className="text-sm font-bold text-on-surface">Acciones</p>
        {st === 'RECEIVED' && <GhostButton disabled={busy} onClick={() => act(() => StaffVehiclesApi.startReview(id))}>Tomar para revisar</GhostButton>}
        {(reviewing || v.catalogNotFound) && catalog.length > 0 && (
          <select className={input} disabled={busy} value="" onChange={(e) => e.target.value && act(() => StaffVehiclesApi.linkCatalog(id, e.target.value))}>
            <option value="">Vincular a un modelo activo del catálogo</option>
            {catalog.map((c) => <option key={c.id} value={c.id}>{`${c.brand} ${c.model} ${c.version}`}</option>)}
          </select>
        )}
        {reviewing && (
          <GhostButton disabled={busy} onClick={() => {
            const when = window.prompt('Fecha y hora de la inspección (AAAA-MM-DD HH:MM)', '');
            if (when !== null) void act(() => StaffVehiclesApi.scheduleInspection(id, { kind: 'ADMISSION', mode: 'PHYSICAL', scheduledFor: when ? new Date(when.trim().replace(' ', 'T')).toISOString() : undefined }));
          }}>Programar inspección física</GhostButton>
        )}
        {reviewing && <GhostButton disabled={busy} onClick={() => { const r = ask('¿Qué debe corregir el conductor?'); if (r) void act(() => StaffVehiclesApi.observe(id, r)); }}>Observar y devolver al conductor</GhostButton>}
        {me.canApprove && reviewing && (
          <PrimaryButton busy={busy} disabled={checks.approvalBlockers.length > 0}
            onClick={() => { if (window.confirm(`¿Aprobar ${v.plate} para PRIMA? El conductor podrá recibir viajes de taxi.`)) void act(() => StaffVehiclesApi.approve(id)); }}>
            Aprobar para PRIMA
          </PrimaryButton>
        )}
        {me.canApprove && reviewing && <GhostButton disabled={busy} onClick={() => { const r = ask('Motivo del rechazo'); if (r) void act(() => StaffVehiclesApi.reject(id, r)); }}>Rechazar</GhostButton>}
        {me.isAdmin && st === 'APPROVED' && <GhostButton disabled={busy} onClick={() => { const r = ask('Motivo de la suspensión'); if (r) void act(() => StaffVehiclesApi.suspend(id, r)); }}>Suspender</GhostButton>}
        {me.isAdmin && (st === 'SUSPENDED' || st === 'REJECTED') && <GhostButton disabled={busy} onClick={() => { const r = ask('Motivo para reabrir la revisión'); if (r) void act(() => StaffVehiclesApi.reactivate(id, r)); }}>Reabrir revisión</GhostButton>}
        {d.warnings?.map((w) => <p key={w} className="text-xs text-muted-light">{w}</p>)}
        <ErrorText text={error} />
      </Card>

      <Card>
        <p className="text-sm font-bold text-on-surface">Historial</p>
        {d.events.map((e, i) => (
          <p key={i} className="text-xs text-muted-light">{e.at || ''} · {e.from || '—'} → {e.to} · {e.actorRole}{e.reason ? ` · ${e.reason}` : ''}</p>
        ))}
      </Card>
    </div>
  );
}

function InspectionForm({ id, onBack }: { id: string; onBack: () => void }) {
  const [d, setD] = useState<ApiInspectionDetail | null>(null);
  type ItemState = { result: string; comment: string };
  const [items, setItems] = useState<Record<string, ItemState>>({});
  const [odometer, setOdometer] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const apply = (x: ApiInspectionDetail) => {
    setD(x);
    setItems(Object.fromEntries(x.checklist.map((c) => [c.key, { result: c.result || '', comment: c.comment || '' }])));
  };
  useEffect(() => { StaffVehiclesApi.inspection(id).then(apply).catch((err) => setError(errorMessage(err))); }, [id]);

  const run = async (fn: () => Promise<ApiInspectionDetail>) => {
    setBusy(true);
    setError('');
    try { apply(await fn()); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  const save = () => StaffVehiclesApi.saveInspectionItems(id, Object.entries(items)
    .filter(([, v]) => (v as ItemState).result).map(([key, v]) => ({ key, result: (v as ItemState).result, comment: (v as ItemState).comment || undefined })));

  if (!d) return <Card><GhostButton onClick={onBack}><ArrowLeft size={14} />Volver</GhostButton><ErrorText text={error} /></Card>;
  const open = d.inspection.status === 'IN_PROGRESS';

  return (
    <div className="flex flex-col gap-4">
      <GhostButton onClick={onBack}><ArrowLeft size={14} />Volver</GhostButton>
      <Card>
        <p className="text-sm font-bold text-on-surface">Inspección {d.inspection.kind} · {d.inspection.mode} · {d.inspection.status}</p>
        {d.inspection.status === 'SCHEDULED' && <PrimaryButton busy={busy} onClick={() => run(() => StaffVehiclesApi.startInspection(id))}>Empezar inspección</PrimaryButton>}
      </Card>
      {open && (
        <>
          <Card>
            {d.checklist.map((c) => (
              <div key={c.key} className="flex flex-col gap-1 border-b border-outline pb-2">
                <span className="text-xs text-on-surface">{c.label}</span>
                <div className="flex gap-1">
                  {[['APPROVED', 'Bien'], ['OBSERVED', 'Observar'], ['REJECTED', 'Rechaza'], ['NOT_APPLICABLE', 'No aplica']].map(([k, l]) => (
                    <button key={k} type="button" className={chip(items[c.key]?.result === k)}
                      onClick={() => setItems((s) => ({ ...s, [c.key]: { ...s[c.key], result: k } }))}>{l}</button>
                  ))}
                </div>
                {(items[c.key]?.result === 'OBSERVED' || items[c.key]?.result === 'REJECTED') && (
                  <input className={input} placeholder="Comentario (obligatorio)" value={items[c.key]?.comment || ''}
                    onChange={(e) => setItems((s) => ({ ...s, [c.key]: { ...s[c.key], comment: e.target.value } }))} />
                )}
              </div>
            ))}
            <GhostButton disabled={busy} onClick={() => run(save)}>Guardar avance</GhostButton>
          </Card>
          <Card>
            <p className="text-sm font-bold text-on-surface">Fotos de la inspección</p>
            {PHOTO_SLOTS.map((s) => (
              <React.Fragment key={s}><VehiclePhotoCapture label={SLOT_LABEL[s]} done={d.photos.some((p) => p.slot === s)} disabled={busy}
                onCaptured={async (p) => { setError(''); try { apply(await StaffVehiclesApi.inspectionPhoto(id, s, p.blob)); } catch (err) { setError(errorMessage(err)); } }} /></React.Fragment>
            ))}
          </Card>
          <Card>
            <input className={input} placeholder="Kilometraje" inputMode="numeric" value={odometer} onChange={(e) => setOdometer(e.target.value)} />
            <input className={input} placeholder="Notas" value={notes} onChange={(e) => setNotes(e.target.value)} />
            {[['APPROVE', 'Recomiendo aprobar'], ['OBSERVE', 'Recomiendo observar'], ['REJECT', 'Recomiendo rechazar']].map(([k, l]) => (
              <GhostButton key={k} disabled={busy} onClick={() => run(async () => {
                await save();
                return StaffVehiclesApi.submitInspection(id, { recommendation: k, odometerKm: odometer ? Number(odometer) : undefined, notes: notes || undefined });
              })}>{l}</GhostButton>
            ))}
          </Card>
        </>
      )}
      <ErrorText text={error} />
    </div>
  );
}

function CatalogTab({ me }: { me: Me }) {
  const [items, setItems] = useState<ApiCatalogItem[]>([]);
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<Partial<ApiCatalogItem> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canEdit = me.isAdmin || me.roles.includes('CATALOG_EDITOR');

  const load = useCallback(async () => {
    try { setItems(await StaffVehiclesApi.catalog(filter)); } catch (err) { setError(errorMessage(err)); }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setError('');
    try {
      if (editing.id) await StaffVehiclesApi.updateCatalog(editing.id, editing);
      else await StaffVehiclesApi.createCatalog(editing);
      setEditing(null);
      await load();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  const setStatus = async (id: string, status: CatalogStatus) => {
    const note = status === 'NOT_ADMITTED' || status === 'INACTIVE' ? ask('Motivo') : undefined;
    if (note === null) return;
    setError('');
    try { await StaffVehiclesApi.setCatalogStatus(id, status, note); await load(); } catch (err) { setError(errorMessage(err)); }
  };
  const field = (k: keyof ApiCatalogItem, label: string, numeric = false) => (
    <input className={input} placeholder={label} inputMode={numeric ? 'numeric' : undefined}
      value={editing?.[k] == null ? '' : String(editing[k])}
      onChange={(e) => setEditing((x) => ({ ...x, [k]: numeric ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value }))} />
  );

  if (editing) {
    return (
      <Card>
        <p className="text-sm font-bold text-on-surface">{editing.id ? 'Editar modelo' : 'Nuevo modelo'}</p>
        <p className="text-xs text-muted-light">Llena los datos desde la ficha técnica oficial de esa versión y año. Al editar un modelo activo vuelve a evaluación.</p>
        <div className="grid grid-cols-3 gap-2">{field('brand', 'Marca')}{field('model', 'Modelo')}{field('version', 'Versión')}</div>
        <div className="grid grid-cols-2 gap-2">{field('yearFrom', 'Año desde', true)}{field('yearTo', 'Año hasta', true)}</div>
        <div className="grid grid-cols-2 gap-2">
          {field('vehicleClass', 'Clase (M1)')}
          <select className={input} value={editing.powertrain || ''} onChange={(e) => setEditing((x) => ({ ...x, powertrain: e.target.value || null }))}>
            <option value="">Tipo de motor</option><option value="COMBUSTION">Combustión</option><option value="ELECTRIC">Eléctrico</option><option value="HYBRID">Híbrido</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {field('displacementCc', 'Cilindrada cm³', true)}{field('netWeightKg', 'Peso neto kg', true)}
          {field('evRangeKm', 'Autonomía km (eléctrico)', true)}{field('evPowerKw', 'Potencia kW (eléctrico)', true)}
          {field('doors', 'Puertas', true)}{field('seatsInclDriver', 'Asientos con conductor', true)}
        </div>
        <div className="grid grid-cols-2 gap-2">{field('bodyType', 'Carrocería')}{field('candidateCategory', 'Categoría candidata (PRIMA)')}</div>
        {field('techSource', 'Fuente de la ficha técnica')}
        {field('techSourceUrl', 'Enlace a la ficha técnica')}
        {field('notes', 'Notas')}
        <PrimaryButton busy={busy} onClick={save}>Guardar</PrimaryButton>
        <GhostButton onClick={() => setEditing(null)}>Cancelar</GhostButton>
        <ErrorText text={error} />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1">
        {['', 'IN_EVALUATION', 'ACTIVE', 'INACTIVE', 'NOT_ADMITTED'].map((s) => (
          <button key={s} type="button" className={chip(filter === s)} onClick={() => setFilter(s)}>{s ? CATALOG_STATUS_LABEL[s as CatalogStatus] : 'Todos'}</button>
        ))}
      </div>
      {canEdit && <GhostButton onClick={() => setEditing({ vehicleClass: 'M1', candidateCategory: 'PRIMA' })}>Agregar modelo</GhostButton>}
      <ErrorText text={error} />
      {items.map((c) => (
        <React.Fragment key={c.id}><Card>
          <div className="flex justify-between">
            <span className="text-sm font-semibold text-on-surface">{c.brand} {c.model} {c.version}{c.yearFrom ? ` (${c.yearFrom}${c.yearTo ? `–${c.yearTo}` : '+'})` : ''}</span>
            <span className="text-[10px] uppercase text-primary">{CATALOG_STATUS_LABEL[c.status]}</span>
          </div>
          <p className="text-xs text-muted-light">
            {c.powertrain || 'motor ?'} · {c.netWeightKg ? `${c.netWeightKg} kg` : 'peso ?'} · {c.displacementCc ? `${c.displacementCc} cm³` : 'cilindrada ?'} · {c.doors ?? '?'} puertas · {c.seatsInclDriver ?? '?'} asientos · {c.techSource ? 'con ficha' : 'sin ficha técnica'}
          </p>
          <div className="flex flex-wrap gap-1">
            {canEdit && <button type="button" className={chip(false)} onClick={() => setEditing(c)}>Editar</button>}
            {me.isAdmin && c.status !== 'ACTIVE' && <button type="button" className={chip(false)} onClick={() => setStatus(c.id, 'ACTIVE')}>Activar</button>}
            {me.isAdmin && c.status === 'ACTIVE' && <button type="button" className={chip(false)} onClick={() => setStatus(c.id, 'INACTIVE')}>Desactivar</button>}
            {me.isAdmin && c.status !== 'NOT_ADMITTED' && <button type="button" className={chip(false)} onClick={() => setStatus(c.id, 'NOT_ADMITTED')}>No admitir</button>}
          </div>
        </Card></React.Fragment>
      ))}
    </div>
  );
}

function CategoriesTab({ me }: { me: Me }) {
  const [cats, setCats] = useState<ApiVehicleCategory[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setCats(await StaffVehiclesApi.categories()); } catch (err) { setError(errorMessage(err)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const edit = async (c: ApiVehicleCategory, key: 'minModelYear' | 'inspectionIntervalDays', label: string) => {
    const v = window.prompt(label, c[key] == null ? '' : String(c[key]));
    if (v === null) return;
    setError('');
    try { await StaffVehiclesApi.updateCategory(c.code, { [key]: v === '' ? null : Number(v) }); await load(); } catch (err) { setError(errorMessage(err)); }
  };
  return (
    <div className="flex flex-col gap-3">
      <ErrorText text={error} />
      {cats.map((c) => (
        <React.Fragment key={c.code}><Card>
          <div className="flex justify-between"><span className="text-sm font-bold text-on-surface">{c.name}</span><span className="text-[10px] uppercase text-primary">{c.status}</span></div>
          {c.description && <p className="text-xs text-muted-light">{c.description}</p>}
          <Row label="Año mínimo" value={c.minModelYear ?? 'Sin definir'} />
          <Row label="Asientos / puertas mínimas" value={`${c.minSeats ?? '—'} / ${c.minDoors ?? '—'}`} />
          <Row label="Inspección cada" value={c.inspectionIntervalDays ? `${c.inspectionIntervalDays} días` : '—'} />
          {me.isAdmin && c.status === 'ACTIVE' && (
            <div className="flex gap-1">
              <button type="button" className={chip(false)} onClick={() => edit(c, 'minModelYear', 'Año mínimo del modelo (vacío para no exigir)')}>Cambiar año mínimo</button>
              <button type="button" className={chip(false)} onClick={() => edit(c, 'inspectionIntervalDays', 'Días entre inspecciones')}>Cambiar intervalo</button>
            </div>
          )}
        </Card></React.Fragment>
      ))}
      <p className="text-xs text-muted-light">MAGNA está inactiva y ÁUREA reservada. En esta fase solo se admite PRIMA.</p>
    </div>
  );
}

function StaffTab() {
  const [staff, setStaff] = useState<Array<{ userId: string; role: string; canApprove: boolean; name: string; email: string | null }>>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('REVIEWER');
  const [canApprove, setCanApprove] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setStaff(await StaffVehiclesApi.staffList()); } catch (err) { setError(errorMessage(err)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const grant = async () => {
    setError('');
    try { await StaffVehiclesApi.grant(email.trim(), role, canApprove); setEmail(''); await load(); } catch (err) { setError(errorMessage(err)); }
  };
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className="text-sm font-bold text-on-surface">Dar un rol</p>
        <input className={input} placeholder="Correo de la cuenta" value={email} onChange={(e) => setEmail(e.target.value)} />
        <select className={input} value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="REVIEWER">Revisor de documentos</option>
          <option value="INSPECTOR">Inspector</option>
          <option value="CATALOG_EDITOR">Editor del catálogo</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-on-surface"><input type="checkbox" checked={canApprove} onChange={(e) => setCanApprove(e.target.checked)} />Puede aprobar y rechazar vehículos</label>
        <PrimaryButton disabled={!email.trim()} onClick={grant}>Dar rol</PrimaryButton>
        <ErrorText text={error} />
      </Card>
      {staff.map((s) => (
        <React.Fragment key={`${s.userId}${s.role}`}><Card>
          <Row label={s.role} value={`${s.name}${s.canApprove ? ' · aprueba' : ''}`} />
          <GhostButton onClick={async () => { try { await StaffVehiclesApi.revoke(s.userId, s.role); await load(); } catch (err) { setError(errorMessage(err)); } }}>Quitar rol</GhostButton>
        </Card></React.Fragment>
      ))}
    </div>
  );
}

export default function AdminVehicles() {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>('queue');
  const [filter, setFilter] = useState('');
  const [queue, setQueue] = useState<ApiQueueItem[]>([]);
  const [expiring, setExpiring] = useState<Array<{ id: string; plate: string; title: string; approvalValidUntil: string | null; driverName: string | null }>>([]);
  const [inspections, setInspections] = useState<Array<{ id: string; kind: string; status: string; plate: string; title: string; scheduledFor: string | null }>>([]);
  const [openVehicle, setOpenVehicle] = useState<string | null>(null);
  const [openInspection, setOpenInspection] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => { StaffVehiclesApi.me().then(setMe).catch((err) => setError(errorMessage(err))); }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      if (tab === 'queue') setQueue(await StaffVehiclesApi.queue(filter));
      if (tab === 'expiring') setExpiring(await StaffVehiclesApi.expiring());
      if (tab === 'inspections') setInspections(await StaffVehiclesApi.myInspections());
    } catch (err) { setError(errorMessage(err)); }
  }, [tab, filter]);
  useEffect(() => { if (!openVehicle && !openInspection) void load(); }, [load, openVehicle, openInspection]);

  if (!me) return <Card><ErrorText text={error} />{!error && <p className="text-sm text-muted-light">Cargando…</p>}</Card>;
  if (openVehicle) return <VehicleDetail id={openVehicle} me={me} onBack={() => setOpenVehicle(null)} />;
  if (openInspection) return <InspectionForm id={openInspection} onBack={() => setOpenInspection(null)} />;

  const tabs: Array<[Tab, string]> = [['queue', 'Admisión'], ['expiring', 'Por vencer'], ['inspections', 'Mis inspecciones'], ['catalog', 'Catálogo'], ['categories', 'Categorías']];
  if (me.isAdmin) tabs.push(['staff', 'Personal']);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1">
        {tabs.map(([k, l]) => <button key={k} type="button" className={chip(tab === k)} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <ErrorText text={error} />

      {tab === 'queue' && (
        <>
          <div className="flex flex-wrap gap-1">
            {QUEUE_FILTERS.map(([k, l]) => <button key={k} type="button" className={chip(filter === k)} onClick={() => setFilter(k)}>{l}</button>)}
          </div>
          {queue.length === 0 && <p className="text-sm text-muted-light">No hay vehículos aquí.</p>}
          {queue.map((q) => (
            <button key={q.id} type="button" onClick={() => setOpenVehicle(q.id)} className="zn-card text-left flex flex-col gap-1">
              <div className="flex justify-between">
                <span className="text-sm font-semibold text-on-surface">{q.plate} · {q.title}</span>
                <span className="text-[10px] uppercase text-primary">{VEHICLE_STATUS_LABEL[q.status]}</span>
              </div>
              <span className="text-xs text-muted-light">{q.driverName || 'Sin nombre'}{q.submittedAt ? ` · enviado ${q.submittedAt}` : ''}{q.catalogNotFound ? ' · modelo fuera del catálogo' : ''}</span>
              {q.alerts.map((a) => <span key={a} className="text-xs text-zenith-error">{a}</span>)}
            </button>
          ))}
        </>
      )}

      {tab === 'expiring' && (
        <>
          {expiring.length === 0 && <p className="text-sm text-muted-light">Ningún vehículo vence en los próximos días.</p>}
          {expiring.map((x) => (
            <button key={x.id} type="button" onClick={() => setOpenVehicle(x.id)} className="zn-card text-left">
              <Row label={`${x.plate} · ${x.title}`} value={x.approvalValidUntil || '—'} />
              <span className="text-xs text-muted-light">{x.driverName || ''}</span>
            </button>
          ))}
        </>
      )}

      {tab === 'inspections' && (
        <>
          {inspections.length === 0 && <p className="text-sm text-muted-light">No tienes inspecciones asignadas.</p>}
          {inspections.map((i) => (
            <button key={i.id} type="button" onClick={() => setOpenInspection(i.id)} className="zn-card text-left">
              <Row label={`${i.plate} · ${i.title}`} value={i.status} />
              <span className="text-xs text-muted-light">{i.kind}{i.scheduledFor ? ` · ${i.scheduledFor}` : ''}</span>
            </button>
          ))}
        </>
      )}

      {tab === 'catalog' && <CatalogTab me={me} />}
      {tab === 'categories' && <CategoriesTab me={me} />}
      {tab === 'staff' && me.isAdmin && <StaffTab />}
    </div>
  );
}
