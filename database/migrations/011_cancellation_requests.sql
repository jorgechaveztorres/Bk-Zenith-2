-- =====================================================================
-- ZÉNITH — Migración 011: solicitudes de cancelación post-recojo
-- Seguro de ejecutar más de una vez (IF NOT EXISTS).
--
-- Después del recojo (IN_PROGRESS) ninguna de las partes puede cancelar
-- directamente (ver server/services/ride.service.ts: cancelRide ya lo
-- bloquea). Esta tabla registra la solicitud de revisión que soporte
-- resuelve a través del panel admin existente.
-- =====================================================================

CREATE TABLE IF NOT EXISTS cancellation_requests (
  id              VARCHAR(64)   NOT NULL,
  ride_id         VARCHAR(64)   NOT NULL,
  requested_by    VARCHAR(64)   NOT NULL,
  requester_role  ENUM('SOLICITANTE','MOTORIZADO') NOT NULL,
  reason          VARCHAR(500)  NULL,
  status          ENUM('PENDING','RESOLVED_CONTINUE','RESOLVED_CANCELLED','RESOLVED_OTHER') NOT NULL DEFAULT 'PENDING',
  resolution_note VARCHAR(500)  NULL,
  resolved_by     VARCHAR(64)   NULL,
  resolved_at     DATETIME(3)   NULL,
  created_at      DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_cxreq_ride (ride_id, status),
  KEY ix_cxreq_status (status, created_at),
  CONSTRAINT fk_cxreq_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
  CONSTRAINT fk_cxreq_requester FOREIGN KEY (requested_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('011_cancellation_requests');
