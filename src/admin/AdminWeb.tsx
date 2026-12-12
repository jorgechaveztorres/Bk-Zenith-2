/**
 * ZÉNITH — Panel admin para PC (página web en /zenith-admin/).
 * Solo entra una cuenta con is_admin = 1; el resto se cierra al instante.
 * Reutiliza el mismo AdminHome de la app (su barra lateral de escritorio).
 */
import React, { useEffect, useState } from 'react';
import { AuthApi } from '../api/endpoints';
import { ApiError, errorMessage, getSessionUser, hasSession, onSessionChange } from '../api/http';
import { Realtime } from '../api/realtime';
import type { ApiUser } from '../api/types';
import AdminHome from '../components/app/AdminHome';

const NOT_ADMIN = 'Esta cuenta no es de administrador.';

const FIELD = 'border border-outline rounded-zn-md px-3 py-2 font-normal';

/** Recuperar clave por correo: código al correo y clave nueva escrita por el admin. */
function AdminReset({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const sendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) { setError('Escribe tu correo.'); return; }
    setBusy(true); setError(''); setInfo('');
    try {
      const r = await AuthApi.startPasswordReset(email.trim());
      setSent(true);
      setInfo(r.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) { setError('Escribe el código que te llegó al correo.'); return; }
    if (password.length < 8) { setError('La clave nueva debe tener al menos 8 caracteres.'); return; }
    if (password !== password2) { setError('Las dos claves no coinciden.'); return; }
    setBusy(true); setError('');
    try {
      const user = await AuthApi.completePasswordReset(email.trim(), code.trim(), password);
      if (!user.isAdmin) {
        await AuthApi.logout();
        setError(NOT_ADMIN);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-6">
      <form onSubmit={sent ? reset : sendCode} className="zn-card w-full max-w-sm flex flex-col gap-3">
        <div>
          <p className="text-xs uppercase tracking-widest font-bold text-secondary">ZÉNITH</p>
          <h1 className="text-xl font-bold">Recuperar clave</h1>
        </div>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Correo
          <input className={FIELD} type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            autoComplete="email" disabled={sent} />
        </label>
        {sent && (
          <>
            <label className="flex flex-col gap-1 text-sm font-semibold">
              Código del correo
              <input className={FIELD} value={code} onChange={(e) => setCode(e.target.value)}
                inputMode="numeric" autoComplete="one-time-code" />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold">
              Clave nueva
              <input className={FIELD} type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password" />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold">
              Repite la clave nueva
              <input className={FIELD} type="password" value={password2} onChange={(e) => setPassword2(e.target.value)}
                autoComplete="new-password" />
            </label>
          </>
        )}
        {info && <p className="text-sm text-secondary">{info}</p>}
        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        <button type="submit" className="zn-btn-primary" disabled={busy}>
          {busy ? 'Un momento…' : sent ? 'Guardar clave nueva' : 'Enviarme el código'}
        </button>
        <button type="button" className="text-sm underline" onClick={onBack}>Volver a entrar</button>
      </form>
    </div>
  );
}

function AdminLogin({ notice }: { notice: string }) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(notice);
  const [resetting, setResetting] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setError('Escribe tu celular y tu clave.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await AuthApi.login(identifier.trim(), password);
      if (!getSessionUser()?.isAdmin) {
        await AuthApi.logout();
        setError(NOT_ADMIN);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (resetting) return <AdminReset onBack={() => setResetting(false)} />;

  return (
    <div className="min-h-screen flex items-center justify-center px-6">
      <form onSubmit={submit} className="zn-card w-full max-w-sm flex flex-col gap-3">
        <div>
          <p className="text-xs uppercase tracking-widest font-bold text-secondary">ZÉNITH</p>
          <h1 className="text-xl font-bold">Panel de administración</h1>
        </div>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Celular o correo
          <input
            className="border border-outline rounded-zn-md px-3 py-2 font-normal"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            autoComplete="username"
            inputMode="text"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          Clave
          <input
            className="border border-outline rounded-zn-md px-3 py-2 font-normal"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        <button type="submit" className="zn-btn-primary" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
        <button type="button" className="text-sm underline" onClick={() => setResetting(true)}>
          ¿Olvidaste tu clave?
        </button>
      </form>
    </div>
  );
}

export default function AdminWeb() {
  const [user, setUser] = useState<ApiUser | null>(getSessionUser());
  const [checking, setChecking] = useState(hasSession());
  const [notice, setNotice] = useState('');

  useEffect(() => onSessionChange(setUser), []);

  // Sesión guardada de antes: se valida con el servidor y se exige que siga siendo admin.
  useEffect(() => {
    if (!hasSession()) return;
    AuthApi.me()
      .then(() => {
        if (!getSessionUser()?.isAdmin) {
          setNotice(NOT_ADMIN);
          void AuthApi.logout();
        }
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) void AuthApi.logout();
      })
      .finally(() => setChecking(false));
  }, []);

  const isAdmin = Boolean(user?.isAdmin);

  useEffect(() => {
    if (!isAdmin) {
      Realtime.stop();
      return;
    }
    Realtime.start();
    return () => Realtime.stop();
  }, [isAdmin]);

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-12 h-12 border-2 border-secondary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user || !isAdmin) return <AdminLogin notice={notice} />;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex items-center justify-between px-6 py-3 border-b border-primary-soft">
        <div>
          <p className="text-xs uppercase tracking-widest font-bold text-secondary">ZÉNITH</p>
          <p className="font-bold">Panel de administración</p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="opacity-80">{user.fullName}</span>
          <button type="button" className="zn-btn-outline !py-2" onClick={() => void AuthApi.logout()}>
            Cerrar sesión
          </button>
        </div>
      </header>
      <main className="flex-1 w-full max-w-7xl mx-auto px-6 py-6">
        <AdminHome />
      </main>
    </div>
  );
}
