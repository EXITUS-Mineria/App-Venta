// Vacía la bandeja interna public._docs_carga (sólo la llena la base; sin permisos para usuarios)
// hacia el bucket privado documentos-venta y registra cada archivo en funnel_documentos.
// No recibe datos del exterior: cualquier llamada sólo procesa lo que ya está en la bandeja.
//  - Fila normal: b64 = archivo listo.
//  - mime "application/x-paquete-excel": b64 = gzip(JSON {"<folio>_<nombre>.xlsx": [hojas]})
//    se arma un Excel por entrada y se sube cada uno a su venta.
// Se dispara desde SQL: select net.http_post(url := '<proyecto>/functions/v1/cargar-docs', body := '{}'::jsonb);
// Desplegada con verify_jwt = false.
import { createClient } from "jsr:@supabase/supabase-js@2";
import * as XLSX from "npm:xlsx@0.18.5";

const TIPOS = new Set(["restitucion", "comprobante_pago", "comprador"]);
const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const limpio = (n: string) => n.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\-]+/g, "_").slice(-90);
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function gunzip(bin: Uint8Array): Promise<string> {
  const st = new Blob([bin]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(st).text();
}

type Hoja = { nombre: string; filas: unknown[][]; anchos?: number[]; moneda?: number[]; fechas?: number[]; filtro?: boolean };

function armarExcel(hojas: Hoja[]): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const hj of hojas) {
    const filas = hj.filas.map((r, i) => i === 0 ? r : r.map((v, k) =>
      (hj.fechas?.includes(k) && typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) ? new Date(v.slice(0, 10) + "T12:00:00Z") : v));
    const ws = XLSX.utils.aoa_to_sheet(filas, { cellDates: true });
    const rango = XLSX.utils.decode_range(ws["!ref"] || "A1");
    for (let R = 1; R <= rango.e.r; R++) {
      for (const k of hj.moneda ?? []) { const c = ws[XLSX.utils.encode_cell({ r: R, c: k })]; if (c && c.t === "n") c.z = "$#,##0.00;-$#,##0.00"; }
      for (const k of hj.fechas ?? []) { const c = ws[XLSX.utils.encode_cell({ r: R, c: k })]; if (c && c.t === "d") c.z = "dd/mm/yyyy"; }
    }
    if (hj.anchos) ws["!cols"] = hj.anchos.map((w) => ({ wch: w }));
    if (hj.filtro) ws["!autofilter"] = { ref: ws["!ref"]! };
    XLSX.utils.book_append_sheet(wb, ws, hj.nombre);
  }
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true }));
}

Deno.serve(async () => {
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: filas, error } = await sb.from("_docs_carga").select("id, folio, tipo, nombre, mime, b64, user_id, subido_por").is("error", null).order("id").limit(5);
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });
  const res: unknown[] = [];

  async function subir(folio: string, tipo: string, nombre: string, mime: string, bin: Uint8Array, user_id: string | null, subido_por: string | null) {
    const ruta = `${folio}/${tipo}/${Date.now()}_${limpio(nombre)}`;
    const up = await sb.storage.from("documentos-venta").upload(ruta, bin, { contentType: mime, upsert: false });
    if (up.error) throw new Error(`${folio}: ${up.error.message}`);
    const ins = await sb.from("funnel_documentos").insert({ folio, tipo, nombre, ruta, mime, bytes: bin.length, user_id, subido_por });
    if (ins.error) { await sb.storage.from("documentos-venta").remove([ruta]); throw new Error(`${folio}: ${ins.error.message}`); }
    await sb.from("funnel_ventas").update({ actualizado: new Date().toISOString(), actualizado_por: subido_por }).eq("folio", folio);
    res.push({ folio, nombre, ruta, bytes: bin.length });
  }

  for (const f of filas ?? []) {
    try {
      if (!TIPOS.has(f.tipo)) throw new Error("tipo no permitido");
      if (f.mime === "application/x-paquete-excel") {
        const paquete = JSON.parse(await gunzip(deB64(f.b64))) as Record<string, Hoja[]>;
        for (const [nombre, hojas] of Object.entries(paquete)) {
          const folio = nombre.split("_")[0];
          await subir(folio, f.tipo, nombre, MIME_XLSX, armarExcel(hojas), f.user_id, f.subido_por);
        }
      } else {
        await subir(f.folio, f.tipo, f.nombre, f.mime, deB64(f.b64), f.user_id, f.subido_por);
      }
      await sb.from("_docs_carga").delete().eq("id", f.id);
    } catch (e) {
      await sb.from("_docs_carga").update({ error: String((e as Error).message ?? e) }).eq("id", f.id);
      res.push({ id: f.id, error: String((e as Error).message ?? e) });
    }
  }
  return Response.json({ ok: true, res });
});
