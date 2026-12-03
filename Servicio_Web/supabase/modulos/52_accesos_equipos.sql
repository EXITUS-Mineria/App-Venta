-- ============================================================
-- ACCESOS Y EQUIPOS POR USUARIO
--  Cada vez que alguien abre el sistema (o entra con su contraseña) el navegador llama registrar_acceso:
--  se guarda IP (la que ve Supabase: cf-connecting-ip / x-forwarded-for), país, navegador/sistema y un
--  identificador del equipo (uuid guardado en el navegador). Por usuario queda la lista de equipos usados
--  (primera y última vez, última IP, número de accesos) y una bitácora de accesos (se guardan 180 días).
--  Eventos: 'login' (entró con contraseña), 'apertura' (abrió el sitio con sesión viva), 'salida' (botón Salir),
--  'inactividad' (cierre automático tras 1 hora sin uso).
--  Admin/validador consultan con accesos_usuario(p_user) y accesos_recientes().
-- Requiere 11 (perfiles, es_admin). Idempotente.
-- ============================================================
create table if not exists public.usuario_equipos (
    user_id      uuid not null,
    equipo_id    text not null,
    descripcion  text,
    sistema      text,
    navegador    text,
    pantalla     text,
    zona         text,
    primera_vez  timestamptz not null default now(),
    ultima_vez   timestamptz not null default now(),
    ultima_ip    text,
    pais         text,
    accesos      integer not null default 0,
    primary key (user_id, equipo_id)
);
alter table public.usuario_equipos enable row level security;
revoke all on public.usuario_equipos from anon, authenticated;

create table if not exists public.accesos_log (
    id          bigserial primary key,
    user_id     uuid not null,
    equipo_id   text,
    evento      text not null check (evento in ('login', 'apertura', 'salida', 'inactividad')),
    ip          text,
    pais        text,
    user_agent  text,
    creado      timestamptz not null default now()
);
create index if not exists accesos_log_user_idx on public.accesos_log (user_id, creado desc);
create index if not exists accesos_log_creado_idx on public.accesos_log (creado);
alter table public.accesos_log enable row level security;
revoke all on public.accesos_log from anon, authenticated;

-- IP del cliente según encabezados de la petición (Cloudflare delante de Supabase).
create or replace function public._ip_cliente()
returns text language sql stable set search_path = public as $$
    select nullif(trim(coalesce(
        current_setting('request.headers', true)::json ->> 'cf-connecting-ip',
        split_part(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ',', 1),
        current_setting('request.headers', true)::json ->> 'x-real-ip')), '')
$$;

create or replace function public.registrar_acceso(p_equipo text, p_info jsonb default '{}'::jsonb, p_evento text default 'apertura')
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
    v_user uuid := auth.uid();
    v_hdr  json := current_setting('request.headers', true)::json;
    v_ip   text := public._ip_cliente();
    v_pais text := v_hdr ->> 'cf-ipcountry';
    v_ua   text := left(v_hdr ->> 'user-agent', 400);
    v_eq   text := left(nullif(trim(p_equipo), ''), 64);
    v_nuevo boolean := false;
begin
    if v_user is null then raise exception 'Sin sesión' using errcode = '42501'; end if;
    if p_evento not in ('login', 'apertura', 'salida', 'inactividad') then raise exception 'Evento no válido'; end if;
    p_info := coalesce(p_info, '{}'::jsonb);

    if v_eq is not null then
        insert into public.usuario_equipos as e (user_id, equipo_id, descripcion, sistema, navegador, pantalla, zona, ultima_ip, pais, accesos)
        values (v_user, v_eq, left(p_info ->> 'descripcion', 200), left(p_info ->> 'sistema', 60), left(p_info ->> 'navegador', 60),
                left(p_info ->> 'pantalla', 30), left(p_info ->> 'zona', 60), v_ip, v_pais,
                case when p_evento in ('login', 'apertura') then 1 else 0 end)
        on conflict (user_id, equipo_id) do update set
            descripcion = coalesce(excluded.descripcion, e.descripcion), sistema = coalesce(excluded.sistema, e.sistema),
            navegador = coalesce(excluded.navegador, e.navegador), pantalla = coalesce(excluded.pantalla, e.pantalla),
            zona = coalesce(excluded.zona, e.zona), ultima_vez = now(), ultima_ip = coalesce(excluded.ultima_ip, e.ultima_ip),
            pais = coalesce(excluded.pais, e.pais), accesos = e.accesos + excluded.accesos
        returning (xmax = 0) into v_nuevo;
    end if;

    insert into public.accesos_log (user_id, equipo_id, evento, ip, pais, user_agent)
    values (v_user, v_eq, p_evento, v_ip, v_pais, v_ua);

    -- limpieza ligera: bitácora de 180 días
    if random() < 0.02 then delete from public.accesos_log where creado < now() - interval '180 days'; end if;

    return jsonb_build_object('ip', v_ip, 'pais', v_pais, 'equipo_nuevo', coalesce(v_nuevo, false));
end $$;
revoke all on function public.registrar_acceso(text, jsonb, text) from public, anon;
grant execute on function public.registrar_acceso(text, jsonb, text) to authenticated;

-- Equipos y últimos accesos de un usuario (admin/validador).
create or replace function public.accesos_usuario(p_user uuid, p_limite integer default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    if not public.es_admin() then raise exception 'Sólo administradores'; end if;
    return jsonb_build_object(
        'equipos', coalesce((select jsonb_agg(to_jsonb(e) - 'user_id' order by e.ultima_vez desc)
                               from public.usuario_equipos e where e.user_id = p_user), '[]'::jsonb),
        'accesos', coalesce((select jsonb_agg(to_jsonb(a) - 'user_id' - 'id' order by a.creado desc)
                               from (select * from public.accesos_log where user_id = p_user
                                      order by creado desc limit least(greatest(coalesce(p_limite, 50), 1), 500)) a), '[]'::jsonb));
end $$;
revoke all on function public.accesos_usuario(uuid, integer) from public, anon;
grant execute on function public.accesos_usuario(uuid, integer) to authenticated;

-- Resumen por usuario para la tabla de Usuarios: equipos usados, último acceso, última IP.
create or replace function public.accesos_resumen()
returns table (user_id uuid, equipos integer, ultimo_acceso timestamptz, ultima_ip text)
language plpgsql stable security definer set search_path = public as $$
begin
    if not public.es_admin() then raise exception 'Sólo administradores'; end if;
    return query
        select e.user_id, count(*)::int, max(e.ultima_vez),
               (array_agg(e.ultima_ip order by e.ultima_vez desc))[1]
          from public.usuario_equipos e group by e.user_id;
end $$;
revoke all on function public.accesos_resumen() from public, anon;
grant execute on function public.accesos_resumen() to authenticated;

notify pgrst, 'reload schema';
