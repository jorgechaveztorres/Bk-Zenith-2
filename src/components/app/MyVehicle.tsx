/**
 * ZÉNITH TAXI — "Mi vehículo": el conductor registra su auto para PRIMA.
 * Paso 1 datos y modelo, paso 2 documentos, paso 3 fotos con la cámara, y envío.
 * Todo se valida otra vez en el servidor (vehicle-admission.service.ts).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Upload } from 'lucide-react';
import {
  ApiCatalogItem, ApiMyVehicle, DOC_LABEL, PHOTO_SLOTS, SLOT_LABEL, VEHICLE_STATUS_LABEL, VehicleDocType, VehiclesApi,
} from '../../api/vehicles';
import { errorMessage } from '../../api/http';
import { Card, PrimaryButton, GhostButton, ErrorText, Row } from './ui';
import VehiclePhotoCapture from './VehiclePhotoCapture';

const LICENSES = ['A-IIa', 'A-IIb', 'A-IIIa', 'A-IIIb', 'A-IIIc'];
const FUELS = [['GASOLINA', 'Gasolina'], ['GNV', 'GNV'], ['GLP', 'GLP'], ['DIESEL', 'Diésel'], ['ELECTRICO', 'Eléctrico']];
const POWERTRAINS = [['COMBUSTION', 'Combustión'], ['ELECTRIC', 'Eléctrico'], ['HYBRID', 'Híbrido']];
const input = 'w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm placeholder:text-muted-light disabled:opacity-60';

const EDITABLE = new Set(['DRAFT', 'OBSERVED']);

const emptyForm = {
  plate: '', catalogId: '', catalogNotFound: false, brand: '', model: '', version: '', modelYear: '', color: '', vin: '',
  vehicleClass: 'M1', powertrain: '', fuelType: '', displacementCc: '', netWeightKg: '', doors: '', seatsInclDriver: '',
  ownerType: 'SELF' as 'SELF' | 'THIRD_PARTY', licenseCategory: '',
};

export default function MyVehicle() {
  const [data, setData] = useState<ApiMyVehicle | null>(null);
  const [catalog, setCatalog] = useState<ApiCatalogItem[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [docForm, setDocForm] = useState<{ docType: VehicleDocType; docNumber: string; expiresAt: string; file: File | null }>(
    { docType: 'TIV', docNumber: '', expiresAt: '', file: null }
  );

  const apply = (d: ApiMyVehicle) => {
    setData(d);
    const v = d.vehicle;
    if (v) {
      setForm({
        plate: v.plate, catalogId: v.catalogId || '', catalogNotFound: v.catalogNotFound, brand: v.brand || '', model: v.model || '',
        version: v.version || '', modelYear: v.modelYear ? String(v.modelYear) : '', color: v.color || '', vin: '',
        vehicleClass: v.vehicleClass || 'M1', powertrain: v.powertrain || '', fuelType: v.fuelType || '',
        displacementCc: v.displacementCc ? String(v.displacementCc) : '', netWeightKg: v.netWeightKg ? String(v.netWeightKg) : '',
        doors: v.doors ? String(v.doors) : '', seatsInclDriver: v.seatsInclDriver ? String(v.seatsInclDriver) : '',
        ownerType: v.ownerType, licenseCategory: d.licenseCategory ? LICENSES.find((l) => l.toUpperCase() === d.licenseCategory) || '' : '',
      });
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [d, c] = await Promise.all([VehiclesApi.mine(), VehiclesApi.catalog()]);
      apply(d);
      setCatalog(c);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<ApiMyVehicle>) => {
    setBusy(true);
    setError('');
    try { apply(await fn()); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  const chooseModel = (id: string) => {
    const c = catalog.find((x) => x.id === id);
    setForm((f) => ({
      ...f, catalogId: id, catalogNotFound: false,
      ...(c ? {
        brand: c.brand, model: c.model, version: c.version, powertrain: c.powertrain || f.powertrain,
        displacementCc: c.displacementCc ? String(c.displacementCc) : f.displacementCc, netWeightKg: c.netWeightKg ? String(c.netWeightKg) : f.netWeightKg,
        doors: c.doors ? String(c.doors) : f.doors, seatsInclDriver: c.seatsInclDriver ? String(c.seatsInclDriver) : f.seatsInclDriver,
      } : {}),
    }));
  };

  const saveData = () => run(() => VehiclesApi.save({
    plate: form.plate, catalogId: form.catalogNotFound ? null : form.catalogId || null, catalogNotFound: form.catalogNotFound,
    brand: form.brand, model: form.model, version: form.version, modelYear: form.modelYear, color: form.color,
    vin: form.vin || undefined, vehicleClass: form.vehicleClass, powertrain: form.powertrain, fuelType: form.fuelType,
    displacementCc: form.displacementCc, netWeightKg: form.netWeightKg, doors: form.doors, seatsInclDriver: form.seatsInclDriver,
    ownerType: form.ownerType, requestedCategory: 'PRIMA', licenseCategory: form.licenseCategory,
  }));

  const uploadDoc = () => {
    if (!docForm.file) { setError('Elige el archivo del documento.'); return; }
    const file = docForm.file;
    void run(async () => {
      const d = await VehiclesApi.addDocument({ docType: docForm.docType, docNumber: docForm.docNumber, expiresAt: docForm.expiresAt }, file);
      setDocForm({ docType: docForm.docType, docNumber: '', expiresAt: '', file: null });
      return d;
    });
  };

  if (loading) return <Card><p className="text-sm text-muted-light">Cargando tu vehículo…</p></Card>;

  const v = data?.vehicle;
  const status = v?.status || 'DRAFT';
  const editable = !v || EDITABLE.has(status);
  const set = (k: keyof typeof emptyForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const docTypes: VehicleDocType[] = form.ownerType === 'THIRD_PARTY' ? ['TIV', 'SOAT', 'CITV', 'TUC', 'OWNER_AUTH', 'TECH_SHEET'] : ['TIV', 'SOAT', 'CITV', 'TUC', 'TECH_SHEET'];
  const currentDoc = (t: VehicleDocType) => data?.documents.find((d) => d.docType === t && d.isCurrent);
  const hasPhoto = (s: string) => Boolean(data?.photos.find((p) => p.slot === s && p.isCurrent));

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-on-surface">Mi vehículo para Zénith Taxi PRIMA</p>
          {v && <span className="text-[10px] uppercase font-bold border border-primary/40 text-primary rounded-zn-sm px-2 py-1">{VEHICLE_STATUS_LABEL[status]}</span>}
        </div>
        {v?.statusReason && (status === 'OBSERVED' || status === 'REJECTED' || status === 'SUSPENDED' || status === 'EXPIRED') && (
          <p className="text-sm text-zenith-error flex gap-2"><AlertTriangle size={16} className="shrink-0" />{v.statusReason}</p>
        )}
        {status === 'APPROVED' && v?.approvalValidUntil && (
          <Row label="Habilitado hasta" value={v.approvalValidUntil} />
        )}
        {!editable && status !== 'APPROVED' && status !== 'EXPIRED' && (
          <p className="text-xs text-muted-light">Tu vehículo está en manos del equipo de Zénith. Te avisaremos cuando haya novedades.</p>
        )}
        {status === 'EXPIRED' && (
          <p className="text-xs text-muted-light">Sube abajo el documento renovado. Cuando lo validemos, vuelves a recibir viajes de taxi.</p>
        )}
      </Card>

      <Card>
        <p className="text-sm font-bold text-on-surface">1. Datos del auto</p>
        <p className="text-xs text-muted-light">Cópialos de tu tarjeta de identificación vehicular.</p>
        <input disabled={!editable} className={input} placeholder="Placa (ej. ABC123)" value={form.plate} onChange={set('plate')} maxLength={10} />
        <select disabled={!editable} className={input} value={form.catalogNotFound ? '__none' : form.catalogId}
          onChange={(e) => e.target.value === '__none' ? setForm((f) => ({ ...f, catalogId: '', catalogNotFound: true })) : chooseModel(e.target.value)}>
          <option value="">Elige marca, modelo y versión</option>
          {catalog.map((c) => (
            <option key={c.id} value={c.id}>{`${c.brand} ${c.model} ${c.version}${c.yearFrom ? ` (${c.yearFrom}${c.yearTo ? `–${c.yearTo}` : '+'})` : ''}`}</option>
          ))}
          <option value="__none">No encuentro mi versión</option>
        </select>
        {form.catalogNotFound && (
          <>
            <p className="text-xs text-muted-light">Escribe tu modelo tal como sale en la tarjeta. Lo revisaremos antes de seguir.</p>
            <div className="grid grid-cols-3 gap-2">
              <input disabled={!editable} className={input} placeholder="Marca" value={form.brand} onChange={set('brand')} />
              <input disabled={!editable} className={input} placeholder="Modelo" value={form.model} onChange={set('model')} />
              <input disabled={!editable} className={input} placeholder="Versión" value={form.version} onChange={set('version')} />
            </div>
          </>
        )}
        <div className="grid grid-cols-2 gap-2">
          <input disabled={!editable} className={input} placeholder="Año del modelo" inputMode="numeric" value={form.modelYear} onChange={set('modelYear')} />
          <input disabled={!editable} className={input} placeholder="Color" value={form.color} onChange={set('color')} />
        </div>
        <input disabled={!editable} className={input} placeholder={v?.vinLast4 ? `VIN guardado (termina en ${v.vinLast4})` : 'VIN (17 caracteres)'} value={form.vin} onChange={set('vin')} maxLength={17} />
        <div className="grid grid-cols-2 gap-2">
          <select disabled={!editable} className={input} value={form.powertrain} onChange={set('powertrain')}>
            <option value="">Tipo de motor</option>
            {POWERTRAINS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <select disabled={!editable} className={input} value={form.fuelType} onChange={set('fuelType')}>
            <option value="">Combustible</option>
            {FUELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input disabled={!editable} className={input} placeholder="Peso neto (kg)" inputMode="numeric" value={form.netWeightKg} onChange={set('netWeightKg')} />
          <input disabled={!editable} className={input} placeholder="Cilindrada (cm³)" inputMode="numeric" value={form.displacementCc} onChange={set('displacementCc')} />
          <input disabled={!editable} className={input} placeholder="Puertas" inputMode="numeric" value={form.doors} onChange={set('doors')} />
          <input disabled={!editable} className={input} placeholder="Asientos con el conductor" inputMode="numeric" value={form.seatsInclDriver} onChange={set('seatsInclDriver')} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select disabled={!editable} className={input} value={form.ownerType} onChange={set('ownerType')}>
            <option value="SELF">El auto es mío</option>
            <option value="THIRD_PARTY">Es de otra persona</option>
          </select>
          <select disabled={!editable} className={input} value={form.licenseCategory} onChange={set('licenseCategory')}>
            <option value="">Mi licencia</option>
            {LICENSES.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        {editable && <GhostButton disabled={busy} onClick={saveData}>Guardar datos</GhostButton>}
      </Card>

      {v && (
        <Card>
          <p className="text-sm font-bold text-on-surface">2. Documentos</p>
          <div className="flex flex-col gap-1">
            {docTypes.map((t) => {
              const d = currentDoc(t);
              return (
                <div key={t} className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2"><FileText size={14} />{DOC_LABEL[t]}{t === 'TECH_SHEET' && <span className="text-xs text-muted-light">(opcional)</span>}</span>
                  <span className={`text-xs ${d?.status === 'VALID' ? 'text-primary' : d?.status === 'REJECTED' || d?.status === 'OBSERVED' || d?.status === 'EXPIRED' ? 'text-zenith-error' : 'text-muted-light'}`}>
                    {!d ? 'Falta' : d.status === 'VALID' ? 'Validado' : d.status === 'PENDING' ? 'Subido' : d.status === 'EXPIRED' ? 'Vencido' : `Corregir: ${d.reviewNote || ''}`}
                    {d?.expiresAt ? ` · vence ${d.expiresAt}` : ''}
                  </span>
                </div>
              );
            })}
          </div>
          <select className={input} value={docForm.docType} onChange={(e) => setDocForm((f) => ({ ...f, docType: e.target.value as VehicleDocType }))}>
            {docTypes.map((t) => <option key={t} value={t}>{DOC_LABEL[t]}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input className={input} placeholder="Número del documento" value={docForm.docNumber} onChange={(e) => setDocForm((f) => ({ ...f, docNumber: e.target.value }))} />
            {['SOAT', 'CITV', 'TUC'].includes(docForm.docType) && (
              <input className={input} type="date" title="Fecha de vencimiento" value={docForm.expiresAt} onChange={(e) => setDocForm((f) => ({ ...f, expiresAt: e.target.value }))} />
            )}
          </div>
          <label className="flex items-center gap-2 text-sm text-on-surface-warm cursor-pointer">
            <Upload size={16} />
            <span>{docForm.file ? docForm.file.name : 'Elegir foto o PDF del documento'}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden"
              onChange={(e) => setDocForm((f) => ({ ...f, file: e.target.files?.[0] || null }))} />
          </label>
          <GhostButton disabled={busy || !docForm.file} onClick={uploadDoc}>Subir documento</GhostButton>
        </Card>
      )}

      {v && editable && (
        <Card>
          <p className="text-sm font-bold text-on-surface">3. Fotos del auto</p>
          <p className="text-xs text-muted-light">Tómalas ahora con la cámara, de día y con el auto limpio. No se aceptan fotos de la galería.</p>
          <div className="flex flex-col gap-2">
            {PHOTO_SLOTS.map((s) => (
              <React.Fragment key={s}><VehiclePhotoCapture label={SLOT_LABEL[s]} done={hasPhoto(s)} disabled={busy}
                onCaptured={async (p) => {
                  setError('');
                  try { apply(await VehiclesApi.addPhoto(s, p.blob, p.capturedAt)); } catch (err) { setError(errorMessage(err)); }
                }} /></React.Fragment>
            ))}
          </div>
        </Card>
      )}

      <ErrorText text={error} />

      {v && editable && (
        <Card>
          {data && data.missing.length > 0 ? (
            <div className="flex flex-col gap-1">
              <p className="text-sm font-bold text-on-surface">Antes de enviar te falta:</p>
              {data.missing.map((m) => <p key={m} className="text-xs text-muted-light">• {m}</p>)}
            </div>
          ) : (
            <p className="text-sm text-primary flex items-center gap-2"><CheckCircle2 size={16} />Todo listo para enviar.</p>
          )}
          <PrimaryButton busy={busy} disabled={!data || data.missing.length > 0} onClick={() => run(VehiclesApi.submit)}>Enviar a revisión</PrimaryButton>
        </Card>
      )}
    </div>
  );
}
