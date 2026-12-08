// Base final para el comprador: sólo las columnas acordadas, con saldos de la base vigente.
// (layout_propuesta ya mezcla la foto guardada al proponer con la base actual BASE_JYP / BASE_GRUPAL).
export const COLUMNAS_COMPRADOR = [
  "Venta", "vOpenned", "vReference", "nPendingK", "nTotBalance", "iPayments", "nPaid", "nAmount", "nTAmount",
  "nDescuento", "vUltPago", "iDays", "vFrecuencia", "vAfiliado", "Colonia", "Municipio", "C.P", "Estado",
  "vEstatCred", "Expediente",
];
const MONTOS = new Set(["nPendingK", "nTotBalance", "nPaid", "nAmount", "nTAmount", "nDescuento"]);
const ENTEROS = new Set(["iPayments", "iDays"]);
// nombres alternos de cada columna según la base (JyP trae sufijos _x/_y; Grupal usa CP y Diasatraso_hoy)
const ALTERNOS = {
  nPendingK: ["nPendingK", "nPendingK_y", "nPendingK_x"],
  nTotBalance: ["nTotBalance", "nDueBalance_y", "nDueBalance_x", "nDueBalance"],
  iDays: ["iDays", "Diasatraso_hoy", "dias hoy", "iDays_y", "iDays_x"],
  vEstatCred: ["vEstatCred", "vEstatCred_y", "vEstatCred_x"],
  "C.P": ["C.P", "CP", "C.P."],
  Colonia: ["Colonia", "COLONIA", "vColonia", "Colonia_cliente"],
};

const vacio = (v) => v === null || v === undefined || String(v).trim() === "";
function tomar(d, col) {
  for (const k of ALTERNOS[col] || [col]) if (!vacio(d?.[k])) return d[k];
  return "";
}

/** Número limpio: quita $ y comas; montos a 2 decimales (evita 6666.66015625), contadores enteros. */
export function numeroLimpio(v, enteros = false) {
  if (vacio(v)) return "";
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n)) return String(v);
  return enteros ? Math.round(n) : Math.round(n * 100) / 100;
}

/** Fecha a dd/mm/aaaa: acepta serial de Excel (42538), aaaa-mm-dd y dd/mm/aaaa hh:mm. */
export function fechaDMA(v) {
  if (vacio(v)) return "";
  const t = String(v).trim();
  const dos = (n) => String(n).padStart(2, "0");
  if (/^\d{4,5}(\.\d+)?$/.test(t)) {
    const f = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 86400000);
    return `${dos(f.getUTCDate())}/${dos(f.getUTCMonth() + 1)}/${f.getUTCFullYear()}`;
  }
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${dos(m[1])}/${dos(m[2])}/${m[3]}`;
  return t;
}

/** Renglón de la base del comprador a partir de los datos del crédito. */
export function filaComprador(d, venta) {
  const fila = { Venta: venta };
  for (const c of COLUMNAS_COMPRADOR.slice(1)) {
    const v = tomar(d, c);
    fila[c] = MONTOS.has(c) || ENTEROS.has(c) ? numeroLimpio(v, ENTEROS.has(c))
      : c === "vOpenned" || c === "vUltPago" ? fechaDMA(v) : v;
  }
  return fila;
}

/** Arma la base final para el comprador sin descargarla: { nombre, columnas, filas }. */
export async function armarLayout(ctx, propuesta) {
  const filas = await ctx.rpc("layout_propuesta", { p_id: propuesta.id_propuesta });
  if (!filas?.length) throw new Error("La propuesta no tiene detalle.");
  // Grupal: el grupo va entero; los integrantes liquidados / cerrados salen con Vender = NO (no se les cobra)
  const marcaGrupo = filas.some((f) => f.tipo_cartera === "Grupal");
  const columnas = marcaGrupo ? [...COLUMNAS_COMPRADOR, "Vender", "MotivoNoVender"] : [...COLUMNAS_COMPRADOR];
  const salida = filas.map((f) => {
    const d = f.datos || {};
    const fila = filaComprador(d, propuesta.id_propuesta);
    if (d.Vender === "NO" && vacio(fila.vEstatCred)) fila.vEstatCred = "No activo";
    if (marcaGrupo) { fila.Vender = d.Vender ?? (f.tipo_cartera === "Grupal" ? "SÍ" : ""); fila.MotivoNoVender = d.MotivoNoVender ?? ""; }
    return fila;
  });
  // Nombre con la nomenclatura de la venta y el comprador: VTA-0300_Comprador_BaseFinal.csv
  return { nombre: nombreArchivo(propuesta, "BaseFinal"), columnas, filas: salida };
}

export async function descargarLayout(ctx, propuesta) {
  const { nombre, columnas, filas } = await armarLayout(ctx, propuesta);
  ctx.ui.descargarCSV(nombre, columnas, filas, "latin1");
  return filas.length;
}

/** Nombre de archivo con folio y comprador: VTA-0301_Jonathan_Caballero_Propuesta.csv */
export function nombreArchivo(p, sufijo) {
  const comp = (p.comprador || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return `${p.id_propuesta}${comp ? `_${comp}` : ""}_${sufijo}.csv`;
}

/** CSV de la propuesta (un renglón por crédito), generado al momento, con nombre, saldos y fechas. */
export async function descargarPropuestaCSV(ctx, p) {
  const filas = await ctx.rpc("propuesta_descarga", { p_id: p.id_propuesta });
  if (!filas?.length) throw new Error("La propuesta no tiene créditos.");
  const cols = ["IdPropuesta", "Estatus", "Vendedor", "Comprador", "TipoCartera", "vGroupId", "NombreGrupo", "vReference", "NombreCliente",
    "Estado", "Municipio", "Colonia", "CP", "DiasMora", "Capital", "MontoOriginal", "SaldoTotal", "SaldoVencido",
    "FechaApertura", "UltimoPago", "Frecuencia"];
  ctx.ui.descargarCSV(nombreArchivo(p, "Propuesta"), cols, filas.map((f) => ({
    IdPropuesta: p.id_propuesta, Estatus: p.estatus, Vendedor: p.usuario, Comprador: p.comprador || "", TipoCartera: f.tipo,
    vGroupId: f.vgroupid || "", NombreGrupo: f.grupo || "", vReference: f.vreference, NombreCliente: f.nombre || "",
    Estado: f.estado, Municipio: f.municipio, Colonia: f.colonia || "", CP: f.cp || "", DiasMora: f.dias, Capital: f.capital,
    MontoOriginal: f.monto_original ?? "", SaldoTotal: f.saldo_total ?? "", SaldoVencido: f.saldo_vencido ?? "",
    FechaApertura: f.fecha_apertura || "", UltimoPago: f.ultimo_pago || "", Frecuencia: f.frecuencia || "" })));
  return filas.length;
}

/** Revisión: sólo las referencias, para preguntar si siguen disponibles para venta. */
export async function descargarCuentasRevision(ctx, p) {
  const filas = await ctx.rpc("creditos_propuesta", { p_id: p.id_propuesta });
  if (!filas?.length) throw new Error("La propuesta no tiene créditos.");
  const cols = ["IdPropuesta", "Comprador", "TipoCartera", "vReference", "vGroupId", "Capital"];
  ctx.ui.descargarCSV(nombreArchivo(p, "Cuentas_Revision"), cols, filas.map((f) => ({
    IdPropuesta: p.id_propuesta, Comprador: p.comprador || "", TipoCartera: f.tipo, vReference: f.vreference,
    vGroupId: f.vgroupid || "", Capital: f.capital })));
  return filas.length;
}
