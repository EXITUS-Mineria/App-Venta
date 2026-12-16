-- ============================================================
-- 63 · RESTITUCIÓN EN EL FUNNEL
--  - Nuevo tipo de documento de la venta: "restitucion" (base final corregida: sólo créditos con expediente
--    + créditos de restitución). Excel/CSV/PDF en el bucket privado "documentos-venta".
--  - Montos por venta en funnel_ventas (se recalculan solos desde la tabla restituciones):
--      rest_creditos          créditos de la venta que se restituyeron
--      rest_monto_original    capital (nPendingK) de esos créditos originales
--      rest_monto_restituido  capital de los créditos de restitución que los sustituyen
--      rest_creditos_sin_reemplazo / rest_sin_reemplazo  créditos sin expediente que no tuvieron reemplazo (se capturan)
--  - funnel_restitucion(folio): montos + folios RST para el detalle de la venta.
--  - _docs_carga: bandeja interna para cargar archivos al bucket desde la base (edge function "cargar-docs").
--    Sin permisos para anon/authenticated; sólo el servicio la lee.
-- Requiere 23, 31, 47. Idempotente.
-- ============================================================

alter table public.funnel_ventas
    add column if not exists rest_creditos integer,
    add column if not exists rest_monto_original numeric,
    add column if not exists rest_monto_restituido numeric,
    add column if not exists rest_creditos_sin_reemplazo integer,
    add column if not exists rest_sin_reemplazo numeric;

-- Tipo de documento «restitucion»
do $$
declare c text;
begin
    for c in select conname from pg_constraint
              where conrelid = 'public.funnel_documentos'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%tipo%'
    loop
        execute format('alter table public.funnel_documentos drop constraint %I', c);
    end loop;
end $$;
alter table public.funnel_documentos add constraint funnel_documentos_tipo_check
    check (tipo in ('comprobante_pago', 'comprador', 'ine', 'comprobante_fiscal', 'comprobante_domicilio', 'alta_comprador', 'nda', 'restitucion'));

drop policy if exists "documentos_venta_subir" on storage.objects;
create policy "documentos_venta_subir" on storage.objects for insert to authenticated
    with check (bucket_id = 'documentos-venta' and public.funnel_puede_editar(split_part(name, '/', 1))
                and split_part(name, '/', 2) in ('comprobante_pago', 'comprador', 'ine', 'comprobante_fiscal',
                                                 'comprobante_domicilio', 'alta_comprador', 'nda', 'restitucion'));

create or replace function public.funnel_registrar_documento(p_folio text, p_tipo text, p_nombre text, p_ruta text,
                                                             p_mime text, p_bytes integer)
returns bigint
language plpgsql volatile security definer set search_path = public as $$
declare v_id bigint; v_quien text; v_prop text;
begin
    if not public.funnel_puede_editar(p_folio) then
        raise exception 'Sólo el vendedor de %, el auxiliar de venta o un maestro pueden subir documentos', p_folio using errcode = '42501';
    end if;
    if p_tipo not in ('comprobante_pago', 'comprador', 'ine', 'comprobante_fiscal', 'comprobante_domicilio', 'alta_comprador', 'nda', 'restitucion') then
        raise exception 'Tipo de documento no válido';
    end if;
    if split_part(p_ruta, '/', 1) <> p_folio or split_part(p_ruta, '/', 2) <> p_tipo then
        raise exception 'Ruta de archivo no válida';
    end if;
    select coalesce(nombre, email) into v_quien from public.perfiles where user_id = auth.uid();
    insert into public.funnel_documentos (folio, tipo, nombre, ruta, mime, bytes, user_id, subido_por)
    values (p_folio, p_tipo, left(p_nombre, 200), p_ruta, p_mime, p_bytes, auth.uid(), v_quien)
    returning id into v_id;
    update public.funnel_ventas set actualizado = now(), actualizado_por = v_quien where folio = p_folio;
    select id_propuesta into v_prop from public.funnel_ventas where folio = p_folio;
    if v_prop is not null then
        insert into public.propuesta_eventos (id_propuesta, usuario, evento, detalle)
        values (v_prop, v_quien, 'Documento', case p_tipo
            when 'comprobante_pago' then 'Comprobante de pago: ' when 'ine' then 'INE: '
            when 'comprobante_fiscal' then 'Constancia fiscal: ' when 'comprobante_domicilio' then 'Comprobante de domicilio: '
            when 'alta_comprador' then 'Formato de alta del comprador: ' when 'nda' then 'NDA: '
            when 'restitucion' then 'Base con restitución: '
            else 'Documento del comprador: ' end || p_nombre);
    end if;
    return v_id;
end $$;
revoke all on function public.funnel_registrar_documento(text, text, text, text, text, integer) from public, anon;
grant execute on function public.funnel_registrar_documento(text, text, text, text, text, integer) to authenticated;

-- Montos de restitución por venta (desde restituciones.id_propuesta_original)
create or replace function public._funnel_recalcular_restitucion(p_folio text)
returns void
language sql volatile security definer set search_path = public as $$
    update public.funnel_ventas f
       set rest_creditos = x.n, rest_monto_original = x.orig, rest_monto_restituido = x.reemp
      from (select count(*)::integer n, round(sum(capital_original), 2) orig, round(sum(capital_reemplazo), 2) reemp
              from public.restituciones where id_propuesta_original = p_folio) x
     where f.folio = p_folio;
$$;
revoke all on function public._funnel_recalcular_restitucion(text) from public, anon, authenticated;

create or replace function public.tg_restituciones_funnel()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if tg_op in ('UPDATE', 'DELETE') then perform public._funnel_recalcular_restitucion(old.id_propuesta_original); end if;
    if tg_op in ('INSERT', 'UPDATE') then perform public._funnel_recalcular_restitucion(new.id_propuesta_original); end if;
    return null;
end $$;
revoke all on function public.tg_restituciones_funnel() from public, anon, authenticated;
drop trigger if exists restituciones_funnel on public.restituciones;
create trigger restituciones_funnel after insert or update or delete on public.restituciones
    for each row execute function public.tg_restituciones_funnel();

-- Detalle para la pantalla del Funnel
create or replace function public.funnel_restitucion(p_folio text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
    perform public._exigir_activo();
    if not public.funnel_puede_ver(p_folio) then raise exception 'Sin acceso a %', p_folio using errcode = '42501'; end if;
    select jsonb_build_object(
             'creditos', f.rest_creditos, 'monto_original', f.rest_monto_original, 'monto_restituido', f.rest_monto_restituido,
             'diferencia', round(coalesce(f.rest_monto_restituido, 0) - coalesce(f.rest_monto_original, 0), 2),
             'creditos_sin_reemplazo', f.rest_creditos_sin_reemplazo, 'sin_reemplazo', f.rest_sin_reemplazo,
             'folios', (select jsonb_agg(distinct r.id_propuesta_reemplazo) from public.restituciones r where r.id_propuesta_original = p_folio),
             'fuera_tolerancia', (select count(*) from public.restituciones r
                                   where r.id_propuesta_original = p_folio and abs(r.capital_reemplazo - r.capital_original) > 3000))
      into v from public.funnel_ventas f where f.folio = p_folio;
    return v;
end $$;
revoke all on function public.funnel_restitucion(text) from public, anon;
grant execute on function public.funnel_restitucion(text) to authenticated;

-- Bandeja interna de carga de archivos (la vacía la edge function "cargar-docs")
create table if not exists public._docs_carga (
    id         bigserial primary key,
    folio      text not null references public.funnel_ventas (folio) on delete cascade,
    tipo       text not null,
    nombre     text not null,
    mime       text not null,
    b64        text not null,
    user_id    uuid,
    subido_por text,
    error      text,
    creado     timestamptz not null default now()
);
alter table public._docs_carga enable row level security;
revoke all on public._docs_carga from anon, authenticated;
revoke all on sequence public._docs_carga_id_seq from anon, authenticated;

-- Folio de la venta original para la restitución de «Venta-Restitucion 0089»
update public.restituciones set id_propuesta_original = 'VTA-0089' where id_propuesta_original = 'VTA-R0089';
select public._funnel_recalcular_restitucion(folio) from (select distinct id_propuesta_original folio from public.restituciones) x;
