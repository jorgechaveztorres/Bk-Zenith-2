-- =====================================================================
-- ZÉNITH — Migración 028: SOS del pasajero en TAXI (Fase 2 del parche de
-- cancelación/SOS). Solo agrega columnas/tabla; no toca DELIVERY (Fase 4).
-- Seguro de ejecutar más de una vez (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS).
-- =====================================================================

-- Nuevo estado terminal: el viaje termina ANTES de llegar al destino, por
-- emergencia del pasajero o porque el conductor no aceptó regresar por algo
-- olvidado. Se cobra tarifa prorrateada (no CANCELLED, que no cobra nada;
-- no COMPLETED, que implica que llegó al destino).
ALTER TABLE rides
  MODIFY COLUMN status ENUM('REQUESTED','SEARCHING_DRIVER','DRIVER_ASSIGNED','DRIVER_ARRIVING',
    'WAITING_FOR_OTP','IN_PROGRESS','ENDED_EARLY','COMPLETED','CANCELLED','EXPIRED')
    NOT NULL DEFAULT 'REQUESTED';

ALTER TABLE rides
  ADD COLUMN IF NOT EXISTS end_reason VARCHAR(40) NULL AFTER status,
  ADD COLUMN IF NOT EXISTS paused_at DATETIME(3) NULL AFTER end_reason,
  ADD COLUMN IF NOT EXISTS paused_reason VARCHAR(40) NULL AFTER paused_at,
  ADD COLUMN IF NOT EXISTS forgot_item_status ENUM('NONE','PENDING_DRIVER','ACCEPTED','DECLINED') NOT NULL DEFAULT 'NONE' AFTER paused_reason,
  ADD COLUMN IF NOT EXISTS extra_stop_fee DECIMAL(8,2) NOT NULL DEFAULT 0.00 AFTER forgot_item_status;

-- Contacto de emergencia (solo lo guarda; no existe proxy de enmascaramiento,
-- ver nota de RideChatSos.tsx).
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS emergency_contact_phone VARCHAR(20) NULL;

-- "Puntos de conducta" del motorizado (distinto de reward_points, que es
-- moneda de fidelización): arranca en 100, baja -20 por cada reporte
-- confirmado de "me pidió cancelar". A la 2da vez, restricción 48h
-- (reutiliza el mismo suspended_until que ya filtra dispatch.service.ts).
ALTER TABLE driver_profiles
  ADD COLUMN IF NOT EXISTS conduct_points INT NOT NULL DEFAULT 100;

-- Log inmutable de reportes "me pidió cancelar" (un registro por reporte,
-- nunca se edita ni se borra; el conteo se deriva con COUNT(*)).
CREATE TABLE IF NOT EXISTS driver_pressured_cancel_reports (
  id           VARCHAR(64)  NOT NULL,
  driver_id    VARCHAR(64)  NOT NULL,
  ride_id      VARCHAR(64)  NULL,
  reported_by  VARCHAR(64)  NOT NULL,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_dpcr_driver (driver_id, created_at),
  CONSTRAINT fk_dpcr_driver FOREIGN KEY (driver_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_dpcr_ride   FOREIGN KEY (ride_id)   REFERENCES rides(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('028_taxi_sos_passenger');
