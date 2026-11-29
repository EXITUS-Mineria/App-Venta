-- ============================================================
-- 1) COHERENCIA: lo ya vendido no se ofrece. La base mensual sólo trae créditos Disponibles a su fecha de corte;
--    lo que se vende después seguía saliendo como disponible (tienda, brokers, Venta, Propuesta IA).
--    Exclusión automática «Vendida anteriormente»: todo vReference que esté en la base de una venta
--    (ventas_historico_detalle / _creditos). En Grupal sale el grupo completo si cualquiera de sus créditos ya se vendió.
--    Config excluir_vendidos (por defecto sí). Se reaplica al cargar el histórico de ventas.
-- 2) CONTROL DOCUMENTAL (rol control_doc): cuando la venta está completa (Vendida y con la base final autorizada,
--    estatus MD «Informacion Enviada») le llega la notificación y la venta entra a su bandeja con sus partidas.
--    Revisa que cada crédito/grupo no esté vendido o en una venta anterior (automático + su propio control cargado),
--    confirma que exista el expediente y el pagaré, pide los expedientes y da fecha de entrega por venta
--    (se refleja en el Funnel: estatus_control_doc y fecha_limite_admin, y en Mis compras del comprador).
-- Requiere 19, 29, 34, 42, 44, 49. Idempotente.
-- ============================================================

-- ---------- 1) vendidos fuera de disponibles ----------
insert into public.config_app (clave, valor, descripcion) values
    ('excluir_vendidos', 'true', 'Quitar de disponibles los créditos que ya están en una venta anterior (histórico de ventas)')
on conflict (clave) do nothing;

create index if not exists ventas_historico_detalle_ref on public.ventas_historico_detalle (vreference);
create index if not exists ventas_historico_creditos_ref on public.ventas_historico_creditos (vreference);

create or replace function public._exclusiones_vigentes()
returns table (vreference text, etiqueta text)
language sql stable security definer set search_path = public as $$
    with hoy as (select (now() at time zone 'America/Mexico_City')::date d),
    x as (
        select e.vreference,
               case e.origen when 'lista_negra' then 'Lista negra' when 'pago_md' then 'Retirado por pago'
                             when 'pago' then 'Pago reciente' else 'Promesa de pago' end etiqueta,
               case e.origen when 'lista_negra' then 1 when 'pago_md' then 3 when 'pago' then 4 else 5 end prioridad
          from public.exclusiones_credito e, hoy
         where (e.origen = 'lista_negra' and public._config_si('excluir_lista_negra'))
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
    select distinct on (x.vreference) x.vreference, x.etiqueta from x order by x.vreference, x.prioridad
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
                                            ('lista_negra', 'Lista negra', 'excluir_lista_negra'), ('pago_md', 'Retirado por pago', 'pagos_md_activo'),
                                            ('vendido', 'Vendida anteriormente', 'excluir_vendidos'))
    select o.origen,
           case when o.origen = 'vendido' then (select count(*) from v where v.etiqueta = o.etiqueta)
                else (select count(*) from public.exclusiones_credito e where e.origen = o.origen) end,
           (select count(*) from v where v.etiqueta = o.etiqueta),
           (select count(*) from public.cartera_jyp j where j.estatus_origen is not null and j.estatus_base = o.etiqueta),
           (select count(distinct g.vgroupid) from public.cartera_grupal g where g.estatus_origen is not null and g.estatus_base = o.etiqueta),
           case when o.origen = 'vendido' then 'Histórico de ventas' else
           (select max(e.archivo) from public.exclusiones_credito e where e.origen = o.origen and e.cargado = (select max(x2.cargado) from public.exclusiones_credito x2 where x2.origen = o.origen)) end,
           case when o.origen = 'vendido' then (select max(h.cargado) from public.ventas_historico_creditos h) else
           (select max(e.cargado) from public.exclusiones_credito e where e.origen = o.origen) end,
           (select max(e.cargado_por) from public.exclusiones_credito e where e.origen = o.origen),
           public._config_si(o.clave)
      from o;
end $$;

-- Al cargar ventas al histórico se reaplican las exclusiones
create or replace function public._tg_historico_exclusiones() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if public._config_si('excluir_vendidos') then perform public.aplicar_exclusiones(); end if;
    return null;
end $$;
drop trigger if exists tr_historico_det_exclusiones on public.ventas_historico_detalle;
create trigger tr_historico_det_exclusiones after insert or delete on public.ventas_historico_detalle
    for each statement execute function public._tg_historico_exclusiones();
drop trigger if exists tr_historico_cred_exclusiones on public.ventas_historico_creditos;
create trigger tr_historico_cred_exclusiones after insert or delete on public.ventas_historico_creditos
    for each statement execute function public._tg_historico_exclusiones();

-- ---------- 2) Control documental ----------
create table if not exists public.cd_ventas (
    folio           text primary key references public.funnel_ventas (folio) on delete cascade,
    estatus         text not null default 'por_revisar' check (estatus in ('por_revisar', 'en_revision', 'solicitados', 'entregados')),
    recibida        timestamptz not null default now(),
    fecha_solicitud date,
    fecha_entrega   date,
    observaciones   text,
    confirmado_por  text,
    confirmado_en   timestamptz,
    entregado_en    timestamptz,
    actualizado     timestamptz not null default now(),
    actualizado_por text
);
alter table public.cd_ventas enable row level security;
revoke all on public.cd_ventas from anon, authenticated;

create table if not exists public.cd_partidas (
    id              bigserial primary key,
    folio           text not null references public.cd_ventas (folio) on delete cascade,
    tipo            text,
    vgroupid        text,
    vreference      text not null,
    nombre          text,
    capital         numeric,
    expediente_base text,
    expediente      text not null default 'pendiente' check (expediente in ('pendiente', 'existe', 'no_existe')),
    pagare          text not null default 'pendiente' check (pagare in ('pendiente', 'existe', 'no_existe')),
    comentario      text,
    actualizado     timestamptz,
    actualizado_por text,
    unique (folio, vreference)
);
create index if not exists cd_partidas_ref on public.cd_partidas (vreference);
alter table public.cd_partidas enable row level security;
revoke all on public.cd_partidas from anon, authenticated;

-- Su propio control de créditos ya vendidos / en ventas anteriores (lo cargan ellos)
create table if not exists public.cd_control (
    id          bigserial primary key,
    vreference  text,
    vgroupid    text,
    referencia  text,
    archivo     text,
    cargado     timestamptz not null default now(),
    cargado_por text,
    check (vreference is not null or vgroupid is not null)
);
create index if not exists cd_control_ref on public.cd_control (vreference);
create index if not exists cd_control_grp on public.cd_control (vgroupid);
alter table public.cd_control enable row level security;
revoke all on public.cd_control from anon, authenticated;

create or replace function public._cd_puede() returns boolean
language sql stable security definer set search_path = public as $$
    select public.es_activo() and public.tiene_rol(array['control_doc'])
$$;
create or replace function public._cd_exigir() returns void
language plpgsql stable security definer set search_path = public as $$
begin
    if not public._cd_puede() then raise exception 'Sólo Control documental (o un maestro) puede hacer esto' using errcode = '42501'; end if;
end $$;
create or replace function public._cd_ver() returns void
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    if not public.tiene_rol(array['control_doc', 'auxiliar']) then raise exception 'Sin acceso a Control documental' using errcode = '42501'; end if;
end $$;
create or replace function public._quien() returns text
language sql stable security definer set search_path = public as $$
    select coalesce((select coalesce(nullif(trim(nombre), ''), email) from public.perfiles where user_id = auth.uid()), 'Sistema')
$$;

-- Crea la venta en la bandeja con sus partidas (base final autorizada: propuesta del sistema o base del histórico)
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
    end if;
    return v_nueva;
end $$;
revoke all on function public._cd_preparar(text) from public, anon, authenticated;

-- Venta completa (Vendida + base final autorizada) → bandeja de Control documental + aviso
create or replace function public._tg_cd_venta_completa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if new.estatus_venta = 'Vendida' and new.estatus_md = 'Informacion Enviada'
       and (tg_op = 'INSERT' or old.estatus_venta is distinct from 'Vendida' or old.estatus_md is distinct from 'Informacion Enviada') then
        if public._cd_preparar(new.folio) then
            perform public._notificar(array['control_doc'], null, 'Venta lista para Control documental: ' || new.folio,
                format('%s · %s · capital %s. Revisa la base final, confirma expedientes y da fecha de entrega.',
                       coalesce(new.comprador, ''), coalesce(new.tipo, ''), to_char(coalesce(new.capital, 0), 'FM$999,999,990.00')),
                'control_doc');
        end if;
    end if;
    return null;
end $$;
drop trigger if exists tr_cd_venta_completa on public.funnel_ventas;
create trigger tr_cd_venta_completa after insert or update of estatus_venta, estatus_md on public.funnel_ventas
    for each row execute function public._tg_cd_venta_completa();

-- Si la base de la venta llega después (histórico), se llenan las partidas
create or replace function public._tg_cd_historico() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    insert into public.cd_partidas (folio, tipo, vgroupid, vreference, nombre, capital, expediente_base)
    select c.folio, h.tipo, h.vgroupid, h.vreference, h.datos->>'nombre', public._num(h.datos->>'capital'), h.datos->>'expediente'
      from nuevas h join public.cd_ventas c on upper(c.folio) = upper(h.folio)
      join public.funnel_ventas f on f.folio = c.folio
     where h.vreference is not null and c.estatus in ('por_revisar', 'en_revision')
       and not (f.id_propuesta is not null and exists (select 1 from public.propuesta_detalle d where d.id_propuesta = f.id_propuesta))
    on conflict (folio, vreference) do nothing;
    return null;
end $$;
drop trigger if exists tr_cd_historico on public.ventas_historico_detalle;
create trigger tr_cd_historico after insert on public.ventas_historico_detalle
    referencing new table as nuevas for each statement execute function public._tg_cd_historico();

-- Bandeja
create or replace function public.cd_bandeja(p_todas boolean default false)
returns table (folio text, estatus text, recibida timestamptz, comprador text, tipo text, capital numeric, monto_venta numeric,
               fecha_venta date, vendedor text, estado text, inicio date, limite date, fecha_entrega date, fecha_solicitud date,
               observaciones text, confirmado_por text, partidas bigint, grupos bigint, exp_pendientes bigint, exp_existen bigint,
               exp_no_existen bigint, pag_pendientes bigint, alertas bigint)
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
           (select count(*) from public._cd_alertas(c.folio))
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

-- Revisión automática: otra venta con el mismo crédito (o el grupo vendido) o en su control
create or replace function public._cd_alertas(p_folio text)
returns table (vreference text, alerta text)
language sql stable security definer set search_path = public as $$
    with p as (select * from public.cd_partidas where folio = p_folio),
    a as (
        select p.vreference, 'Vendido en ' || h.folio || coalesce(' (' || fv.estatus_venta || ')', '') txt
          from p join public.ventas_historico_detalle h on h.vreference = p.vreference and upper(h.folio) <> upper(p_folio)
          left join public.funnel_ventas fv on fv.folio = h.folio
        union
        select p.vreference, 'Vendido en ' || h.folio
          from p join public.ventas_historico_creditos h on h.vreference = p.vreference and upper(h.folio) <> upper(p_folio)
        union
        select p.vreference, 'En otra propuesta ' || d.id_propuesta || ' (' || pr.estatus || ')'
          from p join public.propuesta_detalle d on d.vreference = p.vreference
          join public.propuestas pr on pr.id_propuesta = d.id_propuesta and pr.estatus not in ('LIBERADA', 'RECHAZADA')
          join public.funnel_ventas f on f.folio = p_folio
         where d.id_propuesta is distinct from f.id_propuesta
        union
        select p.vreference, 'En tu control' || coalesce(': ' || c.referencia, '')
          from p join public.cd_control c on c.vreference = p.vreference or (p.vgroupid is not null and c.vgroupid = p.vgroupid)
    )
    select a.vreference, string_agg(distinct a.txt, ' · ') from a group by a.vreference
$$;
revoke all on function public._cd_alertas(text) from public, anon, authenticated;

create or replace function public.cd_partidas_de(p_folio text)
returns table (id bigint, tipo text, vgroupid text, vreference text, nombre text, capital numeric, expediente_base text,
               alerta text, expediente text, pagare text, comentario text, actualizado timestamptz, actualizado_por text)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._cd_ver();
    return query
    select p.id, p.tipo, p.vgroupid, p.vreference, p.nombre, p.capital, p.expediente_base, a.alerta,
           p.expediente, p.pagare, p.comentario, p.actualizado, p.actualizado_por
      from public.cd_partidas p left join public._cd_alertas(p_folio) a on a.vreference = p.vreference
     where p.folio = p_folio
     order by (a.alerta is null), p.tipo, p.vgroupid nulls first, p.vreference;
end $$;

-- Marcar expediente / pagaré de varias partidas (o todas las pendientes de la venta si p_ids es null)
create or replace function public.cd_marcar(p_folio text, p_ids bigint[], p_campo text, p_valor text, p_comentario text default null)
returns integer
language plpgsql volatile security definer set search_path = public as $$
declare n integer; c public.cd_ventas;
begin
    perform public._cd_exigir();
    if p_campo not in ('expediente', 'pagare') then raise exception 'Campo no válido'; end if;
    if p_valor not in ('pendiente', 'existe', 'no_existe') then raise exception 'Valor no válido'; end if;
    select * into c from public.cd_ventas where folio = p_folio for update;
    if not found then raise exception 'La venta % no está en Control documental', p_folio; end if;
    if c.estatus = 'entregados' then raise exception 'La venta ya se marcó como entregada'; end if;
    execute format('update public.cd_partidas set %1$I = $1, comentario = coalesce($2, comentario), actualizado = now(), actualizado_por = $3
                     where folio = $4 and (($5 is null and %1$I = ''pendiente'') or id = any ($5))', p_campo)
      using p_valor, nullif(trim(p_comentario), ''), public._quien(), p_folio, p_ids;
    get diagnostics n = row_count;
    update public.cd_ventas set estatus = case when estatus = 'por_revisar' then 'en_revision' else estatus end,
           actualizado = now(), actualizado_por = public._quien() where folio = p_folio;
    update public.funnel_ventas set estatus_control_doc = 'En Proceso' where folio = p_folio and estatus_control_doc is null;
    return n;
end $$;

create or replace function public.cd_comentar(p_id bigint, p_comentario text) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
    perform public._cd_exigir();
    update public.cd_partidas set comentario = nullif(trim(p_comentario), ''), actualizado = now(), actualizado_por = public._quien() where id = p_id;
end $$;

-- Confirma la revisión, registra la solicitud de expedientes y la fecha de entrega
create or replace function public.cd_confirmar(p_folio text, p_fecha_entrega date, p_observaciones text default null) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare c public.cd_ventas; f public.funnel_ventas; r record; v_hoy date := (now() at time zone 'America/Mexico_City')::date; v_txt text;
begin
    perform public._cd_exigir();
    select * into c from public.cd_ventas where folio = p_folio for update;
    if not found then raise exception 'La venta % no está en Control documental', p_folio; end if;
    if p_fecha_entrega is null or p_fecha_entrega < v_hoy then raise exception 'Escribe una fecha de entrega de hoy en adelante'; end if;
    select count(*) total, count(*) filter (where expediente = 'pendiente') pend, count(*) filter (where expediente = 'existe') si,
           count(*) filter (where expediente = 'no_existe') no_, count(*) filter (where pagare = 'no_existe') sin_pag,
           (select count(*) from public._cd_alertas(p_folio)) alertas
      into r from public.cd_partidas where folio = p_folio;
    if r.total = 0 then raise exception 'La venta no tiene partidas; falta la base final autorizada'; end if;
    if r.pend > 0 then raise exception 'Faltan % partida(s) por confirmar si existe el expediente', r.pend; end if;
    update public.cd_ventas set estatus = 'solicitados', fecha_solicitud = coalesce(fecha_solicitud, v_hoy), fecha_entrega = p_fecha_entrega,
           observaciones = nullif(trim(p_observaciones), ''), confirmado_por = public._quien(), confirmado_en = now(),
           actualizado = now(), actualizado_por = public._quien()
     where folio = p_folio;
    update public.funnel_ventas set estatus_control_doc = 'En Proceso', fecha_limite_admin = p_fecha_entrega,
           fecha_inicio_admin = coalesce(fecha_inicio_admin, v_hoy), actualizado = now(), actualizado_por = public._quien()
     where folio = p_folio returning * into f;
    v_txt := format('%s · %s: %s de %s expedientes existen%s%s%s. Expedientes y pagarés solicitados; entrega comprometida el %s.%s',
        p_folio, coalesce(f.comprador, ''), r.si, r.total,
        case when r.no_ > 0 then format(', %s NO existen', r.no_) else '' end,
        case when r.sin_pag > 0 then format(', %s sin pagaré', r.sin_pag) else '' end,
        case when r.alertas > 0 then format(', %s con alerta de venta anterior', r.alertas) else '' end,
        to_char(p_fecha_entrega, 'DD/MM/YYYY'), coalesce(' ' || nullif(trim(p_observaciones), ''), ''));
    perform public._notificar(array['validador'], f.vendedor_user,
        case when r.no_ + r.sin_pag + r.alertas > 0 then 'Control documental con observaciones: ' else 'Control documental confirmó: ' end || p_folio,
        v_txt, 'funnel');
    return jsonb_build_object('folio', p_folio, 'partidas', r.total, 'existen', r.si, 'no_existen', r.no_, 'sin_pagare', r.sin_pag,
                              'alertas', r.alertas, 'fecha_entrega', p_fecha_entrega);
end $$;

create or replace function public.cd_cambiar_fecha(p_folio text, p_fecha date, p_motivo text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare c public.cd_ventas; f public.funnel_ventas;
begin
    perform public._cd_exigir();
    if coalesce(trim(p_motivo), '') = '' then raise exception 'Escribe el motivo del cambio de fecha'; end if;
    update public.cd_ventas set fecha_entrega = p_fecha, observaciones = trim(p_motivo), actualizado = now(), actualizado_por = public._quien()
     where folio = p_folio and estatus = 'solicitados' returning * into c;
    if not found then raise exception 'Sólo se cambia la fecha de ventas con expedientes solicitados'; end if;
    update public.funnel_ventas set fecha_limite_admin = p_fecha where folio = p_folio returning * into f;
    perform public._notificar(array['validador'], f.vendedor_user, 'Nueva fecha de entrega de expedientes: ' || p_folio,
        format('%s · nueva fecha %s. Motivo: %s', coalesce(f.comprador, ''), to_char(p_fecha, 'DD/MM/YYYY'), trim(p_motivo)), 'funnel');
end $$;

create or replace function public.cd_entregados(p_folio text, p_comentario text default null) returns void
language plpgsql volatile security definer set search_path = public as $$
declare f public.funnel_ventas;
begin
    perform public._cd_exigir();
    update public.cd_ventas set estatus = 'entregados', entregado_en = now(),
           observaciones = coalesce(nullif(trim(p_comentario), ''), observaciones), actualizado = now(), actualizado_por = public._quien()
     where folio = p_folio and estatus = 'solicitados';
    if not found then raise exception 'Primero confirma la revisión y la fecha de entrega'; end if;
    update public.funnel_ventas set estatus_control_doc = 'Entregados', actualizado = now(), actualizado_por = public._quien()
     where folio = p_folio returning * into f;
    perform public._notificar(array['validador', 'auxiliar'], f.vendedor_user, 'Expedientes entregados: ' || p_folio,
        format('%s · Control documental entregó expedientes y pagarés. Sigue jurídico (firma de endoso).', coalesce(f.comprador, '')), 'funnel');
end $$;

-- Para meter a mano una venta a la bandeja (ventas viejas o sin aviso)
create or replace function public.cd_agregar_venta(p_folio text) returns integer
language plpgsql volatile security definer set search_path = public as $$
begin
    perform public._cd_exigir();
    if not exists (select 1 from public.funnel_ventas where folio = p_folio and estatus_venta = 'Vendida') then
        raise exception 'La venta % no existe o no está Vendida', p_folio;
    end if;
    perform public._cd_preparar(p_folio);
    return (select count(*) from public.cd_partidas where folio = p_folio);
end $$;

-- Su control: carga (reemplaza) la lista de créditos / grupos ya vendidos que llevan ellos
create or replace function public.cd_control_cargar(p_filas jsonb, p_archivo text, p_reemplazar boolean default true) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare n integer;
begin
    perform public._cd_exigir();
    if p_reemplazar then delete from public.cd_control; end if;
    insert into public.cd_control (vreference, vgroupid, referencia, archivo, cargado_por)
    select nullif(trim(x.vreference), ''), nullif(trim(x.vgroupid), ''), nullif(trim(x.referencia), ''), p_archivo, public._quien()
      from jsonb_to_recordset(p_filas) as x(vreference text, vgroupid text, referencia text)
     where coalesce(trim(x.vreference), '') <> '' or coalesce(trim(x.vgroupid), '') <> '';
    get diagnostics n = row_count;
    return n;
end $$;

create or replace function public.cd_control_resumen() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._cd_ver();
    return (select jsonb_build_object('registros', count(*), 'creditos', count(distinct vreference), 'grupos', count(distinct vgroupid),
                                      'archivo', max(archivo), 'cargado', max(cargado), 'cargado_por', max(cargado_por)) from public.cd_control);
end $$;

-- Ventas recientes ya completas entran a la bandeja (sin aviso)
do $$
declare r record;
begin
    for r in select folio from public.funnel_ventas
              where estatus_venta = 'Vendida' and estatus_md = 'Informacion Enviada' and estatus_control_doc is null and estatus_final is null
                and coalesce(fecha_inicio_admin, fecha_venta) >= current_date - 30 loop
        perform public._cd_preparar(r.folio);
    end loop;
end $$;

-- ---------- permisos ----------
do $$
declare f text;
begin
    foreach f in array array['cd_bandeja(boolean)', 'cd_partidas_de(text)', 'cd_marcar(text, bigint[], text, text, text)', 'cd_comentar(bigint, text)',
        'cd_confirmar(text, date, text)', 'cd_cambiar_fecha(text, date, text)', 'cd_entregados(text, text)', 'cd_agregar_venta(text)',
        'cd_control_cargar(jsonb, text, boolean)', 'cd_control_resumen()'] loop
        execute format('revoke all on function public.%s from public, anon', f);
        execute format('grant execute on function public.%s to authenticated', f);
    end loop;
    foreach f in array array['_cd_puede()', '_cd_exigir()', '_cd_ver()', '_quien()', '_tg_cd_venta_completa()', '_tg_cd_historico()',
        '_tg_historico_exclusiones()'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
    end loop;
end $$;

select public.aplicar_exclusiones();
