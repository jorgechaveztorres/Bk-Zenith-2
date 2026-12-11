/**
 * ZÉNITH — Entrar y registrarse (migración 031).
 *  - Registro en una sola pantalla: DNI + celular + nombre (como sale en el DNI) + clave,
 *    correo opcional. El celular se verifica una sola vez con un código por WhatsApp.
 *  - Entrar: celular + clave, gratis y sin código. (Cuentas antiguas: también correo + clave.)
 *  - Olvidé mi clave: código por WhatsApp y clave nueva.
 */
import React, { useState } from 'react';
import { Mail, Phone, Lock, User as UserIcon, Car, KeyRound, ArrowLeft, Loader2, IdCard, ShieldCheck } from 'lucide-react';
import { AuthApi, MIN_PASSWORD } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiUser, AppRole } from '../../api/types';

type Mode = 'login' | 'register' | 'forgot';

interface Props {
  onSignedIn: (user: ApiUser) => void;
}

export const PRIVACY_TEXT =
  'En ZÉNITH, motorizados y clientes están verificados con DNI + selfie. Sin verificación, no hay pedidos. ' +
  'Tus datos están protegidos bajo la Ley 29733. Solo el administrador puede ver tu documento.';

const onlyDigits = (v: string, max: number) => v.replace(/\D/g, '').slice(0, max);
const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const validPhone = (v: string) => /^9\d{8}$/.test(v);

const inputCls =
  'w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md pl-11 pr-4 py-3.5 text-on-surface-warm placeholder:text-muted-light outline-none transition-colors disabled:opacity-60';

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
  const [identifier, setIdentifier] = useState(''); // login: celular (o correo en cuentas antiguas)
  const [phone, setPhone] = useState('');
  const [dni, setDni] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [role, setRole] = useState<AppRole>('passenger');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const go = (m: Mode) => {
    setMode(m);
    setError('');
    setInfo('');
    setCode('');
    setCodeSent(false);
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

  const sendCode = () => run(async () => {
    const r = mode === 'register' ? await AuthApi.startPhoneRegistration(phone) : await AuthApi.startPhonePasswordReset(phone);
    setCodeSent(true);
    setInfo(r.message);
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    if (mode === 'login') {
      const id = identifier.includes('@') ? identifier.trim() : onlyDigits(identifier, 11);
      if (!id.includes('@') && !validPhone(id.slice(-9))) return setError('Escribe tu celular de 9 dígitos.');
      if (!password) return setError('Escribe tu clave.');
      return run(async () => onSignedIn(await AuthApi.login(id, password)));
    }

    if (mode === 'register') {
      if (!/^\d{8}$/.test(dni)) return setError('El DNI debe tener 8 dígitos.');
      if (!validPhone(phone)) return setError('El celular debe tener 9 dígitos y empezar con 9.');
      if (fullName.trim().length < 3) return setError('Escribe tu nombre como sale en tu DNI.');
      if (password.length < MIN_PASSWORD) return setError(`La clave debe tener al menos ${MIN_PASSWORD} caracteres.`);
      if (email && !validEmail(email)) return setError('El correo no es válido (o déjalo vacío).');
      if (!codeSent) return void sendCode();
      if (code.length !== 4) return setError('Escribe el código de 4 números que llegó por WhatsApp.');
      return run(async () => onSignedIn(await AuthApi.completePhoneRegistration({
        dni, phone, code, fullName: fullName.trim(), password, role, email: email.trim() || undefined,
      })));
    }

    // forgot
    if (!validPhone(phone)) return setError('Escribe tu celular de 9 dígitos.');
    if (!codeSent) return void sendCode();
    if (code.length !== 4) return setError('Escribe el código de 4 números que llegó por WhatsApp.');
    if (password.length < MIN_PASSWORD) return setError(`La clave debe tener al menos ${MIN_PASSWORD} caracteres.`);
    return run(async () => onSignedIn(await AuthApi.completePhonePasswordReset(phone, code, password)));
  };

  const title: Record<Mode, string> = { login: 'Entrar', register: 'Crear cuenta', forgot: 'Recuperar clave' };
  const cta = mode === 'login'
    ? 'Entrar'
    : !codeSent
      ? 'Enviarme el código por WhatsApp'
      : mode === 'register' ? 'Crear mi cuenta' : 'Guardar clave y entrar';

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

        {mode === 'login' && (
          <Field
            icon={<Phone size={18} />}
            type="text"
            inputMode="tel"
            autoComplete="username"
            placeholder="Celular (9 dígitos)"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value.trim())}
          />
        )}

        {mode === 'register' && (
          <>
            <Field
              icon={<IdCard size={18} />}
              type="text"
              inputMode="numeric"
              placeholder="DNI (8 dígitos)"
              value={dni}
              disabled={codeSent}
              onChange={(e) => setDni(onlyDigits(e.target.value, 8))}
            />
            <Field
              icon={<UserIcon size={18} />}
              type="text"
              autoComplete="name"
              placeholder="Nombre completo (como sale en tu DNI)"
              value={fullName}
              disabled={codeSent}
              onChange={(e) => setFullName(e.target.value)}
            />
          </>
        )}

        {mode !== 'login' && (
          <Field
            icon={<Phone size={18} />}
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="Celular con WhatsApp (9 dígitos)"
            value={phone}
            disabled={codeSent}
            onChange={(e) => setPhone(onlyDigits(e.target.value, 9))}
          />
        )}

        {mode === 'register' && (
          <>
            <Field
              icon={<Mail size={18} />}
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="Correo (opcional)"
              value={email}
              disabled={codeSent}
              onChange={(e) => setEmail(e.target.value.trim())}
            />
            <div className="grid grid-cols-2 gap-3">
              {([
                ['passenger', 'Cliente', <UserIcon key="p" size={20} />],
                ['driver', 'Motorizado', <Car key="d" size={20} />],
              ] as const).map(([value, label, icon]) => (
                <button
                  key={value}
                  type="button"
                  disabled={codeSent}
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

        {(mode === 'login' || mode === 'register' || codeSent) && (
          <Field
            icon={<Lock size={18} />}
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            placeholder={mode === 'login' ? 'Clave' : `Clave nueva (mínimo ${MIN_PASSWORD})`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}

        {codeSent && (
          <Field
            icon={<KeyRound size={18} />}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="Código de WhatsApp (4 números)"
            value={code}
            onChange={(e) => setCode(onlyDigits(e.target.value, 4))}
          />
        )}

        {mode === 'register' && (
          <p className="flex gap-2 text-[11px] leading-snug text-muted-light">
            <ShieldCheck size={16} className="shrink-0 text-primary" />
            <span>{PRIVACY_TEXT}</span>
          </p>
        )}

        {info && <p className="text-xs text-primary">{info}</p>}
        {error && <p className="text-xs text-zenith-error">{error}</p>}

        <button type="submit" disabled={busy} className="zn-btn-primary w-full gap-2">
          {busy && <Loader2 size={16} className="animate-spin" />}
          {cta}
        </button>

        {mode === 'login' && (
          <div className="flex justify-between pt-2 text-xs">
            <button type="button" onClick={() => go('forgot')} className="text-muted-light hover:text-on-surface">Olvidé mi clave</button>
            <button type="button" onClick={() => go('register')} className="text-primary hover:underline">Crear cuenta</button>
          </div>
        )}
        {codeSent && (
          <div className="flex justify-between pt-1 text-xs">
            <button type="button" disabled={busy} onClick={() => { setCodeSent(false); setCode(''); setInfo(''); }} className="text-muted-light hover:text-on-surface">
              Corregir datos
            </button>
            <button type="button" disabled={busy} onClick={sendCode} className="text-muted-light hover:text-on-surface">
              Reenviar código
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
