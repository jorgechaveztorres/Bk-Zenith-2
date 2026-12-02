-- =====================================================================
-- ZÉNITH — Migración 012: soporte opera chat y SOS desde MySQL (panel admin existente)
-- Seguro de ejecutar más de una vez (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS).
--
-- chat_messages y emergency_events ya existían en el esquema pero nadie las usaba
-- (el chat/SOS de cara al usuario escribía a Firestore, y la app MySQL activa
-- -App.tsx dice "sin Firebase"- ni siquiera los monta). Esta migración solo agrega
-- las columnas que faltan para que soporte pueda clasificar y resolver, sin tocar
-- ni borrar nada existente.
-- =====================================================================

ALTER TABLE emergency_events
  ADD COLUMN IF NOT EXISTS emergency_type VARCHAR(30) NOT NULL DEFAULT 'OTRO' AFTER user_role,
  ADD COLUMN IF NOT EXISTS resolution_note VARCHAR(500) NULL AFTER resolved_by;

CREATE INDEX IF NOT EXISTS ix_emerg_user ON emergency_events (user_id, created_at);
CREATE INDEX IF NOT EXISTS ix_emerg_ride ON emergency_events (ride_id, created_at);

INSERT IGNORE INTO schema_migrations (version) VALUES ('012_support_chat_sos');
