import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { filasGrupal } = createRequire(import.meta.url)("../../sync_contactos.js");

test("filasGrupal: renombra a las columnas del layout, omite vacíos y repetidos", () => {
  const r = filasGrupal([
    { vReference: " GI1 ", Direccion: "SALTILLO 1", Colonia: "", TelefonoFijo: null, Celular: "5629082939", "Punto de Reunion": "CLL NAYARIT" },
    { vReference: "GI1", Direccion: "SALTILLO 2", Colonia: "Centro", TelefonoFijo: "55", Celular: "", "Punto de Reunion": "" },
    { vReference: null, Direccion: "sin ref" }]);
  assert.deepEqual(r, [{ ref: "GI1", datos: { Direccion: "SALTILLO 2", Colonia: "Centro", TelefonoCasa: "55" } }]);
});

const { filaJyP, lectorCsv } = createRequire(import.meta.url)("../../sync_contactos.js");

test("lectorCsv: comillas, comas y saltos dentro de comillas, aun partidos en trozos", () => {
  const filas = [];
  const l = lectorCsv((f) => filas.push(f));
  const texto = 'a,b,c\r\n1,"x, ""y""\nz",3\n\n4,,5';
  for (let i = 0; i < texto.length; i += 3) l.escribir(texto.slice(i, i + 3)); // trozos de 3 letras
  l.fin();
  assert.deepEqual(filas, [["a", "b", "c"], ["1", 'x, "y"\nz', "3"], ["4", "", "5"]]);
});

test("filaJyP: toma calle, colonia y el primer teléfono con valor; sin referencia no hay fila", () => {
  assert.deepEqual(filaJyP({ vReference: " 1002196264-1 ", Calle: "VILLA HIDALGO 227", Colonia: "", Telefono: "", Telefono2: "6311670701", "Telefono Trabajo": "55" }),
    { ref: "1002196264-1", datos: { Calle: "VILLA HIDALGO 227", Telefono: "6311670701" } });
  assert.equal(filaJyP({ Calle: "x" }), null);
});
