-- ============================================================
-- PRÓRROGAS DE VIGENCIA Y RESTAURACIÓN DE PROPUESTAS VENCIDAS (sólo super usuario: rol = 'admin')
--  - admin_listar_vigencias():      propuestas por vencer (EN REVISIÓN / EN CONTROL DOCUMENTAL) y vencidas por el sistema.
--  - admin_prorrogar_propuesta():   suma días a la vigencia de una propuesta aún vigente (o a la fecha actual si ya pasó).
--  - admin_restaurar_vencida():     regresa una propuesta LIBERADA por vigencia a su estatus anterior, vuelve a apartar
--                                   sus créditos/grupos (sólo si siguen disponibles y nadie los apartó) y da nueva vigencia.
-- Requiere 10, 17, 49, 57 y 59. Idempotente.
-- ============================================================

create or replace function public.admin_listar_vigencias()
returns json
language plpgsql stable security definer set search_path = public as $$
declare v_activas json; v_vencidas json;
begin
    perform public._exigir_superadmin('ver vigencias de propuestas');

    select coalesce(json_agg(t), '[]'::json) into v_activas from (
        select p.id_propuesta, p.estatus, p.usuario, p.comprador, p.capital, p.vence
          from public.propuestas p
         where p.estatus in ('EN REVISIÓN', 'EN CONTROL DOCUMENTAL') and p.vence is not null
         order by p.vence
         limit 200) t;

    select coalesce(json_agg(t), '[]'::json) into v_vencidas from (
        select p.id_propuesta, p.usuario, p.comprador, p.capital, p.liberada_en, p.motivo,
               (select count(*) from public.propuesta_detalle d where d.id_propuesta = p.id_propuesta) as creditos
          from public.propuestas p
         where p.estatus = 'LIBERADA' and p.liberada_por = 'Sistema (vigencia)'
         order by p.liberada_en desc nulls last
         limit 200) t;

    return json_build_object('activas', v_activas, 'vencidas', v_vencidas);
end $$;

create or replace function public.admin_prorrogar_propuesta(p_id text, p_dias integer, p_motivo text default null)
returns json
language plpgsql volatile security definer set search_path = public as $$
declare v_p public.propuestas; v_nueva timestamptz; v_usuario text;
begin
    perform public._exigir_superadmin('dar prórroga a propuestas');
    if p_dias is null or p_dias < 1 or p_dias > 60 then raise exception 'Los días de prórroga deben estar entre 1 y 60'; end if;

    perform pg_advisory_xact_lock(7781203);
    select * into v_p from public.propuestas where id_propuesta = p_id for update;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if v_p.estatus not in ('EN REVISIÓN', 'EN CONTROL DOCUMENTAL') then
        raise exception 'Sólo se prorrogan propuestas EN REVISIÓN o EN CONTROL DOCUMENTAL (está %). Si ya venció, usa Restaurar.', v_p.estatus;
    end if;

    select coalesce(nombre, email) into v_usuario from public.perfiles where user_id = auth.uid();
    v_nueva := greatest(coalesce(v_p.vence, now()), now()) + make_interval(days => p_dias);
    update public.propuestas set vence = v_nueva, aviso_vence = false where id_propuesta = p_id;

    insert into public.propuesta_eventos (id_propuesta, usuario, evento, detalle)
    values (p_id, coalesce(v_usuario, 'admin'), 'Prórroga de vigencia',
            format('+%s día(s): vence el %s%s', p_dias, public._fmt_mx(v_nueva), coalesce(' · ' || nullif(trim(p_motivo), ''), '')));
    if v_p.user_id is not null then
        insert into public.notificaciones (user_id, titulo, mensaje, enlace)
        values (v_p.user_id, 'Prórroga: ' || p_id,
                format('Tu propuesta tiene %s día(s) más; ahora vence el %s.', p_dias, public._fmt_mx(v_nueva)), 'bitacora');
    end if;
    return json_build_object('id_propuesta', p_id, 'vence', v_nueva);
end $$;

create or replace function public.admin_restaurar_vencida(p_id text, p_dias integer default null, p_motivo text default null)
returns json
language plpgsql volatile security definer set search_path = public as $$
declare
    v_p public.propuestas;
    v_estatus text;
    v_dias int;
    v_vence timestamptz;
    v_usuario text;
    v_problemas text;
    v_n int;
begin
    perform public._exigir_superadmin('restaurar propuestas vencidas');
    v_dias := coalesce(p_dias, public._num_config('propuesta_vigencia_dias', 5)::int);
    if v_dias < 1 or v_dias > 60 then raise exception 'Los días de vigencia deben estar entre 1 y 60'; end if;

    perform pg_advisory_xact_lock(7781203);
    select * into v_p from public.propuestas where id_propuesta = p_id for update;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if v_p.estatus <> 'LIBERADA' or v_p.liberada_por is distinct from 'Sistema (vigencia)' then
        raise exception 'Sólo se restauran propuestas liberadas por vencimiento de vigencia (esta está % / %)', v_p.estatus, coalesce(v_p.liberada_por, '—');
    end if;

    create temp table if not exists _rv (clave text primary key, tipo text, ref text) on commit drop;
    truncate _rv;
    insert into _rv
    select distinct case when d.tipo_cartera = 'JyP' then 'J:' || d.vreference else 'G:' || d.vgroupid end,
           d.tipo_cartera, case when d.tipo_cartera = 'JyP' then d.vreference else d.vgroupid end
      from public.propuesta_detalle d where d.id_propuesta = p_id;
    select count(*) into v_n from _rv;
    if v_n = 0 then raise exception 'La propuesta % ya no tiene partidas que restaurar', p_id; end if;

    -- ¿siguen disponibles y libres?
    select string_agg(x.ref || ' (' || x.motivo || ')', ', ') into v_problemas from (
        select r.ref,
               case when o.id_propuesta is not null then 'apartado en ' || o.id_propuesta
                    else 'ya no está disponible' end as motivo
          from _rv r
          left join public.apartados_activos o on o.clave = r.clave
         where o.id_propuesta is not null
            or (r.tipo = 'JyP' and not exists (select 1 from public.cartera_jyp j
                                                where j.vreference = r.ref and public.norm(j.estatus_base) = 'DISPONIBLE'))
            or (r.tipo = 'Grupal' and (not exists (select 1 from public.cartera_grupal c where c.vgroupid = r.ref)
                                       or exists (select 1 from public.cartera_grupal c
                                                   where c.vgroupid = r.ref and public.norm(c.estatus_base) <> 'DISPONIBLE')))
    ) x;
    if v_problemas is not null then
        raise exception 'No se puede restaurar % porque estas partidas cambiaron: %. Quítalas o libéralas y vuelve a intentar.',
            p_id, left(v_problemas, 400);
    end if;

    select coalesce(nombre, email) into v_usuario from public.perfiles where user_id = auth.uid();
    v_estatus := case when coalesce(v_p.motivo, '') like '%Control documental%' then 'EN CONTROL DOCUMENTAL' else 'EN REVISIÓN' end;
    v_vence := now() + make_interval(days => v_dias);

    insert into public.apartados_activos (clave, id_propuesta) select clave, p_id from _rv;

    update public.propuestas
       set estatus = v_estatus, liberada_en = null, liberada_por = null, motivo = null,
           comentario = concat_ws(' | ', nullif(comentario, ''),
               format('Restaurada por %s tras vencer%s', coalesce(v_usuario, 'admin'), coalesce(' (' || nullif(trim(p_motivo), '') || ')', '')))
     where id_propuesta = p_id;
    -- el disparador de vigencia fija su propio plazo al volver a revisión: se impone el elegido
    update public.propuestas set vence = v_vence, aviso_vence = false where id_propuesta = p_id;

    insert into public.propuesta_eventos (id_propuesta, usuario, evento, detalle)
    values (p_id, coalesce(v_usuario, 'admin'), 'Restaurada tras vencimiento',
            format('%s partida(s) apartadas de nuevo · vence el %s%s', v_n, public._fmt_mx(v_vence), coalesce(' · ' || nullif(trim(p_motivo), ''), '')));
    if v_p.user_id is not null then
        insert into public.notificaciones (user_id, titulo, mensaje, enlace)
        values (v_p.user_id, 'Propuesta restaurada: ' || p_id,
                format('Se restauró tu propuesta; sus créditos quedaron apartados hasta el %s.', public._fmt_mx(v_vence)), 'bitacora');
    end if;
    return json_build_object('id_propuesta', p_id, 'estatus', v_estatus, 'partidas', v_n, 'vence', v_vence);
end $$;

do $$
declare f text;
begin
    foreach f in array array['admin_listar_vigencias()', 'admin_prorrogar_propuesta(text, integer, text)',
                             'admin_restaurar_vencida(text, integer, text)'] loop
        execute format('revoke all on function public.%s from public, anon', f);
        execute format('grant execute on function public.%s to authenticated', f);
    end loop;
end $$;
notify pgrst, 'reload schema';
