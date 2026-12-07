/**
 * ZÉNITH — Denuncia de seguridad del cliente contra el motorizado (Bloque B).
 * Antes RidesApi.fileSafetyIncident existía en el backend pero ninguna pantalla
 * lo llamaba: el cliente no tenía forma de denunciar al motorizado de un pedido.
 */
import React, { useState } from 'react';
import { ShieldAlert, Check } from 'lucide-react';
import { RidesApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { IncidentCategory } from '../../api/types';
import { PrimaryButton, GhostButton, ErrorText } from './ui';

const CATEGORIES: { key: IncidentCategory; label: string }[] = [
  { key: 'CONDUCTA_INAPROPIADA', label: 'Conducta' },
  { key: 'MANEJO_TEMERARIO', label: 'Manejo' },
  { key: 'ALTERACION_PEDIDO', label: 'Pedido' },
  { key: 'AGRESION', label: 'Agresión' },
  { key: 'FRAUDE', label: 'Fraude' },
  { key: 'OTRO', label: 'Otro' },
];

export default function ReportDriverForm({ driverId, rideId }: { driverId: string; rideId: string }) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<IncidentCategory>('CONDUCTA_INAPROPIADA');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  if (sent) return <p className="text-[10px] uppercase text-[#B8860B] text-center">Denuncia enviada a soporte.</p>;
  if (!open) return <GhostButton onClick={() => setOpen(true)}><ShieldAlert size={14} />Denunciar al motorizado</GhostButton>;

  const submit = () => {
    const desc = description.trim();
    if (!desc) { setError('Describe lo ocurrido.'); return; }
    setBusy(true); setError('');
    RidesApi.fileSafetyIncident(driverId, category, desc, rideId)
      .then(() => setSent(true))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-1 text-[9px] uppercase font-bold">
        {CATEGORIES.map((c) => (
          <button key={c.key} type="button" onClick={() => setCategory(c.key)}
            className={`py-2 rounded-zn-sm border ${category === c.key ? 'border-primary text-primary bg-surface-warm' : 'border-outline text-muted-light'}`}>
            {c.label}
          </button>
        ))}
      </div>
      <textarea
        className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm placeholder:text-muted-light"
        placeholder="Describe lo ocurrido" value={description} maxLength={1500} rows={3}
        onChange={(e) => setDescription(e.target.value)}
      />
      <ErrorText text={error} />
      <div className="grid grid-cols-2 gap-2">
        <GhostButton onClick={() => setOpen(false)}>Cancelar</GhostButton>
        <PrimaryButton busy={busy} onClick={submit}><Check size={14} />Enviar denuncia</PrimaryButton>
      </div>
    </div>
  );
}
