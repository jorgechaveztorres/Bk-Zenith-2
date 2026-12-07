/**
 * ZÉNITH — Denuncias de seguridad contra el motorizado (Bloque B, lado motorizado).
 * Antes el admin podía confirmar una denuncia y restringir/suspender sin que el
 * motorizado se enterara ni pudiera responder: DriverSafetyApi.myIncidents/.respond
 * existían en el backend pero ninguna pantalla los llamaba.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { DriverSafetyApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiSafetyIncident, IncidentStatus } from '../../api/types';
import { Card, PrimaryButton, ErrorText, Row } from './ui';

const CATEGORY_LABEL: Record<string, string> = {
  CONDUCTA_INAPROPIADA: 'Conducta inapropiada',
  MANEJO_TEMERARIO: 'Manejo temerario',
  ALTERACION_PEDIDO: 'Alteración del pedido',
  AGRESION: 'Agresión',
  FRAUDE: 'Fraude',
  OTRO: 'Otro',
};

const STATUS_LABEL: Record<IncidentStatus, string> = {
  PENDING: 'Nueva',
  UNDER_REVIEW: 'Ya respondiste, en revisión',
  CONFIRMED: 'Confirmada',
  DISMISSED: 'Desestimada',
  FALSE_REPORT: 'Marcada como denuncia falsa',
};

export default function DriverSafety() {
  const [items, setItems] = useState<ApiSafetyIncident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [response, setResponse] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setItems(await DriverSafetyApi.myIncidents());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const respond = (id: string) => {
    const text = response[id]?.trim();
    if (!text) { setError('Escribe tu respuesta antes de enviar.'); return; }
    setBusyId(id);
    setError('');
    DriverSafetyApi.respond(id, text)
      .then(() => load())
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  if (loading) return <p className="text-sm text-on-primary/70">Cargando…</p>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <ShieldAlert size={20} className="text-primary" />
        <h2 className="text-lg font-bold">Denuncias en mi contra</h2>
      </div>
      <ErrorText text={error} />
      {items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No tienes ninguna denuncia registrada.</p></Card>
      ) : (
        items.map((i) => (
          <div key={i.id}>
            <Card>
              <Row label="Categoría" value={CATEGORY_LABEL[i.category] || i.category} />
              <Row label="Estado" value={STATUS_LABEL[i.status]} />
              <p className="text-sm text-on-surface/80">{i.description}</p>
              {i.driverResponse ? (
                <p className="text-xs text-[#1D5BBF]">Tu respuesta: {i.driverResponse}</p>
              ) : i.status === 'PENDING' ? (
                <div className="space-y-2">
                  <textarea
                    className="w-full bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
                    placeholder="Tu versión de los hechos"
                    maxLength={1000}
                    rows={3}
                    value={response[i.id] || ''}
                    onChange={(e) => setResponse((r) => ({ ...r, [i.id]: e.target.value }))}
                  />
                  <PrimaryButton busy={busyId === i.id} onClick={() => respond(i.id)}>Enviar mi respuesta</PrimaryButton>
                </div>
              ) : null}
              {i.decisionNote && <p className="text-xs text-muted-light">Decisión: {i.decisionNote}</p>}
            </Card>
          </div>
        ))
      )}
    </div>
  );
}
