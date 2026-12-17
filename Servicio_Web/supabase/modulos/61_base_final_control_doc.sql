-- ============================================================
-- 61 · Base final también desde Control documental
-- El botón «Base final» de Control documental descarga el mismo Excel que el resto del sitio:
--  - layout_propuesta ahora también la puede leer el rol control_doc (mismo cuerpo que en 55).
--  - propuesta_de_folio(folio) da la propuesta de una venta del Funnel (null si es una venta histórica).
-- ============================================================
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
             || case when d.tipo_cartera = 'Grupal'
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
revoke all on function public.layout_propuesta(text) from public, anon;
grant execute on function public.layout_propuesta(text) to authenticated;

create or replace function public.propuesta_de_folio(p_folio text) returns text
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    return (select f.id_propuesta from public.funnel_ventas f where f.folio = p_folio);
end $$;
revoke all on function public.propuesta_de_folio(text) from public, anon;
grant execute on function public.propuesta_de_folio(text) to authenticated;
