// ============================================================
// MÓDULO: Restaurar y disponibilidad (sólo super usuario: admin)
// Reparar cambios accidentales: editar disponibilidad, desbloquear
// créditos/grupos retirados, ajustar propuestas y revertir restituciones.
// ============================================================
export default {
  id: "restaurar",
  titulo: "Restaurar",
  icono: "🛠",
  roles: ["admin"],

  async montar(cont, ctx) {
    const { h, tabla, dinero, numero, fecha, toast, confirmar, pedirTexto, cargarCSS } = ctx.ui;
    if (ctx.perfil?.rol !== "admin") {
      cont.append(h("div", { class: "tarjeta" }, "Acceso exclusivo para administradores (super usuario)."));
      return;
    }
    cargarCSS(new URL("./restaurar.css", import.meta.url).href);

    // ---- 1. Buscador de cartera y edición de disponibilidad ----
    const inBuscar = h("input", {
      class: "campo",
      placeholder: "vReference o vGroupId (uno o varios separados por coma o espacio)",
      onkeydown: (e) => { if (e.key === "Enter") buscarCartera(); },
    });
    const btnBuscar = h("button", { class: "btn btn-primario", onclick: () => buscarCartera() }, "🔎 Buscar");
    const tCartera = tabla([
      { clave: "tipo", titulo: "Cartera" },
      { clave: "clave", titulo: "Clave" },
      { clave: "estado", titulo: "Estado" },
      { clave: "municipio", titulo: "Municipio" },
      { clave: "capital", titulo: "Capital", num: true, formato: (v) => dinero(v) },
      { clave: "estatus_base", titulo: "Estatus base" },
      { clave: "disponible", titulo: "Disponible", formato: (v) => (v ? "✅ Sí" : "⛔ No") },
      { clave: "apartado_en", titulo: "Apartado en" },
      { clave: "motivos", titulo: "Bloqueo / Exclusión", formato: (_, f) => [f.bloqueo, f.exclusion].filter(Boolean).join(" · ") },
      {
        clave: "accion", titulo: "Acción", formato: (_, f) => {
          const necesitaDesbloqueo = !f.disponible || Boolean(f.bloqueo) || Boolean(f.exclusion);
          if (necesitaDesbloqueo) {
            return h("button", { class: "btn btn-marca btn-chico", onclick: () => cambiarDisp(f.tipo, f.clave, true) }, "✔ Regresar a Disponible");
          }
          if (f.apartado_en) return h("span", { class: "nota" }, "Apartado");
          return h("button", { class: "btn btn-secundario btn-chico", onclick: () => cambiarDisp(f.tipo, f.clave, false) }, "⛔ Marcar No disponible");
        },
      },
    ], { idFila: (f) => `${f.tipo}|${f.clave}`, vacio: "Busca una vReference o grupo para ver y editar su disponibilidad." });

    // ---- 2. Reparar propuesta EN REVISIÓN / APROBADA ----
    const selProp = h("select", { class: "campo", onchange: () => cargarPartidasProp() });
    const inAddTipo = h("select", { class: "campo", style: { flex: "0 0 110px" } },
      h("option", { value: "JyP" }, "JyP"),
      h("option", { value: "Grupal" }, "Grupal"));
    const inAddClave = h("input", { class: "campo", placeholder: "vReference o vGroupId a reincorporar" });
    const btnAddProp = h("button", { class: "btn btn-primario", onclick: () => repararProp("agregar") }, "➕ Desbloquear y agregar");
    const lblPropInfo = h("span", { class: "nota" });
    let propActual = null;
    const tProp = tabla([
      { clave: "tipo", titulo: "Cartera" },
      { clave: "clave", titulo: "Clave" },
      { clave: "integrantes", titulo: "Créd.", num: true },
      { clave: "capital", titulo: "Capital", num: true, formato: (v) => dinero(v) },
      {
        clave: "quitar", titulo: "Acción", formato: (_, f) =>
          h("button", { class: "btn btn-secundario btn-chico", onclick: () => repararProp("quitar", f.tipo, f.clave) }, "✂ Quitar y liberar"),
      },
    ], { idFila: (f) => `${f.tipo}|${f.clave}`, vacio: "Elige una propuesta EN REVISIÓN o APROBADA." });

    // ---- 3. Bloqueos y restituciones recientes ----
    const tRetiros = tabla([
      { clave: "tipo", titulo: "Cartera" },
      { clave: "clave", titulo: "Clave" },
      { clave: "origen", titulo: "Origen" },
      { clave: "detalle", titulo: "Detalle" },
      { clave: "cargado_por", titulo: "Usuario" },
      { clave: "fecha", titulo: "Fecha" },
      { clave: "disponible", titulo: "Disp.", formato: (v) => (v ? "✅" : "⛔") },
      {
        clave: "desbloquear", titulo: "", formato: (_, f) =>
          h("button", { class: "btn btn-marca btn-chico", onclick: () => cambiarDisp(f.tipo, f.clave, true) }, "🔓 Desbloquear"),
      },
    ], { idFila: (f) => `${f.vreference}|${f.origen}`, vacio: "Sin retiros ni exclusiones recientes." });

    const tRest = tabla([
      { clave: "id_restitucion", titulo: "Folio" },
      { clave: "fecha", titulo: "Fecha", formato: (v) => fecha(v) },
      { clave: "usuario", titulo: "Usuario" },
      { clave: "clave_original", titulo: "Original" },
      { clave: "clave_reemplazo", titulo: "Reemplazo" },
      { clave: "id_propuesta_reemplazo", titulo: "Propuesta" },
      { clave: "estatus_propuesta", titulo: "Estatus" },
      {
        clave: "revertir", titulo: "", formato: (_, f) =>
          h("button", { class: "btn btn-secundario btn-chico", onclick: () => revertirRest(f) }, "↩ Revertir"),
      },
    ], { idFila: (f) => f.id_restitucion, vacio: "Sin restituciones registradas." });

    cont.append(h("div", { class: "rst-adm" },
      h("div", { class: "tarjeta" },
        h("div", { class: "fila", style: { marginBottom: "8px" } },
          h("h3", { style: { margin: 0 } }, "🛠 Disponibilidad y desbloqueo de cartera"),
          h("span", { class: "nota" }, "Sólo super usuario (admin)")),
        h("div", { class: "fila", style: { marginBottom: "8px" } },
          inBuscar, h("span", { style: { flex: "0 0 auto" } }, btnBuscar)),
        tCartera.el),
      h("div", { class: "tarjeta" },
        h("div", { class: "fila", style: { marginBottom: "8px", flexWrap: "wrap" } },
          h("h3", { style: { margin: 0 } }, "📋 Reparar propuesta (quitar reemplazos o reincorporar partidas)"),
          lblPropInfo,
          h("button", { class: "btn btn-secundario btn-chico", style: { flex: "0 0 auto" }, onclick: () => cargarTodo() }, "⟳")),
        h("div", { class: "fila", style: { marginBottom: "8px", flexWrap: "wrap" } },
          selProp, inAddTipo, inAddClave, h("span", { style: { flex: "0 0 auto" } }, btnAddProp)),
        tProp.el),
      h("div", { class: "rst-adm-grid" },
        h("div", { class: "tarjeta" },
          h("h3", { style: { marginTop: 0 } }, "⛔ Retirados desde Revisión y exclusiones"),
          tRetiros.el),
        h("div", { class: "tarjeta" },
          h("h3", { style: { marginTop: 0 } }, "🔁 Restituciones recientes"),
          tRest.el))));

    async function buscarCartera() {
      const txt = inBuscar.value.trim();
      if (!txt) { inBuscar.focus(); return; }
      btnBuscar.disabled = true;
      try {
        const filas = await ctx.rpc("admin_buscar_cartera_estado", { p_texto: txt });
        tCartera.setFilas((filas || []).map((f) => ({ ...f, capital: Number(f.capital || 0) })));
        if (!filas?.length) toast("Sin coincidencias en la cartera actual.", "advertencia");
      } catch (e) { toast(e.message, "mal", 7000); }
      btnBuscar.disabled = false;
    }

    async function cambiarDisp(tipo, clave, disponible) {
      let motivo = null;
      if (disponible) {
        if (!(await confirmar("Regresar a Disponible",
          `${tipo} ${clave} quedará Disponible para venta y se eliminarán sus bloqueos/exclusiones. ¿Continuar?`,
          "Regresar a Disponible"))) return;
      } else {
        motivo = await pedirTexto("Marcar como No disponible",
          `Motivo para retirar ${tipo} ${clave} de la cartera vendible:`, "No disponible (admin)");
        if (motivo === null) return;
      }
      try {
        await ctx.rpc("admin_cambiar_disponibilidad", {
          p_tipo: tipo, p_clave: clave, p_disponible: disponible, p_motivo: motivo,
        });
        toast(`${tipo} ${clave} actualizado a ${disponible ? "Disponible" : "No disponible"}.`, "bien");
        await cargarBloqueos();
        if (inBuscar.value.trim()) await buscarCartera();
      } catch (e) { toast(e.message, "mal", 8000); }
    }

    async function cargarPropuestas() {
      const { data, error } = await ctx.sb.from("propuestas")
        .select("id_propuesta, estatus, usuario, comprador, capital")
        .in("estatus", ["EN REVISIÓN", "APROBADA"])
        .order("fecha", { ascending: false })
        .limit(100);
      if (error) { toast(error.message, "mal"); return; }
      const prev = selProp.value;
      selProp.replaceChildren(
        h("option", { value: "" }, "— Selecciona una propuesta —"),
        ...(data || []).map((p) => h("option", { value: p.id_propuesta },
          `${p.id_propuesta} · ${p.estatus} · ${p.usuario} · ${dinero(p.capital)}`)));
      if (prev && data?.some((p) => p.id_propuesta === prev)) selProp.value = prev;
    }

    async function cargarPartidasProp() {
      const id = selProp.value;
      propActual = id || null;
      if (!id) { tProp.setFilas([]); lblPropInfo.textContent = ""; return; }
      try {
        const filas = await ctx.rpc("partidas_propuesta", { p_id: id });
        const lista = (filas || []).map((f) => ({ ...f, capital: Number(f.capital || 0), integrantes: Number(f.integrantes || 0) }));
        tProp.setFilas(lista);
        lblPropInfo.textContent = `${numero(lista.length)} partidas · ${dinero(lista.reduce((s, f) => s + f.capital, 0))}`;
      } catch (e) { toast(e.message, "mal", 7000); }
    }

    async function repararProp(accion, tipo = inAddTipo.value, clave = inAddClave.value.trim()) {
      if (!propActual) { toast("Selecciona primero una propuesta.", "mal"); return; }
      if (!clave) { inAddClave.focus(); return; }
      const msg = accion === "quitar"
        ? `Se quitará ${tipo} ${clave} de ${propActual} y quedará Disponible para venta.`
        : `Se desbloqueará ${tipo} ${clave} y se agregará a ${propActual}.`;
      if (!(await confirmar(accion === "quitar" ? "Quitar partida" : "Reincorporar partida", msg, "Aplicar"))) return;
      try {
        const r = await ctx.rpc("admin_reparar_propuesta", {
          p_id: propActual, p_accion: accion, p_tipo: tipo, p_clave: clave,
        });
        toast(`Propuesta ${r.id_propuesta} actualizada. Nuevo capital: ${dinero(r.capital)}.`, "bien");
        if (accion === "agregar") inAddClave.value = "";
        await Promise.all([cargarPropuestas(), cargarPartidasProp(), cargarBloqueos()]);
        if (inBuscar.value.trim()) await buscarCartera();
      } catch (e) { toast(e.message, "mal", 8000); }
    }

    async function cargarBloqueos() {
      try {
        const res = await ctx.rpc("admin_listar_bloqueos");
        tRetiros.setFilas(res?.retiros || []);
        tRest.setFilas(res?.restituciones || []);
      } catch (e) { toast(e.message, "mal", 7000); }
    }

    async function revertirRest(f) {
      if (!(await confirmar("Revertir restitución",
        `Se desbloqueará ${f.clave_original} (${f.id_restitucion}).` +
        (f.estatus_propuesta === "EN REVISIÓN" || f.estatus_propuesta === "APROBADA"
          ? `\nTambién se retirará el reemplazo ${f.clave_reemplazo} de ${f.id_propuesta_reemplazo}.`
          : "\nLa propuesta ya avanzó; sólo se desbloqueará el crédito/grupo original."),
        "Revertir"))) return;
      try {
        const r = await ctx.rpc("admin_revertir_restitucion", { p_id_restitucion: f.id_restitucion });
        toast(`Restitución ${r.id_restitucion} revertida (${r.original_desbloqueado} desbloqueado).`, "bien");
        await cargarTodo();
        if (inBuscar.value.trim()) await buscarCartera();
      } catch (e) { toast(e.message, "mal", 8000); }
    }

    async function cargarTodo() {
      await Promise.all([cargarPropuestas(), cargarBloqueos()]);
      if (selProp.value) await cargarPartidasProp();
    }

    await cargarTodo();
    const qs = new URLSearchParams((location.hash.split("?")[1]) || "");
    const propUrl = qs.get("propuesta");
    if (propUrl && [...selProp.options].some((o) => o.value === propUrl)) {
      selProp.value = propUrl;
      await cargarPartidasProp();
    }
  },
};
