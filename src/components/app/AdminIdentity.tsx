/**
 * ZÉNITH — Panel admin: verificaciones de identidad (migración 031).
 * Único lugar de la app donde se ven las fotos de DNI/selfie/placa. Se cargan como
 * blob privado (con sesión de admin) y se liberan al cerrar la ficha.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Check, X, Ban } from 'lucide-react';
import { IdentityApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiIdentityReviewItem, IdentityDocKind, IdentityStatus } from '../../api/types';
import { Card, ErrorText, GhostButton, PrimaryButton, Row } from './ui';

const TABS: { key: IdentityStatus; label: string }[] = [
  { key: 'SUBMITTED', label: 'Por revisar' },
  { key: 'APPROVED', label: 'Aprobados' },
  { key: 'REJECTED', label: 'Rechazados' },
  { key: 'INCOMPLETE', label: 'Incompletos' },
];

const DOC_NAME: Record<IdentityDocKind, string> = {
  DNI_FRONT: 'DNI adelante',
  DNI_BACK: 'DNI atrás',
  SELFIE_DNI: 'Selfie con DNI',
  PLATE: 'Moto con placa',
};

function PrivatePhoto({ userId, kind }: { userId: string; kind: IdentityDocKind }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    let created: string | null = null;
    IdentityApi.adminPhotoUrl(userId, kind)
      .then((u) => { created = u; if (alive) setUrl(u); else URL.revokeObjectURL(u); })
      .catch((e) => alive && setErr(errorMessage(e)));
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [userId, kind]);
  return (
    <figure className="space-y-1">
      <figcaption className="text-[11px] uppercase text-muted-light">{DOC_NAME[kind]}</figcaption>
      {url ? <img src={url} alt={DOC_NAME[kind]} className="w-full rounded-zn-sm border border-outline" /> : <p className="text-xs text-muted-light">{err || 'Cargando…'}</p>}
    </figure>
  );
}

export default function AdminIdentity() {
  const [tab, setTab] = useState<IdentityStatus>('SUBMITTED');
  const [items, setItems] = useState<ApiIdentityReviewItem[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (t: IdentityStatus) => {
    setError('');
    try {
      setItems(await IdentityApi.adminList(t));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => { void load(tab); }, [tab, load]);

  const act = (fn: () => Promise<unknown>) => async () => {
    setBusy(true);
    setError('');
    try {
      await fn();
      setOpen(null);
      await load(tab);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-2 text-[11px] font-bold uppercase">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => { setTab(t.key); setOpen(null); }}
            className={`py-2 rounded-zn-sm border ${tab === t.key ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <ErrorText text={error} />
      {items.length === 0 && <p className="text-sm text-on-primary/70">No hay cuentas en esta lista.</p>}
      {items.map((it) => (
        <React.Fragment key={it.userId}>
        <Card>
          <button type="button" className="text-left" onClick={() => setOpen(open === it.userId ? null : it.userId)}>
            <p className="font-bold text-on-surface">{it.fullName} <span className="text-xs text-muted-light">({it.role === 'driver' ? 'Motorizado' : 'Cliente'})</span></p>
            <p className="text-xs text-muted-light">DNI {it.dni ?? '—'} · {it.phone ?? 'sin celular'} {it.phoneVerified ? '(verificado)' : '(sin verificar)'}</p>
          </button>
          {open === it.userId && (
            <div className="space-y-3">
              <Row label="Fotos" value={`${it.uploadedDocs.length}`} />
              <div className="grid grid-cols-2 gap-2">
                {it.uploadedDocs.map((k) => <div key={k}><PrivatePhoto userId={it.userId} kind={k} /></div>)}
              </div>
              {(it.status === 'SUBMITTED' || it.status === 'APPROVED') && (
                <div className="grid grid-cols-2 gap-2">
                  {it.status === 'SUBMITTED' && (
                    <PrimaryButton busy={busy} onClick={act(() => IdentityApi.adminReview(it.userId, true))}>
                      <Check size={16} /> Aprobar
                    </PrimaryButton>
                  )}
                  <GhostButton disabled={busy} onClick={act(async () => {
                    const reason = window.prompt('Motivo del rechazo (lo verá el usuario):');
                    if (!reason) return;
                    await IdentityApi.adminReview(it.userId, false, reason);
                  })}>
                    <X size={16} /> Rechazar
                  </GhostButton>
                </div>
              )}
              <GhostButton disabled={busy} onClick={act(async () => {
                const reason = window.prompt('Bloqueo DEFINITIVO: su DNI y celular irán a lista negra. Escribe el motivo:');
                if (!reason) return;
                await IdentityApi.adminBan(it.userId, reason);
              })}>
                <Ban size={16} /> Bloquear para siempre
              </GhostButton>
            </div>
          )}
        </Card>
        </React.Fragment>
      ))}
    </div>
  );
}
