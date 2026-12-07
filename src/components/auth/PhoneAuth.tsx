/**
 * ZÉNITH — Entrar con correo + clave.
 * El código de verificación (registro y recuperar clave) llega por correo, no por SMS.
 */
import React, { useState } from 'react';
import { Mail, Phone, Lock, User as UserIcon, Car, KeyRound, ArrowLeft, Loader2 } from 'lucide-react';
import { AuthApi, MIN_PASSWORD } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiUser, AppRole } from '../../api/types';

type Mode = 'login' | 'register' | 'register-code' | 'forgot' | 'forgot-code';

interface Props {
  onSignedIn: (user: ApiUser) => void;
}

const onlyDigits = (v: string, max: number) => v.replace(/\D/g, '').slice(0, max);
const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

const inputCls =
  'w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md pl-11 pr-4 py-3.5 text-on-surface-warm placeholder:text-muted-light outline-none transition-colors';

function Field({ icon, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { icon: React.ReactNode }) {
  return (
    <label className="relative block">
      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-light">{icon}</span>
      <input {...props} className={inputCls} />
    </label>
  );
}

export default function PhoneAuth({ onSignedIn }: Props) {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<AppRole>('passenger');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const go = (m: Mode) => {
    setMode(m);
    setError('');
    setInfo('');
    setCode('');
    setPassword('');
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!validEmail(email)) {
      setError('Escribe un correo válido.');
      return;
    }
    if ((mode === 'register-code' || mode === 'forgot-code') && password.length < MIN_PASSWORD) {
      setError(`La clave debe tener al menos ${MIN_PASSWORD} caracteres.`);
      return;
    }
    if ((mode === 'register-code' || mode === 'forgot-code') && code.length < 4) {
      setError('Escribe el código que llegó por correo.');
      return;
    }

    switch (mode) {
      case 'login':
        return run(async () => onSignedIn(await AuthApi.login(email, password)));
      case 'register':
        return run(async () => {
          const r = await AuthApi.startRegistration(email);
          setMode('register-code');
          setInfo(r.message);
        });
      case 'register-code':
        if (fullName.trim().length < 3) {
          setError('Escribe tu nombre completo.');
          return;
        }
        return run(async () => onSignedIn(await AuthApi.completeRegistration({
          email, code, password, fullName: fullName.trim(), role,
          phone: phone ? phone : undefined,
        })));
      case 'forgot':
        return run(async () => {
          const r = await AuthApi.startPasswordReset(email);
          setMode('forgot-code');
          setInfo(r.message);
        });
      case 'forgot-code':
        return run(async () => onSignedIn(await AuthApi.completePasswordReset(email, code, password)));
    }
  };

  const title: Record<Mode, string> = {
    login: 'Entrar',
    register: 'Crear cuenta',
    'register-code': 'Crear cuenta',
    forgot: 'Recuperar clave',
    'forgot-code': 'Nueva clave',
  };
  const cta: Record<Mode, string> = {
    login: 'Entrar',
    register: 'Enviarme el código por correo',
    'register-code': 'Crear mi cuenta',
    forgot: 'Enviarme el código por correo',
    'forgot-code': 'Guardar clave y entrar',
  };

  return (
    <div className="max-w-md mx-auto">
      <div className="text-center mb-8">
        <img src="/favicon.jpg" alt="ZÉNITH" className="w-16 h-16 rounded-2xl mx-auto mb-3" />
        <h1 className="text-5xl font-bold tracking-tight text-on-primary">Zénith</h1>
        <p className="text-on-primary/70 text-[11px] uppercase tracking-[0.3em] mt-2">Delivery en Trujillo</p>
      </div>

      <form onSubmit={submit} className="zn-card p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-3 mb-2">
          {mode !== 'login' && (
            <button type="button" onClick={() => go('login')} className="p-2 -ml-2 text-muted-light hover:text-on-surface" aria-label="Volver">
              <ArrowLeft size={18} />
            </button>
          )}
          <h2 className="text-xl font-bold text-on-surface">{title[mode]}</h2>
        </div>

        <Field
          icon={<Mail size={18} />}
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="Correo"
          value={email}
          disabled={mode === 'register-code' || mode === 'forgot-code'}
          onChange={(e) => setEmail(e.target.value.trim())}
        />

        {(mode === 'register-code' || mode === 'forgot-code') && (
          <Field
            icon={<KeyRound size={18} />}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="Código del correo"
            value={code}
            onChange={(e) => setCode(onlyDigits(e.target.value, 6))}
          />
        )}

        {mode === 'register-code' && (
          <>
            <Field
              icon={<UserIcon size={18} />}
              type="text"
              autoComplete="name"
              placeholder="Nombre completo"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
            <Field
              icon={<Phone size={18} />}
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              placeholder="Celular (opcional, 9 dígitos)"
              value={phone}
              onChange={(e) => setPhone(onlyDigits(e.target.value, 9))}
            />
            <div className="grid grid-cols-2 gap-3">
              {([
                ['passenger', 'Cliente', <UserIcon key="p" size={20} />],
                ['driver', 'Motorizado', <Car key="d" size={20} />],
              ] as const).map(([value, label, icon]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setRole(value)}
                  className={`flex flex-col items-center gap-1 py-3 rounded-zn-md border text-xs uppercase font-bold transition-all ${
                    role === value ? 'bg-surface-warm border-primary text-primary' : 'bg-surface border-outline text-muted-light'
                  }`}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </div>
          </>
        )}

        {(mode === 'login' || mode === 'register-code' || mode === 'forgot-code') && (
          <Field
            icon={<Lock size={18} />}
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            placeholder={mode === 'login' ? 'Clave' : `Clave nueva (mínimo ${MIN_PASSWORD})`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}

        {info && <p className="text-xs text-primary">{info}</p>}
        {error && <p className="text-xs text-zenith-error">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="zn-btn-primary w-full gap-2"
        >
          {busy && <Loader2 size={16} className="animate-spin" />}
          {cta[mode]}
        </button>

        {mode === 'login' && (
          <div className="flex justify-between pt-2 text-xs">
            <button type="button" onClick={() => go('forgot')} className="text-muted-light hover:text-on-surface">Olvidé mi clave</button>
            <button type="button" onClick={() => go('register')} className="text-primary hover:underline">Crear cuenta</button>
          </div>
        )}
        {(mode === 'register-code' || mode === 'forgot-code') && (
          <button
            type="button"
            disabled={busy}
            onClick={() => run(async () => {
              const r = mode === 'register-code' ? await AuthApi.startRegistration(email) : await AuthApi.startPasswordReset(email);
              setInfo(r.message);
            })}
            className="w-full text-xs text-muted-light hover:text-on-surface pt-1"
          >
            Reenviar código
          </button>
        )}
      </form>
    </div>
  );
}
