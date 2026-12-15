/**
 * ZÉNITH — Panel admin: errores de la app del celular (pasajero, motorizado y admin),
 * agrupados por error. Sin nombres, teléfonos, correos ni ubicaciones.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiClientErrorDetail, ApiClientErrorGroup } from '../../api/types';
import { Card, ErrorText } from './ui';

const KIND_LABEL: Record<string, string> = { crash: 'Pantalla en blanco', js_error: 'Error', unhandled: 'Error sin manejar', api: 'Falla al hablar con el servidor' };
const ROLE_LABEL: Record<string, string> = { passenger: 'cliente', driver: 'motorizado', admin: 'admin', anonymous: 'sin sesión' };
const fmt = (d: string) => new Date(d).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function ErrorDetail({ fingerprint }: { fingerprint: string }) {
  const [detail, setDetail] = useState<ApiClientErrorDetail | null | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    AdminApi.clientError(fingerprint).then(setDetail).catch((err) => setError(errorMessage(err)));
  }, [fingerprint]);
  if (error) return <ErrorText text={error} />;
  if (detail === undefined) return <p className="text-xs text-muted-light">Cargando…</p>;
  if (detail === null) return <p className="text-xs text-muted-light">Este caso ya se borró (se guardan 30 días).</p>;
  return (
    <div className="mt-1 space-y-1">
      <p className="text-[11px] text-muted-light">
        Último caso: {fmt(detail.created_at)} · {detail.platform || 'sin plataforma'} · versión {detail.app_version || '—'}
      </p>
      {detail.stack ? (
        <pre className="text-[10px] whitespace-pre-wrap break-all bg-surface-warm border border-outline-warm rounded-zn-sm p-2 max-h-48 overflow-auto">{detail.stack}</pre>
      ) : <p className="text-[11px] text-muted-light">Sin detalle técnico.</p>}
    </div>
  );
}

export default function AdminClientErrors() {
  const [days, setDays] = useState(7);
  const [groups, setGroups] = useState<ApiClientErrorGroup[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (d: number) => {
    setLoading(true);
    setError('');
    try {
      setGroups(await AdminApi.clientErrors(d));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(days); }, [days, load]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <select
          className="flex-1 bg-surface-warm border border-outline-warm rounded-zn-md px-3 py-2 text-xs outline-none text-on-surface-warm"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          aria-label="Periodo"
        >
          <option value={1}>Últimas 24 horas</option>
          <option value={7}>Últimos 7 días</option>
          <option value={30}>Últimos 30 días</option>
        </select>
        <button type="button" className="zn-btn-icon" aria-label="Actualizar" onClick={() => void load(days)} disabled={loading}>
          <RefreshCw size={18} />
        </button>
      </div>

      <ErrorText text={error} />

      {loading && !groups ? (
        <p className="text-sm text-on-primary/70">Cargando…</p>
      ) : groups && groups.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">Sin errores en este periodo.</p></Card>
      ) : (
        <div className="space-y-2">
          {(groups ?? []).map((g) => (
            <div key={g.fingerprint}>
            <Card className="!gap-1">
              <button type="button" className="text-left w-full" onClick={() => setOpen(open === g.fingerprint ? null : g.fingerprint)}
                aria-expanded={open === g.fingerprint}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9px] uppercase text-primary">{KIND_LABEL[g.kind] ?? g.kind}</span>
                  <span className="text-[10px] font-bold shrink-0">{g.total} {g.total === 1 ? 'vez' : 'veces'} · {g.users} {g.users === 1 ? 'usuario' : 'usuarios'}</span>
                </div>
                <p className="text-sm font-bold break-words">{g.message}</p>
                <p className="text-[11px] text-muted-light">
                  {g.screen || 'pantalla desconocida'} · {g.roles.map((r) => ROLE_LABEL[r] ?? r).join(', ') || '—'} · versión {g.versions.join(', ') || '—'}
                </p>
                <p className="text-[10px] text-muted-light">Primera vez {fmt(g.firstSeen)} · última {fmt(g.lastSeen)}</p>
              </button>
              {open === g.fingerprint && <ErrorDetail fingerprint={g.fingerprint} />}
            </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
