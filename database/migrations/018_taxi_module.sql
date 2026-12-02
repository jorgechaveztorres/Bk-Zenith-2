-- ZÉNITH — Módulo TAXI (Fase 1): nuevo order_type + categoría de vehículo controlada.
--
-- rides.order_type sigue siendo VARCHAR(10) (no es un ENUM en la base; la validación
-- de valores permitidos vive en TypeScript: server/services/ride.service.ts#OrderType).
-- 'TAXI' entra en los mismos 10 caracteres, así que no se altera el tipo de columna,
-- solo se documenta el valor nuevo y se agrega un índice para filtrarlo (panel admin).
CREATE INDEX IF NOT EXISTS ix_rides_order_type ON rides (order_type, created_at);

-- driver_profiles.vehicle_category era texto libre (nunca se usó como filtro).
-- Toda la flota actual es de motorizados: se normaliza primero el dato existente a
-- 'MOTO' (ningún conductor pierde elegibilidad para DELIVERY/FOOD) y luego se fija
-- el dominio a MOTO/AUTO para que el despacho pueda filtrar con garantías.
UPDATE driver_profiles
   SET vehicle_category = 'MOTO'
 WHERE vehicle_category IS NULL
    OR UPPER(vehicle_category) NOT IN ('MOTO', 'AUTO');

ALTER TABLE driver_profiles
  MODIFY COLUMN vehicle_category ENUM('MOTO', 'AUTO') NOT NULL DEFAULT 'MOTO';

-- El despacho filtra por (status, vehicle_category) en cada ciclo: índice compuesto
-- para no degradar runDispatchCycle() al sumar el filtro de flota.
CREATE INDEX IF NOT EXISTS ix_driver_status_category ON driver_profiles (status, vehicle_category);

-- Parámetros de tarifa TAXI (settings.service.ts es genérico: lee cualquier clave de
-- app_settings con getNumberSetting(key, fallback), así que basta con sembrar las filas
-- para que el precio TAXI se pueda ajustar sin tocar código).
-- taxi_commission se deja sembrada para uso futuro: wallet.service.ts sigue usando
-- platform_commission_rate para todos los order_type en esta fase (no se tocó wallet).
INSERT IGNORE INTO app_settings (setting_key, setting_value, description) VALUES
  ('taxi_fare_base',       '4.00',  'TAXI: banderazo/tarifa base en soles'),
  ('taxi_price_km',        '1.30',  'TAXI: soles por km recorrido'),
  ('taxi_price_min',       '0.20',  'TAXI: soles por minuto de viaje'),
  ('taxi_min',             '6.00',  'TAXI: tarifa mínima por viaje en soles'),
  ('taxi_max',             '120.00','TAXI: tarifa máxima (techo) por viaje en soles'),
  ('dispatch_max_km_taxi', '8',     'TAXI: distancia máxima (km en línea recta) del conductor al punto de recojo'),
  ('taxi_commission',      '0.10',  'TAXI: comisión de Zénith por viaje (sembrada; aún no conectada a wallet.service.ts)');
