// ============================================================
// SESIÓN: identificador del equipo, registro de accesos y cierre por inactividad.
//  - Cada navegador guarda un id de equipo (uuid) en localStorage; con él y la descripción del
//    navegador/sistema se registra cada acceso (la IP la toma Supabase de la petición).
//  - Cierre automático tras INACTIVIDAD_MS sin mover mouse, teclear, hacer clic, tocar o desplazar.
//    La última actividad se comparte entre pestañas (localStorage) y también se revisa al abrir el sitio:
//    si el equipo estuvo inactivo más de una hora, la sesión guardada ya no se reanuda.
// ============================================================
export const INACTIVIDAD_MS = 60 * 60 * 1000;
const CLAVE_EQUIPO = "vc_equipo_id";
const CLAVE_ACTIVIDAD = "vc_ultima_actividad";
const EVENTOS = ["mousemove", "mousedown", "keydown", "wheel", "scroll", "touchstart", "pointerdown"];

const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };

function uuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Id persistente de este navegador/equipo. */
export function equipoId() {
  let id = leer(CLAVE_EQUIPO);
  if (!id) { id = uuid(); guardar(CLAVE_EQUIPO, id); }
  return id;
}

/** Sistema operativo y navegador a partir del user agent. */
export function describirAgente(ua = "") {
  const sistema =
    /Windows NT 10/.test(ua) ? "Windows 10/11" :
    /Windows NT 6\.3/.test(ua) ? "Windows 8.1" :
    /Windows NT 6\.1/.test(ua) ? "Windows 7" :
    /Windows/.test(ua) ? "Windows" :
    /Android/.test(ua) ? `Android ${(ua.match(/Android ([\d.]+)/) || [])[1] || ""}`.trim() :
    /iPhone|iPad|iPod/.test(ua) ? `iOS ${((ua.match(/OS ([\d_]+)/) || [])[1] || "").replace(/_/g, ".")}`.trim() :
    /Mac OS X/.test(ua) ? "macOS" :
    /CrOS/.test(ua) ? "ChromeOS" :
    /Linux/.test(ua) ? "Linux" : "Otro";
  const v = (re) => (ua.match(re) || [])[1]?.split(".")[0] || "";
  const navegador =
    /Edg\//.test(ua) ? `Edge ${v(/Edg\/([\d.]+)/)}` :
    /OPR\//.test(ua) ? `Opera ${v(/OPR\/([\d.]+)/)}` :
    /SamsungBrowser\//.test(ua) ? `Samsung Internet ${v(/SamsungBrowser\/([\d.]+)/)}` :
    /Firefox\//.test(ua) ? `Firefox ${v(/Firefox\/([\d.]+)/)}` :
    /Chrome\//.test(ua) ? `Chrome ${v(/Chrome\/([\d.]+)/)}` :
    /Safari\//.test(ua) ? `Safari ${v(/Version\/([\d.]+)/)}` : "Otro";
  const tipo = /Mobi|iPhone|Android(?!.*Tablet)/.test(ua) && !/iPad|Tablet/.test(ua) ? "Celular"
    : /iPad|Tablet/.test(ua) ? "Tableta" : "Computadora";
  return { sistema, navegador: navegador.trim(), tipo };
}

/** Datos del equipo que se mandan con cada acceso. */
export function infoEquipo(nav = globalThis.navigator, pantalla = globalThis.screen) {
  const { sistema, navegador, tipo } = describirAgente(nav?.userAgent || "");
  const px = pantalla?.width ? `${pantalla.width}×${pantalla.height}` : "";
  let zona = "";
  try { zona = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { /* sin Intl */ }
  return { descripcion: `${tipo} · ${sistema} · ${navegador}${px ? ` · ${px}` : ""}`, sistema, navegador, pantalla: px, zona };
}

/** true si pasó más del límite desde la última actividad registrada. */
export function vencida(ultima, ahora = Date.now(), limite = INACTIVIDAD_MS) {
  const t = Number(ultima);
  return Number.isFinite(t) && t > 0 && ahora - t > limite;
}

export const ultimaActividad = () => Number(leer(CLAVE_ACTIVIDAD)) || 0;
export const marcarActividad = (t = Date.now()) => guardar(CLAVE_ACTIVIDAD, String(t));

/** Registra el acceso; nunca rompe el inicio si falla. */
export async function registrarAcceso(rpc, evento = "apertura") {
  try { return await rpc("registrar_acceso", { p_equipo: equipoId(), p_info: infoEquipo(), p_evento: evento }); }
  catch (e) { console.warn("No se registró el acceso:", e?.message || e); return null; }
}

/**
 * Vigila la inactividad. Llama alCerrar() una sola vez cuando se cumple el límite.
 * Devuelve una función para dejar de vigilar.
 */
export function vigilarInactividad(alCerrar, { limite = INACTIVIDAD_MS, cada = 30000, objetivo = globalThis.document } = {}) {
  let ultimoGuardado = 0, cerrado = false;
  const actividad = () => {
    const ahora = Date.now();
    if (ahora - ultimoGuardado > 5000) { ultimoGuardado = ahora; marcarActividad(ahora); } // no escribir en cada mousemove
  };
  const revisar = () => {
    if (cerrado) return;
    if (vencida(ultimaActividad(), Date.now(), limite)) { cerrado = true; parar(); alCerrar(); }
  };
  const alVolver = () => { if (objetivo.visibilityState === "visible") revisar(); };
  marcarActividad();
  EVENTOS.forEach((ev) => objetivo.addEventListener(ev, actividad, { passive: true, capture: true }));
  objetivo.addEventListener("visibilitychange", alVolver);
  const reloj = setInterval(revisar, cada);
  function parar() {
    clearInterval(reloj);
    EVENTOS.forEach((ev) => objetivo.removeEventListener(ev, actividad, { capture: true }));
    objetivo.removeEventListener("visibilitychange", alVolver);
  }
  return parar;
}
