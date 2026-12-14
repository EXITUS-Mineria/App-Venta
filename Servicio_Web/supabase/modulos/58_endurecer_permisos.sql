-- ============================================================
-- 58 · Endurecimiento de permisos (avisos de seguridad de Supabase)
-- 1) Nadie sin sesión (anon) puede ejecutar funciones del esquema public.
--    Se quita EXECUTE a anon y PUBLIC; authenticated y service_role conservan
--    exactamente los permisos que ya tenían (se guardan antes de revocar).
-- 2) Las funciones de trigger y rls_auto_enable no se pueden llamar por la API
--    (los triggers siguen disparando: el permiso sólo se valida al crearlos).
-- 3) search_path fijo en las funciones que no lo tenían.
-- 4) Funciones nuevas nacen sin EXECUTE para anon/PUBLIC.
-- ============================================================
do $$
declare r record; v_auth boolean; v_srv boolean;
begin
    for r in select p.oid, p.oid::regprocedure as firma, p.proname
               from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.prokind = 'f'
                and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    loop
        v_auth := has_function_privilege('authenticated', r.oid, 'execute');
        v_srv  := has_function_privilege('service_role', r.oid, 'execute');
        execute format('revoke execute on function %s from public, anon', r.firma);
        if r.proname like '\_tg\_%' or r.proname = 'rls_auto_enable'
           or exists (select 1 from pg_trigger t where t.tgfoid = r.oid) then
            execute format('revoke execute on function %s from authenticated', r.firma);
        elsif v_auth then
            execute format('grant execute on function %s to authenticated', r.firma);
        end if;
        if v_srv then execute format('grant execute on function %s to service_role', r.firma); end if;
    end loop;
end $$;

alter function public._clave_comprador set search_path = public;
alter function public._cp_json set search_path = public;
alter function public._es_activo_cred set search_path = public;

alter default privileges in schema public revoke execute on functions from public, anon;
