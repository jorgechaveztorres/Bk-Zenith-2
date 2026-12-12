/**
 * ZÉNITH — Verificar mi identidad (migración 031). Una sola vez por cuenta.
 *   1) DNI + celular verificado por WhatsApp (cuentas antiguas; las nuevas ya lo traen).
 *   2) Fotos privadas: DNI adelante + selfie con DNI (motorizado: además DNI atrás y moto con placa).
 * Sin esto no hay pedidos. Las fotos solo las ve el administrador: aquí no se muestran.
 */
import React, { useEffect, useState } from 'react';
import { CheckCircle2, Camera, Loader2, ShieldCheck, IdCard, Phone, KeyRound, LogOut, Hourglass } from 'lucide-react';
import { AuthApi, IdentityApi, PHOTO_FIELD_BY_KIND } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiIdentity, IdentityDocKind } from '../../api/types';
import { PRIVACY_TEXT } from '../auth/PhoneAuth';
import { Card, ErrorText, PrimaryButton } from './ui';

const DOC_LABEL: Record<IdentityDocKind, { title: string; hint: string; selfie?: boolean }> = {
  DNI_FRONT: { title: 'DNI — lado de adelante', hint: 'Que se lean bien tu nombre y tu número.' },
  DNI_BACK: { title: 'DNI — lado de atrás', hint: 'Foto completa, sin reflejos.' },
  SELFIE_DNI: { title: 'Selfie con tu DNI', hint: 'Sostén tu DNI junto a tu cara: que se vean tu cara y el DNI en la misma foto.', selfie: true },
  PLATE: { title: 'Tu moto con la placa', hint: 'Que se vea la moto y se lea la placa.' },
};

const inputCls =
  'w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md pl-11 pr-4 py-3.5 text-on-surface-warm placeholder:text-muted-light outline-none disabled:opacity-60';
const onlyDigits = (v: string, max: number) => v.replace(/\D/g, '').slice(0, max);

function Field({ icon, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { icon: React.ReactNode }) {
  return (
    <label className="relative block">
      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-light">{icon}</span>
      <input {...props} className={inputCls} />
    </label>
  );
}

export default function IdentitySetup({ onDone }: { onDone: () => void }) {
  const [identity, setIdentity] = useState<ApiIdentity | null>(null);
  const [dni, setDni] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    IdentityApi.status().then(setIdentity).catch((e) => setError(errorMessage(e)));
  }, []);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (!identity) {
    return (
      <Card>
        {error ? <ErrorText text={error} /> : <Loader2 className="animate-spin text-primary mx-auto" />}
      </Card>
    );
  }

  // Cliente con todo enviado: espera la aprobación del admin. No hay formulario.
  if (identity.complete && identity.status === 'SUBMITTED' && identity.role !== 'driver') {
    const refresh = () => run('refresh', async () => {
      const [next, me] = await Promise.all([IdentityApi.status(), AuthApi.me()]);
      setIdentity(next);
      if (me.identityStatus === 'APPROVED') onDone();
      else setInfo('Todavía está en revisión. Vuelve a revisar más tarde.');
    });
    return (
      <div className="space-y-4">
        <Card>
          <div className="flex items-center gap-3">
            <Hourglass className="text-primary shrink-0" size={28} />
            <div>
              <h2 className="text-lg font-bold text-on-surface">Tu identidad está en revisión</h2>
              <p className="text-xs text-muted-light">Tus fotos ya llegaron. Podrás pedir cuando el administrador las apruebe.</p>
            </div>
          </div>
          <p className="flex items-center gap-2 text-sm text-on-surface">
            <CheckCircle2 size={18} className="text-primary" />
            DNI {identity.dniMasked} y celular {identity.phoneMasked} verificados
          </p>
          {info && <p className="text-xs text-primary">{info}</p>}
          <PrimaryButton type="button" busy={busy === 'refresh'} onClick={() => void refresh()}>Actualizar</PrimaryButton>
        </Card>
        <ErrorText text={error} />
        <button type="button" onClick={() => void AuthApi.logout()} className="w-full flex items-center justify-center gap-2 text-xs text-on-primary/70 py-2">
          <LogOut size={14} /> Salir
        </button>
      </div>
    );
  }

  const needsPhone = !identity.hasDni || !identity.phoneVerified;
  const missing = identity.requiredDocs.filter((k) => !identity.uploadedDocs.includes(k));
  const ready = identity.complete;

  const submitPhone = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{8}$/.test(dni)) return setError('El DNI debe tener 8 dígitos.');
    if (!/^9\d{8}$/.test(phone)) return setError('El celular debe tener 9 dígitos y empezar con 9.');
    if (!codeSent) {
      return void run('phone', async () => {
        const r = await IdentityApi.startPhone(phone);
        setCodeSent(true);
        setInfo(r.message);
      });
    }
    if (code.length !== 4) return setError('Escribe el código de 4 números que llegó por WhatsApp.');
    return void run('phone', async () => {
      setIdentity(await IdentityApi.verifyPhone(dni, phone, code));
      setInfo('');
    });
  };

  const upload = (kind: IdentityDocKind, file: File | undefined) => {
    if (!file) return;
    void run(kind, async () => {
      setIdentity(await IdentityApi.uploadPhotos({ [PHOTO_FIELD_BY_KIND[kind]]: file }));
    });
  };

  const finish = () => run('finish', async () => {
    await AuthApi.me();
    onDone();
  });

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-center gap-3">
          <ShieldCheck className="text-primary shrink-0" size={28} />
          <div>
            <h2 className="text-lg font-bold text-on-surface">Verificar mi identidad</h2>
            <p className="text-xs text-muted-light">Una sola vez. Sin verificación, no hay pedidos.</p>
          </div>
        </div>
        {identity.status === 'REJECTED' && identity.rejectionReason && (
          <p className="text-sm text-zenith-error">Tu verificación fue rechazada: {identity.rejectionReason}. Vuelve a subir las fotos.</p>
        )}
        <p className="text-[11px] leading-snug text-muted-light">{PRIVACY_TEXT}</p>
      </Card>

      {needsPhone ? (
        <Card>
          <h3 className="font-bold text-on-surface">1. Tu DNI y tu celular</h3>
          <form onSubmit={submitPhone} className="space-y-3">
            <Field icon={<IdCard size={18} />} inputMode="numeric" placeholder="DNI (8 dígitos)" value={dni} disabled={codeSent}
              onChange={(e) => setDni(onlyDigits(e.target.value, 8))} />
            <Field icon={<Phone size={18} />} type="tel" inputMode="numeric" placeholder="Celular con WhatsApp (9 dígitos)" value={phone}
              disabled={codeSent} onChange={(e) => setPhone(onlyDigits(e.target.value, 9))} />
            {codeSent && (
              <Field icon={<KeyRound size={18} />} inputMode="numeric" autoComplete="one-time-code" placeholder="Código de WhatsApp (4 números)"
                value={code} onChange={(e) => setCode(onlyDigits(e.target.value, 4))} />
            )}
            {info && <p className="text-xs text-primary">{info}</p>}
            <PrimaryButton type="submit" busy={busy === 'phone'}>
              {codeSent ? 'Verificar' : 'Enviarme el código por WhatsApp'}
            </PrimaryButton>
            {codeSent && (
              <button type="button" className="w-full text-xs text-muted-light" disabled={busy !== null}
                onClick={() => { setCodeSent(false); setCode(''); setInfo(''); }}>
                Corregir datos
              </button>
            )}
          </form>
        </Card>
      ) : (
        <Card>
          <p className="flex items-center gap-2 text-sm text-on-surface">
            <CheckCircle2 size={18} className="text-primary" />
            DNI {identity.dniMasked} y celular {identity.phoneMasked} verificados
          </p>
        </Card>
      )}

      <Card>
        <h3 className="font-bold text-on-surface">{needsPhone ? '2.' : '1.'} Fotos de verificación (privadas)</h3>
        <div className="space-y-3">
          {identity.requiredDocs.map((kind) => {
            const done = identity.uploadedDocs.includes(kind);
            const meta = DOC_LABEL[kind];
            return (
              <div key={kind} className="flex items-center gap-3 border border-outline rounded-zn-md p-3">
                <div className="flex-1">
                  <p className="text-sm font-semibold text-on-surface flex items-center gap-1">
                    {done && <CheckCircle2 size={16} className="text-primary" />} {meta.title}
                  </p>
                  <p className="text-[11px] text-muted-light">{meta.hint}</p>
                </div>
                <label className={`zn-btn-outline !w-auto px-3 py-2 text-xs gap-1 cursor-pointer ${needsPhone || identity.status === 'APPROVED' ? 'pointer-events-none opacity-50' : ''}`}>
                  {busy === kind ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                  {done ? 'Cambiar' : 'Tomar foto'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture={meta.selfie ? 'user' : 'environment'}
                    className="hidden"
                    disabled={needsPhone || busy !== null || identity.status === 'APPROVED'}
                    onChange={(e) => { upload(kind, e.target.files?.[0]); e.target.value = ''; }}
                  />
                </label>
              </div>
            );
          })}
        </div>
        {needsPhone && <p className="text-xs text-muted-light">Primero verifica tu DNI y tu celular.</p>}
        {!needsPhone && missing.length > 0 && <p className="text-xs text-muted-light">Faltan {missing.length} foto(s).</p>}
      </Card>

      <ErrorText text={error} />

      {ready && (
        <Card>
          <p className="flex items-center gap-2 text-sm text-on-surface">
            <CheckCircle2 size={18} className="text-primary" />
            {identity.status === 'APPROVED' ? 'Tu identidad está aprobada.' : 'Listo. Tu verificación quedó enviada para revisión.'}
          </p>
          <PrimaryButton type="button" busy={busy === 'finish'} onClick={() => void finish()}>Continuar</PrimaryButton>
        </Card>
      )}

      <button type="button" onClick={() => void AuthApi.logout()} className="w-full flex items-center justify-center gap-2 text-xs text-on-primary/70 py-2">
        <LogOut size={14} /> Salir
      </button>
    </div>
  );
}
