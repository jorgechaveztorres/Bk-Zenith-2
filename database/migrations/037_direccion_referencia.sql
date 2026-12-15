-- ZÉNITH — Dirección con detalle (Mz/Lt/piso), referencia visual y precisión del punto.
-- Fase 1 del buscador de direcciones (15-dic-2026).
--   *_detail:     lo que escribe el cliente y el buscador no guarda (Mz B Lt 12, piso 2, dpto 3).
--   *_reference:  cómo reconocer el lugar (rejas marrones, frente a bodega azul).
--                 Obligatoria cuando el punto es dudoso. Solo la ve el motorizado asignado
--                 mientras el pedido está activo.
--   *_precision:  EXACT (número de casa o lugar con nombre), APPROX (calle o zona sin número),
--                 MANUAL (tocó el mapa o usó el GPS). NULL en pedidos viejos o apps sin actualizar.
-- Seguro de ejecutar más de una vez.
ALTER TABLE rides
  ADD COLUMN IF NOT EXISTS origin_detail         VARCHAR(80)  NULL AFTER origin_place_id,
  ADD COLUMN IF NOT EXISTS origin_reference      VARCHAR(160) NULL AFTER origin_detail,
  ADD COLUMN IF NOT EXISTS origin_precision      ENUM('EXACT','APPROX','MANUAL') NULL AFTER origin_reference,
  ADD COLUMN IF NOT EXISTS destination_detail    VARCHAR(80)  NULL AFTER destination_place_id,
  ADD COLUMN IF NOT EXISTS destination_reference VARCHAR(160) NULL AFTER destination_detail,
  ADD COLUMN IF NOT EXISTS destination_precision ENUM('EXACT','APPROX','MANUAL') NULL AFTER destination_reference;

INSERT IGNORE INTO schema_migrations (version) VALUES ('037_direccion_referencia');
