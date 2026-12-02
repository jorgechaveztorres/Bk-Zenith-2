/**
 * ZÉNITH — Espera de 10 min en el punto de recojo (audit #1). Se muestra solo mientras
 * el pedido está WAITING_FOR_OTP. El tiempo restante SIEMPRE viene del servidor
 * (RidesApi.waitStatus, calculado contra el reloj de MySQL); aquí solo se hace un
 * tic visual entre consultas para que no se vea estático, y cada consulta nueva
 * corrige cualquier desvío — así una recarga, reconexión o reintento no "adelanta"
 * ni reinicia el temporizador real.
 */
import React, { useEffect, useState } from 'react';
import { Clock, ShieldAlert } from 'lucide-react';
import { RidesApi } from '../../api/endpoints';
import { usePolling } from '../../api/hooks';

const fmt = (totalSeconds: number) => {
  const s = Math.max(0, Math.round(totalSeconds));
  const mm = Math.floor(s / 60).toString().padStart(2, '0');
  const ss = (s % 60).toString().padStart(2, '0');
  return `${mm}:${ss}`;
};

export default function WaitTimer({ rideId, active }: { rideId: string; active: boolean }) {
  const [remaining, setRemaining] = useState<number | null>(null);
  const [escalated, setEscalated] = useState(false);
  const [waitMinutes, setWaitMinutes] = useState(10);

  const load = async () => {
    try {
      const r = await RidesApi.waitStatus(rideId);
      setRemaining(r.waiting ? r.remainingSeconds : null);
      setEscalated(r.escalated);
      setWaitMinutes(r.waitMinutes);
    } catch {
      // Red caída: se mantiene el último valor conocido, no se bloquea la pantalla.
    }
  };

  useEffect(() => { if (active) void load(); }, [active, rideId]);
  usePolling(load, active, 4000, 8000);

  // Tic visual entre consultas (puramente cosmético, el servidor corrige cada ~4-8 s).
  const hasValue = remaining !== null;
  useEffect(() => {
    if (!active || !hasValue) return;
    const t = setInterval(() => setRemaining((r) => (r === null ? r : Math.max(0, r - 1))), 1000);
    return () => clearInterval(t);
  }, [active, hasValue]);

  if (!active || remaining === null) return null;

  if (escalated) {
    return (
      <div className="flex items-center gap-2 bg-yellow-500/10 border border-yellow-500/30 rounded-xl px-3 py-2.5 text-yellow-400">
        <ShieldAlert size={16} className="shrink-0" />
        <p className="text-xs">Pasaron {waitMinutes} min sin confirmar el recojo. Soporte ya fue notificado y revisará el caso.</p>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between bg-white/5 border border-white/10 rounded-xl px-3 py-2.5">
      <div className="flex items-center gap-2 text-gray-300">
        <Clock size={15} />
        <p className="text-xs">Esperando al cliente en el recojo</p>
      </div>
      <p className="font-mono font-black text-sm text-[#39FF14]">{fmt(remaining)}</p>
    </div>
  );
}
