/**
 * ZÉNITH — Reclamo formal posterior al servicio (Bloque D). Disponible para
 * cliente y motorizado sobre un pedido ya terminado (entregado o cancelado).
 */
import React, { useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { RidesApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { DisputeCategory } from '../../api/types';
import { PrimaryButton, GhostButton, ErrorText } from './ui';

const CATEGORIES: { key: DisputeCategory; label: string }[] = [
  { key: 'COBRO', label: 'Cobro' },
  { key: 'SERVICIO', label: 'Servicio' },
  { key: 'SEGURIDAD', label: 'Robo / seguridad' },
  { key: 'PRODUCTO', label: 'Producto incompleto' },
  { key: 'OTRO', label: 'Otro' },
];

export default function DisputeForm({ rideId }: { rideId: string }) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<DisputeCategory>('SERVICIO');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  if (sent) return <p className="text-[10px] uppercase text-[#B8860B] text-center">Reclamo enviado a soporte.</p>;
  if (!open) return <GhostButton onClick={() => setOpen(true)}><AlertTriangle size={14} />Reportar un problema con este pedido</GhostButton>;

  const submit = () => {
    const desc = description.trim();
    if (!desc) { setError('Describe el problema.'); return; }
    const adj = amount.trim() ? Number(amount) : undefined;
    setBusy(true); setError('');
    RidesApi.fileDispute(rideId, category, desc, adj)
      .then(() => setSent(true))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-5 gap-1 text-[9px] uppercase font-bold">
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
      <input
        className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm placeholder:text-muted-light"
        placeholder="Monto que propones como ajuste (opcional)" value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <ErrorText text={error} />
      <div className="grid grid-cols-2 gap-2">
        <GhostButton onClick={() => setOpen(false)}>Cancelar</GhostButton>
        <PrimaryButton busy={busy} onClick={submit}><Check size={14} />Enviar reclamo</PrimaryButton>
      </div>
    </div>
  );
}
