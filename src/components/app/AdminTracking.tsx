/**
 * ZÉNITH — Panel admin: seguimiento GPS en vivo de todos los conductores conectados
 * (tabla drivers_online). Se refresca sola cada 15 s mientras la pestaña está abierta.
 */
import React, { useCallback, useEffect, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, CircleMarker, Tooltip } from 'react-leaflet';
import { RefreshCw, Navigation } from 'lucide-react';
import { AdminApi } from '../../api/endpoints';
import { errorMessage } from '../../api/http';
import type { ApiLiveDriver } from '../../api/types';
import { Card, ErrorText, GhostButton } from './ui';
import { TRUJILLO } from './ZenithMap';

const REFRESH_MS = 15_000;
const STALE_MS = 10 * 60 * 1000; // mismo umbral que MAX_DRIVER_STALE_MS del servidor

export default function AdminTracking() {
  const [drivers, setDrivers] = useState<ApiLiveDriver[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setDrivers(await AdminApi.liveDrivers());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  const fresh = drivers.filter((d) => Date.now() - new Date(d.lastActive).getTime() < STALE_MS);
  const center = fresh[0] ? [fresh[0].lat, fresh[0].lng] as [number, number] : [TRUJILLO.lat, TRUJILLO.lng] as [number, number];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs uppercase font-bold text-muted-light flex items-center gap-1.5">
          <Navigation size={14} />{fresh.length} conectado{fresh.length === 1 ? '' : 's'}
        </p>
        <GhostButton onClick={load} busy={loading} className="!py-1.5 !px-3 !text-xs"><RefreshCw size={14} />Actualizar</GhostButton>
      </div>

      <ErrorText text={error} />

      <div className="rounded-zn-lg overflow-hidden border border-outline" style={{ height: 320 }}>
        <MapContainer center={center} zoom={13} style={{ height: '100%', width: '100%' }} attributionControl>
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            maxZoom={19}
          />
          {fresh.map((d) => (
            <CircleMarker
              key={d.driverId}
              center={[d.lat, d.lng]}
              radius={8}
              pathOptions={{ color: '#fff', weight: 2, fillColor: d.status === 'BUSY' ? '#B8860B' : '#0E4A36', fillOpacity: 1 }}
            >
              <Tooltip direction="top" offset={[0, -8]}>
                {d.fullName} · {d.status === 'BUSY' ? 'Ocupado' : 'Disponible'}
                {d.speedKmh != null ? ` · ${Math.round(d.speedKmh)} km/h` : ''}
              </Tooltip>
            </CircleMarker>
          ))}
        </MapContainer>
      </div>

      {fresh.length === 0 && !loading ? (
        <Card><p className="text-sm text-muted-light text-center">No hay conductores conectados ahora mismo.</p></Card>
      ) : (
        <div className="space-y-2">
          {fresh.map((d) => (
            <div key={d.driverId}>
            <Card className="!gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-sm truncate">{d.fullName}</p>
                <span className={`text-[9px] uppercase rounded-zn-sm px-2 py-1 shrink-0 ${d.status === 'BUSY' ? 'text-[#B8860B] border border-[#B8860B]/40' : 'text-primary border border-primary/40'}`}>
                  {d.status === 'BUSY' ? 'Ocupado' : 'Disponible'}
                </span>
              </div>
              {d.phone && <p className="text-xs text-muted-light">{d.phone}</p>}
              {d.currentRideId && <p className="text-[10px] text-muted-light">Pedido {d.currentRideId}</p>}
              {d.city && <p className="text-[10px] text-muted-light">{d.city}</p>}
            </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
