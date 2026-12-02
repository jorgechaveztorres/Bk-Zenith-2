-- =====================================================================
-- ZÉNITH — Migración 015: cambio de destino durante un pedido activo,
-- con aceptación explícita de ambas partes y escalamiento si alguna
-- rechaza. Conserva el destino original en la misma fila (auditable).
-- =====================================================================

CREATE TABLE IF NOT EXISTS destination_change_requests (
  id                            VARCHAR(64)  NOT NULL,
  ride_id                       VARCHAR(64)  NOT NULL,
  requested_by                  VARCHAR(64)  NOT NULL,
  requester_role                ENUM('SOLICITANTE','MOTORIZADO') NOT NULL,
  original_destination_address  VARCHAR(255) NOT NULL,
  original_destination_lat      DECIMAL(10,7) NOT NULL,
  original_destination_lng      DECIMAL(10,7) NOT NULL,
  new_destination_address       VARCHAR(255) NOT NULL,
  new_destination_lat           DECIMAL(10,7) NOT NULL,
  new_destination_lng           DECIMAL(10,7) NOT NULL,
  new_distance_km                DECIMAL(8,3)  NULL,
  new_price                      DECIMAL(12,2) NULL,
  passenger_accepted            TINYINT(1)   NULL,
  driver_accepted                TINYINT(1)   NULL,
  status                         ENUM('PENDING','APPLIED','REJECTED_ESCALATED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  resolved_by                    VARCHAR(64)  NULL,
  resolution_note                VARCHAR(500) NULL,
  resolved_at                     DATETIME(3)  NULL,
  created_at                     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_dcr_ride (ride_id, status),
  CONSTRAINT fk_dcr_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('015_destination_change');
