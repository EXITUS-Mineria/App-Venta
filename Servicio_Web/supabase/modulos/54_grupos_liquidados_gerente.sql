-- ============================================================
-- 54 · Vigencia 5 días · Integrantes liquidados/cerrados · Entregar/regresar en Control documental
--      · Perfil Gerente de venta · Excel de créditos vendidos
--
-- 1) Vigencia de las propuestas: 5 días naturales (config propuesta_vigencia_dias).
-- 2) Grupal: sólo se vende lo ACTIVO. Al cargar la base, los integrantes con vEstatCred distinto de «Activo»
--    (liquidado, cerrado, cancelado…) NO entran a cartera_grupal (no salen en disponible) y se guardan en
--    grupal_no_vendibles. Cada integrante activo guarda el tamaño del grupo (columna Integrantes de la base),
--    su nombre y su valor pagaré (nTAmount). Grupo completo = activos = Integrantes; si no, los que faltan son
--    liquidados/cerrados (estén o no en la base).
--    buscar_grupos devuelve además integrantes_grupo, no_vendibles y completo; grupos_detalle(p_grupos) da el
--    desglose de integrantes (activos con valor pagaré y los que no se venden).
-- 3) Base final (layout_propuesta): el grupo va entero; cada renglón trae «Vender» = SÍ / NO y el motivo, para que
--    no se demande a liquidados.
-- 4) Control documental: cd_partidas.entrega = 'entregar' | 'regresar'. Los integrantes no vendibles de los grupos
--    vendidos se agregan como 'regresar'; cd_bandeja da créditos/pagarés a entregar, a regresar y los que no
--    vienen en la base.
-- 5) Rol «gerente» (Gerente de venta de cartera): ve y hace todo, menos subir bases y exclusiones, usuarios,
--    sub bases y brokers (además de ocultarse en el menú, esas funciones lo rechazan).
-- 6) ventas_creditos_vendidos(): todos los créditos vendidos para el Excel del gerente.
-- Idempotente.
-- ============================================================

-- ---------- 1) vigencia 5 días ----------
insert into public.config_app (clave, valor) values ('propuesta_vigencia_dias', '5'::jsonb)
on conflict (clave) do update set valor = '5'::jsonb;

create or replace function public._tg_propuesta_vigencia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.estatus = 'EN REVISIÓN' and new.vence is null then
        new.vence := coalesce(new.fecha, now()) + make_interval(days => public._num_config('propuesta_vigencia_dias', 5)::int);
    end if;
    return new;
end $$;

create or replace function public._tg_propuesta_vigencia_upd() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.estatus = 'EN REVISIÓN' and old.estatus is distinct from 'EN REVISIÓN' then
        new.vence := now() + make_interval(days => public._num_config('propuesta_vigencia_dias', 5)::int);
        new.aviso_vence := false;
    end if;
    return new;
end $$;

create or replace function public._tg_propuesta_vigencia_aviso() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.estatus = 'EN REVISIÓN' and new.vence is not null and new.user_id is not null then
        insert into public.notificaciones (user_id, titulo, mensaje, enlace)
        values (new.user_id, 'Apartado vigente: ' || new.id_propuesta,
                format('Tus créditos quedan apartados hasta el %s (%s días naturales). Si la propuesta no se aprueba antes, se liberan solos.',
                       public._fmt_mx(new.vence), public._num_config('propuesta_vigencia_dias', 5)::int),
                'bitacora');
    end if;
    return null;
end $$;

-- ---------- 2) integrantes liquidados / cerrados ----------
alter table public.cartera_grupal add column if not exists integrantes_grupo integer;
alter table public.cartera_grupal add column if not exists valor_pagare numeric;
alter table public.cartera_grupal add column if not exists nombre text;

create table if not exists public.grupal_no_vendibles (
    vgroupid     text not null,
    vreference   text not null,
    nombre       text,
    estatus_cred text,
    npendingk    numeric,
    valor_pagare numeric,
    datos        jsonb,
    primary key (vgroupid, vreference)
);
alter table public.grupal_no_vendibles enable row level security;
revoke all on public.grupal_no_vendibles from anon, authenticated;

create or replace function public._es_activo_cred(p text) returns boolean
language sql immutable as $$ select p is null or trim(p) = '' or upper(trim(p)) like 'ACTIV%' or upper(trim(p)) = 'VIGENTE' $$;

create or replace function public.cargar_cartera_desde_tablas() returns json
language plpgsql volatile security definer set search_path = public as $$
declare v_jyp integer; v_grp integer; v_nov integer; v_cols_jyp text[]; v_cols_grp text[];
begin
    select array_agg(column_name::text order by ordinal_position) into v_cols_jyp
      from information_schema.columns where table_schema = 'public' and table_name = 'BASE_JYP';
    select array_agg(column_name::text order by ordinal_position) into v_cols_grp
      from information_schema.columns where table_schema = 'public' and table_name = 'BASE_GRUPAL';
    if v_cols_jyp is null or v_cols_grp is null then
        raise exception 'No existen las tablas BASE_JYP y BASE_GRUPAL';
    end if;

    -- JyP: sólo créditos activos
    truncate public.cartera_jyp;
    insert into public.cartera_jyp (vreference, estado, municipio, colonia, dias, npendingk, estatus_base)
    select distinct on (b."vReference")
           b."vReference", b."Estado", b."Municipio",
           nullif(trim(coalesce(to_jsonb(b)->>'Colonia', to_jsonb(b)->>'COLONIA', to_jsonb(b)->>'vColonia', to_jsonb(b)->>'Colonia_cliente')), ''),
           public._num(b."iDays"::text), coalesce(public._num(b."nPendingK"::text), 0), b."Estatus"
      from public."BASE_JYP" b
     where nullif(trim(b."vReference"), '') is not null
       and public._es_activo_cred(coalesce(to_jsonb(b)->>'vEstatCred_y', to_jsonb(b)->>'vEstatCred_x', to_jsonb(b)->>'vEstatCred'))
     order by b."vReference";
    get diagnostics v_jyp = row_count;

    -- Grupal: integrantes activos a la cartera; liquidados / cerrados aparte (no se venden)
    truncate public.grupal_no_vendibles;
    insert into public.grupal_no_vendibles (vgroupid, vreference, nombre, estatus_cred, npendingk, valor_pagare, datos)
    select distinct on (b."vGroupId", b."vReference")
           b."vGroupId", b."vReference", to_jsonb(b)->>'vName', to_jsonb(b)->>'vEstatCred',
           public._num(b."nPendingK"::text), public._num(to_jsonb(b)->>'nTAmount'), to_jsonb(b)
      from public."BASE_GRUPAL" b
     where nullif(trim(b."vGroupId"), '') is not null and nullif(trim(b."vReference"), '') is not null
       and not public._es_activo_cred(to_jsonb(b)->>'vEstatCred')
     order by b."vGroupId", b."vReference";
    get diagnostics v_nov = row_count;

    truncate public.cartera_grupal restart identity;
    insert into public.cartera_grupal (vgroupid, vreference, estado, municipio, colonia, dias, npendingk, estatus_base,
                                       integrantes_grupo, valor_pagare, nombre)
    select distinct on (b."vGroupId", b."vReference", b."iCredId")
           b."vGroupId", b."vReference", b."Estado", b."Municipio",
           nullif(trim(coalesce(to_jsonb(b)->>'Colonia', to_jsonb(b)->>'COLONIA', to_jsonb(b)->>'vColonia', to_jsonb(b)->>'Colonia_cliente')), ''),
           coalesce(public._num(b."Diasatraso_hoy"::text), public._num(to_jsonb(b)->>'dias hoy')),
           coalesce(public._num(b."nPendingK"::text), 0), b."Estatus",
           public._num(to_jsonb(b)->>'Integrantes')::int, public._num(to_jsonb(b)->>'nTAmount'), to_jsonb(b)->>'vName'
      from public."BASE_GRUPAL" b
     where nullif(trim(b."vGroupId"), '') is not null and nullif(trim(b."vReference"), '') is not null
       and public._es_activo_cred(to_jsonb(b)->>'vEstatCred')
     order by b."vGroupId", b."vReference", b."iCredId";
    get diagnostics v_grp = row_count;

    insert into public.cargas (cartera, archivo, filas, columnas, usuario)
    values ('JyP', 'BASE_JYP (Supabase)', v_jyp, v_cols_jyp, coalesce(auth.email(), current_user)),
           ('Grupal', 'BASE_GRUPAL (Supabase)', v_grp, v_cols_grp, coalesce(auth.email(), current_user));
    return json_build_object('jyp', v_jyp, 'grupal', v_grp, 'grupal_no_vendibles', v_nov);
end $$;
revoke all on function public.cargar_cartera_desde_tablas() from public, anon, authenticated;

-- Llenar los datos nuevos con la cartera ya cargada (sin recargar la base)
update public.cartera_grupal g
   set integrantes_grupo = public._num(to_jsonb(b)->>'Integrantes')::int,
       valor_pagare = public._num(to_jsonb(b)->>'nTAmount'), nombre = to_jsonb(b)->>'vName'
  from public."BASE_GRUPAL" b
 where b."vGroupId" = g.vgroupid and b."vReference" = g.vreference
   and (g.integrantes_grupo is null or g.valor_pagare is null or g.nombre is null);

-- Integrantes que no se venden de un grupo: los de la tabla + los que faltan contra «Integrantes»
create or replace function public._grupo_no_vendibles(p_grupo text) returns integer
language sql stable security definer set search_path = public as $$
    with a as (select count(*) n, max(integrantes_grupo) integ from public.cartera_grupal where vgroupid = p_grupo),
         nv as (select count(*) n from public.grupal_no_vendibles where vgroupid = p_grupo)
    select (nv.n + greatest(coalesce(a.integ, 0) - a.n - nv.n, 0))::int from a, nv
$$;

drop function if exists public.buscar_grupos(text[], text[], numeric, numeric, text[]);
create function public.buscar_grupos(p_estados text[] default null, p_municipios text[] default null,
                                     p_mora_min numeric default null, p_mora_max numeric default null, p_terminos text[] default null)
returns table (vgroupid text, integrantes bigint, estados text, municipios text, colonias text, dias_promedio numeric,
               capital numeric, disponible boolean, integrantes_grupo integer, no_vendibles integer, completo boolean, valor_pagare numeric)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    return query
    with ids as (
        select distinct g.vgroupid
        from public.cartera_grupal g
        where (p_estados is null or cardinality(p_estados) = 0 or g.estado_n = any (p_estados))
          and (p_municipios is null or cardinality(p_municipios) = 0 or g.municipio_n = any (p_municipios))
          and (p_terminos is null or cardinality(p_terminos) = 0
               or public._coincide(g.vgroupid, p_terminos) or public._coincide(g.vreference, p_terminos))
    ), nv as (
        select x.vgroupid, count(*)::int n from public.grupal_no_vendibles x join ids using (vgroupid) group by x.vgroupid
    ), res as (
        select g.vgroupid,
               count(*) as integrantes,
               string_agg(distinct nullif(trim(g.estado), ''), ', ') as estados,
               string_agg(distinct nullif(trim(g.municipio), ''), ', ') as municipios,
               string_agg(distinct nullif(trim(g.colonia), ''), ', ') as colonias,
               round(avg(g.dias), 1) as dias_promedio,
               round(sum(g.npendingk), 2) as capital,
               bool_and(g.disponible)
                 and not exists (select 1 from public.apartados_activos a where a.clave = 'G:' || g.vgroupid)
                 and not exists (select 1 from public.bloqueados b where b.clave = 'G:' || g.vgroupid)
                 as disponible,
               max(g.integrantes_grupo) as integ,
               round(sum(g.valor_pagare), 2) as valor_pagare
        from public.cartera_grupal g join ids using (vgroupid)
        group by g.vgroupid
    )
    select r.vgroupid, r.integrantes, r.estados, r.municipios, r.colonias, r.dias_promedio, r.capital, r.disponible,
           coalesce(r.integ, (r.integrantes + coalesce(nv.n, 0))::int),
           (coalesce(nv.n, 0) + greatest(coalesce(r.integ, 0) - r.integrantes::int - coalesce(nv.n, 0), 0))::int,
           (coalesce(nv.n, 0) + greatest(coalesce(r.integ, 0) - r.integrantes::int - coalesce(nv.n, 0), 0)) = 0,
           r.valor_pagare
      from res r left join nv using (vgroupid)
     where (p_mora_min is null or r.dias_promedio >= p_mora_min)
       and (p_mora_max is null or r.dias_promedio <= p_mora_max)
     order by r.disponible desc, r.vgroupid;
end $$;
revoke all on function public.buscar_grupos(text[], text[], numeric, numeric, text[]) from public, anon;
grant execute on function public.buscar_grupos(text[], text[], numeric, numeric, text[]) to authenticated;

-- Desglose de integrantes de uno o varios grupos
create or replace function public.grupos_detalle(p_grupos text[])
returns table (vgroupid text, vreference text, nombre text, estatus text, vendible boolean, capital numeric,
               valor_pagare numeric, dias numeric, disponible boolean, integrantes_grupo integer, sin_registro integer)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    return query
    with act as (
        select g.vgroupid, g.vreference, g.nombre, 'Activo'::text estatus, true vendible, g.npendingk capital, g.valor_pagare,
               g.dias, g.disponible, g.integrantes_grupo
          from public.cartera_grupal g where g.vgroupid = any (p_grupos)
    ), nov as (
        select x.vgroupid, x.vreference, x.nombre, coalesce(nullif(trim(x.estatus_cred), ''), 'No activo'), false, x.npendingk,
               x.valor_pagare, null::numeric, false, null::int
          from public.grupal_no_vendibles x where x.vgroupid = any (p_grupos)
    ), todo as (select * from act union all select * from nov),
    conteo as (select t.vgroupid, count(*)::int n, max(t.integrantes_grupo) integ from todo t group by t.vgroupid)
    select t.vgroupid, t.vreference, t.nombre, t.estatus, t.vendible, t.capital, t.valor_pagare, t.dias, t.disponible,
           c.integ, greatest(coalesce(c.integ, 0) - c.n, 0)
      from todo t join conteo c using (vgroupid)
     order by t.vgroupid, t.vendible desc, t.vreference;
end $$;
revoke all on function public.grupos_detalle(text[]) from public, anon;
grant execute on function public.grupos_detalle(text[]) to authenticated;

-- ---------- 3) base final con el grupo entero marcado ----------
create or replace function public.layout_propuesta(p_id text)
returns table (tipo_cartera text, datos jsonb, columnas text[])
language plpgsql stable security definer set search_path = public as $$
declare v_p public.propuestas;
begin
    perform public._exigir_activo();
    select * into v_p from public.propuestas where id_propuesta = p_id;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if not public.tiene_rol(array['auxiliar', 'validador'])
       and not (v_p.user_id = auth.uid() and v_p.estatus in ('APROBADA', 'EN VENTA', 'APARTADA')) then
        raise exception 'La base final se puede descargar cuando la venta está aprobada (está %)', v_p.estatus
            using errcode = '42501';
    end if;
    return query
    with cols as (select c.cartera, c.columnas from public.cargas c
                   where c.id in (select max(id) from public.cargas group by cartera))
    select d.tipo_cartera,
           coalesce(d.datos, '{}'::jsonb) || case when d.tipo_cartera = 'Grupal'
               then jsonb_build_object('Vender', 'SÍ', 'MotivoNoVender', '') else '{}'::jsonb end,
           (select c.columnas from cols c where c.cartera = d.tipo_cartera)
      from public.propuesta_detalle d where d.id_propuesta = p_id
    union all
    select 'Grupal'::text,
           coalesce(x.datos, jsonb_build_object('vGroupId', x.vgroupid, 'vReference', x.vreference, 'vName', x.nombre))
             || jsonb_build_object('Vender', 'NO', 'MotivoNoVender', coalesce(nullif(trim(x.estatus_cred), ''), 'No activo') || ' — no se vende ni se cobra'),
           (select c.columnas from cols c where c.cartera = 'Grupal')
      from public.grupal_no_vendibles x
     where x.vgroupid in (select d.vgroupid from public.propuesta_detalle d where d.id_propuesta = p_id and d.tipo_cartera = 'Grupal');
end $$;

-- ---------- 4) Control documental: entregar / regresar ----------
alter table public.cd_partidas add column if not exists entrega text not null default 'entregar';
alter table public.cd_partidas drop constraint if exists cd_partidas_entrega_check;
alter table public.cd_partidas add constraint cd_partidas_entrega_check check (entrega in ('entregar', 'regresar'));

create or replace function public._cd_regresar(p_folio text) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare n integer;
begin
    insert into public.cd_partidas (folio, tipo, vgroupid, vreference, nombre, capital, expediente_base, entrega)
    select p_folio, 'Grupal', x.vgroupid, x.vreference, x.nombre, round(x.npendingk, 2), x.datos->>'Expediente', 'regresar'
      from public.grupal_no_vendibles x
     where x.vgroupid in (select p.vgroupid from public.cd_partidas p where p.folio = p_folio and p.vgroupid is not null)
    on conflict (folio, vreference) do nothing;
    get diagnostics n = row_count;
    return n;
end $$;

create or replace function public._cd_preparar(p_folio text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare f public.funnel_ventas; v_nueva boolean := false;
begin
    select * into f from public.funnel_ventas where folio = p_folio;
    if not found then return false; end if;
    insert into public.cd_ventas (folio) values (p_folio) on conflict (folio) do nothing;
    v_nueva := found;
    if not exists (select 1 from public.cd_partidas where folio = p_folio) then
        if f.id_propuesta is not null and exists (select 1 from public.propuesta_detalle d where d.id_propuesta = f.id_propuesta) then
            insert into public.cd_partidas (folio, tipo, vgroupid, vreference, nombre, capital, expediente_base)
            select p_folio, d.tipo_cartera, d.vgroupid, d.vreference, coalesce(d.datos->>'vName', d.datos->>'NombreCliente'),
                   round(d.npendingk, 2), d.datos->>'Expediente'
              from public.propuesta_detalle d where d.id_propuesta = f.id_propuesta and d.vreference is not null
            on conflict (folio, vreference) do nothing;
        else
            insert into public.cd_partidas (folio, tipo, vgroupid, vreference, nombre, capital, expediente_base)
            select p_folio, h.tipo, h.vgroupid, h.vreference, h.datos->>'nombre', public._num(h.datos->>'capital'), h.datos->>'expediente'
              from public.ventas_historico_detalle h where upper(h.folio) = upper(p_folio) and h.vreference is not null
            on conflict (folio, vreference) do nothing;
        end if;
        perform public._cd_regresar(p_folio);
    end if;
    return v_nueva;
end $$;

-- integrantes de los grupos vendidos que no vienen en la base (liquidados / cerrados sin renglón)
create or replace function public._cd_sin_registro(p_folio text) returns integer
language sql stable security definer set search_path = public as $$
    select coalesce(sum(greatest(coalesce(g.integ, 0) - g.n, 0)), 0)::int
      from (select p.vgroupid, count(*) n,
                   (select max(c.integrantes_grupo) from public.cartera_grupal c where c.vgroupid = p.vgroupid) integ
              from public.cd_partidas p where p.folio = p_folio and p.vgroupid is not null group by p.vgroupid) g
$$;

drop function if exists public.cd_bandeja(boolean);
create function public.cd_bandeja(p_todas boolean default false)
returns table (folio text, estatus text, recibida timestamptz, comprador text, tipo text, capital numeric, monto_venta numeric,
               fecha_venta date, vendedor text, estado text, inicio date, limite date, fecha_entrega date, fecha_solicitud date,
               observaciones text, confirmado_por text, partidas bigint, grupos bigint, exp_pendientes bigint, exp_existen bigint,
               exp_no_existen bigint, pag_pendientes bigint, alertas bigint, entregar bigint, regresar bigint, sin_registro integer)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._cd_ver();
    return query
    select c.folio, c.estatus, c.recibida, f.comprador, f.tipo, f.capital, f.monto_venta, f.fecha_venta,
           coalesce(nullif(trim(pv.nombre), ''), f.vendedor), f.estado, f.fecha_inicio_admin, f.fecha_limite_admin,
           c.fecha_entrega, c.fecha_solicitud, c.observaciones, c.confirmado_por,
           count(p.id), count(distinct p.vgroupid),
           count(p.id) filter (where p.expediente = 'pendiente'), count(p.id) filter (where p.expediente = 'existe'),
           count(p.id) filter (where p.expediente = 'no_existe'), count(p.id) filter (where p.pagare = 'pendiente'),
           (select count(*) from public._cd_alertas(c.folio)),
           count(p.id) filter (where p.entrega = 'entregar'), count(p.id) filter (where p.entrega = 'regresar'),
           public._cd_sin_registro(c.folio)
      from public.cd_ventas c
      join public.funnel_ventas f on f.folio = c.folio
      left join public.perfiles pv on pv.user_id = f.vendedor_user
      left join public.cd_partidas p on p.folio = c.folio
     where p_todas or c.estatus <> 'entregados'
     group by c.folio, c.estatus, c.recibida, f.comprador, f.tipo, f.capital, f.monto_venta, f.fecha_venta, pv.nombre, f.vendedor,
              f.estado, f.fecha_inicio_admin, f.fecha_limite_admin, c.fecha_entrega, c.fecha_solicitud, c.observaciones, c.confirmado_por
     order by case c.estatus when 'por_revisar' then 0 when 'en_revision' then 1 when 'solicitados' then 2 else 3 end,
              coalesce(c.fecha_entrega, f.fecha_limite_admin), c.recibida;
end $$;
revoke all on function public.cd_bandeja(boolean) from public, anon;
grant execute on function public.cd_bandeja(boolean) to authenticated;

drop function if exists public.cd_partidas_de(text);
create function public.cd_partidas_de(p_folio text)
returns table (id bigint, tipo text, vgroupid text, vreference text, nombre text, capital numeric, expediente_base text, alerta text,
               expediente text, pagare text, comentario text, actualizado timestamptz, actualizado_por text, entrega text)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._cd_ver();
    return query
    select p.id, p.tipo, p.vgroupid, p.vreference, p.nombre, p.capital, p.expediente_base, a.alerta,
           p.expediente, p.pagare, p.comentario, p.actualizado, p.actualizado_por, p.entrega
      from public.cd_partidas p left join public._cd_alertas(p_folio) a on a.vreference = p.vreference
     where p.folio = p_folio
     order by (a.alerta is null), p.entrega, p.tipo, p.vgroupid nulls first, p.vreference;
end $$;
revoke all on function public.cd_partidas_de(text) from public, anon;
grant execute on function public.cd_partidas_de(text) to authenticated;

-- ventas que ya están en Control documental
select public._cd_regresar(folio) from public.cd_ventas;

-- ---------- 5) rol Gerente de venta ----------
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol = any (array['vendedor', 'validador', 'auxiliar', 'control_doc',
    'admin', 'gerente', 'comprador', 'abogado', 'coord_juridico', 'broker']));

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.perfiles where user_id = auth.uid() and activo and rol in ('admin', 'validador', 'gerente'))
$$;
create or replace function public.tiene_rol(p_roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.perfiles where user_id = auth.uid() and activo
                   and (rol in ('admin', 'validador', 'gerente') or rol = any (p_roles)))
$$;

create or replace function public._no_gerente() returns void
language plpgsql stable security definer set search_path = public as $$
begin
    if exists (select 1 from public.perfiles where user_id = auth.uid() and rol = 'gerente') then
        raise exception 'El Gerente de venta no tiene acceso a esta función (subir bases, usuarios, sub bases o brokers)' using errcode = '42501';
    end if;
end $$;

-- el rol se puede dar de alta / asignar desde Usuarios
do $$
declare f record; v_src text;
begin
    for f in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('admin_crear_usuario', 'admin_editar_usuario') loop
        v_src := pg_get_functiondef(f.oid);
        if v_src !~ '''gerente''' then
            v_src := replace(v_src, '''control_doc'', ''admin''', '''control_doc'', ''admin'', ''gerente''');
            execute v_src;
        end if;
    end loop;
end $$;

-- funciones vedadas al gerente: se les antepone perform _no_gerente()
do $$
declare f record; v_src text;
begin
    for f in select p.oid, p.proname from pg_proc p join pg_language l on l.oid = p.prolang
              where p.pronamespace = 'public'::regnamespace and l.lanname = 'plpgsql'
                and p.prosrc !~ '_no_gerente'
                and (p.proname in ('admin_crear_usuario', 'admin_editar_usuario', 'admin_actualizar_usuario', 'admin_cambiar_clave',
                                   'accesos_usuario', 'accesos_resumen', 'generar_sub_base',
                                   'bases_iniciar', 'bases_subir', 'bases_terminar', 'bases_cancelar',
                                   'exclusiones_cargar', 'exclusiones_aplicar', 'exclusiones_fuera',
                                   'brokers_lista', 'brokers_propuestas', 'broker_guardar', 'broker_crear_acceso', 'broker_validar',
                                   'broker_revisar_documento', 'broker_responder_propuesta')) loop
        v_src := pg_get_functiondef(f.oid);
        v_src := regexp_replace(v_src, '(\$function\$.*?\m[Bb][Ee][Gg][Ii][Nn]\M)', '\1' || E'\n    perform public._no_gerente();');
        execute v_src;
    end loop;
end $$;

-- ---------- 6) Excel de créditos vendidos ----------
create or replace function public.ventas_creditos_vendidos()
returns table (folio text, fecha_venta date, mes text, comprador text, vendedor text, tipo text, vgroupid text, vreference text,
               nombre text, estado text, municipio text, capital numeric, capital_venta numeric, monto_venta numeric,
               estatus_md text, estatus_control_doc text, estatus_juridico text, estatus_final text, fuente text)
language plpgsql stable security definer set search_path = public as $$
begin
    if not public.es_admin() then raise exception 'Sólo Gerente de venta o maestros' using errcode = '42501'; end if;
    return query
    select h.folio, f.fecha_venta, f.mes, f.comprador, coalesce(nullif(trim(pv.nombre), ''), f.vendedor), h.tipo, h.vgroupid, h.vreference,
           d.datos->>'nombre', f.estado, f.municipios, h.npendingk, f.capital, f.monto_venta,
           f.estatus_md, f.estatus_control_doc, f.estatus_juridico, f.estatus_final, h.fuente
      from public.ventas_historico_creditos h
      join public.funnel_ventas f on f.folio = h.folio
      left join public.perfiles pv on pv.user_id = f.vendedor_user
      left join lateral (select x.datos from public.ventas_historico_detalle x
                          where x.folio = h.folio and x.vreference is not distinct from h.vreference limit 1) d on true
     where f.estatus_venta = 'Vendida'
     order by f.fecha_venta nulls last, h.folio, h.vgroupid nulls first, h.vreference;
end $$;
revoke all on function public.ventas_creditos_vendidos() from public, anon;
grant execute on function public.ventas_creditos_vendidos() to authenticated;

notify pgrst, 'reload schema';
