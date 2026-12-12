-- =====================================================================
-- ZÉNITH — Migración 032: una cotización sirve para un solo pedido.
-- El servidor busca si la cotización ya se usó (rides.quote_id); este índice
-- hace que esa búsqueda sea instantánea. Seguro de ejecutar más de una vez.
-- =====================================================================
CREATE INDEX IF NOT EXISTS idx_rides_quote_id ON rides (quote_id);
