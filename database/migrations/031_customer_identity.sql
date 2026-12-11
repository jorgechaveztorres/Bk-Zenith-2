-- =====================================================================
-- ZÉNITH — Migración 031: identidad verificada de cliente y motorizado.
--
-- Regla: las dos partes están verificadas. Sin verificación no hay pedido.
--   - Registro con DNI (columna users.dni, única, que ya existía) + celular
--     verificado por código de WhatsApp + clave. Correo opcional.
--   - Fotos de verificación privadas (solo las ve el admin).
--   - Lista negra de DNI y celular (bloqueo definitivo por cancelaciones).
--   - Registro de TODAS las cancelaciones (quién, cuándo, por qué).
-- No modifica migraciones anteriores. Seguro de ejecutar más de una vez.
-- =====================================================================

-- 1) Usuarios: el correo pasa a ser opcional; estado de la verificación de identidad.
ALTER TABLE users MODIFY email VARCHAR(190) NULL;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS phone_verified            TINYINT(1)   NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS phone_verified_at         DATETIME(3)  NULL,
  ADD COLUMN IF NOT EXISTS identity_status           ENUM('INCOMPLETE','SUBMITTED','APPROVED','REJECTED') NOT NULL DEFAULT 'INCOMPLETE',
  ADD COLUMN IF NOT EXISTS identity_submitted_at     DATETIME(3)  NULL,
  ADD COLUMN IF NOT EXISTS identity_reviewed_by      VARCHAR(64)  NULL,
  ADD COLUMN IF NOT EXISTS identity_reviewed_at      DATETIME(3)  NULL,
  ADD COLUMN IF NOT EXISTS identity_rejection_reason VARCHAR(255) NULL;

-- 2) Códigos por WhatsApp. Se guarda el HASH del código, nunca el código en claro.
CREATE TABLE IF NOT EXISTS whatsapp_otps (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  phone       VARCHAR(20)  NOT NULL,
  purpose     ENUM('REGISTER','RESET_PASSWORD','VERIFY_PHONE') NOT NULL,
  code_hash   CHAR(64)     NOT NULL,
  expires_at  DATETIME(3)  NOT NULL,
  attempts    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  used_at     DATETIME(3)  NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_wa_otp_phone (phone, purpose, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bloqueo de 1 hora tras 3 intentos fallidos o demasiados reenvíos.
CREATE TABLE IF NOT EXISTS whatsapp_otp_locks (
  phone         VARCHAR(20)  NOT NULL,
  locked_until  DATETIME(3)  NOT NULL,
  reason        ENUM('ATTEMPTS','RESENDS') NOT NULL,
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3) Fotos de verificación (privadas: solo admin). Una foto vigente por tipo.
--    Cliente: DNI_FRONT + SELFIE_DNI. Motorizado: además DNI_BACK + PLATE.
CREATE TABLE IF NOT EXISTS identity_documents (
  user_id      VARCHAR(64)  NOT NULL,
  kind         ENUM('DNI_FRONT','DNI_BACK','SELFIE_DNI','PLATE') NOT NULL,
  file_path    VARCHAR(255) NOT NULL,
  uploaded_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id, kind),
  CONSTRAINT fk_identity_docs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4) Lista negra: DNI y celular de cuentas con bloqueo definitivo. No pueden volver a registrarse.
CREATE TABLE IF NOT EXISTS identity_blacklist (
  kind            ENUM('DNI','PHONE') NOT NULL,
  value           VARCHAR(20)  NOT NULL,
  reason          VARCHAR(255) NOT NULL,
  source_user_id  VARCHAR(64)  NULL,
  created_by      VARCHAR(64)  NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (kind, value)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5) Registro de TODAS las cancelaciones (con o sin penalidad): quién, cuándo, por qué.
CREATE TABLE IF NOT EXISTS cancellation_events (
  id             VARCHAR(64)   NOT NULL,
  ride_id        VARCHAR(64)   NOT NULL,
  user_id        VARCHAR(64)   NOT NULL,
  actor_role     ENUM('SOLICITANTE','MOTORIZADO') NOT NULL,
  status_before  VARCHAR(30)   NOT NULL,
  reason         VARCHAR(255)  NULL,
  fee            DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  created_at     DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_cancel_events_user (user_id, actor_role, created_at),
  KEY ix_cancel_events_ride (ride_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6) El cliente ve la placa del motorizado (no su teléfono).
ALTER TABLE rides
  ADD COLUMN IF NOT EXISTS driver_plate VARCHAR(15) NULL AFTER driver_phone;

-- 7) Reglas configurables desde Ajustes (valores pedidos por el dueño).
INSERT IGNORE INTO app_settings (setting_key, setting_value, description) VALUES
  ('client_cancel_alert_per_day',     '2', 'Cancelaciones del cliente en un día que muestran la alerta'),
  ('client_cancel_block_per_day',     '3', 'Cancelaciones del cliente en un día que lo bloquean 24 h'),
  ('client_cancel_ban_per_week',      '5', 'Cancelaciones del cliente en 7 días que lo bloquean para siempre (DNI y celular a lista negra)'),
  ('driver_cancel_alert_per_day',     '2', 'Cancelaciones de pedidos ya aceptados por el motorizado en un día que generan alerta');
