/**
 * ZÉNITH — Panel admin: finanzas. Deudas de comisión, movimientos bancarios (Yape)
 * y propinas en custodia pendientes de depositar (se liquidan los lunes).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { DollarSign, Phone, Banknote } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiWalletDebt, ApiBankMovement, ApiCustodyTipDriver } from '../../api/types';
import { Card, PrimaryButton, ErrorText, Row, soles } from './ui';

type SubTab = 'debts' | 'movements' | 'custody';
const TABS: { key: SubTab; label: string }[] = [
  { key: 'debts', label: 'Deudas' },
  { key: 'movements', label: 'Movimientos' },
  { key: 'custody', label: 'Propinas' },
];

function Debts() {
  const [items, setItems] = useState<ApiWalletDebt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    AdminApi.walletDebts().then(setItems).catch((err) => setError(errorMessage(err))).finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="text-sm text-on-primary/70">Cargando…</p>;
  return (
    <div className="space-y-2">
      <ErrorText text={error} />
      {items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">Nadie tiene deuda de comisión pendiente.</p></Card>
      ) : items.map((d) => (
        <div key={d.driverId}>
          <Card className="!gap-1">
            <p className="font-bold text-sm">{d.fullName}</p>
            {d.phone && <p className="text-xs text-muted-light inline-flex items-center gap-1"><Phone size={11} />{d.phone}</p>}
            <Row label="Deuda" value={<span className="text-zenith-error font-bold">{soles(d.cashDebt)}</span>} />
            <Row label="Saldo disponible" value={soles(d.availableBalance)} />
          </Card>
        </div>
      ))}
    </div>
  );
}

function Movements() {
  const [items, setItems] = useState<ApiBankMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    AdminApi.bankMovements().then(setItems).catch((err) => setError(errorMessage(err))).finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="text-sm text-on-primary/70">Cargando…</p>;
  return (
    <div className="space-y-2">
      <ErrorText text={error} />
      {items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">Sin movimientos registrados.</p></Card>
      ) : items.map((m) => (
        <div key={m.id}>
          <Card className="!gap-1">
            <div className="flex items-center justify-between">
              <p className="font-bold text-sm">{m.payerName}</p>
              <p className="font-bold text-primary">{soles(m.amount)}</p>
            </div>
            <p className="text-[10px] uppercase text-muted-light">{m.status} · {m.source}</p>
            {m.operationNumber && <p className="text-xs text-muted-light">Op. {m.operationNumber}</p>}
            <p className="text-[9px] text-muted-light">{new Date(m.confirmedAt).toLocaleString('es-PE')}</p>
          </Card>
        </div>
      ))}
    </div>
  );
}

function Custody() {
  const [items, setItems] = useState<ApiCustodyTipDriver[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    AdminApi.custodyTips().then(setItems).catch((err) => setError(errorMessage(err))).finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const settle = (driverId: string) => {
    setBusyId(driverId);
    setError('');
    AdminApi.settleCustodyTips(driverId).then(() => load()).catch((err) => setError(errorMessage(err))).finally(() => setBusyId(null));
  };

  if (loading) return <p className="text-sm text-on-primary/70">Cargando…</p>;
  return (
    <div className="space-y-2">
      <ErrorText text={error} />
      {items.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay propinas en custodia pendientes.</p></Card>
      ) : items.map((d) => (
        <div key={d.driverId}>
          <Card className="!gap-1.5">
            <p className="font-bold text-sm">{d.fullName}</p>
            {d.phone && <p className="text-xs text-muted-light">{d.phone}</p>}
            <Row label="En custodia" value={<span className="font-bold text-primary">{soles(d.tipCustodyPending)}</span>} />
            <PrimaryButton busy={busyId === d.driverId} onClick={() => settle(d.driverId)}>
              <Banknote size={14} />Liquidar (depósito del lunes)
            </PrimaryButton>
          </Card>
        </div>
      ))}
    </div>
  );
}

export default function AdminFinance() {
  const [tab, setTab] = useState<SubTab>('debts');
  return (
    <div className="space-y-3">
      <p className="text-xs uppercase font-bold text-muted-light flex items-center gap-1.5"><DollarSign size={14} />Finanzas</p>
      <div className="grid grid-cols-3 gap-1 text-[9px] uppercase font-bold">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`py-2 rounded-zn-sm border ${tab === t.key ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'debts' ? <Debts /> : tab === 'movements' ? <Movements /> : <Custody />}
    </div>
  );
}
