-- ============================================================
-- 59 · Validación de expedientes por Control documental antes de aprobar
--
-- Flujo nuevo:
--   vendedor / comprador arma la propuesta ............ EN REVISIÓN
--   validador la aprueba (revisar_propuesta) .......... EN CONTROL DOCUMENTAL
--   gerente de Control documental la asigna a un analista
--     (automática por vendedor, o manual por venta)
--   analista valida que cada crédito tenga expediente contra la base de expedientes
--     que sube el gerente (JyP y Grupal); puede quitar partidas sin expediente
--   analista / gerente aprueba (cd_validar_propuesta) . APROBADA
--     → avisa al vendedor, a los validadores y al auxiliar de venta (sub base y demás)
--   o rechaza ......................................... RECHAZADA (libera créditos)
--
-- Roles: control_doc = analista de Control documental; gerente_cd = gerente de Control documental
-- (tiene todo lo de control_doc + asigna, sube la base de expedientes y valida cualquier venta).
-- La vigencia de 5 días corre de propuesto a aprobado, así que incluye este paso.
-- ============================================================

-- ---------- Rol y estatus ----------
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol = any (array[
    'vendedor', 'validador', 'auxiliar', 'control_doc', 'gerente_cd', 'admin', 'gerente',
    'comprador', 'abogado', 'coord_juridico', 'broker']));

alter table public.propuestas drop constraint if exists propuestas_estatus_check;
alter table public.propuestas add constraint propuestas_estatus_check check (estatus = any (array[
    'EN REVISIÓN', 'EN CONTROL DOCUMENTAL', 'APROBADA', 'EN VENTA', 'RECHAZADA', 'LIBERADA', 'APARTADA', 'EN CONFLICTO']));

alter table public.propuestas
    add column if not exists cd_analista uuid,
    add column if not exists cd_asignado_en timestamptz,
    add column if not exists cd_asignado_por text,
    add column if not exists cd_validada_en timestamptz,
    add column if not exists cd_validada_por text,
    add column if not exists cd_comentario text;

-- El gerente de Control documental cuenta como Control documental en todo el sistema.
create or replace function public.tiene_rol(p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.perfiles where user_id = auth.uid() and activo
                   and (rol in ('admin', 'validador', 'gerente') or rol = any (p_roles)
                        or (rol = 'gerente_cd' and 'control_doc' = any (p_roles))))
$$;

create or replace function public._notificar(p_roles text[], p_user uuid, p_titulo text, p_mensaje text, p_enlace text)
returns void language plpgsql security definer set search_path = public as $$
begin
    insert into public.notificaciones (user_id, titulo, mensaje, enlace)
    select p.user_id, p_titulo, p_mensaje, p_enlace
    from public.perfiles p
    where p.activo and p.user_id is distinct from auth.uid()
      and ((p_roles is not null and (p.rol = 'admin' or p.rol = any (p_roles)
                                     or (p.rol = 'gerente_cd' and 'control_doc' = any (p_roles))))
           or p.user_id = p_user);
end $$;

do $$
declare f text; d text;
begin
    foreach f in array array['admin_crear_usuario', 'admin_editar_usuario'] loop
        select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = f;
        if d is not null and d not like '%gerente_cd%' then
            execute replace(d, '''control_doc'', ', '''control_doc'', ''gerente_cd'', ');
        end if;
    end loop;
end $$;

-- ---------- Quién puede qué ----------
create or replace function public._cd_rol() returns text
language sql stable security definer set search_path = public as $$
    select rol from public.perfiles where user_id = auth.uid() and activo
$$;

-- Gerente de Control documental (o administrador)
create or replace function public._cd_es_gerente() returns boolean
language sql stable security definer set search_path = public as $$
    select coalesce(public._cd_rol() in ('gerente_cd', 'admin'), false)
$$;

-- Puede validar esta propuesta: gerente / admin, o el analista asignado
create or replace function public._cd_puede_validar(p_id text) returns boolean
language sql stable security definer set search_path = public as $$
    select public._cd_es_gerente()
        or (public._cd_rol() = 'control_doc'
            and exists (select 1 from public.propuestas where id_propuesta = p_id and cd_analista = auth.uid()))
$$;

-- ---------- Base de expedientes disponibles para venta (la sube el gerente) ----------
create table if not exists public.cd_expedientes (
    id bigint generated always as identity primary key,
    cartera text not null check (cartera in ('JyP', 'Grupal')),
    vreference text,
    vgroupid text,
    expediente text,           -- texto de la base (p. ej. «Con expediente», «Físico», «Digital»)
    archivo text,
    cargado timestamptz not null default now(),
    cargado_por text
);
create index if not exists cd_expedientes_ref on public.cd_expedientes (cartera, vreference);
create index if not exists cd_expedientes_grp on public.cd_expedientes (cartera, vgroupid);
alter table public.cd_expedientes enable row level security;

create or replace function public.cd_expedientes_iniciar(p_cartera text, p_archivo text)
returns void language plpgsql security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    if not public._cd_es_gerente() then
        raise exception 'Sólo el gerente de Control documental sube la base de expedientes' using errcode = '42501';
    end if;
    if p_cartera not in ('JyP', 'Grupal') then raise exception 'Cartera no válida: %', p_cartera; end if;
    delete from public.cd_expedientes where cartera = p_cartera;
end $$;

create or replace function public.cd_expedientes_subir(p_cartera text, p_archivo text, p_filas jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
    perform public._exigir_activo();
    if not public._cd_es_gerente() then
        raise exception 'Sólo el gerente de Control documental sube la base de expedientes' using errcode = '42501';
    end if;
    insert into public.cd_expedientes (cartera, vreference, vgroupid, expediente, archivo, cargado_por)
    select p_cartera, nullif(trim(x.vreference), ''), nullif(trim(x.vgroupid), ''), nullif(trim(x.expediente), ''),
           p_archivo, public._quien()
      from jsonb_to_recordset(p_filas) as x(vreference text, vgroupid text, expediente text)
     where coalesce(trim(x.vreference), '') <> '' or coalesce(trim(x.vgroupid), '') <> '';
    get diagnostics n = row_count;
    return n;
end $$;

create or replace function public.cd_expedientes_resumen()
returns table (cartera text, registros bigint, creditos bigint, grupos bigint, archivo text, cargado timestamptz, cargado_por text)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._cd_ver();
    return query
    select c.cartera, count(e.id), count(distinct e.vreference), count(distinct e.vgroupid),
           max(e.archivo), max(e.cargado), max(e.cargado_por)
      from (values ('JyP'), ('Grupal')) c(cartera)
      left join public.cd_expedientes e on e.cartera = c.cartera
     group by c.cartera order by c.cartera desc;
end $$;

-- ---------- Analistas y asignación ----------
create table if not exists public.cd_analista_vendedor (
    vendedor uuid primary key,
    analista uuid not null,
    actualizado timestamptz not null default now(),
    actualizado_por text
);
alter table public.cd_analista_vendedor enable row level security;

create or replace function public.cd_analistas()
returns table (user_id uuid, nombre text, rol text, pendientes bigint)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._cd_ver();
    return query
    select p.user_id, coalesce(nullif(trim(p.nombre), ''), p.email), p.rol,
           (select count(*) from public.propuestas x where x.estatus = 'EN CONTROL DOCUMENTAL' and x.cd_analista = p.user_id)
      from public.perfiles p
     where p.activo and p.rol in ('control_doc', 'gerente_cd')
     order by p.rol desc, 2;
end $$;

create or replace function public.cd_vendedores_analistas()
returns table (vendedor uuid, nombre_vendedor text, rol text, analista uuid, nombre_analista text)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._cd_ver();
    return query
    select v.user_id, coalesce(nullif(trim(v.nombre), ''), v.email), v.rol, a.analista,
           (select coalesce(nullif(trim(x.nombre), ''), x.email) from public.perfiles x where x.user_id = a.analista)
      from public.perfiles v
      left join public.cd_analista_vendedor a on a.vendedor = v.user_id
     where v.activo and v.rol in ('vendedor', 'auxiliar', 'validador', 'admin', 'gerente')
     order by 2;
end $$;

create or replace function public._cd_avisar_asignacion(p_id text, p_analista uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_p public.propuestas;
begin
    select * into v_p from public.propuestas where id_propuesta = p_id;
    insert into public.notificaciones (user_id, titulo, mensaje, enlace)
    select p_analista, 'Venta por validar: ' || p_id,
           format('%s · %s · capital %s. Valida que los créditos tengan expediente.', v_p.usuario,
                  coalesce(nullif(v_p.comprador, ''), 'sin comprador'), to_char(coalesce(v_p.capital, 0), 'FM$999,999,990.00')),
           'control_doc'
     where p_analista is not null and p_analista is distinct from auth.uid();
end $$;

-- Regla por vendedor: las ventas de ese vendedor caen directo con el analista (p_analista null = quitar regla)
create or replace function public.cd_asignar_vendedor(p_vendedor uuid, p_analista uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
    perform public._exigir_activo();
    if not public._cd_es_gerente() then raise exception 'Sólo el gerente de Control documental asigna analistas' using errcode = '42501'; end if;
    if p_analista is null then
        delete from public.cd_analista_vendedor where vendedor = p_vendedor;
        return 0;
    end if;
    if not exists (select 1 from public.perfiles where user_id = p_analista and activo and rol in ('control_doc', 'gerente_cd')) then
        raise exception 'Ese usuario no es analista de Control documental';
    end if;
    insert into public.cd_analista_vendedor (vendedor, analista, actualizado, actualizado_por)
    values (p_vendedor, p_analista, now(), public._quien())
    on conflict (vendedor) do update set analista = excluded.analista, actualizado = now(), actualizado_por = excluded.actualizado_por;
    -- Las ventas de ese vendedor que siguen sin analista se le asignan ya
    for r in select id_propuesta from public.propuestas
              where estatus = 'EN CONTROL DOCUMENTAL' and user_id = p_vendedor and cd_analista is null loop
        update public.propuestas set cd_analista = p_analista, cd_asignado_en = now(), cd_asignado_por = public._quien()
         where id_propuesta = r.id_propuesta;
        perform public._cd_avisar_asignacion(r.id_propuesta, p_analista);
        n := n + 1;
    end loop;
    return n;
end $$;

-- Asignación manual de una venta
create or replace function public.cd_asignar(p_id text, p_analista uuid)
returns json language plpgsql security definer set search_path = public as $$
declare v_p public.propuestas;
begin
    perform public._exigir_activo();
    if not public._cd_es_gerente() then raise exception 'Sólo el gerente de Control documental asigna ventas' using errcode = '42501'; end if;
    select * into v_p from public.propuestas where id_propuesta = p_id for update;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if v_p.estatus <> 'EN CONTROL DOCUMENTAL' then raise exception 'La propuesta % no está en Control documental (está %)', p_id, v_p.estatus; end if;
    if p_analista is not null and not exists (select 1 from public.perfiles where user_id = p_analista and activo and rol in ('control_doc', 'gerente_cd')) then
        raise exception 'Ese usuario no es analista de Control documental';
    end if;
    update public.propuestas set cd_analista = p_analista, cd_asignado_en = now(), cd_asignado_por = public._quien()
     where id_propuesta = p_id;
    perform public._cd_avisar_asignacion(p_id, p_analista);
    return json_build_object('id_propuesta', p_id, 'analista', p_analista);
end $$;

-- ---------- Bandeja de validación ----------
create or replace function public.cd_por_validar(p_todas boolean default false)
returns table (id_propuesta text, fecha timestamptz, usuario text, vendedor uuid, comprador text, tipo_venta text,
               capital numeric, valor_venta numeric, partidas bigint, vence timestamptz, revisada_por text, revisada_en timestamptz,
               cd_analista uuid, analista text, cd_asignado_en timestamptz, estatus text, cd_validada_por text, cd_validada_en timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_todo boolean := public._cd_es_gerente() or public._cd_rol() in ('validador', 'gerente');
begin
    perform public._cd_ver();
    return query
    select p.id_propuesta, p.fecha, p.usuario, p.user_id, p.comprador, p.tipo_venta, p.capital, p.valor_venta,
           (select count(*) from public.apartados_activos a where a.id_propuesta = p.id_propuesta),
           p.vence, p.revisada_por, p.revisada_en, p.cd_analista,
           (select coalesce(nullif(trim(x.nombre), ''), x.email) from public.perfiles x where x.user_id = p.cd_analista),
           p.cd_asignado_en, p.estatus, p.cd_validada_por, p.cd_validada_en
      from public.propuestas p
     where (p.estatus = 'EN CONTROL DOCUMENTAL' or (p_todas and p.cd_validada_en is not null and p.cd_validada_en > now() - interval '30 days'))
       and (v_todo or p.cd_analista = auth.uid())
     order by (p.estatus = 'EN CONTROL DOCUMENTAL') desc, p.vence nulls last, p.fecha;
end $$;

-- Detalle de la propuesta con el cruce contra la base de expedientes
create or replace function public.cd_validacion_detalle(p_id text)
returns table (tipo text, vgroupid text, vreference text, nombre text, estado text, municipio text, capital numeric,
               expediente_base text, en_base_expedientes boolean, expediente_texto text, con_expediente boolean, base_cargada boolean)
language plpgsql stable security definer set search_path = public as $$
declare v_jyp boolean; v_grp boolean;
begin
    perform public._cd_ver();
    if not (public._cd_puede_validar(p_id) or public._cd_rol() in ('validador', 'gerente', 'auxiliar')) then
        raise exception 'Esta venta no está asignada a ti' using errcode = '42501';
    end if;
    v_jyp := exists (select 1 from public.cd_expedientes where cartera = 'JyP');
    v_grp := exists (select 1 from public.cd_expedientes where cartera = 'Grupal');
    return query
    with d as (
        select dd.tipo_cartera, dd.vgroupid, dd.vreference, dd.npendingk, dd.datos
          from public.propuesta_detalle dd where dd.id_propuesta = p_id
    ), x as (
        select d.*,
               (select e.expediente from public.cd_expedientes e
                 where e.cartera = d.tipo_cartera
                   and ((d.vreference is not null and e.vreference = d.vreference)
                        or (d.tipo_cartera = 'Grupal' and e.vgroupid = d.vgroupid and e.vreference is null))
                 limit 1) as exp_txt,
               exists (select 1 from public.cd_expedientes e
                        where e.cartera = d.tipo_cartera
                          and ((d.vreference is not null and e.vreference = d.vreference)
                               or (d.tipo_cartera = 'Grupal' and e.vgroupid = d.vgroupid and e.vreference is null))) as en_base,
               case when d.tipo_cartera = 'JyP' then v_jyp else v_grp end as cargada
          from d
    )
    select x.tipo_cartera, x.vgroupid, x.vreference,
           coalesce(x.datos->>'vName', x.datos->>'Nombre', ''), coalesce(x.datos->>'Estado', ''), coalesce(x.datos->>'Municipio', ''),
           x.npendingk, coalesce(x.datos->>'Expediente', ''), x.en_base, coalesce(x.exp_txt, ''),
           case when x.cargada then x.en_base and coalesce(x.exp_txt, '') !~* '^\s*(sin|no|faltante|pendiente)\y'
                else coalesce(x.datos->>'Expediente', '') ~* '^\s*con' end,
           x.cargada
      from x
     order by x.tipo_cartera, x.vgroupid nulls first, x.vreference;
end $$;

-- ---------- Validar: aprobar (quitando partidas sin expediente) o rechazar ----------
create or replace function public.cd_validar_propuesta(p_id text, p_aprobar boolean, p_refs text[] default '{}',
                                                       p_grupos text[] default '{}', p_comentario text default '')
returns json language plpgsql security definer set search_path = public as $$
declare v_p public.propuestas; v_quien text := public._quien(); v_n integer := 0; v_cap numeric; v_mora numeric; v_quedan integer;
begin
    perform public._exigir_activo();
    select * into v_p from public.propuestas where id_propuesta = p_id for update;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if v_p.estatus <> 'EN CONTROL DOCUMENTAL' then
        raise exception 'La propuesta % no está en Control documental (está %)', p_id, v_p.estatus;
    end if;
    if not public._cd_puede_validar(p_id) then
        raise exception 'Sólo el analista asignado o el gerente de Control documental validan esta venta' using errcode = '42501';
    end if;
    p_refs := coalesce(p_refs, '{}'); p_grupos := coalesce(p_grupos, '{}');

    if not p_aprobar then
        if coalesce(trim(p_comentario), '') = '' then raise exception 'Escribe el motivo del rechazo'; end if;
        delete from public.apartados_activos where id_propuesta = p_id;
        update public.propuestas
           set estatus = 'RECHAZADA', comentario = 'Control documental: ' || p_comentario,
               cd_validada_en = now(), cd_validada_por = v_quien, cd_comentario = p_comentario
         where id_propuesta = p_id;
        perform public._notificar(array['validador'], v_p.user_id, 'Rechazada por Control documental: ' || p_id,
            v_quien || ': ' || p_comentario || '. Sus créditos se liberaron.', 'bitacora');
        return json_build_object('id_propuesta', p_id, 'estatus', 'RECHAZADA');
    end if;

    -- Quitar partidas sin expediente
    if cardinality(p_refs) + cardinality(p_grupos) > 0 then
        delete from public.propuesta_detalle d
         where d.id_propuesta = p_id
           and ((d.tipo_cartera = 'JyP' and d.vreference = any (p_refs))
                or (d.tipo_cartera = 'Grupal' and d.vgroupid = any (p_grupos)));
        delete from public.apartados_activos a
         where a.id_propuesta = p_id
           and a.clave = any (array(select 'J:' || x from unnest(p_refs) x) || array(select 'G:' || x from unnest(p_grupos) x));
        get diagnostics v_n = row_count;
        select count(*) into v_quedan from public.apartados_activos where id_propuesta = p_id;
        if v_quedan = 0 then raise exception 'No puedes quitar todas las partidas; mejor rechaza la venta'; end if;
        select coalesce(sum(d.npendingk), 0), avg(coalesce(j.dias, g.dias))
          into v_cap, v_mora
          from public.propuesta_detalle d
          left join public.cartera_jyp j on d.tipo_cartera = 'JyP' and j.vreference = d.vreference
          left join public.cartera_grupal g on d.tipo_cartera = 'Grupal' and g.vgroupid = d.vgroupid and g.vreference = d.vreference
         where d.id_propuesta = p_id;
        update public.propuestas
           set capital = round(v_cap, 2), valor_venta = round(v_cap * centavos, 2),
               dias_mora = coalesce(round(v_mora, 1), dias_mora), partidas_quitadas = partidas_quitadas + v_n
         where id_propuesta = p_id;
    end if;

    update public.propuestas
       set estatus = 'APROBADA', cd_validada_en = now(), cd_validada_por = v_quien,
           cd_comentario = nullif(trim(p_comentario), '')
     where id_propuesta = p_id;
    select * into v_p from public.propuestas where id_propuesta = p_id;

    perform public._notificar(array['auxiliar'], null, 'Venta lista para sub base: ' || p_id,
        format('Control documental (%s) validó los expedientes. Capital %s%s.', v_quien,
               to_char(v_p.capital, 'FM$999,999,990.00'), case when v_n > 0 then format(' · quitó %s partida(s) sin expediente', v_n) else '' end),
        'subbases');
    perform public._notificar(array['validador'], v_p.user_id, 'Aprobada por Control documental: ' || p_id,
        format('%s validó expedientes%s. Pasa al auxiliar de venta.', v_quien,
               case when v_n > 0 then format(' y quitó %s partida(s) sin expediente', v_n) else '' end), 'bitacora');
    return json_build_object('id_propuesta', p_id, 'estatus', 'APROBADA', 'quitadas', v_n, 'capital', v_p.capital);
end $$;

-- ---------- El validador ahora manda a Control documental ----------
create or replace function public.revisar_propuesta(p_id text, p_aprobar boolean, p_comentario text default '')
returns json language plpgsql security definer set search_path = public as $$
declare v_p public.propuestas; v_quien text; v_estatus text; v_analista uuid;
begin
    perform public._exigir_rol(array['validador'], 'revisar propuestas');
    select * into v_p from public.propuestas where id_propuesta = p_id for update;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if v_p.estatus <> 'EN REVISIÓN' then
        raise exception 'La propuesta % ya no está en revisión (está %)', p_id, v_p.estatus;
    end if;
    if not p_aprobar and coalesce(trim(p_comentario), '') = '' then
        raise exception 'Escribe el motivo del rechazo';
    end if;
    select coalesce(nombre, email) into v_quien from public.perfiles where user_id = auth.uid();
    v_estatus := case when p_aprobar then 'EN CONTROL DOCUMENTAL' else 'RECHAZADA' end;

    if not p_aprobar then
        delete from public.apartados_activos where id_propuesta = p_id;
    else
        select a.analista into v_analista from public.cd_analista_vendedor a
          join public.perfiles x on x.user_id = a.analista and x.activo
         where a.vendedor = v_p.user_id;
    end if;
    update public.propuestas
       set estatus = v_estatus, revisada_en = now(), revisada_por = v_quien, comentario = p_comentario,
           cd_analista = v_analista, cd_asignado_en = case when v_analista is not null then now() end,
           cd_asignado_por = case when v_analista is not null then 'Automática por vendedor' end
     where id_propuesta = p_id;

    if p_aprobar then
        perform public._notificar(array['gerente_cd'], null, 'Venta para Control documental: ' || p_id,
            format('%s · %s · capital %s. %s', v_p.usuario, coalesce(nullif(v_p.comprador, ''), 'sin comprador'),
                   to_char(v_p.capital, 'FM$999,999,990.00'),
                   case when v_analista is null then 'Asígnala a un analista.' else 'Asignada por vendedor.' end), 'control_doc');
        perform public._cd_avisar_asignacion(p_id, v_analista);
        perform public._notificar(null, v_p.user_id, 'Aprobada por validador: ' || p_id,
            'Revisó ' || v_quien || '. Pasa a Control documental para validar expedientes.', 'bitacora');
    else
        perform public._notificar(null, v_p.user_id, 'Propuesta rechazada: ' || p_id,
            v_quien || ': ' || p_comentario, 'bitacora');
    end if;
    return json_build_object('id_propuesta', p_id, 'estatus', v_estatus, 'analista', v_analista);
end $$;

-- ---------- Bitácora de eventos: nombres del paso nuevo ----------
do $$
declare d text;
begin
    d := pg_get_functiondef('public.tg_propuesta_evento()'::regprocedure);
    if d not like '%EN CONTROL DOCUMENTAL%' then
        d := replace(d, 'when ''EN REVISIÓN'' then ''Regresa a revisión'' else new.estatus end,',
                        'when ''EN REVISIÓN'' then ''Regresa a revisión''
                             when ''EN CONTROL DOCUMENTAL'' then ''Aprobada por validador · pasa a Control documental'' else new.estatus end,');
        d := replace(d, 'when ''APROBADA'' then nullif(new.comentario, '''')',
                        'when ''APROBADA'' then coalesce(''Control documental: '' || nullif(new.cd_validada_por, ''''), nullif(new.comentario, ''''))');
        d := replace(d, 'case when new.partidas_quitadas > old.partidas_quitadas then ''Partidas quitadas por el validador''',
                        'case when new.partidas_quitadas > old.partidas_quitadas and old.estatus = ''EN CONTROL DOCUMENTAL'' then ''Partidas sin expediente quitadas por Control documental''
                 when new.partidas_quitadas > old.partidas_quitadas then ''Partidas quitadas por el validador''');
        execute d;
    end if;
end $$;

-- ---------- El paso nuevo cuenta en las reglas que ya existían ----------
do $$
declare f text; d text; n text;
begin
    foreach f in array array['admin_reparar_propuesta', 'admin_revertir_restitucion', 'complementar_propuesta',
                             'liberar', 'portal_aceptar', 'propuesta_final'] loop
        for d in select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                  where s.nspname = 'public' and p.proname = f loop
            if d like '%EN CONTROL DOCUMENTAL%' then continue; end if;
            n := d;
            n := replace(n, 'not in (''EN REVISIÓN'', ''APROBADA'', ''EN VENTA'', ''APARTADA'')',
                            'not in (''EN REVISIÓN'', ''EN CONTROL DOCUMENTAL'', ''APROBADA'', ''EN VENTA'', ''APARTADA'')');
            n := replace(n, 'in (''APROBADA'', ''EN VENTA'') then ''EN REVISIÓN''',
                            'in (''EN CONTROL DOCUMENTAL'', ''APROBADA'', ''EN VENTA'') then ''EN REVISIÓN''');
            n := replace(n, 'not in (''EN REVISIÓN'', ''APROBADA'', ''APARTADA'')',
                            'not in (''EN REVISIÓN'', ''EN CONTROL DOCUMENTAL'', ''APROBADA'', ''APARTADA'')');
            n := replace(n, 'not in (''EN REVISIÓN'', ''APROBADA'')', 'not in (''EN REVISIÓN'', ''EN CONTROL DOCUMENTAL'', ''APROBADA'')');
            n := replace(n, 'if v_estatus in (''EN REVISIÓN'', ''APROBADA'')', 'if v_estatus in (''EN REVISIÓN'', ''EN CONTROL DOCUMENTAL'', ''APROBADA'')');
            n := replace(n, 'not in (''EN REVISIÓN'', ''APARTADA'', ''EN CONFLICTO'')',
                            'not in (''EN REVISIÓN'', ''EN CONTROL DOCUMENTAL'', ''APARTADA'', ''EN CONFLICTO'')');
            n := replace(n, 'if v_p.estatus = ''EN REVISIÓN'' then
        perform public._notificar(array[''validador'']',
                            'if v_p.estatus in (''EN REVISIÓN'', ''EN CONTROL DOCUMENTAL'') then
        perform public._notificar(array[''validador'', ''gerente_cd'']');
            if n <> d then execute n; end if;
        end loop;
    end loop;
end $$;

-- ---------- Vigencia: 5 días de propuesto a aprobado (incluye Control documental) ----------
create or replace function public.expirar_propuestas()
returns integer language plpgsql security definer set search_path = public as $$
declare p record; n integer := 0; v_dias int := public._num_config('propuesta_vigencia_dias', 5)::int;
begin
    for p in select * from public.propuestas where estatus in ('EN REVISIÓN', 'EN CONTROL DOCUMENTAL') and not aviso_vence
                and vence > now() and vence <= now() + interval '24 hours' for update skip locked loop
        update public.propuestas set aviso_vence = true where id_propuesta = p.id_propuesta;
        if p.user_id is not null then
            insert into public.notificaciones (user_id, titulo, mensaje, enlace)
            values (p.user_id, 'Vence pronto: ' || p.id_propuesta,
                    format('Si no se aprueba antes del %s, sus créditos se liberan.', public._fmt_mx(p.vence)), 'bitacora');
        end if;
        if p.estatus = 'EN REVISIÓN' then
            perform public._notificar(array['validador'], null, 'Por vencer: ' || p.id_propuesta,
                format('%s · %s · vence el %s. Revísala para que no se liberen sus créditos.', p.usuario, coalesce(p.comprador, ''), public._fmt_mx(p.vence)), 'revision');
        else
            perform public._notificar(array['gerente_cd'], p.cd_analista, 'Por vencer en Control documental: ' || p.id_propuesta,
                format('%s · %s · vence el %s. Valida los expedientes para que no se liberen sus créditos.', p.usuario, coalesce(p.comprador, ''), public._fmt_mx(p.vence)), 'control_doc');
        end if;
    end loop;
    for p in select * from public.propuestas where estatus in ('EN REVISIÓN', 'EN CONTROL DOCUMENTAL') and vence <= now() for update skip locked loop
        delete from public.apartados_activos where id_propuesta = p.id_propuesta;
        update public.propuestas
           set estatus = 'LIBERADA', liberada_en = now(), liberada_por = 'Sistema (vigencia)',
               motivo = format('Vencida: no se aprobó en %s días%s', v_dias,
                               case when p.estatus = 'EN CONTROL DOCUMENTAL' then ' (estaba en Control documental)' else '' end)
         where id_propuesta = p.id_propuesta;
        if p.user_id is not null then
            insert into public.notificaciones (user_id, titulo, mensaje, enlace)
            values (p.user_id, 'Propuesta vencida: ' || p.id_propuesta,
                    format('No se aprobó en %s días; sus créditos se liberaron y vuelven a estar disponibles.', v_dias), 'bitacora');
        end if;
        perform public._notificar(case when p.estatus = 'EN REVISIÓN' then array['validador'] else array['validador', 'gerente_cd'] end,
            p.cd_analista, 'Propuesta vencida: ' || p.id_propuesta,
            format('%s · %s · capital %s. Se liberaron sus créditos por no aprobarse en %s días.', p.usuario, coalesce(p.comprador, ''),
                   to_char(coalesce(p.capital, 0), 'FM$999,999,990.00'), v_dias), 'bitacora');
        n := n + 1;
    end loop;
    return n;
end $$;

-- ---------- Permisos ----------
do $$
declare f text;
begin
    foreach f in array array['cd_expedientes_iniciar(text,text)', 'cd_expedientes_subir(text,text,jsonb)', 'cd_expedientes_resumen()',
                             'cd_analistas()', 'cd_vendedores_analistas()', 'cd_asignar_vendedor(uuid,uuid)', 'cd_asignar(text,uuid)',
                             'cd_por_validar(boolean)', 'cd_validacion_detalle(text)',
                             'cd_validar_propuesta(text,boolean,text[],text[],text)', 'revisar_propuesta(text,boolean,text)'] loop
        execute format('revoke all on function public.%s from public, anon', f);
        execute format('grant execute on function public.%s to authenticated', f);
    end loop;
    foreach f in array array['_cd_rol()', '_cd_es_gerente()', '_cd_puede_validar(text)', '_cd_avisar_asignacion(text,uuid)'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
    end loop;
end $$;
