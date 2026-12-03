import { test } from "node:test";
import assert from "node:assert/strict";
import { window } from "./ayuda.mjs";
import * as sesion from "../nucleo/sesion.js";

if (!globalThis.localStorage) Object.defineProperty(globalThis, "localStorage", { value: window.localStorage, configurable: true });

const UA_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const UA_EDGE = UA_WIN + " Edg/131.0.2903.70";
const UA_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const UA_ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";

test("describirAgente reconoce sistema, navegador y tipo de equipo", () => {
  assert.deepEqual(sesion.describirAgente(UA_WIN), { sistema: "Windows 10/11", navegador: "Chrome 131", tipo: "Computadora" });
  assert.equal(sesion.describirAgente(UA_EDGE).navegador, "Edge 131");
  assert.deepEqual(sesion.describirAgente(UA_IPHONE), { sistema: "iOS 17.5", navegador: "Safari 17", tipo: "Celular" });
  assert.deepEqual(sesion.describirAgente(UA_ANDROID), { sistema: "Android 14", navegador: "Chrome 130", tipo: "Celular" });
  assert.equal(sesion.describirAgente("").sistema, "Otro");
});

test("infoEquipo arma la descripción con pantalla y zona horaria", () => {
  const i = sesion.infoEquipo({ userAgent: UA_WIN }, { width: 1920, height: 1080 });
  assert.equal(i.descripcion, "Computadora · Windows 10/11 · Chrome 131 · 1920×1080");
  assert.equal(i.pantalla, "1920×1080");
  assert.equal(typeof i.zona, "string");
});

test("equipoId es estable en el mismo navegador", () => {
  const a = sesion.equipoId(), b = sesion.equipoId();
  assert.match(a, /^[0-9a-f-]{36}$/);
  assert.equal(a, b);
});

test("vencida: más de 1 hora sin actividad cierra; sin registro no cierra", () => {
  const ahora = 10 * 3600e3;
  assert.equal(sesion.vencida(ahora - 59 * 60e3, ahora), false);
  assert.equal(sesion.vencida(ahora - 61 * 60e3, ahora), true);
  assert.equal(sesion.vencida(0, ahora), false);
  assert.equal(sesion.vencida(null, ahora), false);
  assert.equal(sesion.INACTIVIDAD_MS, 3600e3);
});

test("vigilarInactividad cierra una sola vez al vencer y la actividad lo evita", async () => {
  let cierres = 0;
  const parar = sesion.vigilarInactividad(() => cierres++, { limite: 60, cada: 20, objetivo: document });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(cierres, 0, "recién marcada la actividad no debe cerrar");
  sesion.marcarActividad(Date.now() - 1000); // simula 1 s sin uso (límite 60 ms)
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(cierres, 1);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(cierres, 1, "no repite el cierre");
  parar();
});

test("registrarAcceso manda equipo, datos y evento; si falla no rompe", async () => {
  let llamada;
  const r = await sesion.registrarAcceso(async (f, a) => { llamada = [f, a]; return { ip: "1.2.3.4" }; }, "login");
  assert.equal(llamada[0], "registrar_acceso");
  assert.equal(llamada[1].p_evento, "login");
  assert.equal(llamada[1].p_equipo, sesion.equipoId());
  assert.ok(llamada[1].p_info.descripcion);
  assert.deepEqual(r, { ip: "1.2.3.4" });
  const orig = console.warn; console.warn = () => {};
  assert.equal(await sesion.registrarAcceso(async () => { throw new Error("x"); }), null);
  console.warn = orig;
});
