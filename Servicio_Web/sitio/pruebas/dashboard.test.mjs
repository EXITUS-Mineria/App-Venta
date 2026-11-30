import { esperar, ctxMontaje, blobCapturado, limpiarBlob } from "./ayuda.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const cont = () => { const d = document.createElement("div"); document.body.append(d); return d; };
const hoy = new Date(), MES = hoy.getMonth() + 1, ANIO = hoy.getFullYear();
const METAS = [{ clave: "general", valor: 1500000 }, { clave: "grupal", valor: 750000 }, { clave: "jyp", valor: 750000 },
  { clave: "complementario", valor: 50000 }, { clave: "zona:Centro", valor: 675000 }, { clave: "zona:Norte", valor: 525000 },
  { clave: "zona:Sur", valor: 300000 }, { clave: "vendedor:Sandibel", valor: 975000 }, { clave: "vendedor:Maricela", valor: 525000 }];
const fila = (o) => ({ anio: ANIO, mes: MES, capital: 0, zona: "Centro", tipo: "Grupal", estatus_venta: "Vendida", vendedor: "Sandibel Lara Lopez", ...o });

test("dashboard: diasHabiles y metaDeVendedor", async () => {
  const { diasHabiles, metaDeVendedor } = await import("../modulos/dashboard/dashboard.js");
  const d = diasHabiles(2026, 11, new Date(2026, 10, 18));   // noviembre 2026, miércoles 18
  assert.equal(d.total, 21); assert.equal(d.transcurridos, 13); assert.equal(d.restantes, 8);
  assert.equal(diasHabiles(2026, 10, new Date(2026, 10, 18)).transcurridos, 22);   // mes pasado: completo
  const metas = { complementario: 50000, "vendedor:Sandibel": 975000 };
  assert.equal(metaDeVendedor(metas, "Sandibel Lara López").meta, 975000);
  assert.equal(metaDeVendedor(metas, "Rubén Orozco").meta, 50000);
});

test("dashboard: vista de admin con metas, zonas, candados, comparativa y CSV", async () => {
  const datos = [fila({ folio: "VTA-1", monto_venta: 300000 }), fila({ folio: "VTA-2", monto_venta: 100000, zona: "Norte", tipo: "JyP", vendedor: "Ruben Orozco Panecatl" }),
    fila({ folio: "VTA-3", monto_venta: 80000, estatus_venta: "Propuesta" }),
    fila({ folio: "VTA-0", monto_venta: 200000, mes: MES > 1 ? MES - 1 : MES })];
  const ctx = await ctxMontaje({ perfil: { rol: "admin", nombre: "Daniel" }, esAdmin: true,
    rpc: (fn) => (fn === "dashboard_datos" ? datos : fn === "dashboard_metas_lista" ? METAS : null) });
  const c = cont();
  await (await import("../modulos/dashboard/dashboard.js")).default.montar(c, ctx);
  await esperar(5);
  const t = c.textContent;
  assert.ok(t.includes("Resultado del mes") && t.includes("Vendedores principales"));
  assert.ok(t.includes("$400 mil"), "vendido del mes = 300k + 100k");
  assert.ok(t.includes("26.7%"), "avance contra meta general 1.5M");
  assert.ok(t.includes("$80 mil") && t.includes("1 propuestas abiertas"));
  assert.ok(t.includes("Ruben Orozco"), "complementario con nombre corto");
  assert.ok(t.includes("🔒 Pendiente"));
  assert.ok(c.querySelector(".dsh-barras") && t.includes("VS MES ANTERIOR"));
  assert.ok([...c.querySelectorAll("button")].some((b) => b.textContent.includes("⚙ Metas")));
  // filtro de vendedor usa su meta principal
  const sel = [...c.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "Sandibel Lara Lopez"));
  sel.value = "Sandibel Lara Lopez"; sel.dispatchEvent(new Event("change"));
  assert.ok(c.textContent.includes("meta de Sandibel Lara"));
  limpiarBlob();
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Exportar CSV")).click();
  const csv = await blobCapturado().text();
  assert.ok(csv.includes("VTA-1") && !csv.includes("VTA-2"));
});

test("dashboard: el vendedor ve sólo su resultado contra su meta", async () => {
  const datos = [fila({ folio: "VTA-9", monto_venta: 25000, vendedor: "Rubén Orozco Panecatl", es_mio: true })];
  const ctx = await ctxMontaje({ perfil: { rol: "vendedor", nombre: "Rubén Orozco Panecatl" },
    rpc: (fn) => (fn === "dashboard_datos" ? datos : fn === "dashboard_metas_lista" ? METAS : null) });
  const c = cont();
  await (await import("../modulos/dashboard/dashboard.js")).default.montar(c, ctx);
  await esperar(5);
  const t = c.textContent;
  assert.ok(t.includes("Mi resultado del mes") && t.includes("Mi candado"));
  assert.ok(t.includes("50.0%"), "25k de meta complementaria 50k");
  assert.ok(!t.includes("Vendedores principales"));
  assert.ok(![...c.querySelectorAll("button")].some((b) => b.textContent.includes("⚙ Metas")));
  assert.ok(![...c.querySelectorAll("label")].some((l) => l.textContent === "VENDEDOR"));
});

test("dashboard: vendedor sin liga ve el aviso; el admin liga el nombre del Funnel con el usuario", async () => {
  const ctxV = await ctxMontaje({ perfil: { rol: "vendedor", nombre: "Sandibel Lara" },
    rpc: (fn) => (fn === "dashboard_datos" ? [] : fn === "dashboard_metas_lista" ? METAS : null) });
  const cv = cont();
  await (await import("../modulos/dashboard/dashboard.js")).default.montar(cv, ctxV);
  await esperar(5);
  assert.ok(!cv.querySelector(".dsh-aviso").hidden, "aviso de usuario sin ligar");
  cv.remove();

  const llam = [];
  const ctx = await ctxMontaje({ perfil: { rol: "admin" }, esAdmin: true, rpc: (fn, a) => { llam.push([fn, a]);
    if (fn === "dashboard_datos") return [];
    if (fn === "dashboard_metas_lista") return METAS;
    if (fn === "vendedores_ligas") return [{ alias: "Sandibel Lara Lopez", ventas: 47, vendidas: 40, sin_usuario: 47, user_id: null, sugerido: "u-s", sugerido_nombre: "Sandibel Lara" }];
    if (fn === "funnel_vendedores") return [{ user_id: "u-s", nombre: "Sandibel Lara", rol: "vendedor" }, { user_id: "u-r", nombre: "Ruben", rol: "vendedor" }];
    if (fn === "vendedor_ligar") return 47;
    return null; } });
  const c = cont();
  await (await import("../modulos/dashboard/dashboard.js")).default.montar(c, ctx);
  await esperar(5);
  [...c.querySelectorAll("button")].find((b) => b.textContent === "Vendedores ↔ usuarios").click();
  await esperar(5);
  const panel = c.querySelector(".dsh-ligas");
  assert.ok(panel.textContent.includes("Sandibel Lara Lopez") && panel.textContent.includes("Sugerido"));
  assert.equal(panel.querySelector("select").value, "u-s", "preselecciona el usuario sugerido");
  [...panel.querySelectorAll("button")].find((b) => b.textContent === "Ligar").click();
  await esperar(5);
  assert.ok(llam.some(([f, a]) => f === "vendedor_ligar" && a.p_alias === "Sandibel Lara Lopez" && a.p_user === "u-s"));
  c.remove();
});
