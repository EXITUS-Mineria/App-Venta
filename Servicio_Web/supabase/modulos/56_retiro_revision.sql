-- ============================================================
-- RETIRO DESDE REVISIÓN
--  Permite excluir permanentemente créditos/grupos marcados por el validador y,
--  en la misma transacción, sustituirlos por créditos/grupos disponibles del mismo estado.
--  El matching automático/manual se hace en el sitio; esta función vuelve a validar
--  disponibilidad, ubicación, apartados y margen antes de mutar la propuesta.
-- Requiere 10, 12, 13, 15, 21, 42, 49, 50 y 54. Idempotente.
-- ============================================================

alter table public.exclusiones_credito drop constraint if exists exclusiones_credito_origen_check;
alter table public.exclusiones_credito add constraint exclusiones_credito_origen_check
    check (origen in ('promesa', 'pago', 'lista_negra', 'pago_md', 'retiro_revision'));

-- La exclusión creada desde Revisión no depende de la vigencia de promesas/pagos ni de interruptores.
create or replace function public._exclusiones_vigentes()
returns table (vreference text, etiqueta text)
language sql stable security definer set search_path = public as $$
    with hoy as (select (now() at time zone 'America/Mexico_City')::date d),
    x as (
        select e.vreference,
               case e.origen when 'retiro_revision' then coalesce(nullif(e.detalle, ''), 'Retirado desde revisión')
                             when 'lista_negra' then 'Lista negra' when 'pago_md' then 'Retirado por pago'
                             when 'pago' then 'Pago reciente' else 'Promesa de pago' end etiqueta,
               case e.origen when 'retiro_revision' then 0 when 'lista_negra' then 1
                             when 'pago_md' then 3 when 'pago' then 4 else 5 end prioridad
          from public.exclusiones_credito e, hoy
         where e.origen = 'retiro_revision'
            or (e.origen = 'lista_negra' and public._config_si('excluir_lista_negra'))
            or (e.origen = 'pago_md' and public._config_si('pagos_md_activo') and e.fecha >= public._corte_base())
            or (e.origen = 'pago' and public._config_si('excluir_pagos')
                and (e.fecha is null or e.fecha >= hoy.d - coalesce((public._config('dias_pago'))::text::int, 30)))
            or (e.origen = 'promesa' and public._config_si('excluir_promesas')
                and (e.fecha is null or e.fecha >= hoy.d - coalesce((public._config('dias_promesa'))::text::int, 15)))
        union all
        select h.vreference, 'Vendida anteriormente', 2 from public.ventas_historico_detalle h
         where h.vreference is not null and public._config_si('excluir_vendidos')
        union all
        select h.vreference, 'Vendida anteriormente', 2 from public.ventas_historico_creditos h
         where h.vreference is not null and public._config_si('excluir_vendidos')
    )
    select distinct on (x.vreference) x.vreference, x.etiqueta
      from x order by x.vreference, x.prioridad
$$;
revoke all on function public._exclusiones_vigentes() from public, anon, authenticated;

create or replace function public.revision_restitucion_candidatos(
    p_id text, p_refs text[] default '{}', p_grupos text[] default '{}')
returns table (tipo text, clave text, capital numeric, estado text, municipio text,
               integrantes bigint, municipio_coincide boolean)
language plpgsql stable security definer set search_path = public as $$
declare
    v_estatus text;
    v_capital_retirado numeric;
    v_estados text[];
begin
    perform public._exigir_rol(array['validador'], 'buscar restitución para retiro de revisión');
    p_refs := coalesce(p_refs, '{}');
    p_grupos := coalesce(p_grupos, '{}');
    select coalesce(array_agg(distinct x order by x), '{}') into p_refs
      from unnest(p_refs) as refs(x) where nullif(trim(x), '') is not null;
    select coalesce(array_agg(distinct x order by x), '{}') into p_grupos
      from unnest(p_grupos) as grupos(x) where nullif(trim(x), '') is not null;
    if cardinality(p_refs) + cardinality(p_grupos) = 0 then raise exception 'Selecciona partidas para retirar'; end if;

    select p.estatus into v_estatus from public.propuestas p where p.id_propuesta = p_id;
    if v_estatus is distinct from 'EN REVISIÓN' then raise exception 'La propuesta debe estar EN REVISIÓN'; end if;
    if exists (select 1 from unnest(p_refs) r where not exists (
        select 1 from public.propuesta_detalle d join public.apartados_activos a on a.clave = 'J:' || r and a.id_propuesta = d.id_propuesta
         where d.id_propuesta = p_id and d.tipo_cartera = 'JyP' and d.vreference = r))
       or exists (select 1 from unnest(p_grupos) g where not exists (
        select 1 from public.propuesta_detalle d join public.apartados_activos a on a.clave = 'G:' || g and a.id_propuesta = d.id_propuesta
         where d.id_propuesta = p_id and d.tipo_cartera = 'Grupal' and d.vgroupid = g)) then
        raise exception 'Una o más partidas ya no pertenecen a esta propuesta';
    end if;

    select coalesce(sum(d.npendingk), 0),
           array_agg(distinct coalesce(j.estado_n, g.estado_n)) filter (where coalesce(j.estado_n, g.estado_n) <> '')
      into v_capital_retirado, v_estados
      from public.propuesta_detalle d
      left join public.cartera_jyp j on d.tipo_cartera = 'JyP' and j.vreference = d.vreference
      left join public.cartera_grupal g on d.tipo_cartera = 'Grupal' and g.vgroupid = d.vgroupid and g.vreference = d.vreference
     where d.id_propuesta = p_id
       and ((d.tipo_cartera = 'JyP' and d.vreference = any (p_refs))
            or (d.tipo_cartera = 'Grupal' and d.vgroupid = any (p_grupos)));
    if coalesce(cardinality(v_estados), 0) = 0 then raise exception 'No se encontró el estado de las partidas seleccionadas'; end if;

    return query
    with excluidos as materialized (
        select e.vreference from public._exclusiones_vigentes() e
    ), nv as materialized (
        select x.vgroupid, count(*)::int n from public.grupal_no_vendibles x group by x.vgroupid
    ), ubicaciones as (
        select j.estado_n, j.municipio_n from public.propuesta_detalle d
        join public.cartera_jyp j on d.tipo_cartera = 'JyP' and j.vreference = d.vreference
        where d.id_propuesta = p_id and d.vreference = any (p_refs)
        union all
        select g.estado_n, g.municipio_n from public.propuesta_detalle d
        join public.cartera_grupal g on d.tipo_cartera = 'Grupal' and g.vgroupid = d.vgroupid and g.vreference = d.vreference
        where d.id_propuesta = p_id and d.vgroupid = any (p_grupos)
    ), grupos_estado as (
        select distinct g.vgroupid
          from public.cartera_grupal g
         where g.disponible and g.estado_n = any (v_estados)
    ), grupos as (
        select g.vgroupid, round(sum(g.npendingk), 2) capital, max(g.estado) estado, max(g.municipio) municipio,
               max(g.estado_n) estado_n, max(g.municipio_n) municipio_n, count(*) integrantes,
               max(g.integrantes_grupo) integrantes_grupo,
               bool_and(g.disponible) disponible,
               count(distinct g.estado_n) = 1 and count(distinct g.municipio_n) = 1 misma_zona,
               bool_or(e.vreference is not null) tiene_excluido
          from public.cartera_grupal g
          join grupos_estado ge on ge.vgroupid = g.vgroupid
          left join excluidos e on e.vreference = g.vreference
         group by g.vgroupid
        having bool_and(g.disponible)
           and count(distinct g.estado_n) = 1
           and count(distinct g.municipio_n) = 1
           and max(g.estado_n) = any (v_estados)
           and not bool_or(e.vreference is not null)
    ), opciones as (
        select 'JyP'::text tipo, j.vreference clave, round(j.npendingk, 2) capital, j.estado, j.municipio,
               1::bigint integrantes,
               exists (select 1 from ubicaciones u where u.estado_n = j.estado_n and u.municipio_n = j.municipio_n) municipio_coincide
          from public.cartera_jyp j
         where j.disponible and j.estado_n = any (v_estados)
           and not exists (select 1 from public.apartados_activos a where a.clave = 'J:' || j.vreference)
           and not exists (select 1 from public.bloqueados b where b.clave = 'J:' || j.vreference)
           and not exists (select 1 from excluidos e where e.vreference = j.vreference)
        union all
        select 'Grupal'::text, g.vgroupid, g.capital, g.estado, g.municipio, g.integrantes,
               exists (select 1 from ubicaciones u where u.estado_n = g.estado_n and u.municipio_n = g.municipio_n)
          from grupos g
          left join nv on nv.vgroupid = g.vgroupid
         where coalesce(nv.n, 0) + greatest(coalesce(g.integrantes_grupo, 0) - g.integrantes - coalesce(nv.n, 0), 0) = 0
           and not exists (select 1 from public.apartados_activos a where a.clave = 'G:' || g.vgroupid)
           and not exists (select 1 from public.bloqueados b where b.clave = 'G:' || g.vgroupid)
    )
    select o.tipo, o.clave, o.capital, o.estado, o.municipio, o.integrantes, o.municipio_coincide
      from opciones o
     order by o.municipio_coincide desc, abs(v_capital_retirado - o.capital), o.tipo, o.clave
     limit 500;
end $$;
revoke all on function public.revision_restitucion_candidatos(text, text[], text[]) from public, anon;
grant execute on function public.revision_restitucion_candidatos(text, text[], text[]) to authenticated;

create or replace function public.revision_retirar_partidas(
    p_id text, p_refs text[], p_grupos text[], p_motivo text,
    p_reemplazo_refs text[], p_reemplazo_grupos text[])
returns json
language plpgsql volatile security definer set search_path = public as $$
declare
    v_p public.propuestas;
    v_usuario text;
    v_etiqueta text;
    v_invalidos text;
    v_retiradas integer;
    v_reemplazos integer;
    v_quedan integer;
    v_capital_retirado numeric;
    v_capital_reemplazo numeric := 0;
    v_capital numeric;
    v_mora numeric;
    v_estados text[];
begin
    perform public._exigir_rol(array['validador'], 'retirar partidas de la base');
    p_refs := coalesce(p_refs, '{}');
    p_grupos := coalesce(p_grupos, '{}');
    p_reemplazo_refs := coalesce(p_reemplazo_refs, '{}');
    p_reemplazo_grupos := coalesce(p_reemplazo_grupos, '{}');
    select coalesce(array_agg(distinct x order by x), '{}') into p_refs
      from unnest(p_refs) as refs(x) where nullif(trim(x), '') is not null;
    select coalesce(array_agg(distinct x order by x), '{}') into p_grupos
      from unnest(p_grupos) as grupos(x) where nullif(trim(x), '') is not null;
    select coalesce(array_agg(distinct x order by x), '{}') into p_reemplazo_refs
      from unnest(p_reemplazo_refs) as refs(x) where nullif(trim(x), '') is not null;
    select coalesce(array_agg(distinct x order by x), '{}') into p_reemplazo_grupos
      from unnest(p_reemplazo_grupos) as grupos(x) where nullif(trim(x), '') is not null;

    if cardinality(p_refs) + cardinality(p_grupos) = 0 then raise exception 'Selecciona partidas para retirar'; end if;
    if p_motivo is null or p_motivo not in ('promesa', 'pago') then raise exception 'La marca de retiro no es válida'; end if;
    perform pg_advisory_xact_lock(7781203);
    select * into v_p from public.propuestas where id_propuesta = p_id for update;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if v_p.estatus <> 'EN REVISIÓN' then raise exception 'Sólo se pueden retirar partidas EN REVISIÓN (está %)', v_p.estatus; end if;

    if exists (select 1 from unnest(p_refs) r where not exists (
        select 1 from public.propuesta_detalle d join public.apartados_activos a on a.clave = 'J:' || r and a.id_propuesta = d.id_propuesta
         where d.id_propuesta = p_id and d.tipo_cartera = 'JyP' and d.vreference = r))
       or exists (select 1 from unnest(p_grupos) g where not exists (
        select 1 from public.propuesta_detalle d join public.apartados_activos a on a.clave = 'G:' || g and a.id_propuesta = d.id_propuesta
         where d.id_propuesta = p_id and d.tipo_cartera = 'Grupal' and d.vgroupid = g)) then
        raise exception 'Una o más partidas ya no pertenecen a esta propuesta';
    end if;
    if exists (select 1 from unnest(p_reemplazo_refs) r where r = any (p_refs))
       or exists (select 1 from unnest(p_reemplazo_grupos) g where g = any (p_grupos)) then
        raise exception 'Una partida retirada no puede ser también su propio reemplazo';
    end if;

    select coalesce(sum(d.npendingk), 0),
           array_agg(distinct coalesce(j.estado_n, g.estado_n)) filter (where coalesce(j.estado_n, g.estado_n) <> '')
      into v_capital_retirado, v_estados
      from public.propuesta_detalle d
      left join public.cartera_jyp j on d.tipo_cartera = 'JyP' and j.vreference = d.vreference
      left join public.cartera_grupal g on d.tipo_cartera = 'Grupal' and g.vgroupid = d.vgroupid and g.vreference = d.vreference
     where d.id_propuesta = p_id
       and ((d.tipo_cartera = 'JyP' and d.vreference = any (p_refs))
            or (d.tipo_cartera = 'Grupal' and d.vgroupid = any (p_grupos)));
    if coalesce(cardinality(v_estados), 0) = 0 then raise exception 'No se encontró el estado de las partidas seleccionadas'; end if;

    if cardinality(p_reemplazo_refs) + cardinality(p_reemplazo_grupos) > 0 then
        with excluidos as materialized (
            select e.vreference from public._exclusiones_vigentes() e
        ), validos as (
            select 'JyP'::text tipo, j.vreference clave, round(j.npendingk, 2) capital
              from public.cartera_jyp j
             where j.vreference = any (p_reemplazo_refs)
               and j.disponible
               and j.estado_n = any (v_estados)
               and not exists (select 1 from public.apartados_activos a where a.clave = 'J:' || j.vreference)
               and not exists (select 1 from public.bloqueados b where b.clave = 'J:' || j.vreference)
               and not exists (select 1 from excluidos e where e.vreference = j.vreference)
            union all
            select 'Grupal'::text, g.vgroupid, round(sum(g.npendingk), 2)
              from public.cartera_grupal g
              left join excluidos e on e.vreference = g.vreference
             where g.vgroupid = any (p_reemplazo_grupos)
             group by g.vgroupid
            having bool_and(g.disponible)
               and count(distinct g.estado_n) = 1
               and count(distinct g.municipio_n) = 1
               and max(g.estado_n) = any (v_estados)
               and public._grupo_no_vendibles(g.vgroupid) = 0
               and not bool_or(e.vreference is not null)
               and not exists (select 1 from public.apartados_activos a where a.clave = 'G:' || g.vgroupid)
               and not exists (select 1 from public.bloqueados b where b.clave = 'G:' || g.vgroupid)
        ), pedidos as (
            select 'JyP'::text tipo, r clave from unnest(p_reemplazo_refs) r
            union all
            select 'Grupal'::text, g from unnest(p_reemplazo_grupos) g
        )
        select string_agg(p.tipo || ':' || p.clave, ', ')
          into v_invalidos
          from pedidos p
          left join validos v on v.tipo = p.tipo and v.clave = p.clave
         where v.clave is null;
        if v_invalidos is not null then raise exception 'Reemplazos no disponibles o fuera del estado permitido: %', left(v_invalidos, 300); end if;

        select coalesce(sum(capital), 0) into v_capital_reemplazo
          from (
              select round(j.npendingk, 2) capital from public.cartera_jyp j where j.vreference = any (p_reemplazo_refs)
              union all
              select round(sum(g.npendingk), 2) capital from public.cartera_grupal g where g.vgroupid = any (p_reemplazo_grupos) group by g.vgroupid
          ) s;
        if abs(v_capital_reemplazo - v_capital_retirado) > 10000 then
            raise exception 'La restitución debe quedar dentro de ±$10,000 del capital retirado (retirado %, restitución %)',
                round(v_capital_retirado, 2), round(v_capital_reemplazo, 2);
        end if;
    end if;

    select coalesce(nombre, email) into v_usuario from public.perfiles where user_id = auth.uid();
    v_etiqueta := case p_motivo when 'pago' then 'Con pagos' else 'Promesa de pago' end;
    insert into public.exclusiones_credito (vreference, origen, fecha, monto, detalle, archivo, cargado_por)
    select d.vreference, 'retiro_revision', (now() at time zone 'America/Mexico_City')::date,
           sum(d.npendingk), v_etiqueta, 'Retiro desde Revisión', v_usuario
      from public.propuesta_detalle d
     where d.id_propuesta = p_id
       and ((d.tipo_cartera = 'JyP' and d.vreference = any (p_refs))
            or (d.tipo_cartera = 'Grupal' and d.vgroupid = any (p_grupos)))
     group by d.vreference
    on conflict (vreference, origen) do update
       set fecha = excluded.fecha, monto = excluded.monto, detalle = excluded.detalle,
           archivo = excluded.archivo, cargado = now(), cargado_por = excluded.cargado_por;

    delete from public.propuesta_detalle d
     where d.id_propuesta = p_id
       and ((d.tipo_cartera = 'JyP' and d.vreference = any (p_refs))
            or (d.tipo_cartera = 'Grupal' and d.vgroupid = any (p_grupos)));
    delete from public.apartados_activos a
     where a.id_propuesta = p_id
       and a.clave = any (array(select 'J:' || x from unnest(p_refs) x)
                          || array(select 'G:' || x from unnest(p_grupos) x));

    if cardinality(p_reemplazo_refs) > 0 then
        insert into public.propuesta_detalle (id_propuesta, tipo_cartera, vreference, vgroupid, npendingk, datos)
        select p_id, 'JyP', j.vreference, null, j.npendingk, b.datos
          from public.cartera_jyp j
          left join lateral (select to_jsonb(x) datos from public."BASE_JYP" x where x."vReference" = j.vreference limit 1) b on true
         where j.vreference = any (p_reemplazo_refs);
    end if;
    if cardinality(p_reemplazo_grupos) > 0 then
        insert into public.propuesta_detalle (id_propuesta, tipo_cartera, vreference, vgroupid, npendingk, datos)
        select p_id, 'Grupal', g.vreference, g.vgroupid, g.npendingk, b.datos
          from public.cartera_grupal g
          left join lateral (select to_jsonb(x) datos from public."BASE_GRUPAL" x
                               where x."vGroupId" = g.vgroupid and x."vReference" = g.vreference limit 1) b on true
         where g.vgroupid = any (p_reemplazo_grupos);
    end if;
    if cardinality(p_reemplazo_refs) + cardinality(p_reemplazo_grupos) > 0 then
        insert into public.apartados_activos (clave, id_propuesta)
        select 'J:' || r, p_id from unnest(p_reemplazo_refs) r
        union all
        select 'G:' || g, p_id from unnest(p_reemplazo_grupos) g;
    end if;

    if cardinality(p_refs) > 0 then
        update public.cartera_jyp j
           set estatus_origen = coalesce(j.estatus_origen, j.estatus_base),
               estatus_base = v_etiqueta
         where j.vreference = any (p_refs);
    end if;
    if cardinality(p_grupos) > 0 then
        update public.cartera_grupal g
           set estatus_origen = coalesce(g.estatus_origen, g.estatus_base),
               estatus_base = v_etiqueta
         where g.vgroupid = any (p_grupos);
    end if;
    select count(*) into v_quedan from public.apartados_activos where id_propuesta = p_id;
    if v_quedan = 0 then raise exception 'La propuesta quedaría vacía; conserva o restituye al menos una partida'; end if;
    select coalesce(sum(d.npendingk), 0), avg(coalesce(j.dias, g.dias))
      into v_capital, v_mora
      from public.propuesta_detalle d
      left join public.cartera_jyp j on d.tipo_cartera = 'JyP' and j.vreference = d.vreference
      left join public.cartera_grupal g on d.tipo_cartera = 'Grupal' and g.vgroupid = d.vgroupid and g.vreference = d.vreference
     where d.id_propuesta = p_id;
    v_retiradas := cardinality(p_refs) + cardinality(p_grupos);
    v_reemplazos := cardinality(p_reemplazo_refs) + cardinality(p_reemplazo_grupos);
    update public.propuestas
       set capital = round(v_capital, 2), valor_venta = round(v_capital * centavos, 2),
           dias_mora = coalesce(round(v_mora, 1), dias_mora), partidas_quitadas = partidas_quitadas + v_retiradas,
           comentario = concat_ws(' | ', nullif(comentario, ''),
               format('Retiro desde revisión: %s %s partidas; restitución %s partidas (%s).', v_retiradas, v_etiqueta, v_reemplazos, coalesce(v_usuario, 'validador')))
     where id_propuesta = p_id;
    return json_build_object('id_propuesta', p_id, 'retiradas', v_retiradas, 'reemplazos', v_reemplazos,
        'capital_retirado', round(v_capital_retirado, 2), 'capital_reemplazo', round(v_capital_reemplazo, 2),
        'capital', round(v_capital, 2), 'estatus', 'EN REVISIÓN');
end $$;
revoke all on function public.revision_retirar_partidas(text, text[], text[], text, text[], text[]) from public, anon;
grant execute on function public.revision_retirar_partidas(text, text[], text[], text, text[], text[]) to authenticated;
