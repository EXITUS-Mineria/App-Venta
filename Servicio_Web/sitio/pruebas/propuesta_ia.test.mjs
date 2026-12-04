import { test } from "node:test";
import assert from "node:assert/strict";
import "./ayuda.mjs";
import { prepararCatalogo, interpretar, aplicarCorrecciones, capitalObjetivo, normalizar, nombrePropio, distancia }
  from "../modulos/propuesta_ia/interprete.js";

const geo = [["JALISCO", "GUADALAJARA"], ["JALISCO", "ZAPOPAN"], ["NAYARIT", "TEPIC"], ["MEXICO", "TOLUCA"],
  ["CIUDAD DE MEXICO", "CUAUHTEMOC"], ["CHIHUAHUA", "CUAUHTEMOC"], ["PUEBLA", "PUEBLA"], ["TLAXCALA", "TLAXCALA"],
  ["VERACRUZ DE IGNACIO DE LA LLAVE", "XALAPA"], ["VERACRUZ DE IGNACIO DE LA LLAVE", "VERACRUZ"], ["SAN LUIS POTOSI", "SAN LUIS POTOSI"],
  ["MICHOACAN DE OCAMPO", "MORELIA"], ["TABASCO", "CENTRO"]].map(([estado, municipio]) => ({ estado, municipio, registros: 1 }));
const cat = prepararCatalogo(geo);
const muni = (r) => r.municipios.map((m) => `${m.municipio}/${m.estado}`);

test("normalizar, nombrePropio y distancia", () => {
  assert.equal(normalizar("  Querétaro,  Méx. "), "QUERETARO MEX");
  assert.equal(nombrePropio("SAN LUIS DE LA PAZ"), "San Luis de la Paz");
  assert.equal(distancia("GUADALAJRA", "GUADALAJARA"), 1);
  assert.ok(distancia("TEPIC", "MONTERREY", 2) > 2);
});

test("interpreta tipo, estados, municipios con faltas, valor de compra, centavos y comprador", () => {
  const txt = "Quiero una propuesta grupal de Jalisco y Nayarit, municipios Guadalajra y Tepik, compra de 15 mil a 26 centavos para Juan Pérez";
  const r = interpretar(txt, cat);
  assert.equal(r.tipo, "Grupal");
  assert.deepEqual(r.estados, ["JALISCO", "NAYARIT"]);
  assert.deepEqual(muni(r), ["GUADALAJARA/JALISCO", "TEPIC/NAYARIT"]);
  assert.equal(r.valor, 15000); assert.equal(r.centavos, 0.26); assert.equal(r.comprador, "Juan Pérez");
  assert.deepEqual(r.correcciones.map((c) => `${c.de}→${c.a}`), ["Guadalajra→Guadalajara", "Tepik→Tepic"]);
  assert.equal(aplicarCorrecciones(txt, r.correcciones),
    "Quiero una propuesta grupal de Jalisco y Nayarit, municipios Guadalajara y Tepic, compra de 15 mil a 26 centavos para Juan Pérez");
  assert.equal(capitalObjetivo(r), 57692);
});

test("abreviaturas de estado, $ con comas, centavos «.16» y comprador con título", () => {
  const r = interpretar("jyp en edomex toluca por $15,000 a .16 comprador: Lic. Edgar Velez", cat);
  assert.equal(r.tipo, "JyP"); assert.deepEqual(r.estados, ["MEXICO"]); assert.deepEqual(muni(r), ["TOLUCA/MEXICO"]);
  assert.equal(r.valor, 15000); assert.equal(r.centavos, 0.16); assert.equal(r.comprador, "Lic. Edgar Velez");
  assert.equal(r.correcciones.length, 0, "una abreviatura no se reescribe");
});

test("capital escrito, Dual, «millones» y estado completo sin municipios", () => {
  let r = interpretar("dual veracruz xalapa capital de 200 mil", cat);
  assert.equal(r.tipo, "Dual"); assert.equal(r.capital, 200000); assert.equal(r.valor, null);
  assert.deepEqual(r.estados, ["VERACRUZ DE IGNACIO DE LA LLAVE"]); assert.deepEqual(muni(r), ["XALAPA/VERACRUZ DE IGNACIO DE LA LLAVE"]);
  r = interpretar("Puebla y tlaxcla, presupuesto 1.5 millones a 0.26", cat);
  assert.deepEqual(r.estados, ["PUEBLA", "TLAXCALA"]); assert.equal(r.municipios.length, 0);
  assert.equal(r.valor, 1500000); assert.equal(r.centavos, 0.26);
  assert.equal(capitalObjetivo({ capital: null, valor: 15000, centavos: 0.16 }), 93750);
});

test("municipio repetido en dos estados: pregunta, o usa el estado escrito", () => {
  let r = interpretar("grupal en cuauhtemoc 15000", cat);
  assert.equal(r.municipios.length, 0);
  assert.deepEqual(r.dudas[0].opciones.map((o) => o.estado).sort(), ["CHIHUAHUA", "CIUDAD DE MEXICO"]);
  r = interpretar("grupal cdmx cuauhtemoc 15000", cat);
  assert.deepEqual(muni(r), ["CUAUHTEMOC/CIUDAD DE MEXICO"]);
});

test("municipio sin estado agrega su estado; nombre repetido estado/municipio", () => {
  let r = interpretar("grupal morelia 20 mil", cat);
  assert.deepEqual(r.estados, ["MICHOACAN DE OCAMPO"]); assert.ok(r.avisos[0].includes("Morelia"));
  r = interpretar("jyp Veracruz, Veracruz 10 mil", cat);
  assert.deepEqual(r.estados, ["VERACRUZ DE IGNACIO DE LA LLAVE"]);
  assert.deepEqual(muni(r), ["VERACRUZ/VERACRUZ DE IGNACIO DE LA LLAVE"]);
});

test("palabra no reconocida ofrece opciones parecidas", () => {
  const r = interpretar("grupal de Zapopam y Guadalajaraa", cat);
  assert.deepEqual(muni(r), ["ZAPOPAN/JALISCO", "GUADALAJARA/JALISCO"]);
  assert.deepEqual(muni(interpretar("grupal en Moreliaa", cat)), ["MORELIA/MICHOACAN DE OCAMPO"], "corrige faltas cercanas");
  const r2 = interpretar("grupal en Morrlliaa", cat);
  assert.equal(r2.municipios.length, 0);
  assert.ok(r2.dudas.some((d) => d.escrito === "Morrlliaa" && d.opciones.some((o) => o.nombre === "MORELIA")), "lo lejano se pregunta");
});
