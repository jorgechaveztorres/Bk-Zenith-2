-- ZÉNITH — Errores de la app en el celular (pasajero, conductor, admin).
-- Sin nombres, teléfonos, correos ni rutas: el servidor limpia el texto antes de guardar.
-- Se borran solos a los 30 días (ver client-error.service.ts).
CREATE TABLE IF NOT EXISTS client_errors (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fingerprint CHAR(40) NOT NULL,
  kind VARCHAR(24) NOT NULL,
  role VARCHAR(16) NULL,
  user_id VARCHAR(64) NULL,
  app_version VARCHAR(32) NULL,
  platform VARCHAR(16) NULL,
  screen VARCHAR(120) NULL,
  message VARCHAR(500) NOT NULL,
  stack TEXT NULL,
  PRIMARY KEY (id),
  KEY idx_client_errors_created (created_at),
  KEY idx_client_errors_fp (fingerprint, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
