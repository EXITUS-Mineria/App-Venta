-- ============================================================
-- 74 · Sucursal en el CSV de la propuesta (Bitácora y Funnel)
--  propuesta_descarga devuelve también la sucursal (vSuc; si no hay, vSubBranch).
--  Cambia el tipo de retorno: hay que borrar la función y crearla de nuevo.
-- ============================================================
drop function if exists public.propuesta_descarga(text);

create or replace function public.propuesta_descarga(p_id text)
returns table (tipo text, vgroupid text, grupo text, vreference text, nombre text, estado text, municipio text, colonia text,
               cp text, dias numeric, capital numeric, monto_original numeric, saldo_total numeric, saldo_vencido numeric,
               fecha_apertura text, ultimo_pago text, frecuencia text, sucursal text)
language plpgsql stable security definer set search_path = public as $$
begin
    perform public._exigir_activo();
    return query
    select d.tipo_cartera, d.vgroupid, d.datos->>'vGroup', d.vreference, d.datos->>'vName',
           coalesce(j.estado, g.estado), coalesce(j.municipio, g.municipio),
           coalesce(nullif(j.colonia, ''), nullif(g.colonia, ''), d.datos->>'Colonia', d.datos->>'vColonia'),
           coalesce(d.datos->>'CP', d.datos->>'C.P'),
           coalesce(j.dias, g.dias), round(d.npendingk, 2),
           public._num(d.datos->>'nAmount'), public._num(d.datos->>'nTotBalance'),
           public._num(coalesce(d.datos->>'nDueBalance', d.datos->>'nDueBalance_y', d.datos->>'nDueBalance_x')),
           d.datos->>'vOpenned', d.datos->>'vUltPago', d.datos->>'vFrecuencia',
           coalesce(d.datos->>'vSuc', d.datos->>'vSubBranch')
      from public.propuesta_detalle d
      left join public.cartera_jyp j on d.tipo_cartera = 'JyP' and j.vreference = d.vreference
      left join public.cartera_grupal g on d.tipo_cartera = 'Grupal' and g.vgroupid = d.vgroupid and g.vreference = d.vreference
     where d.id_propuesta = p_id
     order by d.tipo_cartera, d.vgroupid nulls first, d.vreference;
end $$;
revoke all on function public.propuesta_descarga(text) from public, anon;
grant execute on function public.propuesta_descarga(text) to authenticated;

notify pgrst, 'reload schema';
