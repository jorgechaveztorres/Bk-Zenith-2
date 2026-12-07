/**
 * ZÉNITH — Ver estado de mis reclamos (disputas) y apelar una decisión (Bloque D, lado pasajero).
 * Antes solo se podía presentar un reclamo (DisputeForm); no había manera de ver en qué quedó
 * ni de apelar, aunque RidesApi.myDisputes/.appealDispute ya existían en el backend.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Gavel } from 'lucide-react';
import { RidesApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiDispute, DisputeStatus } from '../../api/types';
import { Card, PrimaryButton, ErrorText, Row } from './ui';

const APPEAL_WINDOW_HOURS = 48;

const CATEGORY_LABEL: Record<string, string> = {
  COBRO: 'Cobro',
  SERVICIO: 'Servicio',
  SEGURIDAD: 'Seguridad',
  PRODUCTO: 'Producto',
  OTRO: 'Otro',
};

const STATUS_LABEL: Record<DisputeStatus, string> = {
  OPEN: 'En revisión',
  DECIDED: 'Decidido',
  APPEALED_SUPERVISOR: 'Apelado (supervisor)',
  APPEALED_ADMIN: 'Apelado (admin superior)',
  CLOSED: 'Cerrado',
};

const canAppeal = (d: ApiDispute): boolean => {
  if (d.status !== 'DECIDED' || !d.decisionNotifiedAt) return false;
  const deadline = new Date(d.decisionNotifiedAt).getTime() + APPEAL_WINDOW_HOURS * 3_600_000;
  return Date.now() <= deadline;
};

export default function MyDisputes() {
  const [items, setItems] = useState<ApiDispute[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [appealingId, setAppealingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setItems(await RidesApi.myDisputes());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const appeal = (id: string) => {
    const text = reason[id]?.trim();
    if (!text) { setError('Explica por qué apelas antes de enviar.'); return; }
    setBusyId(id);
    setError('');
    RidesApi.appealDispute(id, text)
      .then(() => { setAppealingId(null); return load(); })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  if (loading) return <p className="text-sm text-on-primary/70">Cargando…</p>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Gavel size={20} className="text-primary" />
        <h2 className="text-lg font-bold">Mis reclamos</h2>
      </div>
      <ErrorText text={error} />
      {items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No has presentado ningún reclamo.</p></Card>
      ) : (
        items.map((d) => (
          <div key={d.id}>
            <Card>
              <Row label="Categoría" value={CATEGORY_LABEL[d.category] || d.category} />
              <Row label="Estado" value={STATUS_LABEL[d.status]} />
              <p className="text-sm text-on-surface/80">{d.description}</p>
              {d.decision && <p className="text-xs text-[#1D5BBF]">Decisión: {d.decision}</p>}
              {canAppeal(d) && (
                appealingId === d.id ? (
                  <div className="space-y-2">
                    <textarea
                      className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
                      placeholder="Por qué no estás de acuerdo con la decisión"
                      maxLength={1000}
                      rows={3}
                      value={reason[d.id] || ''}
                      onChange={(e) => setReason((r) => ({ ...r, [d.id]: e.target.value }))}
                    />
                    <PrimaryButton busy={busyId === d.id} onClick={() => appeal(d.id)}>Enviar apelación</PrimaryButton>
                  </div>
                ) : (
                  <PrimaryButton onClick={() => setAppealingId(d.id)}>Apelar esta decisión</PrimaryButton>
                )
              )}
            </Card>
          </div>
        ))
      )}
    </div>
  );
}
