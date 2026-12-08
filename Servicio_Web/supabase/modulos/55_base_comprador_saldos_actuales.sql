-- ============================================================
-- 55 · Base final para el comprador con saldos actuales
-- layout_propuesta toma los datos del crédito de la base vigente (BASE_JYP / BASE_GRUPAL) y, si el
-- crédito ya no viene en la base, usa la foto guardada al proponer (propuesta_detalle.datos).
-- El sitio arma con esto la base corta para el comprador (Venta, vOpenned, vReference, saldos…).
-- ============================================================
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
