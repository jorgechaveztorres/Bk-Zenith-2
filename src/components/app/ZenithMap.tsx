/**
 * Mapa gratis (OpenStreetMap + Leaflet). Sin claves ni cobro de Google.
 * Usa círculos en vez de íconos para no depender de imágenes del paquete.
 */
import React, { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, CircleMarker, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import type { LatLngTuple } from 'leaflet';
import type { GeoPoint } from '../../api/types';

export const TRUJILLO: GeoPoint = { lat: -8.1116, lng: -79.0287 };

interface Props {
  origin?: GeoPoint | null;
  destination?: GeoPoint | null;
  driver?: GeoPoint | null;
  onPick?: (p: GeoPoint) => void;
  height?: number;
  /** Geometría real de la vía (Mapbox Directions). Si no viene, se dibuja una línea recta de guía. */
  route?: [number, number][] | null;
}

const tuple = (p: GeoPoint): LatLngTuple => [p.lat, p.lng];

function ClickCatcher({ onPick }: { onPick?: (p: GeoPoint) => void }) {
  useMapEvents({
    click(e) {
      onPick?.({ lat: e.latlng.lat, lng: e.latlng.lng });
    },
  });
  return null;
}

/** Encuadra los puntos visibles cada vez que cambian. */
function FitPoints({ points }: { points: GeoPoint[] }) {
  const map = useMap();
  const latest = useRef(points);
  latest.current = points;
  const key = points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
  useEffect(() => {
    const pts = latest.current;
    if (pts.length === 0) return;
    if (pts.length === 1) map.setView(tuple(pts[0]), Math.max(map.getZoom(), 15));
    else map.fitBounds(pts.map(tuple), { padding: [40, 40], maxZoom: 16 });
  }, [key, map]);
  return null;
}

/**
 * Puntito del conductor que se DESLIZA hasta la nueva posición (~1s) en vez de
 * saltar de golpe. El salto es lo que hacía sentir "lento" al mapa aunque los
 * datos llegaran seguido; esto es puro efecto visual, sin tocar el GPS.
 */
function AnimatedDriverMarker({ to }: { to: GeoPoint }) {
  const [pos, setPos] = useState<GeoPoint>(to);
  const posRef = useRef(pos);
  posRef.current = pos;
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const from = posRef.current;
    const start = performance.now();
    const DURATION = 1000;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION);
      setPos({ lat: from.lat + (to.lat - from.lat) * t, lng: from.lng + (to.lng - from.lng) * t });
      if (t < 1) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [to.lat, to.lng]);

  return (
    <CircleMarker center={tuple(pos)} radius={8} pathOptions={{ color: '#fff', weight: 2, fillColor: '#1D5BBF', fillOpacity: 1 }}>
      <Tooltip direction="top" offset={[0, -8]}>Conductor</Tooltip>
    </CircleMarker>
  );
}

export default function ZenithMap({ origin, destination, driver, onPick, height = 260, route }: Props) {
  // El encuadre (zoom/centrado) solo depende de recojo/entrega: si entrara el conductor
  // aquí, el mapa se recentraría/rezoomearía en CADA actualización de GPS — justo el
  // salto brusco que se quiere evitar. El conductor se ve igual, solo no mueve la cámara.
  const points = [origin, destination].filter((p): p is GeoPoint => !!p);
  return (
    <div className="rounded-zn-lg overflow-hidden border border-outline" style={{ height }}>
      <MapContainer center={tuple(origin || TRUJILLO)} zoom={14} style={{ height: '100%', width: '100%' }} attributionControl>
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          maxZoom={19}
        />
        <ClickCatcher onPick={onPick} />
        <FitPoints points={points} />
        {route && route.length > 1 ? (
          <Polyline positions={route} pathOptions={{ color: '#0E4A36', weight: 5 }} />
        ) : origin && destination ? (
          <Polyline positions={[tuple(origin), tuple(destination)]} pathOptions={{ color: '#0E4A36', weight: 3, dashArray: '6 8' }} />
        ) : null}
        {origin && (
          <CircleMarker center={tuple(origin)} radius={9} pathOptions={{ color: '#000', weight: 2, fillColor: '#0E4A36', fillOpacity: 1 }}>
            <Tooltip direction="top" offset={[0, -8]}>Recojo</Tooltip>
          </CircleMarker>
        )}
        {destination && (
          <CircleMarker center={tuple(destination)} radius={9} pathOptions={{ color: '#000', weight: 2, fillColor: '#BA1A1A', fillOpacity: 1 }}>
            <Tooltip direction="top" offset={[0, -8]}>Entrega</Tooltip>
          </CircleMarker>
        )}
        {driver && <AnimatedDriverMarker to={driver} />}
      </MapContainer>
    </div>
  );
}
