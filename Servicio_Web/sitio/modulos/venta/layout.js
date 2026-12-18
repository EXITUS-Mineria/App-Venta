// Base final de la venta en Excel, con el layout de venta de cada cartera (ver LAYOUT_JYP / LAYOUT_GRUPAL).
// Los datos salen de layout_propuesta (BASE_JYP / BASE_GRUPAL de Supabase; si el crédito ya no viene, la foto guardada al proponer).
// Venta Grupal = una pestaña «Grupal»; JyP = una pestaña «JyP»; Dual = un libro con las dos.
// Lo que la base no trae (calle, teléfono, puntos de reunión…) sale vacío.
const XLSX_CDN = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm";

const NP = ["nPendingK", "nPendingK_y", "nPendingK_x"];
const SALDO = ["nTotBalance", "nDueBalance_y", "nDueBalance_x", "nDueBalance"];
const DIAS = ["iDays", "Diasatraso_hoy", "dias hoy", "iDays_y", "iDays_x"];
const ESTATUS = ["vEstatCred", "vEstatCred_y", "vEstatCred_x"];
const CP = ["C.P", "CP", "C.P."];
const COLONIA = ["Colonia", "COLONIA", "vColonia", "Colonia_cliente"];

const vacio = (v) => v === null || v === undefined || String(v).trim() === "";
function tomar(d, claves) {
  for (const k of claves) if (!vacio(d?.[k])) return d[k];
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

/** Fecha a aaaa-mm-dd (así viene vOpenned en el layout Grupal). */
export function fechaISO(v) {
  const m = fechaDMA(v).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : fechaDMA(v);
}

// Cada columna: [encabezado exacto del layout, claves de la base | función(d, ctx) | null = vacía, tipo]
// tipo: m = monto (2 decimales), e = entero, f = dd/mm/aaaa, i = aaaa-mm-dd
const LAYOUT_JYP = [
  ["Venta", (d, c) => c.venta], ["vOpenned", ["vOpenned"], "f"], ["IdSol", ["IdSol"]], ["id origen", ["idOrigen"]],
  ["iCredId", ["iCredId"]], ["vReference", ["vReference"]], ["vName", ["vName"]], ["nPendingK", NP, "m"],
  ["nTotBalance", SALDO, "m"], ["iPayments", ["iPayments"], "e"], ["nPaid", ["nPaid"], "m"], ["nAmount", ["nAmount"], "m"],
  ["NTAMOUNT", ["nTAmount"], "m"], ["nDescuento", ["nDescuento"], "m"], ["vUltPago", ["vUltPago"], "f"], ["iDays", DIAS, "e"],
  ["vFrecuencia", ["vFrecuencia"]], ["vAfiliado", ["vAfiliado"]], ["Calle", ["Calle", "Direccion"]], ["Colonia", COLONIA],
  ["Municipio", ["Municipio"]], ["C.P", CP], ["Estado", ["Estado"]], ["Telefono", ["Telefono", "Celular", "TelefonoCasa"]],
  ["vSuc", ["vSuc"]], ["vEstatCred", ESTATUS], ["EMPRESA CREDITO ORIGEN ", ["Empresa Origen"]], ["endoso", ["endoso"]],
  ["Expediente", ["Expediente"]], ["Pagos", null], ["Asignacion", null],
];

const LAYOUT_GRUPAL = [
  ["Validacion", null], ["Venta", (d, c) => c.venta], ["iCredId", ["iCredId"]], ["vReference", ["vReference"]],
  ["vOpenned", ["vOpenned"], "i"], ["nAmount", ["nAmount"], "m"], ["nTAmount", ["nTAmount"], "m"], ["vSuc", ["vSuc"]],
  // integrante liquidado / cerrado que va con el grupo pero no se vende: sin estatus sale «No activo»
  ["vEstatCred", (d) => tomar(d, ESTATUS) || (d.Vender === "NO" ? "No activo" : "")],
  ["# Integrantes", ["Integrantes"], "e"], ["vGroupId", ["vGroupId"]], ["vGroup", ["vGroup"]], ["vName", ["vName"]],
  ["Capital Cliente", NP, "m"], ["Cartera Cliente", SALDO, "m"],
  ["Capital Grupal", (d, c) => c.grupos.get(d.vGroupId)?.capital, "m"], ["Total Grupal", (d, c) => c.grupos.get(d.vGroupId)?.total, "m"],
  ["Direccion", ["Direccion", "Calle"]], ["DelegacionMunicipio", ["Municipio"]], ["vCity", ["Municipio"]], ["vState_y", ["Estado"]],
  ["Codigo Postal", CP], ["TelefonoCasa", ["TelefonoCasa", "Telefono"]], ["Celular", ["Celular"]], ["Tipo cartera", null],
  ["Empresa Origen", () => "GR"], ["Comprador", null], ["vUltPago", ["vUltPago"], "f"], ["nPaid2", ["nPaid2", "nPaid"], "m"],
  ["Dias Atraso", DIAS, "e"], ["Colonia", COLONIA], ["Puntos reunion", ["Puntos reunion"]], ["op relation", ["vOpRelation"]],
  ["Validacion", null], ["Pagare", ["nTAmount"], "m"], ["iPayments", ["iPayments"], "e"], ["vFrecuencia", ["vFrecuencia"]],
  ["nDescuento", ["nDescuento"], "m"], ["Fichas pagadas", ["nPaymentsPaid"]],
  ["Vender", (d) => d.Vender ?? "SÍ"], ["MotivoNoVender", (d) => d.MotivoNoVender ?? ""],
];

function valor([, fuente, tipo], d, ctx) {
  const v = typeof fuente === "function" ? fuente(d, ctx) : fuente ? tomar(d, fuente) : "";
  if (tipo === "m") return numeroLimpio(v);
  if (tipo === "e") return numeroLimpio(v, true);
  if (tipo === "f") return fechaDMA(v);
  if (tipo === "i") return fechaISO(v);
  return v ?? "";
}

function hoja(nombre, layout, datos, ctx) {
  return { nombre, columnas: layout.map((c) => c[0]), filas: datos.map((d) => layout.map((c) => valor(c, d, ctx))) };
}

/** Capital y saldo total de cada grupo (suma de sus integrantes en la base final). */
function totalesPorGrupo(datos) {
  const m = new Map();
  for (const d of datos) {
    const g = m.get(d.vGroupId) || { capital: 0, total: 0 };
    g.capital += Number(numeroLimpio(tomar(d, NP))) || 0;
    g.total += Number(numeroLimpio(tomar(d, SALDO))) || 0;
    m.set(d.vGroupId, g);
  }
  return m;
}

/** Arma la base final sin descargarla: { nombre, hojas: [{ nombre, columnas, filas (arreglos) }] }. Grupal primero, luego JyP. */
export async function armarLayout(ctx, propuesta) {
  const filas = await ctx.rpc("layout_propuesta", { p_id: propuesta.id_propuesta });
  if (!filas?.length) throw new Error("La propuesta no tiene detalle.");
  const grupal = filas.filter((f) => f.tipo_cartera === "Grupal").map((f) => f.datos || {});
  const jyp = filas.filter((f) => f.tipo_cartera !== "Grupal").map((f) => f.datos || {});
  const c = { venta: propuesta.id_propuesta, grupos: totalesPorGrupo(grupal) };
  const hojas = [];
  if (grupal.length) hojas.push(hoja("Grupal", LAYOUT_GRUPAL, grupal, c));
  if (jyp.length) hojas.push(hoja("JyP", LAYOUT_JYP, jyp, c));
  // Nombre con la nomenclatura de la venta y el comprador: VTA-0300_Comprador_BaseFinal.xlsx
  return { nombre: nombreArchivo(propuesta, "BaseFinal", "xlsx"), hojas };
}

/** Libro de Excel de la base final: { nombre, XLSX, libro, registros }. */
export async function armarLibro(ctx, propuesta, cargarXLSX = () => import(XLSX_CDN)) {
  const { nombre, hojas } = await armarLayout(ctx, propuesta);
  const XLSX = await cargarXLSX();
  const libro = XLSX.utils.book_new();
  for (const h of hojas) {
    const ws = XLSX.utils.aoa_to_sheet([h.columnas, ...h.filas]);
    ws["!cols"] = h.columnas.map((t) => ({ wch: Math.max(12, t.length + 2) }));
    XLSX.utils.book_append_sheet(libro, ws, h.nombre);
  }
  return { nombre, XLSX, libro, registros: hojas.reduce((n, h) => n + h.filas.length, 0) };
}

export async function descargarLayout(ctx, propuesta, cargarXLSX) {
  const { nombre, XLSX, libro, registros } = await armarLibro(ctx, propuesta, cargarXLSX);
  XLSX.writeFile(libro, nombre);
  return registros;
}

/** Base final de una venta del Funnel por su folio. Devuelve los registros, o null si es histórica (sin propuesta). */
export async function descargarLayoutDeFolio(ctx, folio, comprador, cargarXLSX) {
  const id = await ctx.rpc("propuesta_de_folio", { p_folio: folio });
  return id ? descargarLayout(ctx, { id_propuesta: id, comprador }, cargarXLSX) : null;
}

/** Nombre de archivo con folio y comprador: VTA-0301_Jonathan_Caballero_Propuesta.csv */
export function nombreArchivo(p, sufijo, ext = "csv") {
  const comp = (p.comprador || "").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return `${p.id_propuesta}${comp ? `_${comp}` : ""}_${sufijo}.${ext}`;
}

/** CSV de la propuesta (un renglón por crédito), generado al momento, con nombre, saldos y fechas. */
export async function descargarPropuestaCSV(ctx, p) {
  const filas = await ctx.rpc("propuesta_descarga", { p_id: p.id_propuesta });
  if (!filas?.length) throw new Error("La propuesta no tiene créditos.");
  const cols = ["IdPropuesta", "Estatus", "Vendedor", "Comprador", "TipoCartera", "vGroupId", "NombreGrupo", "vReference", "NombreCliente",
    "Estado", "Municipio", "Colonia", "CP", "DiasMora", "Capital", "MontoOriginal", "SaldoTotal", "SaldoVencido",
    "FechaApertura", "UltimoPago", "Frecuencia", "Sucursal"];
  ctx.ui.descargarCSV(nombreArchivo(p, "Propuesta"), cols, filas.map((f) => ({
    IdPropuesta: p.id_propuesta, Estatus: p.estatus, Vendedor: p.usuario, Comprador: p.comprador || "", TipoCartera: f.tipo,
    vGroupId: f.vgroupid || "", NombreGrupo: f.grupo || "", vReference: f.vreference, NombreCliente: f.nombre || "",
    Estado: f.estado, Municipio: f.municipio, Colonia: f.colonia || "", CP: f.cp || "", DiasMora: f.dias, Capital: f.capital,
    MontoOriginal: f.monto_original ?? "", SaldoTotal: f.saldo_total ?? "", SaldoVencido: f.saldo_vencido ?? "",
    FechaApertura: f.fecha_apertura || "", UltimoPago: f.ultimo_pago || "", Frecuencia: f.frecuencia || "", Sucursal: f.sucursal || "" })));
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
