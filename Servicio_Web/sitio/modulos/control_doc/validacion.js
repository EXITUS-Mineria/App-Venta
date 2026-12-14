// ============================================================
// Control documental · Validación de expedientes antes de aprobar la venta
//  Flujo: vendedor / comprador propone → validador aprueba → EN CONTROL DOCUMENTAL →
//  el gerente de Control documental asigna analista (automática por vendedor o manual) →
//  el analista valida contra la base de expedientes (quita lo que no tiene expediente) →
//  APROBADA: avisa al vendedor, validadores y auxiliar de venta.
//  Pestañas que agrega: «Por validar», «Analistas» (gerente) y «Base de expedientes» (gerente sube; todos consultan).
// SQL: supabase/modulos/59_validacion_control_documental.sql
// ============================================================
import { leerTabla } from "../cargas/exclusiones.js";
import { leerCSV } from "../venta/propuesta_final.js";

export const esGerenteCD = (ctx) => ["gerente_cd", "admin"].includes(ctx.perfil.rol);
const PARTE = 5000;

/** Agrupa el detalle: JyP por crédito, Grupal por grupo (el grupo se quita completo). */
export function agruparPartidas(filas) {
  const out = [], grupos = new Map();
  for (const f of filas || []) {
    if (f.tipo === "Grupal") {
      let g = grupos.get(f.vgroupid);
      if (!g) {
        g = { clave: `G:${f.vgroupid}`, tipo: "Grupal", vgroupid: f.vgroupid, vreference: "", integrantes: [], capital: 0,
          nombre: "", estado: f.estado, municipio: f.municipio, con_expediente: true, base_cargada: f.base_cargada, sin: 0 };
        grupos.set(f.vgroupid, g); out.push(g);
      }
      g.integrantes.push(f);
      g.capital += Number(f.capital) || 0;
      if (!f.con_expediente) { g.con_expediente = false; g.sin += 1; }
    } else {
      out.push({ ...f, clave: `J:${f.vreference}`, capital: Number(f.capital) || 0, integrantes: [f], sin: f.con_expediente ? 0 : 1 });
    }
  }
  return out;
}

/** Aplica las marcas manuales (revisión por fuera) sobre lo que dice la base: manual manda. */
export function aplicarMarcas(partidas, marcas) {
  const m = new Map((marcas || []).map((x) => [x.vreference, x]));
  return (partidas || []).map((p) => {
    const x = m.get(p.vreference);
    const auto = p.auto_expediente ?? p.con_expediente;
    const manual = x && x.tiene !== null && x.tiene !== undefined ? x.tiene : null;
    return { ...p, auto_expediente: auto, manual, marcado_por: x?.marcado_por || "", con_expediente: manual ?? auto };
  });
}

/** Parte la selección de claves en refs (JyP) y grupos (Grupal) para cd_validar_propuesta. */
export function separarClaves(claves) {
  const refs = [], grupos = [];
  for (const c of claves) (c.startsWith("G:") ? grupos : refs).push(c.slice(2));
  return { refs, grupos };
}

/** De una tabla (con encabezado) saca vReference / vGroupId / expediente. */
export function extraerExpedientes(tabla) {
  if (!tabla?.length) return [];
  const enc = tabla[0].map((x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z]/g, ""));
  const iR = enc.findIndex((x) => /^(VREFERENCE|REFERENCIA|REF|CREDITO|NUMEROCREDITO)$/.test(x));
  const iG = enc.findIndex((x) => /^(VGROUPID|GRUPO|IDGRUPO|GROUPID)$/.test(x));
  const iE = enc.findIndex((x) => /^(EXPEDIENTE|ESTATUSEXPEDIENTE|ESTATUS|TIPOEXPEDIENTE|UBICACION|OBSERVACIONES)$/.test(x));
  if (iR < 0 && iG < 0) return [];
  return tabla.slice(1).map((r) => ({
    vreference: iR >= 0 ? String(r[iR] ?? "").trim() : "",
    vgroupid: iG >= 0 ? String(r[iG] ?? "").trim() : "",
    expediente: iE >= 0 ? String(r[iE] ?? "").trim() : "Con expediente",
  })).filter((x) => x.vreference || x.vgroupid);
}

// ---------------- Por validar ----------------
export async function porValidar(ctx, cuerpo) {
  const { h, dinero, numero, fecha, toast, tabla, confirmar, pedirTexto } = ctx.ui;
  const gerente = esGerenteCD(ctx);
  const analistaRol = ctx.perfil.rol === "control_doc";
  const puedeValidar = (f) => gerente || (analistaRol && f.cd_analista === ctx.perfil.user_id);
  let filas = [], analistas = [], abierto = null;
  const todas = h("input", { type: "checkbox", onchange: () => cargar() });
  const resumen = h("div", { class: "nota" });
  const t = tabla([
    { clave: "id_propuesta", titulo: "Venta" },
    { clave: "estatus", titulo: "Estatus", formato: (v) => ctx.ui.pastillaEstatus(v) },
    { clave: "usuario", titulo: "Vendedor" },
    { clave: "comprador", titulo: "Comprador" },
    { clave: "partidas", titulo: "Partidas", num: true, formato: (v) => numero(v) },
    { clave: "capital", titulo: "Capital", num: true, formato: (v) => dinero(v) },
    { clave: "vence", titulo: "Vence", formato: (v, f) => (f.estatus === "EN CONTROL DOCUMENTAL" ? fecha(v) : f.cd_validada_por ? `Validó ${f.cd_validada_por}` : "") },
    { clave: "analista", titulo: "Analista", formato: (v, f) => celdaAnalista(f) },
    { clave: "id_propuesta", titulo: "", formato: (_, f) => h("button", { class: "btn btn-secundario btn-chico", onclick: (e) => { e.stopPropagation(); detalle(f); } },
      f.estatus === "EN CONTROL DOCUMENTAL" && puedeValidar(f) ? "Validar" : "Ver") },
  ], { vacio: "No hay ventas por validar." });

  function celdaAnalista(f) {
    if (!gerente || f.estatus !== "EN CONTROL DOCUMENTAL") return f.analista || h("span", { class: "nota" }, "Sin asignar");
    const sel = h("select", { class: "campo campo-chico", onclick: (e) => e.stopPropagation(), onchange: async (e) => {
      try { await ctx.rpc("cd_asignar", { p_id: f.id_propuesta, p_analista: e.target.value || null }); toast(`${f.id_propuesta} asignada.`, "bien"); cargar(); }
      catch (er) { toast(er.message, "mal"); }
    } }, h("option", { value: "" }, "— Sin asignar —"),
    ...analistas.map((a) => h("option", { value: a.user_id, selected: a.user_id === f.cd_analista }, `${a.nombre}${a.rol === "gerente_cd" ? " (gerente)" : ""} · ${numero(a.pendientes)}`)));
    return sel;
  }

  const det = h("div");
  cuerpo.replaceChildren(h("div", { class: "tarjeta" },
    h("h3", {}, gerente ? "Ventas por validar · asigna y valida" : "Mis ventas por validar"),
    h("p", { class: "nota" }, "El validador ya aprobó estas propuestas. Revisa que cada crédito tenga expediente contra la base de expedientes; ",
      "quita lo que no tenga y aprueba. Al aprobar se avisa al vendedor, a los validadores y al auxiliar de venta para seguir el proceso."),
    h("div", { class: "fila-acciones" }, h("label", { class: "check" }, todas, " Ver también las validadas (30 días)"), resumen),
    t.el, det));

  async function cargar() {
    try {
      [filas, analistas] = await Promise.all([ctx.rpc("cd_por_validar", { p_todas: todas.checked }), gerente ? ctx.rpc("cd_analistas") : []]);
      filas = filas || []; analistas = analistas || [];
    } catch (e) { toast(e.message, "mal"); return; }
    const pend = filas.filter((f) => f.estatus === "EN CONTROL DOCUMENTAL");
    resumen.textContent = `${numero(pend.length)} por validar · ${numero(pend.filter((f) => !f.cd_analista).length)} sin analista`;
    t.setFilas(filas);
    if (abierto && !filas.some((f) => f.id_propuesta === abierto)) { abierto = null; det.replaceChildren(); }
  }

  async function detalle(f) {
    abierto = f.id_propuesta;
    det.replaceChildren(h("div", { class: "nota" }, `Cargando ${f.id_propuesta}…`));
    let partidas;
    try {
      const [d, m] = await Promise.all([ctx.rpc("cd_validacion_detalle", { p_id: f.id_propuesta }), ctx.rpc("cd_validacion_marcas_de", { p_id: f.id_propuesta })]);
      partidas = aplicarMarcas(d || [], m || []);
    } catch (e) { det.replaceChildren(h("div", { class: "nota" }, e.message)); return; }
    let items = agruparPartidas(partidas);
    const editable = f.estatus === "EN CONTROL DOCUMENTAL" && puedeValidar(f);
    const quitar = new Set(items.filter((i) => !i.con_expediente).map((i) => i.clave));
    const sinBase = [...new Set(partidas.filter((p) => !p.base_cargada).map((p) => p.tipo))];
    const totales = h("div", { class: "cd-val-totales" });
    const comentario = h("textarea", { class: "campo", rows: 2, placeholder: "Comentario (obligatorio si rechazas)" });

    const pintarTotales = () => {
      const q = items.filter((i) => quitar.has(i.clave));
      const capQ = q.reduce((s, i) => s + i.capital, 0), capT = items.reduce((s, i) => s + i.capital, 0);
      totales.replaceChildren(
        h("span", { class: "cd-val-ok" }, `✔ ${numero(items.length - q.length)} partidas quedan · ${dinero(capT - capQ)}`),
        q.length ? h("span", { class: "cd-val-no" }, `✖ ${numero(q.length)} se quitan sin expediente · ${dinero(capQ)}`) : null);
      if (btnAprobar) btnAprobar.textContent = q.length ? `Aprobar quitando ${numero(q.length)}` : "Aprobar venta";
    };
    const abiertos = new Set();
    /** Marca a mano (revisión por fuera): tiene = true / false / null (volver a lo que diga la base). */
    async function marcar(refs, tiene) {
      try { await ctx.rpc("cd_marcar_expediente", { p_id: f.id_propuesta, p_refs: refs, p_tiene: tiene }); }
      catch (e) { toast(e.message, "mal"); return; }
      const ponerle = new Set(refs);
      partidas = partidas.map((p) => (ponerle.has(p.vreference) ? { ...p, manual: tiene, marcado_por: ctx.perfil.nombre || "tú", con_expediente: tiene ?? p.auto_expediente } : p));
      const antes = new Map(items.map((i) => [i.clave, i.con_expediente]));
      items = agruparPartidas(partidas);
      // Ajusta «Quitar» sólo en lo que cambió de resultado
      for (const i of items) if (antes.get(i.clave) !== i.con_expediente) (i.con_expediente ? quitar.delete(i.clave) : quitar.add(i.clave));
      pintarFilas(); pintarTotales();
    }
    const marcaSel = (refs, valor, titulo) => (editable
      ? h("select", { class: `campo campo-chico cd-marca ${valor === true ? "si" : valor === false ? "no" : ""}`, title: titulo, onclick: (e) => e.stopPropagation(),
        onchange: (e) => marcar(refs, e.target.value === "" ? null : e.target.value === "si") },
        h("option", { value: "", selected: valor === null || valor === undefined }, "Según base"),
        h("option", { value: "si", selected: valor === true }, "✔ Tiene expediente"),
        h("option", { value: "no", selected: valor === false }, "✖ No tiene"))
      : (valor === true ? "✔ Marcado: tiene" : valor === false ? "✖ Marcado: no tiene" : "Según base"));
    const resultado = (ok, txt) => h("span", { class: ok ? "cd-val-ok" : "cd-val-no" }, ok ? "✔ Con expediente" : (txt || "✖ Sin expediente"));
    const filaItem = (i) => {
      const chk = h("input", { type: "checkbox", checked: quitar.has(i.clave), disabled: !editable, title: "Quitar de la venta",
        onchange: (e) => { if (e.target.checked) quitar.add(i.clave); else quitar.delete(i.clave); pintarFilas(); pintarTotales(); } });
      const grupo = i.tipo === "Grupal";
      const res = grupo && !i.con_expediente ? resultado(false, `✖ ${numero(i.sin)} de ${numero(i.integrantes.length)} sin expediente`) : resultado(i.con_expediente);
      const base = grupo
        ? `${numero(i.integrantes.filter((x) => x.en_base_expedientes).length)} de ${numero(i.integrantes.length)} en base`
        : (i.en_base_expedientes ? (i.expediente_texto || "Sí") : (i.base_cargada ? "No está" : "—"));
      const abierto = abiertos.has(i.clave);
      const toggle = grupo ? h("button", { class: "cd-grupo-toggle", type: "button", "aria-expanded": String(abierto),
        title: abierto ? "Cerrar integrantes" : "Ver integrantes",
        onclick: () => { abierto ? abiertos.delete(i.clave) : abiertos.add(i.clave); pintarFilas(); } },
        `${abierto ? "▾" : "▸"} ${numero(i.integrantes.length)} integrantes`) : i.vreference;
      const filas = [h("tr", { class: [quitar.has(i.clave) ? "cd-val-quitar" : "", grupo ? "cd-grupo" : ""].join(" ") },
        h("td", {}, chk), h("td", {}, i.tipo), h("td", {}, i.vgroupid || ""), h("td", {}, toggle),
        h("td", {}, grupo ? "" : i.nombre), h("td", {}, [i.estado, i.municipio].filter(Boolean).join(" · ")),
        h("td", { class: "num" }, dinero(i.capital)),
        h("td", {}, grupo ? "" : i.expediente_base), h("td", {}, base),
        h("td", {}, grupo ? marcaSel(i.integrantes.map((m) => m.vreference).filter(Boolean),
          i.integrantes.every((m) => m.manual === true) ? true : i.integrantes.every((m) => m.manual === false) ? false : null, "Marcar todo el grupo")
          : marcaSel([i.vreference], i.manual, i.marcado_por ? `Marcó ${i.marcado_por}` : "Revisión por fuera")),
        h("td", {}, res))];
      if (grupo && abierto) {
        for (const m of i.integrantes) {
          filas.push(h("tr", { class: `cd-integrante ${quitar.has(i.clave) ? "cd-val-quitar" : ""}` },
            h("td", {}), h("td", { class: "nota" }, "Integrante"), h("td", {}), h("td", {}, m.vreference || ""),
            h("td", {}, m.nombre || ""), h("td", {}, [m.estado, m.municipio].filter(Boolean).join(" · ")),
            h("td", { class: "num" }, dinero(m.capital)), h("td", {}, m.expediente_base || ""),
            h("td", {}, m.en_base_expedientes ? (m.expediente_texto || "Sí") : (m.base_cargada ? "No está" : "—")),
            h("td", {}, marcaSel([m.vreference], m.manual, m.marcado_por ? `Marcó ${m.marcado_por}` : "Revisión por fuera")),
            h("td", {}, resultado(m.con_expediente))));
        }
      }
      return filas;
    };
    const tbody = h("tbody");
    const pintarFilas = () => tbody.replaceChildren(...items.flatMap(filaItem));
    const hayGrupos = items.some((i) => i.tipo === "Grupal");
    const btnGrupos = hayGrupos ? h("button", { class: "btn btn-secundario btn-chico", type: "button", onclick: () => {
      const todos = items.filter((i) => i.tipo === "Grupal").every((i) => abiertos.has(i.clave));
      items.filter((i) => i.tipo === "Grupal").forEach((i) => (todos ? abiertos.delete(i.clave) : abiertos.add(i.clave)));
      btnGrupos.textContent = todos ? "▸ Abrir todos los grupos" : "▾ Cerrar todos los grupos";
      pintarFilas();
    } }, "▸ Abrir todos los grupos") : null;

    let btnAprobar = null;
    const acciones = editable ? h("div", { class: "fila-acciones" },
      (btnAprobar = h("button", { class: "btn btn-marca", onclick: () => validar(true) }, "Aprobar venta")),
      h("button", { class: "btn btn-secundario", onclick: () => validar(false) }, "Rechazar venta"),
      h("button", { class: "btn btn-secundario", onclick: () => { items.forEach((i) => (i.con_expediente ? quitar.delete(i.clave) : quitar.add(i.clave))); pintarFilas(); pintarTotales(); } }, "Marcar sólo sin expediente"),
      h("button", { class: "btn btn-secundario", onclick: () => bajarCSV(f, items) }, "⬇ CSV")) :
      h("div", { class: "fila-acciones" }, h("button", { class: "btn btn-secundario", onclick: () => bajarCSV(f, items) }, "⬇ CSV"),
        f.estatus === "EN CONTROL DOCUMENTAL" ? h("span", { class: "nota" }, f.cd_analista ? `Asignada a ${f.analista}.` : "Falta que el gerente asigne un analista.") : null);

    async function validar(aprobar) {
      const { refs, grupos } = separarClaves([...quitar]);
      let texto = comentario.value.trim();
      if (!aprobar && !texto) {
        texto = (await pedirTexto?.("Rechazar venta", "Motivo del rechazo (se avisa al vendedor y a los validadores)")) || "";
        if (!texto.trim()) { toast("Escribe el motivo del rechazo.", "mal"); return; }
      }
      const msg = aprobar
        ? `${f.id_propuesta}\n${refs.length || grupos.length ? `Se quitan ${numero(refs.length)} créditos JyP y ${numero(grupos.length)} grupos sin expediente.\n` : ""}Pasa al auxiliar de venta y se avisa al vendedor y a los validadores.`
        : `${f.id_propuesta}\nSe rechaza y se liberan todos sus créditos.`;
      if (!(await confirmar(aprobar ? "Aprobar venta" : "Rechazar venta", msg, aprobar ? "Aprobar" : "Rechazar"))) return;
      try {
        const r = await ctx.rpc("cd_validar_propuesta", { p_id: f.id_propuesta, p_aprobar: aprobar, p_refs: aprobar ? refs : [], p_grupos: aprobar ? grupos : [], p_comentario: texto });
        toast(aprobar ? `${f.id_propuesta} aprobada${r?.quitadas ? ` (se quitaron ${numero(r.quitadas)})` : ""}. Ya le cayó al auxiliar de venta.` : `${f.id_propuesta} rechazada.`, "bien", 7000);
        abierto = null; det.replaceChildren(); ctx.refrescarAvisos?.(); cargar();
      } catch (e) { toast(e.message, "mal", 8000); }
    }

    det.replaceChildren(h("div", { class: "tarjeta cd-val" },
      h("h3", {}, `${f.id_propuesta} · ${f.usuario} · ${f.comprador || "sin comprador"}`),
      h("p", { class: "nota" }, `Aprobó el validador ${f.revisada_por || ""} el ${fecha(f.revisada_en)}. Vence ${fecha(f.vence)}.`),
      sinBase.length ? h("p", { class: "aviso" }, `No hay base de expedientes de ${sinBase.join(" y ")}: se usa la columna «Expediente» de la base de venta. El gerente la sube en «Base de expedientes».`) : null,
      h("div", { class: "fila-acciones" }, totales, btnGrupos),
      h("div", { class: "tabla-envoltura" }, h("table", { class: "tabla" },
        h("thead", {}, h("tr", {}, ...["Quitar", "Tipo", "Grupo", "vReference / integrantes", "Cliente", "Estado · Municipio", "Capital", "Expediente (base venta)", "Base de expedientes", "Revisión manual", "Resultado"].map((x) => h("th", {}, x)))),
        tbody)),
      editable ? comentario : null, acciones));
    pintarFilas(); pintarTotales();
    det.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }

  function bajarCSV(f, items) {
    const filas2 = items.flatMap((i) => i.integrantes.map((p) => ({
      Venta: f.id_propuesta, Tipo: p.tipo, vGroupId: p.vgroupid || "", vReference: p.vreference || "", Cliente: p.nombre || "",
      Estado: p.estado, Municipio: p.municipio, Capital: p.capital, "Expediente base venta": p.expediente_base,
      "En base de expedientes": p.en_base_expedientes ? "Sí" : "No", "Expediente (base CD)": p.expediente_texto,
      "Revision manual": p.manual === true ? "Tiene" : p.manual === false ? "No tiene" : "", "Marco": p.marcado_por || "", Resultado: p.con_expediente ? "Con expediente" : "Sin expediente" })));
    ctx.ui.descargarCSV(`${f.id_propuesta}_validacion_expedientes.csv`, Object.keys(filas2[0] || { Venta: "" }), filas2);
  }

  await cargar();
}

// ---------------- Analistas (gerente) ----------------
export async function analistasPestana(ctx, cuerpo) {
  const { h, numero, toast } = ctx.ui;
  const gerente = esGerenteCD(ctx);
  const lista = h("div"), reglas = h("div");
  cuerpo.replaceChildren(h("div", { class: "tarjeta" },
    h("h3", {}, "Equipo de Control documental"),
    h("p", { class: "nota" }, "Asigna un analista a cada vendedor: sus ventas le caen directo al aprobarlas el validador. ",
      "Si un vendedor no tiene analista, la venta te llega sin asignar y la repartes en «Por validar». Los analistas se dan de alta en Usuarios con el rol «Analista de control documental»."),
    lista, h("h4", {}, "Analista por vendedor"), reglas));
  let analistas = [], vendedores = [];
  try { [analistas, vendedores] = await Promise.all([ctx.rpc("cd_analistas"), ctx.rpc("cd_vendedores_analistas")]); }
  catch (e) { toast(e.message, "mal"); return; }
  lista.replaceChildren(analistas.length ? h("ul", { class: "cd-equipo" }, ...analistas.map((a) =>
    h("li", {}, h("b", {}, a.nombre), ` · ${a.rol === "gerente_cd" ? "Gerente" : "Analista"} · ${numero(a.pendientes)} por validar`)))
    : h("p", { class: "aviso" }, "Todavía no hay analistas. Dales de alta en Usuarios."));
  reglas.replaceChildren(h("table", { class: "tabla" },
    h("thead", {}, h("tr", {}, h("th", {}, "Vendedor"), h("th", {}, "Rol"), h("th", {}, "Analista que valida sus ventas"))),
    h("tbody", {}, ...vendedores.map((v) => h("tr", {}, h("td", {}, v.nombre_vendedor), h("td", {}, v.rol),
      h("td", {}, gerente ? h("select", { class: "campo campo-chico", onchange: async (e) => {
        try {
          const n = await ctx.rpc("cd_asignar_vendedor", { p_vendedor: v.vendedor, p_analista: e.target.value || null });
          toast(`Listo${n ? `: ${numero(n)} venta(s) pendientes asignadas` : ""}.`, "bien");
        } catch (er) { toast(er.message, "mal"); }
      } }, h("option", { value: "" }, "— El gerente decide por venta —"),
      ...analistas.map((a) => h("option", { value: a.user_id, selected: a.user_id === v.analista }, a.nombre))) : (v.nombre_analista || "—")))))));
}

// ---------------- Base de expedientes (gerente sube JyP y Grupal) ----------------
export async function baseExpedientes(ctx, cuerpo) {
  const { h, numero, fecha, toast, confirmar } = ctx.ui;
  const gerente = esGerenteCD(ctx);
  const estado = { JyP: h("div", { class: "nota" }), Grupal: h("div", { class: "nota" }) };
  const tarjeta = (cartera) => {
    const input = h("input", { type: "file", accept: ".xlsx,.xls,.csv", hidden: true, onchange: () => subir(cartera, input) });
    return h("div", { class: "tarjeta" }, h("h4", {}, `Expedientes ${cartera}`), estado[cartera],
      gerente ? h("button", { class: "btn btn-primario", onclick: () => input.click() }, `Subir base ${cartera}`) : null, input);
  };
  cuerpo.replaceChildren(h("div", { class: "tarjeta" },
    h("h3", {}, "Base de expedientes disponibles para venta"),
    h("p", { class: "nota" }, "El gerente de Control documental sube aquí los créditos (JyP) y grupos / integrantes (Grupal) que tienen expediente. ",
      "Columnas: vReference y/o vGroupId; opcional «Expediente» (si dice «Sin…», «No…» o «Pendiente» cuenta como sin expediente). ",
      "Cada venta por validar se cruza contra esta base. Al subir una nueva se reemplaza la anterior de esa cartera."),
    h("div", { class: "cd-bases" }, tarjeta("JyP"), tarjeta("Grupal"))));

  async function pintar() {
    try {
      const r = (await ctx.rpc("cd_expedientes_resumen")) || [];
      for (const x of r) {
        estado[x.cartera].textContent = Number(x.registros)
          ? `${numero(x.registros)} registros · ${numero(x.creditos)} créditos${x.cartera === "Grupal" ? ` · ${numero(x.grupos)} grupos` : ""} · ${x.archivo || ""} · ${fecha(x.cargado)} · ${x.cargado_por || ""}`
          : "Sin base cargada.";
      }
    } catch (e) { toast(e.message, "mal"); }
  }
  async function subir(cartera, input) {
    const archivo = input.files[0]; input.value = "";
    if (!archivo) return;
    let tablaArch;
    try { tablaArch = await leerTabla(archivo, leerCSV); } catch (e) { toast(`No se pudo leer: ${e.message}`, "mal"); return; }
    const filas = extraerExpedientes(tablaArch);
    if (!filas.length) { toast("No encontré columnas vReference ni vGroupId con datos.", "mal", 7000); return; }
    if (cartera === "Grupal" && !filas.some((f) => f.vgroupid) && !filas.some((f) => f.vreference)) { toast("La base Grupal necesita vGroupId o vReference.", "mal"); return; }
    if (!(await confirmar(`Base de expedientes ${cartera}`, `${archivo.name}\n${numero(filas.length)} registros. Reemplaza la base de expedientes ${cartera} anterior.`, "Subir"))) return;
    try {
      estado[cartera].textContent = "Subiendo…";
      await ctx.rpc("cd_expedientes_iniciar", { p_cartera: cartera, p_archivo: archivo.name });
      let n = 0;
      for (let i = 0; i < filas.length; i += PARTE) {
        n += await ctx.rpc("cd_expedientes_subir", { p_cartera: cartera, p_archivo: archivo.name, p_filas: filas.slice(i, i + PARTE) });
        estado[cartera].textContent = `Subiendo… ${numero(n)} de ${numero(filas.length)}`;
      }
      toast(`Base de expedientes ${cartera}: ${numero(n)} registros.`, "bien");
    } catch (e) { toast(e.message, "mal", 8000); }
    pintar();
  }
  await pintar();
}
