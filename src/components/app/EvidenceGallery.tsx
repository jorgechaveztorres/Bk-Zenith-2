/**
 * ZÉNITH — Ver las fotos de evidencia que subió el motorizado (recojo/entrega).
 * Antes se subían (EvidenceUpload.tsx) pero nadie podía volver a verlas: ni admin
 * revisando un reclamo, ni el contador "N foto(s) subida(s)" llevaba a ningún lado.
 */
import React, { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import { RidesApi } from '../../api/endpoints';
import { fetchProtectedImageUrl } from '../../api/http';

const STAGE_LABEL: Record<string, string> = {
  PICKUP: 'Recojo',
  DELIVERY: 'Entrega',
  INCIDENT: 'Incidente',
  CUSTODY: 'Custodia',
  RETURN: 'Devolución',
};

export default function EvidenceGallery({ items }: { items: { id: string; stage: string; createdAt?: string }[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    const objectUrls: string[] = [];
    (async () => {
      for (const it of items) {
        const url = await fetchProtectedImageUrl(RidesApi.evidenceFileUrl(it.id)).catch(() => undefined);
        if (url) {
          objectUrls.push(url);
          if (!cancelled) setUrls((m) => ({ ...m, [it.id]: url }));
        }
      }
    })();
    return () => {
      cancelled = true;
      for (const u of objectUrls) URL.revokeObjectURL(u);
    };
  }, [items]);

  if (items.length === 0) {
    return <p className="text-xs text-muted-light flex items-center gap-1"><Camera size={12} /> Sin fotos de evidencia.</p>;
  }

  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map((it) => (
        <a key={it.id} href={urls[it.id]} target="_blank" rel="noreferrer" className="block">
          {urls[it.id] ? (
            <img src={urls[it.id]} alt={STAGE_LABEL[it.stage] || it.stage} className="w-full aspect-square object-cover rounded-zn-sm bg-surface-warm" />
          ) : (
            <div className="w-full aspect-square rounded-zn-sm bg-surface-warm animate-pulse" />
          )}
          <p className="text-[9px] uppercase text-muted-light text-center mt-0.5">{STAGE_LABEL[it.stage] || it.stage}</p>
        </a>
      ))}
    </div>
  );
}
