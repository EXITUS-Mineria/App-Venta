// Pruebas de integración de los módulos: se montan con el kit de interfaz real
// (nucleo/ui.js) y un cliente Supabase falso, y se verifica el DOM resultante.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ctxMontaje, esperar } from "./ayuda.mjs";

const cont = () => {
  const d = document.createElement("div");
  document.body.append(d);
  return d;
};
const visibles = (c) => [...c.querySelectorAll("tr")].filter((tr) => !tr.closest("thead"));
const fila = (c, texto) => visibles(c).find((tr) => tr.textContent.includes(texto));

// ---------- Armar propuesta ----------
test("Armar propuesta: arma JyP + Grupal, filtra por estado y calcula KPIs", async () => {
  const geo = [
    { estado: "JALISCO", municipio: "GUADALAJARA", registros: 3 },
    { estado: "JALISCO", municipio: "ZAPOPAN", registros: 2 },
    { estado: "CDMX", municipio: "IZTAPALAPA", registros: 5 },
  ];
  const ctx = await ctxMontaje({
    rpc: (fn, args) => {
      if (fn === "catalogo_geo") return geo;
      if (fn === "buscar_jyp") return [
        { vreference: "V1", estado: "JALISCO", municipio: "GUADALAJARA", colonia: "C", dias: 10, npendingk: 1000 },
        { vreference: "V2", estado: "JALISCO", municipio: "ZAPOPAN", colonia: "D", dias: 20, npendingk: 2000 },
      ];
      if (fn === "buscar_grupos") return [
        { vgroupid: "G1", integrantes: 3, estados: "JALISCO", municipios: "GUADALAJARA", colonias: "C", dias_promedio: 15, capital: 5000, disponible: true },
        { vgroupid: "G2", integrantes: 2, estados: "CDMX", municipios: "IZTAPALAPA", colonias: "E", dias_promedio: 5, capital: 3000, disponible: false },
      ].filter((g) => !args?.p_estados || args.p_estados.includes(g.estados));
      return null;
    },
  });
  const c = cont();
  const mod = (await import("../modulos/venta/venta.js")).default;
  await mod.montar(c, ctx);

  // La lista de estados se pinta desde catalogo_geo
  const estados = [...c.querySelectorAll(".lista-cas label")].map((l) => l.textContent);
  assert.ok(estados.some((t) => t.includes("JALISCO") && t.includes("5")));
  assert.ok(estados.some((t) => t.includes("CDMX")));

  // Tipo Dual: se muestran créditos JyP y grupos
  [...c.querySelectorAll(".segmentado button")].find((b) => b.textContent === "Dual").click();
  await esperar(5);

  // Elegir "JALISCO" y aplicar filtros
  const jalisco = [...c.querySelectorAll(".lista-cas label")].find((l) => l.textContent.includes("JALISCO"));
  jalisco.querySelector("input").click();
  const aplicar = [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Aplicar filtros"));
  aplicar.click();
  await esperar(10);

  const filas = visibles(c);
  assert.ok(filas.some((tr) => tr.textContent.includes("V1")));
  assert.ok(filas.some((tr) => tr.textContent.includes("G1")));
  // G2 es de CDMX: el filtro por JALISCO lo excluye
  assert.ok(!filas.some((tr) => tr.textContent.includes("G2")));

  // KPI de disponibles: 2 créditos + 1 grupo = 3
  const kpis = [...c.querySelectorAll(".kpi")].map((k) => k.textContent);
  assert.ok(kpis.some((t) => t.includes("Disponibles") && /3/.test(t)));
});

test("Armar propuesta: cambiar a JyP sólo muestra créditos", async () => {
  const ctx = await ctxMontaje({
    rpc: (fn) => {
      if (fn === "catalogo_geo") return [{ estado: "JALISCO", municipio: "G", registros: 1 }];
      if (fn === "buscar_jyp") return [{ vreference: "V1", estado: "JALISCO", municipio: "G", colonia: "C", dias: 1, npendingk: 100 }];
      if (fn === "buscar_grupos") return [{ vgroupid: "G1", integrantes: 1, estados: "JALISCO", municipios: "G", colonias: "C", dias_promedio: 1, capital: 100, disponible: true }];
      return null;
    },
  });
  const c = cont();
  await (await import("../modulos/venta/venta.js")).default.montar(c, ctx);
  [...c.querySelectorAll(".segmentado button")].find((b) => b.textContent === "JyP").click();
  await esperar(5);
  const jalisco = [...c.querySelectorAll(".lista-cas label")].find((l) => l.textContent.includes("JALISCO"));
  jalisco.querySelector("input").click();
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Aplicar filtros")).click();
  await esperar(10);
  const filas = visibles(c);
  assert.ok(filas.some((tr) => tr.textContent.includes("V1")));
  assert.ok(!filas.some((tr) => tr.textContent.includes("G1")));
});

// ---------- Bitácora ----------
test("Bitácora: chips por estatus, sólo mías y exportación", async () => {
  const datos = [
    { id_propuesta: "VTA-0300", fecha: "2026-01-01T10:00:00Z", usuario: "Ana", user_id: "u1", comprador: "Cia", tipo_venta: "JyP", capital: 1000, valor_venta: 260, estatus: "EN REVISIÓN", centavos: 0.26, capital_objetivo: 1000 },
    { id_propuesta: "VTA-0301", fecha: "2026-01-02T10:00:00Z", usuario: "Luis", user_id: "u2", comprador: "Otra", tipo_venta: "Grupal", capital: 2000, valor_venta: 520, estatus: "APROBADA", centavos: 0.26, capital_objetivo: 2000 },
    { id_propuesta: "VTA-0302", fecha: "2026-01-03T10:00:00Z", usuario: "Ana", user_id: "u1", comprador: "Cia", tipo_venta: "JyP", capital: 500, valor_venta: 130, estatus: "LIBERADA", centavos: 0.26, capital_objetivo: 500 },
  ];
  const ctx = await ctxMontaje({ filas: () => datos, rpc: () => [] });
  const c = cont();
  await (await import("../modulos/venta/bitacora.js")).default.montar(c, ctx);

  // Por defecto (vendedor) "Sólo mías" está marcado: sólo VTA-0300 y VTA-0302 de Ana, vigentes = VTA-0300
  assert.ok(fila(c, "VTA-0300"));
  assert.ok(!fila(c, "VTA-0301"));
  assert.ok(!fila(c, "VTA-0302"), "LIBERADA no está entre las vigentes");

  // Quitar "Sólo mías" muestra también las de otros
  c.querySelector('input[type="checkbox"]').click();
  await esperar(0);
  assert.ok(fila(c, "VTA-0301"));

  // Chip "Todas" incluye liberadas
  [...c.querySelectorAll(".bit-chip")].find((b) => b.textContent.includes("Todas")).click();
  await esperar(0);
  assert.ok(fila(c, "VTA-0302"));
});

test("Bitácora: exportar genera un CSV con las filas visibles", async () => {
  const datos = [{ id_propuesta: "VTA-0300", fecha: "2026-01-01T10:00:00Z", usuario: "Ana", user_id: "u1", capital: 1000, valor_venta: 260, estatus: "EN REVISIÓN", tipo_venta: "JyP" }];
  const ctx = await ctxMontaje({ filas: () => datos });
  const c = cont();
  await (await import("../modulos/venta/bitacora.js")).default.montar(c, ctx);
  const { blobCapturado, limpiarBlob } = await import("./ayuda.mjs");
  limpiarBlob();
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Exportar bitácora")).click();
  await esperar(0);
  const texto = await blobCapturado().text();
  assert.match(texto, /VTA-0300/);
  assert.match(texto, /^id_propuesta,/);
});

// ---------- Revisión ----------
test("Revisión: sugiere combinación por municipio y usa el margen simétrico de $10,000", async () => {
  const { sugerirReposicionAutomatica } = await import("../modulos/revision/revision.js");
  const candidatos = [
    { tipo: "Grupal", clave: "G-1", capital: 60000, municipio_coincide: true },
    { tipo: "Grupal", clave: "G-2", capital: 35000, municipio_coincide: true },
    { tipo: "JyP", clave: "J-1", capital: 101000, municipio_coincide: false },
  ];
  assert.deepEqual(sugerirReposicionAutomatica(candidatos, 100000).map((c) => c.clave), ["G-1", "G-2"]);
  assert.equal(sugerirReposicionAutomatica([{ tipo: "JyP", clave: "J-2", capital: 120001 }], 100000), null);
  const requiereOtroInicio = [
    { tipo: "JyP", clave: "J-72", capital: 72000, municipio_coincide: true },
    { tipo: "JyP", clave: "J-61", capital: 61000, municipio_coincide: true },
    { tipo: "JyP", clave: "J-39", capital: 39000, municipio_coincide: true },
  ];
  assert.deepEqual(sugerirReposicionAutomatica(requiereOtroInicio, 100000).map((c) => c.clave), ["J-61", "J-39"]);
});

test("Revisión: retirar aplica restitución automática y registra la marca elegida", async () => {
  const propuestas = [{ id_propuesta: "VTA-0311", fecha: "2026-01-01T10:00:00Z", usuario: "Ana", comprador: "Cia", tipo_venta: "JyP", capital: 100000, capital_objetivo: 100000, valor_venta: 26000, centavos: 0.26, dias_mora: 12 }];
  const llamadas = [];
  const ctx = await ctxMontaje({
    filas: () => propuestas,
    rpc: (fn, args) => {
      llamadas.push([fn, args]);
      if (fn === "partidas_propuesta") return [{ tipo: "JyP", clave: "V-RET", integrantes: 1, estados: "JALISCO", municipios: "ZAPOPAN", capital: 100000 }];
      if (fn === "revision_restitucion_candidatos") return [{ tipo: "Grupal", clave: "G-REST", capital: 99000, estado: "JALISCO", municipio: "ZAPOPAN", municipio_coincide: true }];
      if (fn === "revision_retirar_partidas") return { retiradas: 1, reemplazos: 1, capital: 99000 };
      return null;
    },
  });
  ctx.ui = {
    ...ctx.ui, confirmar: async (titulo, cuerpo) => {
      if (titulo === "Retirar de la base") cuerpo.querySelector("select").value = "pago";
      return true;
    }
  };
  const c = cont();
  await (await import("../modulos/revision/revision.js")).default.montar(c, ctx);
  fila(c, "V-RET").click();
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Retirar de la base")).click();
  await esperar(5);
  [...document.querySelectorAll(".velo button")].find((b) => b.textContent.includes("Restitución automática")).click();
  await esperar(5);

  assert.deepEqual(llamadas.find(([fn]) => fn === "revision_restitucion_candidatos")[1], {
    p_id: "VTA-0311", p_refs: ["V-RET"], p_grupos: [],
  });
  assert.deepEqual(llamadas.find(([fn]) => fn === "revision_retirar_partidas")[1], {
    p_id: "VTA-0311", p_refs: ["V-RET"], p_grupos: [], p_motivo: "pago",
    p_reemplazo_refs: [], p_reemplazo_grupos: ["G-REST"],
  });
});

test("Revisión: retirar permite restitución manual y retirar sin sustitución", async () => {
  const propuestas = [{ id_propuesta: "VTA-0312", fecha: "2026-01-01T10:00:00Z", usuario: "Ana", comprador: "Cia", tipo_venta: "JyP", capital: 100000, capital_objetivo: 100000, valor_venta: 26000, centavos: 0.26, dias_mora: 12 }];
  const llamadas = [];
  const ctx = await ctxMontaje({
    filas: () => propuestas,
    rpc: (fn, args) => {
      llamadas.push([fn, args]);
      if (fn === "partidas_propuesta") return [{ tipo: "JyP", clave: "V-RET", integrantes: 1, estados: "JALISCO", municipios: "ZAPOPAN", capital: 100000 }];
      if (fn === "revision_restitucion_candidatos") return [
        { tipo: "JyP", clave: "J-1", capital: 52000, estado: "JALISCO", municipio: "ZAPOPAN", integrantes: 1, municipio_coincide: true },
        { tipo: "Grupal", clave: "G-2", capital: 47000, estado: "JALISCO", municipio: "GUADALAJARA", integrantes: 4, municipio_coincide: false },
      ];
      if (fn === "revision_retirar_partidas") return { retiradas: 1, reemplazos: args.p_reemplazo_refs.length + args.p_reemplazo_grupos.length, capital: 99000 };
      return null;
    },
  });
  ctx.ui = { ...ctx.ui, confirmar: async () => true };
  const c = cont();
  await (await import("../modulos/revision/revision.js")).default.montar(c, ctx);
  fila(c, "V-RET").click();
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Retirar de la base")).click();
  await esperar(5);
  [...document.querySelectorAll(".velo button")].find((b) => b.textContent.includes("Restitución manual")).click();
  await esperar(5);
  // la tabla selecciona al hacer clic en la fila (☐/☑), ya no hay <input type="checkbox">
  const filasCand = [...document.querySelectorAll(".velo tbody tr[data-id]")];
  assert.equal(filasCand.length, 2);
  filasCand.forEach((tr) => tr.click());
  [...document.querySelectorAll(".velo button")].find((b) => b.textContent.includes("Retirar y sustituir")).click();
  await esperar(5);

  assert.deepEqual(llamadas.find(([fn]) => fn === "revision_retirar_partidas")[1], {
    p_id: "VTA-0312", p_refs: ["V-RET"], p_grupos: [], p_motivo: "promesa",
    p_reemplazo_refs: ["J-1"], p_reemplazo_grupos: ["G-2"],
  });
});

test("Revisión: lista pendientes, abre la primera y calcula el rango", async () => {
  const props = [
    { id_propuesta: "VTA-0300", fecha: "2026-01-01T10:00:00Z", usuario: "Ana", comprador: "Cia", tipo_venta: "JyP", capital: 200000, capital_objetivo: 200000, valor_venta: 52000, centavos: 0.26, dias_mora: 12 },
  ];
  const ctx = await ctxMontaje({
    filas: () => props,
    rpc: (fn) => (fn === "partidas_propuesta" ? [
      { tipo: "JyP", clave: "V1", integrantes: 1, estados: "JALISCO", municipios: "G", colonias: "C", dias: 10, capital: 100000 },
      { tipo: "JyP", clave: "V2", integrantes: 1, estados: "JALISCO", municipios: "G", colonias: "C", dias: 14, capital: 100000 },
    ] : null),
  });
  const c = cont();
  await (await import("../modulos/revision/revision.js")).default.montar(c, ctx);

  assert.ok(fila(c, "VTA-0300"));
  const kpis = [...c.querySelectorAll(".kpi")].map((k) => k.textContent);
  assert.ok(kpis.some((t) => t.includes("En rango")));
  assert.ok(kpis.some((t) => t.includes("2")), "2 partidas");
  // Las partidas se pintan
  assert.ok(fila(c, "V1"));
  assert.ok(fila(c, "V2"));
  // Los botones de aprobar/rechazar se habilitan
  const aprobar = [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Aprobar"));
  assert.equal(aprobar.disabled, false);
});

test("Revisión: avisa y marca las partidas que ya están vendidas en otra venta", async () => {
  const props = [{ id_propuesta: "VTA-0310", fecha: "2026-01-01T10:00:00Z", usuario: "Ana", tipo_venta: "Grupal", capital: 1000, capital_objetivo: 1000, valor_venta: 260, centavos: 0.26, dias_mora: 12 }];
  const ctx = await ctxMontaje({
    filas: () => props,
    rpc: (fn) => (fn === "partidas_propuesta" ? [
      { tipo: "Grupal", clave: "G1", integrantes: 5, capital: 600 }, { tipo: "Grupal", clave: "G2", integrantes: 4, capital: 400 },
    ] : fn === "propuesta_ya_vendidas" ? [{ tipo: "Grupal", clave: "G2", ventas: ["VTA-0205"], integrantes_repetidos: 4 }] : null),
  });
  const c = cont();
  await (await import("../modulos/revision/revision.js")).default.montar(c, ctx);
  await esperar(5);
  const aviso = c.querySelector(".rev-aviso-dup");
  assert.equal(aviso.hidden, false);
  assert.ok(aviso.textContent.includes("1 partidas ya están vendidas"));
  assert.ok(fila(c, "G2").textContent.includes("VTA-0205"));
  [...aviso.querySelectorAll("button")].find((b) => b.textContent.includes("Marcarlas")).click();
  assert.ok(c.textContent.includes("1 marcadas para quitar"));
});

// ---------- Ventas duplicadas ----------
test("Ventas duplicadas: KPIs, filtro y justificar", async () => {
  const llamadas = [];
  const dups = [
    {
      tipo: "Grupal", clave: "G199051", n_ventas: 3, integrantes_repetidos: 6, mismo_credito: true, revision: "Pendiente",
      ventas: [{ folio: "VTA-0180", visible: true, comprador: "Lic A" }, { folio: "VTA-0205", visible: true }]
    },
    {
      tipo: "JyP", clave: "1001469165-2", n_ventas: 2, mismo_credito: true, revision: "Restituido", restituido: "RST-0003",
      ventas: [{ folio: "VTA-0027", visible: true }, { folio: "VTA-0056", visible: true }]
    },
  ];
  let irA = null;
  const ctx = await ctxMontaje({
    rpc: (fn, args) => { llamadas.push([fn, args]); return fn === "ventas_duplicadas" ? dups : null; },
    tieneRol: () => true, perfil: { rol: "admin" },
  });
  ctx.ui = { ...ctx.ui, pedirTexto: async () => "Otro ciclo del grupo" };
  ctx.ir = (x) => { irA = x; };
  const c = cont();
  await (await import("../modulos/duplicados/duplicados.js")).default.montar(c, ctx);
  const kpis = [...c.querySelectorAll(".kpi")].map((k) => k.textContent);
  assert.ok(kpis.some((x) => x.includes("Repetidos") && x.includes("2")));
  assert.ok(kpis.some((x) => x.includes("Restituidos") && x.includes("1")));
  const sel = [...c.querySelectorAll("select")][0];
  sel.value = "Pendiente"; sel.dispatchEvent(new window.Event("change"));
  assert.ok(fila(c, "G199051")); assert.equal(fila(c, "1001469165-2"), undefined);
  [...c.querySelectorAll("button")].find((b) => b.textContent.startsWith("VTA-0205")).click();
  await esperar(5);
  assert.equal(irA, null, "ya no sale del módulo");
  assert.ok(document.querySelector(".ventana.dup-rst")?.textContent.includes("en VTA-0205"));
  document.querySelectorAll(".velo").forEach((v) => v.remove());
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Justificar")).click();
  await esperar(5);
  assert.deepEqual(llamadas.find(([f]) => f === "duplicado_marcar")[1],
    { p_tipo: "Grupal", p_clave: "G199051", p_estatus: "Justificado", p_comentario: "Otro ciclo del grupo" });
});

test("Ventas duplicadas: sólo el administrador; el validador no ve el panel en Restituciones", async () => {
  const mod = (await import("../modulos/duplicados/duplicados.js")).default;
  assert.deepEqual(mod.roles, ["admin"]); assert.equal(mod.rolesExactos, true);
  const llamadas = [];
  const ctx = await ctxMontaje({ perfil: { rol: "validador" }, rpc: (fn) => { llamadas.push(fn); return null; }, filas: () => [] });
  const c = cont();
  await (await import("../modulos/restituciones/restituciones.js")).default.montar(c, ctx);
  assert.ok(!c.textContent.includes("Ventas duplicadas"));
  assert.ok(!llamadas.includes("ventas_duplicadas"));
});

// ---------- Sub bases ----------
test("Sub bases: KPIs de pendientes y en venta", async () => {
  const props = [
    { id_propuesta: "VTA-0300", usuario: "Ana", comprador: "Cia", tipo_venta: "JyP", capital: 1000, centavos: 0.26, valor_venta: 260, dias_mora: 3, estatus: "APROBADA", revisada_en: "2026-01-01", revisada_por: "Val" },
    { id_propuesta: "VTA-0301", usuario: "Ana", comprador: "Cia", tipo_venta: "JyP", capital: 2000, centavos: 0.26, valor_venta: 520, dias_mora: 4, estatus: "EN VENTA", revisada_en: "2026-01-01", revisada_por: "Val" },
  ];
  const ctx = await ctxMontaje({ filas: () => props, rpc: () => [] });
  const c = cont();
  await (await import("../modulos/subbases/subbases.js")).default.montar(c, ctx);
  const kpis = [...c.querySelectorAll(".kpi")].map((k) => k.textContent);
  assert.ok(kpis.some((t) => t.includes("Por generar") && /1/.test(t)));
  assert.ok(kpis.some((t) => t.includes("En venta") && /1/.test(t)));
  // Sólo la APROBADA está en la tabla
  assert.ok(fila(c, "VTA-0300"));
  assert.ok(!fila(c, "VTA-0301"));
  // Al marcar "Incluir ya generadas" aparece la EN VENTA
  c.querySelector('input[type="checkbox"]').click();
  await esperar(0);
  assert.ok(fila(c, "VTA-0301"));
});

// ---------- Usuarios ----------
test("Usuarios: pinta la tabla y filtra por búsqueda", async () => {
  const usuarios = [
    { user_id: "u1", email: "ana@exitus.com", nombre: "Ana", rol: "vendedor", activo: true, creado: "2026-01-01" },
    { user_id: "u2", email: "luis@exitus.com", nombre: "Luis", rol: "validador", activo: false, creado: "2026-01-02" },
  ];
  const ctx = await ctxMontaje({ rpc: (fn) => (fn === "admin_usuarios" ? usuarios : null) });
  const c = cont();
  await (await import("../modulos/usuarios/usuarios.js")).default.montar(c, ctx);
  assert.ok([...c.querySelectorAll("input")].some((i) => i.value === "ana@exitus.com"));
  assert.ok([...c.querySelectorAll("input")].some((i) => i.value === "luis@exitus.com"));
  const buscar = [...c.querySelectorAll("input")].find((i) => i.placeholder.includes("Buscar correo"));
  buscar.value = "luis";
  buscar.dispatchEvent(new Event("input"));
  assert.ok(![...c.querySelectorAll("input")].some((i) => i.value === "ana@exitus.com"));
  assert.ok([...c.querySelectorAll("input")].some((i) => i.value === "luis@exitus.com"));
});

// ---------- Portal del comprador ----------
test("Portal: Inicio muestra el menú y los contadores", async () => {
  const ctx = await ctxMontaje({
    rpc: (fn) => (fn === "portal_inicio" ? { comprador: "ACME", propuestas: 2, propuestas_pendientes: 1, compras: 3, monto_compras: 15000, solicitudes_abiertas: 1 } : null),
    perfil: { rol: "comprador", nombre: "ACME" },
  });
  const c = cont();
  const portal = await import("../modulos/portal/portal.js");
  const inicio = portal.modulos.find((m) => m.id === "inicio");
  await inicio.montar(c, ctx);
  assert.ok(c.textContent.includes("Hola, ACME"));
  assert.ok(c.textContent.includes("Solicitar nueva compra"));
  assert.ok(c.textContent.includes("por responder"));
});

test("Portal: Mis compras calcula etapas, plazo y fecha de entrega", async () => {
  const ctx = await ctxMontaje({
    rpc: (fn) => {
      if (fn === "portal_compras") return [{
        folio: "VTA-0300", fecha_venta: "2026-01-01", con_detalle: true, creditos: 10, capital: 100000, monto_venta: 26000,
        tipo: "JyP", estado: "JALISCO", documentos: 0, estatus_md: "En Proceso",
        fecha_inicio_md: new Date().toISOString().slice(0, 10),
      }];
      if (fn === "plazos_etapas") return [
        { etapa: "md", nombre: "MD", dias: 2, orden: 1 },
        { etapa: "doc", nombre: "Documentos", dias: 15, orden: 2 },
        { etapa: "juridico", nombre: "Jurídico", dias: 10, orden: 3 },
        { etapa: "cierre", nombre: "Cierre", dias: 5, orden: 4 },
      ];
      return null;
    },
    perfil: { rol: "comprador" },
  });
  const c = cont();
  const portal = await import("../modulos/portal/portal.js");
  const compras = portal.modulos.find((m) => m.id === "compras");
  await compras.montar(c, ctx);
  assert.ok(c.textContent.includes("VTA-0300"));
  assert.ok(c.textContent.includes("Compra registrada"));
  assert.ok(/día \d+ de \d+/.test(c.textContent), "muestra el día del plazo actual");
  assert.ok(c.textContent.includes("Fecha estimada de guía de entrega"));
  const pasos = c.querySelectorAll(".pt-pasos li");
  assert.equal(pasos.length, 5); // compra + 4 etapas
});

// ---------- Funnel ----------
test("Funnel: embudo, atraso y edición de una venta", async () => {
  const ventas = [
    {
      folio: "VTA-0300", mes: "Enero 2026", comprador: "Cia", capital: 1000, monto_venta: 260, estado: "JALISCO", tipo: "J&P",
      vendedor: "Ana", estatus_venta: "Vendida", estatus_md: "En Proceso", fecha_limite_md: "2000-01-01", actualizado: "2026-01-01T10:00:00Z", es_mia: true, id_propuesta: "VTA-0300"
    },
  ];
  const ctx = await ctxMontaje({ rpc: (fn) => (fn === "funnel_lista" ? ventas : null), tieneRol: () => true });
  const c = cont();
  await (await import("../modulos/funnel/funnel.js")).default.montar(c, ctx);
  assert.ok(c.textContent.includes("VTA-0300"));
  // MD vencida → hay alerta de atraso
  const kA = [...c.querySelectorAll(".kpi")].find((k) => k.textContent.includes("En atraso"));
  assert.ok(/1/.test(kA.textContent));
  // Abrir el detalle
  visibles(c).find((tr) => tr.textContent.includes("VTA-0300")).dispatchEvent(new Event("click", { bubbles: true }));
  await esperar(5);
  const det = c.querySelector(".fun-det");
  assert.ok(!det.hidden);
  assert.ok(det.textContent.includes("VTA-0300"));
  assert.ok(det.textContent.includes("Comentarios"));
  assert.ok(det.textContent.includes("Vendedor responsable"));
});

test("Funnel: filtro por tipo de venta, comentarios y fechas automáticas", async () => {
  const base = {
    mes: "Enero 2026", capital: 1000, monto_venta: 260, estado: "JALISCO", estatus_venta: "Vendida",
    estatus_md: "En Proceso", actualizado: "2026-01-01T10:00:00Z", es_mia: true, vendedor_user: "u1", vendedor: "Ana"
  };
  const ventas = [
    { ...base, folio: "VTA-0401", tipo: "J&P", comprador: "Uno", fecha_limite_md: "2999-01-01" },
    { ...base, folio: "VTA-0402", tipo: "Dual", comprador: "Dos", n_comentarios: 2 },
    { ...base, folio: "VTA-0403", tipo: "Grupal", comprador: "Tres", vendedor_user: null, vendedor: "Rubén" },
  ];
  const llamadas = [];
  const ctx = await ctxMontaje({
    rpc: (fn, args) => {
      llamadas.push([fn, args]);
      if (fn === "funnel_lista") return ventas;
      if (fn === "funnel_comentarios_lista") return [{ id: 1, autor: "Aux", texto: "Falta comprobante", fecha: "2026-01-02T10:00:00Z", mio: false }];
      return null;
    },
    tieneRol: () => false, esAdmin: false,
  });
  const c = cont();
  await (await import("../modulos/funnel/funnel.js")).default.montar(c, ctx);
  const selTipo = [...c.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "Dual"));
  selTipo.value = "Dual"; selTipo.dispatchEvent(new Event("change"));
  assert.deepEqual(visibles(c).map((tr) => tr.textContent).filter((t) => t.includes("VTA-")).map((t) => t.match(/VTA-\d+/)[0]), ["VTA-0402"]);
  assert.ok(c.textContent.includes("💬2"));
  fila(c, "VTA-0402").dispatchEvent(new Event("click", { bubbles: true }));
  await esperar(5);
  const det = c.querySelector(".fun-det");
  assert.ok(det.textContent.includes("Falta comprobante"));
  // fechas límite: automáticas (deshabilitadas) para quien no es maestro
  const fechas = [...det.querySelectorAll("input[type=date]")].filter((i) => /Automática/.test(i.title));
  assert.equal(fechas.length, 4);
  assert.ok(fechas.every((i) => i.disabled));
  // el vendedor ya no es un campo editable
  assert.ok(!llamadas.some(([fn]) => fn === "funnel_vendedores"));
  // ventas sin usuario aparecen marcadas
  selTipo.value = ""; selTipo.dispatchEvent(new Event("change"));
  assert.ok(fila(c, "VTA-0403").textContent.includes("sin usuario"));
});

// ---------- Compradores ----------
test("Compradores: pestaña de plazos suma los días de las etapas", async () => {
  const ctx = await ctxMontaje({
    rpc: (fn) => (fn === "plazos_etapas" ? [
      { etapa: "md", nombre: "MD", dias: 2, orden: 1 },
      { etapa: "doc", nombre: "Documentos", dias: 15, orden: 2 },
    ] : fn === "compradores_lista" ? [] : fn === "compradores_nombres_funnel" ? [] : fn === "solicitudes_lista" ? [] : null),
    esAdmin: true,
  });
  const c = cont();
  await (await import("../modulos/compradores/compradores.js")).default.montar(c, ctx);
  [...c.querySelectorAll(".cmp-tabs button")].find((b) => b.textContent.includes("Plazos")).click();
  await esperar(5);
  assert.ok(c.textContent.includes("17 días de la compra al cierre"));
});

// ---------- Restituciones ----------
test("Restituciones: valida un crédito y lista el historial", async () => {
  const ctx = await ctxMontaje({
    rpc: (fn) => (fn === "validar_restitucion" ? {
      tipo: "JyP", clave: "V1", buscado: "V1", capital: 1000, integrantes: 1, dias: 10, estados: "JALISCO", municipios: "G",
      vendido: true, bloqueado: false, id_propuesta: "VTA-0300", estatus_propuesta: "APROBADA", usuario_propuesta: "Ana", disponible_en_base: false,
      venta: { folio: "VTA-0300", id_propuesta: "VTA-0300", comprador: "Jonathan", vendedor: "Victor", tipo: "JyP", estatus_venta: "Vendida", fecha_venta: "2026-11-10", capital: 5000, monto_venta: 1300, centavos: 0.26, partidas: 31, restringida: false },
    } : null),
    filas: (t) => (t === "restituciones" ? [{ id_restitucion: "RST-0001", fecha: "2026-01-01", usuario: "Ana", motivo: "Liquidado", clave_original: "V0", capital_original: 100, clave_reemplazo: "V1", capital_reemplazo: 120, diferencia: 20, tipo_cartera: "JyP" }] : []),
  });
  const c = cont();
  await (await import("../modulos/restituciones/restituciones.js")).default.montar(c, ctx);
  assert.ok(c.textContent.includes("RST-0001"));
  const inTexto = [...c.querySelectorAll("input")].find((i) => i.placeholder.includes("vReference"));
  inTexto.value = "V1";
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Validar en bases")).click();
  await esperar(5);
  assert.ok(c.querySelector(".rst-ficha").textContent.includes("VTA-0300"));
  const venta = c.querySelector(".rst-venta").textContent;
  assert.ok(venta.includes("Jonathan") && venta.includes("Victor") && venta.includes("26¢") && venta.includes("Vendida"));
  const buscar = [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Buscar reemplazo"));
  assert.equal(buscar.disabled, false);
});

test("Restituciones: elige venta y luego el grupo de la lista", async () => {
  const llamadas = [];
  const ctx = await ctxMontaje({
    rpc: (fn, args) => {
      llamadas.push([fn, args]);
      if (fn === "restitucion_ventas") return [
        { folio: "VTA-0100", comprador: "Lic. X", vendedor: "Sandibel", partidas: 2, origen: "histórico" },
        { folio: "VTA-0301", comprador: "Jonathan", vendedor: "Victor", partidas: 31, origen: "página" }];
      if (fn === "restitucion_partidas") return [
        { tipo: "Grupal", clave: "G100", nombre: "LAS ROSAS", integrantes: 5, capital: 20000, saldo_total: 25000, dias: 300 },
        { tipo: "Grupal", clave: "G200", nombre: "EL SOL", integrantes: 4, capital: 9000, saldo_total: 9500, dias: 200, restituido: "RST-0001" }];
      if (fn === "validar_restitucion") return {
        tipo: "Grupal", clave: args.p_texto, buscado: args.p_texto, capital: 20000, integrantes: 5,
        vendido: true, bloqueado: false, disponible_en_base: false, venta: { folio: "VTA-0100", historico: true, restringida: false }
      };
      return null;
    },
    filas: () => [],
  });
  const c = cont();
  await (await import("../modulos/restituciones/restituciones.js")).default.montar(c, ctx);
  const busca = [...c.querySelectorAll("input")].find((i) => i.placeholder.includes("Folio, comprador"));
  busca.value = "sandibel"; busca.dispatchEvent(new window.Event("input"));
  await esperar(5);
  assert.deepEqual(llamadas.find(([f]) => f === "restitucion_partidas")[1], { p_folio: "VTA-0100" });
  const botones = [...c.querySelectorAll("button")].filter((b) => b.textContent === "Elegir");
  assert.equal(botones.length, 1, "el grupo ya restituido no se puede elegir");
  botones[0].click(); await esperar(5);
  assert.deepEqual(llamadas.find(([f]) => f === "validar_restitucion")[1], { p_texto: "G100" });
  assert.ok(c.querySelector(".rst-ficha").textContent.includes("G100"));
});

test("Restituciones: llega desde Ventas duplicadas con la venta y el grupo", async () => {
  const llamadas = [];
  location.hash = "#/restituciones?venta=VTA-0205&clave=G199051";
  const ctx = await ctxMontaje({
    perfil: { rol: "admin" },
    rpc: (fn, args) => {
      llamadas.push([fn, args]);
      if (fn === "restitucion_ventas") return [{ folio: "VTA-0180", partidas: 12 }, { folio: "VTA-0205", partidas: 3 }];
      if (fn === "restitucion_partidas") return [{ tipo: "Grupal", clave: "G199051", integrantes: 6, capital: 17879 }];
      if (fn === "validar_restitucion") return {
        tipo: "Grupal", clave: "G199051", buscado: "G199051", capital: 17879, vendido: true, bloqueado: false,
        venta: { folio: "VTA-0180", historico: true, restringida: false }
      };
      return null;
    },
    filas: () => [],
  });
  const c = cont();
  await (await import("../modulos/restituciones/restituciones.js")).default.montar(c, ctx);
  await esperar(10);
  assert.ok(!c.textContent.includes("⚠ Ventas duplicadas"), "ya no hay panel de duplicados");
  assert.ok(!llamadas.some(([f]) => f === "ventas_duplicadas"));
  assert.deepEqual(llamadas.find(([f]) => f === "restitucion_partidas")[1], { p_folio: "VTA-0205" });
  assert.deepEqual(llamadas.find(([f]) => f === "validar_restitucion")[1], { p_texto: "G199051" });
  assert.equal([...c.querySelectorAll("select")].find((x) => [...x.options].some((o) => o.value === "Venta duplicada")).value, "Venta duplicada");
  location.hash = "";
});

test("Restituciones: crédito de una venta histórica", async () => {
  const ctx = await ctxMontaje({
    rpc: (fn) => (fn === "validar_restitucion" ? {
      tipo: "Grupal", clave: "G1", buscado: "G1", capital: 900, integrantes: 3, dias: 200, vendido: true, bloqueado: false, disponible_en_base: true,
      venta: { folio: "VTA-0100", comprador: "Lic. X", vendedor: "Sandibel", historico: true, archivo: "base_completa.xlsx", otras_ventas: ["VTA-0050"], restringida: false },
    } : null),
    filas: () => [],
  });
  const c = cont();
  await (await import("../modulos/restituciones/restituciones.js")).default.montar(c, ctx);
  [...c.querySelectorAll("input")].find((i) => i.placeholder.includes("vReference")).value = "G1";
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Validar en bases")).click();
  await esperar(5);
  const ficha = c.querySelector(".rst-ficha");
  assert.ok(ficha.classList.contains("bien"));
  assert.ok(ficha.textContent.includes("Vendido en VTA-0100") && ficha.textContent.includes("VTA-0050") && ficha.textContent.includes("base_completa.xlsx"));
  assert.equal([...c.querySelectorAll("button")].find((b) => b.textContent.includes("Buscar reemplazo")).disabled, false);
});

test("Restituciones: venta vieja que ya no viene en la base y sin capital", async () => {
  const llamadas = [];
  const ctx = await ctxMontaje({
    rpc: (fn, args) => {
      llamadas.push([fn, args]);
      if (fn === "validar_restitucion") return {
        tipo: "JyP", clave: "1000123456-1", buscado: "1000123456-1", en_base: false, capital: null,
        integrantes: null, dias: null, vendido: true, bloqueado: false, disponible_en_base: false, estatus_base: "No está en la base del mes",
        venta: { folio: "VTA-0035", comprador: "Lic. Y", vendedor: "Rubén", historico: true, archivo: "base_completa.xlsx", restringida: false },
        detalle_historico: {
          folio: "VTA-0035", creditos: 1, capital: null, saldo_total: 52000.5, dias: 400,
          filas: [{ vreference: "1000123456-1", nombre: "PEREZ LUIS", saldo_total: 52000.5, dias: 400, ult_pago: "2025-04-28" }]
        }
      };
      if (fn === "sugerir_restitucion") return [{ clave: "1000999999-9", integrantes: 1, capital: 15100, diferencia: 100, dias: 200 }];
      if (fn === "aplicar_restitucion") return { id_restitucion: "RST-0009", original: "1000123456-1", reemplazo: "1000999999-9", diferencia: 100, id_propuesta: "RST-0009", propuesta_nueva: true };
      return null;
    },
    filas: () => [],
  });
  const c = cont();
  await (await import("../modulos/restituciones/restituciones.js")).default.montar(c, ctx);
  [...c.querySelectorAll("input")].find((i) => i.placeholder.includes("vReference")).value = "1000123456-1";
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Validar en bases")).click();
  await esperar(5);
  assert.ok(c.querySelector(".rst-ficha").textContent.includes("ya no viene en la base del mes"));
  const det = c.querySelector(".rst-detalle").textContent;
  assert.ok(det.includes("PEREZ LUIS") && det.includes("2025-04-28") && det.includes("Saldo total"));
  const buscar = [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Buscar reemplazo"));
  assert.equal(buscar.disabled, true, "sin capital no se puede buscar");
  const cap = [...c.querySelectorAll("input")].find((i) => i.placeholder.includes("Capital del crédito"));
  assert.equal(cap.closest("[hidden]"), null);
  cap.value = "15000"; cap.dispatchEvent(new window.Event("input"));
  assert.equal(buscar.disabled, false);
  buscar.click(); await esperar(5);
  const sug = llamadas.find(([f]) => f === "sugerir_restitucion");
  assert.equal(sug[1].p_capital, 15000);
});

// ---------- Bases ----------
test("Bases: pinta las cargas recibidas", async () => {
  const ctx = await ctxMontaje({ filas: () => [{ cartera: "JyP", archivo: "Base JyP.csv", filas: 100, usuario: "Ana", cargado: "2026-01-01" }] });
  const c = cont();
  await (await import("../modulos/cargas/cargas.js")).default.montar(c, ctx);
  assert.ok(c.textContent.includes("Base JyP.csv"));
});

// ---------- Exclusiones, portal (interés, ofertas, lealtad, noticias) ----------
test("Exclusiones: del archivo de gestiones sólo cuentan las promesas, una por referencia con la fecha más reciente", async () => {
  const { extraerExclusiones, aFecha } = await import("../modulos/cargas/exclusiones.js");
  const r = extraerExclusiones([
    ["vReference", "FechaGestion", "Descripcion_Resultado", "Monto"],
    ["a1", "10/11/2026", "PROMESA DE PAGO", "500"],
    ["A1", "2026-11-20", "Promesa de pago", "700"],
    ["B2", "2026-11-21", "NO CONTESTA", ""],
    ["C3", "46345", "CONVENIO", "$1,200"],
    ["", "2026-11-21", "PROMESA", ""],
  ], "promesa");
  assert.equal(r.filas.length, 2);
  const a1 = r.filas.find((f) => f.ref === "A1");
  assert.equal(a1.fecha, "2026-11-20");
  assert.equal(a1.monto, 700);
  assert.equal(r.filas.find((f) => f.ref === "C3").monto, 1200);
  assert.equal(r.descartadas, 2);
  assert.equal(r.columnas.resultado, "Descripcion_Resultado");
  assert.equal(aFecha("05/03/26"), "2026-03-05");
  // lista negra sin encabezado: primera columna
  const ln = extraerExclusiones([["X-1"], ["x-2"], ["X-1"]], "lista_negra");
  assert.deepEqual(ln.filas.map((f) => f.ref).sort(), ["X-1", "X-2"]);
});

test("Bases: muestra las exclusiones y su interruptor", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "exclusiones_resumen") return [{ origen: "promesa", cargados: 10, vigentes: 8, jyp_fuera: 5, grupos_fuera: 1, activo: true }];
      if (fn === "config_lista") return [{ clave: "excluir_promesas", valor: true }, { clave: "excluir_lista_negra", valor: false }, { clave: "dias_promesa", valor: 15 }];
      return null;
    },
  });
  const c = cont();
  await (await import("../modulos/cargas/cargas.js")).default.montar(c, ctx);
  assert.ok(c.textContent.includes("Promesas de pago"));
  assert.ok(c.textContent.includes("fuera de la base: 5 JyP y 1 grupos"));
  const sw = c.querySelector('[data-origen="lista_negra"] .excl-sw');
  assert.equal(sw.checked, false);
  sw.checked = true; sw.dispatchEvent(new window.Event("change"));
  await esperar(5);
  assert.ok(llam.some(([f, a]) => f === "config_guardar" && a.p_clave === "excluir_lista_negra" && a.p_valor === true));
});

test("Portal: Inicio muestra nivel de lealtad y casos de éxito", async () => {
  const ctx = await ctxMontaje({
    rpc: (fn) => (fn === "portal_inicio" ? { comprador: "ACME", propuestas: 0, propuestas_pendientes: 0, compras: 3, monto_compras: 15000, solicitudes_abiertas: 0 }
      : fn === "portal_mi_nivel" ? {
        activo: true, nivel: "Bronce", color: "#b0773b", compras_12m: 3, monto_12m: 150000, beneficios: "Medio centavo de descuento",
        siguiente: { nivel: "Plata", faltan_compras: 1, faltan_monto: 150000, beneficios: "1 centavo" }
      }
        : fn === "portal_noticias" ? [{ id: 1, titulo: "Sentencia favorable", resumen: "Recuperación en 90 días", contenido: "Detalle", categoria: "Caso de éxito", fecha: "2026-11-20" }]
          : null),
    perfil: { rol: "comprador", nombre: "ACME" },
  });
  const c = cont();
  await (await import("../modulos/portal/portal.js")).modulos.find((m) => m.id === "inicio").montar(c, ctx);
  await esperar(5);
  assert.ok(c.textContent.includes("Bronce"));
  assert.ok(c.textContent.includes("Para nivel Plata"));
  assert.ok(c.textContent.includes("Sentencia favorable"));
});

test("Portal: propuesta pendiente muestra interés de otros compradores y permite ofertar", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "portal_propuestas") return [{ folio: "VTA-0400", situacion: "PENDIENTE", creditos: 10, capital: 100000, precio: null, tipo: "J&P", estados: "Jalisco", publicada_en: "2026-11-20" }];
      if (fn === "portal_config") return { ver_interes: true, ofertas: true, lealtad: true };
      if (fn === "portal_mis_ofertas") return [];
      if (fn === "portal_interes") return { activo: true, solicitudes: 2, propuestas: 0, por_estado: [{ estado: "Jalisco", compradores: 2 }] };
      if (fn === "portal_ofertar") return { id: 1, monto: 15000, capital: 100000 };
      return null;
    },
    perfil: { rol: "comprador", nombre: "ACME" },
  });
  const c = cont();
  await (await import("../modulos/portal/portal.js")).modulos.find((m) => m.id === "propuestas").montar(c, ctx);
  await esperar(10);
  assert.ok(c.textContent.includes("2 comprador(es) más buscan cartera"));
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Ofertar mi precio")).click();
  const inp = c.querySelector(".pt-oferta-form input[type=number]");
  inp.value = "15"; inp.dispatchEvent(new window.Event("input"));
  assert.ok(c.textContent.includes("15,000"));
  [...c.querySelectorAll("button")].find((b) => b.textContent === "Enviar oferta").click();
  await esperar(5);
  const of = llam.find(([f]) => f === "portal_ofertar");
  assert.equal(of[1].p_folio, "VTA-0400");
  assert.equal(of[1].p_centavos, 0.15);
});

test("Compradores: responde una oferta con contraoferta", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "ofertas_lista") return [{
        id: 7, folio: "VTA-0400", comprador: "ACME", nivel: "Plata", centavos: 0.12, capital: 100000, monto: 12000,
        centavos_propuesta: 0.16, precio_propuesta: 16000, estatus: "NUEVA", fecha: "2026-11-20"
      }];
      return fn.endsWith("_lista") || fn === "compradores_nombres_funnel" ? [] : null;
    },
    esAdmin: true,
  });
  const c = cont();
  await (await import("../modulos/compradores/compradores.js")).default.montar(c, ctx);
  [...c.querySelectorAll(".cmp-tabs button")].find((b) => b.textContent.includes("Ofertas")).click();
  await esperar(5);
  assert.ok(c.textContent.includes("12 ¢"));
  fila(c, "VTA-0400").click();
  const contra = c.querySelector('.cmp-panel input[type=number]');
  contra.value = "14";
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Contraofertar")).click();
  await esperar(5);
  const r = llam.find(([f]) => f === "oferta_responder");
  assert.equal(r[1].p_estatus, "CONTRAOFERTA");
  assert.equal(r[1].p_contra, 0.14);
});

test("Ventas duplicadas: clic en una venta abre la ventana y restituye en esa venta", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "ventas_duplicadas") return [{
        tipo: "Grupal", clave: "G199051", n_ventas: 2, revision: "Pendiente", integrantes_repetidos: 6,
        ventas: [{ folio: "VTA-0180", comprador: "LUIS HERNANDEZ", visible: true }, { folio: "VTA-0214", comprador: "ARROYO SALGADO", visible: true }]
      }];
      if (fn === "validar_restitucion") return {
        tipo: "Grupal", clave: "G199051", buscado: "G199051", capital: 20000, integrantes: 6, dias: 100,
        estados: "México", vendido: true, bloqueado: false, en_base: true
      };
      if (fn === "sugerir_restitucion") return [{ clave: "G555", integrantes: 5, estados: "México", municipios: "X", dias: 90, capital: 20500, diferencia: 500 }];
      if (fn === "aplicar_restitucion") return { id_restitucion: "RST-0009", original: "G199051", reemplazo: "G555", diferencia: 500, id_propuesta: "RST-0009", propuesta_nueva: true };
      return null;
    },
    perfil: { rol: "admin" },
  });
  const c = cont();
  await (await import("../modulos/duplicados/duplicados.js")).default.montar(c, ctx);
  [...c.querySelectorAll("button")].find((b) => b.textContent.startsWith("VTA-0214")).click();
  await esperar(10);
  const ven = document.querySelector(".ventana.dup-rst");
  assert.ok(ven, "abre la ventana");
  assert.ok(ven.textContent.includes("Se queda en") && ven.textContent.includes("VTA-0180"));
  [...ven.querySelectorAll("button")].find((b) => b.textContent === "Usar este").click();
  await esperar(5);
  [...document.querySelectorAll(".ventana button")].find((b) => b.textContent === "Aplicar").click();
  await esperar(10);
  const ap = llam.find(([f]) => f === "aplicar_restitucion");
  assert.equal(ap[1].p_folio, "VTA-0214");
  assert.equal(ap[1].p_motivo, "Venta duplicada");
  assert.ok(!document.querySelector(".ventana.dup-rst"), "se cierra al aplicar");
  document.querySelectorAll(".velo").forEach((v) => v.remove());
});

// ---------- Carpeta del cliente y aviso a expedientes ----------
test("Carpeta del cliente: apartados por documento, avance y aviso a expedientes", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => { llam.push([fn, a]); return fn === "expedientes_aviso_datos" ? { aviso: null, para: ["exp@x.mx"], saludo: "Pamela Ingrid" } : null; },
    filas: (t) => (t === "funnel_documentos" ? [{ id: 1, folio: "VTA-0400", tipo: "ine", nombre: "INE.pdf", ruta: "VTA-0400/ine/1_INE.pdf", mime: "application/pdf" }] : []),
  });
  let cuerpo = null;
  ctx.sb.functions.invoke = async (_, { body }) => { cuerpo = body; return { data: { ok: true, para: ["exp@x.mx"], registros: 12 }, error: null }; };
  const { bloqueCarpeta, DOCS_CARPETA, nombreCarpeta } = await import("../modulos/funnel/carpeta.js");
  const f = { folio: "VTA-0400", comprador: "José Pérez & Asoc.", estatus_venta: "Vendida", id_propuesta: "VTA-0400" };
  const el = bloqueCarpeta(ctx, f, { editable: true });
  document.body.append(el);
  await esperar(10);
  assert.equal(el.querySelectorAll(".car-item .doc-bloque").length, DOCS_CARPETA.length);
  for (const [k] of DOCS_CARPETA) assert.ok(el.querySelector(`.doc-bloque[data-tipo="${k}"]`), k);
  assert.ok(el.textContent.includes("Layout para solicitud de expedientes") && el.textContent.includes("Base final"));
  assert.ok(el.querySelector(".car-prog").textContent.includes("de 6"));
  assert.equal(nombreCarpeta(f), "VTA-0400_Jose_Perez_Asoc.");
  [...el.querySelectorAll("button")].find((b) => b.textContent.includes("Avisar a expedientes")).click();
  await esperar(10);
  assert.deepEqual(cuerpo, { accion: "expedientes", folio: "VTA-0400" });
  el.remove();
});

test("Funnel · Restitución: muestra montos original vs restituido y la base cargada", async () => {
  const ctx = await ctxMontaje({
    rpc: (fn) => (fn === "funnel_restitucion"
      ? { creditos: 7, monto_original: 179856.06, monto_restituido: 158216.59, diferencia: -21639.47, folios: ["RST-0018"],
          fuera_tolerancia: 5, creditos_sin_reemplazo: 11, sin_reemplazo: 98003.82 } : null),
    filas: (t) => (t === "funnel_documentos" ? [{ id: 9, folio: "VTA-0262", tipo: "restitucion", nombre: "VTA-0262_Base.xlsx",
      ruta: "VTA-0262/restitucion/1_VTA-0262_Base.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }] : []),
  });
  const { bloqueRestitucion } = await import("../modulos/funnel/carpeta.js");
  const el = bloqueRestitucion(ctx, { folio: "VTA-0262" }, { editable: false });
  document.body.append(el);
  await esperar(10);
  assert.equal(el.hidden, false);
  assert.ok(el.querySelector('.doc-bloque[data-tipo="restitucion"]'));
  assert.ok(el.textContent.includes("VTA-0262_Base.xlsx"));
  assert.ok(el.textContent.includes("RST-0018") && el.textContent.includes("Monto original restituido"));
  assert.ok(el.textContent.includes("Fuera de ±$3,000") && el.textContent.includes("Sin expediente sin reemplazo"));
  el.remove();
});

test("Funnel · Restitución: venta sin restituciones queda oculta", async () => {
  const ctx = await ctxMontaje({ rpc: () => ({ creditos: null }) });
  const { bloqueRestitucion } = await import("../modulos/funnel/carpeta.js");
  const el = bloqueRestitucion(ctx, { folio: "VTA-0500" }, { editable: true });
  document.body.append(el);
  await esperar(10);
  assert.equal(el.hidden, true);
  el.remove();
});

test("Aviso a expedientes sin correo de Microsoft 365: ofrece mandarlo desde Outlook", async () => {
  const ctx = await ctxMontaje({ rpc: () => null });
  ctx.sb.functions.invoke = async () => ({ data: null, error: { message: "x", context: { json: async () => ({ error: "No configurado", sin_configurar: true }) } } });
  let pregunta = null;
  ctx.ui = { ...ctx.ui, confirmar: async (t, m) => { pregunta = m; return false; } };
  const { avisarExpedientes } = await import("../modulos/funnel/carpeta.js");
  const ok = await avisarExpedientes(ctx, { folio: "VTA-0400" });
  assert.equal(ok, false);
  assert.ok(pregunta.includes("Outlook"));
});

test("Portal ⚙️: guarda el correo y saludo de expedientes", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]); return fn === "config_lista"
        ? [{ clave: "expedientes_aviso", valor: true }, { clave: "expedientes_correo", valor: "" }, { clave: "expedientes_nombre", valor: "Pamela Ingrid" }] : null;
    }
  });
  const { ajustesPortal } = await import("../modulos/compradores/extras.js");
  const c = cont();
  await ajustesPortal(ctx, c);
  const correo = c.querySelector('[data-clave="expedientes_correo"]');
  correo.value = "pamela@exitus.test";
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Guardar")).click();
  await esperar(5);
  assert.ok(llam.some(([f, a]) => f === "config_guardar" && a.p_clave === "expedientes_correo" && a.p_valor === "pamela@exitus.test"));
  assert.ok(llam.some(([f, a]) => f === "config_guardar" && a.p_clave === "expedientes_nombre" && a.p_valor === "Pamela Ingrid"));
});

// ---------- Compras por comprador y Tienda ----------
test("Compradores: compras del año, zonas y armar paquete con sus zonas", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "compradores_resumen") return [{
        clave: "N:ARROYO", comprador: "ARROYO SALGADO", registrado: false, ventas: 7, capital: 1248610, monto: 254000,
        centavos: 0.2034, meses: [0, 0, 47000, 34000, 43000, 0, 0, 30000, 35000, 35000, 30000, 0], tipo_principal: "Grupal", primera: "2026-03-02", ultima: "2026-11-10",
        estados: [{ estado: "Mexico", capital: 1000000, creditos: 200 }, { estado: "Puebla", capital: 248610, creditos: 40 }],
        municipios: [{ municipio: "Ixtapaluca", estado: "Mexico", capital: 365795, creditos: 32 }], detalle: [{ folio: "VTA-0214", fecha: "2026-11-10", tipo: "Grupal", capital: 150000, monto: 30000 }]
      }];
      if (fn === "paquetes_lista") return [];
      if (fn === "paquete_vista_previa") return { capital: 500000, creditos: 80, grupos: 12, municipios: 1, dias: 120 };
      return fn.endsWith("_lista") ? [] : null;
    },
    esAdmin: true, perfil: { rol: "admin" },
  });
  const c = cont();
  await (await import("../modulos/compradores/compradores.js")).default.montar(c, ctx);
  [...c.querySelectorAll(".cmp-tabs button")].find((b) => b.textContent.includes("Compras del año")).click();
  await esperar(10);
  assert.equal(llam.find(([f]) => f === "compradores_resumen")[1].p_anio, new Date().getFullYear());
  assert.ok(c.textContent.includes("ARROYO SALGADO") && c.textContent.includes("Mexico 80%"));
  assert.ok(c.querySelectorAll(".cmp-mes-col").length >= 12);
  fila(c, "ARROYO SALGADO").click();
  assert.ok(c.textContent.includes("Municipios recurrentes") && c.textContent.includes("VTA-0214"));
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Armar paquete con sus zonas")).click();
  await esperar(10);
  const tit = c.querySelector(".cmp-panel input.campo");
  assert.ok(tit.value.includes("Grupal Mexico"));
  assert.ok(c.textContent.includes("Disponible hoy con esos filtros"));
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Guardar")).click();
  await esperar(5);
  const g = llam.find(([f]) => f === "paquete_guardar")[1].p;
  assert.equal(g.tipo, "Grupal"); assert.deepEqual(g.estados, ["Mexico"]); assert.deepEqual(g.municipios, ["Ixtapaluca"]);
});

test("Portal: Tienda muestra recomendados y paquetes y pide una propuesta", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "portal_tienda") return {
        descuento_centavos: 0.01, mi_centavos: 0.2, mi_capital_promedio: 200000,
        recomendados: [{
          tipo: "Grupal", estado: "Mexico", municipios: ["Ixtapaluca"], ventas: 3, capital_comprado: 600000,
          disponible: { capital: 900000, creditos: 150, grupos: 20, dias: 200 }, disponible_estado: { capital: 5000000, creditos: 900, grupos: 120 }
        }],
        populares: [],
        paquetes: [{
          id: 5, titulo: "JyP Veracruz 90+", tipo: "JyP", estados: ["Veracruz"], municipios: [], capital: 1000000, centavos: 0.15,
          centavos_lealtad: 0.14, destacado: true, disponible: { capital: 3000000, creditos: 400, dias: 300 }
        }]
      };
      if (fn === "portal_pedir_paquete") return 77;
      return null;
    },
    perfil: { rol: "comprador", nombre: "ACME" },
  });
  const { modulos } = await import("../modulos/portal/portal.js");
  const c = cont();
  await modulos.find((m) => m.id === "tienda").montar(c, ctx);
  assert.ok(c.textContent.includes("Para ti, según tus compras") && c.textContent.includes("Grupos en Mexico"));
  assert.ok(c.textContent.includes("JyP Veracruz 90+") && c.textContent.includes("14 ¢ con tu nivel"));
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Lo quiero")).click();
  [...c.querySelectorAll("button")].find((b) => b.textContent === "Pedir propuesta").click();
  await esperar(5);
  assert.deepEqual(llam.find(([f]) => f === "portal_pedir_paquete")[1].p.paquete_id, 5);
  assert.ok(c.textContent.includes("solicitud #77"));
});

test("Compras del año: el detalle se abre debajo del comprador tocado y se cierra al tocarlo otra vez", async () => {
  const fila2 = (n) => ({
    clave: `N:${n}`, comprador: n, registrado: false, ventas: 1, capital: 100, monto: 20, centavos: 0.2, meses: Array(12).fill(0),
    estados: [{ estado: "Mexico", capital: 100, creditos: 1 }], municipios: [], detalle: [{ folio: `F-${n}` }]
  });
  const ctx = await ctxMontaje({ rpc: (fn) => (fn === "compradores_resumen" ? [fila2("AAA"), fila2("BBB")] : fn.endsWith("_lista") ? [] : null), esAdmin: true });
  const { comprasPorComprador } = await import("../modulos/compradores/analisis.js");
  const c = cont();
  await comprasPorComprador(ctx, c, { maestro: true });
  fila(c, "BBB").click();
  const filas = [...c.querySelectorAll("tbody > tr")];
  const iB = filas.findIndex((r) => r.textContent.includes("BBB") && r.dataset.id);
  assert.ok(filas[iB + 1].classList.contains("cmp-det-fila"), "el detalle va justo debajo");
  assert.ok(filas[iB + 1].textContent.includes("F-BBB"));
  fila(c, "BBB").click();
  assert.equal(c.querySelector(".cmp-det-fila"), null, "se cierra al tocarlo otra vez");
});

test("Tienda: paquetes de $10,000 por estado/municipio, ofertas y carrito", async () => {
  const llam = [];
  const ctx = await ctxMontaje({ rpc: (fn, a) => { llam.push([fn, a]); return fn === "portal_pedir_carrito" ? { solicitudes: [91, 92] } : null; } });
  const cat = {
    activo: true, monto_paquete: 10000, centavos: 0.15, centavos_oferta: 0.1, capital_paquete: 66667, capital_paquete_oferta: 100000, descuento_centavos: 0,
    estados: [
      { tipo: "JyP", estado: "Guerrero", oferta: true, paquetes: 40, capital: 4100000, dias: 900, municipios: [{ municipio: "Acapulco De Juarez", paquetes: 12, creditos: 300, capital: 1250000, dias: 800 }] },
      { tipo: "JyP", estado: "Mexico", oferta: false, paquetes: 30, capital: 2000000, dias: 700, municipios: [{ municipio: "Chalco", paquetes: 5, creditos: 80, capital: 340000, dias: 600 }] },
      { tipo: "Grupal", estado: "Mexico", oferta: false, paquetes: 9, capital: 600000, dias: 300, municipios: [{ municipio: "Ixtapaluca", paquetes: 3, creditos: 40, grupos: 6, capital: 210000, dias: 250 }] }]
  };
  const { paquetesAuto } = await import("../modulos/portal/tienda.js");
  const c = cont();
  paquetesAuto(ctx, c, cat);
  assert.ok(c.textContent.includes("Ofertas") && c.textContent.includes("Guerrero"));
  // oferta → municipios del estado
  c.querySelector(".td-of").click();
  assert.ok(c.textContent.includes("Acapulco De Juarez") && c.textContent.includes("100,000"));
  c.querySelector(".td-muni input").value = "2";
  [...c.querySelectorAll(".td-muni button")].find((b) => b.textContent.includes("Agregar")).click();
  // otro estado normal
  const sel = c.querySelector(".td-filtros select"); sel.value = "Mexico"; sel.dispatchEvent(new window.Event("change"));
  assert.ok(c.textContent.includes("Chalco"));
  [...c.querySelectorAll(".td-muni button")].find((b) => b.textContent.includes("Agregar")).click();
  assert.ok(c.querySelector(".td-carrito").textContent.includes("2 paquete(s)") || c.querySelector(".td-carrito").textContent.includes("3 paquete(s)"));
  [...c.querySelectorAll(".td-carrito button")].find((b) => b.textContent === "Pedir propuesta").click();
  await esperar(5);
  const p = llam.find(([f]) => f === "portal_pedir_carrito")[1].p_lineas;
  assert.deepEqual(p, [{ tipo: "JyP", estado: "Guerrero", municipio: "Acapulco De Juarez", paquetes: 2 }, { tipo: "JyP", estado: "Mexico", municipio: "Chalco", paquetes: 1 }]);
  assert.ok(c.textContent.includes("#91, #92"));
});

test("Compradores › Tienda: configura paquetes automáticos y ve estados en oferta", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "tienda_resumen") return {
        activo: true, monto_paquete: 10000, centavos: 0.15, centavos_oferta: 0.1, oferta_dias: 90,
        estados: [{ estado: "Guerrero", con_venta: false, ventas: 1, ultima: "2026-04-12", vendido: 27932, jyp: 4000000, grupal: 900000, capital: 4900000, paquetes: 49 },
        { estado: "Mexico", con_venta: true, ventas: 59, ultima: "2026-11-20", vendido: 15000000, jyp: 1000, grupal: 2000, capital: 3000, paquetes: 0 }]
      };
      return fn.endsWith("_lista") ? [] : null;
    }, esAdmin: true
  });
  const { tiendaAdmin } = await import("../modulos/compradores/analisis.js");
  const c = cont();
  await tiendaAdmin(ctx, c, true);
  await esperar(10);
  assert.ok(c.textContent.includes("Paquetes automáticos") && c.textContent.includes("Guerrero") && c.textContent.includes("Oferta"));
  assert.ok(/100,000(\.00)? de capital por paquete/.test(c.textContent));
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Guardar")).click();
  await esperar(10);
  assert.ok(llam.some(([f, a]) => f === "config_guardar" && a.p_clave === "tienda_centavos_oferta" && a.p_valor === 0.1));
});

test("Carpeta: los documentos del comprador se comparten entre sus ventas; el pago es por venta", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      return fn === "comprador_documentos" ? (a.p_tipo === "ine" ? [{ id: 9, folio: "VTA-0200", tipo: "ine", nombre: "INE.pdf", ruta: "VTA-0200/ine/1_INE.pdf", mime: "application/pdf", bytes: 1000 }] : []) : null;
    },
    filas: () => [],
  });
  const { bloqueCarpeta } = await import("../modulos/funnel/carpeta.js");
  const el = bloqueCarpeta(ctx, { folio: "VTA-0400", comprador: "ACME", estatus_venta: "Vendida" }, { editable: true });
  document.body.append(el);
  await esperar(10);
  const ine = el.querySelector('.doc-bloque[data-tipo="ine"]');
  assert.ok(ine.textContent.includes("INE.pdf") && ine.textContent.includes("subido en VTA-0200"));
  assert.ok(llam.some(([f, a]) => f === "comprador_documentos" && a.p_tipo === "nda"));
  assert.ok(!llam.some(([f, a]) => f === "comprador_documentos" && a.p_tipo === "comprobante_pago"), "el pago no se comparte");
  assert.ok(el.textContent.includes("Documentos del comprador") && el.textContent.includes("De esta venta"));
  el.remove();
});

// ---------- Brokers ----------
const AVANCE = (est) => ({
  tipos: ["ine", "comprobante_fiscal", "comprobante_domicilio", "alta_comprador", "nda"].map((t) => ({ tipo: t, estatus: est })),
  subidos: est === "falta" ? 0 : 5, aprobados: est === "aprobado" ? 5 : 0, requeridos: 5
});
const RESUMEN = {
  tarifas: { JyP: 0.14, Grupal: 0.26 },
  tipos: [{ tipo: "JyP", creditos: 10, grupos: 0, capital: 100000, dias: 200, estados: 1, municipios: 2, precio: 14000 },
  { tipo: "Grupal", creditos: 20, grupos: 4, capital: 200000, dias: 120, estados: 1, municipios: 1, precio: 52000 }],
  mora: [{ tipo: "JyP", tramo: "0-90", creditos: 10, capital: 100000 }],
  estados: [{
    clave: "GUERRERO", estado: "Guerrero", jyp: { creditos: 10, capital: 100000 }, grupal: { creditos: 20, grupos: 4, capital: 200000 }, capital: 300000,
    municipios: [{ clave: "ACAPULCO DE JUAREZ", municipio: "Acapulco De Juarez", jyp: 60000, grupal: 200000, creditos: 25 }, { clave: "IGUALA", municipio: "Iguala", jyp: 40000, grupal: 0, creditos: 5 }]
  }],
};
const SIM = {
  creditos: 30, grupos: 4, capital: 300000, monto: 66000, dias: 150, tarifas: { JyP: 0.14, Grupal: 0.26 },
  por_tipo: [{ tipo: "JyP", creditos: 10, grupos: 0, capital: 100000, centavos: 0.14, monto: 14000 }, { tipo: "Grupal", creditos: 20, grupos: 4, capital: 200000, centavos: 0.26, monto: 52000 }],
  lineas: [{ tipo: "Grupal", estado: "Guerrero", municipio: "Acapulco De Juarez", creditos: 20, grupos: 4, capital: 200000, dias: 120, monto: 52000 }]
};

test("Broker: inicio muestra la validación pendiente y sus documentos", async () => {
  const ctx = await ctxMontaje({ perfil: { rol: "broker" }, rpc: (fn) => (fn === "broker_inicio" ? { id: 3, broker: "BRK SA", estatus: "documentos", avance: AVANCE("falta"), tarifas: { JyP: 0.14, Grupal: 0.26 }, propuestas: 0 } : null) });
  const { modulos } = await import("../modulos/brokers/portal.js");
  assert.deepEqual(modulos.map((m) => m.id), ["b_inicio", "b_cartera", "b_inversion", "b_propuestas", "b_documentos"]);
  const c = cont();
  await modulos[0].montar(c, ctx);
  assert.ok(c.textContent.includes("Documentos pendientes"));
  assert.ok(c.textContent.includes("$0.14") && c.textContent.includes("$0.26"));
  assert.equal(c.querySelectorAll(".brk-check li").length, 5);
  c.remove();
});

test("Broker: resumen de cartera JyP y Grupal, municipios debajo del estado", async () => {
  const ctx = await ctxMontaje({ perfil: { rol: "broker" }, rpc: (fn) => (fn === "broker_resumen_cartera" ? RESUMEN : null) });
  const { modulos } = await import("../modulos/brokers/portal.js");
  const c = cont();
  await modulos[1].montar(c, ctx);
  assert.ok(c.textContent.includes("Capital disponible") && /300,000/.test(c.textContent));
  assert.ok(/66,000/.test(c.textContent), "inversión a tarifa");
  fila(c, "Guerrero").dispatchEvent(new window.Event("click", { bubbles: true }));
  assert.ok(c.querySelector(".brk-det").textContent.includes("Iguala"));
  c.remove();
});

test("Broker: la propuesta de inversión se arma sola al elegir estado y no se envía sin validar", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    perfil: { rol: "broker" }, rpc: (fn, a) => {
      llam.push([fn, a]);
      return fn === "broker_resumen_cartera" ? RESUMEN : fn === "broker_inicio" ? { id: 3, estatus: "revision", avance: AVANCE("pendiente"), tarifas: RESUMEN.tarifas } : fn === "broker_simular" ? SIM : null;
    }
  });
  const { modulos } = await import("../modulos/brokers/portal.js");
  const c = cont();
  await modulos[2].montar(c, ctx);
  const chk = c.querySelector(".brk-est input");
  chk.checked = true; chk.dispatchEvent(new window.Event("change"));
  await esperar(400);
  const sim = llam.find(([f]) => f === "broker_simular");
  assert.deepEqual(sim[1].p.estados, ["GUERRERO"]);
  assert.deepEqual(sim[1].p.tipos, ["JyP", "Grupal"]);
  assert.ok(/66,000/.test(c.querySelector(".brk-resultado").textContent));
  assert.ok(c.textContent.includes("aún no está validada"));
  assert.ok([...c.querySelectorAll("button")].find((b) => b.textContent === "Enviar propuesta").disabled);
  // elegir un municipio
  [...c.querySelectorAll(".pt-chip")].find((b) => b.textContent === "Iguala").click();
  await esperar(400);
  assert.deepEqual(llam.filter(([f]) => f === "broker_simular").at(-1)[1].p.municipios, ["GUERRERO|IGUALA"]);
  c.remove();
});

test("Brokers (interno): el detalle se abre debajo del broker y permite aprobar documentos", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    esAdmin: true, rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "brokers_lista") return [{ id: 3, nombre: "BRK SA", estatus: "revision", avance: AVANCE("pendiente"), accesos: [], abiertas: 0, monto_aceptado: 0 }];
      if (fn === "broker_documentos") return [{ id: 11, tipo: "ine", nombre: "INE.pdf", ruta: "BRK-3/ine/1_INE.pdf", estatus: "pendiente", bytes: 1000, fecha: "2026-11-27T10:00:00Z" }];
      return null;
    }
  });
  const mod = (await import("../modulos/brokers/brokers.js")).default;
  const c = cont();
  await mod.montar(c, ctx);
  const tr = fila(c, "BRK SA");
  tr.querySelector("td").dispatchEvent(new window.Event("click", { bubbles: true }));
  await esperar(10);
  const det = c.querySelector("tr.brk-det");
  assert.equal(det.previousElementSibling, tr, "detalle debajo del broker tocado");
  assert.ok(llam.some(([f, a]) => f === "broker_documentos" && a.p_broker === 3));
  const validar = [...det.querySelectorAll("button")].find((b) => b.textContent === "Validar broker");
  assert.ok(validar.disabled, "sin los 5 aprobados no se valida");
  [...det.querySelectorAll("button")].find((b) => b.textContent === "Aprobar").click();
  await esperar(10);
  assert.ok(llam.some(([f, a]) => f === "broker_revisar_documento" && a.p_id === 11 && a.p_estatus === "aprobado"));
  c.remove();
});

// ---------- Vigencia de propuestas y pagos MotherDuck ----------
test("Bitácora: venceEn muestra el tiempo que le queda al apartado", async () => {
  const { venceEn } = await import("../modulos/venta/bitacora.js");
  const ahora = Date.parse("2026-11-27T12:00:00Z");
  assert.equal(venceEn("2026-11-30T12:00:00Z", ahora), "Vence en 3 d 0 h");
  assert.equal(venceEn("2026-11-27T17:30:00Z", ahora), "Vence en 5 h");
  assert.equal(venceEn("2026-11-27T12:20:00Z", ahora), "Vence en 20 min");
  assert.ok(venceEn("2026-11-27T11:00:00Z", ahora).startsWith("Vencida"));
});

test("Bases: pagos en MotherDuck es automático, muestra la última sincronización y baja los retiros", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "exclusiones_resumen") return [{ origen: "pago_md", cargados: 120, vigentes: 120, jyp_fuera: 30, grupos_fuera: 4, activo: true }];
      if (fn === "config_lista") return [{ clave: "pagos_md_activo", valor: true }, { clave: "pagos_md_ultima", valor: { fecha: "2026-11-27T20:00:00Z", desde: "2026-11-13", en_cartera: 120, nuevos: 7, retirados_disponibles: 5, propuestas: 1 } }];
      if (fn === "retiros_pago_lista") return [{ creado: "2026-11-27T20:00:00Z", accion: "quitado_de_propuesta", vreference: "1-1", clave: "J:1-1", id_propuesta: "VTA-0300" }];
      return null;
    }
  });
  const c = cont();
  await (await import("../modulos/cargas/cargas.js")).default.montar(c, ctx);
  await esperar(5);
  const b = c.querySelector('[data-origen="pago_md"]');
  assert.ok(b.textContent.includes("pagos desde 2026-11-13") && b.textContent.includes("5 disponibles retirados"));
  assert.ok(![...b.querySelectorAll("button")].some((x) => x.textContent.includes("Cargar archivo")), "no se sube archivo");
  [...b.querySelectorAll("button")].find((x) => x.textContent.includes("Retiros por pago")).click();
  await esperar(5);
  assert.ok(llam.some(([f]) => f === "retiros_pago_lista"));
  c.remove();
});

test("Sincronización de pagos: detecta columnas de fecha y monto de lpagos", async () => {
  const { createRequire } = await import("node:module");
  const { elegirColumnas } = createRequire(import.meta.url)("../../sync_pagos.js");
  const cols = [{ column_name: "Ref Pag", data_type: "VARCHAR" }, { column_name: "Sucursal", data_type: "VARCHAR" },
  { column_name: "Fecha Pago", data_type: "DATE" }, { column_name: "Importe", data_type: "DECIMAL(18,2)" }];
  assert.deepEqual(elegirColumnas(cols), { fecha: "Fecha Pago", monto: "Importe" });
  assert.throws(() => elegirColumnas([{ column_name: "Ref Pag", data_type: "VARCHAR" }]), /MD_PAGOS_FECHA/);
  assert.throws(() => elegirColumnas([{ column_name: "Referencia", data_type: "VARCHAR" }]), /Ref Pag/);
});

test("Venta y Propuesta IA avisan la vigencia de 5 días naturales del apartado", async () => {
  const { TEXTO_VIGENCIA, avisoVigencia, VIGENCIA_DIAS } = await import("../modulos/venta/vigencia.js");
  assert.equal(VIGENCIA_DIAS, 5);
  assert.ok(TEXTO_VIGENCIA.includes("5 días naturales") && TEXTO_VIGENCIA.includes("disponibles para vender"));
  const ctx = await ctxMontaje({ rpc: () => [] });
  assert.ok(avisoVigencia(ctx.ui.h).textContent.includes("5 días naturales"));
  const c = cont();
  await (await import("../modulos/propuesta_ia/propuesta_ia.js")).default.montar(c, ctx);
  await esperar(5);
  assert.ok(c.querySelector(".aviso-vigencia")?.textContent.includes("se liberan solos"));
  c.remove();
});

// ---------- Control documental ----------
test("Control documental: bandeja, detalle debajo de la venta con alertas y confirmación con fecha de entrega", async () => {
  const llam = [];
  const venta = {
    folio: "VTA-0300", estatus: "en_revision", comprador: "Fondo A", tipo: "JyP", capital: 1000, partidas: 2, grupos: 0,
    exp_pendientes: 0, exp_existen: 1, exp_no_existen: 1, pag_pendientes: 0, alertas: 1, limite: "2099-12-01", vendedor: "Sandibel"
  };
  const ctx = await ctxMontaje({
    perfil: { rol: "gerente_cd" }, rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "cd_bandeja") return [venta];
      if (fn === "cd_partidas_de") return [
        { id: 1, tipo: "JyP", vreference: "1-1", capital: 500, alerta: "Vendido en VTA-0200 (Vendida)", expediente: "existe", pagare: "existe" },
        { id: 2, tipo: "JyP", vreference: "2-2", capital: 500, alerta: null, expediente: "no_existe", pagare: "existe" }];
      if (fn === "cd_confirmar") return { partidas: 2, existen: 1 };
      return null;
    }
  });
  const mod = (await import("../modulos/control_doc/control_doc.js")).default;
  assert.deepEqual(mod.roles, ["control_doc", "gerente_cd", "auxiliar"]);
  const c = cont();
  await mod.montar(c, ctx);
  await esperar(5);
  [...c.querySelectorAll("button")].find((b) => b.textContent === "Ventas por revisar").click();
  await esperar(5);
  const tr = fila(c, "VTA-0300");
  tr.querySelector("td").dispatchEvent(new window.Event("click", { bubbles: true }));
  await esperar(10);
  const det = c.querySelector("tr.cd-det");
  assert.equal(det.previousElementSibling, tr, "detalle debajo de la venta");
  assert.ok(det.textContent.includes("Vendido en VTA-0200"));
  assert.equal(det.querySelectorAll("tr.cd-alerta").length, 1);
  det.querySelector('input[type="date"]').value = "2099-12-05";
  [...det.querySelectorAll("button")].find((b) => b.textContent.startsWith("Confirmar revisión")).click();
  await esperar(10);
  assert.ok(llam.some(([f, a]) => f === "cd_confirmar" && a.p_folio === "VTA-0300" && a.p_fecha_entrega === "2099-12-05"));
  c.remove();
});

test("Control documental: lee su archivo de control por vReference / vGroupId", async () => {
  const { extraerControl } = await import("../modulos/control_doc/control_doc.js");
  assert.deepEqual(extraerControl([["vReference", "vGroupId", "Folio"], ["1-1", "", "VTA-1"], ["", "G9", "VTA-2"], ["", "", ""]]),
    [{ vreference: "1-1", vgroupid: "", referencia: "VTA-1" }, { vreference: "", vgroupid: "G9", referencia: "VTA-2" }]);
  assert.deepEqual(extraerControl([["Nombre"], ["x"]]), []);
});

test("Control documental: revisa la base antes de subirla (columnas obligatorias y Disponible)", async () => {
  const { revisarBase, limpiarEncabezado } = await import("../modulos/control_doc/control_doc.js");
  assert.deepEqual(limpiarEncabezado(["﻿vReference", "", "Estado", "estado"]), ["vReference", "columna_2", "Estado", "estado_2"]);
  const ok = revisarBase([["vReference", "Estado", "Municipio", "nPendingK", "Estatus", "iDays"], ["1-1", "JALISCO", "ZAPOPAN", "100", "Disponible", "40"],
  ["2-2", "JALISCO", "ZAPOPAN", "50", "Propuesta/Venta", "10"], ["", "", "", "", "", ""]], "JyP");
  assert.deepEqual(ok.faltan, []); assert.equal(ok.filas.length, 2); assert.equal(ok.disponibles, 1);
  const mal = revisarBase([["vReference", "Estado", "Municipio", "nPendingK", "Estatus"], ["1", "a", "b", "1", "Disponible"]], "Grupal");
  assert.deepEqual(mal.faltan, ["vGroupId", "iDays / Diasatraso_hoy"]);
});

test("Control documental: la pestaña Subir bases muestra las cargas", async () => {
  const ctx = await ctxMontaje({
    perfil: { rol: "gerente_cd" }, rpc: (fn) => (fn === "cd_bandeja" ? [] : fn === "bases_estado"
      ? [{ id: 1, cartera: "Grupal", archivo: "Base Grupal.csv", filas_esperadas: 10, filas_subidas: 10, disponibles: 9, estatus: "en_cola", creado: "2026-11-29T19:00:00Z" }] : null)
  });
  const c = cont();
  await (await import("../modulos/control_doc/control_doc.js")).default.montar(c, ctx);
  [...c.querySelectorAll('[role="tab"]')].find((b) => b.textContent === "Subir bases").click();
  await esperar(10);
  assert.equal(c.querySelectorAll(".cd-base").length, 2);
  assert.ok(c.textContent.includes("En cola para publicar") && c.textContent.includes("Base Grupal.csv"));
  c.remove();
});

test("Propuesta IA: arma la propuesta desde el texto y corrige la escritura de los lugares", async () => {
  const llam = [];
  const ctx = await ctxMontaje({
    rpc: (fn, a) => {
      llam.push([fn, a]);
      if (fn === "catalogo_geo") return [{ estado: "JALISCO", municipio: "GUADALAJARA", registros: 5 }, { estado: "JALISCO", municipio: "ZAPOPAN", registros: 5 }];
      if (fn === "buscar_grupos") return [
        { vgroupid: "G1", estados: "JALISCO", municipios: "GUADALAJARA", integrantes: 5, dias_promedio: 200, capital: 30000, disponible: true },
        { vgroupid: "G2", estados: "JALISCO", municipios: "GUADALAJARA", integrantes: 5, dias_promedio: 150, capital: 27692, disponible: true },
        { vgroupid: "G3", estados: "JALISCO", municipios: "ZAPOPAN", integrantes: 5, dias_promedio: 100, capital: 50000, disponible: true }];
      return [];
    }
  });
  const c = cont();
  await (await import("../modulos/propuesta_ia/propuesta_ia.js")).default.montar(c, ctx);
  await esperar(5);
  const caja = c.querySelector("textarea.ia-texto");
  caja.value = "grupal de Jalisco, municipio Guadalajra, compra de 15 mil a 26 centavos para Juan Pérez";
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Armar propuesta")).click();
  await esperar(10);
  assert.ok(caja.value.includes("Guadalajara"), "corrige la escritura");
  const q = llam.find(([f]) => f === "buscar_grupos")[1];
  assert.deepEqual(q.p_estados, ["JALISCO"]); assert.deepEqual(q.p_municipios, ["GUADALAJARA"]);
  assert.ok(c.textContent.includes("Capital a armar"));
  assert.equal(c.querySelectorAll("tbody tr").length, 2, "G1 + G2 = 57,692 (Zapopan no entra)");
  assert.equal(c.querySelector("input[placeholder^='Nombre del comprador']").value, "Juan Pérez");
  c.remove();
});

// ---------- Grupos con liquidados / cerrados, base final, gerente ----------
test("Grupos: estado completo o con liquidados y mapeo de buscar_grupos", async () => {
  const { estadoGrupo } = await import("../modulos/venta/grupos.js");
  const { mapearGrupo } = await import("../modulos/venta/cartera.js");
  const g = mapearGrupo({
    vgroupid: "G1", integrantes: 3, estados: "X", municipios: "Y", capital: 900, disponible: true,
    integrantes_grupo: 5, no_vendibles: 2, completo: false, valor_pagare: 1500
  });
  assert.equal(g.noVendibles, 2); assert.equal(g.completo, false); assert.equal(g.valorPagare, 1500);
  assert.equal(estadoGrupo(g), "3 de 5 · 2 liquidados/cerrados");
  assert.equal(estadoGrupo(mapearGrupo({ vgroupid: "G2", integrantes: 4, capital: 1, disponible: true, integrantes_grupo: 4, no_vendibles: 0, completo: true })), "Completo");
});

test("Grupos: el desglose muestra activos con valor pagaré y los que no se venden", async () => {
  const ctx = await ctxMontaje({
    rpc: (fn) => (fn === "grupos_detalle" ? [
      { vgroupid: "G1", vreference: "1-1", nombre: "ANA", estatus: "Activo", vendible: true, capital: 100, valor_pagare: 150, dias: 90, disponible: true, integrantes_grupo: 3, sin_registro: 1 },
      { vgroupid: "G1", vreference: "1-2", nombre: "BETO", estatus: "Liquidado", vendible: false, capital: 0, valor_pagare: 120, dias: null, disponible: false, integrantes_grupo: 3, sin_registro: 1 }] : [])
  });
  const { verDesglose } = await import("../modulos/venta/grupos.js");
  let marcado = false;
  const p = verDesglose(ctx, "G1", { esta: () => marcado, poner: (on) => { marcado = on; }, bloqueado: false });
  await esperar(5);
  const v = document.querySelector(".velo");
  assert.ok(v.textContent.includes("1 de 3 activos"));
  assert.ok(v.textContent.includes("Liquidado · no se vende"));
  assert.ok(v.textContent.includes("1 integrante no viene en la base"));
  // liquidado + sin registro: en gris y sin poder seleccionarse
  const grises = v.querySelectorAll("tr.no-vender");
  assert.equal(grises.length, 2);
  grises.forEach((tr) => assert.equal(tr.querySelector("input").disabled, true));
  // activo: casilla habilitada que marca el grupo en la tabla
  const activa = v.querySelector("tr.si-vender input");
  assert.equal(activa.disabled, false);
  activa.checked = true; activa.dispatchEvent(new window.Event("change"));
  assert.equal(marcado, true);
  v.querySelector("footer button").click();
  await p;
});

test("Base final Grupal: layout de venta, el grupo va entero y los liquidados salen con Vender = NO", async () => {
  const { armarLayout } = await import("../modulos/venta/layout.js");
  const ctx = {
    rpc: async () => [
      { tipo_cartera: "Grupal", datos: { vGroupId: "G1", vReference: "1-1", vEstatCred: "Activo", vOpenned: "2025-10-16", vUltPago: "2026-01-31", nPendingK: 309.74015625, nTotBalance: 338.59, nTAmount: 7630.28, nPaid: 7174.54, Diasatraso_hoy: 299, Municipio: "TEXCOCO", Estado: "México", CP: "56343", Integrantes: 2, Vender: "SÍ", MotivoNoVender: "" } },
      { tipo_cartera: "Grupal", datos: { vGroupId: "G1", vReference: "1-2", vEstatCred: "", nPendingK: 100, nTotBalance: 110, Vender: "NO", MotivoNoVender: "Liquidado — no se vende ni se cobra" } }]
  };
  const r = await armarLayout(ctx, { id_propuesta: "VTA-0400", comprador: "Y" });
  assert.equal(r.nombre, "VTA-0400_Y_BaseFinal.xlsx");
  assert.deepEqual(r.hojas.map((h) => h.nombre), ["Grupal"]);
  const [h] = r.hojas, col = (n, i = 0) => h.columnas.indexOf(n, i);
  assert.equal(h.columnas[0], "Validacion"); assert.equal(h.columnas[1], "Venta"); assert.equal(h.columnas.length, 41);
  assert.deepEqual(h.columnas.slice(-2), ["Vender", "MotivoNoVender"]);
  const [a, b] = h.filas;
  assert.equal(a[col("Venta")], "VTA-0400"); assert.equal(a[col("vOpenned")], "2025-10-16"); assert.equal(a[col("vUltPago")], "31/01/2026");
  assert.equal(a[col("Capital Cliente")], 309.74); assert.equal(a[col("Cartera Cliente")], 338.59);
  assert.equal(a[col("Capital Grupal")], 409.74); assert.equal(a[col("Total Grupal")], 448.59); // suma de los integrantes
  assert.equal(a[col("Pagare")], 7630.28); assert.equal(a[col("nPaid2")], 7174.54); assert.equal(a[col("Dias Atraso")], 299);
  assert.equal(a[col("Empresa Origen")], "GR"); assert.equal(a[col("vState_y")], "México"); assert.equal(a[col("Codigo Postal")], "56343");
  assert.deepEqual([b[col("Vender")], b[col("vEstatCred")]], ["NO", "No activo"]);
});

test("Base final JyP: layout de venta con saldos redondeados y fechas dd/mm/aaaa; Dual = dos pestañas", async () => {
  const { armarLayout } = await import("../modulos/venta/layout.js");
  const jyp = { tipo_cartera: "JyP", datos: {
    vReference: "64-2", vOpenned: "42538", iCredId: 1886113, idOrigen: 888591, nPendingK_x: 1, nPendingK: 10541.67, nTotBalance: 28656.3099,
    nAmount: "11,000", nTAmount: 29903.28, nPaid: 1246.97, nDescuento: 1245.97, iDays: 3777, vFrecuencia: "Mensual", vAfiliado: "JYP ESTATAL EXITUS",
    Municipio: "La Paz", "C.P": 56430, Estado: "MÉXICO", vEstatCred: "Activo", Expediente: "Con Expediente", Gestor: "NO DEBE SALIR" } };
  const grupal = { tipo_cartera: "Grupal", datos: { vGroupId: "G9", vReference: "GE1", nPendingK: 6666.66015625, CP: "56644", Colonia: "Centro", vEstatCred: "Activo" } };
  const solo = await armarLayout({ rpc: async () => [jyp] }, { id_propuesta: "VTA-0500", comprador: "Z" });
  assert.deepEqual(solo.hojas.map((h) => h.nombre), ["JyP"]);
  const [h] = solo.hojas, f = h.filas[0], col = (n) => h.columnas.indexOf(n);
  assert.equal(h.columnas.length, 31); assert.equal(h.columnas[26], "EMPRESA CREDITO ORIGEN "); assert.ok(!h.columnas.includes("Gestor"));
  assert.equal(f[col("Venta")], "VTA-0500"); assert.equal(f[col("vOpenned")], "17/06/2016"); assert.equal(f[col("id origen")], 888591);
  assert.equal(f[col("nTotBalance")], 28656.31); assert.equal(f[col("nAmount")], 11000); assert.equal(f[col("NTAMOUNT")], 29903.28);
  assert.equal(f[col("C.P")], 56430); assert.equal(f[col("Calle")], ""); assert.equal(f[col("Expediente")], "Con Expediente");
  const dual = await armarLayout({ rpc: async () => [jyp, grupal] }, { id_propuesta: "VTA-0501" });
  assert.deepEqual(dual.hojas.map((x) => x.nombre), ["Grupal", "JyP"]);
  assert.equal(dual.hojas[0].filas[0][dual.hojas[0].columnas.indexOf("Capital Cliente")], 6666.66);
});

test("Excel de créditos vendidos: encabezados en español y montos numéricos", async () => {
  const { filasExcel, descargarVendidos } = await import("../modulos/dashboard/vendidos_excel.js");
  const f = filasExcel([{ folio: "VTA-1", vreference: "1-1", capital: "100.5", monto_venta: null, tipo: "JyP" }])[0];
  assert.equal(f["Folio venta"], "VTA-1"); assert.equal(f["Capital crédito"], 100.5); assert.equal(f["Monto venta"], null);
  let escrito = null;
  const XLSX = { utils: { json_to_sheet: (x) => ({ x }), book_new: () => ({ h: [] }), book_append_sheet: (l, h) => l.h.push(h) }, writeFile: (l, n) => { escrito = [l, n]; } };
  const n = await descargarVendidos({ rpc: async () => [{ folio: "VTA-1" }, { folio: "VTA-2" }] }, async () => XLSX);
  assert.equal(n, 2); assert.match(escrito[1], /^Creditos_vendidos_\d{4}-\d{2}-\d{2}\.xlsx$/);
});

test("Control documental: créditos y pagarés a entregar y los que regresan", async () => {
  const ctx = await ctxMontaje({
    perfil: { rol: "gerente" }, rpc: (fn) => (fn === "cd_bandeja" ? [{
      folio: "VTA-0500", estatus: "por_revisar", tipo: "Grupal",
      capital: 1, partidas: 6, grupos: 1, exp_pendientes: 6, exp_existen: 0, exp_no_existen: 0, pag_pendientes: 6, alertas: 0, entregar: 4, regresar: 2, sin_registro: 1
    }] : [])
  });
  const c = cont();
  await (await import("../modulos/control_doc/control_doc.js")).default.montar(c, ctx);
  await esperar(5);
  [...c.querySelectorAll("button")].find((b) => b.textContent === "Ventas por revisar").click();
  await esperar(5);
  assert.ok(!c.textContent.includes("Subir bases"), "el gerente no sube bases");
  assert.ok(fila(c, "VTA-0500").textContent.includes("4 entregar") && fila(c, "VTA-0500").textContent.includes("3 regresan"));
  c.remove();
});

// ---------- Visor de documentos (igual que TEMIS) ----------
test("Visor: abre el documento dentro del sistema, pasa al siguiente y cierra", async () => {
  const ctx = await ctxMontaje();
  const fetchOriginal = globalThis.fetch;
  const createObj = URL.createObjectURL, revoke = URL.revokeObjectURL;
  globalThis.fetch = async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 });
  URL.createObjectURL = () => "blob:prueba"; URL.revokeObjectURL = () => {};
  try {
    const { verDocumento } = await import("../nucleo/visor.js");
    const docs = [
      { ruta: "VTA-1/pago/a.pdf", nombre: "pago.pdf", mime: "application/pdf", bytes: 4 },
      { ruta: "VTA-1/pago/b.jpg", nombre: "foto.jpg", mime: "image/jpeg", bytes: 4 },
      { ruta: "VTA-1/pago/c.zip", nombre: "otro.zip", mime: "application/zip", bytes: 4 },
    ];
    const v = verDocumento(ctx, docs, 0, { bucket: "documentos-venta" });
    await esperar(20);
    const velo = document.querySelector(".visor-velo");
    assert.ok(velo, "abre ventana dentro de la página");
    assert.ok(document.body.classList.contains("sin-scroll"));
    assert.equal(velo.querySelector(".visor-nombre").textContent, "pago.pdf");
    assert.ok(velo.querySelector("iframe.visor-pdf"), "PDF en iframe");
    assert.ok(velo.textContent.includes("1 de 3"));
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight" }));
    await esperar(20);
    assert.equal(velo.querySelector(".visor-nombre").textContent, "foto.jpg");
    assert.ok(velo.querySelector(".visor-img img"), "foto como imagen");
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight" }));
    await esperar(20);
    assert.ok(velo.textContent.includes("no se puede mostrar aquí"));
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
    assert.equal(document.querySelector(".visor-velo"), null);
    assert.ok(!document.body.classList.contains("sin-scroll"));
    v.cerrar();
  } finally { globalThis.fetch = fetchOriginal; URL.createObjectURL = createObj; URL.revokeObjectURL = revoke; }
});

// ---------- Validación de expedientes por Control documental (59) ----------
test("Control documental: agrupa Grupal por grupo, separa claves y lee la base de expedientes", async () => {
  const { agruparPartidas, separarClaves, extraerExpedientes } = await import("../modulos/control_doc/validacion.js");
  const items = agruparPartidas([
    { tipo: "JyP", vreference: "R1", capital: 100, con_expediente: true },
    { tipo: "JyP", vreference: "R2", capital: 50, con_expediente: false },
    { tipo: "Grupal", vgroupid: "G1", vreference: "a", capital: 10, con_expediente: true },
    { tipo: "Grupal", vgroupid: "G1", vreference: "b", capital: 20, con_expediente: false },
  ]);
  assert.equal(items.length, 3);
  const g = items.find((i) => i.tipo === "Grupal");
  assert.equal(g.clave, "G:G1"); assert.equal(g.capital, 30); assert.equal(g.con_expediente, false); assert.equal(g.sin, 1);
  assert.deepEqual(separarClaves(["J:R2", "G:G1"]), { refs: ["R2"], grupos: ["G1"] });
  const filas = extraerExpedientes([["vReference", "Grupo", "Estatus Expediente"], ["R1", "", "Con expediente"], ["", "G1", "Sin expediente"], ["", "", ""]]);
  assert.deepEqual(filas, [{ vreference: "R1", vgroupid: "", expediente: "Con expediente" }, { vreference: "", vgroupid: "G1", expediente: "Sin expediente" }]);
});

test("Control documental: el estatus EN CONTROL DOCUMENTAL tiene pastilla propia", async () => {
  const ui = await import("../nucleo/ui.js");
  assert.match(ui.pastillaEstatus("EN CONTROL DOCUMENTAL").className, /control/);
});

test("Control documental: el analista sólo ve sus ventas asignadas (ni dashboard ni funnel ni otras pestañas)", async () => {
  const ctx = await ctxMontaje({ perfil: { rol: "control_doc", user_id: "u-analista" }, rpc: (fn) => (fn === "cd_por_validar"
    ? [{ id_propuesta: "VTA-0400", estatus: "EN CONTROL DOCUMENTAL", usuario: "Sandibel", partidas: 3, capital: 1000, cd_analista: "u-analista", analista: "Ana" }] : []) });
  const c = cont();
  await (await import("../modulos/control_doc/control_doc.js")).default.montar(c, ctx);
  await esperar(10);
  const tabs = [...c.querySelectorAll('[role="tab"]')].map((b) => b.textContent);
  assert.deepEqual(tabs, ["Mis ventas por validar"]);
  assert.ok(c.textContent.includes("VTA-0400"));
  assert.ok(c.textContent.includes("Validar"));
  const dash = (await import("../modulos/dashboard/dashboard.js")).default;
  const fun = (await import("../modulos/funnel/funnel.js")).default;
  assert.ok(!dash.roles.includes("control_doc") && !fun.roles.includes("control_doc"));
});

test("Control documental: en la venta a validar cada grupo se abre y cierra para ver sus integrantes", async () => {
  const ctx = await ctxMontaje({ perfil: { rol: "control_doc", user_id: "u-a" }, rpc: (fn) => {
    if (fn === "cd_por_validar") return [{ id_propuesta: "VTA-0500", estatus: "EN CONTROL DOCUMENTAL", usuario: "S", partidas: 1, capital: 30, cd_analista: "u-a", analista: "A" }];
    if (fn === "cd_validacion_detalle") return [
      { tipo: "Grupal", vgroupid: "G1", vreference: "GE1", nombre: "ANA", capital: 10, con_expediente: true, en_base_expedientes: true, expediente_texto: "Físico", base_cargada: true },
      { tipo: "Grupal", vgroupid: "G1", vreference: "GE2", nombre: "LUIS", capital: 20, con_expediente: false, en_base_expedientes: false, base_cargada: true }];
    return [];
  } });
  const c = cont();
  await (await import("../modulos/control_doc/control_doc.js")).default.montar(c, ctx);
  await esperar(10);
  [...c.querySelectorAll("button")].find((b) => b.textContent === "Validar").click();
  await esperar(10);
  assert.equal(c.querySelectorAll("tr.cd-integrante").length, 0, "cerrado al inicio");
  const tog = c.querySelector(".cd-grupo-toggle");
  assert.ok(tog.textContent.includes("2 integrantes"));
  tog.click();
  assert.equal(c.querySelectorAll("tr.cd-integrante").length, 2);
  assert.ok(c.textContent.includes("LUIS") && c.textContent.includes("GE2"));
  c.querySelector(".cd-grupo-toggle").click();
  assert.equal(c.querySelectorAll("tr.cd-integrante").length, 0, "se cierra");
  [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Abrir todos los grupos")).click();
  assert.equal(c.querySelectorAll("tr.cd-integrante").length, 2);
});

test("Control documental: si no está en la base, el analista marca a mano cada crédito o integrante", async () => {
  const { aplicarMarcas } = await import("../modulos/control_doc/validacion.js");
  const p = aplicarMarcas([{ vreference: "R1", con_expediente: false }, { vreference: "R2", con_expediente: true }],
    [{ vreference: "R1", tiene: true, marcado_por: "Ana" }]);
  assert.equal(p[0].con_expediente, true); assert.equal(p[0].manual, true); assert.equal(p[0].auto_expediente, false);
  assert.equal(p[1].con_expediente, true); assert.equal(p[1].manual, null);

  const llam = [];
  const ctx = await ctxMontaje({ perfil: { rol: "control_doc", user_id: "u-a" }, rpc: (fn, a) => {
    llam.push([fn, a]);
    if (fn === "cd_por_validar") return [{ id_propuesta: "VTA-0600", estatus: "EN CONTROL DOCUMENTAL", usuario: "S", partidas: 2, capital: 30, cd_analista: "u-a" }];
    if (fn === "cd_validacion_detalle") return [
      { tipo: "JyP", vreference: "J1", nombre: "PEPE", capital: 100, con_expediente: false, en_base_expedientes: false, base_cargada: false },
      { tipo: "Grupal", vgroupid: "G1", vreference: "GE1", nombre: "ANA", capital: 10, con_expediente: false, base_cargada: false },
      { tipo: "Grupal", vgroupid: "G1", vreference: "GE2", nombre: "LUIS", capital: 20, con_expediente: false, base_cargada: false }];
    if (fn === "cd_validacion_marcas_de") return [];
    if (fn === "cd_marcar_expediente") return a.p_refs.length;
    return [];
  } });
  const c = cont();
  await (await import("../modulos/control_doc/control_doc.js")).default.montar(c, ctx);
  await esperar(10);
  [...c.querySelectorAll("button")].find((b) => b.textContent === "Validar").click();
  await esperar(10);
  assert.ok(c.textContent.includes("✖ 2 se quitan"));
  // Marca el crédito JyP como «tiene expediente»
  const selJ = c.querySelector("select.cd-marca");
  selJ.value = "si"; selJ.dispatchEvent(new window.Event("change"));
  await esperar(10);
  assert.deepEqual(llam.find(([fn]) => fn === "cd_marcar_expediente")[1], { p_id: "VTA-0600", p_refs: ["J1"], p_tiene: true });
  assert.ok(c.textContent.includes("✖ 1 se quitan"), "el JyP ya no se quita");
  // Abre el grupo y marca cada integrante
  c.querySelector(".cd-grupo-toggle").click();
  for (const sel of [...c.querySelectorAll("tr.cd-integrante select.cd-marca")]) {
    sel.value = "si"; sel.dispatchEvent(new window.Event("change")); await esperar(5);
  }
  assert.ok(c.textContent.includes("✔ 2 partidas quedan"));
  assert.ok(!c.textContent.includes("se quitan sin expediente"));
});

// ---------- Revisión + CRM (sólo cuentas JyP) ----------
const propCrm = (extra = {}) => ({ id_propuesta: "VTA-0400", fecha: "2026-01-01T10:00:00Z", usuario: "Ana", comprador: "Cia", tipo_venta: "JyP", capital: 100000, capital_objetivo: 100000, valor_venta: 26000, centavos: 0.26, dias_mora: 12, ...extra });
const partidasCrm = [
  { tipo: "JyP", clave: "V-OK", integrantes: 1, estados: "JALISCO", municipios: "ZAPOPAN", capital: 60000 },
  { tipo: "JyP", clave: "V-NO", integrantes: 1, estados: "JALISCO", municipios: "ZAPOPAN", capital: 40000 },
];
const montarRevisionCrm = async (crmEstado, partidas = partidasCrm) => {
  const llamadas = [];
  const ctx = await ctxMontaje({
    filas: () => [propCrm()],
    rpc: (fn, args) => {
      llamadas.push([fn, args]);
      if (fn === "partidas_propuesta") return partidas;
      if (fn === "crm_estado") return crmEstado;
      if (fn === "crm_resolver") return { id_propuesta: "VTA-0400", modo: args.p_modo, quitadas: 1 };
      return null;
    },
  });
  const c = cont();
  await (await import("../modulos/revision/revision.js")).default.montar(c, ctx);
  await esperar(10);
  const aprobar = [...c.querySelectorAll("button")].find((b) => b.textContent.includes("Aprobar"));
  return { c, llamadas, aprobar };
};
const dentro = (dias) => new Date(Date.now() + dias * 864e5).toISOString();

test("CRM: resumenCrm separa pendientes vigentes, vencidas, liberables y no vendibles", async () => {
  const { resumenCrm } = await import("../modulos/revision/revision.js");
  const r = resumenCrm([
    { estado: "PENDIENTE", vence_en: dentro(2) }, { estado: "PENDIENTE", vence_en: dentro(-1) },
    { estado: "VENCIDA", vence_en: dentro(-2) }, { estado: "LIBERABLE" }, { estado: "NO_LIBERABLE", vreference: "X" },
  ]);
  assert.equal(r.pendientes, 1);
  assert.equal(r.vencidas, 2);
  assert.equal(r.liberables, 1);
  assert.deepEqual(r.noLiberables.map((f) => f.vreference), ["X"]);
});

test("CRM: con consultas pendientes Aprobar queda bloqueado y se explica el plazo", async () => {
  const { c, aprobar } = await montarRevisionCrm({
    bloqueo: "Esperando respuesta del CRM",
    filas: [{ vreference: "V-OK", estado: "PENDIENTE", vence_en: dentro(2) }, { vreference: "V-NO", estado: "PENDIENTE", vence_en: dentro(2) }],
  });
  assert.equal(aprobar.disabled, true);
  assert.ok(c.textContent.includes("Esperando al CRM: 2 cuentas JyP"));
  assert.ok(fila(c, "V-OK").textContent.includes("⏳ Esperando"));
});

test("CRM: plazo vencido sin respuesta habilita Aprobar (proceso manual)", async () => {
  const { c, aprobar } = await montarRevisionCrm({
    bloqueo: null, filas: [{ vreference: "V-OK", estado: "VENCIDA", vence_en: dentro(-1) }],
  });
  assert.equal(aprobar.disabled, false);
  assert.ok(c.textContent.includes("no respondió 1 cuentas JyP"));
});

test("CRM: respuesta con no vendibles marca la fila, pregunta y confirma con crm_resolver", async () => {
  const { c, llamadas, aprobar } = await montarRevisionCrm({
    bloqueo: "El CRM marcó cuentas como no vendibles",
    filas: [
      { vreference: "V-OK", estado: "LIBERABLE", pendiente_nuevo: true },
      { vreference: "V-NO", estado: "NO_LIBERABLE", responsable: "Luis", comentario: "Promesa de pago", pendiente_nuevo: true },
    ],
  });
  assert.equal(aprobar.disabled, true);
  assert.ok(fila(c, "V-NO").classList.contains("rev-fila-crm"), "la cuenta no vendible queda marcada");
  assert.ok(c.textContent.includes("✖ No vendible"));
  assert.ok(fila(c, "V-NO").firstChild.textContent === "☑", "queda preseleccionada para quitar");
  const dlg = document.querySelector(".velo");
  assert.ok(dlg.textContent.includes("Promesa de pago"), "el diálogo muestra el motivo del CRM");
  [...dlg.querySelectorAll("button")].find((b) => b.textContent.includes("Confirmar y quitar")).click();
  await esperar(10);
  assert.deepEqual(llamadas.find(([fn]) => fn === "crm_resolver")[1], { p_id: "VTA-0400", p_modo: "CONFIRMAR" });
});

test("CRM: elegir manual llama crm_resolver MANUAL y deja marcadas las cuentas", async () => {
  const { c, llamadas } = await montarRevisionCrm({
    bloqueo: "El CRM marcó cuentas como no vendibles",
    filas: [{ vreference: "V-NO", estado: "NO_LIBERABLE", pendiente_nuevo: true }],
  });
  [...document.querySelectorAll(".velo button")].find((b) => b.textContent.includes("Hacerlo manual")).click();
  await esperar(10);
  assert.deepEqual(llamadas.find(([fn]) => fn === "crm_resolver")[1], { p_id: "VTA-0400", p_modo: "MANUAL" });
  assert.ok(fila(c, "V-NO").firstChild.textContent === "☑");
});

test("CRM: propuesta sólo Grupal no consulta al CRM", async () => {
  const { llamadas, aprobar } = await montarRevisionCrm(null, [{ tipo: "Grupal", clave: "G-1", integrantes: 3, estados: "JALISCO", municipios: "ZAPOPAN", capital: 100000 }]);
  assert.ok(!llamadas.some(([fn]) => fn === "crm_estado"));
  assert.equal(aprobar.disabled, false);
});

test("Base final por folio: descarga el mismo Excel y devuelve null en ventas históricas", async () => {
  const { descargarLayoutDeFolio } = await import("../modulos/venta/layout.js");
  assert.equal(await descargarLayoutDeFolio({ rpc: async () => null }, "VTA-0001", "X"), null);
  let escrito;
  const XLSX = { utils: { book_new: () => ({ hojas: [] }), aoa_to_sheet: (a) => ({ a }), book_append_sheet: (l, ws, n) => l.hojas.push(n) }, writeFile: (l, nombre) => { escrito = [nombre, l.hojas]; } };
  const rpc = async (fn) => (fn === "propuesta_de_folio" ? "VTA-0317" : [{ tipo_cartera: "JyP", datos: { vReference: "1-1" } }]);
  assert.equal(await descargarLayoutDeFolio({ rpc }, "VTA-0317", "Telekol", async () => XLSX), 1);
  assert.deepEqual(escrito, ["VTA-0317_Telekol_BaseFinal.xlsx", ["JyP"]]);
});

test("Exportar: lista las ventas vendidas, bloquea las sin base y une columnas de Grupal y JyP", async () => {
  const { planoCSV, descargarCombinado, descargarZip } = await import("../modulos/exportar/exportar.js");
  const bases = [
    { folio: "VTA-0001", cartera: "JyP", referencia: "R1", grupo: null, datos: { vReference: "R1", Calle: "X" } },
    { folio: "VTA-0002", cartera: "Grupal", referencia: "R2", grupo: "G1", datos: { vReference: "R2", vGroupId: "G1" } },
  ];
  const p = planoCSV(bases);
  assert.deepEqual(p.columnas, ["Venta", "Cartera", "vReference", "Calle", "vGroupId"]);
  assert.equal(p.filas[1].Venta, "VTA-0002"); assert.equal(p.filas[1].Calle, undefined);

  const lista = [
    { folio: "VTA-0001", mes: "ENERO", comprador: "Comp A", vendedor: "Ana", cartera: "JyP", creditos: 1, capital: 10, monto_venta: 5, fuente: "Base histórica" },
    { folio: "VTA-0003", mes: "ENERO", comprador: "Comp B", vendedor: "Beto", cartera: "JyP", creditos: 0, capital: 0, monto_venta: 0, fuente: "Sin base" },
  ];
  const ctx = await ctxMontaje({ rpc: (fn) => (fn === "exportar_ventas_vendidas_lista" ? lista : bases) });
  const c = cont();
  await (await import("../modulos/exportar/exportar.js")).default.montar(c, ctx);
  await esperar(5);
  assert.ok(fila(c, "VTA-0001") && fila(c, "VTA-0003"));
  assert.ok(fila(c, "VTA-0003").classList.contains("bloq"), "sin base no se selecciona");
  fila(c, "VTA-0001").click();
  const [bCSV] = [...c.querySelectorAll("button")].filter((b) => b.textContent.includes("CSV combinado"));
  assert.equal(bCSV.disabled, false);

  const guardados = [];
  const orig = ctx.ui.descargarCSV;
  ctx.ui = { ...ctx.ui, descargarCSV: (...a) => guardados.push(a) };
  assert.equal(await descargarCombinado(ctx, ["VTA-0001", "VTA-0002"]), 2);
  assert.equal(guardados[0][3], "latin1"); assert.match(guardados[0][0], /^Bases_vendidas_\d{4}-\d{2}-\d{2}\.csv$/);
  await assert.rejects(descargarCombinado({ ...ctx, rpc: async () => [] }, ["VTA-0003"]), /no tienen base/);

  const archivos = {};
  class ZipFalso { file(n, d) { archivos[n] = d; } async generateAsync() { return new Blob(["z"]); } }
  URL.createObjectURL = () => "blob:x"; URL.revokeObjectURL = () => {};
  assert.equal(await descargarZip(ctx, ["VTA-0001", "VTA-0002"], async () => ({ default: ZipFalso })), 2);
  assert.deepEqual(Object.keys(archivos), ["VTA-0001.csv", "VTA-0002.csv"]);
  c.remove(); void orig;
});
