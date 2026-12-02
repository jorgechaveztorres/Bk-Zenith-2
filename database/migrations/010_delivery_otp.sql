-- =====================================================================
-- ZÉNITH — Migración 010: PIN de entrega (distinto del PIN de recojo)
-- Seguro de ejecutar más de una vez (IF NOT EXISTS).
--
-- delivery_otp_hash y delivery_otp_verified ya existían en el esquema base
-- sin usarse. Faltaban las dos columnas necesarias para completar el
-- mecanismo con el mismo patrón que el PIN de recojo (otp_code/otp_attempts):
--   - delivery_otp_code: código en claro, solo para mostrárselo al cliente.
--   - delivery_otp_attempts: contador de intentos, independiente del de recojo.
-- =====================================================================

ALTER TABLE rides
  ADD COLUMN IF NOT EXISTS delivery_otp_code     CHAR(4)          NULL AFTER delivery_otp_hash,
  ADD COLUMN IF NOT EXISTS delivery_otp_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER delivery_otp_code;

INSERT IGNORE INTO schema_migrations (version) VALUES ('010_delivery_otp');
