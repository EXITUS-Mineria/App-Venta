// ============================================================
// Intérprete de la Propuesta IA: convierte lo que escribe el vendedor
// («grupal en Jalisco y Nayarit, municipios Guadalajra y Tepic, compra de 15 mil a 26 centavos para Juan Pérez»)
// en tipo de cartera, estados, municipios, valor de compra / capital, centavos y comprador.
// Corrige la escritura de estados y municipios contra el catálogo de la cartera (sin acentos, abreviaturas
// y faltas de ortografía) y propone opciones para lo que no reconoce. Sin red ni dependencias: funciones puras.
// ============================================================

/** Mayúsculas, sin acentos ni signos; espacios simples. */
export function normalizar(s) {
  return String(s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toUpperCase().replace(/[^A-Z0-9Ñ ]+/g, " ").replace(/\s+/g, " ").trim();
}

/** «SAN LUIS POTOSI» → «San Luis Potosi». */
export function nombrePropio(s) {
  const chicas = new Set(["DE", "DEL", "LA", "LAS", "LOS", "Y", "EL"]);
  return String(s ?? "").toLowerCase().split(" ").map((p, i) =>
    i > 0 && chicas.has(p.toUpperCase()) ? p : p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
}

/** Distancia de edición (Levenshtein) con tope: devuelve tope+1 si se pasa. */
export function distancia(a, b, tope = 3) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > tope) return tope + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let minFila = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < minFila) minFila = cur[j];
    }
    if (minFila > tope) return tope + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Errores tolerados según el largo de la palabra escrita. */
const tolerancia = (n) => (n <= 4 ? 0 : n <= 7 ? 1 : n <= 11 ? 2 : 3);

// Abreviaturas y nombres cortos → prefijo del nombre oficial en el catálogo.
const ALIAS_ESTADO = {
  "EDOMEX": "MEXICO", "EDO MEX": "MEXICO", "EDO DE MEXICO": "MEXICO", "ESTADO DE MEXICO": "MEXICO", "EDO MEXICO": "MEXICO",
  "CDMX": "CIUDAD DE MEXICO", "DF": "CIUDAD DE MEXICO", "D F": "CIUDAD DE MEXICO", "DISTRITO FEDERAL": "CIUDAD DE MEXICO",
  "NL": "NUEVO LEON", "SLP": "SAN LUIS POTOSI", "QROO": "QUINTANA ROO", "Q ROO": "QUINTANA ROO",
  "BC": "BAJA CALIFORNIA", "BCN": "BAJA CALIFORNIA", "BCS": "BAJA CALIFORNIA SUR", "QRO": "QUERETARO", "GTO": "GUANAJUATO",
  "AGS": "AGUASCALIENTES", "CHIS": "CHIAPAS", "CHIH": "CHIHUAHUA", "COAH": "COAHUILA", "COL": "COLIMA", "DGO": "DURANGO",
  "GRO": "GUERRERO", "HGO": "HIDALGO", "JAL": "JALISCO", "MICH": "MICHOACAN", "MOR": "MORELOS", "NAY": "NAYARIT",
  "OAX": "OAXACA", "PUE": "PUEBLA", "SIN": "SINALOA", "SON": "SONORA", "TAB": "TABASCO", "TAMPS": "TAMAULIPAS",
  "TLAX": "TLAXCALA", "VER": "VERACRUZ", "YUC": "YUCATAN", "ZAC": "ZACATECAS", "CAMP": "CAMPECHE",
  "VERACRUZ": "VERACRUZ", "MICHOACAN": "MICHOACAN", "COAHUILA": "COAHUILA", "QUERETARO": "QUERETARO",
};

// Abreviaturas comunes de municipios.
const ALIAS_MUNI = { "GDL": "GUADALAJARA", "MTY": "MONTERREY", "NEZA": "NEZAHUALCOYOTL", "CD JUAREZ": "JUAREZ", "CIUDAD JUAREZ": "JUAREZ",
  "TLAQUE": "TLAQUEPAQUE", "SAN PEDRO TLAQUEPAQUE": "TLAQUEPAQUE", "CANCUN": "QUINTANA ROO|BENITO JUAREZ",
  "VILLAHERMOSA": "TABASCO|CENTRO", "CHETUMAL": "QUINTANA ROO|OTHON P BLANCO", "TUXTLA": "CHIAPAS|TUXTLA GUTIERREZ" };
const PREFIJO_VACIO = new Set(["SAN", "SANTA", "SANTO", "VILLA", "CIUDAD", "GENERAL", "EL", "LA", "LOS", "LAS", "SAN JUAN", "SAN PEDRO",
  "SAN JOSE", "SAN MIGUEL", "SANTA MARIA", "SAN ANDRES", "SAN FRANCISCO", "SAN MARTIN", "SANTIAGO", "HEROICA", "NUEVO", "NUEVA"]);
const CONECTOR = new Set(["DE", "DEL", "LA", "LAS", "LOS", "EL", "Y"]);

// Palabras de la petición que no son lugares (no se marcan como «no reconocido»).
const COMUNES = new Set(("QUIERO QUISIERA NECESITO DAME ARMA ARMAME HAZME GENERA UNA UN UNOS UNAS PROPUESTA PROPUESTAS VENTA " +
  "DE DEL LA LAS LOS EL Y E O EN CON POR PARA A AL SU SUS QUE MAS SIN TODO TODOS TODAS ESTADO ESTADOS MUNICIPIO MUNICIPIOS " +
  "ZONA ZONAS CIUDAD CIUDADES CARTERA CREDITOS CREDITO GRUPOS GRUPO GRUPAL GRUPALES JYP J P INDIVIDUAL INDIVIDUALES DUAL " +
  "AMBAS AMBOS MIXTA COMPRA COMPRAR VALOR PRECIO PAGAR PAGO PRESUPUESTO INVERSION CAPITAL MONTO PESOS MIL MILES MILLON " +
  "MILLONES CENTAVOS CENTAVO CTS COMPRADOR CLIENTE LIC LICENCIADO LICENCIADA SR SRA ING DR TOTAL POR FAVOR GRACIAS COMO " +
  "HASTA APROX APROXIMADO ALREDEDOR ME LE ES SON ESTA ESTE ESOS ESAS SOLO NADA MAS MENOS MXN MN K HOLA BUEN BUENAS BUENOS DIAS " +
  "TARDES NOCHES ALGO NUEVO NUEVA OTRO OTRA OTROS PAGUE PAGA TIENE TIENEN QUIERE QUIEREN PIDE PIDIO NECESITA BUSCA BUSCO " +
  "PUEDES PUEDE FAVOR TAMBIEN TODA CADA ENTRE MISMO MISMA COMO DONDE CUANDO SEGUN EJEMPLO ESTADOS UNIDOS PESO DINERO").split(" "));

/** Prepara el catálogo [{estado, municipio}] una sola vez. */
export function prepararCatalogo(geo) {
  const estados = new Map();          // normalizado → nombre del catálogo
  const munis = new Map();            // normalizado → [{estado, municipio}]
  for (const g of geo || []) {
    if (!g.estado) continue;
    estados.set(normalizar(g.estado), g.estado);
    if (!g.municipio) continue;
    const k = normalizar(g.municipio);
    const l = munis.get(k) || [];
    if (!l.some((x) => x.estado === g.estado)) l.push({ estado: g.estado, municipio: g.municipio });
    munis.set(k, l);
  }
  // alias → nombre del catálogo (por prefijo: VERACRUZ → VERACRUZ DE IGNACIO DE LA LLAVE)
  const alias = new Map();
  for (const [a, pref] of Object.entries(ALIAS_ESTADO)) {
    const hit = [...estados.keys()].filter((e) => e === pref || e.startsWith(pref + " ")).sort((x, y) => x.length - y.length)[0];
    if (hit) alias.set(a, estados.get(hit));
  }
  // municipios por el principio de su nombre (ECATEPEC → ECATEPEC DE MORELOS) y abreviaturas
  const prefijos = new Map();
  for (const [k, l] of munis) {
    const p = k.split(" ");
    for (let n = 1; n < p.length; n++) {
      const pre = p.slice(0, n).join(" ");
      if (CONECTOR.has(p[n - 1]) || PREFIJO_VACIO.has(pre) || pre.length < 5) continue;
      prefijos.set(pre, [...(prefijos.get(pre) || []), ...l]);
    }
  }
  for (const [a, valor] of Object.entries(ALIAS_MUNI)) {
    if (munis.has(a)) continue;                        // el nombre ya existe tal cual en la cartera
    const [edo, nombre] = valor.includes("|") ? valor.split("|") : [null, valor];
    const l = (munis.get(nombre) || prefijos.get(nombre) || []).filter((o) => !edo || normalizar(o.estado).startsWith(edo));
    if (l.length) prefijos.set(a, l);
  }
  const largo = (k) => k.split(" ").length;
  return { estados, munis, alias, prefijos, maxPalabras: Math.max(1, ...[...estados.keys(), ...munis.keys(), ...alias.keys()].map(largo)) };
}

/** Monto escrito («15 mil», «$15,000», «1.5 millones», «150k») → número. */
function leerMonto(num, unidad) {
  let n = num.replace(/\s/g, "");
  // 15,000.50 / 15.000 / 1.5
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(n)) n = n.replace(/,/g, "");
  else if (/^\d{1,3}(\.\d{3})+$/.test(n)) n = n.replace(/\./g, "");
  else n = n.replace(",", ".");
  let v = Number(n);
  if (!Number.isFinite(v)) return null;
  const u = (unidad || "").toLowerCase();
  if (/^(mil|k)$/.test(u)) v *= 1000;
  else if (/^(millon|millones|mdp|m|mm)$/.test(u)) v *= 1000000;
  return v;
}

/**
 * Interpreta el texto. `cat` = prepararCatalogo(geo).
 * Devuelve { tipo, estados[], municipios[{estado, municipio}], valor, capital, centavos, comprador,
 *            correcciones[{de, a, inicio, fin}], dudas[{escrito, opciones[{tipo, nombre, estado?}]}], avisos[] }.
 */
export function interpretar(texto, cat) {
  const r = { tipo: null, estados: [], municipios: [], valor: null, capital: null, centavos: null, comprador: null,
    correcciones: [], dudas: [], avisos: [] };
  let t = String(texto ?? "");
  const tachar = (m) => { t = t.slice(0, m.index) + " ".repeat(m[0].length) + t.slice(m.index + m[0].length); };

  // --- tipo de cartera
  const n0 = normalizar(t);
  const hayGrupal = /\bGRUPAL(ES)?\b|\bGRUPOS?\b/.test(n0);
  const hayJyP = /\bJ ?Y ?P\b|\bJ P\b|\bJYP\b|\bINDIVIDUAL(ES)?\b/.test(n0) || /j\s*&\s*p/i.test(t);
  if (/\bDUAL\b|\bAMBAS\b|\bAMBOS\b|\bMIXTA\b/.test(n0) || (hayGrupal && hayJyP)) r.tipo = "Dual";
  else if (hayGrupal) r.tipo = "Grupal";
  else if (hayJyP) r.tipo = "JyP";

  // --- comprador: «comprador/cliente: Nombre» o «para (el lic.) Nombre Apellido»
  const NOMBRE = "([A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ.]+(?:\\s+(?:de\\s+la\\s+|de\\s+|del\\s+)?[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ.]+){0,4})";
  const TITULO = "((?:[Ll]ic\\.?|[Ll]icenciad[oa]|[Ii]ng\\.?|[Ss]r\\.?|[Ss]ra\\.?|[Dd]r\\.?)\\s*)?";
  const reComp = new RegExp("\\b(?:[Cc]omprador|[Cc]liente|COMPRADOR|CLIENTE)\\s*[:=]?\\s*(?:es\\s+)?(?:el\\s+|la\\s+)?" + TITULO + NOMBRE);
  const rePara = new RegExp("\\b[Pp]ara\\s+(?:el\\s+|la\\s+)?" + TITULO + NOMBRE);
  let mc = t.match(reComp);
  if (!mc) {
    const ml = t.match(/\b(?:comprador|cliente)\s*:\s*([^,.;\n]{3,60})/i);
    if (ml) mc = Object.assign([ml[0], "", ml[1].replace(/\s+(?:por|de|con|a|en)\s+\$?\d.*$/i, "").trim()], { index: ml.index });
  }
  if (!mc) {
    const mp = t.match(rePara);
    // «para Jalisco» no es comprador
    if (mp && !esLugar(normalizar(mp[2]), cat)) mc = mp;
  }
  if (mc && esLugar(normalizar(mc[2]), cat) && !/:/.test(mc[0])) mc = null;
  if (mc) {
    const nombre = mc[2].trim();
    if (nombre.length >= 3) {
      r.comprador = (mc[1] ? mc[1].trim() + " " : "") + nombre;
      const fin = mc.index + mc[0].indexOf(mc[2]) + mc[2].length;
      t = t.slice(0, mc.index) + " ".repeat(fin - mc.index) + t.slice(fin);
    }
  }

  // --- centavos: «26 centavos», «a .26», «0.16», «16¢»
  const reCent = /(?:\b(\d{1,2}(?:[.,]\d+)?)\s*(?:centavos?|cts?\.?|¢))|(?:(?:\ba|\bpor|\bal)\s+(0?[.,]\d{1,2})\b)|(?:(?:^|\s)(0?[.,]\d{2})\b(?!\s*(?:mil|k|millon)))/i;
  const mcent = t.match(reCent);
  if (mcent) {
    const v = Number((mcent[1] || mcent[2] || mcent[3]).replace(",", "."));
    if (v > 0) r.centavos = v >= 1 ? v / 100 : v;
    tachar(mcent);
  }

  // --- montos: el primero ligado a «capital/cartera» es capital; el de «compra/valor/pagar…» (o sin palabra) es valor
  const reMonto = /\$?\s*(\d[\d.,]*)\s*(mil|k|millones|millon|mdp|mm|m)?\b/gi;
  for (const m of [...t.matchAll(reMonto)]) {
    const v = leerMonto(m[1], m[2]);
    if (!(v >= 100)) continue;                       // ignora números chicos (días, años cortos)
    const antes = normalizar(t.slice(Math.max(0, m.index - 30), m.index));
    const despues = normalizar(t.slice(m.index + m[0].length, m.index + m[0].length + 25));
    const esCapital = /\b(CAPITAL|CARTERA|SALDO)\b/.test(antes.split(" ").slice(-3).join(" ")) ||
      /^(DE )?(CAPITAL|CARTERA|SALDO)\b/.test(despues);
    if (esCapital && r.capital === null) r.capital = v;
    else if (!esCapital && r.valor === null) r.valor = v;
    t = t.slice(0, m.index) + " ".repeat(m[0].length) + t.slice(m.index + m[0].length);
  }

  // --- lugares: palabras con su posición en el texto original
  const palabras = [...t.matchAll(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/g)].map((m) => ({ raw: m[0], n: normalizar(m[0]), i: m.index, f: m.index + m[0].length }));
  const usadas = new Set();
  const hallazgos = [];   // {clase:'estado'|'municipio', nombre, estado?, de, a, ini, fin, exacto, opciones?}
  const contexto = (i) => (i > 0 ? palabras[i - 1].n : "") + " " + (i > 1 ? palabras[i - 2].n : "");

  for (let i = 0; i < palabras.length; i++) {
    if (usadas.has(i)) continue;
    let mejor = null;
    for (let n = Math.min(cat.maxPalabras, palabras.length - i); n >= 1; n--) {
      const tramo = palabras.slice(i, i + n);
      if (tramo.some((_, k) => usadas.has(i + k))) continue;
      if (tramo.every((p) => COMUNES.has(p.n))) continue;
      const frase = tramo.map((p) => p.n).join(" ");
      const c = buscar(frase, cat, contexto(i), new Set(hallazgos.filter((x) => x.clase === "estado").map((x) => x.nombre)));
      if (c && (!mejor || c.dist < mejor.dist || (c.dist === mejor.dist && n > mejor.n))) mejor = { ...c, n, tramo };
      if (mejor && mejor.dist === 0) break;
    }
    if (!mejor) continue;
    for (let k = 0; k < mejor.n; k++) usadas.add(i + k);
    const ini = mejor.tramo[0].i, fin = mejor.tramo[mejor.tramo.length - 1].f;
    hallazgos.push({ ...mejor, de: String(texto).slice(ini, fin), ini, fin });
    i += mejor.n - 1;
  }

  // estados primero (de alias o nombre); los municipios ambiguos se resuelven con los estados pedidos
  for (const x of hallazgos.filter((x) => x.clase === "estado")) if (!r.estados.includes(x.nombre)) r.estados.push(x.nombre);
  for (const x of hallazgos.filter((x) => x.clase === "municipio")) {
    let ops = x.opciones;
    if (ops.length > 1 && r.estados.length) {
      const dentro = ops.filter((o) => r.estados.includes(o.estado));
      if (dentro.length) ops = dentro;
    }
    if (ops.length === 1) {
      const o = ops[0];
      if (!r.municipios.some((m) => m.estado === o.estado && m.municipio === o.municipio)) r.municipios.push(o);
      if (!r.estados.includes(o.estado)) { r.estados.push(o.estado); r.avisos.push(`${nombrePropio(o.municipio)} está en ${nombrePropio(o.estado)}: lo agregué.`); }
    } else {
      r.dudas.push({ escrito: x.de, ini: x.ini, fin: x.fin,
        opciones: ops.slice(0, 6).map((o) => ({ clase: "municipio", nombre: o.municipio, estado: o.estado })) });
    }
  }
  // correcciones de escritura (sólo lo que no coincidía exacto)
  for (const x of hallazgos) {
    if (x.exacto || x.clase === "estado" && x.alias) continue;
    const correcto = nombrePropio(x.clase === "estado" ? x.nombre : (x.opciones[0] || {}).municipio || x.nombre);
    if (normalizar(x.de) !== normalizar(correcto)) r.correcciones.push({ de: x.de, a: correcto, ini: x.ini, fin: x.fin });
  }
  // palabras sueltas que parecen lugar y no se reconocieron
  for (let i = 0; i < palabras.length; i++) {
    const p = palabras[i];
    if (usadas.has(i) || COMUNES.has(p.n) || p.n.length < 5) continue;
    const ops = sugerencias(p.n, cat);
    if (ops.length) r.dudas.push({ escrito: p.raw, ini: p.i, fin: p.f, opciones: ops });
  }
  if (r.centavos !== null && (r.centavos <= 0 || r.centavos >= 1)) r.avisos.push("Los centavos deben estar entre 0.01 y 0.99.");
  return r;
}

function esLugar(n, cat) {
  const p = n.split(" ");
  return cat.estados.has(n) || cat.munis.has(n) || cat.alias.has(n) || cat.estados.has(p[0]) || cat.munis.has(p[0]) ||
    cat.alias.has(p[0]) || p.some((x) => COMUNES.has(x) && !CONECTOR.has(x));
}

/** Busca una frase normalizada como estado o municipio (exacta, alias o con faltas). */
function buscar(frase, cat, ctx, yaEstados = new Set()) {
  const prefiereMuni = /\bMUNICIPIOS?\b|\bCIUDAD(ES)?\b/.test(ctx) && !/\bESTADOS?\b/.test(ctx);
  const estado = cat.estados.get(frase) || cat.alias.get(frase);
  const exactos = cat.munis.get(frase), pre = cat.prefijos.get(frase);
  const munis = exactos || pre ? [...(exactos || []), ...(pre || [])] : null;
  if (estado && munis && (prefiereMuni || yaEstados.has(estado)) && munis.some((m) => m.estado === estado || prefiereMuni))
    return { clase: "municipio", nombre: frase, opciones: munis, dist: 0, exacto: true };
  if (estado) return { clase: "estado", nombre: estado, dist: 0, exacto: true, alias: !cat.estados.has(frase) };
  if (munis) return { clase: "municipio", nombre: frase, opciones: munis, dist: 0, exacto: true };
  if (frase.length < 4) return null;
  const tol = tolerancia(frase.replace(/ /g, "").length);
  if (!tol) return null;
  let mejor = null;
  const palabras = frase.split(" ").length;
  const probar = (k, clase, valor) => {
    if (k.split(" ").length !== palabras) return;
    const d = distancia(frase, k, tol);
    if (d > tol) return;
    if (!mejor || d < mejor.dist || (d === mejor.dist && clase === "estado" && !prefiereMuni))
      mejor = clase === "estado" ? { clase, nombre: valor, dist: d, exacto: false } : { clase, nombre: k, opciones: valor, dist: d, exacto: false };
  };
  for (const [k, v] of cat.estados) probar(k, "estado", v);
  for (const [k, v] of cat.munis) probar(k, "municipio", v);
  return mejor;
}

/** Hasta 3 lugares parecidos a una palabra no reconocida. */
export function sugerencias(n, cat, max = 3) {
  const tol = Math.max(2, tolerancia(n.length) + 1);
  const out = [];
  for (const [k, v] of cat.estados) { const d = distancia(n, k, tol); if (d <= tol) out.push({ d, clase: "estado", nombre: v }); }
  for (const [k, v] of cat.munis) {
    const d = Math.min(distancia(n, k, tol), distancia(n, k.split(" ")[0], tol) + (k.includes(" ") ? 1 : 0));
    if (d <= tol) for (const o of v) out.push({ d, clase: "municipio", nombre: o.municipio, estado: o.estado });
  }
  return out.sort((a, b) => a.d - b.d).slice(0, max).map(({ d, ...o }) => o);
}

/** Aplica las correcciones al texto (de atrás hacia adelante para no mover posiciones). */
export function aplicarCorrecciones(texto, correcciones) {
  let s = String(texto ?? "");
  for (const c of [...correcciones].sort((a, b) => b.ini - a.ini)) s = s.slice(0, c.ini) + c.a + s.slice(c.fin);
  return s;
}

/** Capital a armar: el escrito, o valor de compra ÷ centavos. */
export function capitalObjetivo({ capital, valor, centavos }) {
  if (capital > 0) return Math.round(capital);
  if (valor > 0 && centavos > 0) return Math.round(valor / centavos);
  return null;
}

export const CENTAVOS_DEFECTO = { JyP: 0.16, Grupal: 0.26 };
