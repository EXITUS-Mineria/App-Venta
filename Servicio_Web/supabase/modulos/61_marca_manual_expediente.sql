-- ============================================================
-- 61 · Marca manual de expediente por crédito / integrante (aplicada como app_venta_61_marca_manual_expediente)
-- Si el crédito no está en la base de expedientes, el analista revisa por fuera y marca
-- «Tiene expediente» / «No tiene» / «Según base» (null). Queda quién y cuándo marcó.
-- Tabla cd_validacion_marcas (id_propuesta, vreference) · RPC cd_marcar_expediente(p_id, p_refs[], p_tiene, p_comentario)
-- y cd_validacion_marcas_de(p_id). Sólo el analista asignado o el gerente de Control documental marcan, y sólo EN CONTROL DOCUMENTAL.
-- ============================================================
create table if not exists public.cd_validacion_marcas (
    id_propuesta text not null,
    vreference text not null,
    vgroupid text,
    tiene boolean,
    comentario text,
    marcado_por text,
    marcado_en timestamptz not null default now(),
    primary key (id_propuesta, vreference)
);
alter table public.cd_validacion_marcas enable row level security;
-- (definiciones de cd_marcar_expediente y cd_validacion_marcas_de: ver migración aplicada en Supabase)
