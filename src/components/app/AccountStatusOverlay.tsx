/**
 * ZÉNITH — Aviso de pantalla completa cuando el admin revisa los documentos del
 * motorizado: antes esto no se avisaba de ninguna forma (ni push ni en la app),
 * el motorizado solo se enteraba si entraba a "Mis documentos" a revisar.
 */
import React, { useState } from 'react';
import { BadgeCheck, XCircle } from 'lucide-react';
import { useRealtime } from '../../api/hooks';
import { PrimaryButton } from './ui';

type Notice = { ok: true } | { ok: false };

export default function AccountStatusOverlay() {
  const [notice, setNotice] = useState<Notice | null>(null);

  useRealtime((ev) => {
    if (ev.type !== 'account_status') return;
    setNotice({ ok: ev.status === 'DRIVER_APPROVED' });
  });

  if (!notice) return null;

  return (
    <div className="fixed inset-0 z-50 bg-primary text-on-primary flex flex-col items-center justify-center px-8 text-center gap-6">
      {notice.ok ? (
        <>
          <BadgeCheck size={72} className="text-secondary" />
          <div>
            <h1 className="text-2xl font-bold mb-2">Documentos aprobados</h1>
            <p className="text-sm text-on-primary/70">
              Tus documentos fueron revisados y aprobados. Ya puedes conectarte y recibir pedidos.
            </p>
          </div>
        </>
      ) : (
        <>
          <XCircle size={72} className="text-zenith-error" />
          <div>
            <h1 className="text-2xl font-bold mb-2">Hay algo que corregir</h1>
            <p className="text-sm text-on-primary/70">
              Revisamos tus documentos y encontramos un problema. Entra a "Mis documentos" para ver el detalle.
            </p>
          </div>
        </>
      )}
      <PrimaryButton className="max-w-xs" onClick={() => setNotice(null)}>Continuar</PrimaryButton>
    </div>
  );
}
