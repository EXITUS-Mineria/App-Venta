// ============================================================
// Excel de TODOS los créditos vendidos (Gerente de venta y maestros).
// Lee ventas_creditos_vendidos() (54_grupos_liquidados_gerente.sql) y arma el .xlsx en el navegador.
// ============================================================
const XLSX_CDN = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm";

export const COLUMNAS = [
  ["folio", "Folio venta"], ["fecha_venta", "Fecha venta"], ["mes", "Mes"], ["comprador", "Comprador"], ["vendedor", "Vendedor"],
  ["tipo", "Cartera"], ["vgroupid", "vGroupId"], ["vreference", "vReference"], ["nombre", "Cliente"], ["estado", "Estado"],
  ["municipio", "Municipios de la venta"], ["capital", "Capital crédito"], ["capital_venta", "Capital venta"], ["monto_venta", "Monto venta"],
  ["estatus_md", "Estatus MD"], ["estatus_control_doc", "Estatus Control documental"], ["estatus_juridico", "Estatus jurídico"],
  ["estatus_final", "Estatus final"], ["fuente", "Fuente"],
];

/** Filas listas para la hoja (encabezados en español, números como número). */
export function filasExcel(datos) {
  const num = new Set(["capital", "capital_venta", "monto_venta"]);
  return datos.map((d) => Object.fromEntries(COLUMNAS.map(([k, t]) => [t, num.has(k) ? (d[k] === null ? null : Number(d[k])) : d[k] ?? ""])));
}

export async function descargarVendidos(ctx, cargarXLSX = () => import(XLSX_CDN)) {
  const datos = await ctx.rpc("ventas_creditos_vendidos");
  if (!datos?.length) throw new Error("No hay créditos vendidos.");
  const XLSX = await cargarXLSX();
  const hoja = XLSX.utils.json_to_sheet(filasExcel(datos), { header: COLUMNAS.map(([, t]) => t) });
  hoja["!cols"] = COLUMNAS.map(([k]) => ({ wch: ["comprador", "nombre", "municipio", "vendedor"].includes(k) ? 28 : 15 }));
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, "Creditos vendidos");
  const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Mexico_City" });
  XLSX.writeFile(libro, `Creditos_vendidos_${hoy}.xlsx`);
  return datos.length;
}
