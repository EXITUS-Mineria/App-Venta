-- ============================================================
-- RESTAURAR Y EDITAR DISPONIBILIDAD (sólo super usuario: rol = 'admin')
--  Permite al administrador reparar cambios accidentales:
--   - Editar disponibilidad (Disponible / No disponible) de créditos JyP o grupos.
--   - Desbloquear créditos/grupos retirados desde Revisión o bloqueados por restitución.
--   - Quitar o reincorporar partidas en propuestas EN REVISIÓN / APROBADA.
--   - Revertir restituciones registradas por error.
-- Requiere 00, 10, 12, 15, 21, 42 y 56. Idempotente.
-- ============================================================

create or replace function public._exigir_superadmin(p_accion text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
    if not exists (
        select 1 from public.perfiles
         where user_id = auth.uid() and activo and rol = 'admin'
    ) then
        raise exception 'Sólo el administrador (super usuario) puede %', p_accion using errcode = '42501';
    end if;
end $$;
revoke all on function public._exigir_superadmin(text) from public, anon, authenticated;

-- 1. Buscar créditos JyP o grupos y ver su estado real (disponibilidad, apartado, bloqueos y exclusiones)
create or replace function public.admin_buscar_cartera_estado(p_texto text)
returns table (
    tipo text, clave text, capital numeric, estado text, municipio text,
    integrantes bigint, estatus_base text, disponible boolean,
    apartado_en text, bloqueo text, exclusion text
)
language plpgsql stable security definer set search_path = public as $$
declare
    v_tokens text[];
    v_unico text;
begin
    perform public._exigir_superadmin('consultar disponibilidad de cartera');
    v_tokens := array(
        select distinct upper(trim(x))
          from unnest(regexp_split_to_array(coalesce(p_texto, ''), '[\s,;]+')) as t(x)
         where nullif(trim(x), '') is not null
    );
    if cardinality(v_tokens) = 0 then
        raise exception 'Escribe al menos una vReference o vGroupId';
    end if;
    v_unico := case when cardinality(v_tokens) = 1 then v_tokens[1] else null end;

    return query
    select 'JyP'::text, j.vreference, round(j.npendingk, 2), j.estado, j.municipio,
           1::bigint, j.estatus_base, j.disponible,
           a.id_propuesta,
           b.motivo || coalesce(' (' || b.id_restitucion || ')', ''),
           (select string_agg(e.origen || coalesce(': ' || nullif(e.detalle, ''), ''), ' | ')
              from public.exclusiones_credito e where e.vreference = j.vreference)
      from public.cartera_jyp j
      left join public.apartados_activos a on a.clave = 'J:' || j.vreference
      left join public.bloqueados b on b.clave = 'J:' || j.vreference
     where (v_unico is not null and upper(j.vreference) like '%' || v_unico || '%')
        or (v_unico is null and upper(j.vreference) = any (v_tokens))
    union all
    select 'Grupal'::text, g.vgroupid, round(sum(g.npendingk), 2), max(g.estado), max(g.municipio),
           count(*)::bigint,
           case when count(distinct g.estatus_base) = 1 then max(g.estatus_base) else 'Mixto' end,
           bool_and(g.disponible),
           max(a.id_propuesta),
           max(b.motivo || coalesce(' (' || b.id_restitucion || ')', '')),
           (select string_agg(distinct e.origen || coalesce(': ' || nullif(e.detalle, ''), ''), ' | ')
              from public.cartera_grupal x
              join public.exclusiones_credito e on e.vreference = x.vreference
             where x.vgroupid = g.vgroupid)
      from public.cartera_grupal g
      left join public.apartados_activos a on a.clave = 'G:' || g.vgroupid
      left join public.bloqueados b on b.clave = 'G:' || g.vgroupid
     where (v_unico is not null and upper(g.vgroupid) like '%' || v_unico || '%')
        or (v_unico is null and upper(g.vgroupid) = any (v_tokens))
     group by g.vgroupid
     order by 1, 2
     limit 200;
end $$;
revoke all on function public.admin_buscar_cartera_estado(text) from public, anon;
grant execute on function public.admin_buscar_cartera_estado(text) to authenticated;

-- 2. Cambiar disponibilidad de un crédito JyP o grupo (y limpiar/aplicar bloqueos y exclusiones)
create or replace function public.admin_cambiar_disponibilidad(
    p_tipo text, p_clave text, p_disponible boolean, p_motivo text default null)
returns json
language plpgsql volatile security definer set search_path = public as $$
declare
    v_apartado text;
    v_usuario text;
    v_motivo text;
    v_filas int := 0;
begin
    perform public._exigir_superadmin('editar disponibilidad de cartera');
    if p_tipo not in ('JyP', 'Grupal') then raise exception 'Tipo inválido: %', p_tipo; end if;
    if nullif(trim(p_clave), '') is null then raise exception 'Clave requerida'; end if;

    perform pg_advisory_xact_lock(7781203);
    select coalesce(nombre, email) into v_usuario from public.perfiles where user_id = auth.uid();

    if not p_disponible then
        select id_propuesta into v_apartado from public.apartados_activos
         where clave = (case when p_tipo = 'JyP' then 'J:' else 'G:' end) || p_clave;
        if v_apartado is not null then
            raise exception '% % está apartado en %; quítalo de la propuesta primero.', p_tipo, p_clave, v_apartado;
        end if;
    end if;

    if p_disponible then
        if p_tipo = 'JyP' then
            delete from public.bloqueados where clave = 'J:' || p_clave;
            delete from public.exclusiones_credito where vreference = p_clave;
            update public.cartera_jyp
               set estatus_base = 'Disponible', estatus_origen = null
             where vreference = p_clave;
            get diagnostics v_filas = row_count;
        else
            delete from public.bloqueados where clave = 'G:' || p_clave;
            delete from public.exclusiones_credito e
             using public.cartera_grupal g
             where g.vgroupid = p_clave and e.vreference = g.vreference;
            update public.cartera_grupal
               set estatus_base = 'Disponible', estatus_origen = null
             where vgroupid = p_clave;
            get diagnostics v_filas = row_count;
        end if;
    else
        v_motivo := coalesce(nullif(trim(p_motivo), ''), 'No disponible (admin)');
        if p_tipo = 'JyP' then
            update public.cartera_jyp
               set estatus_origen = coalesce(estatus_origen, estatus_base),
                   estatus_base = v_motivo
             where vreference = p_clave;
            get diagnostics v_filas = row_count;
            insert into public.exclusiones_credito (vreference, origen, fecha, detalle, archivo, cargado_por)
            values (p_clave, 'retiro_revision', (now() at time zone 'America/Mexico_City')::date, v_motivo, 'Edición manual admin', v_usuario)
            on conflict (vreference, origen) do update
               set fecha = excluded.fecha, detalle = excluded.detalle, archivo = excluded.archivo,
                   cargado = now(), cargado_por = excluded.cargado_por;
        else
            update public.cartera_grupal
               set estatus_origen = coalesce(estatus_origen, estatus_base),
                   estatus_base = v_motivo
             where vgroupid = p_clave;
            get diagnostics v_filas = row_count;
            insert into public.exclusiones_credito (vreference, origen, fecha, detalle, archivo, cargado_por)
            select g.vreference, 'retiro_revision', (now() at time zone 'America/Mexico_City')::date,
                   v_motivo, 'Edición manual admin', v_usuario
              from public.cartera_grupal g
             where g.vgroupid = p_clave
             group by g.vreference
            on conflict (vreference, origen) do update
               set fecha = excluded.fecha, detalle = excluded.detalle, archivo = excluded.archivo,
                   cargado = now(), cargado_por = excluded.cargado_por;
        end if;
    end if;

    if v_filas = 0 then raise exception 'No se encontró % % en la cartera actual', p_tipo, p_clave; end if;
    return json_build_object('tipo', p_tipo, 'clave', p_clave, 'disponible', p_disponible, 'filas', v_filas);
end $$;
revoke all on function public.admin_cambiar_disponibilidad(text, text, boolean, text) from public, anon;
grant execute on function public.admin_cambiar_disponibilidad(text, text, boolean, text) to authenticated;

-- 3. Listar retiros desde revisión / exclusiones recientes para poder desbloquearlos con un clic
create or replace function public.admin_listar_bloqueos()
returns json
language plpgsql stable security definer set search_path = public as $$
declare
    v_retiros json;
    v_restituciones json;
begin
    perform public._exigir_superadmin('ver bloqueos y restituciones recientes');

    select coalesce(json_agg(t), '[]'::json) into v_retiros
      from (
          select e.vreference,
                 case when g.vgroupid is not null then 'Grupal' else 'JyP' end as tipo,
                 coalesce(g.vgroupid, e.vreference) as clave,
                 e.origen,
                 e.detalle,
                 e.fecha,
                 e.cargado,
                 e.cargado_por,
                 coalesce(j.disponible, g.disponible, false) as disponible
            from public.exclusiones_credito e
            left join public.cartera_jyp j on j.vreference = e.vreference
            left join lateral (
                select cg.vgroupid, bool_and(cg.disponible) as disponible
                  from public.cartera_grupal cg
                 where cg.vreference = e.vreference
                 group by cg.vgroupid
                 limit 1
            ) g on true
           where e.origen in ('retiro_revision', 'lista_negra', 'pago_md')
           order by e.cargado desc nulls last, e.fecha desc nulls last
           limit 150
      ) t;

    select coalesce(json_agg(r), '[]'::json) into v_restituciones
      from (
          select rs.id_restitucion, rs.fecha, rs.usuario, rs.motivo, rs.tipo_cartera,
                 rs.clave_original, rs.capital_original, rs.id_propuesta_original,
                 rs.clave_reemplazo, rs.capital_reemplazo, rs.id_propuesta_reemplazo,
                 p.estatus as estatus_propuesta
            from public.restituciones rs
            left join public.propuestas p on p.id_propuesta = rs.id_propuesta_reemplazo
           order by rs.fecha desc
           limit 100
      ) r;

    return json_build_object('retiros', v_retiros, 'restituciones', v_restituciones);
end $$;
revoke all on function public.admin_listar_bloqueos() from public, anon;
grant execute on function public.admin_listar_bloqueos() to authenticated;

-- 4. Reparar una propuesta EN REVISIÓN o APROBADA: quitar partida puesta por error o reincorporar una partida
create or replace function public.admin_reparar_propuesta(
    p_id text, p_accion text, p_tipo text, p_clave text)
returns json
language plpgsql volatile security definer set search_path = public as $$
declare
    v_p public.propuestas;
    v_apartado text;
    v_quedan integer;
    v_capital numeric;
    v_mora numeric;
    v_usuario text;
begin
    perform public._exigir_superadmin('reparar propuestas');
    if p_accion not in ('quitar', 'agregar') then raise exception 'Acción inválida: %', p_accion; end if;
    if p_tipo not in ('JyP', 'Grupal') then raise exception 'Tipo inválido: %', p_tipo; end if;
    if nullif(trim(p_clave), '') is null then raise exception 'Clave requerida'; end if;

    perform pg_advisory_xact_lock(7781203);
    select * into v_p from public.propuestas where id_propuesta = p_id for update;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if v_p.estatus not in ('EN REVISIÓN', 'APROBADA') then
        raise exception 'Sólo se pueden reparar propuestas EN REVISIÓN o APROBADA (está %)', v_p.estatus;
    end if;

    select coalesce(nombre, email) into v_usuario from public.perfiles where user_id = auth.uid();

    if p_accion = 'quitar' then
        delete from public.propuesta_detalle d
         where d.id_propuesta = p_id
           and ((p_tipo = 'JyP' and d.tipo_cartera = 'JyP' and d.vreference = p_clave)
             or (p_tipo = 'Grupal' and d.tipo_cartera = 'Grupal' and d.vgroupid = p_clave));
        delete from public.apartados_activos
         where id_propuesta = p_id
           and clave = (case when p_tipo = 'JyP' then 'J:' else 'G:' end) || p_clave;

        select count(*) into v_quedan from public.apartados_activos where id_propuesta = p_id;
        if v_quedan = 0 then raise exception 'La propuesta no puede quedar vacía'; end if;
    else
        select id_propuesta into v_apartado from public.apartados_activos
         where clave = (case when p_tipo = 'JyP' then 'J:' else 'G:' end) || p_clave;
        if v_apartado is not null then
            raise exception '% % ya está apartado en %', p_tipo, p_clave, v_apartado;
        end if;

        -- Desbloquear y devolver a Disponible antes de reincorporar
        perform public.admin_cambiar_disponibilidad(p_tipo, p_clave, true, null);

        if p_tipo = 'JyP' then
            insert into public.propuesta_detalle (id_propuesta, tipo_cartera, vreference, vgroupid, npendingk, datos)
            select p_id, 'JyP', j.vreference, null, j.npendingk, b.datos
              from public.cartera_jyp j
              left join lateral (select to_jsonb(x) datos from public."BASE_JYP" x where x."vReference" = j.vreference limit 1) b on true
             where j.vreference = p_clave;
            insert into public.apartados_activos (clave, id_propuesta) values ('J:' || p_clave, p_id);
        else
            insert into public.propuesta_detalle (id_propuesta, tipo_cartera, vreference, vgroupid, npendingk, datos)
            select p_id, 'Grupal', g.vreference, g.vgroupid, g.npendingk, b.datos
              from public.cartera_grupal g
              left join lateral (select to_jsonb(x) datos from public."BASE_GRUPAL" x
                                  where x."vGroupId" = g.vgroupid and x."vReference" = g.vreference limit 1) b on true
             where g.vgroupid = p_clave;
            insert into public.apartados_activos (clave, id_propuesta) values ('G:' || p_clave, p_id);
        end if;
    end if;

    select coalesce(sum(d.npendingk), 0), avg(coalesce(j.dias, g.dias))
      into v_capital, v_mora
      from public.propuesta_detalle d
      left join public.cartera_jyp j on d.tipo_cartera = 'JyP' and j.vreference = d.vreference
      left join public.cartera_grupal g on d.tipo_cartera = 'Grupal' and g.vgroupid = d.vgroupid and g.vreference = d.vreference
     where d.id_propuesta = p_id;

    update public.propuestas
       set capital = round(v_capital, 2),
           valor_venta = round(v_capital * coalesce(centavos, 0), 2),
           dias_mora = coalesce(round(v_mora, 1), dias_mora),
           comentario = concat_ws(' | ', nullif(comentario, ''),
               format('Reparación admin (%s %s %s por %s)', p_accion, p_tipo, p_clave, coalesce(v_usuario, 'admin')))
     where id_propuesta = p_id;

    return json_build_object('id_propuesta', p_id, 'accion', p_accion, 'clave', p_clave, 'capital', round(v_capital, 2));
end $$;
revoke all on function public.admin_reparar_propuesta(text, text, text, text) from public, anon;
grant execute on function public.admin_reparar_propuesta(text, text, text, text) to authenticated;

-- 5. Revertir una restitución del historial: desbloquea la clave original y libera el reemplazo si la propuesta aún no se vende
create or replace function public.admin_revertir_restitucion(p_id_restitucion text)
returns json
language plpgsql volatile security definer set search_path = public as $$
declare
    v_r public.restituciones;
    v_estatus text;
    v_usuario text;
begin
    perform public._exigir_superadmin('revertir restituciones');
    perform pg_advisory_xact_lock(7781203);

    select * into v_r from public.restituciones where id_restitucion = p_id_restitucion;
    if not found then raise exception 'No existe la restitución %', p_id_restitucion; end if;

    select coalesce(nombre, email) into v_usuario from public.perfiles where user_id = auth.uid();

    -- Desbloquear clave original y regresarla a Disponible si existe en la base
    delete from public.bloqueados
     where clave = (case when v_r.tipo_cartera = 'JyP' then 'J:' else 'G:' end) || v_r.clave_original;

    if v_r.tipo_cartera = 'JyP' then
        delete from public.exclusiones_credito where vreference = v_r.clave_original and origen = 'retiro_revision';
        update public.cartera_jyp set estatus_base = 'Disponible', estatus_origen = null
         where vreference = v_r.clave_original;
    else
        delete from public.exclusiones_credito e
         using public.cartera_grupal g
         where g.vgroupid = v_r.clave_original and e.vreference = g.vreference and e.origen = 'retiro_revision';
        update public.cartera_grupal set estatus_base = 'Disponible', estatus_origen = null
         where vgroupid = v_r.clave_original;
    end if;

    select estatus into v_estatus from public.propuestas where id_propuesta = v_r.id_propuesta_reemplazo;
    if v_estatus in ('EN REVISIÓN', 'APROBADA') then
        if v_r.id_propuesta_reemplazo = v_r.id_restitucion then
            delete from public.apartados_activos where id_propuesta = v_r.id_propuesta_reemplazo;
            update public.propuestas
               set estatus = 'LIBERADA',
                   comentario = concat_ws(' | ', nullif(comentario, ''),
                       format('Restitución revertida por %s', coalesce(v_usuario, 'admin')))
             where id_propuesta = v_r.id_propuesta_reemplazo;
        else
            perform public.admin_reparar_propuesta(v_r.id_propuesta_reemplazo, 'quitar', v_r.tipo_cartera, v_r.clave_reemplazo);
        end if;
    end if;

    delete from public.restituciones where id_restitucion = p_id_restitucion;

    return json_build_object(
        'id_restitucion', p_id_restitucion,
        'original_desbloqueado', v_r.clave_original,
        'reemplazo', v_r.clave_reemplazo
    );
end $$;
revoke all on function public.admin_revertir_restitucion(text) from public, anon;
grant execute on function public.admin_revertir_restitucion(text) to authenticated;
