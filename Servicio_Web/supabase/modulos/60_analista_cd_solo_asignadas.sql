-- ============================================================
-- 60 · El analista de Control documental (rol control_doc) sólo ve las ventas que le asignan.
-- Lo demás que era «de Control documental» (bandeja post-venta, subir bases, funnel, dashboard, avisos generales)
-- queda para el gerente de Control documental (gerente_cd). Aplicada como app_venta_60_analista_cd_solo_asignadas.
-- ============================================================
create or replace function public.tiene_rol(p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.perfiles where user_id = auth.uid() and activo
                   and (rol in ('admin', 'validador', 'gerente')
                        or (rol = any (p_roles) and rol <> 'control_doc')
                        or (rol = 'gerente_cd' and 'control_doc' = any (p_roles))))
$$;

create or replace function public._notificar(p_roles text[], p_user uuid, p_titulo text, p_mensaje text, p_enlace text)
returns void language plpgsql security definer set search_path = public as $$
begin
    insert into public.notificaciones (user_id, titulo, mensaje, enlace)
    select p.user_id, p_titulo, p_mensaje, p_enlace
    from public.perfiles p
    where p.activo and p.user_id is distinct from auth.uid()
      and ((p_roles is not null and (p.rol = 'admin' or (p.rol = any (p_roles) and p.rol <> 'control_doc')
                                     or (p.rol = 'gerente_cd' and 'control_doc' = any (p_roles))))
           or p.user_id = p_user);
end $$;

create or replace function public._cd_ver()
returns void language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    if not (coalesce(public._cd_rol() = 'control_doc', false) or public.tiene_rol(array['control_doc', 'auxiliar'])) then
        raise exception 'Sin acceso a Control documental' using errcode = '42501';
    end if;
end $$;
-- cd_analistas() y cd_vendedores_analistas(): rechazan al analista (ver migración aplicada).
