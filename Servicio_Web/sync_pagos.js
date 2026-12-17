// ============================================================
// Sincronización de pagos: MotherDuck → Supabase (corre dentro del servicio de Railway)
//  - Lee cobranza_db.lpagos por el endpoint Postgres de MotherDuck (columna «Ref Pag» = vReference)
//    con los pagos desde la fecha de corte de la base vigente (la da Supabase).
//  - Los manda a Supabase (pagos_md_registrar): el crédito sale de lo disponible y de las propuestas
//    apartadas o en proceso, salvo ventas ya Vendidas; avisa a validadores/admin y al vendedor.
// Variables de Railway:
//   MOTHERDUCK_TOKEN            (obligatoria) token de acceso de MotherDuck
//   SUPABASE_SERVICE_ROLE_KEY   (obligatoria) service key del proyecto (Supabase › Settings › API)
//   SUPABASE_URL                (opcional) por defecto la del sitio
//   MOTHERDUCK_PG_HOST          (opcional) pg.us-east-1-aws.motherduck.com
//   MD_PAGOS_DB / MD_PAGOS_TABLA / MD_PAGOS_REF   (opcional) cobranza_db / lpagos / Ref Pag
//   MD_PAGOS_FECHA / MD_PAGOS_MONTO               (opcional) columnas de fecha y monto; si faltan se detectan
//   PAGOS_CADA_MIN              (opcional) minutos entre corridas, 30 por defecto
// Sin MOTHERDUCK_TOKEN o sin service key no hace nada.
// ============================================================
const { Client } = require("pg");

const C = {
  token: process.env.MOTHERDUCK_TOKEN,
  key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  url: (process.env.SUPABASE_URL || "https://vwlfxkaxiduvolbvdmmg.supabase.co").replace(/\/$/, ""),
  host: process.env.MOTHERDUCK_PG_HOST || "pg.us-east-1-aws.motherduck.com",
  db: process.env.MD_PAGOS_DB || "cobranza_db",
  tabla: process.env.MD_PAGOS_TABLA || "lpagos",
  ref: process.env.MD_PAGOS_REF || "Ref Pag",
  fecha: process.env.MD_PAGOS_FECHA || "",
  monto: process.env.MD_PAGOS_MONTO || "",
  cadaMin: Math.max(5, Number(process.env.PAGOS_CADA_MIN) || 30),
};
const PARTE = 5000;
const log = (...a) => console.log(new Date().toISOString(), "[pagos]", ...a);
const ident = (t) => `"${String(t).replace(/"/g, '""')}"`;

async function rpc(fn, args) {
  const r = await fetch(`${C.url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: C.key, Authorization: `Bearer ${C.key}`, "Content-Type": "application/json" },
    body: JSON.stringify(args || {}),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`${fn}: ${r.status} ${txt.slice(0, 300)}`);
  return txt ? JSON.parse(txt) : null;
}

/** Elige las columnas de fecha y monto de lpagos (o usa las de las variables). */
function elegirColumnas(cols) {
  const nombres = cols.map((c) => c.column_name);
  if (!nombres.includes(C.ref)) throw new Error(`No existe la columna «${C.ref}» en ${C.tabla}. Columnas: ${nombres.join(", ")}`);
  const tipo = (c) => String(c.data_type || "").toUpperCase();
  let fecha = C.fecha && nombres.includes(C.fecha) ? C.fecha : null;
  if (!fecha) {
    const fechas = cols.filter((c) => /DATE|TIMESTAMP/.test(tipo(c)));
    fecha = (fechas.find((c) => /fec|date|dia|pago/i.test(c.column_name)) || fechas[0])?.column_name || null;
  }
  if (!fecha) throw new Error(`No encontré columna de fecha en ${C.tabla}; define MD_PAGOS_FECHA. Columnas: ${nombres.join(", ")}`);
  let monto = C.monto && nombres.includes(C.monto) ? C.monto : null;
  if (!monto) {
    const nums = cols.filter((c) => /INT|DECIMAL|NUMERIC|DOUBLE|FLOAT|REAL|HUGEINT/.test(tipo(c)) && c.column_name !== C.ref);
    monto = (nums.find((c) => /monto|importe|pago|amount|abono/i.test(c.column_name)))?.column_name || null;
  }
  return { fecha, monto };
}

let corriendo = false;
async function sincronizar() {
  if (corriendo) return;
  corriendo = true;
  const inicio = new Date().toISOString();
  const md = new Client({ host: C.host, port: 5432, user: "postgres", password: C.token, database: C.db,
    ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 20000, query_timeout: 180000 });
  try {
    const p = await rpc("pagos_md_parametros");
    if (!p?.activo) { log("desactivado en Bases › Exclusiones"); return; }
    const desde = String(p.desde).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw new Error(`fecha de corte no válida: ${p.desde}`);
    await md.connect();
    const cols = (await md.query(
      `select column_name, data_type from information_schema.columns where table_catalog = '${C.db.replace(/'/g, "''")}' and table_name = '${C.tabla.replace(/'/g, "''")}'`)).rows;
    if (!cols.length) throw new Error(`No encontré la tabla ${C.db}.${C.tabla}`);
    const { fecha, monto } = elegirColumnas(cols);
    const f = `try_cast(${ident(fecha)} as date)`;
    const sql = `select trim(cast(${ident(C.ref)} as varchar)) as ref, strftime(max(${f}), '%Y-%m-%d') as fecha, ` +
      `${monto ? `sum(try_cast(${ident(monto)} as double))` : "null"} as monto ` +
      `from ${ident(C.tabla)} where ${f} >= date '${desde}' and ${ident(C.ref)} is not null group by 1`;
    const filas = (await md.query(sql)).rows.map((r) => ({ ref: r.ref, fecha: r.fecha, monto: r.monto == null ? null : Number(r.monto) }));
    log(`${filas.length} referencias con pago desde ${desde} (fecha: ${fecha}${monto ? `, monto: ${monto}` : ""})`);
    const total = { recibidos: 0, en_cartera: 0, nuevos: 0, propuestas: 0, avisos_funnel: 0 };
    for (let i = 0; i < filas.length; i += PARTE) {
      const r = await rpc("pagos_md_registrar", { p_filas: filas.slice(i, i + PARTE) });
      for (const k of Object.keys(total)) total[k] += Number(r?.[k] || 0);
    }
    const fin = await rpc("pagos_md_finalizar", { p_inicio: inicio, p_info: { ...total, desde, columna_fecha: fecha, columna_monto: monto } });
    log("listo", JSON.stringify(fin));
  } catch (e) {
    log("ERROR", e.message);
    try { await rpc("pagos_md_finalizar", { p_inicio: inicio, p_info: { error: e.message.slice(0, 400) } }); } catch { /* sin aviso */ }
  } finally {
    corriendo = false;
    md.end().catch(() => {});
  }
}

function iniciar() {
  if (!C.token || !C.key) {
    log("sin MOTHERDUCK_TOKEN o SUPABASE_SERVICE_ROLE_KEY: la sincronización de pagos no corre");
    return;
  }
  log(`cada ${C.cadaMin} min · ${C.db}.${C.tabla} «${C.ref}»`);
  setTimeout(sincronizar, 60 * 1000);
  setInterval(sincronizar, C.cadaMin * 60 * 1000);
}

module.exports = { iniciar, sincronizar, elegirColumnas, C, rpc };
