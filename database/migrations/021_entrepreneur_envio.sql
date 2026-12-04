-- ENVÍO EMPRENDEDOR: el emprendedor guarda su QR de cobro una vez; en cada envío de esa
-- modalidad, el motorizado muestra ESE QR (no el de ZÉNITH) al cliente final. ZÉNITH no
-- cobra ni custodia ese dinero, solo transporta y ayuda a cobrar.

CREATE TABLE IF NOT EXISTS entrepreneur_qr (
  user_id     VARCHAR(64)  NOT NULL,
  provider    ENUM('YAPE','PLIN') NOT NULL,
  qr_path     VARCHAR(255) NOT NULL,
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id),
  CONSTRAINT fk_entq_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE rides
  ADD COLUMN is_entrepreneur_delivery   TINYINT(1)   NOT NULL DEFAULT 0 AFTER order_type,
  ADD COLUMN entrepreneur_qr_path       VARCHAR(255) NULL,
  ADD COLUMN entrepreneur_qr_provider   VARCHAR(10)  NULL,
  ADD COLUMN entrepreneur_payment_status ENUM('pending','announced','confirmed') NULL,
  ADD COLUMN entrepreneur_announced_at  DATETIME(3)  NULL,
  ADD COLUMN entrepreneur_confirmed_at  DATETIME(3)  NULL;
