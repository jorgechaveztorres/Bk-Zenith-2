-- ZÉNITH — Historial de estados del viaje (taxi y delivery) y hora de cancelación.
-- Un registro por cada cambio de estado: de qué estado a cuál, cuándo y quién lo hizo
-- (rol + id interno). Sin nombres, teléfonos, direcciones ni ubicaciones GPS.
CREATE TABLE IF NOT EXISTS ride_status_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ride_id VARCHAR(64) NOT NULL,
  from_status VARCHAR(32) NULL,
  to_status VARCHAR(32) NOT NULL,
  actor_role VARCHAR(16) NOT NULL,
  actor_id VARCHAR(64) NULL,
  reason_code VARCHAR(40) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_rsh_ride (ride_id, id),
  KEY idx_rsh_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE rides ADD COLUMN IF NOT EXISTS cancelled_at DATETIME(3) NULL AFTER cancel_reason;
