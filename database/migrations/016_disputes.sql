-- =====================================================================
-- ZÉNITH — Migración 016: reclamaciones formales posteriores al servicio
-- y apelaciones en dos niveles (supervisor / administrador superior),
-- con plazo de 48h desde la notificación de cada decisión.
-- La "resolución económica" es solo una propuesta para soporte: nunca
-- mueve wallet ni comisiones por sí misma (eso lo sigue haciendo, aparte,
-- quien tenga acceso a wallet.service.ts si decide aplicarla).
-- =====================================================================

CREATE TABLE IF NOT EXISTS disputes (
  id                    VARCHAR(64)   NOT NULL,
  ride_id               VARCHAR(64)   NOT NULL,
  filed_by              VARCHAR(64)   NOT NULL,
  filer_role            ENUM('SOLICITANTE','MOTORIZADO') NOT NULL,
  category              ENUM('COBRO','SERVICIO','SEGURIDAD','PRODUCTO','OTRO') NOT NULL,
  description           VARCHAR(1500) NOT NULL,
  proposed_adjustment   DECIMAL(12,2) NULL,
  status                ENUM('OPEN','DECIDED','APPEALED_SUPERVISOR','APPEALED_ADMIN','CLOSED') NOT NULL DEFAULT 'OPEN',
  decision              VARCHAR(1000) NULL,
  decided_by            VARCHAR(64)   NULL,
  decided_at            DATETIME(3)   NULL,
  decision_notified_at  DATETIME(3)   NULL,
  created_at            DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_disp_ride (ride_id),
  KEY ix_disp_status (status),
  CONSTRAINT fk_disp_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dispute_appeals (
  id            VARCHAR(64)   NOT NULL,
  dispute_id    VARCHAR(64)   NOT NULL,
  level         ENUM('SUPERVISOR','ADMIN_SUPERIOR') NOT NULL,
  filed_by      VARCHAR(64)   NOT NULL,
  reason        VARCHAR(1000) NOT NULL,
  filed_within_deadline TINYINT(1) NOT NULL DEFAULT 1,
  status        ENUM('PENDING','DECIDED') NOT NULL DEFAULT 'PENDING',
  decision      VARCHAR(1000) NULL,
  decided_by    VARCHAR(64)   NULL,
  decided_at    DATETIME(3)   NULL,
  created_at    DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_dap_dispute (dispute_id),
  CONSTRAINT fk_dap_dispute FOREIGN KEY (dispute_id) REFERENCES disputes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('016_disputes');
