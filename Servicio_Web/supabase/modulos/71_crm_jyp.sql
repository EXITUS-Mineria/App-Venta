-- ============================================================
-- MÓDULO 71 — CRM: las cuentas JyP de una propuesta se consultan al CRM
--
--  · Al apartar, cada crédito JyP de la propuesta (EN REVISIÓN) genera una consulta PENDIENTE.
--    Los grupos NO se consultan: siguen el proceso manual de siempre.
--  · El CRM (sistema externo) llama a dos funciones con una clave propia:
--        crm_pendientes(clave)           -> lo que hay que contestar (sólo vReference)
--        crm_responder(clave, respuestas) -> LIBERAR / NO_LIBERAR por consulta
--  · Aprobar queda bloqueado (trigger, no sólo botón) mientras haya consultas vigentes o
--    cuentas NO_LIBERABLE sin decidir. A los N días hábiles (lunes a viernes, config
--    crm_jyp_dias_habiles = 3) sin respuesta pasan a VENCIDA, se avisa al validador y Aprobar se habilita.
--  · Con la respuesta, el validador elige: confirmar (se quitan las NO_LIBERABLE) o manual.
--  · Apagado por defecto: config crm_jyp_activo = true lo enciende.
--
-- Requiere 10, 42 (config_app), 46 (_num_config), 49 (vigencia, _fmt_mx). Idempotente.
-- ============================================================

insert into public.config_app (clave, valor, descripcion) values
    ('crm_jyp_activo',       'false', 'Consultar al CRM las cuentas JyP de cada propuesta nueva (bloquea Aprobar hasta responder o vencer el plazo)'),
    ('crm_jyp_dias_habiles', '3',     'Días hábiles (lunes a viernes) que tiene el CRM para responder antes de pasar al proceso manual')
on conflict (clave) do nothing;

-- ---------- tablas ----------
alter table public.propuestas add column if not exists crm_resuelto_en timestamptz;
alter table public.propuestas add column if not exists crm_modo text check (crm_modo in ('CONFIRMADO', 'MANUAL'));

create table if not exists public.consultas_crm (
    id            bigserial primary key,
    id_propuesta  text not null references public.propuestas on delete cascade,
    v_reference   text not null,
    estado        text not null default 'PENDIENTE'
                  check (estado in ('PENDIENTE', 'LIBERABLE', 'NO_LIBERABLE', 'VENCIDA', 'CANCELADA')),
    responsable   text,
    comentario    text,
    creada_en     timestamptz not null default now(),
    vence_en      timestamptz not null,
    respondida_en timestamptz,
    unique (id_propuesta, v_reference)
);
create index if not exists consultas_crm_pendientes on public.consultas_crm (vence_en) where estado = 'PENDIENTE';
alter table public.consultas_crm enable row level security;
revoke all on public.consultas_crm from anon, authenticated;

-- Claves del CRM: sólo se guarda el hash (sha256). La clave en claro se muestra una vez al crearla.
create table if not exists public.crm_claves (
    hash     text primary key,
    nombre   text not null,
    activa   boolean not null default true,
    creada_en timestamptz not null default now()
);
alter table public.crm_claves enable row level security;
revoke all on public.crm_claves from anon, authenticated;

-- ---------- ayudas ----------
create or replace function public._crm_activo() returns boolean
language sql stable security definer set search_path = public as $$
    select coalesce((select valor = 'true'::jsonb from public.config_app where clave = 'crm_jyp_activo'), false)
$$;

-- Suma N días hábiles (lunes a viernes, hora de México) conservando la hora.
-- shortcut: sólo excluye fines de semana; para feriados agregar tabla dias_inhabiles y saltarlos aquí.
create or replace function public._crm_vence(p_desde timestamptz) returns timestamptz
language plpgsql stable set search_path = public as $$
declare d timestamp := p_desde at time zone 'America/Mexico_City'; n int := 0;
        v_dias int := public._num_config('crm_jyp_dias_habiles', 3)::int;
begin
    while n < v_dias loop
        d := d + interval '1 day';
        if extract(isodow from d) < 6 then n := n + 1; end if;
    end loop;
    return d at time zone 'America/Mexico_City';
end $$;

-- Texto de por qué no se puede aprobar (null = se puede).
create or replace function public._crm_bloqueo(p_id text) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_vence timestamptz;
begin
    select min(vence_en) into v_vence from public.consultas_crm
     where id_propuesta = p_id and estado = 'PENDIENTE' and vence_en > now();
    if v_vence is not null then
        return 'Esperando respuesta del CRM sobre las cuentas JyP (plazo hasta ' || public._fmt_mx(v_vence) || ')';
    end if;
    if exists (select 1 from public.consultas_crm c
                 join public.propuestas p on p.id_propuesta = c.id_propuesta
                 join public.propuesta_detalle d on d.id_propuesta = c.id_propuesta
                  and d.tipo_cartera = 'JyP' and d.vreference = c.v_reference
                where c.id_propuesta = p_id and c.estado = 'NO_LIBERABLE'
                  and c.respondida_en > coalesce(p.crm_resuelto_en, '-infinity')) then
        return 'El CRM marcó cuentas como no vendibles: confirma quitarlas o elige el proceso manual';
    end if;
    return null;
end $$;

-- ---------- triggers ----------
-- Alta: una consulta por crédito JyP nuevo de una propuesta EN REVISIÓN (una sola pasada por INSERT).
create or replace function public._tg_detalle_crm_alta() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_vence timestamptz;
begin
    if not public._crm_activo() then return null; end if;
    v_vence := public._crm_vence(now());
    insert into public.consultas_crm (id_propuesta, v_reference, vence_en)
    select distinct n.id_propuesta, n.vreference, v_vence
      from nuevos n join public.propuestas p on p.id_propuesta = n.id_propuesta and p.estatus = 'EN REVISIÓN'
     where n.tipo_cartera = 'JyP'
    on conflict (id_propuesta, v_reference) do nothing;
    -- la propuesta no debe vencer (liberar créditos) antes de que el CRM tenga tiempo de contestar + 1 día para revisar
    update public.propuestas p set vence = v_vence + interval '1 day'
     where p.estatus = 'EN REVISIÓN' and p.vence < v_vence + interval '1 day'
       and p.id_propuesta in (select id_propuesta from nuevos where tipo_cartera = 'JyP');
    return null;
end $$;
drop trigger if exists tr_detalle_crm_alta on public.propuesta_detalle;
create trigger tr_detalle_crm_alta after insert on public.propuesta_detalle
    referencing new table as nuevos for each statement execute function public._tg_detalle_crm_alta();

-- Si se quita un crédito de la propuesta, su consulta abierta se cancela (el CRM deja de verla).
create or replace function public._tg_detalle_crm_baja() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    update public.consultas_crm c set estado = 'CANCELADA'
     where c.estado in ('PENDIENTE', 'VENCIDA')
       and (c.id_propuesta, c.v_reference) in (select id_propuesta, vreference from viejas where tipo_cartera = 'JyP');
    return null;
end $$;
drop trigger if exists tr_detalle_crm_baja on public.propuesta_detalle;
create trigger tr_detalle_crm_baja after delete on public.propuesta_detalle
    referencing old table as viejas for each statement execute function public._tg_detalle_crm_baja();

-- Rechazada o liberada: no queda nada por preguntar.
create or replace function public._tg_propuesta_crm_cierre() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    update public.consultas_crm set estado = 'CANCELADA'
     where id_propuesta = new.id_propuesta and estado in ('PENDIENTE', 'VENCIDA');
    return null;
end $$;
drop trigger if exists tr_propuesta_crm_cierre on public.propuestas;
create trigger tr_propuesta_crm_cierre after update of estatus on public.propuestas
    for each row when (new.estatus in ('RECHAZADA', 'LIBERADA') and old.estatus is distinct from new.estatus)
    execute function public._tg_propuesta_crm_cierre();

-- Candado: EN REVISIÓN -> APROBADA sólo si el CRM ya no bloquea (lo protege aunque llamen la RPC directo).
create or replace function public._tg_propuesta_crm_candado() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text;
begin
    if old.estatus = 'EN REVISIÓN' and new.estatus = 'APROBADA' then
        v := public._crm_bloqueo(new.id_propuesta);
        if v is not null then raise exception '%', v; end if;
    end if;
    return new;
end $$;
drop trigger if exists tr_propuesta_crm_candado on public.propuestas;
create trigger tr_propuesta_crm_candado before update of estatus on public.propuestas
    for each row execute function public._tg_propuesta_crm_candado();

-- ---------- API del CRM (clave propia; se llama con la anon key + p_clave) ----------
create or replace function public._crm_clave_ok(p_clave text) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
    if coalesce(p_clave, '') = ''
       or not exists (select 1 from public.crm_claves
                       where activa and hash = encode(sha256(convert_to(p_clave, 'UTF8')), 'hex')) then
        perform pg_sleep(1);   -- frena fuerza bruta
        raise exception 'Clave del CRM inválida' using errcode = '42501';
    end if;
end $$;

create or replace function public.crm_pendientes(p_clave text)
returns table (id bigint, vreference text, creada_en timestamptz, vence_en timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._crm_clave_ok(p_clave);
    return query
    select c.id, c.v_reference, c.creada_en, c.vence_en
      from public.consultas_crm c
      join public.propuestas p on p.id_propuesta = c.id_propuesta and p.estatus = 'EN REVISIÓN'
     where c.estado = 'PENDIENTE' and c.vence_en > now()
     order by c.id;
end $$;

-- p_respuestas: [{"id": 12, "decision": "LIBERAR" | "NO_LIBERAR", "responsable": "...", "comentario": "..."}]
-- Idempotente: sólo cambia consultas PENDIENTE o VENCIDA (una respuesta tardía todavía sirve);
-- una ya contestada o cancelada se ignora.
create or replace function public.crm_responder(p_clave text, p_respuestas jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare r jsonb; v_estado text; v_prop text; v_ok int := 0; v_ign int := 0; v_props text[] := '{}'; p text; v_no int;
begin
    perform public._crm_clave_ok(p_clave);
    if jsonb_typeof(coalesce(p_respuestas, '[]'::jsonb)) <> 'array' then
        raise exception 'p_respuestas debe ser un arreglo JSON';
    end if;
    for r in select * from jsonb_array_elements(coalesce(p_respuestas, '[]'::jsonb)) loop
        v_estado := case upper(trim(coalesce(r ->> 'decision', '')))
                        when 'LIBERAR' then 'LIBERABLE' when 'NO_LIBERAR' then 'NO_LIBERABLE' end;
        if v_estado is null or coalesce(r ->> 'id', '') !~ '^\d+$' then v_ign := v_ign + 1; continue; end if;
        v_prop := null;
        update public.consultas_crm c
           set estado = v_estado, respondida_en = now(),
               responsable = left(nullif(trim(coalesce(r ->> 'responsable', '')), ''), 120),
               comentario  = left(nullif(trim(coalesce(r ->> 'comentario', '')), ''), 500)
         where c.id = (r ->> 'id')::bigint and c.estado in ('PENDIENTE', 'VENCIDA')
           and exists (select 1 from public.propuestas x where x.id_propuesta = c.id_propuesta and x.estatus = 'EN REVISIÓN')
        returning c.id_propuesta into v_prop;
        if v_prop is null then v_ign := v_ign + 1;
        else v_ok := v_ok + 1; v_props := v_props || v_prop; end if;
    end loop;

    -- avisa al validador cuando una propuesta ya no tiene consultas pendientes
    for p in select distinct x from unnest(v_props) x loop
        if not exists (select 1 from public.consultas_crm where id_propuesta = p and estado = 'PENDIENTE') then
            select count(*) into v_no from public.consultas_crm where id_propuesta = p and estado = 'NO_LIBERABLE';
            perform public._notificar(array['validador'], null, 'Respuesta del CRM: ' || p,
                format('El CRM contestó las cuentas JyP; %s marcada(s) como no vendibles. Confirma o elige el proceso manual.', v_no), 'revision');
        end if;
    end loop;
    return jsonb_build_object('aplicadas', v_ok, 'ignoradas', v_ign);
end $$;

-- ---------- vencimiento (pg_cron) ----------
create or replace function public.crm_vencer() returns integer
language plpgsql volatile security definer set search_path = public as $$
declare p record; n integer := 0; v_dias int := public._num_config('crm_jyp_dias_habiles', 3)::int;
begin
    for p in select id_propuesta, count(*) as cuentas from public.consultas_crm
              where estado = 'PENDIENTE' and vence_en <= now() group by id_propuesta loop
        update public.consultas_crm set estado = 'VENCIDA'
         where id_propuesta = p.id_propuesta and estado = 'PENDIENTE' and vence_en <= now();
        perform public._notificar(array['validador'], null, 'CRM sin respuesta: ' || p.id_propuesta,
            format('Pasaron %s días hábiles sin respuesta del CRM para %s cuenta(s) JyP. Ya puedes aprobarla con el proceso manual.', v_dias, p.cuentas),
            'revision');
        n := n + 1;
    end loop;
    return n;
end $$;

create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'crm-vencer';
select cron.schedule('crm-vencer', '*/15 * * * *', 'select public.crm_vencer()');

-- ---------- funciones del validador (app web) ----------
-- Estado CRM de una propuesta: motivo de bloqueo + una fila por cuenta consultada.
create or replace function public.crm_estado(p_id text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_rol(array['validador'], 'ver las consultas al CRM');
    return jsonb_build_object(
        'bloqueo', public._crm_bloqueo(p_id),
        'filas', coalesce((select jsonb_agg(jsonb_build_object(
                    'vreference', c.v_reference, 'estado', c.estado, 'responsable', c.responsable,
                    'comentario', c.comentario, 'respondida_en', c.respondida_en, 'vence_en', c.vence_en,
                    'pendiente_nuevo', c.respondida_en > coalesce(p.crm_resuelto_en, '-infinity')) order by c.id)
                  from public.consultas_crm c join public.propuestas p on p.id_propuesta = c.id_propuesta
                 where c.id_propuesta = p_id and c.estado <> 'CANCELADA'), '[]'::jsonb));
end $$;

-- p_modo: CONFIRMAR = quita las cuentas NO_LIBERABLE (usa quitar_partidas) · MANUAL = el validador decide a mano.
create or replace function public.crm_resolver(p_id text, p_modo text) returns json
language plpgsql volatile security definer set search_path = public as $$
declare v_p public.propuestas; v_refs text[] := '{}';
begin
    perform public._exigir_rol(array['validador'], 'resolver las consultas al CRM');
    if p_modo not in ('CONFIRMAR', 'MANUAL') then raise exception 'Modo no válido: %', p_modo; end if;
    select * into v_p from public.propuestas where id_propuesta = p_id for update;
    if not found then raise exception 'No existe la propuesta %', p_id; end if;
    if v_p.estatus <> 'EN REVISIÓN' then raise exception 'La propuesta % ya no está en revisión (está %)', p_id, v_p.estatus; end if;
    if p_modo = 'CONFIRMAR' then
        select coalesce(array_agg(c.v_reference), '{}') into v_refs
          from public.consultas_crm c
          join public.propuesta_detalle d on d.id_propuesta = c.id_propuesta and d.tipo_cartera = 'JyP' and d.vreference = c.v_reference
         where c.id_propuesta = p_id and c.estado = 'NO_LIBERABLE';
        if cardinality(v_refs) > 0 then perform public.quitar_partidas(p_id, v_refs, '{}'); end if;
    end if;
    update public.propuestas
       set crm_resuelto_en = now(), crm_modo = case p_modo when 'CONFIRMAR' then 'CONFIRMADO' else 'MANUAL' end
     where id_propuesta = p_id;
    return json_build_object('id_propuesta', p_id, 'modo', p_modo, 'quitadas', cardinality(v_refs));
end $$;

-- Administrador: crea una clave para el CRM. Devuelve la clave en claro UNA vez (no se puede recuperar).
-- Revocar: update public.crm_claves set activa = false where nombre = '...';
create or replace function public.admin_crm_nueva_clave(p_nombre text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare v_clave text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
    -- Editor SQL de Supabase (sin sesión) o un administrador de la web. Un validador NO: podría contestar sus propias consultas.
    if auth.uid() is not null and not exists (select 1 from public.perfiles where user_id = auth.uid() and activo and rol = 'admin') then
        raise exception 'Sin acceso' using errcode = '42501';
    end if;
    if coalesce(trim(p_nombre), '') = '' then raise exception 'Escribe un nombre para la clave'; end if;
    insert into public.crm_claves (hash, nombre) values (encode(sha256(convert_to(v_clave, 'UTF8')), 'hex'), trim(p_nombre));
    return v_clave;
end $$;

-- ---------- permisos ----------
do $$
declare f text;
begin
    foreach f in array array[
        '_crm_activo()', '_crm_vence(timestamptz)', '_crm_bloqueo(text)', '_crm_clave_ok(text)',
        '_tg_detalle_crm_alta()', '_tg_detalle_crm_baja()', '_tg_propuesta_crm_cierre()', '_tg_propuesta_crm_candado()',
        'crm_vencer()', 'crm_pendientes(text)', 'crm_responder(text, jsonb)',
        'crm_estado(text)', 'crm_resolver(text, text)', 'admin_crm_nueva_clave(text)'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
    end loop;
end $$;
-- El CRM entra con la anon key + su clave (se valida dentro de la función)
grant execute on function public.crm_pendientes(text) to anon, authenticated, service_role;
grant execute on function public.crm_responder(text, jsonb) to anon, authenticated, service_role;
-- La app web (usuario con sesión)
grant execute on function public.crm_estado(text) to authenticated;
grant execute on function public.crm_resolver(text, text) to authenticated;
grant execute on function public.admin_crm_nueva_clave(text) to authenticated;
