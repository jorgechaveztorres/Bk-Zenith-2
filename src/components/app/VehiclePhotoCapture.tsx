/**
 * ZÉNITH TAXI — toma de fotos del vehículo con la cámara (no galería).
 * En el celular usa la cámara nativa de Capacitor; en la web, el selector con
 * capture="environment". Reduce la foto a 1600 px y la manda como JPEG.
 */
import React, { useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Camera as CameraIcon } from 'lucide-react';

const MAX_SIDE = 1600;

const toJpeg = (src: string): Promise<Blob> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('No se pudo procesar la foto.'));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo procesar la foto.'))), 'image/jpeg', 0.82);
    };
    img.onerror = () => reject(new Error('No se pudo leer la foto.'));
    img.src = src;
  });

export interface CapturedPhoto { blob: Blob; capturedAt: string }

export default function VehiclePhotoCapture({
  label, done, disabled, onCaptured,
}: { label: string; done: boolean; disabled?: boolean; onCaptured: (p: CapturedPhoto) => Promise<void> | void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handle = async (src: string) => {
    setBusy(true);
    setError('');
    try {
      const blob = await toJpeg(src);
      await onCaptured({ blob, capturedAt: new Date().toISOString() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo subir la foto.');
    } finally {
      setBusy(false);
    }
  };

  const take = async () => {
    if (disabled || busy) return;
    if (Capacitor.isNativePlatform()) {
      try {
        const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');
        const photo = await Camera.getPhoto({ source: CameraSource.Camera, resultType: CameraResultType.DataUrl, quality: 85, saveToGallery: false });
        if (photo.dataUrl) await handle(photo.dataUrl);
      } catch {
        // El conductor canceló la cámara: no es un error.
      }
      return;
    }
    input.current?.click();
  };

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={take}
        disabled={disabled || busy}
        className={`w-full flex items-center justify-between gap-2 rounded-zn-md border px-3 py-2.5 text-sm disabled:opacity-60 ${done ? 'border-primary text-primary' : 'border-outline-warm text-on-surface-warm'}`}
      >
        <span className="flex items-center gap-2"><CameraIcon size={16} />{label}</span>
        <span className="text-xs">{busy ? 'Subiendo…' : done ? 'Lista ✓' : 'Tomar foto'}</span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handle(URL.createObjectURL(f));
        }}
      />
      {error && <p className="text-xs text-zenith-error">{error}</p>}
    </div>
  );
}
