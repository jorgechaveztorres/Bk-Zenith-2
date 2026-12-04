-- PROPINAS + REPUTACIÓN DEL CLIENTE
-- Propina directa (efectivo/Yape directo al motorizado) o en custodia (pagada por app,
-- ZÉNITH la retiene y se la deposita al motorizado el lunes). Ambas dan puntos igual.
-- Niveles: Cliente Bueno (0-99) -> Cliente Estrella (100-299) -> Cliente Solidario (300+).
-- Al cruzar 300 puntos por primera vez, se otorga 1 viaje gratis (free_ride_credits).

ALTER TABLE users
  ADD COLUMN tip_points        INT NOT NULL DEFAULT 0,
  ADD COLUMN tip_level         ENUM('BUENO','ESTRELLA','SOLIDARIO') NOT NULL DEFAULT 'BUENO',
  ADD COLUMN free_ride_credits INT NOT NULL DEFAULT 0;

ALTER TABLE wallets
  ADD COLUMN tip_custody_pending DECIMAL(12,2) NOT NULL DEFAULT 0.00;

ALTER TABLE wallet_movements
  MODIFY COLUMN type ENUM('deposit','ride_earning','fee','cash_compensation','topup_yape',
    'platform_commission','penalty','adjustment',
    'tip_direct','tip_custody_pending','tip_custody_payout') NOT NULL;

CREATE TABLE IF NOT EXISTS tips (
  id            VARCHAR(64)   NOT NULL,
  ride_id       VARCHAR(64)   NOT NULL,
  passenger_id  VARCHAR(64)   NOT NULL,
  driver_id     VARCHAR(64)   NOT NULL,
  amount        DECIMAL(8,2)  NOT NULL,
  custody       ENUM('DIRECT','CUSTODY') NOT NULL,
  points        INT           NOT NULL,
  thanked       TINYINT(1)    NOT NULL DEFAULT 0,
  thanked_at    DATETIME(3)   NULL,
  created_at    DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_tip_ride (ride_id),
  KEY ix_tip_passenger (passenger_id, created_at),
  KEY ix_tip_driver (driver_id, created_at),
  CONSTRAINT fk_tip_ride FOREIGN KEY (ride_id) REFERENCES rides(id),
  CONSTRAINT fk_tip_passenger FOREIGN KEY (passenger_id) REFERENCES users(id),
  CONSTRAINT fk_tip_driver FOREIGN KEY (driver_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Historial de beneficios canjeados por el cliente (viaje gratis, etc).
CREATE TABLE IF NOT EXISTS tip_benefits_redeemed (
  id            VARCHAR(64)   NOT NULL,
  user_id       VARCHAR(64)   NOT NULL,
  benefit_type  ENUM('FREE_RIDE') NOT NULL,
  ride_id       VARCHAR(64)   NULL,
  redeemed_at   DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_tbr_user (user_id, redeemed_at),
  CONSTRAINT fk_tbr_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
