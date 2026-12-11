import React from 'react';
import type { ApiRideStatus } from '../../api/types';

export const soles = (n: number) => `S/ ${n.toFixed(2)}`;

export const STATUS_LABEL: Record<ApiRideStatus, string> = {
  SEARCHING_DRIVER: 'Buscando conductor',
  DRIVER_ASSIGNED: 'Conductor asignado',
  DRIVER_ARRIVING: 'Conductor en camino al recojo',
  WAITING_FOR_OTP: 'Conductor en el punto de recojo',
  IN_PROGRESS: 'Pedido en camino',
  ENDED_EARLY: 'Terminado antes de llegar',
  COMPLETED: 'Entregado',
  CANCELLED: 'Cancelado',
  EXPIRED: 'Sin conductor disponible',
};

export const PAYMENT_LABEL: Record<string, string> = {
  cash: 'Efectivo',
  yape: 'Yape',
  plin: 'Plin',
};

/** Insignia visual de cada medio de pago: imágenes subidas por el dueño en public/logos/. */
const PAYMENT_BADGE: Record<string, { img: string }> = {
  cash: { img: '/logos/efectivo.png' },
  yape: { img: '/logos/yape.png' },
  plin: { img: '/logos/plin.png' },
};

export function PaymentMethodIcon({ method, size = 22 }: { method: string; size?: number }) {
  const badge = PAYMENT_BADGE[method] ?? PAYMENT_BADGE['cash'];
  return (
    <span style={{ width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#FFFFFF', borderRadius: 6, overflow: 'hidden' }}>
      <img src={badge.img} alt={method} style={{ width: size, height: size, objectFit: 'contain' }} />
    </span>
  );
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`zn-card flex flex-col gap-4 ${className}`}>{children}</div>;
}

export function PrimaryButton({
  children, busy, className = '', ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  return (
    <button
      {...props}
      disabled={busy || props.disabled}
      className={`zn-btn-primary w-full gap-2 ${className}`}
    >
      {busy && <span className="material-symbols-outlined text-[18px] animate-spin" aria-hidden="true">progress_activity</span>}
      {children}
    </button>
  );
}

export function GhostButton({ children, className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`zn-btn-outline w-full gap-2 text-sm ${className}`}
    >
      {children}
    </button>
  );
}

export function ErrorText({ text }: { text: string }) {
  return text ? <p className="text-sm text-zenith-error">{text}</p> : null;
}

export function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-muted-light text-xs uppercase tracking-wide">{label}</span>
      <span className="text-right font-medium text-on-surface">{value}</span>
    </div>
  );
}

export function PlaceLine({ tag, address }: { tag: string; address: string }) {
  return (
    <div className="flex gap-3 items-start">
      <span className="text-[10px] font-black uppercase text-primary w-14 shrink-0 pt-0.5">{tag}</span>
      <span className="text-sm text-on-surface">{address}</span>
    </div>
  );
}

const AVATAR_COLORS = ['#0E4A36', '#1D5BBF', '#7A3E9D', '#B5531C', '#2F7D6D', '#8A6D1F', '#A23B5A', '#3F5A8A'];

/**
 * Perfil público SIN rostro (Ley 29733): inicial del nombre sobre un color fijo por persona.
 * Nunca se muestra la foto de nadie en la app.
 */
export function Avatar({ name, size = 32 }: { name: string | null | undefined; size?: number }) {
  const clean = (name || '').trim();
  const initial = clean ? clean[0].toUpperCase() : '?';
  let hash = 0;
  for (const ch of clean) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      className="inline-flex items-center justify-center rounded-full font-bold text-white shrink-0"
      style={{ width: size, height: size, backgroundColor: AVATAR_COLORS[hash % AVATAR_COLORS.length], fontSize: size * 0.45 }}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

/** Pide el motivo de la cancelación (queda registrado). Devuelve null si la persona se arrepiente. */
export const askCancelReason = (fallback: string): string | null => {
  const r = window.prompt('¿Por qué cancelas? (queda registrado)', '');
  if (r === null) return null;
  return r.trim() || fallback;
};
