-- ZÉNITH — Parche 1.5 (Fase 1 TAXI, sin pasar a Fase 2)
-- Quita el default 'MOTO' de driver_profiles.vehicle_category: un conductor nuevo
-- queda SIN categoría (NULL) y por lo tanto fuera de despacho (MOTO y TAXI) hasta
-- que elija Moto/Auto en "Mis documentos" y un admin lo apruebe. No se tocan los
-- valores ya existentes (los conductores ya aprobados conservan su categoría).
ALTER TABLE driver_profiles
  MODIFY COLUMN vehicle_category ENUM('MOTO', 'AUTO') NULL DEFAULT NULL;
