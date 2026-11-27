-- ============================================================
-- 1) VIGENCIA DE PROPUESTAS: una propuesta EN REVISIÓN tiene N días (config propuesta_vigencia_dias = 3)
--    para aprobarse. Al apartar se avisa la vigencia; 24 h antes se recuerda; al vencer se liberan los
--    créditos solos (pg_cron cada 15 min → expirar_propuestas) y se avisa al vendedor y a validadores/admin.
-- 2) VENDEDORES DEL FUNNEL ↔ USUARIOS: el administrador liga el nombre con que aparece el vendedor en el
--    Funnel (SharePoint) con su usuario; sus ventas pasan a ser suyas (dashboard, funnel). Las nuevas se ligan solas.
-- 3) PAGOS DESDE MOTHERDUCK (cobranza_db.lpagos, columna «Ref Pag» = vReference): el servidor de Railway
--    (sync_pagos.js, con la service key) manda los pagos desde la fecha de corte de la base vigente.
--    El crédito pagado sale de lo disponible (exclusión «Retirado por pago») y se quita de cualquier propuesta
--    apartada o en proceso, salvo que la venta ya esté Vendida. Avisa a validadores/admin y al vendedor.
-- Requiere 42 (exclusiones) y 31 (funnel responsable). Idempotente.
-- ============================================================

-- ---------- 1) vigencia ----------
alter table public.propuestas add column if not exists vence timestamptz;
alter table public.propuestas add column if not exists aviso_vence boolean not null default false;
insert into public.config_app (clave, valor, descripcion) values
    ('propuesta_vigencia_dias', '3', 'Días que tiene una propuesta EN REVISIÓN para aprobarse; después se liberan sus créditos')
on conflict (clave) do nothing;

create or replace function public._fmt_mx(t timestamptz) returns text
language sql stable set search_path = public as $$ select to_char(t at time zone 'America/Mexico_City', 'DD/MM/YYYY HH24:MI') $$;

create or replace function public._tg_propuesta_vigencia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.estatus = 'EN REVISIÓN' and new.vence is null then
        new.vence := coalesce(new.fecha, now()) + make_interval(days => public._num_config('propuesta_vigencia_dias', 3)::int);
    end if;
    return new;
end $$;
drop trigger if exists tr_propuesta_vigencia on public.propuestas;
create trigger tr_propuesta_vigencia before insert on public.propuestas for each row execute function public._tg_propuesta_vigencia();

-- Aviso al vendedor al apartar (directo: _notificar omite a quien hace la acción)
create or replace function public._tg_propuesta_vigencia_aviso() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.estatus = 'EN REVISIÓN' and new.vence is not null and new.user_id is not null then
        insert into public.notificaciones (user_id, titulo, mensaje, enlace)
        values (new.user_id, 'Apartado vigente: ' || new.id_propuesta,
                format('Tus créditos quedan apartados hasta el %s (%s días). Si la propuesta no se aprueba antes, se liberan solos.',
                       public._fmt_mx(new.vence), public._num_config('propuesta_vigencia_dias', 3)::int),
                'bitacora');
    end if;
    return null;
end $$;
drop trigger if exists tr_propuesta_vigencia_aviso on public.propuestas;
create trigger tr_propuesta_vigencia_aviso after insert on public.propuestas for each row execute function public._tg_propuesta_vigencia_aviso();

-- Si regresa a revisión, corre otra vez la vigencia
create or replace function public._tg_propuesta_vigencia_upd() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.estatus = 'EN REVISIÓN' and old.estatus is distinct from 'EN REVISIÓN' then
        new.vence := now() + make_interval(days => public._num_config('propuesta_vigencia_dias', 3)::int);
        new.aviso_vence := false;
    end if;
    return new;
end $$;
drop trigger if exists tr_propuesta_vigencia_upd on public.propuestas;
create trigger tr_propuesta_vigencia_upd before update of estatus on public.propuestas for each row execute function public._tg_propuesta_vigencia_upd();

-- Propuestas que ya estaban en revisión: corren desde hoy
update public.propuestas set vence = now() + make_interval(days => public._num_config('propuesta_vigencia_dias', 3)::int)
 where estatus = 'EN REVISIÓN' and vence is null;

create or replace function public.expirar_propuestas() returns integer
language plpgsql volatile security definer set search_path = public as $$
declare p record; n integer := 0; v_dias int := public._num_config('propuesta_vigencia_dias', 3)::int;
begin
    -- recordatorio 24 h antes
    for p in select * from public.propuestas where estatus = 'EN REVISIÓN' and not aviso_vence
                and vence > now() and vence <= now() + interval '24 hours' for update skip locked loop
        update public.propuestas set aviso_vence = true where id_propuesta = p.id_propuesta;
        if p.user_id is not null then
            insert into public.notificaciones (user_id, titulo, mensaje, enlace)
            values (p.user_id, 'Vence pronto: ' || p.id_propuesta,
                    format('Si no se aprueba antes del %s, sus créditos se liberan.', public._fmt_mx(p.vence)), 'bitacora');
        end if;
        perform public._notificar(array['validador'], null, 'Por vencer: ' || p.id_propuesta,
            format('%s · %s · vence el %s. Revísala para que no se liberen sus créditos.', p.usuario, coalesce(p.comprador, ''), public._fmt_mx(p.vence)), 'revision');
    end loop;
    -- vencidas: se liberan
    for p in select * from public.propuestas where estatus = 'EN REVISIÓN' and vence <= now() for update skip locked loop
        delete from public.apartados_activos where id_propuesta = p.id_propuesta;
        update public.propuestas
           set estatus = 'LIBERADA', liberada_en = now(), liberada_por = 'Sistema (vigencia)',
               motivo = format('Vencida: no se aprobó en %s días', v_dias)
         where id_propuesta = p.id_propuesta;
        if p.user_id is not null then
            insert into public.notificaciones (user_id, titulo, mensaje, enlace)
            values (p.user_id, 'Propuesta vencida: ' || p.id_propuesta,
                    format('No se aprobó en %s días; sus créditos se liberaron y vuelven a estar disponibles.', v_dias), 'bitacora');
        end if;
        perform public._notificar(array['validador'], null, 'Propuesta vencida: ' || p.id_propuesta,
            format('%s · %s · capital %s. Se liberaron sus créditos por no aprobarse en %s días.', p.usuario, coalesce(p.comprador, ''),
                   to_char(coalesce(p.capital, 0), 'FM$999,999,990.00'), v_dias), 'bitacora');
        n := n + 1;
    end loop;
    return n;
end $$;
revoke all on function public.expirar_propuestas() from public, anon, authenticated;

-- ---------- 2) vendedores del Funnel ↔ usuarios ----------
create or replace function public._nombre_n(t text) returns text
language sql immutable set search_path = public as $$ select nullif(regexp_replace(trim(public._sin_acentos(t)), '\s+', ' ', 'g'), '') $$;

create table if not exists public.vendedor_alias (
    alias_n    text primary key,
    alias      text not null,
    user_id    uuid not null references public.perfiles (user_id) on delete cascade,
    creado     timestamptz not null default now(),
    creado_por text
);
alter table public.vendedor_alias enable row level security;
revoke all on public.vendedor_alias from anon, authenticated;

create or replace function public._funnel_responsable() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.vendedor_user is null and new.id_propuesta is not null then
        select user_id into new.vendedor_user from public.propuestas where id_propuesta = new.id_propuesta;
    end if;
    if new.vendedor_user is null and coalesce(trim(new.vendedor), '') <> '' then
        select a.user_id into new.vendedor_user from public.vendedor_alias a where a.alias_n = public._nombre_n(new.vendedor);
    end if;
    return new;
end $$;
drop trigger if exists funnel_responsable on public.funnel_ventas;
create trigger funnel_responsable before insert or update of vendedor on public.funnel_ventas
    for each row execute function public._funnel_responsable();

-- Nombres de vendedor del Funnel con su liga (y sugerencia por nombre)
create or replace function public.vendedores_ligas()
returns table (alias text, alias_n text, ventas bigint, vendidas bigint, sin_usuario bigint, user_id uuid, usuario text,
               sugerido uuid, sugerido_nombre text)
language plpgsql stable security definer set search_path = public as $$
begin
    if not public.es_admin() then raise exception 'Sólo el validador o un administrador' using errcode = '42501'; end if;
    return query
    with f as (
        select public._nombre_n(v.vendedor) n, min(v.vendedor) nombre, count(*) ventas,
               count(*) filter (where v.estatus_venta = 'Vendida') vendidas, count(*) filter (where v.vendedor_user is null) sin_u
          from public.funnel_ventas v where public._nombre_n(v.vendedor) is not null group by 1
    ), u as (
        select p.user_id, coalesce(nullif(trim(p.nombre), ''), p.email) nombre,
               array(select w from regexp_split_to_table(public._nombre_n(coalesce(nullif(trim(p.nombre), ''), split_part(p.email, '@', 1))), '[\s._-]+') w
                      where length(w) >= 3) palabras
          from public.perfiles p where p.activo and p.rol not in ('comprador', 'broker', 'abogado', 'coord_juridico')
    )
    select f.nombre, f.n, f.ventas, f.vendidas, f.sin_u, a.user_id, ua.nombre,
           s.user_id, s.nombre
      from f
      left join public.vendedor_alias a on a.alias_n = f.n
      left join u ua on ua.user_id = a.user_id
      left join lateral (select u.user_id, u.nombre from u
                          where cardinality(u.palabras) > 0
                            and not exists (select 1 from unnest(u.palabras) w where position(w in f.n) = 0)
                          order by cardinality(u.palabras) desc limit 1) s on true
     order by f.ventas desc;
end $$;

create or replace function public.vendedor_ligar(p_alias text, p_user uuid) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare v_n text := public._nombre_n(p_alias); v_quien text; v_nombre text; v_cnt integer;
begin
    if not public.es_admin() then raise exception 'Sólo el validador o un administrador ligan vendedores' using errcode = '42501'; end if;
    if v_n is null then raise exception 'Nombre de vendedor vacío'; end if;
    select coalesce(nullif(trim(nombre), ''), email) into v_nombre from public.perfiles
     where user_id = p_user and activo and rol not in ('comprador', 'broker');
    if v_nombre is null then raise exception 'Ese usuario no existe o está inactivo'; end if;
    select coalesce(nullif(trim(nombre), ''), email) into v_quien from public.perfiles where user_id = auth.uid();
    insert into public.vendedor_alias (alias_n, alias, user_id, creado_por) values (v_n, trim(p_alias), p_user, v_quien)
    on conflict (alias_n) do update set user_id = excluded.user_id, alias = excluded.alias, creado = now(), creado_por = excluded.creado_por;
    update public.funnel_ventas set vendedor_user = p_user where public._nombre_n(vendedor) = v_n and vendedor_user is distinct from p_user;
    get diagnostics v_cnt = row_count;
    perform public._notificar(null, p_user, 'Tus ventas del Funnel ya están ligadas',
        format('%s te ligó con «%s»: %s venta(s) ahora aparecen como tuyas en el Dashboard y el Funnel.', v_quien, trim(p_alias), v_cnt), 'dashboard');
    return v_cnt;
end $$;

create or replace function public.vendedor_desligar(p_alias text) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare a public.vendedor_alias; v_cnt integer;
begin
    if not public.es_admin() then raise exception 'Sólo el validador o un administrador' using errcode = '42501'; end if;
    delete from public.vendedor_alias where alias_n = public._nombre_n(p_alias) returning * into a;
    if not found then raise exception 'Ese nombre no estaba ligado'; end if;
    update public.funnel_ventas f set vendedor_user = null
     where public._nombre_n(f.vendedor) = a.alias_n and f.vendedor_user = a.user_id
       and not exists (select 1 from public.propuestas p where p.id_propuesta = f.id_propuesta and p.user_id = a.user_id);
    get diagnostics v_cnt = row_count;
    return v_cnt;
end $$;

-- ---------- 3) pagos desde MotherDuck ----------
alter table public.exclusiones_credito drop constraint if exists exclusiones_credito_origen_check;
alter table public.exclusiones_credito add constraint exclusiones_credito_origen_check
    check (origen in ('promesa', 'pago', 'lista_negra', 'pago_md'));
insert into public.config_app (clave, valor, descripcion) values
    ('pagos_md_activo', 'true', 'Retirar créditos con pago en MotherDuck (cobranza_db.lpagos, Ref Pag)'),
    ('pagos_md_ultima', 'null', 'Última sincronización de pagos desde MotherDuck')
on conflict (clave) do nothing;

-- Fecha de corte de la base vigente: los pagos desde ese día sacan el crédito
create or replace function public._corte_base() returns date
language sql stable security definer set search_path = public as $$
    select coalesce((max(cargado) at time zone 'America/Mexico_City')::date, current_date)
      from public.cargas where cartera in ('JyP', 'Grupal')
$$;

create or replace function public._exclusiones_vigentes()
returns table (vreference text, etiqueta text)
language sql stable security definer set search_path = public as $$
    with hoy as (select (now() at time zone 'America/Mexico_City')::date d)
    select distinct on (e.vreference) e.vreference,
           case e.origen when 'lista_negra' then 'Lista negra' when 'pago_md' then 'Retirado por pago'
                         when 'pago' then 'Pago reciente' else 'Promesa de pago' end
      from public.exclusiones_credito e, hoy
     where (e.origen = 'lista_negra' and public._config_si('excluir_lista_negra'))
        or (e.origen = 'pago_md' and public._config_si('pagos_md_activo') and e.fecha >= public._corte_base())
        or (e.origen = 'pago' and public._config_si('excluir_pagos')
            and (e.fecha is null or e.fecha >= hoy.d - coalesce((public._config('dias_pago'))::text::int, 30)))
        or (e.origen = 'promesa' and public._config_si('excluir_promesas')
            and (e.fecha is null or e.fecha >= hoy.d - coalesce((public._config('dias_promesa'))::text::int, 15)))
     order by e.vreference, case e.origen when 'lista_negra' then 1 when 'pago_md' then 2 when 'pago' then 3 else 4 end
$$;

create or replace function public.exclusiones_resumen()
returns table (origen text, cargados bigint, vigentes bigint, jyp_fuera bigint, grupos_fuera bigint, archivo text, cargado timestamptz, cargado_por text, activo boolean)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    if not public.es_admin() then raise exception 'Sin acceso' using errcode = '42501'; end if;
    return query
    with v as (select * from public._exclusiones_vigentes()),
         o(origen, etiqueta, clave) as (values ('promesa', 'Promesa de pago', 'excluir_promesas'), ('pago', 'Pago reciente', 'excluir_pagos'),
                                            ('lista_negra', 'Lista negra', 'excluir_lista_negra'), ('pago_md', 'Retirado por pago', 'pagos_md_activo'))
    select o.origen,
           (select count(*) from public.exclusiones_credito e where e.origen = o.origen),
           (select count(*) from v where v.etiqueta = o.etiqueta),
           (select count(*) from public.cartera_jyp j where j.estatus_origen is not null and j.estatus_base = o.etiqueta),
           (select count(distinct g.vgroupid) from public.cartera_grupal g where g.estatus_origen is not null and g.estatus_base = o.etiqueta),
           (select max(e.archivo) from public.exclusiones_credito e where e.origen = o.origen and e.cargado = (select max(cargado) from public.exclusiones_credito where exclusiones_credito.origen = o.origen)),
           (select max(e.cargado) from public.exclusiones_credito e where e.origen = o.origen),
           (select max(e.cargado_por) from public.exclusiones_credito e where e.origen = o.origen),
           public._config_si(o.clave)
      from o;
end $$;

create table if not exists public.retiros_pago (
    id           bigserial primary key,
    vreference   text not null,
    clave        text,
    id_propuesta text,
    folio        text,
    fecha_pago   date,
    monto        numeric,
    accion       text not null,
    creado       timestamptz not null default now()
);
create index if not exists retiros_pago_creado on public.retiros_pago (creado desc);
alter table public.retiros_pago enable row level security;
revoke all on public.retiros_pago from anon, authenticated;

create or replace function public._solo_servicio() returns void
language plpgsql stable set search_path = public as $$
begin
    -- dentro de funciones security definer current_user es el dueño: se revisa el rol del JWT
    if coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '') in ('authenticated', 'anon') then
        raise exception 'Sólo el servicio de sincronización' using errcode = '42501';
    end if;
end $$;

create or replace function public.pagos_md_parametros() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._solo_servicio();
    return jsonb_build_object('activo', public._config_si('pagos_md_activo'), 'desde', public._corte_base());
end $$;

-- p_filas: [{ref, fecha, monto}] (Ref Pag de lpagos con pagos desde p_desde)
create or replace function public.pagos_md_registrar(p_filas jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_desde date := public._corte_base(); r record; v_cap numeric; v_mora numeric; v_quedan int; v_refs text;
        n_nuevos int; n_prop int := 0; n_aviso int := 0;
begin
    perform public._solo_servicio();
    if not public._config_si('pagos_md_activo') then return jsonb_build_object('activo', false); end if;
    perform pg_advisory_xact_lock(7781203);   -- mismo candado que apartar

    create temp table if not exists _pg (vreference text primary key, fecha date, monto numeric) on commit drop;
    truncate _pg;
    insert into _pg
    select distinct on (trim(x.ref)) trim(x.ref), x.fecha, x.monto
      from jsonb_to_recordset(p_filas) as x(ref text, fecha date, monto numeric)
     where coalesce(trim(x.ref), '') <> '' and x.fecha >= v_desde
       and (exists (select 1 from public.cartera_jyp j where j.vreference = trim(x.ref))
            or exists (select 1 from public.cartera_grupal g where g.vreference = trim(x.ref))
            or exists (select 1 from public.ventas_historico_creditos h where h.vreference = trim(x.ref)))
     order by trim(x.ref), x.fecha desc;

    -- sólo los que no se habían registrado para este corte
    create temp table if not exists _pgn (vreference text primary key, fecha date, monto numeric) on commit drop;
    truncate _pgn;
    insert into _pgn select p.* from _pg p
     where not exists (select 1 from public.exclusiones_credito e where e.vreference = p.vreference and e.origen = 'pago_md' and e.fecha >= v_desde);
    get diagnostics n_nuevos = row_count;

    insert into public.exclusiones_credito (vreference, origen, fecha, monto, detalle, archivo, cargado, cargado_por)
    select p.vreference, 'pago_md', p.fecha, p.monto, 'Pago en MotherDuck (cobranza_db.lpagos)', 'MotherDuck lpagos', now(), 'Sincronización'
      from _pg p
    on conflict (vreference, origen) do update set fecha = greatest(exclusiones_credito.fecha, excluded.fecha), monto = excluded.monto,
                                                  cargado = excluded.cargado;

    -- a) apartados / propuestas no vendidas: quitar la partida (crédito JyP o grupo completo)
    create temp table if not exists _ret (clave text primary key, vreference text, fecha date, monto numeric) on commit drop;
    truncate _ret;
    insert into _ret
    select distinct on (k.clave) k.clave, k.vreference, k.fecha, k.monto from (
        select 'J:' || n.vreference clave, n.vreference, n.fecha, n.monto from _pgn n
        union all
        select 'G:' || g.vgroupid, n.vreference, n.fecha, n.monto from _pgn n join public.cartera_grupal g on g.vreference = n.vreference
    ) k order by k.clave;

    for r in
        select p.id_propuesta, p.user_id, p.usuario, p.comprador, p.estatus, p.centavos,
               array_agg(distinct a.clave) claves, string_agg(distinct t.vreference, ', ') refs, max(f.folio) folio, max(f.vendedor_user::text)::uuid vend
          from public.apartados_activos a
          join _ret t on t.clave = a.clave
          join public.propuestas p on p.id_propuesta = a.id_propuesta
          left join public.funnel_ventas f on f.id_propuesta = p.id_propuesta
         where not exists (select 1 from public.funnel_ventas fv where fv.id_propuesta = p.id_propuesta and fv.estatus_venta = 'Vendida')
         group by p.id_propuesta, p.user_id, p.usuario, p.comprador, p.estatus, p.centavos
    loop
        delete from public.propuesta_detalle d
         where d.id_propuesta = r.id_propuesta
           and ((d.tipo_cartera = 'JyP' and 'J:' || d.vreference = any (r.claves))
                or (d.tipo_cartera = 'Grupal' and 'G:' || d.vgroupid = any (r.claves)));
        delete from public.apartados_activos where id_propuesta = r.id_propuesta and clave = any (r.claves);
        insert into public.retiros_pago (vreference, clave, id_propuesta, folio, fecha_pago, monto, accion)
        select t.vreference, t.clave, r.id_propuesta, r.folio, t.fecha, t.monto, 'quitado_de_propuesta' from _ret t where t.clave = any (r.claves);
        insert into public.propuesta_eventos (id_propuesta, usuario, evento, detalle)
        values (r.id_propuesta, 'Sistema', 'Retirado por pago', left(r.refs, 500));

        select count(*) into v_quedan from public.apartados_activos where id_propuesta = r.id_propuesta;
        if v_quedan = 0 then
            update public.propuestas set estatus = 'LIBERADA', liberada_en = now(), liberada_por = 'Sistema (pagos)',
                   motivo = 'Todos sus créditos recibieron pago' where id_propuesta = r.id_propuesta;
        else
            select coalesce(sum(d.npendingk), 0), avg(coalesce(j.dias, g.dias)) into v_cap, v_mora
              from public.propuesta_detalle d
              left join public.cartera_jyp j on d.tipo_cartera = 'JyP' and j.vreference = d.vreference
              left join public.cartera_grupal g on d.tipo_cartera = 'Grupal' and g.vgroupid = d.vgroupid and g.vreference = d.vreference
             where d.id_propuesta = r.id_propuesta;
            update public.propuestas set capital = round(v_cap, 2), valor_venta = round(v_cap * centavos, 2),
                   dias_mora = coalesce(round(v_mora, 1), dias_mora) where id_propuesta = r.id_propuesta;
        end if;
        v_refs := format('%s · %s: se retiró %s por pago (%s).%s', r.id_propuesta, coalesce(r.comprador, ''),
                         case when cardinality(r.claves) = 1 then '1 partida' else cardinality(r.claves) || ' partidas' end, left(r.refs, 300),
                         case when v_quedan = 0 then ' La propuesta quedó sin créditos y se liberó.' else ' Revisa el capital de la venta.' end);
        perform public._notificar(array['validador'], r.user_id, 'Crédito retirado por pago', v_refs, 'bitacora');
        if r.vend is not null and r.vend is distinct from r.user_id then
            perform public._notificar(null, r.vend, 'Crédito retirado por pago', v_refs, 'bitacora');
        end if;
        n_prop := n_prop + 1;
    end loop;

    -- b) ventas del Funnel en proceso (no vendidas) con el crédito en su base: avisar para retirarlo/restituir
    for r in
        select f.folio, f.vendedor_user, f.comprador, string_agg(distinct n.vreference, ', ') refs, min(n.fecha) fecha, sum(n.monto) monto
          from _pgn n
          join public.ventas_historico_creditos h on h.vreference = n.vreference
          join public.funnel_ventas f on f.folio = h.folio
         where coalesce(f.estatus_venta, '') not in ('Vendida', 'Cancelada')
           and not exists (select 1 from public.retiros_pago x where x.vreference = n.vreference
                             and (x.folio = f.folio or (f.id_propuesta is not null and x.id_propuesta = f.id_propuesta)))
         group by f.folio, f.vendedor_user, f.comprador
    loop
        insert into public.retiros_pago (vreference, folio, fecha_pago, accion)
        select x, r.folio, r.fecha, 'aviso_venta_funnel' from unnest(string_to_array(r.refs, ', ')) x;
        perform public._notificar(array['validador'], r.vendedor_user, 'Crédito con pago en venta ' || r.folio,
            format('%s · %s: %s recibió pago. Retíralo de la venta o haz la restitución.', r.folio, coalesce(r.comprador, ''), left(r.refs, 300)), 'funnel');
        n_aviso := n_aviso + 1;
    end loop;

    -- c) disponibles: la exclusión los saca de la base
    perform public.aplicar_exclusiones();
    insert into public.retiros_pago (vreference, fecha_pago, monto, accion)
    select n.vreference, n.fecha, n.monto, 'retirado_disponible' from _pgn n
     where not exists (select 1 from _ret t join public.retiros_pago x on x.clave = t.clave and x.accion = 'quitado_de_propuesta'
                        where t.vreference = n.vreference and x.creado >= now() - interval '1 minute')
       and (exists (select 1 from public.cartera_jyp j where j.vreference = n.vreference and j.estatus_base = 'Retirado por pago')
        or exists (select 1 from public.cartera_grupal g where g.vreference = n.vreference and g.estatus_base = 'Retirado por pago'));

    return jsonb_build_object('recibidos', jsonb_array_length(p_filas), 'en_cartera', (select count(*) from _pg), 'nuevos', n_nuevos,
                              'propuestas', n_prop, 'avisos_funnel', n_aviso);
end $$;

create or replace function public.pagos_md_finalizar(p_inicio timestamptz, p_info jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare n int; r jsonb;
begin
    perform public._solo_servicio();
    select count(distinct vreference) into n from public.retiros_pago where creado >= p_inicio and accion = 'retirado_disponible';
    r := coalesce(p_info, '{}'::jsonb) || jsonb_build_object('fecha', now(), 'retirados_disponibles', n, 'corte', public._corte_base());
    update public.config_app set valor = r, actualizado = now(), actualizado_por = 'Sincronización' where clave = 'pagos_md_ultima';
    if n > 0 then
        perform public._notificar(array['validador'], null, 'Créditos retirados por pago',
            format('%s crédito(s) disponibles salieron de la venta por pago registrado en MotherDuck.', n), 'cargas');
    end if;
    return r;
end $$;

create or replace function public.retiros_pago_lista(p_dias integer default 30)
returns table (creado timestamptz, accion text, vreference text, clave text, id_propuesta text, folio text, fecha_pago date, monto numeric)
language plpgsql stable security definer set search_path = public as $$
begin
    if not public.es_admin() then raise exception 'Sin acceso' using errcode = '42501'; end if;
    return query select x.creado, x.accion, x.vreference, x.clave, x.id_propuesta, x.folio, x.fecha_pago, x.monto
                   from public.retiros_pago x where x.creado >= now() - make_interval(days => p_dias) order by x.creado desc limit 5000;
end $$;

-- ---------- permisos ----------
revoke all on function public._corte_base() from public, anon, authenticated;
revoke all on function public._solo_servicio() from public, anon, authenticated;
revoke all on function public._tg_propuesta_vigencia() from public, anon, authenticated;
revoke all on function public._tg_propuesta_vigencia_aviso() from public, anon, authenticated;
revoke all on function public._tg_propuesta_vigencia_upd() from public, anon, authenticated;
revoke all on function public.pagos_md_parametros() from public, anon, authenticated;
revoke all on function public.pagos_md_registrar(jsonb) from public, anon, authenticated;
revoke all on function public.pagos_md_finalizar(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.pagos_md_parametros() to service_role;
grant execute on function public.pagos_md_registrar(jsonb) to service_role;
grant execute on function public.pagos_md_finalizar(timestamptz, jsonb) to service_role;
do $$
declare f text;
begin
    foreach f in array array['vendedores_ligas()', 'vendedor_ligar(text, uuid)', 'vendedor_desligar(text)', 'retiros_pago_lista(integer)'] loop
        execute format('revoke all on function public.%s from public, anon', f);
        execute format('grant execute on function public.%s to authenticated', f);
    end loop;
end $$;

-- ---------- programador (pg_cron) ----------
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'expirar-propuestas';
select cron.schedule('expirar-propuestas', '*/15 * * * *', 'select public.expirar_propuestas()');
