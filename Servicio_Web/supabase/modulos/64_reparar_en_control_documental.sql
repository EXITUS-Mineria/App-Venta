-- ============================================================
-- Reparar propuestas también cuando están EN CONTROL DOCUMENTAL (después de la validación):
-- permite quitar (o reincorporar) una partida que se olvidó retirar al validar.
-- Misma función que 57, con el estatus extra. Requiere 57 y 59. Idempotente.
-- ============================================================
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
    if v_p.estatus not in ('EN REVISIÓN', 'EN CONTROL DOCUMENTAL', 'APROBADA') then
        raise exception 'Sólo se pueden reparar propuestas EN REVISIÓN, EN CONTROL DOCUMENTAL o APROBADA (está %)', v_p.estatus;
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
notify pgrst, 'reload schema';
