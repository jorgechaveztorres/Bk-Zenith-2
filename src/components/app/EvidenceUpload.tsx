/**
 * ZÉNITH — Evidencia fotográfica (Bloque A). Se sugiere (no se exige) en pedidos
 * de alto valor; el motorizado puede subir una foto igual en cualquier pedido si
 * la situación lo amerita. No se puede borrar ni reemplazar una foto ya subida.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check } from 'lucide-react';
import { RidesApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { EvidenceStage } from '../../api/types';
import { GhostButton, ErrorText } from './ui';

export default function EvidenceUpload({ rideId, stage, label }: { rideId: string; stage: EvidenceStage; label: string }) {
  const [recommended, setRecommended] = useState(false);
  const [uploaded, setUploaded] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const [rec, list] = await Promise.all([RidesApi.evidenceRecommended(rideId), RidesApi.evidenceList(rideId)]);
      setRecommended(rec);
      setUploaded(list.filter((e) => e.stage === stage).length);
    } catch { /* silencioso */ }
  }, [rideId, stage]);

  useEffect(() => { void refresh(); }, [refresh]);

  const onPick = (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError('');
    navigator.geolocation?.getCurrentPosition(
      (pos) => upload(file, pos.coords.latitude, pos.coords.longitude),
      () => upload(file),
      { timeout: 4000 },
    );
    if (!navigator.geolocation) upload(file);
  };

  const upload = (file: File, lat?: number, lng?: number) => {
    RidesApi.uploadEvidence(rideId, stage, file, lat, lng)
      .then(() => refresh())
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="space-y-1">
      <input ref={inputRef} type="file" accept="image/*" capture="environment" className="hidden"
        onChange={(e) => onPick(e.target.files?.[0])} />
      <GhostButton busy={busy} onClick={() => inputRef.current?.click()}>
        <Camera size={14} />{label}{recommended ? ' (recomendado)' : ''}
      </GhostButton>
      {uploaded > 0 && <p className="text-[10px] font-mono uppercase text-[#39FF14] flex items-center gap-1"><Check size={11} />{uploaded} foto(s) subida(s)</p>}
      <ErrorText text={error} />
    </div>
  );
}
