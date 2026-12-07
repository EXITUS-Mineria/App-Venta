-- ============================================================
-- PROPUESTAS POR CRÉDITO (para validaciones)
--  Registro permanente de cada crédito / grupo que ha estado en una propuesta, venga de donde venga:
--    · 'web'     propuestas del sistema (propuesta_detalle), con su estatus vivo (EN REVISIÓN, APROBADA, LIBERADA…)
--    · 'app_v9'  apartados de la app de escritorio (archivos Apartados/), importados una vez
--    · 'funnel'  créditos de las ventas del Funnel (ventas_historico_creditos), con el estatus de la venta
--  Además cartera_jyp y cartera_grupal tienen la columna `propuestas` (jsonb): la lista de propuestas en que ha
--  estado cada crédito (en Grupal también las del grupo). Se llena sola al cargar una base nueva (las tablas se
--  reconstruyen con truncate, así que el dato vive en credito_propuestas y la columna se vuelve a armar) y cuando
--  entra o cambia una propuesta.
--  Consulta: propuestas_de_creditos(p_refs text[]) → por vReference o vGroupId.
-- Requiere 11, 31 (funnel), 40 (histórico), 50 (control documental). Idempotente.
-- ============================================================
create table if not exists public.credito_propuestas (
    id           bigserial primary key,
    origen       text not null check (origen in ('web', 'app_v9', 'funnel')),
    id_propuesta text not null,
    tipo         text,
    vreference   text not null,
    vgroupid     text,
    fecha        timestamptz,
    vendedor     text,
    comprador    text,
    estatus      text,
    capital      numeric,
    registrado   timestamptz not null default now(),
    unique (origen, id_propuesta, vreference)
);
create index if not exists credito_propuestas_ref_idx on public.credito_propuestas (vreference);
create index if not exists credito_propuestas_grupo_idx on public.credito_propuestas (vgroupid) where vgroupid is not null;
alter table public.credito_propuestas enable row level security;
revoke all on public.credito_propuestas from anon, authenticated;

alter table public.cartera_jyp add column if not exists propuestas jsonb;
alter table public.cartera_grupal add column if not exists propuestas jsonb;

-- ---------- armar la columna `propuestas` en la cartera ----------
create or replace function public._cp_json(p_origen text, p_id text, p_fecha timestamptz, p_vendedor text, p_comprador text, p_estatus text)
returns jsonb language sql immutable as $$
    select jsonb_strip_nulls(jsonb_build_object('id', p_id, 'origen', p_origen, 'fecha', to_char(p_fecha at time zone 'America/Mexico_City', 'YYYY-MM-DD'),
        'vendedor', p_vendedor, 'comprador', p_comprador, 'estatus', p_estatus))
$$;

-- p_refs / p_grupos = sólo esos créditos o grupos; ambos null = toda la cartera
create or replace function public.refrescar_propuestas_cartera(p_refs text[] default null, p_grupos text[] default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare n_j integer; n_g integer; todo boolean := p_refs is null and p_grupos is null;
begin
    with x as (
        select cp.vreference, jsonb_agg(public._cp_json(cp.origen, cp.id_propuesta, cp.fecha, cp.vendedor, cp.comprador, cp.estatus)
                                        order by cp.fecha nulls last, cp.id_propuesta) arr
          from public.credito_propuestas cp
         where todo or cp.vreference = any (p_refs)
         group by cp.vreference)
    update public.cartera_jyp j set propuestas = x.arr
      from x where j.vreference = x.vreference and j.propuestas is distinct from x.arr;
    get diagnostics n_j = row_count;

    -- Grupal: lo del crédito y lo del grupo completo (una propuesta cuenta una vez)
    with g as (
        select g.id, (select jsonb_agg(public._cp_json(u.origen, u.id_propuesta, u.fecha, u.vendedor, u.comprador, u.estatus)
                                       order by u.fecha nulls last, u.id_propuesta)
                        from (select distinct on (cp.origen, cp.id_propuesta) cp.*
                                from public.credito_propuestas cp
                               where cp.vreference = g.vreference or (cp.vgroupid = g.vgroupid and cp.vgroupid is not null)
                               order by cp.origen, cp.id_propuesta) u) arr
          from public.cartera_grupal g
         where todo or g.vreference = any (p_refs) or g.vgroupid = any (p_grupos)
            or g.vgroupid in (select cp.vgroupid from public.credito_propuestas cp where cp.vreference = any (p_refs)))
    update public.cartera_grupal c set propuestas = g.arr
      from g where c.id = g.id and c.propuestas is distinct from g.arr;
    get diagnostics n_g = row_count;
    return jsonb_build_object('jyp', n_j, 'grupal', n_g);
end $$;
revoke all on function public.refrescar_propuestas_cartera(text[], text[]) from public, anon, authenticated;

-- Base nueva (truncate + insert): se vuelve a armar la columna para todo lo cargado
create or replace function public._tg_propuestas_al_cargar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    perform public.refrescar_propuestas_cartera();
    return null;
end $$;
drop trigger if exists propuestas_al_cargar on public.cartera_jyp;
create trigger propuestas_al_cargar after insert on public.cartera_jyp for each statement execute function public._tg_propuestas_al_cargar();
drop trigger if exists propuestas_al_cargar on public.cartera_grupal;
create trigger propuestas_al_cargar after insert on public.cartera_grupal for each statement execute function public._tg_propuestas_al_cargar();

-- Cambios en el registro → sólo los créditos/grupos tocados
create or replace function public._tg_cp_refrescar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    perform public.refrescar_propuestas_cartera(
        (select array_agg(distinct vreference) from nuevas), (select array_agg(distinct vgroupid) from nuevas where vgroupid is not null));
    return null;
end $$;
drop trigger if exists cp_refrescar_ins on public.credito_propuestas;
create trigger cp_refrescar_ins after insert on public.credito_propuestas referencing new table as nuevas
    for each statement execute function public._tg_cp_refrescar();
drop trigger if exists cp_refrescar_upd on public.credito_propuestas;
create trigger cp_refrescar_upd after update on public.credito_propuestas referencing new table as nuevas
    for each statement execute function public._tg_cp_refrescar();

-- ---------- alimentar el registro ----------
-- web: al guardar las partidas de una propuesta
create or replace function public._tg_cp_desde_detalle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    insert into public.credito_propuestas (origen, id_propuesta, tipo, vreference, vgroupid, fecha, vendedor, comprador, estatus, capital)
    select 'web', d.id_propuesta, d.tipo_cartera, d.vreference, nullif(d.vgroupid, ''), p.fecha, p.usuario, p.comprador, p.estatus, d.npendingk
      from nuevas d join public.propuestas p using (id_propuesta)
     where nullif(trim(d.vreference), '') is not null
    on conflict (origen, id_propuesta, vreference) do nothing;
    return null;
end $$;
drop trigger if exists cp_desde_detalle on public.propuesta_detalle;
create trigger cp_desde_detalle after insert on public.propuesta_detalle referencing new table as nuevas
    for each statement execute function public._tg_cp_desde_detalle();

-- web: el estatus y el comprador siguen a la propuesta
create or replace function public._tg_cp_estatus_propuesta() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.estatus is distinct from old.estatus or new.comprador is distinct from old.comprador then
        update public.credito_propuestas set estatus = new.estatus, comprador = new.comprador
         where origen = 'web' and id_propuesta = new.id_propuesta
           and (estatus is distinct from new.estatus or comprador is distinct from new.comprador);
    end if;
    return null;
end $$;
drop trigger if exists cp_estatus_propuesta on public.propuestas;
create trigger cp_estatus_propuesta after update on public.propuestas for each row execute function public._tg_cp_estatus_propuesta();

-- funnel: créditos de una venta (histórico) y su estatus
create or replace function public._tg_cp_desde_historico() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    insert into public.credito_propuestas (origen, id_propuesta, tipo, vreference, vgroupid, fecha, vendedor, comprador, estatus, capital)
    select distinct on (h.folio, h.vreference) 'funnel', h.folio, h.tipo, h.vreference, nullif(h.vgroupid, ''),
           coalesce(f.fecha_venta, f.fecha_propuesta)::timestamptz, f.vendedor, f.comprador, f.estatus_venta, h.npendingk
      from nuevas h left join public.funnel_ventas f using (folio)
     where nullif(trim(h.vreference), '') is not null
     order by h.folio, h.vreference
    on conflict (origen, id_propuesta, vreference) do nothing;
    return null;
end $$;
drop trigger if exists cp_desde_historico on public.ventas_historico_creditos;
create trigger cp_desde_historico after insert on public.ventas_historico_creditos referencing new table as nuevas
    for each statement execute function public._tg_cp_desde_historico();

create or replace function public._tg_cp_estatus_funnel() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.estatus_venta is distinct from old.estatus_venta or new.comprador is distinct from old.comprador
       or new.vendedor is distinct from old.vendedor or new.fecha_venta is distinct from old.fecha_venta then
        update public.credito_propuestas set estatus = new.estatus_venta, comprador = new.comprador, vendedor = new.vendedor,
               fecha = coalesce(new.fecha_venta, new.fecha_propuesta, fecha::date)::timestamptz
         where origen = 'funnel' and id_propuesta = new.folio;
    end if;
    return null;
end $$;
drop trigger if exists cp_estatus_funnel on public.funnel_ventas;
create trigger cp_estatus_funnel after update on public.funnel_ventas for each row execute function public._tg_cp_estatus_funnel();

-- ---------- consulta para validaciones ----------
create or replace function public.propuestas_de_creditos(p_refs text[])
returns table (buscado text, origen text, id_propuesta text, tipo text, vreference text, vgroupid text, fecha timestamptz,
               vendedor text, comprador text, estatus text, capital numeric)
language plpgsql stable security definer set search_path = public as $$
begin
    if not public.tiene_rol(array['auxiliar', 'control_doc']) then raise exception 'Sin permiso' using errcode = '42501'; end if;
    return query
        select b.x, cp.origen, cp.id_propuesta, cp.tipo, cp.vreference, cp.vgroupid, cp.fecha, cp.vendedor, cp.comprador, cp.estatus, cp.capital
          from unnest(p_refs) b(x)
          join public.credito_propuestas cp on cp.vreference = trim(b.x) or cp.vgroupid = trim(b.x)
         order by b.x, cp.fecha nulls last, cp.id_propuesta;
end $$;
revoke all on function public.propuestas_de_creditos(text[]) from public, anon;
grant execute on function public.propuestas_de_creditos(text[]) to authenticated;

-- ---------- carga inicial ----------
insert into public.credito_propuestas (origen, id_propuesta, tipo, vreference, vgroupid, fecha, vendedor, comprador, estatus, capital)
select 'web', d.id_propuesta, d.tipo_cartera, d.vreference, nullif(d.vgroupid, ''), p.fecha, p.usuario, p.comprador, p.estatus, d.npendingk
  from public.propuesta_detalle d join public.propuestas p using (id_propuesta)
 where nullif(trim(d.vreference), '') is not null
on conflict do nothing;

notify pgrst, 'reload schema';

-- ---------- grupos sin vReference (ventas del Funnel cargadas sólo por grupo) ----------
-- clave = vReference, o 'G:<vGroupId>' cuando la partida es el grupo completo
alter table public.credito_propuestas alter column vreference drop not null;
alter table public.credito_propuestas add column if not exists clave text generated always as (coalesce(nullif(trim(vreference), ''), 'G:' || vgroupid)) stored;
alter table public.credito_propuestas drop constraint if exists credito_propuestas_origen_id_propuesta_vreference_key;
create unique index if not exists credito_propuestas_clave_uq on public.credito_propuestas (origen, id_propuesta, clave);

create or replace function public._tg_cp_desde_detalle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    insert into public.credito_propuestas (origen, id_propuesta, tipo, vreference, vgroupid, fecha, vendedor, comprador, estatus, capital)
    select 'web', d.id_propuesta, d.tipo_cartera, nullif(trim(d.vreference), ''), nullif(trim(d.vgroupid), ''), p.fecha, p.usuario, p.comprador, p.estatus, d.npendingk
      from nuevas d join public.propuestas p using (id_propuesta)
     where coalesce(nullif(trim(d.vreference), ''), nullif(trim(d.vgroupid), '')) is not null
    on conflict (origen, id_propuesta, clave) do nothing;
    return null;
end $$;

create or replace function public._tg_cp_desde_historico() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    insert into public.credito_propuestas (origen, id_propuesta, tipo, vreference, vgroupid, fecha, vendedor, comprador, estatus, capital)
    select distinct on (h.folio, coalesce(nullif(trim(h.vreference), ''), 'G:' || trim(h.vgroupid))) 'funnel', h.folio, h.tipo,
           nullif(trim(h.vreference), ''), nullif(trim(h.vgroupid), ''),
           coalesce(f.fecha_venta, f.fecha_propuesta)::timestamptz, f.vendedor, f.comprador, f.estatus_venta, h.npendingk
      from nuevas h left join public.funnel_ventas f using (folio)
     where coalesce(nullif(trim(h.vreference), ''), nullif(trim(h.vgroupid), '')) is not null
     order by h.folio, coalesce(nullif(trim(h.vreference), ''), 'G:' || trim(h.vgroupid))
    on conflict (origen, id_propuesta, clave) do nothing;
    return null;
end $$;

create or replace function public.propuestas_de_creditos(p_refs text[])
returns table (buscado text, origen text, id_propuesta text, tipo text, vreference text, vgroupid text, fecha timestamptz,
               vendedor text, comprador text, estatus text, capital numeric)
language plpgsql stable security definer set search_path = public as $$
begin
    if not public.tiene_rol(array['auxiliar', 'control_doc']) then raise exception 'Sin permiso' using errcode = '42501'; end if;
    return query
        select b.x, cp.origen, cp.id_propuesta, cp.tipo, cp.vreference, cp.vgroupid, cp.fecha, cp.vendedor, cp.comprador, cp.estatus, cp.capital
          from unnest(p_refs) b(x)
          join public.credito_propuestas cp on cp.vreference = trim(b.x) or cp.vgroupid = trim(b.x)
                                           or cp.vgroupid in (select g.vgroupid from public.cartera_grupal g where g.vreference = trim(b.x))
         order by b.x, cp.fecha nulls last, cp.id_propuesta;
end $$;

insert into public.credito_propuestas (origen, id_propuesta, tipo, vreference, vgroupid, fecha, vendedor, comprador, estatus, capital)
select distinct on (h.folio, coalesce(nullif(trim(h.vreference), ''), 'G:' || trim(h.vgroupid))) 'funnel', h.folio, h.tipo,
       nullif(trim(h.vreference), ''), nullif(trim(h.vgroupid), ''),
       coalesce(f.fecha_venta, f.fecha_propuesta)::timestamptz, f.vendedor, f.comprador, f.estatus_venta, h.npendingk
  from public.ventas_historico_creditos h left join public.funnel_ventas f using (folio)
 where coalesce(nullif(trim(h.vreference), ''), nullif(trim(h.vgroupid), '')) is not null
 order by h.folio, coalesce(nullif(trim(h.vreference), ''), 'G:' || trim(h.vgroupid))
on conflict (origen, id_propuesta, clave) do nothing;
-- Los apartados de la app de escritorio (origen 'app_v9', 2,765 partidas de 64 propuestas) se importaron el 2026-12-07.
notify pgrst, 'reload schema';
