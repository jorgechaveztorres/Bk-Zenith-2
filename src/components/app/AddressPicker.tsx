/**
 * Elegir una dirección: escribirla (autocompletado Google Places), usar el GPS, o tocar el mapa.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Search, LocateFixed, Loader2 } from 'lucide-react';
import { GeoApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import { currentFix } from '../../api/gps';
import type { Place, PlaceSuggestion } from '../../api/types';

interface Props {
  label: string;
  value: Place | null;
  onChange: (p: Place) => void;
  allowGps?: boolean;
  /** Si se pasa, agrega "Usar este punto en el mapa" al final de la lista (aunque no haya resultados). */
  onUseMap?: () => void;
}

const newSessionToken = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const AUTOCOMPLETE_DEBOUNCE_MS = 350;

export default function AddressPicker({ label, value, onChange, allowGps, onUseMap }: Props) {
  const [text, setText] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sessionTokenRef = useRef(newSessionToken());
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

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

  const onTextChange = (value: string) => {
    setText(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (value.trim().length < 3) {
      setSuggestions([]);
      setSearched(false);
      return;
    }
    debounceRef.current = setTimeout(() => {
      void run(async () => {
        const q = /trujillo|la libertad|huanchaco|moche|esperanza|porvenir|victor larco/i.test(value) ? value : `${value}, Trujillo`;
        const r = await GeoApi.autocomplete(q, sessionTokenRef.current);
        setSuggestions(r);
        setSearched(true);
        if (r.length === 0) setError('No encontramos esa dirección. Prueba con otra o toca el mapa.');
      });
    }, AUTOCOMPLETE_DEBOUNCE_MS);
  };

  const selectSuggestion = (s: PlaceSuggestion) => run(async () => {
    const place = await GeoApi.details(s.placeId, sessionTokenRef.current);
    onChange(place);
    setSuggestions([]);
    setSearched(false);
    setText('');
    // Sesión de facturación cerrada: la próxima búsqueda arranca con un token nuevo.
    sessionTokenRef.current = newSessionToken();
  });

  const useGps = () => run(async () => {
    const fix = await currentFix();
    onChange(await GeoApi.reverse(fix.lat, fix.lng));
    setSuggestions([]);
    setSearched(false);
  });

  return (
    <div className="space-y-2">
      <p className="text-[10px] uppercase text-muted-light tracking-widest">{label}</p>
      {value && <p className="text-sm bg-surface-warm border border-primary/30 rounded-zn-md px-3 py-2 text-on-surface-warm">{value.address}</p>}
      <div className="flex gap-2">
        <div className="flex-1 relative">
          <input
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
            placeholder="Calle y número, o un lugar"
            className="w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2.5 text-sm outline-none text-on-surface-warm placeholder:text-muted-light"
          />
          {busy && <Loader2 size={16} className="animate-spin absolute right-3 top-1/2 -translate-y-1/2 text-muted-light" />}
        </div>
        {!busy && <span className="zn-btn-icon opacity-40 pointer-events-none" aria-hidden="true"><Search size={16} /></span>}
        {allowGps && (
          <button type="button" onClick={useGps} disabled={busy} className="zn-btn-icon disabled:opacity-40" aria-label="Usar mi ubicación">
            <LocateFixed size={16} />
          </button>
        )}
      </div>
      {(suggestions.length > 0 || (searched && onUseMap)) && (
        <ul className="bg-surface border border-outline rounded-zn-md divide-y divide-outline">
          {suggestions.map((s) => (
            <li key={s.placeId}>
              <button
                type="button"
                className="w-full text-left px-3 py-2 text-sm text-on-surface hover:bg-surface-warm"
                onClick={() => void selectSuggestion(s)}
              >
                {s.address}
              </button>
            </li>
          ))}
          {onUseMap && (
            <li>
              <button
                type="button"
                className="w-full text-left px-3 py-2 text-sm text-primary font-semibold hover:bg-surface-warm"
                onClick={() => {
                  setSuggestions([]);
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
