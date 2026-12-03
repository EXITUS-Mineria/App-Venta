// ============================================================
// MÓDULO: Bases cargadas y exclusiones (sólo administradores)
//  🗂️ Bases: las sube Control documental en su módulo (› Subir bases); también cargar_supabase.py.
//  🚫 Exclusiones: gestiones SIGE (promesas de pago), pagos y lista negra. Los créditos excluidos
//     dejan de estar disponibles; se vuelven a aplicar solos cada vez que se carga la base.
// ============================================================
import { leerCSV } from "../venta/propuesta_final.js";
import { extraerExclusiones, leerTabla } from "./exclusiones.js";

const ORIGENES = [
  { k: "promesa", titulo: "🤝 Promesas de pago (gestiones SIGE)", sw: "excluir_promesas", dias: "dias_promesa",
    ayuda: "Archivo de gestiones de SIGE. Se toman las filas cuyo resultado diga PROMESA / CONVENIO / COMPROMISO (si no hay columna de resultado, todas). Columnas: vReference o Referencia, FechaPromesa o FechaGestión, Resultado." },
  { k: "pago", titulo: "💵 Pagos recientes", sw: "excluir_pagos", dias: "dias_pago",
    ayuda: "Archivo de pagos. Columnas: vReference o Referencia, FechaPago o Fecha, Monto o Importe." },
  { k: "lista_negra", titulo: "⛔ Lista negra", sw: "excluir_lista_negra",
    ayuda: "Lista de vReference que nunca deben ofrecerse. Basta una columna vReference (o la primera columna)." },
  { k: "vendido", titulo: "🧾 Vendidos en ventas anteriores (automático)", sw: "excluir_vendidos", auto: true,
    ayuda: "Todo crédito que ya está en la base de una venta (histórico de ventas) sale de lo disponible; en Grupal sale el grupo completo. Se reaplica solo al cargar ventas al histórico." },
  { k: "pago_md", titulo: "💳 Pagos en MotherDuck (automático)", sw: "pagos_md_activo", auto: true,
    ayuda: "Cada 30 min el servidor lee cobranza_db.lpagos (columna «Ref Pag») con los pagos desde la carga de la base vigente. El crédito pagado sale de lo disponible y de cualquier propuesta apartada o en proceso (salvo ventas Vendidas); se avisa a validadores, administradores y al vendedor." },
];
const PARTE = 4000;

export default {
  id: "cargas",
  titulo: "Bases",
  icono: "🗂️",
  roles: ["admin"],

  async montar(cont, ctx) {
    const { h, tabla, numero, fecha, toast, confirmar, descargarCSV } = ctx.ui;
    const t = tabla([
      { clave: "cartera", titulo: "Cartera" },
      { clave: "archivo", titulo: "Archivo" },
      { clave: "filas", titulo: "Filas", num: true, formato: (v) => numero(v) },
      { clave: "usuario", titulo: "Cargó" },
      { clave: "cargado", titulo: "Fecha", formato: (v) => fecha(v) },
    ], { vacio: "Aún no se han cargado bases" });

    const excl = h("div", { class: "tarjeta" });
    cont.append(h("div", { class: "tarjeta" },
      h("h3", {}, "🗂️ Bases cargadas"),
      h("p", { class: "nota", style: { fontSize: ".85rem" } },
        "Las bases las sube Control documental en su módulo (Control documental › Subir bases). ",
        "Los apartados vigentes se conservan y las exclusiones de abajo se vuelven a aplicar solas."),
      t.el), excl);

    const { data, error } = await ctx.sb.from("cargas").select("cartera, archivo, filas, usuario, cargado").order("cargado", { ascending: false }).limit(50);
    if (error) toast(error.message, "mal");
    t.setFilas(data || []);

    // ================= Exclusiones =================
    async function pintarExclusiones() {
      let resumen = [], config = [];
      try { [resumen, config] = await Promise.all([ctx.rpc("exclusiones_resumen"), ctx.rpc("config_lista")]); }
      catch (e) { excl.replaceChildren(h("div", { class: "nota" }, `Exclusiones: ${e.message}`)); return; }
      const cfg = Object.fromEntries((config || []).map((c) => [c.clave, c.valor]));
      const res = Object.fromEntries((resumen || []).map((r) => [r.origen, r]));
      const guardar = async (clave, valor, aviso) => {
        try { await ctx.rpc("config_guardar", { p_clave: clave, p_valor: valor }); toast(aviso, "bien"); pintarExclusiones(); }
        catch (e) { toast(e.message, "mal", 8000); }
      };
      const bloques = ORIGENES.map((o) => {
        const r = res[o.k] || {};
        const activo = cfg[o.sw] === true;
        const input = h("input", { type: "file", accept: ".csv,.txt,.xlsx,.xls", hidden: true, onchange: () => { if (input.files[0]) cargar(o, input.files[0]); input.value = ""; } });
        const diasInput = o.dias ? h("input", { class: "campo", type: "number", min: 1, max: 365, value: Number(cfg[o.dias] ?? 30), style: { width: "80px" } }) : null;
        return h("div", { class: "excl-bloque", "data-origen": o.k, style: { borderTop: "1px solid var(--borde, #D9DDE3)", padding: "10px 0" } },
          h("div", { class: "fila", style: { justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" } },
            h("b", {}, o.titulo),
            h("label", { class: "fila", style: { gap: "6px", alignItems: "center", flex: "0 0 auto" } },
              h("input", { type: "checkbox", class: "excl-sw", checked: activo,
                onchange: (e) => guardar(o.sw, e.target.checked, e.target.checked ? "Exclusión activada: se quitaron los créditos de la base disponible." : "Exclusión desactivada: los créditos regresaron a la base.") }),
              activo ? "Activa" : "Desactivada")),
          h("div", { class: "nota" }, o.ayuda),
          h("div", { class: "nota" },
            `${numero(r.cargados || 0)} referencias cargadas · ${numero(r.vigentes || 0)} vigentes · fuera de la base: ${numero(r.jyp_fuera || 0)} JyP y ${numero(r.grupos_fuera || 0)} grupos`,
            r.cargado ? ` · último archivo ${r.archivo || ""} (${fecha(r.cargado)}${r.cargado_por ? `, ${r.cargado_por}` : ""})` : ""),
          o.k === "pago_md" ? sincronizacion(cfg.pagos_md_ultima) : null,
          o.auto ? (o.k === "pago_md" ? h("div", { class: "fila", style: { gap: "8px", alignItems: "center", flexWrap: "wrap" } },
            h("button", { class: "btn btn-secundario btn-chico", onclick: () => bajarRetiros() }, "⬇ Retiros por pago (últimos 30 días)")) : null) :
          h("div", { class: "fila", style: { gap: "8px", alignItems: "center", flexWrap: "wrap" } },
            input,
            h("button", { class: "btn btn-secundario btn-chico", onclick: () => input.click() }, "⬆ Cargar archivo (reemplaza el anterior)"),
            diasInput ? h("span", { class: "nota" }, o.k === "pago" ? "Pagos de los últimos" : "Promesa vigente hasta") : null,
            diasInput,
            diasInput ? h("span", { class: "nota" }, o.k === "pago" ? "días" : "días después de su fecha") : null,
            diasInput ? h("button", { class: "btn btn-secundario btn-chico", onclick: () => guardar(o.dias, Number(diasInput.value) || 30, "Días guardados y exclusiones aplicadas.") }, "💾") : null));
      });
      excl.replaceChildren(
        h("h3", {}, "🚫 Exclusiones de la cartera disponible"),
        h("p", { class: "nota", style: { fontSize: ".85rem" } },
          "Los créditos con promesa de pago, pago reciente, pago en MotherDuck o en lista negra dejan de ofrecerse (su estatus pasa a «Promesa de pago», «Pago reciente», «Retirado por pago» o «Lista negra»). ",
          "En Grupal sale el grupo completo si un integrante está excluido. Al desactivar una exclusión o cuando vence, los créditos regresan como Disponibles. ",
          "Los apartados en una propuesta no se tocan, salvo por pago en MotherDuck: ése los quita de la propuesta (excepto ventas Vendidas)."),
        ...bloques,
        h("div", { class: "fila", style: { gap: "8px", marginTop: "8px" } },
          h("button", { class: "btn btn-secundario", onclick: async () => {
            try { const r = await ctx.rpc("exclusiones_aplicar"); toast(`Aplicado: fuera ${numero(r.jyp_quitados)} JyP y ${numero(r.grupal_quitados)} integrantes grupales; regresaron ${numero(r.jyp_regresados + r.grupal_regresados)}.`, "bien", 7000); pintarExclusiones(); }
            catch (e) { toast(e.message, "mal", 8000); }
          } }, "🔄 Volver a aplicar"),
          h("button", { class: "btn btn-secundario", onclick: async () => {
            try {
              const filas = await ctx.rpc("exclusiones_fuera");
              if (!filas?.length) { toast("No hay créditos fuera de la base por exclusiones.", ""); return; }
              const cols = [["tipo", "Tipo"], ["vreference", "vReference"], ["vgroupid", "vGroupId"], ["motivo", "Motivo"],
                ["estatus_original", "Estatus original"], ["capital", "Capital"], ["estado", "Estado"], ["municipio", "Municipio"]];
              descargarCSV("creditos_excluidos.csv", cols.map(([, t]) => t), filas.map((f) => Object.fromEntries(cols.map(([c, t]) => [t, f[c] ?? ""]))));
            } catch (e) { toast(e.message, "mal", 8000); }
          } }, "⬇ Créditos excluidos (CSV)")));
    }

    function sincronizacion(u) {
      if (!u || typeof u !== "object") return h("div", { class: "nota" }, "Sin sincronizaciones todavía. Requiere MOTHERDUCK_TOKEN y SUPABASE_SERVICE_ROLE_KEY en Railway.");
      if (u.error) return h("div", { class: "nota", style: { color: "var(--rojo)" } }, `Última sincronización con error (${fecha(u.fecha)}): ${u.error}`);
      return h("div", { class: "nota" }, `Última sincronización ${fecha(u.fecha)} · pagos desde ${u.desde || u.corte} · ${numero(u.en_cartera || 0)} con pago en cartera · `,
        `${numero(u.nuevos || 0)} nuevos · ${numero(u.retirados_disponibles || 0)} disponibles retirados · ${numero(u.propuestas || 0)} propuesta(s) ajustadas`);
    }
    async function bajarRetiros() {
      try {
        const filas = await ctx.rpc("retiros_pago_lista", { p_dias: 30 });
        if (!filas?.length) { toast("Sin retiros por pago en los últimos 30 días.", ""); return; }
        const ACC = { quitado_de_propuesta: "Quitado de propuesta", retirado_disponible: "Retirado de disponibles", aviso_venta_funnel: "Aviso venta en Funnel" };
        descargarCSV("retiros_por_pago.csv", ["Fecha", "Accion", "vReference", "Partida", "Propuesta", "Folio", "Fecha pago", "Monto"],
          filas.map((x) => ({ Fecha: fecha(x.creado), Accion: ACC[x.accion] || x.accion, vReference: x.vreference, Partida: x.clave || "", Propuesta: x.id_propuesta || "",
            Folio: x.folio || "", "Fecha pago": x.fecha_pago || "", Monto: x.monto ?? "" })));
      } catch (e) { toast(e.message, "mal", 8000); }
    }

    async function cargar(o, archivo) {
      let lect;
      try { lect = extraerExclusiones(await leerTabla(archivo, leerCSV), o.k); }
      catch (e) { toast(`No se pudo leer ${archivo.name}: ${e.message}`, "mal", 8000); return; }
      if (!lect.filas.length) { toast(`${archivo.name}: no se encontró ninguna referencia${o.k === "promesa" ? " con promesa de pago" : ""}.`, "mal", 8000); return; }
      const c = lect.columnas;
      const ok = await confirmar(`Cargar ${o.titulo}`,
        `${archivo.name}\n${numero(lect.leidas)} filas leídas → ${numero(lect.filas.length)} referencias únicas` +
        (lect.descartadas ? ` (${numero(lect.descartadas)} filas no cuentan${o.k === "promesa" ? ": no son promesa" : ""})` : "") +
        `\n\nColumnas: referencia «${c.referencia}»` + (c.fecha ? ` · fecha «${c.fecha}»` : " · sin fecha") + (c.monto ? ` · monto «${c.monto}»` : "") +
        (c.resultado ? ` · resultado «${c.resultado}»` : "") + "\n\nReemplaza la carga anterior de este tipo.", "Cargar");
      if (!ok) return;
      try {
        for (let i = 0; i < lect.filas.length; i += PARTE) {
          await ctx.rpc("exclusiones_cargar", { p_origen: o.k, p_filas: lect.filas.slice(i, i + PARTE), p_reemplazar: i === 0, p_archivo: archivo.name });
        }
        const r = await ctx.rpc("exclusiones_aplicar");
        toast(`${numero(lect.filas.length)} referencias cargadas. Fuera de la base: ${numero(r.jyp_quitados)} JyP y ${numero(r.grupal_quitados)} integrantes grupales; regresaron ${numero(r.jyp_regresados + r.grupal_regresados)}.`, "bien", 9000);
      } catch (e) { toast(e.message, "mal", 9000); }
      pintarExclusiones();
    }

    await pintarExclusiones();
  },
};
