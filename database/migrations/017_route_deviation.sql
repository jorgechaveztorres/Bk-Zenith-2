-- =====================================================================
-- ZÉNITH — Migración 017: alerta de desvío de ruta durante IN_TRANSIT.
-- Solo explica/alerta a soporte; nunca sanciona ni cancela nada por sí sola
-- (no tiene ningún campo de penalidad, a propósito).
-- =====================================================================

CREATE TABLE IF NOT EXISTS route_deviation_alerts (
  id               VARCHAR(64)   NOT NULL,
  ride_id          VARCHAR(64)   NOT NULL,
  driver_id        VARCHAR(64)   NOT NULL,
  deviation_km     DECIMAL(8,3)  NOT NULL,
  lat              DECIMAL(10,7) NOT NULL,
  lng              DECIMAL(10,7) NOT NULL,
  status           ENUM('OPEN','ACKNOWLEDGED') NOT NULL DEFAULT 'OPEN',
  note             VARCHAR(500)  NULL,
  acknowledged_by  VARCHAR(64)   NULL,
  acknowledged_at  DATETIME(3)   NULL,
  created_at       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_rda_ride (ride_id, status),
  CONSTRAINT fk_rda_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('017_route_deviation');
