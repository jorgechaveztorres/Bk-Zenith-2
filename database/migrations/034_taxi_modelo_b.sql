-- =====================================================================
-- ZÉNITH — Migración 034: tarifa de lanzamiento del TAXI (Modelo B) y dinámico del taxi apagado.
-- Decisión del dueño (14-12-2026): solo S/ 2.00 por km, sin banderazo ni cobro
-- por minuto, y S/ 5.00 como mínimo de la carrera (piso, no se suma).
-- Ejemplos: Moche a la Plaza de Armas, 8.14 km = S/ 16.28; 2 km = S/ 5.00.
-- Solo cambia claves taxi_*. El delivery (moto) no usa ninguna de estas claves.
-- El techo taxi_max (S/ 120) y la comisión taxi_commission (10%) no cambian.
-- Seguro de ejecutar más de una vez.
-- =====================================================================
INSERT INTO app_settings (setting_key, setting_value, description) VALUES
  ('taxi_fare_base', '0.00', 'TAXI: banderazo en soles (Modelo B: sin banderazo)'),
  ('taxi_price_km',  '2.00', 'TAXI: soles por km recorrido (Modelo B)'),
  ('taxi_price_min', '0.00', 'TAXI: soles por minuto de viaje (Modelo B: sin cobro por minuto)'),
  ('taxi_min',       '5.00', 'TAXI: mínimo por carrera en soles (Modelo B: piso, no se suma)')
ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), description = VALUES(description);

-- Multiplicador dinámico del TAXI apagado en el lanzamiento (decisión del dueño, 15-12-2026).
-- 0 = el taxi cobra siempre x1.00; 1 = vuelve a cobrar el dinámico. El DELIVERY no usa esta clave.
INSERT INTO app_settings (setting_key, setting_value, description) VALUES
  ('taxi_dynamic_enabled', '0', 'TAXI: 1 = cobra el multiplicador dinámico; 0 = no lo cobra, solo lo anota')
ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), description = VALUES(description);

-- Multiplicador que habría aplicado la demanda en cada viaje TAXI, sin cobrarlo (datos para la etapa 2).
-- NULL en delivery y comida, y en viajes creados antes de esta migración.
ALTER TABLE rides
  ADD COLUMN IF NOT EXISTS shadow_multiplier DECIMAL(4,2) NULL AFTER multiplier;
