-- 025_driver_rewards_milestones.sql
-- Corrección de diseño del sistema de recompensas (024): el conductor ya NO
-- trabaja por ciclos que se reinician. Son 6 hitos fijos, cada uno canjeable
-- UNA SOLA VEZ para siempre; los puntos se acumulan sin vencer y nunca se
-- descuentan al canjear (solo se marca el premio como reclamado).

ALTER TABLE driver_profiles
  DROP COLUMN reward_cycle,
  DROP COLUMN reward_next_level;

ALTER TABLE driver_reward_redemptions
  DROP INDEX uq_reward_redemption,
  DROP COLUMN cycle,
  ADD UNIQUE KEY uq_reward_redemption (driver_id, level);

ALTER TABLE driver_reward_points_log
  DROP COLUMN cycle_after;
