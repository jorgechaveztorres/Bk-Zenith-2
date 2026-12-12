-- =====================================================================
-- ZÉNITH — Migración 033: protección de la cuenta ante muchas claves equivocadas.
-- Cuenta las claves equivocadas seguidas de cada usuario (desde cualquier IP) y,
-- al llegar al límite, bloquea el ingreso con clave por unos minutos. Recuperar
-- la clave por WhatsApp o correo quita el bloqueo. Seguro de ejecutar más de una vez.
-- =====================================================================
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS failed_logins       INT          NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_failed_login_at DATETIME(3) NULL,
  ADD COLUMN IF NOT EXISTS login_locked_until  DATETIME(3)  NULL;
