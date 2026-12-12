/**
 * ZÉNITH — Raíz de la app (versión MySQL/cPanel, sin Firebase).
 * Sesión propia (celular + clave) -> pantalla de cliente o de motorizado según el rol.
 */
import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AuthApi } from './api/endpoints';
import { ApiError, getSessionUser, hasSession, onSessionChange } from './api/http';
import { Realtime } from './api/realtime';
import type { ApiUser } from './api/types';
import PhoneAuth from './components/auth/PhoneAuth';
import PassengerHome from './components/app/PassengerHome';
import DriverHome from './components/app/DriverHome';
import RestaurantHome from './components/app/RestaurantHome';
import AdminHome from './components/app/AdminHome';
import WalletHome from './components/app/WalletHome';
import MyDocuments from './components/app/MyDocuments';
import OrderHistory from './components/app/OrderHistory';
import DriverRewards from './components/app/DriverRewards';
import DriverTips from './components/app/DriverTips';
import PassengerReputation from './components/app/PassengerReputation';
import EntrepreneurProfile from './components/app/EntrepreneurProfile';
import MyRoutes from './components/app/MyRoutes';
import AccountStatusOverlay from './components/app/AccountStatusOverlay';
import DriverSafety from './components/app/DriverSafety';
import MyDisputes from './components/app/MyDisputes';
import IdentitySetup from './components/app/IdentitySetup';
import { enablePushNotifications, disablePushNotifications } from './push';

type View = 'home' | 'restaurant' | 'admin' | 'wallet' | 'documents' | 'history' | 'rewards' | 'tips' | 'reputation' | 'entrepreneur' | 'routes' | 'safety' | 'disputes';

export default function App() {
  const [user, setUser] = useState<ApiUser | null>(getSessionUser());
  const [checking, setChecking] = useState(hasSession());
  const [view, setView] = useState<View>('home');
  const [switchingRole, setSwitchingRole] = useState(false);

  // Mantener la vista al día con la sesión (login, renovación fallida, logout).
  useEffect(() => onSessionChange((u) => {
    setUser(u);
    if (!u) setView('home');
  }), []);

  // Al abrir la app con sesión guardada: confirmar con el servidor que sigue vigente.
  useEffect(() => {
    if (!hasSession()) return;
    AuthApi.me()
      .catch((err: unknown) => {
        // Sin internet se queda con la sesión guardada; si el servidor la rechazó, al login.
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) void AuthApi.logout();
      })
      .finally(() => setChecking(false));
  }, []);

  // Avisos push: solo con sesión iniciada; mejor esfuerzo, nunca bloquea la app.
  useEffect(() => {
    if (user) void enablePushNotifications();
    else void disablePushNotifications();
  }, [user]);

  // WebSocket solo con sesión iniciada.
  useEffect(() => {
    if (!user) {
      Realtime.stop();
      return;
    }
    Realtime.start();
    const wake = () => {
      if (document.visibilityState === 'visible') Realtime.wake();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (checking) {
    return (
      <div className="min-h-screen bg-primary flex items-center justify-center">
        <div className="w-12 h-12 border-2 border-secondary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const isDriver = user?.role === 'driver';
  // Migración 031: sin identidad verificada (DNI + celular + fotos) no se usa la app. El admin no pasa por aquí.
  // Cliente con fotos en revisión (SUBMITTED) también espera la aprobación. El motorizado en revisión sí entra
  // para enviar sus documentos, pero el servidor no lo deja conectarse hasta que lo aprueben.
  const needsIdentity = Boolean(user && !user.isAdmin && (
    !user.hasDni || !user.phoneVerified || user.identityStatus === 'INCOMPLETE' || user.identityStatus === 'REJECTED'
    || (!isDriver && user.identityStatus === 'SUBMITTED')
  ));

  const handleSwitchRole = async () => {
    if (!user || switchingRole) return;
    const target = isDriver ? 'Cliente' : 'Conductor';
    if (!window.confirm(`¿Cambiar a modo ${target}?`)) return;
    setSwitchingRole(true);
    try {
      const updated = await AuthApi.switchRole();
      setUser(updated);
      setView('home');
    } catch (err) {
      window.alert(err instanceof ApiError ? err.message : 'No se pudo cambiar de rol. Intenta de nuevo.');
    } finally {
      setSwitchingRole(false);
    }
  };

  const navItem = (
    target: View,
    icon: string,
    label: string,
    options?: { hidden?: boolean },
  ) => {
    if (options?.hidden) return null;
    const active = view === target;
    return (
      <button
        type="button"
        onClick={() => setView(target)}
        aria-current={active ? 'page' : undefined}
        className={`flex flex-col items-center justify-center gap-1 py-1 ${active ? 'text-secondary' : 'text-on-surface-deep/70 hover:text-on-surface-deep'}`}
      >
        <span className="material-symbols-outlined text-[22px]" aria-hidden="true">{icon}</span>
        <span className="text-[11px] font-medium leading-none">{label}</span>
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-primary text-on-primary font-sans overflow-x-hidden flex flex-col">
      {isDriver && <AccountStatusOverlay />}
      <header className="sticky top-0 z-[1000] bg-primary/95 backdrop-blur-xl border-b border-primary-soft">
        <div className="max-w-xl mx-auto px-5 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <img src="/favicon.jpg" alt="" aria-hidden="true" className="w-7 h-7 rounded-lg" />
            <span className="font-bold text-lg tracking-tight">ZÉNITH</span>
          </div>
          {user && (
            <div className="flex items-center gap-2">
              <span className="hidden sm:block text-sm font-semibold truncate max-w-[140px] text-right">{user.fullName}</span>
              <button
                onClick={handleSwitchRole}
                disabled={switchingRole}
                className="zn-btn-icon disabled:opacity-50"
                aria-label="Cambiar de rol"
                title={isDriver ? 'Cambiar a modo Cliente' : 'Cambiar a modo Conductor'}
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">swap_horiz</span>
              </button>
              <button
                onClick={() => setView((v) => (v === 'routes' ? 'home' : 'routes'))}
                className={`zn-btn-icon ${view === 'routes' ? 'bg-secondary text-on-secondary' : ''}`}
                aria-label="Ruta ZÉNITH"
                title="Ruta ZÉNITH"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">route</span>
              </button>
              {isDriver && (
                <button
                  onClick={() => setView((v) => (v === 'rewards' ? 'home' : 'rewards'))}
                  className={`zn-btn-icon ${view === 'rewards' ? 'bg-secondary text-on-secondary' : ''}`}
                  aria-label="Mis recompensas"
                  title="Mis recompensas"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">emoji_events</span>
                </button>
              )}
              {isDriver && (
                <button
                  onClick={() => setView((v) => (v === 'tips' ? 'home' : 'tips'))}
                  className={`zn-btn-icon ${view === 'tips' ? 'bg-secondary text-on-secondary' : ''}`}
                  aria-label="Mis propinas"
                  title="Mis propinas"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">volunteer_activism</span>
                </button>
              )}
              {isDriver && (
                <button
                  onClick={() => setView((v) => (v === 'safety' ? 'home' : 'safety'))}
                  className={`zn-btn-icon ${view === 'safety' ? 'bg-secondary text-on-secondary' : ''}`}
                  aria-label="Denuncias en mi contra"
                  title="Denuncias en mi contra"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">gpp_maybe</span>
                </button>
              )}
              {!isDriver && (
                <button
                  onClick={() => setView((v) => (v === 'reputation' ? 'home' : 'reputation'))}
                  className={`zn-btn-icon ${view === 'reputation' ? 'bg-secondary text-on-secondary' : ''}`}
                  aria-label="Mi reputación"
                  title="Mi reputación"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">star</span>
                </button>
              )}
              {!isDriver && (
                <button
                  onClick={() => setView((v) => (v === 'entrepreneur' ? 'home' : 'entrepreneur'))}
                  className={`zn-btn-icon ${view === 'entrepreneur' ? 'bg-secondary text-on-secondary' : ''}`}
                  aria-label="Mi QR de cobro"
                  title="Mi QR de cobro (Envío Emprendedor)"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">storefront</span>
                </button>
              )}
              {!isDriver && (
                <button
                  onClick={() => setView((v) => (v === 'disputes' ? 'home' : 'disputes'))}
                  className={`zn-btn-icon ${view === 'disputes' ? 'bg-secondary text-on-secondary' : ''}`}
                  aria-label="Mis reclamos"
                  title="Mis reclamos"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">gavel</span>
                </button>
              )}
              {user.isAdmin && (
                <button
                  onClick={() => setView((v) => (v === 'admin' ? 'home' : 'admin'))}
                  className={`zn-btn-icon ${view === 'admin' ? 'bg-secondary text-on-secondary' : ''}`}
                  aria-label="Panel admin"
                  title="Panel admin"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">admin_panel_settings</span>
                </button>
              )}
              <button
                onClick={() => {
                  if (window.confirm('¿Cerrar sesión?')) void AuthApi.logout();
                }}
                className="zn-btn-icon hover:bg-zenith-error/80"
                aria-label="Cerrar sesión"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">logout</span>
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-xl w-full mx-auto px-5 pt-5 pb-28">
        <AnimatePresence mode="wait">
          <motion.div
            key={user ? `${user.id}-${user.role}-${view}` : 'auth'}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
          >
            {!user ? (
              <PhoneAuth onSignedIn={setUser} />
            ) : needsIdentity ? (
              <IdentitySetup onDone={() => setView('home')} />
            ) : view === 'history' ? (
              <OrderHistory isDriver={isDriver} />
            ) : view === 'restaurant' ? (
              <RestaurantHome />
            ) : view === 'admin' && user.isAdmin ? (
              <AdminHome />
            ) : view === 'wallet' && isDriver ? (
              <WalletHome />
            ) : view === 'documents' && isDriver ? (
              <MyDocuments />
            ) : view === 'rewards' && isDriver ? (
              <DriverRewards />
            ) : view === 'tips' && isDriver ? (
              <DriverTips />
            ) : view === 'safety' && isDriver ? (
              <DriverSafety />
            ) : view === 'reputation' && !isDriver ? (
              <PassengerReputation />
            ) : view === 'entrepreneur' && !isDriver ? (
              <EntrepreneurProfile />
            ) : view === 'disputes' && !isDriver ? (
              <MyDisputes />
            ) : view === 'routes' ? (
              <MyRoutes isDriver={isDriver} />
            ) : isDriver ? (
              <DriverHome user={user} />
            ) : (
              <PassengerHome user={user} />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {user && !needsIdentity && (
        <nav
          aria-label="Navegación principal"
          className="fixed bottom-0 left-0 right-0 z-[1000] bg-surface-deep text-on-surface-deep border-t border-primary-soft"
        >
          <div className="max-w-xl mx-auto px-5 py-2 flex items-center justify-around gap-1">
            {navItem('home', 'home', 'Inicio')}
            {navItem('history', 'history', 'Historial')}
            {navItem('restaurant', 'storefront', 'Negocio')}
            {navItem('documents', 'description', 'Documentos', { hidden: !isDriver })}
            {navItem('wallet', 'account_balance_wallet', 'Billetera', { hidden: !isDriver })}
          </div>
        </nav>
      )}
    </div>
  );
}
