-- =====================================================================
-- ZÉNITH — Migración 027: cancelación del cliente con penalidad al motorizado
-- Seguro de ejecutar más de una vez (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS).
--
-- Antes: cancelar antes de IN_PROGRESS no costaba nada, aunque el motorizado ya
-- hubiera gastado gasolina/tiempo yendo al punto o esperando. Ahora, pasados los
-- primeros 30s de gracia, si ya hay un motorizado asignado, cancelar tiene costo
-- para el cliente y ese monto se acredita 100% al motorizado (wallets.compensation_balance,
-- wallet_movements.type='cash_compensation' — columnas que ya existían en el esquema
-- pero ningún servicio las usaba).
-- =====================================================================

ALTER TABLE rides
  ADD COLUMN IF NOT EXISTS cancellation_fee        DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER cancel_reason,
  ADD COLUMN IF NOT EXISTS cancellation_fee_reason  ENUM('GRACE','EN_ROUTE','ARRIVED','NO_SHOW') NULL AFTER cancellation_fee;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS cancel_count_today    SMALLINT NOT NULL DEFAULT 0 AFTER pending_debt_reason,
  ADD COLUMN IF NOT EXISTS last_cancel_date      DATE NULL AFTER cancel_count_today,
  ADD COLUMN IF NOT EXISTS passenger_reputation  ENUM('BUENO','REGULAR','TIRANO') NOT NULL DEFAULT 'BUENO' AFTER last_cancel_date,
  ADD COLUMN IF NOT EXISTS blocked_until         DATETIME(3) NULL AFTER passenger_reputation;

-- Historial de cancelaciones con costo (no cuentan las gratis de gracia). Base del
-- contador diario y de la reputación del cliente.
CREATE TABLE IF NOT EXISTS client_cancellation_log (
  id            VARCHAR(64)   NOT NULL,
  passenger_id  VARCHAR(64)   NOT NULL,
  ride_id       VARCHAR(64)   NOT NULL,
  fee           DECIMAL(10,2) NOT NULL,
  reason        ENUM('EN_ROUTE','ARRIVED','NO_SHOW') NOT NULL,
  created_at    DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_ccl_passenger (passenger_id, created_at),
  CONSTRAINT fk_ccl_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE CASCADE,
  CONSTRAINT fk_ccl_passenger FOREIGN KEY (passenger_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO app_settings (setting_key, setting_value, description) VALUES
  ('cancel_grace_seconds', '30',   'Segundos tras pedir en los que el cliente puede cancelar gratis'),
  ('cancel_fee_en_route',  '3.00', 'Penalidad al cliente si cancela con el motorizado ya en camino (100% para el motorizado)'),
  ('cancel_fee_arrived',   '5.00', 'Penalidad al cliente si cancela, o no sale, con el motorizado ya esperando en el punto'),
  ('no_show_wait_minutes', '5',    'Minutos de espera en el punto antes de que el motorizado pueda marcar "Cliente no salió"');

INSERT IGNORE INTO schema_migrations (version) VALUES ('027_client_cancellation_fees');
