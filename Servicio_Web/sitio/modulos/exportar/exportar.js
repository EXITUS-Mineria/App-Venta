// ============================================================
// EXPORTAR: bases de las ventas Vendida (históricas y de ÁGORA) para maestros (validador / admin).
// Lista: exportar_ventas_vendidas_lista(). Filas: exportar_bases_vendidas(folios) — 73_exportar_vendidas.sql.
// Descargas: un CSV combinado (Latin-1, columna Venta) o un ZIP con un CSV por venta.
// ============================================================
const JSZIP_CDN = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm";
const LOTE = 20; // folios por llamada; el RPC ya junta las páginas de 1,000 filas

/** Unión de columnas en orden de aparición (Grupal y JyP traen columnas distintas). */
export function unirColumnas(filas) {
  const vistas = new Set();
  for (const f of filas) for (const k of Object.keys(f.datos || {})) vistas.add(k);
  return [...vistas];
}

/** Columnas y filas planas listas para construirCSV: Venta, Cartera + columnas del archivo. */
export function planoCSV(filas) {
  const cols = unirColumnas(filas);
  return {
    columnas: ["Venta", "Cartera", ...cols.filter((c) => c !== "Venta" && c !== "Cartera")],
    filas: filas.map((f) => ({ ...f.datos, Venta: f.folio, Cartera: f.cartera })),
  };
}

async function traerBases(ctx, folios) {
  const todo = [];
  for (let i = 0; i < folios.length; i += LOTE) {
    todo.push(...((await ctx.rpc("exportar_bases_vendidas", { p_folios: folios.slice(i, i + LOTE) })) || []));
  }
  return todo;
}

function bajar(nombre, datos, tipo) {
  const url = URL.createObjectURL(new Blob([datos], { type: tipo }));
  const a = Object.assign(document.createElement("a"), { href: url, download: nombre });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const hoy = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Mexico_City" });

export async function descargarCombinado(ctx, folios) {
  const filas = await traerBases(ctx, folios);
  if (!filas.length) throw new Error("Las ventas elegidas no tienen base cargada.");
  const { columnas, filas: planas } = planoCSV(filas);
  ctx.ui.descargarCSV(`Bases_vendidas_${hoy()}.csv`, columnas, planas, "latin1");
  return filas.length;
}

export async function descargarZip(ctx, folios, cargarZip = () => import(JSZIP_CDN)) {
  const filas = await traerBases(ctx, folios);
  if (!filas.length) throw new Error("Las ventas elegidas no tienen base cargada.");
  const JSZip = (await cargarZip()).default;
  const zip = new JSZip();
  const porFolio = Map.groupBy(filas, (f) => f.folio);
  for (const [folio, fs] of porFolio) {
    const { columnas, filas: planas } = planoCSV(fs);
    zip.file(`${folio}.csv`, ctx.ui.textoALatin1(ctx.ui.construirCSV(columnas, planas)));
  }
  bajar(`Bases_vendidas_${hoy()}.zip`, await zip.generateAsync({ type: "blob" }), "application/zip");
  return filas.length;
}

export default {
  id: "exportar",
  titulo: "Exportar",
  icono: "📤",
  roles: ["validador"], // admin ve todo

  async montar(cont, ctx) {
    const { h, tabla, kpi, toast, dinero, numero } = ctx.ui;
    const sel = new Set();
    const kVentas = kpi("Ventas vendidas"), kBase = kpi("Con base"), kSel = kpi("Seleccionadas");
    const buscar = h("input", { type: "search", placeholder: "Folio, comprador o vendedor", "aria-label": "Buscar" });
    const mes = h("select", { "aria-label": "Mes" }, h("option", { value: "" }, "Todos los meses"));
    const fuente = h("select", { "aria-label": "Fuente" }, h("option", { value: "" }, "Todas las fuentes"));
    const bCSV = h("button", { class: "primario", disabled: true }, "Descargar CSV combinado");
    const bZip = h("button", { disabled: true }, "Descargar ZIP (un CSV por venta)");
    const t = tabla([
      { clave: "folio", titulo: "Folio" }, { clave: "mes", titulo: "Mes" }, { clave: "fecha_venta", titulo: "Fecha venta" },
      { clave: "comprador", titulo: "Comprador" }, { clave: "vendedor", titulo: "Vendedor" }, { clave: "cartera", titulo: "Cartera" },
      { clave: "creditos", titulo: "Créditos", num: true, formato: numero }, { clave: "capital", titulo: "Capital", num: true, formato: dinero },
      { clave: "monto_venta", titulo: "Monto venta", num: true, formato: dinero }, { clave: "fuente", titulo: "Fuente" },
    ], {
      seleccion: sel, idFila: (f) => f.folio, bloqueada: (f) => !f.creditos,
      vacio: "No hay ventas vendidas con ese filtro", alCambiar: refrescarBotones,
    });
    let todas = [];

    function refrescarBotones() {
      kSel.set(numero(sel.size), "");
      bCSV.disabled = bZip.disabled = !sel.size;
    }
    function filtrar() {
      const q = buscar.value.trim().toLowerCase();
      t.setFilas(todas.filter((f) =>
        (!mes.value || f.mes === mes.value) && (!fuente.value || f.fuente === fuente.value) &&
        (!q || [f.folio, f.comprador, f.vendedor].some((x) => String(x || "").toLowerCase().includes(q)))));
    }
    async function correr(boton, accion, ok) {
      boton.disabled = true;
      try { toast(ok(await accion(ctx, [...sel])), "ok"); } catch (e) { toast(e.message, "mal"); }
      refrescarBotones();
    }
    bCSV.onclick = () => correr(bCSV, descargarCombinado, (n) => `Listo: ${numero(n)} créditos en un CSV.`);
    bZip.onclick = () => correr(bZip, descargarZip, (n) => `Listo: ${numero(n)} créditos en un ZIP.`);
    buscar.oninput = mes.onchange = fuente.onchange = filtrar;

    cont.append(
      h("div", { class: "kpis" }, kVentas.el, kBase.el, kSel.el),
      h("div", { class: "barra" }, buscar, mes, fuente, bCSV, bZip),
      h("p", { class: "nota" }, "Toca una fila para seleccionarla (✓ marca todas las visibles). Las ventas sin base no se pueden elegir. Los archivos traen datos personales: manéjalos con cuidado."),
      t.el);

    try { todas = (await ctx.rpc("exportar_ventas_vendidas_lista")) || []; } catch (e) { toast(e.message, "mal"); return; }
    for (const m of [...new Set(todas.map((f) => f.mes).filter(Boolean))].sort()) mes.append(h("option", { value: m }, m));
    for (const s of [...new Set(todas.map((f) => f.fuente))].sort()) fuente.append(h("option", { value: s }, s));
    kVentas.set(numero(todas.length), "");
    kBase.set(numero(todas.filter((f) => f.creditos).length), `${numero(todas.filter((f) => !f.creditos).length)} sin base`);
    refrescarBotones();
    filtrar();
  },
};
