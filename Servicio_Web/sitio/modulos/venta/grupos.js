// ============================================================
// Grupos completos / con liquidados o cerrados.
// Sólo se vende lo ACTIVO: los integrantes liquidados o cerrados no están en la cartera disponible.
// Un grupo es «completo» cuando todos sus integrantes (columna Integrantes de la base) están activos;
// si no, se marca y se puede ver el desglose de los integrantes activos (los que sí se venden, con su
// valor pagaré) y de los que no se venden.
// ============================================================

/** Texto corto del estado del grupo: «Completo» o «3 de 5 · 2 liquidados/cerrados». */
export function estadoGrupo(f) {
  const activos = Number(f.integrantes) || 0;
  const nv = Number(f.noVendibles) || 0;
  if (!nv) return "Completo";
  const total = Number(f.integrantesGrupo) || activos + nv;
  return `${activos} de ${total} · ${nv} liquidado${nv === 1 ? "" : "s"}/cerrado${nv === 1 ? "" : "s"}`;
}

/**
 * Celda de tabla: pastilla «✔ Completo» o «⚠ …» que abre el desglose del grupo.
 * `sel` (opcional) conecta el desglose con la selección de la tabla:
 *   { esta: () => bool, poner: (bool) => void, bloqueado: bool }
 */
export function celdaGrupo(ctx, f, sel = null) {
  const { h } = ctx.ui;
  if (f.tipo !== "Grupal") return "";
  const completo = !(Number(f.noVendibles) > 0);
  return h("button", { type: "button", class: `grupo-estado ${completo ? "ok" : "incompleto"}`,
    title: completo ? "Todos los integrantes están activos. Clic para ver los integrantes."
      : "Tiene integrantes liquidados o cerrados: sólo se venden los activos. Clic para ver los integrantes.",
    onclick: (e) => { e.stopPropagation(); verDesglose(ctx, f.id, sel); } },
  completo ? "✔ Completo" : `⚠ ${estadoGrupo(f)}`);
}

/**
 * Ventana con TODOS los integrantes del grupo en una sola lista:
 * - activos: normales, con casilla para seleccionar (se venden juntos, como grupo);
 * - liquidados / cerrados: en gris, casilla deshabilitada, no se pueden seleccionar;
 * - integrantes que ya no vienen en la base: renglón gris «sin registro en la base».
 */
export async function verDesglose(ctx, grupo, sel = null) {
  const { h, dinero, dias, toast, avisar } = ctx.ui;
  let filas;
  try { filas = await ctx.rpc("grupos_detalle", { p_grupos: [grupo] }); } catch (e) { toast(e.message, "mal"); return; }
  const activos = filas.filter((f) => f.vendible), otros = filas.filter((f) => !f.vendible);
  const sinRegistro = Number(filas[0]?.sin_registro) || 0;
  const total = Number(filas[0]?.integrantes_grupo) || filas.length + sinRegistro;
  const suma = (l, k) => l.reduce((s, f) => s + (Number(f[k]) || 0), 0);
  const nNo = otros.length + sinRegistro;
  const puede = Boolean(sel) && !sel.bloqueado;

  const casillas = [];
  const casillaActiva = () => {
    const c = h("input", { type: "checkbox", class: "grupo-casilla", disabled: !puede,
      title: puede ? "Los activos del grupo se venden juntos: al marcar uno se marca el grupo." : (sel ? "Grupo apartado o bloqueado" : ""),
      onchange: (e) => { sel.poner(e.target.checked); casillas.forEach((x) => { x.checked = e.target.checked; }); } });
    c.checked = Boolean(sel && sel.esta());
    casillas.push(c);
    return c;
  };
  const casillaGris = () => h("input", { type: "checkbox", class: "grupo-casilla", disabled: true, tabindex: -1, title: "Liquidado o cerrado: no se vende" });

  const filaActiva = (f) => h("tr", { class: "si-vender" },
    h("td", {}, casillaActiva()), h("td", {}, f.vreference), h("td", {}, f.nombre || ""),
    h("td", {}, h("span", { class: "integ-estatus ok" }, f.disponible ? "Activo" : "Activo · apartado/bloqueado")),
    h("td", { class: "num" }, f.dias === null ? "" : dias(f.dias)), h("td", { class: "num" }, dinero(f.capital)),
    h("td", { class: "num" }, f.valor_pagare === null ? "" : dinero(f.valor_pagare)));
  const filaGris = (f) => h("tr", { class: "no-vender", "aria-disabled": "true", title: "Liquidado o cerrado: no se vende" },
    h("td", {}, casillaGris()), h("td", {}, f.vreference), h("td", {}, f.nombre || ""),
    h("td", {}, h("span", { class: "integ-estatus no" }, `${f.estatus || "Cerrado"} · no se vende`)),
    h("td", { class: "num" }, f.dias === null ? "" : dias(f.dias)), h("td", { class: "num" }, dinero(f.capital)),
    h("td", { class: "num" }, f.valor_pagare === null ? "" : dinero(f.valor_pagare)));
  const filaSinRegistro = () => h("tr", { class: "no-vender sin-registro", "aria-disabled": "true", title: "Liquidado o cerrado: no viene en la base" },
    h("td", {}, casillaGris()), h("td", {}, "—"), h("td", {}, "Sin registro en la base"),
    h("td", {}, h("span", { class: "integ-estatus no" }, "Liquidado/cerrado · no se vende")),
    h("td", {}), h("td", {}), h("td", {}));

  const tablaEl = h("table", { class: "tabla grupo-desglose" },
    h("thead", {}, h("tr", {}, ...["", "vReference", "Nombre", "Estatus", "Mora", "Capital", "Valor pagaré"].map((t) => h("th", {}, t)))),
    h("tbody", {}, ...activos.map(filaActiva), ...otros.map(filaGris), ...Array.from({ length: sinRegistro }, filaSinRegistro)),
    h("tfoot", {}, h("tr", {}, h("td", { colspan: 5 }, `${activos.length} activo${activos.length === 1 ? "" : "s"} para venta` +
      (nNo ? ` · ${nNo} no se vende${nNo === 1 ? "" : "n"}` : "")),
    h("td", { class: "num" }, dinero(suma(activos, "capital"))), h("td", { class: "num" }, dinero(suma(activos, "valor_pagare"))))));

  await avisar(`Grupo ${grupo} · ${nNo ? `${activos.length} de ${total} activos` : "completo"}`, h("div", { class: "grupo-detalle" },
    h("p", { class: "nota" }, nNo
      ? `Este grupo tiene ${nNo} integrante${nNo === 1 ? "" : "s"} liquidado${nNo === 1 ? "" : "s"} o cerrado${nNo === 1 ? "" : "s"} (en gris, no se pueden seleccionar). ` +
        "Sólo se venden los activos; en la base final el grupo va entero y los demás salen marcados «Vender: NO»."
      : "Todos los integrantes están activos."),
    tablaEl,
    sinRegistro ? h("p", { class: "nota" }, `${sinRegistro} integrante${sinRegistro === 1 ? "" : "s"} no viene${sinRegistro === 1 ? "" : "n"} en la base de venta, por eso no hay nombre ni montos.`) : null));
}
