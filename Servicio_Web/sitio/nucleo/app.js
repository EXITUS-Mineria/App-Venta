// ============================================================
// NÚCLEO del sitio: login, perfil, menú y carga de módulos.
// Para agregar funcionalidades NO se edita este archivo:
//   1. crea una carpeta en sitio/modulos/ con tu módulo (ver modulos/_plantilla)
//   2. agrégalo a sitio/modulos/modulos.json
// ============================================================
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { CONFIG } from "../config.js";
import * as ui from "./ui.js";
import * as sesion from "./sesion.js";

const { h } = ui;
const app = document.getElementById("app");

// Íconos de línea del sistema (24×24, trazo 1.75; toman el color del texto). Ver nucleo/iconos/.
const SVG = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  salir: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17-5-5 5-5"/><path d="M5 12h12"/>',
  campana: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  derecha: '<path d="m9 6 6 6-6 6"/>',
  // menú (línea blanca, sin emojis)
  venta: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  ia: '<path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  bitacora: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
  funnel: '<path d="M3 4h18l-7 8.5V19l-4 2v-8.5z"/>',
  grafica: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  edificio: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/><path d="M10 21v-3h4v3"/>',
  restituir: '<path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/>',
  duplicados: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  control: '<path d="M12 3 4 6v6c0 4.5 3.4 7.8 8 9 4.6-1.2 8-4.5 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  capas: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  usuarios: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18.5 14.8c1.6.8 2.6 2.6 3 5.2"/>',
  base: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  juridico: '<path d="M12 3v18M5 21h14"/><path d="M6 7h12"/><path d="m6 7-3 7a3 3 0 0 0 6 0z"/><path d="m18 7-3 7a3 3 0 0 0 6 0z"/>',
  plantilla: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>',
  inicio: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>',
  carrito: '<circle cx="9" cy="20" r="1.3"/><circle cx="18" cy="20" r="1.3"/><path d="M2 3h3l2.6 12.4a1.5 1.5 0 0 0 1.5 1.1h8.8a1.5 1.5 0 0 0 1.5-1.1L21 7H6"/>',
  documento: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 13h7M9 17h5"/>',
  bolsa: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  maletin: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/>',
  inversion: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  carpeta: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  punto: '<circle cx="12" cy="12" r="3"/>',
};
// Ícono de línea de cada módulo del menú (por id). Los módulos nuevos usan «punto» si no están aquí.
const ICONO_MODULO = {
  venta: "venta", propuesta_ia: "ia", bitacora: "bitacora", funnel: "funnel", dashboard: "grafica", compradores: "edificio",
  restituciones: "restituir", duplicados: "duplicados", revision: "control", subbases: "capas", usuarios: "usuarios",
  cargas: "base", juridico: "juridico", ejemplo: "plantilla", brokers: "maletin", control_doc: "carpeta",
  b_inicio: "inicio", b_cartera: "grafica", b_inversion: "inversion", b_propuestas: "documento", b_documentos: "carpeta",
  inicio: "inicio", tienda: "bolsa", solicitar: "carrito", propuestas: "documento", compras: "control",
};
/** Quita emojis al inicio de un texto (títulos y pestañas al estilo sobrio). */
export const sinEmoji = (t) => String(t ?? "").replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, "");
function icono(nombre) {
  const el = h("span", { class: "ic", "aria-hidden": "true" });
  el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${SVG[nombre] || ""}</svg>`;
  return el;
}
const iniciales = (t) => String(t || "").replace(/[@.].*$/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "U";
// Sello del sistema: símbolo de ÁGORA (flecha Exitus = transferencia; cuadros = paquetes de créditos). Ver ico/agora-simbolo-blanco.svg
const SELLO_SVG = '<svg viewBox="0 0 100 100" aria-hidden="true"><g transform="translate(24 6.8) scale(0.8)"><polygon points="12,10 32,10 74,54 32,98 12,98 54,54" fill="currentColor"/><polygon points="79,54 87,47.5 95,54 87,60.5" fill="currentColor"/></g><rect x="2" y="43" width="14" height="14" fill="currentColor"/><rect x="21" y="45" width="10" height="10" fill="currentColor"/><rect x="36" y="47" width="6" height="6" fill="currentColor"/></svg>';
const sello = () => { const s = document.createElement("span"); s.className = "sello-ic"; s.innerHTML = SELLO_SVG; return s; };

const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

// ---------- tamaño de letra (A− / A+) ----------
const ESCALAS = [0.9, 1, 1.1, 1.2, 1.35, 1.5];
const leerEscala = () => { try { return Number(localStorage.getItem("vc_escala")) || 1; } catch { return 1; } };
const ponerEscala = (e) => {
  document.documentElement.style.setProperty("--escala", e);
  try { localStorage.setItem("vc_escala", e); } catch { /* sin almacenamiento */ }
};
ponerEscala(leerEscala());
function cambiarEscala(paso) {
  const actual = leerEscala();
  // ESCALAS está ordenado: se toma la posición más cercana y se avanza un paso.
  const i = ESCALAS.indexOf(ESCALAS.reduce((m, e) => (Math.abs(e - actual) < Math.abs(m - actual) ? e : m), ESCALAS[0]));
  ponerEscala(ESCALAS[Math.max(0, Math.min(ESCALAS.length - 1, i + paso))]);
}

// ---------- mensajes de error en español ----------
const TRADUCCIONES = [
  [/Invalid login credentials/i, "Correo o contraseña incorrectos."],
  [/Email not confirmed/i, "Tu correo aún no está confirmado. Revisa tu bandeja o pide ayuda al administrador."],
  [/Failed to fetch|NetworkError|Load failed/i, "No hay conexión con el servidor. Revisa tu internet."],
  [/JWT expired/i, "Tu sesión expiró. Vuelve a entrar."],
  [/rate limit/i, "Demasiados intentos. Espera un momento."],
];
export function traducir(msg) {
  for (const [re, t] of TRADUCCIONES) if (re.test(msg || "")) return t;
  return msg || "Error desconocido";
}

const rpc = (funcion, args = {}) => ui.rpcPaginado(sb, funcion, args, traducir);

// ---------- Web Push (avisos con la pestaña cerrada) ----------
// El Service Worker (/sw.js) muestra el aviso; el envío lo hace Supabase
// (Edge Function "enviar-push" disparada por un Database Webhook). Aquí sólo
// registramos el worker y guardamos/borramos la suscripción del navegador.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// Suscribe este navegador al push (si hay permiso y clave pública configurada)
// y guarda la suscripción a nombre del usuario con sesión.
// `pushActivo` indica que el aviso llegará por Web Push; mientras lo sea, la
// campana no abre otra notificación en la pestaña (evita avisos duplicados).
let pushActivo = false;

async function suscribirPush() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    if (!CONFIG.VAPID_PUBLIC_KEY || Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(CONFIG.VAPID_PUBLIC_KEY),
      });
    }
    const j = sub.toJSON();
    await rpc("guardar_push_suscripcion", {
      p_endpoint: j.endpoint,
      p_p256dh: j.keys.p256dh,
      p_auth: j.keys.auth,
      p_user_agent: navigator.userAgent,
    });
    pushActivo = true;
  } catch { /* navegador sin push, permiso denegado o sin clave: se ignora */ }
}

// Al salir explícitamente (botón Salir) borra la suscripción para que los
// avisos no lleguen a otro usuario que use el mismo equipo. El cierre por
// inactividad NO llama a esto: la suscripción se conserva.
async function desuscribirPush() {
  pushActivo = false;
  try {
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await rpc("borrar_push_suscripcion", { p_endpoint: endpoint });
  } catch { /* sin suscripción o sin sesión: se ignora */ }
}

// ---------- Login ----------
function pantallaLogin(mensaje = "") {
  const correo = h("input", { class: "campo", id: "login-correo", type: "email", autocomplete: "username", required: true });
  const clave = h("input", { class: "campo", id: "login-clave", type: "password", autocomplete: "current-password", required: true });
  const error = h("div", { class: "error", role: "alert" }, mensaje);
  const boton = h("button", { class: "btn btn-marca", type: "submit" }, "Entrar");

  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      boton.disabled = true; error.textContent = "";
      const { error: err } = await sb.auth.signInWithPassword({ email: correo.value.trim(), password: clave.value });
      boton.disabled = false;
      if (err) error.textContent = traducir(err.message);
      else { sesion.marcarActividad(); iniciar("login"); }
    },
  },
  h("label", { class: "etiqueta", for: "login-correo" }, "Correo"), correo,
  h("label", { class: "etiqueta", for: "login-clave" }, "Contraseña"), clave,
  boton, error,
  h("div", { class: "login-ayuda" }, h("a", {
    onclick: async () => {
      if (!correo.value.trim()) { error.textContent = "Escribe tu correo y vuelve a dar clic."; return; }
      const { error: err } = await sb.auth.resetPasswordForEmail(correo.value.trim(), { redirectTo: location.origin });
      error.textContent = err ? traducir(err.message) : "Te enviamos un correo para cambiar tu contraseña.";
    },
  }, "¿Olvidaste tu contraseña?")));

  app.replaceChildren(h("div", { class: "login" },
    h("section", { class: "login-marca" },
      h("img", { class: "login-figura", src: "ico/agora_templo.png", alt: "", "aria-hidden": "true" }),
      h("div", { class: "marca" }, h("div", { class: "marca-sello" }, sello()),
        h("div", { class: "marca-txt" }, h("b", {}, CONFIG.SISTEMA), h("span", {}, CONFIG.EMPRESA))),
      h("div", { class: "login-titulo" }, h("h1", {}, CONFIG.SISTEMA),
        h("p", {}, "Sistema de venta de cartera de Exitus Credit: propuestas, revisión, funnel, control documental y portal de compradores en un solo lugar."),
        h("div", { class: "login-porque" }, h("b", {}, "¿Por qué ÁGORA? "),
          "En la antigua Grecia, el ágora era la plaza pública donde se comerciaba, se negociaba y se cerraban acuerdos a la vista de todos. " +
          "Aquí compradores y vendedores se encuentran, la cartera se ofrece con reglas claras y cada operación queda registrada de principio a fin: " +
          "transparencia, orden y confianza en cada venta.")),
      h("div", { class: "login-pie" }, `© ${new Date().getFullYear()} ${CONFIG.EMPRESA}`)),
    h("section", { class: "login-form" }, h("div", { class: "login-caja" },
      h("h2", {}, "Iniciar sesión"), h("p", {}, "Entra con tu correo y contraseña."), form))));
  correo.focus();
}

async function pantallaNuevaClave() {
  const clave = await ui.pedirTexto("Nueva contraseña", "Escribe tu nueva contraseña (mínimo 8 caracteres).");
  if (!clave) return iniciar();
  const { error } = await sb.auth.updateUser({ password: clave });
  ui.toast(error ? traducir(error.message) : "Contraseña actualizada.", error ? "mal" : "bien");
  iniciar();
}

// ---------- Velocidad: precarga en segundo plano ----------
// Cuando el navegador está libre, baja las librerías pesadas (Excel, ZIP) para que exportar, abrir
// documentos o subir bases sea inmediato. Se hace una vez por sesión y no bloquea nada.
const LIBRERIAS_LENTAS = [
  "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm",
  "https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm",
];
let precalentado = false;
function precalentar(perfil) {
  if (precalentado || perfil.rol === "comprador" || perfil.rol === "broker") return;
  if (navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType || "")) return;
  precalentado = true;
  const enReposo = window.requestIdleCallback || ((f) => setTimeout(f, 2500));
  enReposo(() => LIBRERIAS_LENTAS.forEach((u) => import(u).catch(() => {})), { timeout: 8000 });
}

// ---------- Módulos ----------
async function cargarModulos(perfil) {
  // Compradores: sólo su portal (Inicio, Solicitar nueva compra, Mis propuestas, Mis compras)
  if (perfil.rol === "comprador") return (await import(new URL("../modulos/portal/portal.js", import.meta.url))).modulos;
  // Brokers: sólo su portal (Inicio, Resumen de cartera, Propuesta de inversión, Mis propuestas, Mis documentos)
  if (perfil.rol === "broker") return (await import(new URL("../modulos/brokers/portal.js", import.meta.url))).modulos;
  const resp = await fetch(new URL("../modulos/modulos.json", import.meta.url), { cache: "no-store" });
  const lista = (await resp.json()).modulos.filter((m) => m.activo !== false);
  // Se importan en paralelo (los módulos son independientes) y se conserva el orden del menú.
  const importados = await Promise.all(lista.map(async (m) => {
    try { return (await import(new URL(`../modulos/${m.archivo}`, import.meta.url))).default; }
    catch (e) {
      console.error("No se pudo cargar el módulo", m.archivo, e);
      ui.toast(`No se pudo cargar el módulo ${m.id}`, "mal");
      return null;
    }
  }));
  return importados
    .map((mod, i) => (mod ? { ...mod, id: mod.id || lista[i].id } : null))
    // rolesExactos: el módulo sólo lo ven los roles listados (los maestros no lo ven por ser maestros)
    .filter((mod) => mod && ((!mod.rolesExactos && MAESTROS.includes(perfil.rol) && !(perfil.rol === "gerente" && SIN_GERENTE.includes(mod.id)))
      || (mod.roles || ["vendedor", "admin"]).includes(perfil.rol)));
}

let moduloActual = null;
let avisosActual = null;    // campana montada de la sesión vigente
let cerrarCampana = null;
let pararInactividad = null; // vigilancia de inactividad de la sesión vigente
let motivoSalida = "";       // mensaje para la pantalla de login tras un cierre automático   // cierra la lista de avisos al dar clic fuera (se reemplaza en cada sesión)

export const ROLES = { vendedor: "Vendedor", validador: "Validador (maestro)", auxiliar: "Auxiliar de venta", control_doc: "Analista de control documental", gerente_cd: "Gerente de control documental", admin: "Administrador", gerente: "Gerente de venta", comprador: "Comprador", broker: "Broker" };
// Usuarios maestros: ven todos los módulos y pueden todo (incluye dar de alta usuarios).
// El Gerente de venta ve todo menos subir bases (Cargas), Usuarios, Sub bases, Brokers, Revisión y Restaurar.
const MAESTROS = ["admin", "validador", "gerente"];
export const SIN_GERENTE = ["cargas", "usuarios", "subbases", "brokers", "revision", "restaurar"];

// ---------- Campana de notificaciones ----------
function campana() {
  const cuenta = h("span", { class: "campana-cuenta", hidden: true });
  const lista = h("div", { class: "campana-lista", hidden: true });
  const boton = h("button", { class: "btn-barra campana", title: "Avisos", "aria-label": "Avisos", "aria-expanded": "false", onclick: (e) => { e.stopPropagation(); alternar(); } }, icono("campana"), cuenta);
  const el = h("div", { class: "campana-caja" }, boton);
  // La lista se monta directo en <body> para escapar del contexto de apilado de la barra
  // (sticky) y no quedar por debajo de los paneles del módulo.
  document.body.append(lista);
  let datos = [];
  let reloj = null;            // propio de esta campana: no lo comparte otra sesión
  let verArchivados = false;   // false = sólo pendientes (no leídas); true = sólo archivadas (leídas)
  let maxIdConocido = null;    // para detectar avisos nuevos y lanzar la notificación nativa
  let avisoNotif = "";         // mensaje cuando el navegador bloqueó las notificaciones

  async function refrescar() {
    try { datos = (await rpc("mis_notificaciones", { p_limite: 30 })) || []; } catch { return; }
    const sinLeer = Number(datos[0]?.sin_leer || 0);
    cuenta.hidden = sinLeer === 0; cuenta.textContent = sinLeer > 99 ? "99+" : sinLeer;
    avisarNativasNuevas();
    if (!lista.hidden) pintar();
  }

  // Lanza una notificación nativa por cada lote de avisos nuevos (no en la primera carga).
  function avisarNativasNuevas() {
    const maxId = datos.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0);
    if (maxIdConocido === null) { maxIdConocido = maxId; return; }  // primera carga: no avisar lo ya existente
    if (maxId <= maxIdConocido) return;
    const nuevas = datos.filter((x) => Number(x.id) > maxIdConocido && !x.leida);
    maxIdConocido = maxId;
    if (nuevas.length) mostrarNotificacion(nuevas[0].titulo, nuevas[0].mensaje || "", nuevas[0].enlace);
  }

  // Muestra la notificación nativa del navegador (si el usuario dio permiso).
  // Si el Web Push está activo, el Service Worker ya muestra el aviso y aquí no
  // se duplica.
  function mostrarNotificacion(titulo, mensaje, enlace) {
    if (pushActivo) return;
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const aviso = new Notification(titulo, { body: mensaje, tag: "venta-cartera", icon: "/ico/favicon.ico" });
      aviso.onclick = () => {
        window.focus();
        if (enlace) location.hash = `#/${String(enlace).replace(/^#\//, "")}`;
        aviso.close();
      };
    } catch { /* algunos contextos no permiten Notification */ }
  }

  // Pide permiso de notificaciones si todavía no se ha decidido.
  function pedirPermiso() {
    if (!("Notification" in window)) return;
    if (Notification.permission === "granted") { suscribirPush(); return; }
    if (Notification.permission !== "default") return;
    try {
      Notification.requestPermission()
        .then((r) => { if (r === "granted") suscribirPush(); })
        .catch(() => {});
    } catch { /* ignorar */ }
  }
  // Respaldo: algunos navegadores exigen un gesto del usuario para mostrar el permiso.
  function pedirPermisoAlClic() {
    if (!("Notification" in window) || Notification.permission !== "default") {
      document.removeEventListener("click", pedirPermisoAlClic, true);
      return;
    }
    pedirPermiso();
  }

  async function archivar(ids) {
    await rpc("marcar_notificaciones", { p_ids: ids }).catch(() => {});
    await refrescar();
  }

  // Pie de la lista: botón para activar/desbloquear las notificaciones del navegador.
  function pieNotificaciones() {
    if (!("Notification" in window)) return null;
    if (Notification.permission === "granted") return h("span", { class: "campana-pie-ok" }, "Notificaciones activadas");
    const texto = Notification.permission === "denied" ? "Notificaciones bloqueadas" : "Activar notificaciones";
    return h("div", {},
      h("button", {
        class: "campana-filtro",
        onclick: (e) => { e.stopPropagation(); activarNotificaciones(); },
      }, texto),
      avisoNotif ? h("div", { class: "campana-pie-aviso" }, avisoNotif) : null);
  }

  // Pide el permiso (si no se ha decidido) o re-suscribe el push (si ya se concedió).
  // Si el navegador lo bloqueó antes, no se puede volver a preguntar: se indica cómo activarlo.
  async function activarNotificaciones() {
    if (!("Notification" in window)) return;
    if (Notification.permission === "denied") {
      avisoNotif = "El navegador bloqueó las notificaciones. Ábrelas con el candado junto a la dirección, permite «Notificaciones» y recarga la página.";
      pintar();
      return;
    }
    avisoNotif = "";
    if (Notification.permission === "default") {
      try {
        const r = await Notification.requestPermission();
        if (r === "granted") await suscribirPush();
      } catch { /* ignorar */ }
    } else {
      await suscribirPush();
    }
    pintar();
  }

  function pintar() {
    const visibles = verArchivados ? datos.filter((n) => n.leida) : datos.filter((n) => !n.leida);
    const sinLeer = Number(datos[0]?.sin_leer || 0);
    const hayArchivados = datos.some((n) => n.leida);
    const pie = pieNotificaciones();

    lista.replaceChildren(
      h("div", { class: "campana-enc" },
        h("b", {}, verArchivados ? "Avisos archivados" : "Avisos"),
        h("div", { class: "campana-acciones" },
          hayArchivados ? h("button", {
            class: "campana-filtro",
            onclick: (e) => { e.stopPropagation(); verArchivados = !verArchivados; pintar(); },
          }, verArchivados ? "Ver pendientes" : "Ver archivados") : null,
          (!verArchivados && sinLeer > 0) ? h("button", {
            class: "campana-filtro",
            onclick: (e) => { e.stopPropagation(); archivar(null); },
          }, "Archivar todo") : null)),
      ...(visibles.length
        ? visibles.map((n) => h("div", {
          class: `campana-item ${n.leida ? "leida" : "nueva"}`,
          onclick: async () => {
            if (!n.leida) await rpc("marcar_notificaciones", { p_ids: [n.id] }).catch(() => {});
            ocultar();
            if (n.enlace) location.hash = `#/${n.enlace.replace(/^#\//, "")}`;
            refrescar();
          },
        },
        h("div", { class: "campana-item-cab" },
          h("b", {}, n.titulo),
          !n.leida ? h("button", {
            class: "campana-archivar",
            title: "Archivar aviso",
            "aria-label": "Archivar aviso",
            onclick: (e) => { e.stopPropagation(); archivar([n.id]); },
          }, "×") : null),
        n.mensaje ? h("div", {}, n.mensaje) : null,
        h("small", {}, ui.fecha(n.creada))))
        : [h("div", { class: "campana-vacio" }, verArchivados ? "Sin avisos archivados" : "Sin avisos pendientes")]),
      ...(pie ? [pie] : []));
  }
  function ocultar() { lista.hidden = true; boton.setAttribute("aria-expanded", "false"); }
  // Coloca la lista (fija en el viewport) justo debajo y alineada a la derecha del botón.
  function colocarLista() {
    const r = boton.getBoundingClientRect();
    const ancho = Math.min(380, window.innerWidth - 16);
    const derecha = Math.max(8, window.innerWidth - r.right);
    lista.style.position = "fixed";
    lista.style.top = `${Math.round(r.bottom + 8)}px`;
    lista.style.right = `${Math.round(derecha)}px`;
    lista.style.left = "auto";
    lista.style.width = `${Math.round(ancho)}px`;
  }
  function alternar() {
    lista.hidden = !lista.hidden;
    boton.setAttribute("aria-expanded", String(!lista.hidden));
    if (!lista.hidden) { colocarLista(); pintar(); }
  }
  // Un solo listener por sesión: se retira el anterior para no acumular cierres al reentrar.
  if (cerrarCampana) document.removeEventListener("click", cerrarCampana);
  // No cerrar si el clic fue en la campana o en la lista (la lista vive en <body>, fuera de el).
  cerrarCampana = (e) => { if (!el.contains(e.target) && !lista.contains(e.target)) ocultar(); };
  document.addEventListener("click", cerrarCampana);
  // Mantener la lista alineada al redimensionar la ventana.
  const alRedimensionar = () => { if (!lista.hidden) colocarLista(); };
  window.addEventListener("resize", alRedimensionar);

  // Al entrar: pedir permiso de notificaciones (si aún no está decidido) y
  // re-suscribir el push (por si una sesión anterior lo desuscribió; si ya
  // existe la suscripción, sólo se guarda otra vez en la tabla).
  pedirPermiso();
  suscribirPush();
  document.addEventListener("click", pedirPermisoAlClic, true);

  reloj = setInterval(refrescar, 60000);
  refrescar();
  return {
    el, refrescar,
    desmontar() {
      clearInterval(reloj);
      if (cerrarCampana) document.removeEventListener("click", cerrarCampana);
      document.removeEventListener("click", pedirPermisoAlClic, true);
      window.removeEventListener("resize", alRedimensionar);
      lista.remove();
      cerrarCampana = null;
    },
  };
}

/** Cierra la campana de la sesión anterior (timer + listener) al salir del sistema. */
function cerrarSesion() {
  pararInactividad?.();
  pararInactividad = null;
  avisosActual?.desmontar();
  avisosActual = null;
  window.onhashchange = null;
}

/** Sale del sistema registrando el motivo (botón Salir o inactividad).
 *  Sólo el Salir explícito desuscribe el push: el cierre por inactividad deja
 *  la suscripción en el navegador, así los avisos siguen llegando aunque la
 *  pestaña quede abierta sin actividad (la Edge Function no depende de la
 *  sesión: usa service role). */
async function salir(evento = "salida", mensaje = "") {
  cerrarSesion();
  if (evento === "salida") await desuscribirPush();
  await sesion.registrarAcceso(rpc, evento);
  motivoSalida = mensaje;
  await sb.auth.signOut();
  location.hash = "";
  pantallaLogin(mensaje);
}

const MSG_INACTIVIDAD = "Tu sesión se cerró después de 1 hora sin actividad. Vuelve a entrar.";

async function iniciar(evento = "apertura") {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return pantallaLogin();
  // Sesión guardada de un equipo que quedó inactivo más de una hora: no se reanuda.
  if (evento === "apertura" && sesion.vencida(sesion.ultimaActividad())) return salir("inactividad", MSG_INACTIVIDAD);

  let perfil;
  try {
    perfil = await rpc("mi_perfil");
  } catch (e) {
    return pantallaLogin(e.message);
  }
  if (!perfil || !perfil.activo) {
    await sb.auth.signOut();
    return pantallaLogin("Tu usuario no tiene acceso. Pide a un administrador que te dé de alta.");
  }
  perfil.user_id = session.user.id;

  const modulos = await cargarModulos(perfil);
  const contenido = h("main", { class: "contenido" });
  const nav = h("nav", { class: "menu", "aria-label": "Módulos" });
  const migaModulo = h("b");

  cerrarSesion();
  sesion.registrarAcceso(rpc, evento);
  precalentar(perfil);
  pararInactividad = sesion.vigilarInactividad(() => salir("inactividad", MSG_INACTIVIDAD));
  const avisos = campana();
  avisosActual = avisos;
  const ctx = {
    sb, rpc, ui, perfil, config: CONFIG,
    esAdmin: MAESTROS.includes(perfil.rol),
    tieneRol: (...roles) => MAESTROS.includes(perfil.rol) || roles.includes(perfil.rol),
    refrescarAvisos: () => avisos.refrescar(),
    ir: (id) => { location.hash = `#/${id}`; },
  };

  function mostrar() {
    const id = (location.hash.match(/^#\/([\w-]+)/) || [])[1] || modulos[0]?.id;
    const mod = modulos.find((m) => m.id === id) || modulos[0];
    if (!mod) { contenido.replaceChildren(h("p", {}, "No hay módulos disponibles para tu usuario.")); return; }
    try { moduloActual?.desmontar?.(); } catch { /* ignorar */ }
    moduloActual = mod;
    nav.querySelectorAll("a").forEach((a) => a.classList.toggle("activo", a.dataset.id === mod.id));
    migaModulo.textContent = sinEmoji(mod.titulo);
    lateral.classList.remove("abierto"); veloMenu.classList.remove("visible");
    // Cada pantalla se monta en su propia caja: si un módulo anterior termina de cargar tarde,
    // lo que agregue cae en su caja vieja (ya fuera de la página) y no se mezcla con la nueva.
    const caja = h("div", { class: "modulo-caja" });
    contenido.replaceChildren(caja);
    avisos.refrescar();
    document.title = `${sinEmoji(mod.titulo)} · ${CONFIG.SISTEMA}`;
    Promise.resolve(mod.montar(caja, ctx)).catch((e) => {
      console.error(e);
      if (caja.isConnected) caja.replaceChildren(h("div", { class: "tarjeta" }, `Error en el módulo: ${e.message}`));
    });
  }

  for (const m of modulos) nav.append(h("a", { href: `#/${m.id}`, "data-id": m.id }, icono(ICONO_MODULO[m.id] || "punto"), h("span", {}, sinEmoji(m.titulo))));

  const titulo = perfil.rol === "comprador" ? "Portal de compradores" : perfil.rol === "broker" ? "Portal de brokers" : CONFIG.SISTEMA;
  const lateral = h("aside", { class: "lateral" },
    h("div", { class: "marca" }, h("div", { class: "marca-sello" }, sello()),
      h("div", { class: "marca-txt" }, h("b", {}, titulo), h("span", {}, CONFIG.EMPRESA))),
    nav,
    h("div", { class: "lateral-pie" }, h("span", {}, "Tamaño de letra"),
      h("span", { class: "escala" },
        h("button", { title: "Letra más chica", "aria-label": "Disminuir tamaño de letra", onclick: () => cambiarEscala(-1) }, "A−"),
        h("button", { title: "Letra más grande", "aria-label": "Aumentar tamaño de letra", onclick: () => cambiarEscala(1) }, "A+"))));
  const veloMenu = h("div", { class: "velo-menu", onclick: () => { lateral.classList.remove("abierto"); veloMenu.classList.remove("visible"); } });
  const nombre = perfil.nombre || perfil.email;

  app.replaceChildren(h("div", { class: "app" },
    lateral,
    h("div", { class: "principal" },
      h("header", { class: "barra" },
        h("button", { class: "btn-barra btn-menu", title: "Menú", "aria-label": "Abrir menú",
          onclick: () => { lateral.classList.add("abierto"); veloMenu.classList.add("visible"); } }, icono("menu")),
        h("div", { class: "migas" }, h("span", {}, titulo), icono("derecha"), migaModulo),
        h("div", { class: "derecha" },
          avisos.el,
          h("div", { class: "usuario" }, h("div", { class: "avatar", "aria-hidden": "true" }, iniciales(nombre)),
            h("div", { class: "usuario-txt" }, h("b", {}, nombre), h("span", {}, ROLES[perfil.rol] || perfil.rol))),
          h("button", { class: "btn-barra", title: "Salir", "aria-label": "Salir",
            onclick: () => salir("salida") }, icono("salir"), h("span", {}, "Salir")))),
      veloMenu,
      contenido)));

  window.onhashchange = mostrar;
  mostrar();
}

sb.auth.onAuthStateChange((evento) => {
  if (evento === "PASSWORD_RECOVERY") { cerrarSesion(); pantallaNuevaClave(); }
  // Otra pestaña cerró la sesión (o expiró): se muestra el login con el motivo si lo hay.
  if (evento === "SIGNED_OUT") { cerrarSesion(); pantallaLogin(motivoSalida || (sesion.vencida(sesion.ultimaActividad()) ? MSG_INACTIVIDAD : "")); motivoSalida = ""; }
});

iniciar();
