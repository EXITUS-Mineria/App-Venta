-- ============================================================
-- Web Push: suscripciones del navegador para avisos nativos.
--   El envío lo hace la Edge Function "enviar-push" (service role),
--   disparada por un Database Webhook en INSERT de public.notificaciones.
--   El sitio sólo guarda/borra su suscripción con las funciones de aquí.
-- ============================================================
create table if not exists public.push_suscripciones (
    id          bigint generated always as identity primary key,
    user_id     uuid not null references auth.users (id) on delete cascade,
    endpoint    text not null unique,          -- URL del servicio push del navegador
    p256dh      text not null,                 -- clave pública de la suscripción
    auth        text not null,                 -- secreto de la suscripción
    user_agent  text,
    creada      timestamptz not null default now(),
    actualizada timestamptz not null default now()
);
create index if not exists push_suscripciones_usuario on public.push_suscripciones (user_id);

alter table public.push_suscripciones enable row level security;
-- Nadie la toca directo: sólo estas funciones y la Edge Function (service role).
revoke all on public.push_suscripciones from anon, authenticated;

-- Guarda o actualiza la suscripción del usuario con sesión.
create or replace function public.guardar_push_suscripcion(
    p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
    perform public._exigir_activo();
    if v_uid is null then raise exception 'Sin sesión'; end if;
    insert into public.push_suscripciones (user_id, endpoint, p256dh, auth, user_agent)
    values (v_uid, p_endpoint, p_p256dh, p_auth, left(coalesce(p_user_agent, ''), 300))
    on conflict (endpoint) do update
        set user_id    = excluded.user_id,
            p256dh     = excluded.p256dh,
            auth       = excluded.auth,
            user_agent = excluded.user_agent,
            actualizada = now();
end $$;

-- Borra la suscripción del usuario con sesión (al cerrar sesión o desuscribirse).
-- No exige perfil activo: la limpieza debe funcionar aunque la cuenta se desactive.
create or replace function public.borrar_push_suscripcion(p_endpoint text)
returns void
language plpgsql security definer set search_path = public as $$
begin
    delete from public.push_suscripciones
     where user_id = auth.uid() and endpoint = p_endpoint;
end $$;

revoke all on function public.guardar_push_suscripcion(text, text, text, text) from public, anon, authenticated;
revoke all on function public.borrar_push_suscripcion(text) from public, anon, authenticated;
grant execute on function public.guardar_push_suscripcion(text, text, text, text) to authenticated;
grant execute on function public.borrar_push_suscripcion(text) to authenticated;
