/**
 * ZÉNITH — Panel admin: bloquear/desbloquear cuentas de usuario (clientes y motorizados).
 * Mismo patrón que AdminCancellations.tsx / AdminTopups.tsx.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Search, Lock, Unlock, Phone, Mail } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiUserAccount } from '../../api/types';
import { Card, PrimaryButton, GhostButton, ErrorText, Row } from './ui';

const ROLE_TABS: { key: 'passenger' | 'driver' | undefined; label: string }[] = [
  { key: undefined, label: 'Todos' },
  { key: 'passenger', label: 'Clientes' },
  { key: 'driver', label: 'Motorizados' },
];

export default function AdminUsers() {
  const [role, setRole] = useState<'passenger' | 'driver' | undefined>(undefined);
  const [search, setSearch] = useState('');
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [users, setUsers] = useState<ApiUserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [blocking, setBlocking] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async (r: typeof role, s: string, b: boolean) => {
    setLoading(true);
    setError('');
    try {
      setUsers(await AdminApi.users({ role: r, search: s.trim() || undefined, blockedOnly: b }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(role, search, blockedOnly); }, [role, blockedOnly, load]);

  const runSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void load(role, search, blockedOnly);
  };

  const block = (userId: string) => {
    setBusyId(userId);
    setError('');
    AdminApi.blockUser(userId, reason.trim() || undefined)
      .then(() => { setBlocking(null); setReason(''); return load(role, search, blockedOnly); })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  const unblock = (userId: string) => {
    setBusyId(userId);
    setError('');
    AdminApi.unblockUser(userId)
      .then(() => load(role, search, blockedOnly))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  const resolveDebt = (userId: string) => {
    setBusyId(userId);
    setError('');
    AdminApi.resolveDebt(userId)
      .then(() => load(role, search, blockedOnly))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1 text-[9px] uppercase font-bold">
        {ROLE_TABS.map((t) => (
          <button
            key={t.label}
            type="button"
            onClick={() => setRole(t.key)}
            className={`py-2 rounded-zn-sm border ${role === t.key ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <form onSubmit={runSearch} className="flex gap-2">
        <input
          className="flex-1 bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm placeholder:text-muted-light"
          placeholder="Buscar por nombre, teléfono, email o DNI"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="submit" className="zn-btn-icon" aria-label="Buscar"><Search size={18} /></button>
      </form>

      <label className="flex items-center gap-2 text-xs text-muted-light">
        <input type="checkbox" checked={blockedOnly} onChange={(e) => setBlockedOnly(e.target.checked)} />
        Solo bloqueados
      </label>

      <ErrorText text={error} />

      {loading ? (
        <p className="text-sm text-on-primary/70">Cargando…</p>
      ) : users.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay usuarios con ese filtro.</p></Card>
      ) : (
        <div className="space-y-3">
          {users.map((u) => (
            <div key={u.id}>
            <Card>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold text-sm truncate text-on-surface">{u.fullName}</p>
                  <p className="text-[10px] uppercase text-muted-light">{u.role === 'driver' ? 'Motorizado' : 'Cliente'}</p>
                </div>
                {u.isBlocked && <span className="text-[10px] uppercase text-zenith-error border border-zenith-error/40 rounded-zn-sm px-2 py-1 shrink-0">Bloqueado</span>}
              </div>
              {u.phone && (
                <a href={`tel:${u.phone}`} className="text-xs text-muted-light inline-flex items-center gap-1 hover:text-primary">
                  <Phone size={11} />{u.phone}
                </a>
              )}
              {u.email && (
                <p className="text-xs text-muted-light inline-flex items-center gap-1"><Mail size={11} />{u.email}</p>
              )}
              <Row label="KYC" value={u.kycStatus} />
              {u.pendingDebt > 0 && <Row label="Deuda pendiente" value={`S/ ${u.pendingDebt.toFixed(2)}`} />}
              <Row label="Registrado" value={new Date(u.createdAt).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })} />
              {u.pendingDebt > 0 && (
                <GhostButton busy={busyId === u.id} onClick={() => resolveDebt(u.id)}>
                  Marcar deuda como resuelta (pagó, o no corresponde cobrarla)
                </GhostButton>
              )}

              {blocking === u.id ? (
                <div className="space-y-2">
                  <input
                    autoFocus
                    className="w-full bg-surface-warm border border-zenith-error/40 focus:border-zenith-error rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm"
                    placeholder="Motivo del bloqueo (opcional)"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={255}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <GhostButton onClick={() => { setBlocking(null); setReason(''); }}>Cancelar</GhostButton>
                    <PrimaryButton busy={busyId === u.id} className="!bg-zenith-error" onClick={() => block(u.id)}>
                      Confirmar bloqueo
                    </PrimaryButton>
                  </div>
                </div>
              ) : u.isBlocked ? (
                <PrimaryButton busy={busyId === u.id} onClick={() => unblock(u.id)}>
                  <Unlock size={14} />Desbloquear
                </PrimaryButton>
              ) : (
                <GhostButton busy={busyId === u.id} onClick={() => { setBlocking(u.id); setReason(''); setError(''); }}>
                  <Lock size={14} />Bloquear
                </GhostButton>
              )}
            </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
