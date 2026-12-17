// ============================================================
// Dirección y teléfono de las cuentas → Supabase (corre dentro del servicio de Railway, como sync_pagos.js)
//  - Grupal: MotherDuck cobranza_db.main.asig_grpl (por el endpoint Postgres de MotherDuck).
//  - JyP: exportación de la API de cartera actual (CSV gzip, Latin-1, ~290 mil cuentas) con el encabezado X-API-Key.
// Los guarda con contactos_registrar (72_contactos_cartera.sql) con los nombres de columna del layout de venta.
// Variables de Railway: MOTHERDUCK_TOKEN y SUPABASE_SERVICE_ROLE_KEY (las mismas de sync_pagos.js).
//   ORION_API_KEY  (obligatoria para JyP) llave de lectura de la API; ORION_URL (opcional) https://crmexitusmis.onrender.com
//   CONTACTOS_CADA_MIN (opcional) minutos entre corridas, 720 (12 h) por defecto: los domicilios casi no cambian.
// ============================================================
const { Client } = require("pg");
const { Readable } = require("node:stream");
const zlib = require("node:zlib");
const { C, rpc } = require("./sync_pagos.js");

const PARTE = 5000;
const cadaMin = Math.max(30, Number(process.env.CONTACTOS_CADA_MIN) || 720);
const log = (...a) => console.log(new Date().toISOString(), "[contactos]", ...a);

// columna del layout de venta ← columna de asig_grpl
const GRUPAL = { Direccion: "Direccion", Colonia: "Colonia", TelefonoCasa: "TelefonoFijo", Celular: "Celular", "Puntos reunion": "Punto de Reunion" };

/** Filas de asig_grpl → [{ ref, datos }] sin vacíos y sin referencias repetidas (gana la última). */
function filasGrupal(rows) {
  const porRef = new Map();
  for (const r of rows) {
    const ref = String(r.vReference ?? "").trim();
    if (!ref) continue;
    const datos = {};
    for (const [destino, origen] of Object.entries(GRUPAL)) {
      const v = String(r[origen] ?? "").trim();
      if (v) datos[destino] = v;
    }
    porRef.set(ref, { ref, datos });
  }
  return [...porRef.values()];
}

const ORION = { url: (process.env.ORION_URL || "https://crmexitusmis.onrender.com").replace(/\/$/, ""), key: process.env.ORION_API_KEY };

/** Lector de CSV por trozos (comillas, comas y saltos de línea dentro de comillas); llama alFila(arreglo) por renglón. */
function lectorCsv(alFila) {
  let campo = "", fila = [], enComillas = false, comillaPendiente = false;
  const cerrar = () => { fila.push(campo); campo = ""; if (fila.length > 1 || fila[0] !== "") alFila(fila); fila = []; };
  return {
    escribir(texto) {
      for (const ch of texto) {
        if (comillaPendiente) { comillaPendiente = false; if (ch === '"') { campo += '"'; continue; } enComillas = false; }
        if (enComillas) { if (ch === '"') comillaPendiente = true; else campo += ch; continue; }
        if (ch === '"') enComillas = true;
        else if (ch === ",") { fila.push(campo); campo = ""; }
        else if (ch === "\n") cerrar();
        else if (ch !== "\r") campo += ch;
      }
    },
    fin() { if (campo !== "" || fila.length) cerrar(); },
  };
}

const primero = (r, ...cols) => { for (const c of cols) { const v = String(r[c] ?? "").trim(); if (v) return v; } return ""; };

/** Renglón de la API JyP (por nombre de columna) → { ref, datos } con los nombres del layout de venta; null si no hay referencia. */
function filaJyP(r) {
  const ref = primero(r, "vReference");
  if (!ref) return null;
  const datos = { Calle: primero(r, "Calle"), Colonia: primero(r, "Colonia"), Telefono: primero(r, "Telefono", "Telefono2", "Telefono Trabajo") };
  for (const k of Object.keys(datos)) if (!datos[k]) delete datos[k];
  return { ref, datos };
}

/** Trozos de la respuesta de la API como texto Latin-1. Puede llegar en gzip o ya descomprimida (fetch descomprime sola si hay Content-Encoding). */
async function* textoDeRespuesta(r) {
  const it = Readable.fromWeb(r.body)[Symbol.asyncIterator]();
  const primero = await it.next();
  if (primero.done) return;
  const trozos = (async function* () { yield primero.value; for (let x = await it.next(); !x.done; x = await it.next()) yield x.value; })();
  const gz = primero.value[0] === 0x1f && primero.value[1] === 0x8b;
  for await (const b of gz ? Readable.from(trozos).pipe(zlib.createGunzip()) : trozos) yield b.toString("latin1"); // la API responde en iso-8859-1
}

async function sincronizarJyP() {
  const r = await fetch(`${ORION.url}/api/v1/cartera/actual/export`, { headers: { "X-API-Key": ORION.key }, signal: AbortSignal.timeout(20 * 60 * 1000) });
  if (!r.ok) throw new Error(`API JyP: ${r.status}`);
  let cols = null, lote = new Map(), leidas = 0, guardadas = 0, pendiente = Promise.resolve();
  const vaciar = () => { const filas = [...lote.values()]; lote = new Map(); pendiente = pendiente.then(async () => { guardadas += Number(await rpc("contactos_registrar", { p_tipo: "JyP", p_filas: filas })) || 0; }); };
  const lector = lectorCsv((fila) => {
    if (!cols) { cols = fila.map((c) => c.trim()); return; }
    leidas++;
    const f = filaJyP(Object.fromEntries(cols.map((c, i) => [c, fila[i]])));
    if (f) lote.set(f.ref, f);
    if (lote.size >= PARTE) vaciar();
  });
  for await (const trozo of textoDeRespuesta(r)) { lector.escribir(trozo); await pendiente; }
  lector.fin();
  if (lote.size) vaciar();
  await pendiente;
  log(`JyP: ${guardadas} cuentas con contacto (${leidas} filas leídas)`);
}

let corriendo = false;
async function sincronizarGrupal() {
  const md = new Client({ host: C.host, port: 5432, user: "postgres", password: C.token, database: "cobranza_db",
    ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 20000, query_timeout: 180000 });
  try {
    await md.connect();
    const cols = Object.values(GRUPAL).map((c) => `"${c}"`).join(", ");
    const { rows } = await md.query(`select "vReference", ${cols} from "cobranza_db"."main"."asig_grpl" where "vReference" is not null`);
    const filas = filasGrupal(rows);
    let n = 0;
    for (let i = 0; i < filas.length; i += PARTE) n += Number(await rpc("contactos_registrar", { p_tipo: "Grupal", p_filas: filas.slice(i, i + PARTE) })) || 0;
    log(`Grupal: ${n} cuentas con contacto (${rows.length} filas leídas)`);
  } finally {
    md.end().catch(() => {});
  }
}

async function sincronizar() {
  if (corriendo) return;
  corriendo = true;
  for (const [nombre, f, activa] of [["Grupal", sincronizarGrupal, true], ["JyP", sincronizarJyP, !!ORION.key]]) {
    if (!activa) { log(`${nombre}: sin llave, se omite`); continue; }
    try { await f(); } catch (e) { log(`ERROR ${nombre}:`, e.message); }
  }
  corriendo = false;
}

function iniciar() {
  if (!C.token || !C.key) { log("sin MOTHERDUCK_TOKEN o SUPABASE_SERVICE_ROLE_KEY: no corre"); return; }
  log(`cada ${cadaMin} min`);
  setTimeout(sincronizar, 2 * 60 * 1000);
  setInterval(sincronizar, cadaMin * 60 * 1000);
}

module.exports = { iniciar, sincronizar, filasGrupal, filaJyP, lectorCsv, textoDeRespuesta };
