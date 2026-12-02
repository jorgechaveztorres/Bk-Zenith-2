-- =====================================================================
-- ZÉNITH — Migración 014: catálogo de incidencias/denuncias, historial de
-- seguridad, restricciones preventivas (máx. 48h) y derecho de respuesta.
-- Seguro de ejecutar más de una vez (IF NOT EXISTS).
--
-- Reutiliza lo ya existente y YA conectado al despacho (dispatch.service.ts
-- filtra motorizados por esto, sin tocar ese archivo):
--   driver_profiles.suspended_until  -> restricción temporal (expira sola)
--   driver_profiles.status='SUSPENDED' -> suspensión por falta grave confirmada
--   users.is_blocked                 -> expulsión definitiva
-- Estas tablas solo agregan el registro formal, la decisión humana y la
-- auditoría detrás de esos campos. Ninguna denuncia sanciona por sí sola:
-- toda restricción/suspensión nace de una decisión de un admin (decideIncident).
-- =====================================================================

CREATE TABLE IF NOT EXISTS driver_safety_incidents (
  id                   VARCHAR(64)   NOT NULL,
  driver_id            VARCHAR(64)   NOT NULL,
  ride_id              VARCHAR(64)   NULL,
  reported_by          VARCHAR(64)   NOT NULL,
  reporter_role        ENUM('SOLICITANTE','ADMIN','SYSTEM') NOT NULL,
  category             ENUM('CONDUCTA_INAPROPIADA','MANEJO_TEMERARIO','ALTERACION_PEDIDO','AGRESION','FRAUDE','OTRO') NOT NULL,
  description          VARCHAR(1000) NOT NULL,
  status               ENUM('PENDING','UNDER_REVIEW','CONFIRMED','DISMISSED','FALSE_REPORT') NOT NULL DEFAULT 'PENDING',
  driver_response      VARCHAR(1000) NULL,
  driver_responded_at  DATETIME(3)   NULL,
  decided_by           VARCHAR(64)   NULL,
  decided_at           DATETIME(3)   NULL,
  decision_note        VARCHAR(500)  NULL,
  created_at           DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_dsi_driver (driver_id, created_at),
  KEY ix_dsi_status (status),
  CONSTRAINT fk_dsi_driver FOREIGN KEY (driver_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_dsi_ride   FOREIGN KEY (ride_id)   REFERENCES rides(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS driver_restrictions (
  id                VARCHAR(64)   NOT NULL,
  driver_id         VARCHAR(64)   NOT NULL,
  incident_id       VARCHAR(64)   NULL,
  reason            VARCHAR(500)  NOT NULL,
  applied_by        VARCHAR(64)   NOT NULL,
  starts_at         DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ends_at           DATETIME(3)   NOT NULL,
  extended          TINYINT(1)    NOT NULL DEFAULT 0,
  extended_by       VARCHAR(64)   NULL,
  extension_reason  VARCHAR(500)  NULL,
  extended_at       DATETIME(3)   NULL,
  lifted_by         VARCHAR(64)   NULL,
  lifted_at         DATETIME(3)   NULL,
  created_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_dres_driver (driver_id, ends_at),
  CONSTRAINT fk_dres_driver   FOREIGN KEY (driver_id)   REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_dres_incident FOREIGN KEY (incident_id) REFERENCES driver_safety_incidents(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('014_driver_safety');
