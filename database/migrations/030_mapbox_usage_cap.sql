-- =====================================================================
-- ZÉNITH — Migración 030: freno de gasto para las llamadas a Mapbox.
-- Motivo: ya hubo un gasto excesivo por un error de programación en otro
-- servicio externo; esta tabla + el ajuste de app_settings son el freno
-- de seguridad para que Geocoding (búsqueda/toque en mapa) y Directions
-- (ruta propia del conductor) nunca puedan llamar a Mapbox sin límite,
-- pase lo que pase en el código.
-- Seguro de ejecutar más de una vez (IF NOT EXISTS).
-- =====================================================================

CREATE TABLE IF NOT EXISTS api_usage_counters (
  provider    VARCHAR(40) NOT NULL,
  usage_day   DATE        NOT NULL,
  call_count  INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, usage_day)
);

-- Límites iniciales, conservadores a propósito. Se pueden subir o bajar
-- desde el panel de administración (Ajustes) sin tocar código ni
-- reiniciar el servidor. Si una llamada supera el límite del día, ese
-- servicio en particular deja de llamar a Mapbox hasta el día siguiente
-- (la app sigue funcionando: quedan Waze/Google Maps para navegar, y el
-- mapa simplemente no dibuja la ruta propia ese rato).
INSERT IGNORE INTO app_settings (setting_key, setting_value, description) VALUES
  ('mapbox_geocoding_daily_cap', '"2000"', 'Máximo de búsquedas/toques en mapa (Mapbox Geocoding) que ZÉNITH puede pedir por día. Freno de gasto.'),
  ('mapbox_directions_daily_cap', '"1500"', 'Máximo de cálculos de ruta propia (Mapbox Directions) que ZÉNITH puede pedir por día. Freno de gasto.');
