-- RUTA ZÉNITH MULTIPUNTOS: 1 recojo + hasta 4 entregas, 1 motorizado, precio por fórmula fija.
-- Tabla aparte de `rides`: no toca el flujo normal de taxi/delivery/comida.

CREATE TABLE IF NOT EXISTS zenith_routes (
  id                  VARCHAR(64)   NOT NULL,
  requester_id        VARCHAR(64)   NOT NULL,
  driver_id           VARCHAR(64)   NULL,
  status              ENUM('SEARCHING_DRIVER','OFFERED','DRIVER_ASSIGNED','IN_PROGRESS','COMPLETED','CANCELLED','NO_DRIVER') NOT NULL DEFAULT 'SEARCHING_DRIVER',
  total_km            DECIMAL(8,3)  NOT NULL,
  stops_count         SMALLINT      NOT NULL,
  base_price          DECIMAL(12,2) NOT NULL,
  extra_km_price      DECIMAL(12,2) NOT NULL DEFAULT 0,
  extra_stops_price   DECIMAL(12,2) NOT NULL DEFAULT 0,
  wait_price          DECIMAL(12,2) NOT NULL DEFAULT 0,
  return_price        DECIMAL(12,2) NOT NULL DEFAULT 0,
  quoted_price        DECIMAL(12,2) NOT NULL,
  total_price         DECIMAL(12,2) NOT NULL,
  commission_rate     DECIMAL(5,4)  NOT NULL DEFAULT 0.10,
  driver_net          DECIMAL(12,2) NOT NULL,
  current_stop_seq    SMALLINT      NOT NULL DEFAULT 0,
  offered_driver_id   VARCHAR(64)   NULL,
  offer_expires_at    DATETIME(3)   NULL,
  rejected_driver_ids JSON          NULL,
  created_at          DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  started_at          DATETIME(3)   NULL,
  completed_at        DATETIME(3)   NULL,
  PRIMARY KEY (id),
  KEY ix_zr_requester (requester_id, created_at),
  KEY ix_zr_driver (driver_id, created_at),
  CONSTRAINT fk_zr_requester FOREIGN KEY (requester_id) REFERENCES users(id),
  CONSTRAINT fk_zr_driver    FOREIGN KEY (driver_id)    REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS zenith_route_stops (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  route_id            VARCHAR(64)   NOT NULL,
  seq_order           SMALLINT      NOT NULL,
  kind                ENUM('PICKUP','DROPOFF','RETURN') NOT NULL,
  address             VARCHAR(255)  NOT NULL,
  lat                 DECIMAL(10,7) NOT NULL,
  lng                 DECIMAL(10,7) NOT NULL,
  status              ENUM('PENDING','ARRIVED','WAITING','DELIVERED','NOT_DELIVERED') NOT NULL DEFAULT 'PENDING',
  wait_started_at     DATETIME(3)   NULL,
  wait_seconds        INT           NOT NULL DEFAULT 0,
  evidence_photo_path VARCHAR(255)  NULL,
  delivered_at        DATETIME(3)   NULL,
  PRIMARY KEY (id),
  KEY ix_zrs_route (route_id, seq_order),
  CONSTRAINT fk_zrs_route FOREIGN KEY (route_id) REFERENCES zenith_routes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
