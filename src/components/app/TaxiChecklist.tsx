/**
 * ZÉNITH — Checklist documental TAXI (FASE 2A).
 * Solo aplica a conductores que eligieron "Auto" en Mis documentos. Sin este
 * checklist completo (y vigente), el conductor no aparece como TAXI aunque
 * su estado general sea APPROVED (lo exige dispatch.service.ts en el servidor).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Upload, XCircle } from 'lucide-react';
import { TaxiChecklistApi, TaxiChecklistInput } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiTaxiChecklist } from '../../api/types';
import { Card, PrimaryButton, ErrorText } from './ui';

const LICENSE_CATEGORIES = ['A-IIa', 'A-IIb', 'A-IIIa', 'A-IIIb', 'A-IIIc'];

type FileField = 'dniPhoto' | 'soatPhoto' | 'technicalReviewPhoto' | 'tucPhoto' | 'vehicleFrontPhoto' | 'vehicleSidePhoto' | 'vehiclePlatePhoto' | 'facePhoto';
const FILE_FIELDS: Array<{ key: FileField; label: string }> = [
  { key: 'dniPhoto', label: 'Foto del DNI' },
  { key: 'soatPhoto', label: 'Foto del SOAT' },
  { key: 'technicalReviewPhoto', label: 'Foto de la revisión técnica' },
  { key: 'tucPhoto', label: 'Foto del TUC / tarjeta de circulación' },
  { key: 'vehicleFrontPhoto', label: 'Foto del auto — frontal' },
  { key: 'vehicleSidePhoto', label: 'Foto del auto — lateral' },
  { key: 'vehiclePlatePhoto', label: 'Foto de la placa' },
  { key: 'facePhoto', label: 'Foto de tu rostro' },
];

const smallInput = 'w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm placeholder:text-muted-light disabled:opacity-60';

export default function TaxiChecklist() {
  const [checklist, setChecklist] = useState<ApiTaxiChecklist | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState({ dniNumber: '', licenseCategory: '', soatExpiry: '', technicalReviewExpiry: '', tucNumber: '' });
  const files = useRef<Partial<Record<FileField, File>>>({});
  const [fileNames, setFileNames] = useState<Partial<Record<FileField, string>>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const c = await TaxiChecklistApi.myChecklist();
      setChecklist(c);
      setForm({
        dniNumber: c.dniNumber || '',
        licenseCategory: c.licenseCategory || '',
        soatExpiry: c.soatExpiry ? c.soatExpiry.slice(0, 10) : '',
        technicalReviewExpiry: c.technicalReviewExpiry ? c.technicalReviewExpiry.slice(0, 10) : '',
        tucNumber: c.tucNumber || '',
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const onFile = (field: FileField) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] || null;
    if (f) {
      files.current[field] = f;
      setFileNames((n) => ({ ...n, [field]: f.name }));
    }
  };

  const submit = () => {
    if (!form.dniNumber.trim()) return setError('Escribe tu número de DNI.');
    if (!LICENSE_CATEGORIES.map((c) => c.toUpperCase()).includes(form.licenseCategory.toUpperCase())) {
      return setError('Elige tu categoría de licencia (A-IIa o superior).');
    }
    if (!form.soatExpiry) return setError('Indica el vencimiento de tu SOAT.');
    if (!form.technicalReviewExpiry) return setError('Indica el vencimiento de tu revisión técnica.');
    if (!form.tucNumber.trim()) return setError('Escribe el número de tu TUC/tarjeta de circulación.');
    for (const { key, label } of FILE_FIELDS) {
      if (!files.current[key] && !checklist?.hasAllPhotos) return setError(`Sube: ${label}.`);
    }
    setBusy(true);
    setError('');
    const input: TaxiChecklistInput = { ...form, ...files.current };
    TaxiChecklistApi.submit(input)
      .then((c) => { setChecklist(c); files.current = {}; setFileNames({}); })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusy(false));
  };

  if (loading) return <p className="text-sm text-on-primary/70">Cargando checklist…</p>;

  return (
    <Card className={checklist?.complete ? 'border border-primary/40' : undefined}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-on-surface">Checklist TAXI</p>
        <span className={`text-[10px] uppercase border rounded-zn-sm px-2 py-1 flex items-center gap-1 ${checklist?.complete ? 'text-primary border-primary/40' : 'text-[#B8860B] border-[#B8860B]/40'}`}>
          {checklist?.complete ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
          {checklist?.complete ? 'Completo' : 'Incompleto'}
        </span>
      </div>
      <p className="text-xs text-muted-light">Sin este checklist completo y vigente no apareces como TAXI, aunque tu cuenta esté aprobada.</p>

      <div className="grid grid-cols-2 gap-2">
        <input className={`${smallInput} col-span-2`} placeholder="Número de DNI" value={form.dniNumber} onChange={(e) => setForm((f) => ({ ...f, dniNumber: e.target.value }))} maxLength={20} />
        <select className="col-span-2 bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm" value={form.licenseCategory} onChange={(e) => setForm((f) => ({ ...f, licenseCategory: e.target.value }))}>
          <option value="" disabled>Categoría de licencia (A-IIa o superior)...</option>
          {LICENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <div>
          <p className="text-[10px] uppercase text-muted-light">SOAT vence</p>
          <input type="date" className={smallInput} value={form.soatExpiry} onChange={(e) => setForm((f) => ({ ...f, soatExpiry: e.target.value }))} />
        </div>
        <div>
          <p className="text-[10px] uppercase text-muted-light">Revisión técnica vence</p>
          <input type="date" className={smallInput} value={form.technicalReviewExpiry} onChange={(e) => setForm((f) => ({ ...f, technicalReviewExpiry: e.target.value }))} />
        </div>
        <input className={`${smallInput} col-span-2`} placeholder="Número de TUC / tarjeta de circulación" value={form.tucNumber} onChange={(e) => setForm((f) => ({ ...f, tucNumber: e.target.value }))} maxLength={30} />
      </div>

      <div className="grid grid-cols-2 gap-2">
        {FILE_FIELDS.map(({ key, label }) => (
          <label key={key} className="flex items-center justify-center gap-1 border border-dashed border-outline-warm rounded-zn-md py-3 px-2 text-[11px] text-muted-light cursor-pointer hover:border-primary/50 text-center">
            <Upload size={13} />{fileNames[key] ? fileNames[key] : label}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={onFile(key)} />
          </label>
        ))}
      </div>

      <ErrorText text={error} />
      <PrimaryButton busy={busy} onClick={submit}>{checklist?.submittedAt ? 'Actualizar checklist' : 'Enviar checklist TAXI'}</PrimaryButton>
    </Card>
  );
}
