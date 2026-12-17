// ============================================================
// MÓDULO: Control documental (rol control_doc; los maestros también; el auxiliar de venta consulta)
//  Le llega la notificación cuando la venta está completa (Vendida y con base final autorizada).
//  Por venta: revisa la base final (alerta automática si el crédito/grupo ya está en otra venta o en su control),
//  confirma que exista el expediente y el pagaré, pide los expedientes y da la fecha de entrega.
//  La fecha se refleja en el Funnel (fecha límite de Control documental) y en «Mis compras» del comprador.
//  «Subir bases»: suben Base JyP y Base Grupal (disponible para vender); se publica sola (51_bases_web.sql).
//  «Mi control»: su lista de créditos / grupos ya vendidos (Excel o CSV) para el cruce.
// SQL: supabase/modulos/50_control_documental.sql
// ============================================================
import { llamar, bajar } from "../funnel/envio.js";
import { leerTabla } from "../cargas/exclusiones.js";
import { leerCSV } from "../venta/propuesta_final.js";
import { descargarLayoutDeFolio } from "../venta/layout.js";
import { porValidar, analistasPestana, baseExpedientes, esGerenteCD } from "./validacion.js";

const ESTATUS = {
  por_revisar: ["Por revisar", "pend"], en_revision: ["En revisión", "proc"],
  solicitados: ["Expedientes solicitados", "ok"], entregados: ["Entregados", "gris"],
};
const VALOR = { pendiente: "Pendiente", existe: "Existe", no_existe: "No existe" };
const hoyISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const diasA = (f) => (f ? Math.round((new Date(f + "T12:00:00") - new Date(hoyISO() + "T12:00:00")) / 864e5) : null);

export default {
  id: "control_doc",
  titulo: "Control documental",
  icono: "📁",
  roles: ["control_doc", "gerente_cd", "auxiliar"],

  async montar(cont, ctx) {
    const { h } = ctx.ui;
    ctx.ui.cargarCSS(new URL("./control_doc.css", import.meta.url).href);
    const puede = ctx.esAdmin || ["control_doc", "gerente_cd"].includes(ctx.perfil.rol);
    let pestana = "validar";
    const tabs = h("div", { class: "segmentado pestanas", role: "tablist" });
    const cuerpo = h("div");
    // el Gerente de venta no sube bases
    // Validación previa a la aprobación (gerente de Control documental reparte a sus analistas)
    // El analista (control_doc) sólo ve las ventas que le asignan; nada más del sistema.
    const soloAsignadas = ctx.perfil.rol === "control_doc";
    const pestanas = soloAsignadas ? [["validar", "Mis ventas por validar"]] : [["validar", esGerenteCD(ctx) ? "Por validar" : "Ventas en validación"],
      ...(esGerenteCD(ctx) ? [["analistas", "Analistas"]] : []), ["expedientes", "Base de expedientes"],
      ["bandeja", "Ventas por revisar"], ...(ctx.perfil.rol === "gerente" ? [] : [["bases", "Subir bases"]]), ["control", "Mi control"]];
    const pintarTabs = () => tabs.replaceChildren(...pestanas
      .map(([k, t]) => h("button", { class: pestana === k ? "activo" : "", role: "tab", onclick: () => { pestana = k; pintarTabs(); mostrar(); } }, t)));
    const mostrar = () => (pestana === "validar" ? porValidar(ctx, cuerpo) : pestana === "analistas" ? analistasPestana(ctx, cuerpo)
      : pestana === "expedientes" ? baseExpedientes(ctx, cuerpo)
      : pestana === "bandeja" ? bandeja(ctx, cuerpo, puede) : pestana === "bases" ? subirBases(ctx, cuerpo, puede) : miControl(ctx, cuerpo, puede));
    cont.append(h("div", { class: "cd" }, tabs, cuerpo));
    pintarTabs();
    await mostrar();
  },
};

/** Créditos y pagarés que se entregan al comprador y los que regresan a Control documental (liquidados / cerrados). */
function entregaTexto(h, numero, f, largo = false) {
  const ent = Number(f.entregar) || 0, reg = Number(f.regresar) || 0, sin = Number(f.sin_registro) || 0;
  if (!largo) return h("span", {}, `${numero(ent)} entregar`, reg || sin ? h("div", { class: "cd-regresar" }, `↩ ${numero(reg + sin)} regresan`) : null);
  return h("span", {}, h("b", {}, `Se entregan ${numero(ent)} créditos y ${numero(ent)} pagarés al comprador.`),
    reg || sin ? ` Regresan a Control documental ${numero(reg + sin)} pagarés de integrantes liquidados o cerrados` +
      (sin ? ` (${numero(sin)} no vienen en la base; búscalos por grupo)` : "") + "." : " No hay integrantes liquidados ni cerrados.");
}

const pill = (h, s) => h("span", { class: `cd-pill ${(ESTATUS[s] || [])[1] || ""}` }, (ESTATUS[s] || [s])[0]);

async function bandeja(ctx, cuerpo, puede) {
  const { h, tabla, kpi, dinero, numero, fecha, toast, pedirTexto } = ctx.ui;
  const todas = h("input", { type: "checkbox", onchange: () => cargar() });
  const kP = kpi("Por revisar"), kR = kpi("En revisión"), kS = kpi("Solicitados"), kV = kpi("Vencidas");
  const celda = h("td", { colSpan: 9 });
  const filaDet = h("tr", { class: "cd-det" }, celda);
  let filas = [], abierto = null;
  const plazo = (f) => {
    const lim = f.fecha_entrega || f.limite;
    const d = diasA(lim);
    if (d == null || f.estatus === "entregados") return "—";
    return h("span", { class: d < 0 ? "cd-venc" : d <= 2 ? "cd-pronto" : "" }, `${lim.split("-").reverse().join("/")} · ${d < 0 ? `${-d} d vencida` : d === 0 ? "hoy" : `${d} d`}`);
  };
  const t = tabla([
    { clave: "folio", titulo: "Venta", formato: (v, f) => h("span", {}, h("b", {}, v), h("div", { class: "nota" }, f.comprador || "")) },
    { clave: "estatus", titulo: "Estatus", formato: (v) => pill(h, v) },
    { clave: "tipo", titulo: "Tipo" },
    { clave: "partidas", titulo: "Créditos", num: true, formato: (v, f) => `${numero(v)}${f.grupos ? ` · ${numero(f.grupos)} gpos` : ""}` },
    { clave: "entregar", titulo: "Créditos y pagarés", formato: (v, f) => entregaTexto(h, numero, f) },
    { clave: "exp_pendientes", titulo: "Expedientes", formato: (v, f) => (f.partidas ? `${numero(f.exp_existen)} existen · ${numero(f.exp_no_existen)} no · ${numero(v)} pend.` : "Sin base final") },
    { clave: "alertas", titulo: "Alertas", num: true, formato: (v) => (v ? h("b", { class: "cd-venc" }, `⚠ ${numero(v)}`) : "—") },
    { clave: "limite", titulo: "Entrega", formato: (v, f) => plazo(f) },
    { clave: "vendedor", titulo: "Vendedor" },
  ], { vacio: "Sin ventas pendientes. Te llegará una notificación cuando una venta esté completa.", idFila: (f) => f.folio });
  t.el.addEventListener("click", (e) => {
    if (e.target.closest(".cd-det") || e.target.closest("thead")) { if (e.target.closest("thead")) setTimeout(colocar, 0); return; }
    const f = t.filaDe(e.target.closest("tbody tr"));
    if (!f) return;
    if (abierto === f.folio) { abierto = null; filaDet.remove(); return; }
    abierto = f.folio; colocar(); detalle(f);
  });
  function colocar() {
    const tr = abierto && t.el.querySelector(`tbody tr[data-id="${String(abierto).replace(/"/g, "")}"]`);
    if (tr) tr.after(filaDet); else filaDet.remove();
  }
  const agregar = puede ? h("button", { class: "btn btn-secundario btn-chico", onclick: async () => {
    const folio = (await pedirTexto("Agregar venta", "Folio de la venta Vendida (ej. VTA-0245):"))?.trim().toUpperCase();
    if (!folio) return;
    try { const n = await ctx.rpc("cd_agregar_venta", { p_folio: folio }); toast(`${folio} agregada con ${numero(n)} créditos.`, "bien"); cargar(); }
    catch (e) { toast(e.message, "mal"); }
  } }, "Agregar venta") : null;

  cuerpo.replaceChildren(
    h("div", { class: "kpis" }, kP.el, kR.el, kS.el, kV.el),
    h("div", { class: "tarjeta" },
      h("div", { class: "fila", style: { justifyContent: "space-between", flexWrap: "wrap" } },
        h("h3", { style: { margin: 0 } }, "Ventas completas para Control documental"),
        h("span", { class: "fila", style: { gap: "10px", flex: "0 0 auto" } }, h("label", {}, todas, " Ver entregadas"), agregar)),
      h("div", { class: "nota" }, "Llegan solas cuando la venta está Vendida y con la base final autorizada. Da clic en una venta para revisarla."),
      t.el));

  async function cargar() {
    try { filas = (await ctx.rpc("cd_bandeja", { p_todas: todas.checked })) || []; } catch (e) { toast(e.message, "mal"); return; }
    t.setFilas(filas); colocar();
    const c = (s) => filas.filter((f) => f.estatus === s).length;
    const venc = filas.filter((f) => f.estatus !== "entregados" && diasA(f.fecha_entrega || f.limite) < 0).length;
    kP.set(numero(c("por_revisar")), "ventas nuevas"); kR.set(numero(c("en_revision")), "a medio revisar");
    kS.set(numero(c("solicitados")), "esperando entrega"); kV.set(numero(venc), "pasaron su fecha", venc ? "mal" : "");
  }

  async function detalle(f) {
    celda.replaceChildren(h("div", { class: "nota" }, "Cargando base final…"));
    let partidas;
    try { partidas = (await ctx.rpc("cd_partidas_de", { p_folio: f.folio })) || []; } catch (e) { celda.replaceChildren(h("div", { class: "nota" }, e.message)); return; }
    const editable = puede && f.estatus !== "entregados";
    const soloAlertas = h("input", { type: "checkbox", onchange: () => pintarPartidas() });
    const sel = new Set();
    const cuerpoP = h("tbody");
    const marcar = async (campo, valor, ids) => {
      try {
        const n = await ctx.rpc("cd_marcar", { p_folio: f.folio, p_ids: ids, p_campo: campo, p_valor: valor });
        toast(`${numero(n)} partida(s): ${campo === "pagare" ? "pagaré" : "expediente"} ${VALOR[valor].toLowerCase()}.`, "bien");
        await cargar(); const x = filas.find((y) => y.folio === f.folio); if (x) detalle(x);
      } catch (e) { toast(e.message, "mal"); }
    };
    const selCampo = (p, campo) => editable
      ? h("select", { class: `campo cd-sel v-${p[campo]}`, onchange: (e) => marcar(campo, e.target.value, [p.id]) },
          ...Object.entries(VALOR).map(([k, v]) => h("option", { value: k, selected: p[campo] === k }, v)))
      : h("span", { class: `cd-val v-${p[campo]}` }, VALOR[p[campo]]);
    function pintarPartidas() {
      const lista = soloAlertas.checked ? partidas.filter((p) => p.alerta || p.expediente === "no_existe" || p.pagare === "no_existe") : partidas;
      cuerpoP.replaceChildren(...lista.map((p) => h("tr", { class: p.alerta ? "cd-alerta" : "" },
        editable ? h("td", {}, h("input", { type: "checkbox", checked: sel.has(p.id), onchange: (e) => (e.target.checked ? sel.add(p.id) : sel.delete(p.id)) })) : null,
        h("td", {}, p.tipo || ""), h("td", {}, p.vgroupid || "—"), h("td", {}, h("b", {}, p.vreference)), h("td", {}, p.nombre || ""),
        h("td", {}, p.entrega === "regresar" ? h("span", { class: "cd-regresar", title: "Integrante liquidado o cerrado: no se vende; su pagaré regresa a Control documental" }, "↩ Regresa a CD") : h("span", { class: "cd-ok" }, "Entregar")),
        h("td", { class: "num" }, dinero(p.capital)), h("td", {}, p.expediente_base || "—"),
        h("td", {}, p.alerta ? h("span", { class: "cd-venc" }, `⚠ ${p.alerta}`) : h("span", { class: "cd-ok" }, "OK")),
        h("td", {}, selCampo(p, "expediente")), h("td", {}, selCampo(p, "pagare")),
        h("td", {}, editable ? h("input", { class: "campo cd-com", value: p.comentario || "", placeholder: "Comentario",
          onchange: async (e) => { try { await ctx.rpc("cd_comentar", { p_id: p.id, p_comentario: e.target.value }); } catch (er) { toast(er.message, "mal"); } } }) : (p.comentario || "")))));
    }
    pintarPartidas();
    const alertas = partidas.filter((p) => p.alerta).length;
    const pend = partidas.filter((p) => p.expediente === "pendiente").length;
    const fEntrega = h("input", { class: "campo", type: "date", min: hoyISO(), value: f.fecha_entrega || f.limite || "", disabled: !editable });
    const obs = h("input", { class: "campo", placeholder: "Observaciones (opcional)", value: f.observaciones || "", disabled: !editable });
    const acciones = [];
    if (editable && f.estatus !== "solicitados") acciones.push(h("button", { class: "btn btn-marca", onclick: async () => {
      try {
        const r = await ctx.rpc("cd_confirmar", { p_folio: f.folio, p_fecha_entrega: fEntrega.value || null, p_observaciones: obs.value });
        toast(`${f.folio}: revisión confirmada (${numero(r.existen)} de ${numero(r.partidas)} expedientes existen). Entrega el ${fEntrega.value.split("-").reverse().join("/")}. Se avisó al vendedor y validadores.`, "bien", 8000);
        await cargar(); const x = filas.find((y) => y.folio === f.folio); if (x) detalle(x); else { abierto = null; filaDet.remove(); }
      } catch (e) { toast(e.message, "mal", 8000); }
    } }, "Confirmar revisión y fecha de entrega"));
    if (editable && f.estatus === "solicitados") {
      acciones.push(h("button", { class: "btn btn-secundario", onclick: async () => {
        const motivo = await pedirTexto("Cambiar fecha de entrega", `Nueva fecha: ${fEntrega.value || "(elige la fecha)"}\nMotivo del cambio:`);
        if (!motivo?.trim()) return;
        try { await ctx.rpc("cd_cambiar_fecha", { p_folio: f.folio, p_fecha: fEntrega.value, p_motivo: motivo }); toast("Fecha actualizada y avisada.", "bien"); cargar(); }
        catch (e) { toast(e.message, "mal"); }
      } }, "Cambiar fecha"));
      acciones.push(h("button", { class: "btn btn-marca", onclick: async () => {
        try { await ctx.rpc("cd_entregados", { p_folio: f.folio, p_comentario: obs.value }); toast(`${f.folio}: expedientes entregados. Sigue jurídico.`, "bien", 7000); abierto = null; filaDet.remove(); cargar(); }
        catch (e) { toast(e.message, "mal"); }
      } }, "Marcar expedientes entregados"));
    }
    const masivo = editable ? h("div", { class: "cd-masivo" },
      h("span", { class: "nota" }, "Seleccionadas:"),
      h("button", { class: "btn btn-secundario btn-chico", onclick: () => (sel.size ? marcar("expediente", "existe", [...sel]) : toast("Selecciona partidas.", "")) }, "Expediente existe"),
      h("button", { class: "btn btn-secundario btn-chico", onclick: () => (sel.size ? marcar("expediente", "no_existe", [...sel]) : toast("Selecciona partidas.", "")) }, "Expediente no existe"),
      h("button", { class: "btn btn-secundario btn-chico", onclick: () => (sel.size ? marcar("pagare", "existe", [...sel]) : toast("Selecciona partidas.", "")) }, "Pagaré existe"),
      h("span", { class: "nota" }, " · Todas las pendientes:"),
      h("button", { class: "btn btn-secundario btn-chico", onclick: () => marcar("expediente", "existe", null) }, "Expediente existe"),
      h("button", { class: "btn btn-secundario btn-chico", onclick: () => marcar("pagare", "existe", null) }, "Pagaré existe")) : null;

    celda.replaceChildren(h("div", { class: "cd-ficha" },
      h("div", { class: "fila", style: { justifyContent: "space-between", flexWrap: "wrap", gap: "8px" } },
        h("div", {}, h("h3", { style: { margin: 0 } }, `${f.folio} · ${f.comprador || ""}`),
          h("div", { class: "nota" }, `${f.tipo || ""} · ${f.estado || ""} · capital ${dinero(f.capital)} · vendida ${f.fecha_venta ? fecha(f.fecha_venta + "T12:00:00").split(",")[0] : "—"} · ${f.vendedor || ""}`)),
        h("span", { class: "fila", style: { gap: "6px", flex: "0 0 auto" } },
          h("button", { class: "btn btn-secundario btn-chico", onclick: () => baseFinal(f, partidas) }, "Base final"),
          h("button", { class: "btn btn-secundario btn-chico", onclick: () => layout(f) }, "Layout solicitud de expedientes"))),
      h("div", { class: "cd-entrega" }, entregaTexto(h, numero, f, true)),
      alertas ? h("div", { class: "cd-aviso" }, `⚠ ${numero(alertas)} crédito(s) aparecen en otra venta, en otra propuesta o en tu control. Revísalos antes de pedir los expedientes.`) : null,
      partidas.length ? null : h("div", { class: "cd-aviso" }, "Esta venta todavía no tiene la base final cargada en el sistema."),
      masivo,
      h("label", { class: "nota" }, soloAlertas, " Ver sólo alertas y faltantes"),
      h("div", { class: "tabla-caja cd-partidas" }, h("table", { class: "tabla" },
        h("thead", {}, h("tr", {}, editable ? h("th", {}, h("input", { type: "checkbox", title: "Todas", onchange: (e) => { partidas.forEach((p) => (e.target.checked ? sel.add(p.id) : sel.delete(p.id))); pintarPartidas(); } })) : null,
          ...["Tipo", "Grupo", "vReference", "Cliente", "Entrega", "Capital", "Exp. base", "Revisión venta anterior", "Expediente", "Pagaré", "Comentario"].map((x) => h("th", {}, x)))),
        cuerpoP)),
      h("div", { class: "cd-confirmar" },
        h("label", {}, h("span", { class: "etiqueta" }, "Fecha de entrega de expedientes"), fEntrega),
        h("label", { class: "ancho" }, h("span", { class: "etiqueta" }, "Observaciones"), obs),
        h("div", { class: "fila", style: { gap: "6px", flex: "0 0 auto", alignSelf: "end" } }, ...acciones)),
      editable && pend ? h("div", { class: "nota" }, `${numero(pend)} partida(s) sin confirmar expediente: confírmalas para poder dar la fecha de entrega.`) : null,
      f.confirmado_por ? h("div", { class: "nota" }, `Confirmó ${f.confirmado_por} · solicitados el ${(f.fecha_solicitud || "").split("-").reverse().join("/")}`) : null));
  }

  // Mismo Excel que el resto del sitio; una venta histórica (sin propuesta) sólo tiene la lista de partidas en CSV.
  async function baseFinal(f, partidas) {
    try {
      const n = await descargarLayoutDeFolio(ctx, f.folio, f.comprador);
      if (n === null) return bajarBase(f, partidas);
      toast(`Base final ${f.folio}: ${numero(n)} registros.`, "bien");
    } catch (e) { toast(e.message, "mal"); }
  }
  function bajarBase(f, partidas) {
    const cols = ["Folio", "Tipo", "vGroupId", "vReference", "Cliente", "Entrega", "Capital", "Expediente base", "Revision venta anterior", "Expediente", "Pagare", "Comentario"];
    ctx.ui.descargarCSV(`${f.folio}_base_final_control_documental.csv`, cols, partidas.map((p) => ({ Folio: f.folio, Tipo: p.tipo, vGroupId: p.vgroupid || "",
      vReference: p.vreference, Cliente: p.nombre || "", Entrega: p.entrega === "regresar" ? "Regresa a Control documental (liquidado/cerrado)" : "Entregar al comprador", Capital: p.capital, "Expediente base": p.expediente_base || "", "Revision venta anterior": p.alerta || "OK",
      Expediente: VALOR[p.expediente], Pagare: VALOR[p.pagare], Comentario: p.comentario || "" })));
  }
  async function layout(f) {
    try { const x = await llamar(ctx, { accion: "layout_expedientes", folio: f.folio }); bajar(x.archivo, x.base64); }
    catch (e) {
      try {
        const filas2 = (await ctx.rpc("expedientes_layout", { p_folio: f.folio })) || [];
        const cols = Object.keys(filas2[0] || { folio: "" });
        ctx.ui.descargarCSV(`${f.folio}_layout_expedientes.csv`, cols, filas2);
      } catch (e2) { toast(e2.message, "mal"); }
    }
  }
  await cargar();
}

async function miControl(ctx, cuerpo, puede) {
  const { h, numero, fecha, toast, confirmar } = ctx.ui;
  const info = h("div", { class: "nota" }, "Cargando…");
  const input = h("input", { type: "file", accept: ".xlsx,.xls,.csv", hidden: true, onchange: () => cargarArchivo(input.files[0]) });
  cuerpo.replaceChildren(h("div", { class: "tarjeta" },
    h("h3", {}, "Mi control de créditos ya vendidos"),
    h("p", { class: "nota" }, "Sube tu archivo de control (Excel o CSV) con una columna vReference y/o vGroupId (opcional: Folio o Referencia). ",
      "Cada venta que revises se cruza contra él además del histórico de ventas del sistema. Al subir uno nuevo se reemplaza el anterior."),
    info,
    puede ? h("button", { class: "btn btn-primario", onclick: () => input.click() }, "Subir mi control") : null, input));
  async function pintar() {
    try {
      const r = await ctx.rpc("cd_control_resumen");
      info.textContent = r?.registros ? `${numero(r.creditos)} créditos y ${numero(r.grupos)} grupos · archivo ${r.archivo || ""} · ${fecha(r.cargado)} · ${r.cargado_por || ""}` : "Todavía no subes tu control.";
    } catch (e) { info.textContent = e.message; }
  }
  async function cargarArchivo(archivo) {
    input.value = "";
    if (!archivo) return;
    let tabla;
    try { tabla = await leerTabla(archivo, leerCSV); } catch (e) { toast(`No se pudo leer: ${e.message}`, "mal"); return; }
    const filas = extraerControl(tabla);
    if (!filas.length) { toast("No encontré columnas vReference ni vGroupId con datos.", "mal", 7000); return; }
    if (!(await confirmar("Subir control", `${archivo.name}\n${numero(filas.length)} registros. Reemplaza el control anterior.`, "Subir"))) return;
    try { const n = await ctx.rpc("cd_control_cargar", { p_filas: filas, p_archivo: archivo.name, p_reemplazar: true }); toast(`${numero(n)} registros cargados.`, "bien"); pintar(); }
    catch (e) { toast(e.message, "mal"); }
  }
  await pintar();
}

// ---------------- Subir bases (Base JyP / Base Grupal) ----------------
const PARTE_BASE = 2000;
const EST_BASE = { subiendo: "Subiendo", en_cola: "En cola para publicar", publicando: "Publicando", publicada: "Publicada", error: "Error", cancelada: "Cancelada" };

/** Encabezado limpio: sin BOM, sin vacíos ni repetidos (máx. 63 caracteres, límite de Postgres). */
export function limpiarEncabezado(enc) {
  const vistos = new Map();
  return enc.map((c, i) => {
    let n = String(c ?? "").replace(/^(\uFEFF|ï»¿)/, "").trim().slice(0, 60) || `columna_${i + 1}`;
    const k = n.toLowerCase();
    if (vistos.has(k)) { vistos.set(k, vistos.get(k) + 1); n = `${n}_${vistos.get(k)}`; } else vistos.set(k, 1);
    return n;
  });
}

/** Revisa la base leída: columnas obligatorias y cuántos Disponible trae. */
export function revisarBase(tabla, cartera) {
  const columnas = limpiarEncabezado(tabla[0] || []);
  const filas = tabla.slice(1).filter((r) => r.some((v) => String(v ?? "").trim() !== ""));
  const req = ["vReference", "Estado", "Municipio", "nPendingK", "Estatus", ...(cartera === "Grupal" ? ["vGroupId"] : [])];
  const faltan = req.filter((c) => !columnas.includes(c));
  if (!["iDays", "Diasatraso_hoy", "dias hoy"].some((c) => columnas.includes(c))) faltan.push("iDays / Diasatraso_hoy");
  const iE = columnas.indexOf("Estatus");
  const disponibles = iE < 0 ? 0 : filas.filter((r) => String(r[iE] ?? "").trim().toUpperCase() === "DISPONIBLE").length;
  return { columnas, filas, faltan, disponibles };
}

async function subirBases(ctx, cuerpo, puede) {
  const { h, numero, fecha, toast, confirmar } = ctx.ui;
  const hist = h("div");
  let espera = null;
  const tarjeta = (cartera) => {
    const estado = h("div", { class: "nota" }, `Sube el archivo «Base ${cartera}» (CSV o Excel) con lo disponible para vender.`);
    const barra = h("div", { class: "cd-barra", hidden: true }, h("span"));
    const input = h("input", { type: "file", accept: ".csv,.xlsx,.xls", hidden: true, onchange: () => subir(input.files[0]) });
    const btn = h("button", { class: "btn btn-marca", disabled: !puede, onclick: () => input.click() }, `Subir Base ${cartera}`);
    async function subir(archivo) {
      input.value = "";
      if (!archivo) return;
      btn.disabled = true;
      try {
        estado.textContent = `Leyendo ${archivo.name}…`;
        const r = revisarBase(await leerTabla(archivo, leerCSV), cartera);
        if (r.faltan.length) throw new Error(`Al archivo le faltan columnas: ${r.faltan.join(", ")}`);
        if (!r.filas.length) throw new Error("El archivo no trae registros.");
        if (!r.disponibles) throw new Error("Ningún crédito trae Estatus «Disponible»; no se sube.");
        if (!(await confirmar(`Subir Base ${cartera}`, `${archivo.name}\n${numero(r.filas.length)} registros · ${numero(r.disponibles)} Disponible · ${r.columnas.length} columnas\n\n` +
          "Reemplaza la base actual. Los apartados se conservan y se vuelven a aplicar exclusiones y vendidos.", "Subir y publicar"))) { estado.textContent = "No se subió nada."; return; }
        const id = await ctx.rpc("bases_iniciar", { p_cartera: cartera, p_columnas: r.columnas, p_archivo: archivo.name, p_filas: r.filas.length });
        barra.hidden = false;
        for (let i = 0; i < r.filas.length; i += PARTE_BASE) {
          const parte = r.filas.slice(i, i + PARTE_BASE).map((f) => r.columnas.map((_, j) => (f[j] == null ? "" : f[j] instanceof Date ? f[j].toISOString().slice(0, 10) : String(f[j]).trim())));
          await ctx.rpc("bases_subir", { p_id: id, p_filas: parte });
          const avance = Math.min(i + PARTE_BASE, r.filas.length);
          barra.firstChild.style.width = `${Math.round((avance / r.filas.length) * 100)}%`;
          estado.textContent = `Subiendo… ${numero(avance)} de ${numero(r.filas.length)}`;
        }
        const t = await ctx.rpc("bases_terminar", { p_id: id });
        estado.textContent = `Listo: ${numero(t.filas)} registros (${numero(t.disponibles)} Disponible). Se publica en 1 a 2 minutos; te llega la notificación.`;
        toast(`Base ${cartera} subida; en cola para publicar.`, "bien", 7000);
        pintarHist();
      } catch (e) {
        estado.textContent = e.message; toast(e.message, "mal", 9000);
      } finally { btn.disabled = !puede; }
    }
    return h("div", { class: "tarjeta cd-base" }, h("h3", {}, `Base ${cartera}`), estado, barra, btn, input);
  };
  async function pintarHist() {
    clearTimeout(espera);
    let filas = [];
    try { filas = (await ctx.rpc("bases_estado")) || []; } catch (e) { hist.replaceChildren(h("div", { class: "nota" }, e.message)); return; }
    hist.replaceChildren(h("div", { class: "tarjeta" }, h("h3", {}, "Últimas cargas"),
      filas.length ? h("div", { class: "tabla-caja" }, h("table", { class: "tabla" },
        h("thead", {}, h("tr", {}, ...["Cartera", "Archivo", "Registros", "Disponible", "Estatus", "Subió", "Fecha", "Publicada"].map((x) => h("th", {}, x)))),
        h("tbody", {}, ...filas.map((b) => h("tr", {}, h("td", {}, b.cartera), h("td", {}, b.archivo || ""),
          h("td", { class: "num" }, `${numero(b.filas_subidas)} / ${numero(b.filas_esperadas)}`), h("td", { class: "num" }, b.disponibles == null ? "—" : numero(b.disponibles)),
          h("td", {}, h("span", { class: `cd-pill ${b.estatus === "publicada" ? "ok" : b.estatus === "error" ? "pend" : "proc"}`, title: b.error || "" }, EST_BASE[b.estatus] || b.estatus),
            b.error ? h("div", { class: "nota" }, b.error) : null),
          h("td", {}, b.creado_por || ""), h("td", {}, fecha(b.creado)), h("td", {}, b.publicado ? fecha(b.publicado) : "—"))))))
        : h("div", { class: "nota" }, "Aún no hay cargas desde el sitio.")));
    if (filas.some((b) => ["en_cola", "publicando"].includes(b.estatus)) && cuerpo.isConnected) espera = setTimeout(pintarHist, 15000);
  }
  cuerpo.replaceChildren(
    h("div", { class: "nota" }, "Sube aquí las bases de lo disponible para vender. Reemplazan la cartera de Venta, Propuesta IA, tienda y brokers; ",
      "los apartados se conservan y se quitan solos los créditos en lista negra, con pago o ya vendidos."),
    h("div", { class: "cd-bases" }, tarjeta("JyP"), tarjeta("Grupal")), hist);
  await pintarHist();
}

/** De una tabla (arreglo de arreglos con encabezado) saca vReference / vGroupId / referencia. */
export function extraerControl(tabla) {
  if (!tabla?.length) return [];
  const enc = tabla[0].map((x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z]/g, ""));
  const iR = enc.findIndex((x) => /^(VREFERENCE|REFERENCIA|REFERENCIACONTRATO|REF|CREDITO)$/.test(x));
  const iG = enc.findIndex((x) => /^(VGROUPID|GRUPO|IDGRUPO|GROUPID)$/.test(x));
  const iF = enc.findIndex((x) => /^(FOLIO|FOLIOVENTA|VENTA|COMPRADOR|OBSERVACIONES)$/.test(x));
  if (iR < 0 && iG < 0) return [];
  return tabla.slice(1).map((r) => ({
    vreference: iR >= 0 ? String(r[iR] ?? "").trim() : "", vgroupid: iG >= 0 ? String(r[iG] ?? "").trim() : "",
    referencia: iF >= 0 ? String(r[iF] ?? "").trim() : "",
  })).filter((x) => x.vreference || x.vgroupid);
}
