/**
 * Mapa de ZÉNITH.
 *
 * - Si el servidor entrega la key pública de Google (GOOGLE_MAPS_BROWSER_KEY) y no se
 *   pasó el tope diario, se muestra el mapa de Google.
 * - Si no hay key, se pasó el tope o Google rechaza la key, vuelve solo al mapa
 *   gratis (OpenStreetMap + Leaflet), igual que antes.
 *
 * En los dos casos, si hay recojo y entrega y no viene una ruta ya calculada, se pide
 * la polilínea por calles al servidor (Google Routes, respaldo Mapbox). Si eso falla,
 * se dibuja la línea recta punteada de guía.
 */
import React, { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import { MapContainer, TileLayer, CircleMarker, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import type { LatLngTuple } from 'leaflet';
import {
  APIProvider,
  Map as GoogleMap,
  Marker as GoogleMarker,
  Polyline as GooglePolyline,
  useApiIsLoaded,
  useMap as useGoogleMap,
} from '@vis.gl/react-google-maps';
import type { GeoPoint } from '../../api/types';
import { GeoApi } from '../../api/endpoints';
import { setFreeMapActive } from '../../services/mapMode';

export const TRUJILLO: GeoPoint = { lat: -8.1116, lng: -79.0287 };

const GREEN = '#0E4A36';
const RED = '#BA1A1A';
const BLUE = '#1D5BBF';

interface Props {
  origin?: GeoPoint | null;
  destination?: GeoPoint | null;
  driver?: GeoPoint | null;
  onPick?: (p: GeoPoint) => void;
  height?: number;
  /** Geometría real de la vía ya calculada (navegación del conductor). Si no viene, el mapa la pide solo. */
  route?: [number, number][] | null;
}

interface ViewProps {
  origin?: GeoPoint | null;
  destination?: GeoPoint | null;
  driver?: GeoPoint | null;
  onPick?: (p: GeoPoint) => void;
  route: [number, number][] | null;
}

const tuple = (p: GeoPoint): LatLngTuple => [p.lat, p.lng];
const pointKey = (pts: GeoPoint[]) => pts.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');

/**
 * Posición que se DESLIZA hasta la nueva (~1s) en vez de saltar de golpe. El salto
 * es lo que hacía sentir "lento" al mapa aunque los datos llegaran seguido; esto es
 * puro efecto visual, sin tocar el GPS.
 */
function useAnimatedPoint(to: GeoPoint): GeoPoint {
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

  return pos;
}

// ---------------------------------------------------------------- Mapa gratis (Leaflet + OpenStreetMap)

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
  const key = pointKey(points);
  useEffect(() => {
    const pts = latest.current;
    if (pts.length === 0) return;
    if (pts.length === 1) map.setView(tuple(pts[0]), Math.max(map.getZoom(), 15));
    else map.fitBounds(pts.map(tuple), { padding: [40, 40], maxZoom: 16 });
  }, [key, map]);
  return null;
}

function AnimatedDriverMarker({ to }: { to: GeoPoint }) {
  const pos = useAnimatedPoint(to);
  return (
    <CircleMarker center={tuple(pos)} radius={8} pathOptions={{ color: '#fff', weight: 2, fillColor: BLUE, fillOpacity: 1 }}>
      <Tooltip direction="top" offset={[0, -8]}>Conductor</Tooltip>
    </CircleMarker>
  );
}

function LeafletView({ origin, destination, driver, onPick, route }: ViewProps) {
  // El encuadre (zoom/centrado) solo depende de recojo/entrega: si entrara el conductor
  // aquí, el mapa se recentraría/rezoomearía en CADA actualización de GPS — justo el
  // salto brusco que se quiere evitar. El conductor se ve igual, solo no mueve la cámara.
  const points = [origin, destination].filter((p): p is GeoPoint => !!p);
  return (
    <MapContainer center={tuple(origin || TRUJILLO)} zoom={14} style={{ height: '100%', width: '100%' }} attributionControl>
      <TileLayer
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        maxZoom={19}
      />
      <ClickCatcher onPick={onPick} />
      <FitPoints points={points} />
      {route && route.length > 1 ? (
        <Polyline positions={route} pathOptions={{ color: GREEN, weight: 5 }} />
      ) : origin && destination ? (
        <Polyline positions={[tuple(origin), tuple(destination)]} pathOptions={{ color: GREEN, weight: 3, dashArray: '6 8' }} />
      ) : null}
      {origin && (
        <CircleMarker center={tuple(origin)} radius={9} pathOptions={{ color: '#000', weight: 2, fillColor: GREEN, fillOpacity: 1 }}>
          <Tooltip direction="top" offset={[0, -8]}>Recojo</Tooltip>
        </CircleMarker>
      )}
      {destination && (
        <CircleMarker center={tuple(destination)} radius={9} pathOptions={{ color: '#000', weight: 2, fillColor: RED, fillOpacity: 1 }}>
          <Tooltip direction="top" offset={[0, -8]}>Entrega</Tooltip>
        </CircleMarker>
      )}
      {driver && <AnimatedDriverMarker to={driver} />}
    </MapContainer>
  );
}

// ---------------------------------------------------------------- Mapa de Google

const circleIcon = (fill: string, stroke: string, scale: number): google.maps.Symbol => ({
  path: google.maps.SymbolPath.CIRCLE,
  scale,
  fillColor: fill,
  fillOpacity: 1,
  strokeColor: stroke,
  strokeWeight: 2,
});

function GoogleFitPoints({ points }: { points: GeoPoint[] }) {
  const map = useGoogleMap();
  const latest = useRef(points);
  latest.current = points;
  const key = pointKey(points);
  useEffect(() => {
    const pts = latest.current;
    if (!map || pts.length === 0) return;
    if (pts.length === 1) {
      map.setCenter(pts[0]);
      map.setZoom(Math.max(map.getZoom() ?? 14, 15));
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    pts.forEach((p) => bounds.extend(p));
    map.fitBounds(bounds, 40);
    const once = map.addListener('idle', () => {
      if ((map.getZoom() ?? 0) > 16) map.setZoom(16);
      once.remove();
    });
  }, [key, map]);
  return null;
}

function GoogleDriverMarker({ to }: { to: GeoPoint }) {
  const pos = useAnimatedPoint(to);
  return <GoogleMarker position={pos} title="Conductor" icon={circleIcon(BLUE, '#FFFFFF', 8)} zIndex={3} />;
}

/** Marcadores y líneas: solo cuando el script de Google ya cargó (usan google.maps.*). */
function GoogleLayers({ origin, destination, driver, route }: Omit<ViewProps, 'onPick'>) {
  const loaded = useApiIsLoaded();
  if (!loaded) return null;
  const points = [origin, destination].filter((p): p is GeoPoint => !!p);
  return (
    <>
      <GoogleFitPoints points={points} />
      {route && route.length > 1 ? (
        <GooglePolyline
          path={route.map(([lat, lng]) => ({ lat, lng }))}
          strokeColor={GREEN}
          strokeWeight={5}
          strokeOpacity={0.9}
        />
      ) : origin && destination ? (
        <GooglePolyline
          path={[origin, destination]}
          strokeOpacity={0}
          icons={[{
            icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: GREEN, scale: 3 },
            offset: '0',
            repeat: '14px',
          }]}
        />
      ) : null}
      {origin && <GoogleMarker position={origin} title="Recojo" icon={circleIcon(GREEN, '#000000', 9)} zIndex={2} />}
      {destination && <GoogleMarker position={destination} title="Entrega" icon={circleIcon(RED, '#000000', 9)} zIndex={2} />}
      {driver && <GoogleDriverMarker to={driver} />}
    </>
  );
}

function GoogleView({ apiKey, onFail, ...props }: ViewProps & { apiKey: string; onFail: () => void }) {
  const { origin, onPick } = props;
  return (
    <APIProvider apiKey={apiKey} language="es" region="PE" onError={onFail}>
      <GoogleMap
        defaultCenter={origin || TRUJILLO}
        defaultZoom={14}
        gestureHandling="greedy"
        disableDefaultUI
        clickableIcons={false}
        style={{ height: '100%', width: '100%' }}
        onClick={(e) => {
          const ll = e.detail.latLng;
          if (ll) onPick?.({ lat: ll.lat, lng: ll.lng });
        }}
      >
        <GoogleLayers {...props} />
      </GoogleMap>
    </APIProvider>
  );
}

// ---------------------------------------------------------------- Selector

/** Una sola key por sesión de la app; si Google rechaza la key, no se vuelve a intentar. */
let googleRejected = false;

type MapMode = { kind: 'loading' } | { kind: 'google'; key: string } | { kind: 'free' };

function useMapMode(): [MapMode, () => void] {
  const [mode, setMode] = useState<MapMode>(googleRejected ? { kind: 'free' } : { kind: 'loading' });
  useEffect(() => {
    if (googleRejected) return;
    let alive = true;
    GeoApi.mapConfig()
      .then((cfg) => {
        if (!alive) return;
        setMode(cfg.googleMapsKey && !googleRejected ? { kind: 'google', key: cfg.googleMapsKey } : { kind: 'free' });
      })
      .catch(() => alive && setMode({ kind: 'free' }));
    return () => {
      alive = false;
    };
  }, []);

  const fail = () => {
    googleRejected = true;
    setMode({ kind: 'free' });
  };

  // Google llama a esta función global cuando la key es inválida o no tiene permiso.
  useEffect(() => {
    if (mode.kind !== 'google') return;
    const w = window as Window & { gm_authFailure?: () => void };
    w.gm_authFailure = fail;
    return () => {
      if (w.gm_authFailure === fail) delete w.gm_authFailure;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode.kind]);

  // El buscador de direcciones lee esto: con el mapa gratis, solo usa el buscador gratis.
  useEffect(() => {
    if (mode.kind === 'google') setFreeMapActive(false);
    else if (mode.kind === 'free') setFreeMapActive(true);
  }, [mode.kind]);

  return [mode, fail];
}

/** Pide la polilínea por calles cuando hay recojo y entrega (y no vino una ruta ya calculada). */
function useRoutePreview(origin?: GeoPoint | null, destination?: GeoPoint | null, enabled = true): [number, number][] | null {
  const [route, setRoute] = useState<[number, number][] | null>(null);
  const key = origin && destination ? pointKey([origin, destination]) : '';
  const latest = useRef({ origin, destination });
  latest.current = { origin, destination };

  useEffect(() => {
    setRoute(null);
    const { origin: o, destination: d } = latest.current;
    if (!enabled || !o || !d) return;
    let alive = true;
    const timer = setTimeout(() => {
      GeoApi.routePreview(o, d)
        .then((r) => alive && setRoute(r.geometry.length > 1 ? r.geometry : null))
        .catch(() => alive && setRoute(null));
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, enabled]);

  return route;
}

export default function ZenithMap({ origin, destination, driver, onPick, height = 260, route }: Props) {
  const [mode, fail] = useMapMode();
  const preview = useRoutePreview(origin, destination, !route);
  const view: ViewProps = { origin, destination, driver, onPick, route: route && route.length > 1 ? route : preview };

  return (
    <div className="rounded-zn-lg overflow-hidden border border-outline" style={{ height }}>
      {mode.kind === 'loading' ? (
        <div className="w-full h-full bg-surface-warm animate-pulse" aria-label="Cargando mapa" />
      ) : mode.kind === 'google' ? (
        <GoogleView apiKey={mode.key} onFail={fail} {...view} />
      ) : (
        <LeafletView {...view} />
      )}
    </div>
  );
}
