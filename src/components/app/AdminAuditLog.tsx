/**
 * ZÉNITH — Panel admin: bitácora de auditoría (audit_logs). Quién aprobó, bloqueó
 * o rechazó qué y cuándo. Solo lectura.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ListChecks, Search } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiAuditLog } from '../../api/types';
import { Card, ErrorText } from './ui';

export default function AdminAuditLog() {
  const [search, setSearch] = useState('');
  const [logs, setLogs] = useState<ApiAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (q: string) => {
    setLoading(true);
    setError('');
    try {
      setLogs(await AdminApi.auditLogs({ search: q.trim() || undefined }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(''); }, [load]);

  const runSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void load(search);
  };

  return (
    <div className="space-y-3">
      <p className="text-xs uppercase font-bold text-muted-light flex items-center gap-1.5"><ListChecks size={14} />Bitácora de auditoría</p>
      <form onSubmit={runSearch} className="flex gap-2">
        <input
          className="flex-1 bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm placeholder:text-muted-light"
          placeholder="Acción o ID del objetivo"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="submit" className="zn-btn-icon" aria-label="Buscar"><Search size={18} /></button>
      </form>
      <ErrorText text={error} />
      {loading ? (
        <p className="text-sm text-on-primary/70">Cargando…</p>
      ) : logs.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">Sin registros.</p></Card>
      ) : (
        <div className="space-y-2">
          {logs.map((l) => (
            <div key={l.id}>
              <Card className="!gap-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-xs">{l.action}</p>
                  <p className="text-[9px] text-muted-light shrink-0">{new Date(l.createdAt).toLocaleString('es-PE')}</p>
                </div>
                {l.targetType && <p className="text-[10px] text-muted-light">{l.targetType}: {l.targetId}</p>}
                {l.actorId && <p className="text-[10px] text-muted-light">Por: {l.actorId}</p>}
                {l.details && Object.keys(l.details).length > 0 && (
                  <p className="text-[10px] text-muted-light truncate">{JSON.stringify(l.details)}</p>
                )}
              </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
