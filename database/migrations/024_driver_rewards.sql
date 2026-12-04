-- 024_driver_rewards.sql
-- Sistema de recompensas en escalera para motorizados y taxistas (ZÉNITH).
-- Puntos se ganan trabajando (viajes, calificaciones, propinas, Ruta ZÉNITH,
-- racha semanal sin cancelar) y se canjean en orden estricto por premios
-- físicos. Al completar el nivel 6 el ciclo se reinicia a cero.

ALTER TABLE driver_profiles
  ADD COLUMN reward_points              INT          NOT NULL DEFAULT 0      AFTER rating,
  ADD COLUMN reward_cycle               INT          NOT NULL DEFAULT 1      AFTER reward_points,
  ADD COLUMN reward_next_level          TINYINT      NOT NULL DEFAULT 1      AFTER reward_cycle,
  ADD COLUMN reward_last_week_processed DATE         NULL                    AFTER reward_next_level;

-- Log de auditoría append-only de cada suma/resta de puntos (mismo patrón que wallet_movements).
CREATE TABLE IF NOT EXISTS driver_reward_points_log (
  id           VARCHAR(64)   NOT NULL,
  driver_id    VARCHAR(64)   NOT NULL,
  delta        INT           NOT NULL,
  reason       ENUM('RIDE_COMPLETED','FIVE_STAR','TIP_RECEIVED','ZENITH_ROUTE_4_STOPS','WEEKLY_NO_CANCEL','DRIVER_CANCELLATION') NOT NULL,
  ride_id      VARCHAR(64)   NULL,
  route_id     VARCHAR(64)   NULL,
  points_after INT           NOT NULL,
  cycle_after  INT           NOT NULL,
  created_at   DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_reward_log_driver (driver_id, created_at),
  CONSTRAINT fk_reward_log_driver FOREIGN KEY (driver_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Canjes de la escalera: uno por (driver, ciclo, nivel) como máximo.
CREATE TABLE IF NOT EXISTS driver_reward_redemptions (
  id                VARCHAR(64)   NOT NULL,
  driver_id         VARCHAR(64)   NOT NULL,
  cycle             INT           NOT NULL,
  level             TINYINT       NOT NULL,
  reward_name       VARCHAR(120)  NOT NULL,
  points_at_redeem  INT           NOT NULL,
  status            ENUM('PENDING','DELIVERED') NOT NULL DEFAULT 'PENDING',
  redeemed_at       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  delivered_at      DATETIME(3)   NULL,
  delivered_by      VARCHAR(64)   NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_reward_redemption (driver_id, cycle, level),
  KEY ix_reward_redemptions_status (status, redeemed_at),
  CONSTRAINT fk_reward_redemption_driver FOREIGN KEY (driver_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
