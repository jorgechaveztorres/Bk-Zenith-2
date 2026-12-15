/**
 * ZÉNITH — Panel admin: aprobar/rechazar motorizados (APP-002).
 * Reemplaza el UPDATE a mano por phpMyAdmin. Solo lo ve users.is_admin = 1.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Check, X, Phone, Wallet, ImageOff, Star, ShieldAlert, Siren, Clock, ListChecks, Users, MessageSquare, Navigation, LayoutDashboard, History, Settings as SettingsIcon, Store, DollarSign, ScrollText, Bug } from 'lucide-react';
import { AdminApi, DriverDocumentsApi } from '../../api/endpoints';
import { errorMessage, fetchProtectedImageUrl } from '../../api/http';
import type { ApiDriverApplication, DriverReviewStatus } from '../../api/types';
import { Card, PrimaryButton, GhostButton, ErrorText, Row } from './ui';
import AdminTopups from './AdminTopups';
import AdminCancellations from './AdminCancellations';
import AdminSos from './AdminSos';
import AdminWaitEscalations from './AdminWaitEscalations';
import AdminAudit from './AdminAudit';
import AdminRewardRedemptions from './AdminRewardRedemptions';
import AdminUsers from './AdminUsers';
import AdminChats from './AdminChats';
import AdminTracking from './AdminTracking';
import AdminDashboard from './AdminDashboard';
import AdminRides from './AdminRides';
import AdminSettings from './AdminSettings';
import AdminRestaurants from './AdminRestaurants';
import AdminFinance from './AdminFinance';
import AdminAuditLog from './AdminAuditLog';
import AdminIdentity from './AdminIdentity';
import AdminClientErrors from './AdminClientErrors';

/** Miniaturas de licencia/vehículo: solo pide las fotos si realmente existen. */
function DriverPhotoThumbs({ driverId, hasLicense, hasVehicle }: { driverId: string; hasLicense: boolean; hasVehicle: boolean }) {
  const [urls, setUrls] = useState<{ license?: string; vehicle?: string }>({});

  useEffect(() => {
    let license: string | undefined;
    let vehicle: string | undefined;
    (async () => {
      if (hasLicense) license = await fetchProtectedImageUrl(DriverDocumentsApi.documentPath(driverId, 'license')).catch(() => undefined);
      if (hasVehicle) vehicle = await fetchProtectedImageUrl(DriverDocumentsApi.documentPath(driverId, 'vehicle')).catch(() => undefined);
      setUrls({ license, vehicle });
    })();
    return () => {
      if (license) URL.revokeObjectURL(license);
      if (vehicle) URL.revokeObjectURL(vehicle);
    };
  }, [driverId, hasLicense, hasVehicle]);

  if (!hasLicense && !hasVehicle) {
    return <p className="text-xs text-muted-light flex items-center gap-1.5"><ImageOff size={13} />Todavía no sube sus fotos.</p>;
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      {hasLicense && (
        <div>
          <p className="text-[10px] text-muted-light uppercase mb-1">Licencia</p>
          {urls.license ? <img src={urls.license} alt="Licencia" className="w-full h-24 object-cover rounded-zn-sm border border-outline" /> : <div className="w-full h-24 rounded-zn-sm border border-outline animate-pulse bg-surface-warm" />}
        </div>
      )}
      {hasVehicle && (
        <div>
          <p className="text-[10px] text-muted-light uppercase mb-1">Vehículo</p>
          {urls.vehicle ? <img src={urls.vehicle} alt="Vehículo" className="w-full h-24 object-cover rounded-zn-sm border border-outline" /> : <div className="w-full h-24 rounded-zn-sm border border-outline animate-pulse bg-surface-warm" />}
        </div>
      )}
    </div>
  );
}

const TABS: { key: DriverReviewStatus; label: string }[] = [
  { key: 'PENDING', label: 'Pendientes' },
  { key: 'UNDER_REVIEW', label: 'En revisión' },
  { key: 'APPROVED', label: 'Aprobados' },
  { key: 'REJECTED', label: 'Rechazados' },
  { key: 'SUSPENDED', label: 'Suspendidos' },
];

type SectionKey =
  | 'dashboard' | 'drivers' | 'users' | 'chats' | 'tracking' | 'rides' | 'settings' | 'restaurants' | 'finance' | 'auditlog'
  | 'topups' | 'cancellations' | 'sos' | 'wait' | 'audit' | 'rewards' | 'identity' | 'errors';

/** Solo para la barra lateral de escritorio (lg+); el grid de botones del celular no se toca. */
const SIDEBAR_ITEMS: { key: SectionKey; label: string; icon?: React.ComponentType<{ size?: number }> }[] = [
  { key: 'dashboard', label: 'Resumen', icon: LayoutDashboard },
  { key: 'drivers', label: 'Motorizados' },
  { key: 'users', label: 'Usuarios', icon: Users },
  { key: 'identity', label: 'Identidad', icon: ShieldCheck },
  { key: 'chats', label: 'Chats', icon: MessageSquare },
  { key: 'tracking', label: 'GPS', icon: Navigation },
  { key: 'rides', label: 'Pedidos', icon: History },
  { key: 'finance', label: 'Finanzas', icon: DollarSign },
  { key: 'restaurants', label: 'Restaurantes', icon: Store },
  { key: 'auditlog', label: 'Bitácora', icon: ScrollText },
  { key: 'errors', label: 'Errores app', icon: Bug },
  { key: 'settings', label: 'Ajustes', icon: SettingsIcon },
  { key: 'topups', label: 'Recargas', icon: Wallet },
  { key: 'cancellations', label: 'Cancelaciones', icon: ShieldAlert },
  { key: 'sos', label: 'SOS/Chat', icon: Siren },
  { key: 'wait', label: 'Espera', icon: Clock },
  { key: 'audit', label: 'Auditoría', icon: ListChecks },
  { key: 'rewards', label: 'Canjes', icon: Star },
];

export default function AdminHome() {
  const [section, setSection] = useState<SectionKey>('dashboard');
  const [tab, setTab] = useState<DriverReviewStatus>('PENDING');
  const [drivers, setDrivers] = useState<ApiDriverApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async (status: DriverReviewStatus) => {
    setLoading(true);
    setError('');
    try {
      setDrivers(await AdminApi.drivers(status));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(tab); }, [tab, load]);

  const approve = (driverId: string) => {
    setBusyId(driverId);
    setError('');
    AdminApi.approveDriver(driverId)
      .then(() => load(tab))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  const confirmReject = (driverId: string) => {
    if (!reason.trim()) {
      setError('Escribe el motivo del rechazo.');
      return;
    }
    setBusyId(driverId);
    setError('');
    AdminApi.rejectDriver(driverId, reason.trim())
      .then(() => {
        setRejecting(null);
        setReason('');
        return load(tab);
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyId(null));
  };

  return (
    <div className="lg:flex lg:items-start lg:gap-6">
      <aside className="hidden lg:flex lg:flex-col lg:w-56 lg:shrink-0 lg:sticky lg:top-4 gap-1">
        <div className="flex items-center gap-2 text-on-primary mb-3">
          <ShieldCheck size={22} />
          <h2 className="text-lg font-bold">Panel admin</h2>
        </div>
        {SIDEBAR_ITEMS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setSection(item.key)}
            className={`w-full text-left px-3 py-2 rounded-zn-sm border text-xs font-bold uppercase flex items-center gap-2 ${section === item.key ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
          >
            {item.icon ? <item.icon size={14} /> : null}
            {item.label}
          </button>
        ))}
      </aside>

      <div className="flex-1 min-w-0 space-y-4">
      <div className="flex items-center gap-2 text-on-primary lg:hidden">
        <ShieldCheck size={22} />
        <h2 className="text-lg font-bold">Panel admin</h2>
      </div>

      <div className="grid grid-cols-3 gap-1 text-[9px] uppercase font-bold lg:hidden">
        <button
          type="button"
          onClick={() => setSection('dashboard')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'dashboard' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <LayoutDashboard size={12} />Resumen
        </button>
        <button
          type="button"
          onClick={() => setSection('drivers')}
          className={`py-2 rounded-zn-sm border ${section === 'drivers' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          Motorizados
        </button>
        <button
          type="button"
          onClick={() => setSection('users')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'users' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <Users size={12} />Usuarios
        </button>
        <button
          type="button"
          onClick={() => setSection('chats')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'chats' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <MessageSquare size={12} />Chats
        </button>
        <button
          type="button"
          onClick={() => setSection('tracking')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'tracking' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <Navigation size={12} />GPS
        </button>
        <button
          type="button"
          onClick={() => setSection('rides')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'rides' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <History size={12} />Pedidos
        </button>
        <button
          type="button"
          onClick={() => setSection('finance')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'finance' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <DollarSign size={12} />Finanzas
        </button>
        <button
          type="button"
          onClick={() => setSection('restaurants')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'restaurants' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <Store size={12} />Restaurantes
        </button>
        <button
          type="button"
          onClick={() => setSection('auditlog')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'auditlog' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <ScrollText size={12} />Bitácora
        </button>
        <button
          type="button"
          onClick={() => setSection('settings')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'settings' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <SettingsIcon size={12} />Ajustes
        </button>
        <button
          type="button"
          onClick={() => setSection('topups')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'topups' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <Wallet size={12} />Recargas
        </button>
        <button
          type="button"
          onClick={() => setSection('cancellations')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'cancellations' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <ShieldAlert size={12} />Cancel.
        </button>
        <button
          type="button"
          onClick={() => setSection('sos')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'sos' ? 'border-zenith-error text-zenith-error bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <Siren size={12} />SOS/Chat
        </button>
        <button
          type="button"
          onClick={() => setSection('wait')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'wait' ? 'border-[#B8860B] text-[#B8860B] bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <Clock size={12} />Espera
        </button>
        <button
          type="button"
          onClick={() => setSection('audit')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'audit' ? 'border-[#B8860B] text-[#B8860B] bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <ListChecks size={12} />Auditoría
        </button>
        <button
          type="button"
          onClick={() => setSection('rewards')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'rewards' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <Star size={12} />Canjes
        </button>
        <button
          type="button"
          onClick={() => setSection('identity')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'identity' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <ShieldCheck size={12} />Identidad
        </button>
        <button
          type="button"
          onClick={() => setSection('errors')}
          className={`py-2 rounded-zn-sm border flex items-center justify-center gap-1.5 ${section === 'errors' ? 'border-primary text-primary bg-surface' : 'border-outline text-on-primary/70'}`}
        >
          <Bug size={12} />Errores app
        </button>
      </div>

      {section === 'dashboard' ? <AdminDashboard /> : section === 'rides' ? <AdminRides /> : section === 'settings' ? <AdminSettings /> : section === 'restaurants' ? <AdminRestaurants /> : section === 'finance' ? <AdminFinance /> : section === 'auditlog' ? <AdminAuditLog />
        : section === 'users' ? <AdminUsers /> : section === 'chats' ? <AdminChats /> : section === 'tracking' ? <AdminTracking /> : section === 'topups' ? <AdminTopups /> : section === 'cancellations' ? <AdminCancellations />
        : section === 'sos' ? <AdminSos /> : section === 'wait' ? <AdminWaitEscalations />
        : section === 'audit' ? <AdminAudit /> : section === 'rewards' ? <AdminRewardRedemptions /> : section === 'identity' ? <AdminIdentity /> : section === 'errors' ? <AdminClientErrors /> : (
      <>
      <div className="grid grid-cols-5 gap-1 text-[9px] uppercase font-bold">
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

      <ErrorText text={error} />

      {loading ? (
        <p className="text-sm text-on-primary/70">Cargando…</p>
      ) : drivers.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay motorizados en este estado.</p></Card>
      ) : (
        <div className="space-y-3">
          {drivers.map((d) => (
            <div key={d.userId}>
              <Card>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-sm truncate text-on-surface">{d.fullName}</p>
                    {d.phone && (
                      <a href={`tel:${d.phone}`} className="text-xs text-muted-light inline-flex items-center gap-1 hover:text-primary">
                        <Phone size={11} />{d.phone}
                      </a>
                    )}
                  </div>
                  {d.isBlocked && <span className="text-[10px] uppercase text-zenith-error border border-zenith-error/40 rounded-zn-sm px-2 py-1 shrink-0">Bloqueado</span>}
                </div>

                {d.status === 'APPROVED' && (
                  <Row label="Calificación" value={
                    <span className="inline-flex items-center gap-1">
                      <Star size={13} className="text-primary fill-primary" /> {d.rating.toFixed(2)}
                    </span>
                  } />
                )}

                {(d.vehicle.plate || d.vehicle.brand || d.vehicle.model) && (
                  <Row
                    label="Vehículo"
                    value={[d.vehicle.brand, d.vehicle.model, d.vehicle.color].filter(Boolean).join(' ') || '—'}
                  />
                )}
                {d.vehicle.plate && <Row label="Placa" value={d.vehicle.plate} />}
                {d.licenseNumber && <Row label="Licencia" value={`${d.licenseNumber}${d.licenseExpiry ? ` · vence ${new Date(d.licenseExpiry).toLocaleDateString('es-PE')}` : ''}`} />}
                {!d.vehicle.plate && !d.licenseNumber && (
                  <p className="text-xs text-muted-light">Sin datos de vehículo/licencia registrados todavía.</p>
                )}
                <Row label="Solicitó" value={new Date(d.createdAt).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })} />
                {(d.status === 'PENDING' || d.status === 'UNDER_REVIEW') && (
                  <DriverPhotoThumbs driverId={d.userId} hasLicense={d.hasLicensePhoto} hasVehicle={d.hasVehiclePhoto} />
                )}
                {d.status === 'REJECTED' && d.rejectionReason && (
                  <p className="text-xs text-zenith-error">Motivo del rechazo: {d.rejectionReason}</p>
                )}

                {(d.status === 'PENDING' || d.status === 'UNDER_REVIEW') && (
                  rejecting === d.userId ? (
                    <div className="space-y-2">
                      <input
                        autoFocus
                        className="w-full bg-surface-warm border border-zenith-error/40 focus:border-zenith-error rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm"
                        placeholder="Motivo del rechazo (ej. licencia vencida)"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        maxLength={255}
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <GhostButton onClick={() => { setRejecting(null); setReason(''); }}>Cancelar</GhostButton>
                        <PrimaryButton busy={busyId === d.userId} className="!bg-zenith-error" onClick={() => confirmReject(d.userId)}>
                          Confirmar rechazo
                        </PrimaryButton>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <GhostButton busy={busyId === d.userId} onClick={() => { setRejecting(d.userId); setReason(''); setError(''); }}>
                        <X size={14} />Rechazar
                      </GhostButton>
                      <PrimaryButton busy={busyId === d.userId} onClick={() => approve(d.userId)}>
                        <Check size={14} />Aprobar
                      </PrimaryButton>
                    </div>
                  )
                )}
              </Card>
            </div>
          ))}
        </div>
      )}
      </>
      )}
      </div>
    </div>
  );
}
