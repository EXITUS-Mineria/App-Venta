// ============================================================
// MÓDULO: Revisión (validador)
// Propuestas EN REVISIÓN: ver partidas, quitar las que no deben venderse,
// aprobar (avisa al auxiliar de venta) o rechazar (todo regresa a Disponible).
// ============================================================
import { descargarCuentasRevision } from "../venta/layout.js";
import { botonPropuestaFinal } from "../venta/propuesta_final.js";
import { celdaGrupo } from "../venta/grupos.js";

const MARGEN_RESTITUCION = 10000;

export function sugerirReposicionAutomatica(candidatos, capitalObjetivo) {
  const objetivo = Number(capitalObjetivo);
  if (!Number.isFinite(objetivo) || objetivo <= 0) return null;

  const probar = (lista, inicio = null) => {
    const seleccion = [];
    const usados = new Set();
    let total = 0;
    if (inicio) {
      seleccion.push(inicio);
      usados.add(`${inicio.tipo}|${inicio.clave}`);
      total = Number(inicio.capital);
    }
    while (total < objetivo - MARGEN_RESTITUCION && seleccion.length < 50) {
      const restante = objetivo - total;
      const opciones = lista.filter((c) => {
        const clave = `${c.tipo}|${c.clave}`;
        const capital = Number(c.capital);
        return !usados.has(clave) && capital > 0 && total + capital <= objetivo + MARGEN_RESTITUCION;
      }).sort((a, b) => Math.abs(restante - Number(a.capital)) - Math.abs(restante - Number(b.capital)));
      if (!opciones.length) break;
      const siguiente = opciones[0];
      seleccion.push(siguiente);
      usados.add(`${siguiente.tipo}|${siguiente.clave}`);
      total += Number(siguiente.capital);
    }
    if (seleccion.length && Math.abs(total - objetivo) <= MARGEN_RESTITUCION) return seleccion;

    const mejor = lista.filter((c) => Number(c.capital) > 0)
      .sort((a, b) => Math.abs(objetivo - Number(a.capital)) - Math.abs(objetivo - Number(b.capital)))[0];
    return mejor && Math.abs(objetivo - Number(mejor.capital)) <= MARGEN_RESTITUCION ? [mejor] : null;
  };

  const buscar = (lista) => {
    const directa = probar(lista);
    if (directa) return directa;
    const semillas = lista.filter((c) => Number(c.capital) > 0 && Number(c.capital) <= objetivo + MARGEN_RESTITUCION)
      .sort((a, b) => Math.abs(objetivo - Number(a.capital)) - Math.abs(objetivo - Number(b.capital)))
      .slice(0, 40);
    for (const inicio of semillas) {
      const resultado = probar(lista, inicio);
      if (resultado) return resultado;
    }
    return null;
  };

  return buscar(candidatos.filter((c) => c.municipio_coincide)) || buscar(candidatos);
}

// Resumen de las consultas al CRM (cuentas JyP) de una propuesta. "Vencida" = sin respuesta dentro del plazo.
export function resumenCrm(filas, ahora = Date.now()) {
  const r = { pendientes: 0, vencidas: 0, liberables: 0, noLiberables: [], vence: null };
  for (const f of filas || []) {
    if (f.estado === "PENDIENTE" && new Date(f.vence_en) > ahora) {
      r.pendientes++;
      const v = new Date(f.vence_en);
      if (!r.vence || v < r.vence) r.vence = v;
    } else if (f.estado === "PENDIENTE" || f.estado === "VENCIDA") r.vencidas++;
    else if (f.estado === "LIBERABLE") r.liberables++;
    else if (f.estado === "NO_LIBERABLE") r.noLiberables.push(f);
  }
  return r;
}

export default {
  id: "revision",
  titulo: "Revisión",
  icono: "✅",
  roles: ["validador", "admin"],

  async montar(cont, ctx) {
    const { h, tabla, kpi, dinero, numero, dias, fecha, toast, confirmar, pedirTexto, cargarCSS } = ctx.ui;
    cargarCSS(new URL("./revision.css", import.meta.url).href);

    let propuestas = [];
    let actual = null;
    const quitar = new Set();
    let yaVendidas = new Map();   // "tipo|clave" -> folios donde ya se vendió
    let crm = { bloqueo: null, filas: [] };   // consultas al CRM de la propuesta abierta (sólo cuentas JyP)
    let crmPor = new Map();                   // vReference -> consulta
    const crmPreguntada = new Set();          // propuestas cuyo diálogo del CRM ya se abrió solo

    // ---- lista de pendientes ----
    const lblPend = h("span", { class: "nota" });
    const tLista = tabla([
      { clave: "id_propuesta", titulo: "Id" },
      { clave: "fecha", titulo: "Fecha", formato: (v) => fecha(v) },
      { clave: "usuario", titulo: "Vendedor" },
      { clave: "comprador", titulo: "Comprador" },
      { clave: "tipo_venta", titulo: "Tipo" },
      { clave: "capital", titulo: "Capital", num: true, formato: (v) => dinero(v) },
    ], {
      idFila: (p) => p.id_propuesta, claseFila: (p) => (p.id_propuesta === actual?.id_propuesta ? "sel" : ""),
      vacio: "No hay propuestas por revisar 🎉"
    });
    tLista.el.addEventListener("click", (e) => {
      const p = tLista.filaDe(e.target.closest("tbody tr")); if (p) abrir(p);
    });

    // ---- aviso: partidas que ya están en otra venta ----
    const avisoDup = h("div", { class: "rev-aviso-dup", hidden: true });
    const avisoCrm = h("div", { class: "rev-aviso-crm", hidden: true });

    // ---- detalle ----
    const titulo = h("h3", { style: { margin: 0 } }, "Selecciona una propuesta");
    const sub = h("div", { class: "nota" });
    const kCap = kpi("Capital"), kRango = kpi("Rango objetivo"), kVenta = kpi("Valor de venta"),
      kPart = kpi("Partidas"), kMora = kpi("Mora promedio");
    const lblQuitar = h("span", { class: "nota" });
    const btnQuitar = h("button", { class: "btn btn-secundario", disabled: true, onclick: () => quitarSel() }, "✂ Quitar marcadas");
    const btnRetirar = h("button", { class: "btn btn-secundario", disabled: true, title: "Retirar permanentemente de la base y sustituir el capital cuando sea posible", onclick: () => retirarSel() }, "⛔ Retirar de la base");
    const btnRestaurar = ctx.perfil?.rol === "admin"
      ? h("button", {
          class: "btn btn-secundario",
          title: "Sólo administrador: reparar cambios accidentales, desbloquear créditos o editar disponibilidad",
          onclick: () => ctx.ir(actual ? `restaurar?propuesta=${encodeURIComponent(actual.id_propuesta)}` : "restaurar"),
        }, "🛠 Restaurar")
      : null;
    const btnRechazar = h("button", { class: "btn btn-secundario", disabled: true, onclick: () => revisar(false) }, "✖ Rechazar");
    const btnAprobar = h("button", { class: "btn btn-marca", disabled: true, onclick: () => revisar(true) }, "✔ Aprobar → Control documental");
    const btnCuentas = h("button", {
      class: "btn btn-secundario", disabled: true, title: "Referencias para preguntar si siguen disponibles para venta",
      onclick: async () => {
        try { const n = await descargarCuentasRevision(ctx, actual); toast(`${numero(n)} cuentas descargadas.`, "bien"); }
        catch (e) { toast(e.message, "mal"); }
      }
    }, "⬇ Cuentas");

    // ---- nuevo botón: descargar pending ventas ----
    const btnDescargarPending = h("button", {
      class: "btn btn-secundario", disabled: true, title: "Descargar ventas pendientes de aprobación",
      onclick: async () => {
        if (propuestas.length === 0) { toast("No hay propuestas pendientes.", "advertencia"); return; }
        let tipo = "3";
        const menu = document.createElement("select");
        menu.innerHTML = `
              <option value="1">JyP</option>
              <option value="2">Grupal</option>
              <option value="3" selected>Todo</option>
            `;
        if (!(await confirmar("¿Qué ventas desea descargar?", menu))) return;
        tipo = menu.value;
        let filtradas = [...propuestas]; // copia

        // Aplicar filtro "Sólo mías" si hay usuario actual
        if (ctx.usuario && ctx.usuario.trim()) {
          const soloMias = filtradas.filter((p) => String(p.usuario).trim() === String(ctx.usuario).trim());
          if (soloMias.length > 0) filtradas = soloMias;
          else { toast("No hay propuestas de este usuario.", "advertencia"); return; }
        }

        // Filtrar por tipo de cartera según la opción
        if (tipo === "1") { // JyP solo
          filtradas = filtradas.filter((p) => String(p.tipo_venta || "").trim().toUpperCase() === "JYP");
        } else if (tipo === "2") { // Grupal solo
          filtradas = filtradas.filter((p) => String(p.tipo_venta || "").trim().toUpperCase() === "GRUPAL");
        } else if (tipo === "3") { // Ambos - ya filtradas arriba por usuario, mantener todas
          // nothing extra - filtradas ya tiene las propuestas pending (con filtro solo mías si aplica)
        } else {
          toast("Opción no válida. Use 1=JyP, 2=Grupal, 3=Ambos.", "error");
          return;
        }

        if (filtradas.length === 0) { toast("No hay filas para el tipo seleccionado.", "advertencia"); return; }

        const cuentas = [];
        for (const p of filtradas) {
          const filas = await ctx.rpc("creditos_propuesta", { p_id: p.id_propuesta });
          cuentas.push(...filas.map((f) => ({
            IdPropuesta: p.id_propuesta,
            Comprador: p.comprador || "",
            TipoCartera: f.tipo,
            vReference: f.vreference,
            vGroupId: f.vgroupid || "",
            Capital: f.capital,
          })));
        }

        if (!cuentas.length) { toast("No hay cuentas para descargar.", "advertencia"); return; }

        const cols = ["IdPropuesta", "Comprador", "TipoCartera", "vReference", "vGroupId", "Capital"];
        const nombre = `cuentas_revision_pendientes_${new Date().toISOString().slice(0, 10).replace(/-/g, "")}.csv`;
        ctx.ui.descargarCSV(nombre, cols, cuentas);
        toast(`${numero(cuentas.length)} cuentas descargadas.`, "bien");
      }
    }, "⬇ Pendientes");
    const cajaFinal = h("span", { style: { display: "contents" } });
    const tDet = tabla([
      { clave: "tipo", titulo: "Cartera" },
      { clave: "clave", titulo: "Grupo / vReference" },
      { clave: "integrantes", titulo: "Créditos", num: true },
      { clave: "completo", titulo: "Grupo", formato: (_, f) => (f.tipo === "Grupal" ? celdaGrupo(ctx, { ...f, id: f.clave }) : "") },
      { clave: "estados", titulo: "Estado" },
      { clave: "municipios", titulo: "Municipio" },
      { clave: "colonias", titulo: "Colonia" },
      { clave: "dias", titulo: "Mora", num: true, formato: (v) => dias(v) },
      { clave: "capital", titulo: "Capital", num: true, formato: (v) => dinero(v) },
      {
        clave: "ya_vendida", titulo: "Ya vendida en", formato: (_, f) => {
          const v = yaVendidas.get(`${f.tipo}|${f.clave}`);
          return v ? h("span", { class: "rev-dup" }, `⚠ ${v.join(", ")}`) : "";
        }
      },
      { clave: "crm", titulo: "CRM", formato: (_, f) => celdaCrm(f) },
    ], {
      seleccion: quitar, idFila: (f) => `${f.tipo}|${f.clave}`, alCambiar: () => pintarQuitar(),
      claseFila: (f) => [yaVendidas.has(`${f.tipo}|${f.clave}`) && "rev-fila-dup",
        f.tipo === "JyP" && crmPor.get(f.clave)?.estado === "NO_LIBERABLE" && "rev-fila-crm"].filter(Boolean).join(" "),
      vacio: "Sin partidas"
    });

    cont.append(h("div", { class: "rev" },
      h("div", { class: "tarjeta rev-lista" },
        h("div", { class: "fila", style: { marginBottom: "8px" } },
          h("h3", { style: { margin: 0 } }, "Por revisar"), lblPend,
          h("button", { class: "btn btn-secundario btn-chico", style: { flex: "0 0 auto" }, onclick: () => cargar() }, "⟳")),
        tLista.el,
        h("div", { style: { marginTop: "8px", display: "flex" } }, btnDescargarPending)),
      h("div", { class: "rev-det" },
        h("div", { class: "tarjeta" },
          h("div", { class: "fila", style: { flexWrap: "wrap" } },
            h("div", { style: { flex: "1 1 260px" } }, titulo, sub),
            h("div", { class: "fila", style: { flex: "0 0 auto", gap: "6px", flexWrap: "wrap" } }, btnCuentas, cajaFinal, btnQuitar, btnRetirar, btnRestaurar, btnRechazar, btnAprobar))),
        h("div", { class: "kpis" }, kCap.el, kRango.el, kVenta.el, kPart.el, kMora.el),
        h("div", { class: "tarjeta" },
          h("div", { class: "fila", style: { marginBottom: "6px" } },
            h("b", { style: { flex: "0 0 auto" } }, "Partidas"), lblQuitar),
          avisoCrm,
          avisoDup,
          h("p", { class: "nota", style: { margin: "0 0 6px" } },
            "Marca las partidas que NO deben venderse y da clic en Quitar marcadas: regresan a Disponible."),
          tDet.el))));

    async function cargar() {
      const { data, error } = await ctx.sb.from("propuestas").select("*")
        .eq("estatus", "EN REVISIÓN").order("fecha", { ascending: true });
      if (error) { toast(error.message, "mal"); return; }
      propuestas = data.map((p) => ({ ...p, capital: Number(p.capital) }));
      tLista.setFilas(propuestas);
      btnDescargarPending.disabled = propuestas.length === 0;
      lblPend.textContent = `${numero(propuestas.length)} pendientes`;
      if (actual) {
        const sigue = propuestas.find((p) => p.id_propuesta === actual.id_propuesta);
        if (sigue) await abrir(sigue); else limpiar();
      } else if (propuestas.length) await abrir(propuestas[0]);
      else limpiar();
    }

    function limpiar() {
      actual = null; quitar.clear(); tDet.setFilas([]); avisoDup.hidden = true; avisoCrm.hidden = true;
      crm = { bloqueo: null, filas: [] }; crmPor = new Map();
      titulo.textContent = "Selecciona una propuesta"; sub.textContent = "";
      [kCap, kRango, kVenta, kPart, kMora].forEach((k) => k.set("—"));
      [btnQuitar, btnRetirar, btnRechazar, btnAprobar, btnCuentas].forEach((b) => (b.disabled = true));
      cajaFinal.replaceChildren();
      tLista.redibujar(); pintarQuitar();
    }

    async function abrir(p) {
      if (actual?.id_propuesta !== p.id_propuesta) quitar.clear();
      actual = p; tLista.redibujar();
      titulo.textContent = `${p.id_propuesta} · ${p.tipo_venta || ""}`;
      sub.textContent = `Comprador: ${p.comprador || "sin capturar"} · vendedor ${p.usuario} · ${fecha(p.fecha)}` +
        (p.partidas_quitadas ? ` · ${p.partidas_quitadas} partidas quitadas (capital original ${dinero(p.capital_original)})` : "");
      let partidas;
      try { partidas = await ctx.rpc("partidas_propuesta", { p_id: p.id_propuesta }); }
      catch (e) { toast(e.message, "mal"); return; }
      partidas = partidas.map((f) => ({ ...f, capital: Number(f.capital), dias: f.dias === null ? null : Number(f.dias), integrantes: Number(f.integrantes) }));
      yaVendidas = new Map();
      try {
        for (const d of (await ctx.rpc("propuesta_ya_vendidas", { p_id: p.id_propuesta })) || []) yaVendidas.set(`${d.tipo}|${d.clave}`, d.ventas || []);
      } catch { /* sin aviso si falla */ }
      // grupos completos o con integrantes liquidados / cerrados
      const grupos = partidas.filter((f) => f.tipo === "Grupal").map((f) => f.clave);
      if (grupos.length) {
        try {
          const info = new Map();
          for (const d of (await ctx.rpc("grupos_detalle", { p_grupos: grupos })) || []) {
            const g = info.get(d.vgroupid) || { noVend: 0, sin: Number(d.sin_registro) || 0, integ: Number(d.integrantes_grupo) || 0 };
            if (!d.vendible) g.noVend++;
            info.set(d.vgroupid, g);
          }
          for (const f of partidas) {
            const g = f.tipo === "Grupal" && info.get(f.clave);
            if (g) { f.noVendibles = g.noVend + g.sin; f.integrantesGrupo = g.integ || f.integrantes + f.noVendibles; }
          }
        } catch { /* sin desglose si falla */ }
      }
      await cargarCrm(p, partidas);
      tDet.setFilas(partidas);
      if (yaVendidas.size) {
        avisoDup.replaceChildren(h("b", {}, `⚠ ${yaVendidas.size} partidas ya están vendidas en otra venta. `),
          "Cada venta debe llevar créditos y grupos distintos. ",
          h("button", {
            class: "btn btn-secundario btn-chico", onclick: () => {
              partidas.forEach((f) => { if (yaVendidas.has(`${f.tipo}|${f.clave}`)) quitar.add(`${f.tipo}|${f.clave}`); });
              tDet.redibujar(); pintarQuitar();
            }
          }, "Marcarlas para quitar"));
        avisoDup.hidden = false;
      } else avisoDup.hidden = true;

      const cap = Number(p.capital), obj = Number(p.capital_objetivo);
      const min = Math.max(0, obj - 1000), max = obj + 2000, enRango = cap >= min && cap <= max;
      kCap.set(dinero(cap), `Objetivo ${dinero(obj)}`, enRango ? "bien" : "alerta");
      kRango.set(enRango ? "En rango" : "Fuera de rango", `${dinero(min)} a ${dinero(max)}`, enRango ? "bien" : "alerta");
      kVenta.set(dinero(p.valor_venta), `${p.centavos} centavos por peso`);
      kPart.set(numero(partidas.length), `${numero(partidas.reduce((s, f) => s + f.integrantes, 0))} créditos`);
      kMora.set(dias(p.dias_mora));
      btnRechazar.disabled = btnAprobar.disabled = btnCuentas.disabled = false;
      cajaFinal.replaceChildren(botonPropuestaFinal(ctx, p, () => cargar()));
      pintarQuitar();
      pintarCrm();
      // respuesta completa con cuentas no vendibles: se pregunta una vez por propuesta
      if (sinDecidirCrm().length && !resumenCrm(crm.filas).pendientes && !crmPreguntada.has(p.id_propuesta)) {
        crmPreguntada.add(p.id_propuesta);
        resolverCrm();
      }
    }

    // ---- CRM (sólo cuentas JyP; los grupos siguen el proceso manual) ----
    async function cargarCrm(p, partidas) {
      crm = { bloqueo: null, filas: [] }; crmPor = new Map();
      if (partidas.some((f) => f.tipo === "JyP")) {
        try { crm = (await ctx.rpc("crm_estado", { p_id: p.id_propuesta })) || crm; } catch { /* sin CRM: proceso manual */ }
      }
      crm.filas = crm.filas || [];
      for (const c of crm.filas) crmPor.set(c.vreference, c);
      // las no vendibles sin decidir quedan marcadas para quitar
      for (const c of crm.filas) {
        if (c.estado === "NO_LIBERABLE" && c.pendiente_nuevo && partidas.some((f) => f.tipo === "JyP" && f.clave === c.vreference)) {
          quitar.add(`JyP|${c.vreference}`);
        }
      }
    }

    function celdaCrm(f) {
      const c = f.tipo === "JyP" ? crmPor.get(f.clave) : null;
      if (!c) return "";
      const [txt, clase] = c.estado === "LIBERABLE" ? ["✔ Liberable", ""]
        : c.estado === "NO_LIBERABLE" ? ["✖ No vendible", "rev-dup"]
        : c.estado === "VENCIDA" ? ["⌛ Sin respuesta", ""] : ["⏳ Esperando", ""];
      return h("span", { class: clase, title: [c.responsable, c.comentario].filter(Boolean).join(" · ") }, txt);
    }

    function sinDecidirCrm() {
      return crm.filas.filter((c) => c.estado === "NO_LIBERABLE" && c.pendiente_nuevo
        && tDet.filas.some((f) => f.tipo === "JyP" && f.clave === c.vreference));
    }

    // Aprobar queda bloqueado según el servidor (crm.bloqueo); aquí sólo se refleja y se explica.
    function pintarCrm() {
      const r = resumenCrm(crm.filas), sin = sinDecidirCrm();
      btnAprobar.disabled = Boolean(crm.bloqueo);
      btnAprobar.title = crm.bloqueo || "";
      const hijos = [];
      if (r.pendientes) {
        hijos.push(h("b", {}, `⏳ Esperando al CRM: ${numero(r.pendientes)} cuentas JyP. `),
          `Plazo hasta ${fecha(r.vence)}; Aprobar se habilita al recibir la respuesta o al vencer el plazo.`);
      } else if (sin.length) {
        hijos.push(h("b", {}, `El CRM marcó ${numero(sin.length)} cuentas JyP como no vendibles. `),
          h("button", { class: "btn btn-secundario btn-chico", onclick: () => resolverCrm() }, "Revisar respuesta"));
      } else if (r.vencidas) {
        hijos.push(h("b", {}, `⌛ El CRM no respondió ${numero(r.vencidas)} cuentas JyP en el plazo. `),
          "Puedes aprobar con el proceso manual.");
      }
      avisoCrm.replaceChildren(...hijos);
      avisoCrm.hidden = hijos.length === 0;
    }

    async function resolverCrm() {
      const p = actual, sin = sinDecidirCrm();
      if (!p || !sin.length) return;
      const refs = sin.map((c) => c.vreference);
      const capital = tDet.filas.filter((f) => f.tipo === "JyP" && refs.includes(f.clave)).reduce((s, f) => s + f.capital, 0);
      const r = resumenCrm(crm.filas);
      const cuerpo = h("div", {},
        h("p", {}, `El CRM marcó ${numero(sin.length)} cuentas JyP como NO vendibles (${dinero(capital)} de capital).`),
        ...(r.vencidas ? [h("p", { class: "nota" }, `${numero(r.vencidas)} cuentas no tuvieron respuesta del CRM.`)] : []),
        h("ul", {}, ...sin.slice(0, 15).map((c) => h("li", {},
          `${c.vreference}${c.responsable ? ` · ${c.responsable}` : ""}${c.comentario ? `: ${c.comentario}` : ""}`))),
        ...(sin.length > 15 ? [h("p", { class: "nota" }, `… y ${sin.length - 15} más (están marcadas en la tabla).`)] : []),
        h("p", { class: "nota" }, "Confirmar quita esas cuentas de la propuesta y regresan a Disponible. " +
          "Manual las deja marcadas para que tú decidas cuáles quitar."));
      const modo = await abrirDialogo("Respuesta del CRM", cuerpo, [
        { texto: "Decidir después", valor: null },
        { texto: "Hacerlo manual", valor: "MANUAL" },
        { texto: "✔ Confirmar y quitar", clase: "btn-marca", valor: "CONFIRMAR" },
      ]);
      if (!modo) return;
      try {
        const res = await ctx.rpc("crm_resolver", { p_id: p.id_propuesta, p_modo: modo });
        toast(modo === "CONFIRMAR" ? `Se quitaron ${res.quitadas} cuentas marcadas por el CRM.`
          : "Proceso manual: quita las cuentas marcadas que decidas.", "bien", 6000);
      } catch (e) { toast(e.message, "mal", 8000); return; }
      if (modo === "CONFIRMAR") refs.forEach((x) => quitar.delete(`JyP|${x}`));
      await cargar();
      if (modo === "MANUAL") {
        refs.forEach((x) => { if (tDet.filas.some((f) => f.tipo === "JyP" && f.clave === x)) quitar.add(`JyP|${x}`); });
        tDet.redibujar(); pintarQuitar();
      }
    }

    function pintarQuitar() {
      const marcadas = tDet.filas.filter((f) => quitar.has(`${f.tipo}|${f.clave}`));
      btnQuitar.disabled = !actual || marcadas.length === 0;
      btnRetirar.disabled = !actual || marcadas.length === 0;
      lblQuitar.textContent = marcadas.length
        ? `${marcadas.length} marcadas para quitar · ${dinero(marcadas.reduce((s, f) => s + f.capital, 0))}` : "";
      lblQuitar.style.color = marcadas.length ? "var(--rojo)" : "";
    }

    async function quitarSel() {
      const marcadas = tDet.filas.filter((f) => quitar.has(`${f.tipo}|${f.clave}`));
      if (!marcadas.length) return;
      if (!(await confirmar("Quitar partidas",
        `Se quitarán ${marcadas.length} partidas de ${actual.id_propuesta} y regresarán a Disponible.\n` +
        `Capital que sale: ${dinero(marcadas.reduce((s, f) => s + f.capital, 0))}`, "Quitar"))) return;
      try {
        const r = await ctx.rpc("quitar_partidas", {
          p_id: actual.id_propuesta,
          p_refs: marcadas.filter((f) => f.tipo === "JyP").map((f) => f.clave),
          p_grupos: marcadas.filter((f) => f.tipo === "Grupal").map((f) => f.clave),
        });
        toast(`Se quitaron ${r.quitadas} partidas. Nuevo capital: ${dinero(r.capital)}.`, "bien");
        quitar.clear();
      } catch (e) { toast(e.message, "mal", 8000); }
      await cargar();
    }

    function abrirDialogo(tituloDlg, cuerpo, botones, { ancho = false } = {}) {
      return new Promise((resolve) => {
        const cerrar = (v) => { velo.remove(); resolve(v); };
        const pie = h("footer", { class: "rev-modal-pie" }, ...botones.map((b) =>
          h("button", {
            class: `btn ${b.clase || "btn-secundario"}`,
            disabled: Boolean(b.disabled),
            onclick: () => {
              const val = typeof b.valor === "function" ? b.valor() : b.valor;
              if (val !== undefined) cerrar(val);
            },
          }, b.texto)));
        const velo = h("div", { class: "velo" },
          h("div", { class: `ventana${ancho ? " rev-modal-ancho" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": tituloDlg },
            h("header", {}, tituloDlg),
            h("div", { class: "cuerpo" }, cuerpo),
            pie));
        velo.addEventListener("keydown", (e) => { if (e.key === "Escape") cerrar(null); });
        document.body.append(velo);
        (velo.querySelector("input,select,textarea") || pie.querySelector("button:not(:disabled)") || pie.lastChild)?.focus();
      });
    }

    async function elegirRestitucionManual(candidatos, capitalRetirado) {
      const seleccion = new Set();
      const inFiltro = h("input", { class: "campo", placeholder: "🔎 Filtrar por clave, cartera, estado o municipio…" });
      const resumen = h("p", { class: "nota", style: { margin: "8px 0 0" } }, "Selecciona uno o más créditos o grupos (0 seleccionados).");
      let tMan;
      const actualizarResumen = () => {
        const elegidos = candidatos.filter((c) => seleccion.has(`${c.tipo}|${c.clave}`));
        const total = elegidos.reduce((s, c) => s + c.capital, 0);
        const dif = total - capitalRetirado;
        const enMargen = Math.abs(dif) <= MARGEN_RESTITUCION;
        resumen.textContent = `${elegidos.length} seleccionados · Capital: ${dinero(total)} · Diferencia: ${dif > 0 ? "+" : ""}${dinero(dif)}${elegidos.length ? (enMargen ? " (dentro del margen)" : ` (fuera de ±${dinero(MARGEN_RESTITUCION)})`) : ""}`;
        resumen.style.color = elegidos.length && !enMargen ? "var(--rojo)" : "";
      };
      tMan = tabla([
        { clave: "tipo", titulo: "Cartera" },
        { clave: "clave", titulo: "Grupo / vReference" },
        { clave: "integrantes", titulo: "Créd.", num: true },
        { clave: "estado", titulo: "Estado" },
        { clave: "municipio", titulo: "Municipio", formato: (v, f) => `${v || ""}${f.municipio_coincide ? " ★" : ""}` },
        { clave: "capital", titulo: "Capital", num: true, formato: (v) => dinero(v) },
      ], {
        seleccion,
        idFila: (c) => `${c.tipo}|${c.clave}`,
        alCambiar: actualizarResumen,
        vacio: "Sin candidatos disponibles",
      });
      const filtrar = () => {
        const q = inFiltro.value.trim().toLowerCase();
        tMan.setFilas(!q ? candidatos : candidatos.filter((c) =>
          [c.tipo, c.clave, c.estado, c.municipio].some((x) => String(x || "").toLowerCase().includes(q))));
      };
      inFiltro.addEventListener("input", filtrar);
      filtrar();

      const cuerpo = h("div", { class: "rev-manual-tabla" },
        h("p", { class: "nota", style: { margin: "0 0 8px" } },
          `Marca uno o más créditos/grupos del mismo estado (★ mismo municipio). El total debe quedar dentro de ±${dinero(MARGEN_RESTITUCION)} de ${dinero(capitalRetirado)}.`),
        inFiltro,
        resumen,
        tMan.el);
      const ok = await abrirDialogo("Restitución manual", cuerpo, [
        { texto: "Cancelar", valor: false },
        { texto: "Retirar y sustituir", clase: "btn-marca", valor: () => true },
      ], { ancho: true });
      if (!ok) return null;
      return candidatos.filter((c) => seleccion.has(`${c.tipo}|${c.clave}`));
    }

    async function retirarSel() {
      const propuesta = actual;
      const marcadas = tDet.filas.filter((f) => quitar.has(`${f.tipo}|${f.clave}`));
      if (!propuesta || !marcadas.length) return;
      const capitalRetirado = marcadas.reduce((s, f) => s + Number(f.capital || 0), 0);
      const motivo = h("select", { class: "campo", style: { width: "100%", marginTop: "8px" } },
        h("option", { value: "promesa", selected: true }, "Promesa de pago"),
        h("option", { value: "pago" }, "Con pagos"));
      const confirmarRetiro = h("div", {},
        h("p", {}, `Se retirarán ${marcadas.length} partidas de ${propuesta.id_propuesta}. No volverán a estar disponibles en la base mensual.`),
        h("label", {}, "Clasificación permanente: ", motivo),
        h("p", { class: "nota" }, `Capital a restituir: ${dinero(capitalRetirado)}; margen permitido: ±${dinero(MARGEN_RESTITUCION)}. Primero se buscará en el mismo municipio y estado.`));
      if (!(await confirmar("Retirar de la base", confirmarRetiro, "Continuar"))) return;

      const p_refs = marcadas.filter((f) => f.tipo === "JyP").map((f) => f.clave);
      const p_grupos = marcadas.filter((f) => f.tipo === "Grupal").map((f) => f.clave);
      let candidatos;
      try {
        const respuesta = await ctx.rpc("revision_restitucion_candidatos", {
          p_id: propuesta.id_propuesta, p_refs, p_grupos,
        });
        if (!Array.isArray(respuesta)) throw new Error("La consulta de candidatos devolvió una respuesta inválida.");
        candidatos = respuesta.map((c) => ({ ...c, capital: Number(c.capital), integrantes: Number(c.integrantes || 0) }));
      } catch (e) { toast(e.message, "mal", 8000); return; }

      const reposicionAuto = sugerirReposicionAutomatica(candidatos, capitalRetirado);
      const totalAuto = reposicionAuto ? reposicionAuto.reduce((s, c) => s + c.capital, 0) : 0;
      const difAuto = totalAuto - capitalRetirado;
      const cuerpoMenu = h("div", {},
        h("p", { style: { marginTop: 0 } },
          `Propuesta ${propuesta.id_propuesta} · ${marcadas.length} partidas · Capital retirado: ${dinero(capitalRetirado)}`),
        reposicionAuto
          ? h("div", { class: "rev-auto-caja" },
              h("b", {}, "Sugerencia para restitución automática:"),
              h("ul", {}, ...reposicionAuto.map((c) => h("li", {}, `${c.tipo} ${c.clave} · ${c.estado} / ${c.municipio} · ${dinero(c.capital)}`))),
              h("div", { class: "nota" }, `Total: ${dinero(totalAuto)} (diferencia: ${difAuto > 0 ? "+" : ""}${dinero(difAuto)})`))
          : h("p", { class: "nota" }, candidatos.length
              ? `No se encontró una restitución automática dentro de ±${dinero(MARGEN_RESTITUCION)}. Puedes elegir restitución manual o retirar sin sustitución.`
              : "No hay créditos ni grupos disponibles en el mismo estado. Puedes retirar sin sustitución."));

      const accion = await abrirDialogo("Retirar de la base", cuerpoMenu, [
        { texto: "Cancelar", valor: "cancelar" },
        { texto: "Retirar sin sustitución", clase: "btn-secundario", valor: "sin_sustitucion" },
        { texto: "Restitución manual", clase: "btn-primario", disabled: !candidatos.length, valor: "manual" },
        { texto: "Restitución automática", clase: "btn-marca", disabled: !reposicionAuto, valor: "auto" },
      ]);
      if (!accion || accion === "cancelar") return;

      let reposicion = [];
      if (accion === "auto") {
        reposicion = reposicionAuto;
      } else if (accion === "manual") {
        reposicion = await elegirRestitucionManual(candidatos, capitalRetirado);
        if (!reposicion) return;
        if (!reposicion.length) { toast("Selecciona al menos un crédito o grupo, o elige Retirar sin sustitución.", "mal"); return; }
      } else if (accion === "sin_sustitucion") {
        if (!(await confirmar("Retirar sin sustitución",
          `Se retirarán ${marcadas.length} partidas de ${propuesta.id_propuesta} sin reemplazar el capital (${dinero(capitalRetirado)}). ¿Continuar?`,
          "Retirar sin sustitución"))) return;
        reposicion = [];
      }

      if (actual?.id_propuesta !== propuesta.id_propuesta) { toast("La propuesta seleccionada cambió; vuelve a intentar el retiro.", "mal"); return; }
      const capitalReemplazo = reposicion.reduce((s, c) => s + c.capital, 0);
      if (reposicion.length && Math.abs(capitalReemplazo - capitalRetirado) > MARGEN_RESTITUCION) {
        toast(`El capital manual (${dinero(capitalReemplazo)}) debe quedar dentro de ±${dinero(MARGEN_RESTITUCION)} del capital retirado.`, "mal", 8000);
        return;
      }
      btnRetirar.disabled = true;
      try {
        const r = await ctx.rpc("revision_retirar_partidas", {
          p_id: propuesta.id_propuesta,
          p_refs,
          p_grupos,
          p_motivo: motivo.value,
          p_reemplazo_refs: reposicion.filter((c) => c.tipo === "JyP").map((c) => c.clave),
          p_reemplazo_grupos: reposicion.filter((c) => c.tipo === "Grupal").map((c) => c.clave),
        });
        toast(`Retiradas ${r.retiradas} partidas; ${r.reemplazos} reemplazos. Nuevo capital: ${dinero(r.capital)}.`, "bien");
        quitar.clear();
      } catch (e) { toast(e.message, "mal", 8000); }
      await cargar();
    }

    async function revisar(aprobar) {
      if (!actual) return;
      let comentario = "";
      if (aprobar) {
        if (!(await confirmar("Aprobar propuesta",
          `${actual.id_propuesta}\nCapital: ${dinero(actual.capital)}\nValor de venta: ${dinero(actual.valor_venta)}\n\n` +
          "Pasa a Control documental para validar que los créditos tengan expediente; al aprobar ellos, le cae al auxiliar de venta.", "Aprobar"))) return;
        comentario = await pedirTexto("Comentario", "Comentario para el vendedor y Control documental (opcional):");
        if (comentario === null) return;
      } else {
        comentario = await pedirTexto("Rechazar propuesta",
          `Motivo del rechazo de ${actual.id_propuesta}.\nTodas sus partidas regresarán a Disponible.`);
        if (comentario === null) return;
        if (!comentario.trim()) { toast("Escribe el motivo del rechazo.", "mal"); return; }
      }
      try {
        await ctx.rpc("revisar_propuesta", { p_id: actual.id_propuesta, p_aprobar: aprobar, p_comentario: comentario });
        toast(aprobar ? `${actual.id_propuesta} aprobada: pasa a Control documental para validar expedientes.` : `${actual.id_propuesta} rechazada.`, "bien", 6000);
        actual = null;
      } catch (e) { toast(e.message, "mal", 8000); }
      ctx.refrescarAvisos();
      await cargar();
    }

    await cargar();
  },
};
