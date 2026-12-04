/**
 * ZÉNITH — Panel admin: ajustes de la app (app_settings) editables sin phpMyAdmin.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Settings as SettingsIcon, Save } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiAppSetting } from '../../api/types';
import { Card, ErrorText, PrimaryButton } from './ui';

export default function AdminSettings() {
  const [settings, setSettings] = useState<ApiAppSetting[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await AdminApi.settings();
      setSettings(data);
      setDraft(Object.fromEntries(data.map((s) => [s.key, s.value])));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = (key: string) => {
    setBusyKey(key);
    setError('');
    AdminApi.updateSetting(key, draft[key] ?? '')
      .then(() => load())
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setBusyKey(null));
  };

  return (
    <div className="space-y-3">
      <p className="text-xs uppercase font-bold text-muted-light flex items-center gap-1.5"><SettingsIcon size={14} />Parámetros de negocio</p>
      <ErrorText text={error} />
      {loading ? (
        <p className="text-sm text-on-primary/70">Cargando…</p>
      ) : settings.length === 0 ? (
        <Card><p className="text-sm text-muted-light text-center">No hay ajustes guardados todavía.</p></Card>
      ) : (
        <div className="space-y-2">
          {settings.map((s) => (
            <div key={s.key}>
              <Card className="!gap-2">
                <p className="font-bold text-sm">{s.key}</p>
                {s.description && <p className="text-xs text-muted-light">{s.description}</p>}
                <div className="flex gap-2">
                  <input
                    className="flex-1 bg-surface-warm border border-outline-warm focus:border-primary rounded-zn-md px-3 py-2 text-sm outline-none text-on-surface-warm"
                    value={draft[s.key] ?? ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [s.key]: e.target.value }))}
                  />
                  <PrimaryButton busy={busyKey === s.key} onClick={() => save(s.key)} className="!px-3">
                    <Save size={14} />
                  </PrimaryButton>
                </div>
                <p className="text-[9px] text-muted-light">Actualizado: {new Date(s.updatedAt).toLocaleString('es-PE')}</p>
              </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
