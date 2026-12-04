/**
 * ZÉNITH — Panel admin: resumen general (KPIs del día al entrar al panel).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, TrendingUp, Car, UserCheck, Wallet, Siren, ShieldAlert, Clock } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiDashboardSummary } from '../../api/types';
import { Card, ErrorText, GhostButton, soles } from './ui';

function Kpi({ icon, label, value }: { icon: React.ReactNode; label: string; value: string | number }) {
  return (
    <Card className="!gap-1">
      <div className="flex items-center gap-1.5 text-muted-light">{icon}<p className="text-[10px] uppercase">{label}</p></div>
      <p className="text-2xl font-black text-on-surface">{value}</p>
    </Card>
  );
}

export default function AdminDashboard() {
  const [summary, setSummary] = useState<ApiDashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setSummary(await AdminApi.dashboardSummary());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs uppercase font-bold text-muted-light">Hoy</p>
        <GhostButton onClick={load} busy={loading} className="!py-1.5 !px-3 !text-xs"><RefreshCw size={14} />Actualizar</GhostButton>
      </div>
      <ErrorText text={error} />
      {!summary ? (
        <p className="text-sm text-on-primary/70">Cargando…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Kpi icon={<TrendingUp size={13} />} label="Pedidos hoy" value={summary.ridesToday} />
            <Kpi icon={<Wallet size={13} />} label="Ingresos hoy" value={soles(summary.revenueToday)} />
            <Kpi icon={<Car size={13} />} label="Conductores activos" value={summary.activeDrivers} />
            <Kpi icon={<UserCheck size={13} />} label="Por aprobar" value={summary.pendingDriverApprovals} />
          </div>
          <p className="text-xs uppercase font-bold text-muted-light pt-2">Pendientes de atención</p>
          <div className="grid grid-cols-3 gap-2">
            <Kpi icon={<Wallet size={13} />} label="Recargas" value={summary.pendingTopups} />
            <Kpi icon={<Siren size={13} />} label="SOS" value={summary.openSosEvents} />
            <Kpi icon={<ShieldAlert size={13} />} label="Cancel." value={summary.pendingCancellations} />
          </div>
          <div className="grid grid-cols-1 gap-2">
            <Kpi icon={<Clock size={13} />} label="Escalamientos de espera" value={summary.pendingWaitEscalations} />
          </div>
        </>
      )}
    </div>
  );
}
