/**
 * ZÉNITH — Envío Emprendedor, lado del motorizado.
 * Antes esto no tenía NINGUNA pantalla: el backend exige avisar el pago antes de
 * poder entregar (verifyDeliveryOtp lo bloquea si no está "confirmed"), pero no
 * había botón para avisar ni para ver el QR del emprendedor. Sin esto, cualquier
 * Envío Emprendedor quedaba trabado para siempre.
 */
import React, { useEffect, useState } from 'react';
import { QrCode, Check, Clock } from 'lucide-react';
import { DriverApi, EntrepreneurApi } from '../../api/endpoints';
import { errorMessage, fetchProtectedImageUrl } from '../../api/http';
import type { ApiRide } from '../../api/types';
import { Card, PrimaryButton, ErrorText } from './ui';

export default function EntrepreneurPaymentPanel({ ride, onUpdate }: { ride: ApiRide; onUpdate: (r: ApiRide) => void }) {
  const [qrUrl, setQrUrl] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let url: string | undefined;
    if (ride.entrepreneurQrPath) {
      (async () => {
        url = await fetchProtectedImageUrl(EntrepreneurApi.qrFileUrl(ride.passengerId)).catch(() => undefined);
        setQrUrl(url);
      })();
    }
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [ride.entrepreneurQrPath, ride.passengerId]);

  const announce = async () => {
    setBusy(true);
    setError('');
    try {
      onUpdate(await DriverApi.entrepreneurAnnounce(ride.id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const status = ride.entrepreneurPaymentStatus;

  return (
    <Card className="border border-outline-warm">
      <div className="flex items-center gap-2 text-primary">
        <QrCode size={18} />
        <p className="text-sm font-bold">Envío Emprendedor — cobro directo</p>
      </div>
      <p className="text-xs text-muted-light">
        Muéstrale este QR al cliente final para que pague por {ride.entrepreneurQrProvider === 'PLIN' ? 'Plin' : 'Yape'} directo al emprendedor.
      </p>
      {qrUrl ? (
        <img src={qrUrl} alt="QR de cobro del emprendedor" className="w-40 h-40 object-contain rounded-zn-md bg-surface-warm self-center" />
      ) : (
        <p className="text-xs text-[#B8860B]">El emprendedor no subió su QR: pídele al cliente que pague directo a su Yape/Plin o en efectivo, igual.</p>
      )}

      <ErrorText text={error} />

      {(status === 'pending' || !status) && (
        <PrimaryButton busy={busy} onClick={() => void announce()}>Ya me pagaron, avisar</PrimaryButton>
      )}
      {status === 'announced' && (
        <p className="text-xs uppercase text-[#B8860B] text-center flex items-center justify-center gap-1">
          <Clock size={12} /> Esperando que el emprendedor confirme el pago…
        </p>
      )}
      {status === 'confirmed' && (
        <p className="text-xs uppercase text-primary text-center flex items-center justify-center gap-1">
          <Check size={12} /> Pago confirmado. Ya puedes finalizar la entrega.
        </p>
      )}
    </Card>
  );
}
