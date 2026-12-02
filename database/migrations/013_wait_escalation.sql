-- =====================================================================
-- ZÉNITH — Migración 013: espera del cliente en el punto de recojo (10 min) + escalamiento
-- Seguro de ejecutar más de una vez (IF NOT EXISTS).
--
-- El temporizador en sí NO necesita columna nueva: `rides.pickup_arrived_at` ya se
-- graba al llegar al recojo (transición a WAITING_FOR_OTP, ride.service.ts, sin tocar).
-- Esta tabla solo registra el escalamiento a soporte cuando se cumplen los 10 min.
-- UNIQUE(ride_id): como máximo un escalamiento por pedido (nunca se duplica).
-- =====================================================================

CREATE TABLE IF NOT EXISTS wait_escalations (
  id              VARCHAR(64)   NOT NULL,
  ride_id         VARCHAR(64)   NOT NULL,
  status          ENUM('PENDING','RESOLVED') NOT NULL DEFAULT 'PENDING',
  resolution_note VARCHAR(500)  NULL,
  resolved_by     VARCHAR(64)   NULL,
  resolved_at     DATETIME(3)   NULL,
  created_at      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY ux_wait_esc_ride (ride_id),
  KEY ix_wait_esc_status (status, created_at),
  CONSTRAINT fk_wait_esc_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('013_wait_escalation');
