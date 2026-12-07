import React from 'react';
import { Banknote, QrCode } from 'lucide-react';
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

/**
 * Insignia visual de cada medio de pago. No usamos los logos reales de Yape/Plin
 * (son marcas registradas de terceros sin autorización confirmada); en su lugar,
 * un ícono genérico (no es la forma de ningún logo) con el color propio de cada
 * marca, para que se distingan de un vistazo.
 */
const PAYMENT_BADGE: Record<string, { bg: string; fg: string; Icon: typeof Banknote }> = {
  cash: { bg: '#1E7A4A', fg: '#FFFFFF', Icon: Banknote },
  yape: { bg: '#5B2A86', fg: '#FFFFFF', Icon: QrCode },
  plin: { bg: '#00B4CC', fg: '#003B45', Icon: QrCode },
};

export function PaymentMethodIcon({ method, size = 22 }: { method: string; size?: number }) {
  const badge = PAYMENT_BADGE[method] ?? { bg: '#6B7280', fg: '#FFFFFF', Icon: Banknote };
  const { Icon } = badge;
  return (
    <span
      className="inline-flex items-center justify-center rounded-full shrink-0"
      style={{ width: size, height: size, backgroundColor: badge.bg, color: badge.fg }}
      aria-hidden="true"
    >
      <Icon size={size * 0.6} />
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
