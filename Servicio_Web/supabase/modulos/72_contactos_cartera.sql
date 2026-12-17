-- ============================================================
-- 72 · Dirección y teléfono de las cuentas para la base final
-- BASE_JYP / BASE_GRUPAL no traen domicilio ni teléfonos. Los trae sync_contactos.js (Railway):
--   Grupal ← MotherDuck cobranza_db.main.asig_grpl · JyP ← API de cartera actual.
-- Se guardan por vReference en contactos_cartera (con los nombres de columna que usa el layout de venta)
-- y layout_propuesta los mezcla al armar la base final. Datos personales: sin acceso desde el sitio,
-- sólo la función de servicio y layout_propuesta (security definer).
-- ============================================================
create table if not exists public.contactos_cartera (
    vreference  text primary key,
    tipo        text not null check (tipo in ('JyP', 'Grupal')),
    datos       jsonb not null default '{}'::jsonb,
    actualizado timestamptz not null default now()
);
alter table public.contactos_cartera enable row level security;
revoke all on public.contactos_cartera from public, anon, authenticated;

-- p_filas: [{ "ref": "GI0001", "datos": { "Direccion": "...", "Celular": "..." } }]
create or replace function public.contactos_registrar(p_tipo text, p_filas jsonb) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare n integer;
begin
    perform public._solo_servicio();
    insert into public.contactos_cartera (vreference, tipo, datos)
    select trim(f->>'ref'), p_tipo, f->'datos'
      from jsonb_array_elements(p_filas) f
     where nullif(trim(f->>'ref'), '') is not null
    on conflict (vreference) do update set tipo = excluded.tipo, datos = excluded.datos, actualizado = now();
    get diagnostics n = row_count;
    return n;
end $$;
revoke all on function public.contactos_registrar(text, jsonb) from public, anon, authenticated;
grant execute on function public.contactos_registrar(text, jsonb) to service_role;

create or replace function public.layout_propuesta(p_id text)
returns table (tipo_cartera text, datos jsonb, columnas text[])
language plpgsql stable security definer set search_path = public as $$
declare v_p public.propuestas;
begin
    perform public._exigir_activo();
    select * into v_p from public.propuestas where id_propuesta = p_id;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if not public.tiene_rol(array['auxiliar', 'validador', 'control_doc'])
       and not (v_p.user_id = auth.uid() and v_p.estatus in ('APROBADA', 'EN VENTA', 'APARTADA')) then
        raise exception 'La base final se puede descargar cuando la venta está aprobada (está %)', v_p.estatus
            using errcode = '42501';
    end if;
    return query
    with cols as (select c.cartera, c.columnas from public.cargas c
                   where c.id in (select max(id) from public.cargas group by cartera))
    select d.tipo_cartera,
           coalesce(d.datos, '{}'::jsonb)
             || coalesce(case when d.tipo_cartera = 'JyP'
                    then (select to_jsonb(b) from public."BASE_JYP" b where b."vReference" = d.vreference limit 1)
                    else (select to_jsonb(b) from public."BASE_GRUPAL" b where b."vReference" = d.vreference limit 1) end, '{}'::jsonb)
             || coalesce((select c.datos from public.contactos_cartera c where c.vreference = d.vreference), '{}'::jsonb)
             || case when d.tipo_cartera = 'Grupal'
                    then jsonb_build_object('Vender', 'SÍ', 'MotivoNoVender', '') else '{}'::jsonb end,
           (select c.columnas from cols c where c.cartera = d.tipo_cartera)
      from public.propuesta_detalle d where d.id_propuesta = p_id
    union all
    select 'Grupal'::text,
           coalesce(x.datos, jsonb_build_object('vGroupId', x.vgroupid, 'vReference', x.vreference, 'vName', x.nombre))
             || coalesce((select c.datos from public.contactos_cartera c where c.vreference = x.vreference), '{}'::jsonb)
             || jsonb_build_object('Vender', 'NO', 'MotivoNoVender', coalesce(nullif(trim(x.estatus_cred), ''), 'No activo') || ' — no se vende ni se cobra'),
           (select c.columnas from cols c where c.cartera = 'Grupal')
      from public.grupal_no_vendibles x
     where x.vgroupid in (select d.vgroupid from public.propuesta_detalle d where d.id_propuesta = p_id and d.tipo_cartera = 'Grupal');
end $$;
revoke all on function public.layout_propuesta(text) from public, anon;
grant execute on function public.layout_propuesta(text) to authenticated;
