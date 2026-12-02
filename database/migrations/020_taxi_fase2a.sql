-- ZÉNITH — FASE 2A (TAXI): viajes programados + checklist documental obligatorio.
-- No crea motores nuevos: los viajes programados usan la MISMA tabla rides + el
-- MISMO ciclo de despacho/ofertas ya existente (dispatch.service.ts). Esta migración
-- solo agrega lo necesario para programar su creación y para el checklist TAXI.

-- 1) scheduled_rides (ya existía en schema.sql, nunca se usó): se completa para TAXI V1.
ALTER TABLE scheduled_rides
  ADD COLUMN order_type VARCHAR(10) NOT NULL DEFAULT 'TAXI' AFTER passenger_id,
  ADD COLUMN ride_id VARCHAR(64) NULL AFTER status,
  ADD COLUMN assign_attempted_at DATETIME(3) NULL AFTER ride_id,
  ADD COLUMN notified_no_driver_at DATETIME(3) NULL AFTER assign_attempted_at,
  MODIFY COLUMN status ENUM('pending','active','cancelled','no_driver') NOT NULL DEFAULT 'pending',
  ADD CONSTRAINT fk_sched_ride FOREIGN KEY (ride_id) REFERENCES rides(id) ON DELETE SET NULL,
  ADD INDEX ix_sched_passenger_active (passenger_id, status),
  ADD INDEX ix_sched_assign_window (status, scheduled_at);

-- `price` ya existente se usa como el precio MÁXIMO mostrado al reservar (ver
-- comentario en scheduled-taxi.service.ts): el cobro real al confirmar nunca lo supera.

-- 2) Checklist documental obligatorio para habilitar TAXI (no reemplaza ni toca
--    el flujo de documentos de MOTO en driver_profiles/driver-documents.service.ts).
CREATE TABLE IF NOT EXISTS driver_taxi_checklist (
  user_id                      VARCHAR(64)  NOT NULL,
  dni_number                   VARCHAR(20)  NULL,
  dni_photo_path                VARCHAR(255) NULL,
  license_category             VARCHAR(10)  NULL, -- A-IIa, A-IIb, A-IIIa, A-IIIb, A-IIIc (A-I no habilita TAXI)
  soat_expiry                  DATE         NULL,
  soat_photo_path              VARCHAR(255) NULL,
  technical_review_expiry      DATE         NULL,
  technical_review_photo_path  VARCHAR(255) NULL,
  tuc_number                   VARCHAR(30)  NULL,
  tuc_photo_path               VARCHAR(255) NULL,
  vehicle_front_photo_path     VARCHAR(255) NULL,
  vehicle_side_photo_path      VARCHAR(255) NULL,
  vehicle_plate_photo_path     VARCHAR(255) NULL,
  face_photo_path              VARCHAR(255) NULL,
  submitted_at                 DATETIME(3)  NULL,
  updated_at                   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id),
  CONSTRAINT fk_taxi_checklist_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
