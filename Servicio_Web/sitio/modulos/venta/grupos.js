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

/** Celda de tabla: pastilla «✔ Completo» o «⚠ …» que abre el desglose del grupo. */
export function celdaGrupo(ctx, f) {
  const { h } = ctx.ui;
  if (f.tipo !== "Grupal") return "";
  const completo = !(Number(f.noVendibles) > 0);
  return h("button", { type: "button", class: `grupo-estado ${completo ? "ok" : "incompleto"}`,
    title: completo ? "Todos los integrantes están activos. Clic para ver el desglose."
      : "Tiene integrantes liquidados o cerrados: sólo se venden los activos. Clic para ver el desglose.",
    onclick: (e) => { e.stopPropagation(); verDesglose(ctx, f.id); } },
  completo ? "✔ Completo" : `⚠ ${estadoGrupo(f)}`);
}

/** Ventana con los integrantes del grupo: activos (se venden) y liquidados/cerrados (no se venden). */
export async function verDesglose(ctx, grupo) {
  const { h, dinero, dias, toast, avisar } = ctx.ui;
  let filas;
  try { filas = await ctx.rpc("grupos_detalle", { p_grupos: [grupo] }); } catch (e) { toast(e.message, "mal"); return; }
  const activos = filas.filter((f) => f.vendible), otros = filas.filter((f) => !f.vendible);
  const sinRegistro = Number(filas[0]?.sin_registro) || 0;
  const total = Number(filas[0]?.integrantes_grupo) || filas.length + sinRegistro;
  const suma = (l, k) => l.reduce((s, f) => s + (Number(f[k]) || 0), 0);
  const tabla = (lista, vender) => h("table", { class: "tabla grupo-desglose" },
    h("thead", {}, h("tr", {}, ...["vReference", "Nombre", "Estatus", "Mora", "Capital", "Valor pagaré"].map((t) => h("th", {}, t)))),
    h("tbody", {}, ...lista.map((f) => h("tr", { class: vender ? "" : "no-vender" },
      h("td", {}, f.vreference), h("td", {}, f.nombre || ""), h("td", {}, vender ? (f.disponible ? "Activo" : "Activo · apartado/bloqueado") : `${f.estatus} · no se vende`),
      h("td", { class: "num" }, f.dias === null ? "" : dias(f.dias)), h("td", { class: "num" }, dinero(f.capital)),
      h("td", { class: "num" }, f.valor_pagare === null ? "" : dinero(f.valor_pagare))))),
    vender ? h("tfoot", {}, h("tr", {}, h("td", { colspan: 4 }, `${activos.length} activos para venta`),
      h("td", { class: "num" }, dinero(suma(activos, "capital"))), h("td", { class: "num" }, dinero(suma(activos, "valor_pagare"))))) : null);
  const nNo = otros.length + sinRegistro;
  await avisar(`Grupo ${grupo} · ${nNo ? `${activos.length} de ${total} activos` : "completo"}`, h("div", { class: "grupo-detalle" },
    h("p", { class: "nota" }, nNo
      ? `Este grupo tiene ${nNo} integrante${nNo === 1 ? "" : "s"} liquidado${nNo === 1 ? "" : "s"} o cerrado${nNo === 1 ? "" : "s"}. ` +
        "Sólo se venden los activos; en la base final el grupo va entero y los demás salen marcados «Vender: NO» para que no se les demande."
      : "Todos los integrantes están activos."),
    h("b", {}, "Integrantes activos (se venden)"), tabla(activos, true),
    otros.length ? [h("b", { style: { display: "block", marginTop: "10px" } }, "Liquidados / cerrados (no se venden)"), tabla(otros, false)] : null,
    sinRegistro ? h("p", { class: "nota" }, `${sinRegistro} integrante${sinRegistro === 1 ? "" : "s"} más no viene${sinRegistro === 1 ? "" : "n"} en la base (liquidado${sinRegistro === 1 ? "" : "s"} o cerrado${sinRegistro === 1 ? "" : "s"}).`) : null));
}
