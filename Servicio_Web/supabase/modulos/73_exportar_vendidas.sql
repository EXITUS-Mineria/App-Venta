-- ============================================================
-- EXPORTAR BASES DE VENTAS VENDIDAS (previas a la plataforma web y de ÁGORA)
--  ventas_historico_bases: "Base Completa Venta" de cada venta histórica, un renglón por crédito (JyP) o
--  integrante (Grupal), con TODAS las columnas del archivo en `datos` (incluye teléfonos y direcciones).
--  Sin acceso por API (RLS sin políticas, sin grants): sólo la leen los maestros (validador / admin) por las
--  funciones exportar_*. Carga única desde los Excel de SharePoint con _cargar_bases_folio (sólo postgres).
--  Para ventas de ÁGORA sin base histórica, las filas salen de propuesta_detalle.
--  Estado tomado de producción el 17-dic-2026 (se cargó antes de existir este archivo). Idempotente.
-- Requiere 00_nucleo.sql, 19_funnel.sql y la tabla propuesta_detalle.
-- ============================================================
create table if not exists public.ventas_historico_bases (
    id bigserial primary key,
    folio text not null,
    cartera text not null,
    referencia text,
    grupo text,
    datos jsonb not null default '{}',
    archivo text,
    cargado_en timestamptz not null default now(),
    unique (folio, cartera, referencia)
);
create index if not exists ventas_historico_bases_folio_idx on public.ventas_historico_bases (folio);
create index if not exists ventas_historico_bases_ref_idx on public.ventas_historico_bases (referencia);
alter table public.ventas_historico_bases enable row level security;
revoke all on public.ventas_historico_bases from anon, authenticated;

create or replace function public._cargar_bases_folio(p_folio text, p_filas jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
    delete from public.ventas_historico_bases where folio = p_folio;
    insert into public.ventas_historico_bases (folio, cartera, referencia, grupo, datos, archivo)
    select p_folio, x.cartera, x.referencia, nullif(x.grupo, ''), coalesce(x.datos, '{}'::jsonb), x.archivo
      from jsonb_to_recordset(p_filas) as x(cartera text, referencia text, grupo text, datos jsonb, archivo text)
    on conflict (folio, cartera, referencia) do nothing;
    get diagnostics n = row_count;
    return n;
end $$;
revoke all on function public._cargar_bases_folio(text, jsonb) from public, anon, authenticated;

create or replace function public.exportar_columnas()
returns table (cartera text, columnas text[])
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    if not public.es_admin() then raise exception 'Sólo maestros (validador o admin)' using errcode = '42501'; end if;
    return query select distinct on (c.cartera) c.cartera, c.columnas from public.cargas c order by c.cartera, c.cargado desc;
end $$;
revoke all on function public.exportar_columnas() from public, anon;
grant execute on function public.exportar_columnas() to authenticated;

create or replace function public.exportar_bases_vendidas(p_folios text[])
returns table (folio text, cartera text, referencia text, grupo text, datos jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    if not public.es_admin() then raise exception 'Sólo maestros (validador o admin)' using errcode = '42501'; end if;
    return query
    select * from (
        select b.folio, b.cartera, b.referencia, b.grupo, b.datos
          from public.ventas_historico_bases b
          join public.funnel_ventas f on f.folio = b.folio and f.estatus_venta = 'Vendida'
         where b.folio = any (p_folios)
        union all
        select f.folio, d.tipo_cartera, d.vreference, d.vgroupid, coalesce(d.datos, '{}'::jsonb)
          from public.funnel_ventas f
          join public.propuesta_detalle d on d.id_propuesta = f.id_propuesta
         where f.estatus_venta = 'Vendida' and f.folio = any (p_folios)
           and not exists (select 1 from public.ventas_historico_bases b where b.folio = f.folio)
    ) x
    order by x.folio, x.cartera, x.grupo nulls first, x.referencia;
end $$;
revoke all on function public.exportar_bases_vendidas(text[]) from public, anon;
grant execute on function public.exportar_bases_vendidas(text[]) to authenticated;

create or replace function public.exportar_ventas_vendidas_lista()
returns table (folio text, mes text, fecha_venta date, comprador text, vendedor text, cartera text,
               creditos bigint, capital numeric, monto_venta numeric, fuente text)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    if not public.es_admin() then raise exception 'Sólo maestros (validador o admin)' using errcode = '42501'; end if;
    return query
    with hb as (select b.folio, string_agg(distinct b.cartera, ' + ' order by b.cartera) cart, count(*) n
                  from public.ventas_historico_bases b group by b.folio),
         pw as (select f.folio, string_agg(distinct d.tipo_cartera, ' + ' order by d.tipo_cartera) cart, count(*) n
                  from public.funnel_ventas f join public.propuesta_detalle d on d.id_propuesta = f.id_propuesta
                 where f.estatus_venta = 'Vendida' group by f.folio)
    select f.folio, f.mes, f.fecha_venta, nullif(trim(f.comprador), ''), coalesce(nullif(trim(pv.nombre), ''), f.vendedor),
           coalesce(hb.cart, pw.cart, f.tipo), coalesce(hb.n, pw.n, 0)::bigint, f.capital, f.monto_venta,
           case when hb.folio is not null then 'Base histórica' when pw.folio is not null then 'ÁGORA' else 'Sin base' end
      from public.funnel_ventas f
      left join public.perfiles pv on pv.user_id = f.vendedor_user
      left join hb on hb.folio = f.folio
      left join pw on pw.folio = f.folio
     where f.estatus_venta = 'Vendida'
     order by f.folio;
end $$;
revoke all on function public.exportar_ventas_vendidas_lista() from public, anon;
grant execute on function public.exportar_ventas_vendidas_lista() to authenticated;
