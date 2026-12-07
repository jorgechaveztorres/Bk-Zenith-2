-- =====================================================================
-- ZÉNITH — Migración 029: SOS del CONDUCTOR en TAXI (Fase 3 del parche de
-- cancelación/SOS). Espejo de la Fase 2 (028) pero del lado motorizado.
-- Seguro de ejecutar más de una vez (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS).
-- =====================================================================

-- Avería/trasbordo: el viaje vuelve a SEARCHING_DRIVER para reasignarlo a otro
-- motorizado SIN que el pasajero pierda su pedido (misma tarifa total acordada).
-- transfer_base_km guarda cuántos km del viaje ORIGINAL ya se recorrieron antes
-- del trasbordo, para que el prorrateo de un fin anticipado posterior (otra
-- avería, o una emergencia) siga sumando sobre el trayecto completo y no solo
-- sobre lo que falta. transfer_leg1_fare es lo ya cobrado/pagado al primer
-- motorizado (no se le deja en 0 aunque el viaje termine sin trasbordo).
ALTER TABLE rides
  ADD COLUMN IF NOT EXISTS transfer_base_km        DECIMAL(8,3)  NOT NULL DEFAULT 0.000 AFTER extra_stop_fee,
  ADD COLUMN IF NOT EXISTS transfer_leg1_driver_id  VARCHAR(64)   NULL AFTER transfer_base_km,
  ADD COLUMN IF NOT EXISTS transfer_leg1_fare        DECIMAL(8,2)  NOT NULL DEFAULT 0.00 AFTER transfer_leg1_driver_id;

-- Log inmutable de reportes "pasajero no quiere pagar". El monto es la tarifa
-- prorrateada hasta el punto donde el conductor cerró el viaje (misma fórmula
-- que "Tengo una emergencia" del pasajero), y queda como deuda del PASAJERO
-- (users.pending_debt / pending_debt_reason, columnas que ya existían en el
-- esquema base pero nadie las usaba todavía) — no afecta al conductor, que
-- cobra su parte igual.
CREATE TABLE IF NOT EXISTS driver_payment_refusal_reports (
  id            VARCHAR(64)  NOT NULL,
  driver_id     VARCHAR(64)  NOT NULL,
  passenger_id  VARCHAR(64)  NOT NULL,
  ride_id       VARCHAR(64)  NULL,
  amount        DECIMAL(10,2) NOT NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_dprr_driver (driver_id, created_at),
  KEY ix_dprr_passenger (passenger_id, created_at),
  CONSTRAINT fk_dprr_driver FOREIGN KEY (driver_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_dprr_passenger FOREIGN KEY (passenger_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_dprr_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('029_taxi_sos_driver');
