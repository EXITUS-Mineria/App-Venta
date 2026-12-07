// ============================================================
// MÓDULO: Propuesta IA
// El vendedor escribe la propuesta como la pediría («grupal de Jalisco, municipios Guadalajara y Tepic,
// compra de 15 mil a 26 centavos para Juan Pérez»). El intérprete corrige la escritura de estados y
// municipios contra el catálogo, saca valor de compra / capital, centavos y comprador, y la propuesta
// se arma con el optimizador (mismo algoritmo que "Sugerir" de Armar propuesta). Se aparta con un clic.
// ============================================================
import { avisoVigencia, textoAlApartar, TEXTO_VIGENCIA } from "../venta/vigencia.js";
import { sugerir, mapearJyP, mapearGrupo, rangoObjetivo } from "../venta/cartera.js";
import { celdaGrupo } from "../venta/grupos.js";
import { prepararCatalogo, interpretar, normalizar, aplicarCorrecciones, capitalObjetivo, nombrePropio, CENTAVOS_DEFECTO } from "./interprete.js";

const ESTRATEGIAS = ["Mayor mora primero", "Mayor capital primero", "Menor mora primero", "Menor capital primero"];
const EJEMPLOS = [
  "Grupal de Jalisco y Nayarit, municipios Guadalajara y Tepic, compra de 15 mil a 26 centavos",
  "JyP en Edomex, Toluca, valor de compra $20,000 a 16 centavos para Lic. Juan Pérez",
  "Dual de Puebla y Tlaxcala con capital de 300 mil a 20 centavos",
];

export default {
  id: "propuesta_ia",
  titulo: "Propuesta IA",
  icono: "🤖",
  roles: ["vendedor"],

  async montar(cont, ctx) {
    const { h, tabla, kpi, dinero, numero, dias, toast, confirmar, avisar, cargarCSS } = ctx.ui;
    cargarCSS(new URL("./propuesta_ia.css", import.meta.url).href);

    const est = { tipo: "Grupal", tipoManual: false, cat: prepararCatalogo([]), geo: [], pet: null,
      candidatos: [], elegidos: [], intento: 0, tocado: { valor: false, centavos: false, comprador: false } };

    const caja = h("textarea", { class: "campo ia-texto", rows: 4, spellcheck: false,
      placeholder: "Ej.: Quiero una propuesta grupal de Jalisco, municipios Guadalajara y Zapopan, compra de 15 mil a 26 centavos para Juan Pérez",
      oninput: () => programar(), onkeydown: (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); entender(true); generar(); } } });
    const ejemplos = h("div", { class: "ia-ejemplos" }, h("span", { class: "nota" }, "Ejemplos:"),
      ...EJEMPLOS.map((x) => h("button", { type: "button", class: "ia-ejemplo", onclick: () => { caja.value = x; entender(true); caja.focus(); } }, x)));

    const segBotones = ["Grupal", "JyP", "Dual"].map((t) => h("button", { type: "button", onclick: () => { est.tipo = t; est.tipoManual = true; pintarSeg(); refrescarMontos(); limpiar(); } }, t));
    const pintarSeg = () => segBotones.forEach((b) => b.classList.toggle("activo", b.textContent === est.tipo));
    const zonaLugares = h("div", { class: "ia-chips" });
    const zonaNotas = h("div", { class: "ia-notas" });
    const inValor = h("input", { class: "campo ia-monto", type: "number", min: 100, step: 500, placeholder: "15000",
      oninput: () => { est.tocado.valor = true; refrescarMontos(); limpiar(); } });
    const inCentavos = h("input", { class: "campo", type: "number", min: 0.01, max: 0.99, step: 0.01,
      oninput: () => { est.tocado.centavos = true; refrescarMontos(); limpiar(); } });
    const lblCapital = h("div", { class: "ia-capital" }, "—");
    const inComprador = h("input", { class: "campo", placeholder: "Nombre del comprador (obligatorio para apartar)", autocomplete: "off",
      oninput: () => { est.tocado.comprador = true; } });
    const btnGenerar = h("button", { class: "btn btn-marca ia-generar", onclick: () => { entender(true); generar(); } }, "🤖 Armar propuesta");

    const kCap = kpi("💰 Capital"), kVenta = kpi("📈 Valor de venta"), kPart = kpi("☑ Partidas"), kMora = kpi("📅 Mora promedio");
    const lblEstrategia = h("span", { class: "nota" });
    const btnOtra = h("button", { class: "btn btn-secundario", disabled: true, onclick: () => generar(true) }, "🔁 Otra opción");
    const btnApartar = h("button", { class: "btn btn-marca", disabled: true, onclick: () => apartar() }, "✔ Apartar y enviar a revisión");
    const t = tabla([], { idFila: (f) => f.key, vacio: "Escribe qué propuesta necesitas y presiona Enter o «Armar propuesta»." });
    t.el.style.maxHeight = "calc(100vh - 380px)";
    t.el.style.minHeight = "200px";
    t.setColumnas([
      { clave: "tipo", titulo: "Tipo" },
      { clave: "id", titulo: "Grupo / vReference" },
      { clave: "integrantes", titulo: "Créditos", num: true },
      { clave: "completo", titulo: "Grupo", formato: (_, f) => celdaGrupo(ctx, f) },
      { clave: "estado", titulo: "Estado" },
      { clave: "municipio", titulo: "Municipio" },
      { clave: "mora", titulo: "Mora", num: true, formato: (v) => dias(v) },
      { clave: "capital", titulo: "Capital", num: true, formato: (v) => dinero(v) },
    ]);

    cont.append(h("div", { class: "ia" },
      h("div", { class: "tarjeta ia-panel" },
        h("h3", {}, "🤖 Propuesta IA"),
        h("p", { class: "nota", style: { margin: "0 0 8px" } },
          "Escribe la propuesta como la pedirías: cartera, estados, municipios, valor de compra y centavos. " +
          "Corrijo la escritura de los lugares y la armo dentro del rango (−$1,000 / +$2,000 de capital)."),
        caja, ejemplos,
        h("div", { class: "ia-entendi" },
          h("span", { class: "etiqueta" }, "Entendí"),
          h("div", { class: "segmentado" }, ...segBotones),
          zonaLugares, zonaNotas,
          h("div", { class: "ia-montos" },
            h("label", {}, h("span", { class: "etiqueta" }, "Valor de compra"), inValor),
            h("label", {}, h("span", { class: "etiqueta" }, "Centavos por peso"), inCentavos)),
          lblCapital,
          h("span", { class: "etiqueta" }, "Comprador"), inComprador),
        h("div", { style: { marginTop: "12px" } }, btnGenerar)),
      h("div", { class: "ia-der" },
        avisoVigencia(h),
        h("div", { class: "kpis" }, kCap.el, kVenta.el, kPart.el, kMora.el),
        h("div", { class: "tarjeta" },
          h("div", { class: "fila", style: { marginBottom: "8px", flexWrap: "wrap" } },
            h("h3", { style: { margin: 0, flex: "0 0 auto" } }, "Propuesta generada"), lblEstrategia,
            h("span", { class: "fila", style: { flex: "0 0 auto", gap: "6px" } }, btnOtra, btnApartar)),
          t.el))));

    function limpiar() {
      est.candidatos = []; est.elegidos = []; est.intento = 0;
      t.setFilas([]); lblEstrategia.textContent = "";
      [kCap, kVenta, kPart, kMora].forEach((k) => k.set("—"));
      btnOtra.disabled = btnApartar.disabled = true;
    }

    async function cargarCatalogo() {
      try { est.geo = await ctx.rpc("catalogo_geo", { p_tipo: "Dual" }); }
      catch (e) { toast(e.message, "mal"); est.geo = []; }
      est.cat = prepararCatalogo(est.geo);
      entender(false);
    }

    // --- interpretación mientras escribe (con pausa), corrigiendo palabras ya terminadas
    let reloj = null;
    function programar() { clearTimeout(reloj); reloj = setTimeout(() => entender(false), 450); }

    function entender(todo) {
      clearTimeout(reloj);
      let p = interpretar(caja.value, est.cat);
      // corrige la escritura: palabras terminadas (o todo, al generar)
      const cursor = caja.selectionStart ?? caja.value.length;
      const fijas = p.correcciones.filter((c) => todo || document.activeElement !== caja || c.fin < cursor);
      if (fijas.length) {
        const delta = fijas.filter((c) => c.fin <= cursor).reduce((s, c) => s + c.a.length - (c.fin - c.ini), 0);
        caja.value = aplicarCorrecciones(caja.value, fijas);
        if (document.activeElement === caja) caja.setSelectionRange(cursor + delta, cursor + delta);
        zonaNotas.dataset.corregido = fijas.map((c) => `${c.de} → ${c.a}`).join(" · ");
        p = interpretar(caja.value, est.cat);
      }
      const antes = est.pet;
      est.pet = p;
      if (p.tipo && !est.tipoManual) est.tipo = p.tipo;
      pintarSeg();
      // los campos toman lo escrito, salvo que el vendedor los haya editado después
      if (p.valor !== (antes && antes.valor) || p.capital !== (antes && antes.capital)) est.tocado.valor = false;
      if (p.centavos !== (antes && antes.centavos)) est.tocado.centavos = false;
      if (p.comprador !== (antes && antes.comprador)) est.tocado.comprador = false;
      if (!est.tocado.valor) inValor.value = p.valor ?? "";
      if (!est.tocado.centavos) inCentavos.value = p.centavos ?? (CENTAVOS_DEFECTO[est.tipo] ?? "");
      if (!est.tocado.comprador && p.comprador) inComprador.value = p.comprador;
      pintarLugares();
      refrescarMontos();
      if (antes && JSON.stringify([antes.estados, antes.municipios]) !== JSON.stringify([p.estados, p.municipios])) limpiar();
    }

    function pintarLugares() {
      const p = est.pet || { estados: [], municipios: [], dudas: [], avisos: [] };
      const chip = (txt, clase = "") => h("span", { class: `ia-chip ${clase}` }, txt);
      zonaLugares.replaceChildren(
        ...(p.estados.length ? p.estados.map((e) => {
          const ms = p.municipios.filter((m) => m.estado === e).map((m) => nombrePropio(m.municipio));
          return chip(`📍 ${nombrePropio(e)}${ms.length ? ": " + ms.join(", ") : " · todos los municipios"}`);
        }) : [h("span", { class: "nota" }, "Aún no reconozco ningún estado o municipio.")]));
      const notas = [];
      if (zonaNotas.dataset.corregido) notas.push(h("div", { class: "ia-nota bien" }, "✏️ Corregí: " + zonaNotas.dataset.corregido));
      for (const a of p.avisos) notas.push(h("div", { class: "ia-nota" }, "ℹ️ " + a));
      for (const d of p.dudas) notas.push(h("div", { class: "ia-nota duda" }, `¿«${d.escrito}»? `,
        ...d.opciones.map((o) => h("button", { type: "button", class: "ia-opcion", onclick: () => elegirDuda(d, o) },
          nombrePropio(o.nombre) + (o.clase === "municipio" ? ` (${nombrePropio(o.estado)})` : "")))));
      zonaNotas.replaceChildren(...notas);
    }

    function elegirDuda(d, o) {
      const nombre = nombrePropio(o.nombre) + (o.clase === "municipio" && !(est.pet.estados || []).includes(o.estado) ? `, ${nombrePropio(o.estado)}` : "");
      caja.value = caja.value.slice(0, d.ini) + nombre + caja.value.slice(d.fin);
      entender(true);
    }

    function refrescarMontos() {
      if (!est.tocado.centavos && !(est.pet && est.pet.centavos)) inCentavos.value = CENTAVOS_DEFECTO[est.tipo] ?? "";
      const cap = objetivo();
      lblCapital.textContent = cap ? `Capital a armar: ${dinero(cap)}` + (est.pet && est.pet.capital && !est.tocado.valor ? " (capital escrito)" : "")
        : est.tipo === "Dual" && !Number(inCentavos.value) ? "Para Dual indica los centavos por peso." : "Indica el valor de compra o el capital.";
      lblCapital.classList.toggle("ok", !!cap);
    }

    function objetivo() {
      const p = est.pet || {};
      const valor = Number(inValor.value) || null, cent = Number(inCentavos.value) || null;
      return capitalObjetivo({ capital: !est.tocado.valor ? p.capital : null, valor, centavos: cent });
    }

    const lugar = () => {
      const p = est.pet;
      return p.estados.map((e) => {
        const ms = p.municipios.filter((m) => m.estado === e).map((m) => nombrePropio(m.municipio));
        return nombrePropio(e) + (ms.length ? ` (${ms.join(", ")})` : "");
      }).join(", ");
    };

    // Un estado con municipios escritos se limita a ellos; un estado sin municipios va completo.
    function filtroMunicipios() {
      const p = est.pet;
      if (!p.municipios.length) return null;
      const lista = [];
      for (const e of p.estados) {
        const propios = p.municipios.filter((m) => m.estado === e).map((m) => m.municipio);
        lista.push(...(propios.length ? propios : est.geo.filter((g) => g.estado === e && g.municipio).map((g) => g.municipio)));
      }
      return [...new Set(lista)];
    }

    async function traerCandidatos() {
      const f = { p_estados: est.pet.estados, p_municipios: filtroMunicipios(), p_mora_min: null, p_mora_max: null, p_terminos: null };
      const filas = [];
      if (est.tipo !== "Grupal") filas.push(...(await ctx.rpc("buscar_jyp", f)).map(mapearJyP));
      if (est.tipo !== "JyP") filas.push(...(await ctx.rpc("buscar_grupos", f)).map(mapearGrupo).filter((f) => f.disponible));
      // un municipio con el mismo nombre en dos estados pedidos (p. ej. Cuauhtémoc): se queda sólo el del estado correcto
      if (!est.pet.municipios.length) return filas;
      const pares = new Set(), completos = new Set();
      for (const e of est.pet.estados) {
        const propios = est.pet.municipios.filter((m) => m.estado === e);
        if (!propios.length) completos.add(normalizar(e));
        for (const m of propios) pares.add(normalizar(e) + "|" + normalizar(m.municipio));
      }
      return filas.filter((x) => {
        const es = String(x.estado ?? "").split(",").map(normalizar), ms = String(x.municipio ?? "").split(",").map(normalizar);
        return es.some((e) => completos.has(e)) || es.some((e) => ms.some((m) => pares.has(e + "|" + m)));
      });
    }

    async function generar(otra = false) {
      const monto = objetivo();
      if (!est.pet || !est.pet.estados.length) { toast("Escribe al menos un estado o municipio que reconozca.", "mal"); caja.focus(); return; }
      if (!(monto > 0)) { toast(lblCapital.textContent, "mal"); inValor.focus(); return; }
      btnGenerar.disabled = true; btnOtra.disabled = true;
      try {
        if (!otra || !est.candidatos.length) {
          lblEstrategia.textContent = "Buscando cartera disponible…";
          est.candidatos = await traerCandidatos();
          est.intento = 0;
        } else est.intento++;
        const [min, max] = rangoObjetivo(monto);
        const total = est.candidatos.reduce((s, f) => s + f.capital, 0);
        if (!est.candidatos.length) throw new Error("No hay cartera disponible en los estados/municipios elegidos.");
        if (total < min) throw new Error(`Sólo hay ${dinero(total)} disponibles ahí (${numero(est.candidatos.length)} partidas). ` +
          "Baja el monto o agrega más municipios/estados.");

        // prueba las estrategias empezando por la que toca y se queda con la primera que cae en rango
        let mejor = null;
        for (let i = 0; i < ESTRATEGIAS.length; i++) {
          const estrategia = ESTRATEGIAS[(est.intento + i) % ESTRATEGIAS.length];
          const r = sugerir(est.candidatos, monto, min, max, estrategia);
          const enRango = r.total >= min && r.total <= max;
          if (!mejor || (enRango && !mejor.enRango) || (!mejor.enRango && Math.abs(r.total - monto) < Math.abs(mejor.total - monto))) {
            mejor = { ...r, estrategia, enRango };
          }
          if (enRango) { est.intento = (est.intento + i) % ESTRATEGIAS.length; break; }
        }
        const llaves = new Set(mejor.keys);
        est.elegidos = est.candidatos.filter((f) => llaves.has(f.key));
        t.setFilas(est.elegidos);
        pintarKpis(monto, min, max, mejor);
      } catch (e) {
        limpiar();
        lblEstrategia.textContent = "";
        toast(e.message, "mal", 8000);
      }
      btnGenerar.disabled = false;
    }

    function pintarKpis(monto, min, max, r) {
      const cap = est.elegidos.reduce((s, f) => s + f.capital, 0);
      const cent = Number(inCentavos.value) || 0;
      kCap.set(dinero(cap), r.enRango ? `✔ En rango (${dinero(min)} a ${dinero(max)})` : `Fuera de rango: ${dinero(min)} a ${dinero(max)}`,
        r.enRango ? "bien" : "mal");
      kVenta.set(dinero(cap * cent), `${cent} centavos por peso`);
      const integ = est.elegidos.reduce((s, f) => s + f.integrantes, 0);
      kPart.set(numero(est.elegidos.length), `${numero(integ)} créditos`);
      let sd = 0, nd = 0;
      for (const f of est.elegidos) if (f.mora !== null) { sd += f.mora * f.integrantes; nd += f.integrantes; }
      kMora.set(nd ? dias(sd / nd) : "N/D");
      lblEstrategia.textContent = `Criterio: ${r.estrategia} · de ${numero(est.candidatos.length)} partidas disponibles`;
      btnOtra.disabled = false;
      btnApartar.disabled = !r.enRango;
      if (!r.enRango) toast("No se logró caer exactamente en el rango con esa cartera. Prueba «Otra opción», otro municipio o ajusta el monto.", "mal", 8000);
    }

    async function apartar() {
      const comprador = inComprador.value.trim();
      if (!comprador) { toast("Escribe el nombre del comprador.", "mal"); inComprador.focus(); return; }
      const monto = objetivo();
      const cent = Number(inCentavos.value) || 0;
      const cap = est.elegidos.reduce((s, f) => s + f.capital, 0);
      const refs = est.elegidos.filter((f) => f.tipo === "JyP").map((f) => f.id);
      const grupos = est.elegidos.filter((f) => f.tipo === "Grupal").map((f) => f.id);
      if (!(await confirmar("Apartar propuesta",
        `${lugar()}\nComprador: ${comprador}\nCapital: ${dinero(cap)}\nValor de venta: ${dinero(cap * cent)}\n` +
        `Partidas: ${refs.length} JyP + ${grupos.length} grupos\n\nSe apartará y se enviará a revisión del validador.\n\n${TEXTO_VIGENCIA}`, "Apartar y enviar"))) return;
      btnApartar.disabled = true;
      try {
        const r = await ctx.rpc("apartar", { p_tipo_venta: est.tipo, p_capital_objetivo: monto, p_centavos: cent,
          p_refs: refs, p_grupos: grupos, p_comprador: comprador });
        const vig = await textoAlApartar(ctx, r.id_propuesta);
        await avisar(`Propuesta ${r.id_propuesta}`,
          `Se apartó y quedó EN REVISIÓN.\nComprador: ${r.comprador}\nCapital: ${dinero(r.capital)}\nValor de venta: ${dinero(r.valor_venta)}\n\n` +
          vig + "\n\nSe avisó a los validadores. Puedes seguirla en la Bitácora.");
        limpiar();
      } catch (e) {
        toast("No se apartó nada (alguien pudo tomar parte de la cartera). Genera de nuevo.\n" + e.message, "mal", 9000);
        est.candidatos = [];
        btnApartar.disabled = false;
      }
    }

    pintarSeg(); limpiar(); refrescarMontos();
    await cargarCatalogo();
    caja.focus();
  },
};
