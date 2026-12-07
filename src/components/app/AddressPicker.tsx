/**
 * Elegir una dirección: escribirla (buscador OSM), usar el GPS, o tocar el mapa.
 */
import React, { useState } from 'react';
import { Search, LocateFixed, Loader2 } from 'lucide-react';
import { GeoApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import { currentFix } from '../../api/gps';
import type { Place } from '../../api/types';

interface Props {
  label: string;
  value: Place | null;
  onChange: (p: Place) => void;
  allowGps?: boolean;
  /** Si se pasa, agrega "Usar este punto en el mapa" al final de la lista (aunque no haya resultados). */
  onUseMap?: () => void;
}

export default function AddressPicker({ label, value, onChange, allowGps, onUseMap }: Props) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const search = () => run(async () => {
    // Trujillo por defecto si no escribió la ciudad: mejora mucho los resultados de OSM.
    const q = /trujillo|la libertad|huanchaco|moche|esperanza|porvenir|victor larco/i.test(text) ? text : `${text}, Trujillo`;
    const r = await GeoApi.search(q);
    setResults(r);
    setSearched(true);
    if (r.length === 0) setError('No encontramos esa dirección. Prueba con otra o toca el mapa.');
  });

  const useGps = () => run(async () => {
    const fix = await currentFix();
    onChange(await GeoApi.reverse(fix.lat, fix.lng));
    setResults([]);
    setSearched(false);
  });

  return (
    <div className="space-y-2">
      <p className="text-[10px] uppercase text-muted-light tracking-widest">{label}</p>
      {value && <p className="text-sm bg-surface-warm border border-primary/30 rounded-zn-md px-3 py-2 text-on-surface-warm">{value.address}</p>}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim().length >= 3 && !busy) void search();
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Calle y número, o un lugar"
          className="flex-1 bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm placeholder:text-muted-light"
        />
        <button type="submit" disabled={busy || text.trim().length < 3} className="zn-btn-icon disabled:opacity-40" aria-label="Buscar">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
        </button>
        {allowGps && (
          <button type="button" onClick={useGps} disabled={busy} className="zn-btn-icon disabled:opacity-40" aria-label="Usar mi ubicación">
            <LocateFixed size={16} />
          </button>
        )}
      </form>
      {(results.length > 0 || (searched && onUseMap)) && (
        <ul className="bg-surface border border-outline rounded-zn-md divide-y divide-outline">
          {results.map((r) => (
            <li key={`${r.lat},${r.lng}`}>
              <button
                type="button"
                className="w-full text-left px-3 py-2 text-sm text-on-surface hover:bg-surface-warm"
                onClick={() => {
                  onChange(r);
                  setResults([]);
                  setSearched(false);
                  setText('');
                }}
              >
                {r.address}
              </button>
            </li>
          ))}
          {onUseMap && (
            <li>
              <button
                type="button"
                className="w-full text-left px-3 py-2 text-sm text-primary font-semibold hover:bg-surface-warm"
                onClick={() => {
                  setResults([]);
                  setSearched(false);
                  onUseMap();
                }}
              >
                📍 Usar este punto en el mapa
              </button>
            </li>
          )}
        </ul>
      )}
      {error && <p className="text-xs text-zenith-error">{error}</p>}
    </div>
  );
}
