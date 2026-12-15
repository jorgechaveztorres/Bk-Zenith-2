/**
 * Elegir una dirección: escribirla (autocompletado Google Places), usar el GPS, o tocar el mapa.
 * Con withDetails: además pide Mz/Lt/piso y una referencia visual, obligatoria si el
 * servidor marcó el punto como dudoso (sin número de casa, o marcado en el mapa).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Search, LocateFixed, Loader2 } from 'lucide-react';
import { GeoApi } from '../../api/endpoints';
import { isFreeMapActive } from '../../services/mapMode';
import { errorMessage } from '../../api/http';
import { currentFix } from '../../api/gps';
import type { Place, PlaceSuggestion } from '../../api/types';
import { extractUnitDetail, isUnsure, DETAIL_MAX, REFERENCE_MAX, REFERENCE_MIN, REFERENCE_CHIPS } from '../../utils/addressDetail';

interface Props {
  label: string;
  value: Place | null;
  onChange: (p: Place) => void;
  allowGps?: boolean;
  /** Si se pasa, agrega "Usar este punto en el mapa" al final de la lista (aunque no haya resultados). */
  onUseMap?: () => void;
  /** Muestra Mz/Lt/piso y la referencia visual debajo del punto elegido. */
  withDetails?: boolean;
  /** La referencia es obligatoria si el punto es dudoso (delivery y comida). */
  requireReference?: boolean;
}

const newSessionToken = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const AUTOCOMPLETE_DEBOUNCE_MS = 350;

export default function AddressPicker({ label, value, onChange, allowGps, onUseMap, withDetails, requireReference }: Props) {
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
        const r = await GeoApi.autocomplete(q, sessionTokenRef.current, isFreeMapActive());
        setSuggestions(r);
        setSearched(true);
        if (r.length === 0) setError('No encontramos esa dirección. Prueba con otra o toca el mapa.');
      });
    }, AUTOCOMPLETE_DEBOUNCE_MS);
  };

  const selectSuggestion = (s: PlaceSuggestion) => run(async () => {
    const place = await GeoApi.details(s.placeId, sessionTokenRef.current);
    // Lo que el buscador no entiende (Mz, Lt, piso) se guarda aparte para el motorizado.
    const typedDetail = extractUnitDetail(text);
    onChange(withDetails ? { ...place, detail: typedDetail || value?.detail, reference: value?.reference } : place);
    setSuggestions([]);
    setSearched(false);
    setText('');
    // Sesión de facturación cerrada: la próxima búsqueda arranca con un token nuevo.
    sessionTokenRef.current = newSessionToken();
  });

  const useGps = () => run(async () => {
    const fix = await currentFix();
    const place = await GeoApi.reverse(fix.lat, fix.lng);
    onChange(withDetails ? { ...place, detail: value?.detail, reference: value?.reference } : place);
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
      {withDetails && value && (
        <PointDetails value={value} onChange={onChange} required={!!requireReference} onUseMap={onUseMap} />
      )}
    </div>
  );
}

const fieldClass = 'w-full bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm placeholder:text-muted-light';

function PointDetails({ value, onChange, required, onUseMap }: {
  value: Place;
  onChange: (p: Place) => void;
  required: boolean;
  onUseMap?: () => void;
}) {
  const unsure = isUnsure(value);
  const mandatory = required && unsure;
  const reference = value.reference || '';
  const tooShort = mandatory && reference.trim().length < REFERENCE_MIN;

  return (
    <div className="space-y-2">
      <input
        value={value.detail || ''}
        onChange={(e) => onChange({ ...value, detail: e.target.value.slice(0, DETAIL_MAX) })}
        placeholder="Mz / Lt / piso / dpto (si tiene)"
        maxLength={DETAIL_MAX}
        className={fieldClass}
      />
      {mandatory && (
        <div className="text-xs text-on-surface-warm bg-surface border border-primary/40 rounded-zn-md px-3 py-2 space-y-1">
          <p>
            {value.precision === 'MANUAL'
              ? 'Marcaste el punto en el mapa. Describe cómo reconocer la puerta.'
              : 'No encontramos el número exacto. Describe cómo reconocer la puerta.'}
          </p>
          {onUseMap && value.precision !== 'MANUAL' && (
            <button type="button" className="text-primary font-semibold" onClick={onUseMap}>
              📍 Ajustar el pin en el mapa
            </button>
          )}
        </div>
      )}
      <p className="text-[10px] uppercase text-muted-light tracking-widest">
        Referencia para encontrarte {mandatory ? '(obligatoria)' : '(opcional)'}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {REFERENCE_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            className="px-2 py-1 text-xs rounded-zn-sm border border-outline text-on-surface-warm"
            onClick={() => {
              const sep = reference && !reference.endsWith(' ') ? ', ' : '';
              onChange({ ...value, reference: `${reference}${sep}${chip}`.slice(0, REFERENCE_MAX) });
            }}
          >
            {chip.trim()}
          </button>
        ))}
      </div>
      <textarea
        value={reference}
        onChange={(e) => onChange({ ...value, reference: e.target.value.slice(0, REFERENCE_MAX) })}
        placeholder='Ej. "rejas marrones, frente a bodega azul"'
        maxLength={REFERENCE_MAX}
        rows={2}
        className={`${fieldClass} resize-none ${tooShort ? 'border-primary' : ''}`}
      />
      <p className="text-[10px] text-muted-light text-right">{reference.length}/{REFERENCE_MAX} · sin teléfonos</p>
    </div>
  );
}
