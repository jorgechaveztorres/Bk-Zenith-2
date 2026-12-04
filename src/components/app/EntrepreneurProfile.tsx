/**
 * ZÉNITH — Envío Emprendedor: QR de cobro (Yape/Plin) del pasajero-emprendedor.
 * El motorizado se lo muestra al cliente final cuando entrega el pedido.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { EntrepreneurApi } from '../../api/endpoints';
import { errorMessage, fetchProtectedImageUrl, getSessionUser } from '../../api/http';
import type { ApiEntrepreneurQr, QrProvider } from '../../api/types';

const PROVIDERS: { value: QrProvider; label: string }[] = [
  { value: 'YAPE', label: 'Yape' },
  { value: 'PLIN', label: 'Plin' },
];

export default function EntrepreneurProfile() {
  const [qr, setQr] = useState<ApiEntrepreneurQr | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [provider, setProvider] = useState<QrProvider>('YAPE');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<File | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const q = await EntrepreneurApi.getQr();
      setQr(q);
      if (q) setProvider(q.provider);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const [savedUrl, setSavedUrl] = useState<string | undefined>();
  useEffect(() => {
    const userId = getSessionUser()?.id;
    if (!qr || !userId) return;
    let url: string | undefined;
    (async () => {
      url = await fetchProtectedImageUrl(EntrepreneurApi.qrFileUrl(userId)).catch(() => undefined);
      setSavedUrl(url);
    })();
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [qr]);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] || null;
    fileRef.current = f;
    setPreview(f ? URL.createObjectURL(f) : null);
  };

  const submit = async () => {
    if (!fileRef.current) return setError('Selecciona la imagen de tu QR de Yape o Plin.');
    setBusy(true);
    setError('');
    try {
      const q = await EntrepreneurApi.uploadQr(provider, fileRef.current);
      setQr(q);
      fileRef.current = null;
      setPreview(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-10 h-10 border-2 border-secondary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const shown = preview || savedUrl;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <span className="material-symbols-outlined text-primary" aria-hidden="true">storefront</span>
        <h2 className="text-lg font-bold">Mi QR de cobro</h2>
      </div>
      <p className="text-sm text-on-primary/80">
        Súbelo una vez. Cuando pidas un Envío Emprendedor, el motorizado se lo mostrará al cliente final para que te pague directo a tu Yape o Plin.
      </p>

      {error && <p className="text-error-container bg-zenith-error/90 rounded-zn-sm px-3 py-2 text-sm">{error}</p>}

      <section className="zn-card flex flex-col items-center gap-3 p-5">
        {shown ? (
          <img src={shown} alt="QR de cobro" className="w-48 h-48 object-contain rounded-zn-md bg-surface-warm" />
        ) : (
          <div className="w-48 h-48 rounded-zn-md bg-surface-warm flex items-center justify-center">
            <span className="material-symbols-outlined text-5xl text-muted-light" aria-hidden="true">qr_code_2</span>
          </div>
        )}

        <div className="flex gap-2">
          {PROVIDERS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => setProvider(p.value)}
              className={`px-4 py-1.5 rounded-zn-md text-sm font-semibold border ${provider === p.value ? 'bg-primary text-on-primary border-primary' : 'border-outline text-on-surface'}`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <label className="zn-btn-outline cursor-pointer text-sm px-4 py-2">
          <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={onFile} />
          {qr ? 'Cambiar imagen' : 'Elegir imagen'}
        </label>

        <button type="button" onClick={() => void submit()} disabled={busy || !preview} className="zn-btn-primary w-full disabled:opacity-60">
          {busy ? 'Guardando…' : 'Guardar QR'}
        </button>

        {qr && !preview && (
          <p className="text-xs text-muted-light">Proveedor actual: {PROVIDERS.find((p) => p.value === qr.provider)?.label}</p>
        )}
      </section>
    </div>
  );
}
