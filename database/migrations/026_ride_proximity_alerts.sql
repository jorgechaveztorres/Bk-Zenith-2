-- =====================================================================
-- ZÉNITH — Migración 026: avisos de cercanía al cliente (1 km / 500 m / 100 m).
-- Antes el cliente no se enteraba de que el motorizado se iba acercando hasta
-- que llegaba del todo. Guardamos el umbral más chico ya avisado por tramo
-- (recojo/destino) para no repetir el mismo aviso en cada ping de GPS.
-- Seguro de ejecutar más de una vez (IF NOT EXISTS).
-- =====================================================================

ALTER TABLE rides
  ADD COLUMN IF NOT EXISTS pickup_proximity_notified_m      SMALLINT UNSIGNED NULL AFTER driver_lng,
  ADD COLUMN IF NOT EXISTS destination_proximity_notified_m SMALLINT UNSIGNED NULL AFTER pickup_proximity_notified_m;

INSERT IGNORE INTO schema_migrations (version) VALUES ('026_ride_proximity_alerts');
