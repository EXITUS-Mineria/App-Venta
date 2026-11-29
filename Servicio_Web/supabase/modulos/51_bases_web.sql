-- ============================================================
-- BASES DESDE EL SITIO (las sube Control documental)
--  Control documental sube Base JyP / Base Grupal (CSV o Excel) desde su módulo; el navegador la lee y la
--  manda por partes a una tabla de paso (BASE_JYP_NUEVA / BASE_GRUPAL_NUEVA). Al terminar queda «en cola» y
--  un trabajo de pg_cron (cada minuto) la publica: reemplaza BASE_JYP / BASE_GRUPAL, rearma la cartera de
--  búsqueda (cargar_cartera_desde_tablas: los apartados se conservan) y se reaplican exclusiones y vendidos.
--  Avisa a quien la subió, a validadores/admin y a vendedores.
--  Mismas reglas que cargar_supabase.py: columnas obligatorias vReference, Estado, Municipio, nPendingK, Estatus
--  (+ vGroupId en Grupal) y al menos un crédito «Disponible».
-- Requiere 11, 21, 26, 50. Idempotente.
-- ============================================================
create table if not exists public.bases_cargas (
    id              bigserial primary key,
    cartera         text not null check (cartera in ('JyP', 'Grupal')),
    archivo         text,
    columnas        text[] not null,
    filas_esperadas integer not null,
    filas_subidas   integer not null default 0,
    disponibles     integer,
    estatus         text not null default 'subiendo' check (estatus in ('subiendo', 'en_cola', 'publicando', 'publicada', 'error', 'cancelada')),
    error           text,
    resultado       jsonb,
    user_id         uuid,
    creado_por      text,
    creado          timestamptz not null default now(),
    publicado       timestamptz
);
alter table public.bases_cargas enable row level security;
revoke all on public.bases_cargas from anon, authenticated;

create or replace function public._base_tabla(p_cartera text, p_nueva boolean) returns text
language sql immutable set search_path = public as $$ select 'BASE_' || upper(p_cartera) || case when p_nueva then '_NUEVA' else '' end $$;

-- 1) Empieza: valida columnas y crea la tabla de paso
create or replace function public.bases_iniciar(p_cartera text, p_columnas text[], p_archivo text, p_filas integer) returns bigint
language plpgsql volatile security definer set search_path = public as $$
declare v_id bigint; v_tabla text; v_req text[]; v_falt text[];
begin
    perform public._cd_exigir();
    if p_cartera not in ('JyP', 'Grupal') then raise exception 'Cartera no válida'; end if;
    if coalesce(p_filas, 0) < 1 then raise exception 'El archivo no trae registros'; end if;
    if cardinality(p_columnas) <> (select count(distinct x) from unnest(p_columnas) x) then raise exception 'Hay columnas repetidas en el encabezado'; end if;
    v_req := array['vReference', 'Estado', 'Municipio', 'nPendingK', 'Estatus'] || case when p_cartera = 'Grupal' then array['vGroupId'] else '{}' end;
    select array_agg(r) into v_falt from unnest(v_req) r where r <> all (p_columnas);
    if v_falt is not null then raise exception 'Al archivo le faltan columnas: %', array_to_string(v_falt, ', '); end if;
    if not (p_columnas && array['iDays', 'Diasatraso_hoy', 'dias hoy']) then
        raise exception 'Falta la columna de días de atraso (iDays, Diasatraso_hoy o «dias hoy»)';
    end if;
    if exists (select 1 from public.bases_cargas where cartera = p_cartera and estatus in ('en_cola', 'publicando')) then
        raise exception 'Ya hay una base % en publicación; espera a que termine', p_cartera;
    end if;
    update public.bases_cargas set estatus = 'cancelada', error = 'Reemplazada por otra carga' where cartera = p_cartera and estatus = 'subiendo';
    v_tabla := public._base_tabla(p_cartera, true);
    execute format('drop table if exists public.%I', v_tabla);
    execute format('create table public.%I (%s)', v_tabla, (select string_agg(format('%I text', x), ', ' order by o) from unnest(p_columnas) with ordinality t(x, o)));
    execute format('alter table public.%I enable row level security', v_tabla);
    execute format('revoke all on public.%I from anon, authenticated', v_tabla);
    insert into public.bases_cargas (cartera, archivo, columnas, filas_esperadas, user_id, creado_por)
    values (p_cartera, p_archivo, p_columnas, p_filas, auth.uid(), public._quien()) returning id into v_id;
    return v_id;
end $$;

-- 2) Sube una parte: arreglo de renglones (cada renglón = arreglo de valores en el orden de las columnas)
create or replace function public.bases_subir(p_id bigint, p_filas jsonb) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare b public.bases_cargas; n integer;
begin
    perform public._cd_exigir();
    select * into b from public.bases_cargas where id = p_id for update;
    if not found or b.estatus <> 'subiendo' then raise exception 'Esa carga ya no está abierta; vuelve a subir el archivo'; end if;
    execute format('insert into public.%I (%s) select %s from jsonb_array_elements($1) e',
        public._base_tabla(b.cartera, true),
        (select string_agg(format('%I', x), ', ' order by o) from unnest(b.columnas) with ordinality t(x, o)),
        (select string_agg(format('nullif(e->>%s, '''')', o - 1), ', ' order by o) from unnest(b.columnas) with ordinality t(x, o)))
      using p_filas;
    get diagnostics n = row_count;
    update public.bases_cargas set filas_subidas = filas_subidas + n where id = p_id;
    return n;
end $$;

-- 3) Termina: revisa y deja en cola para publicar
create or replace function public.bases_terminar(p_id bigint) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare b public.bases_cargas; v_total integer; v_disp integer; v_tabla text;
begin
    perform public._cd_exigir();
    select * into b from public.bases_cargas where id = p_id for update;
    if not found or b.estatus <> 'subiendo' then raise exception 'Esa carga ya no está abierta'; end if;
    v_tabla := public._base_tabla(b.cartera, true);
    execute format('select count(*), count(*) filter (where upper(trim("Estatus")) = ''DISPONIBLE'') from public.%I', v_tabla) into v_total, v_disp;
    if v_total <> b.filas_esperadas then
        update public.bases_cargas set estatus = 'error', error = format('Llegaron %s de %s renglones', v_total, b.filas_esperadas) where id = p_id;
        raise exception 'Llegaron % de % renglones; vuelve a subir el archivo', v_total, b.filas_esperadas;
    end if;
    if v_disp = 0 then
        update public.bases_cargas set estatus = 'error', error = 'Ningún crédito con Estatus Disponible' where id = p_id;
        raise exception 'La base no trae ningún crédito con Estatus «Disponible»; no se publica';
    end if;
    update public.bases_cargas set estatus = 'en_cola', disponibles = v_disp where id = p_id;
    return jsonb_build_object('id', p_id, 'filas', v_total, 'disponibles', v_disp);
end $$;

-- 4) Publica lo que esté en cola (lo corre pg_cron; sin límite de tiempo de la API)
create or replace function public.bases_procesar() returns integer
language plpgsql volatile security definer set search_path = public as $$
declare b record; v_tabla text; v_nueva text; v_mora text; r json; n integer := 0; v_ids bigint[] := '{}';
begin
    if not pg_try_advisory_xact_lock(7781299) then return 0; end if;
    for b in select * from public.bases_cargas where estatus = 'en_cola' order by id for update skip locked loop
        begin
            update public.bases_cargas set estatus = 'publicando' where id = b.id;
            v_tabla := public._base_tabla(b.cartera, false);
            v_nueva := public._base_tabla(b.cartera, true);
            -- columnas que espera la cartera de búsqueda (como cargar_supabase.py)
            v_mora := (select x from unnest(array['iDays', 'Diasatraso_hoy', 'dias hoy']) x where x = any (b.columnas) limit 1);
            if b.cartera = 'JyP' and not ('iDays' = any (b.columnas)) then
                execute format('alter table public.%I add column "iDays" text', v_nueva);
                execute format('update public.%I set "iDays" = %I', v_nueva, v_mora);
            end if;
            if b.cartera = 'Grupal' then
                if not ('Diasatraso_hoy' = any (b.columnas)) then
                    execute format('alter table public.%I add column "Diasatraso_hoy" text', v_nueva);
                    execute format('update public.%I set "Diasatraso_hoy" = %I', v_nueva, v_mora);
                end if;
                if not ('dias hoy' = any (b.columnas)) then execute format('alter table public.%I add column "dias hoy" text', v_nueva); end if;
                if not ('iCredId' = any (b.columnas)) then execute format('alter table public.%I add column "iCredId" text', v_nueva); end if;
            end if;
            execute format('update public.%I set "Estado" = public._estado_oficial("Estado") where "Estado" is distinct from public._estado_oficial("Estado")', v_nueva);
            execute format('drop table if exists public.%I', v_tabla);
            execute format('alter table public.%I rename to %I', v_nueva, v_tabla);
            execute format('create trigger estado_oficial before insert or update of "Estado" on public.%I for each row execute function public._tg_estado_base()', v_tabla);
            if b.cartera = 'JyP' then
                create index if not exists base_jyp_vreference on public."BASE_JYP" ("vReference");
            else
                create index if not exists base_grupal_grupo on public."BASE_GRUPAL" ("vGroupId", "vReference");
            end if;
            v_ids := v_ids || b.id;
        exception when others then
            update public.bases_cargas set estatus = 'error', error = left(sqlerrm, 500) where id = b.id;
            perform public._notificar(array['validador'], b.user_id, 'Error al publicar la base ' || b.cartera, left(sqlerrm, 300), 'control_doc');
        end;
    end loop;
    if cardinality(v_ids) = 0 then return 0; end if;

    r := public.cargar_cartera_desde_tablas();
    for b in select * from public.bases_cargas where id = any (v_ids) loop
        update public.cargas set archivo = coalesce(b.archivo, archivo), usuario = coalesce(b.creado_por, usuario)
         where id = (select max(id) from public.cargas where cartera = b.cartera);
        update public.bases_cargas set estatus = 'publicada', publicado = now(),
               resultado = jsonb_build_object('cartera_jyp', (r->>'jyp')::int, 'cartera_grupal', (r->>'grupal')::int,
                   'disponibles_jyp', (select count(*) from public.cartera_jyp where disponible),
                   'grupos_disponibles', (select count(distinct vgroupid) from public.cartera_grupal g where g.disponible))
         where id = b.id;
        perform public._notificar(array['validador', 'vendedor', 'auxiliar', 'control_doc'], b.user_id, 'Base ' || b.cartera || ' actualizada',
            format('%s subió %s (%s registros, %s disponibles). La cartera para vender ya está al día; los apartados se conservan.',
                   coalesce(b.creado_por, ''), coalesce(b.archivo, 'la base'), b.filas_esperadas, b.disponibles), 'venta');
        n := n + 1;
    end loop;
    return n;
end $$;
revoke all on function public.bases_procesar() from public, anon, authenticated;

create or replace function public.bases_estado()
returns table (id bigint, cartera text, archivo text, filas_esperadas integer, filas_subidas integer, disponibles integer, estatus text,
               error text, resultado jsonb, creado_por text, creado timestamptz, publicado timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    return query select b.id, b.cartera, b.archivo, b.filas_esperadas, b.filas_subidas, b.disponibles, b.estatus, b.error, b.resultado,
                        b.creado_por, b.creado, b.publicado
                   from public.bases_cargas b order by b.id desc limit 20;
end $$;

create or replace function public.bases_cancelar(p_id bigint) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
    perform public._cd_exigir();
    update public.bases_cargas set estatus = 'cancelada', error = 'Cancelada por ' || public._quien() where id = p_id and estatus in ('subiendo', 'en_cola');
end $$;

do $$
declare f text;
begin
    foreach f in array array['bases_iniciar(text, text[], text, integer)', 'bases_subir(bigint, jsonb)', 'bases_terminar(bigint)',
                             'bases_estado()', 'bases_cancelar(bigint)'] loop
        execute format('revoke all on function public.%s from public, anon', f);
        execute format('grant execute on function public.%s to authenticated', f);
    end loop;
end $$;

select cron.unschedule(jobid) from cron.job where jobname = 'publicar-bases';
select cron.schedule('publicar-bases', '* * * * *', 'select public.bases_procesar()');
