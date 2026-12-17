-- ============================================================
-- 60 · Índices para la base final (layout_propuesta)
-- layout_propuesta busca cada crédito por "vReference" en BASE_JYP / BASE_GRUPAL.
-- BASE_JYP no tenía índice y el de BASE_GRUPAL empieza por "vGroupId", así que cada búsqueda
-- recorría la tabla completa: una venta grande (p. ej. VTA-0317, ~3,200 créditos) agotaba el statement timeout.
-- ============================================================
create index if not exists base_jyp_vreference on public."BASE_JYP" ("vReference");
create index if not exists base_grupal_vreference on public."BASE_GRUPAL" ("vReference");
analyze public."BASE_JYP";
analyze public."BASE_GRUPAL";
