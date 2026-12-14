// Servidor estático para Railway (sin dependencias externas). Sirve la carpeta sitio/.
// Railway define la variable PORT y termina TLS (HTTPS) antes de llegar aquí.
//
// Seguridad
//  - Sólo HTTPS: redirige http→https (x-forwarded-proto) y manda HSTS (2 años, preload).
//  - Content-Security-Policy estricta: scripts sólo del propio sitio y de cdn.jsdelivr.net (versiones fijas),
//    conexiones sólo a Supabase del proyecto, sin plugins, sin <base>, sin formularios externos.
//  - Cabeceras: nosniff, Referrer-Policy, Permissions-Policy, COOP/CORP, frame-ancestors (sólo el propio sitio
//    y PORTAL_ORIGENES).
//  - Sólo GET/HEAD; límite de peticiones por IP (anti fuerza bruta / DoS); tiempos máximos contra conexiones lentas;
//    no se sirven archivos ocultos, pruebas, ni rutas fuera de sitio/.
// Velocidad
//  - Archivos en memoria, comprimidos una vez con Brotli y Gzip; ETag + 304 (el navegador no vuelve a bajar lo que ya tiene).
//  - Imágenes, íconos y librerías: caché 7 días; HTML/JS/CSS: revalida con ETag (cambios se ven al instante).
//  - Link: preconnect a Supabase y al CDN, y modulepreload del núcleo para el primer acceso.
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

const RAIZ = path.join(__dirname, "sitio");
const PUERTO = process.env.PORT || 8080;
const PRODUCCION = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.NODE_ENV === "production");

// Supabase del proyecto: se lee de sitio/config.js para que la CSP no se desfase.
const SUPABASE = (() => {
  try {
    const m = fs.readFileSync(path.join(RAIZ, "config.js"), "utf8").match(/SUPABASE_URL:\s*"(https:\/\/[^"]+)"/);
    return m ? new URL(m[1]).origin : "https://*.supabase.co";
  } catch { return "https://*.supabase.co"; }
})();
const SUPABASE_WS = SUPABASE.replace(/^https:/, "wss:");
const CDN = "https://cdn.jsdelivr.net";

// Quién puede mostrar este sistema dentro de su página (iframe): el propio sitio y PORTAL_ORIGENES (coma).
const MARCOS = ["'self'", ...(process.env.PORTAL_ORIGENES || "").split(/[\s,]+/).filter(Boolean)].join(" ");

const CSP = [
  "default-src 'self'",
  `script-src 'self' ${CDN}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${SUPABASE}`,
  "font-src 'self' data:",
  `connect-src 'self' ${SUPABASE} ${SUPABASE_WS} ${CDN}`,
  "frame-src 'self' blob:",
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `frame-ancestors ${MARCOS}`,
  ...(PRODUCCION ? ["upgrade-insecure-requests"] : []),
].join("; ");

const SEGURIDAD = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-DNS-Prefetch-Control": "off",
  "X-Permitted-Cross-Domain-Policies": "none",
  "Origin-Agent-Cluster": "?1",
  ...(PRODUCCION ? { "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload" } : {}),
};

const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
  ".webmanifest": "application/manifest+json; charset=utf-8", ".txt": "text/plain; charset=utf-8",
};
const COMPRIMIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".webmanifest", ".txt", ".ico", ".ttf"]);
const LARGO = new Set([".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff2", ".woff", ".ttf"]);
// Nada de archivos ocultos, pruebas ni documentación interna.
const PROHIBIDO = /(^|\/)(\.|pruebas\/|node_modules\/)|\.(md|map|sql|py|bat|toml|log)$/i;

// ---------- caché en memoria (archivo + versiones comprimidas + ETag) ----------
const cache = new Map();
function leer(archivo) {
  let st;
  try { st = fs.statSync(archivo); } catch { return null; }
  if (!st.isFile()) return null;
  const previo = cache.get(archivo);
  if (previo && previo.mtime === st.mtimeMs && previo.size === st.size) return previo;
  const ext = path.extname(archivo).toLowerCase();
  const cuerpo = fs.readFileSync(archivo);
  const e = {
    mtime: st.mtimeMs, size: st.size, ext, cuerpo,
    etag: `"${crypto.createHash("sha1").update(cuerpo).digest("base64url").slice(0, 22)}"`,
  };
  if (COMPRIMIBLE.has(ext) && cuerpo.length > 1024) {
    e.br = zlib.brotliCompressSync(cuerpo, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
    e.gzip = zlib.gzipSync(cuerpo, { level: 9 });
  }
  cache.set(archivo, e);
  return e;
}

// ---------- límite de peticiones por IP (ventana deslizante simple) ----------
const VENTANA_MS = 60_000, MAX_POR_VENTANA = Number(process.env.LIMITE_POR_MINUTO) || 1200;
const contadores = new Map();
function ipDe(req) {
  return String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "")
    .split(",")[0].trim();
}
function excedido(ip) {
  const ahora = Date.now();
  let c = contadores.get(ip);
  if (!c || ahora - c.desde > VENTANA_MS) { c = { desde: ahora, n: 0 }; contadores.set(ip, c); }
  return ++c.n > MAX_POR_VENTANA;
}
setInterval(() => { const lim = Date.now() - VENTANA_MS; for (const [k, v] of contadores) if (v.desde < lim) contadores.delete(k); }, VENTANA_MS).unref();

// Pistas para el primer acceso (preconexión y precarga del núcleo).
const PRECARGA = [
  `<${SUPABASE}>; rel=preconnect; crossorigin`,
  `<${CDN}>; rel=preconnect; crossorigin`,
  "</nucleo/estilos.css>; rel=preload; as=style",
  "</nucleo/app.js>; rel=modulepreload",
  "</nucleo/ui.js>; rel=modulepreload",
  "</nucleo/sesion.js>; rel=modulepreload",
  "</config.js>; rel=modulepreload",
].join(", ");

function responder(res, estado, cabeceras = {}, cuerpo = "") {
  res.writeHead(estado, { ...SEGURIDAD, "Content-Type": "text/plain; charset=utf-8", ...cabeceras });
  res.end(cuerpo);
}

const servidor = http.createServer((req, res) => {
  // 1) Sólo HTTPS en producción
  if (PRODUCCION && req.headers["x-forwarded-proto"] === "http") {
    return responder(res, 308, { Location: `https://${req.headers.host}${req.url}` });
  }
  // 2) Sólo lectura
  if (req.method !== "GET" && req.method !== "HEAD") return responder(res, 405, { Allow: "GET, HEAD" }, "Método no permitido");
  // 3) Límite por IP
  if (excedido(ipDe(req))) return responder(res, 429, { "Retry-After": "60" }, "Demasiadas solicitudes. Intenta en un minuto.");
  // 4) Ruta segura
  let url;
  try { url = decodeURIComponent((req.url || "/").split("?")[0]); } catch { return responder(res, 400, {}, "Ruta inválida"); }
  if (url.includes("\0") || url.length > 512) return responder(res, 400, {}, "Ruta inválida");
  if (PROHIBIDO.test(url)) return responder(res, 404, {}, "No encontrado");
  let archivo = path.normalize(path.join(RAIZ, url));
  if (archivo !== RAIZ && !archivo.startsWith(RAIZ + path.sep)) return responder(res, 403, {}, "Prohibido");

  let e = url === "/" ? null : leer(archivo);
  if (!e) {
    // Archivo con extensión que no existe → 404 (no se disfraza de index.html). Rutas sin extensión → la app.
    if (path.extname(url)) return responder(res, 404, {}, "No encontrado");
    archivo = path.join(RAIZ, "index.html");
    e = leer(archivo);
    if (!e) return responder(res, 500, {}, "Sitio no disponible");
  }

  const cab = {
    "Content-Type": TIPOS[e.ext] || "application/octet-stream",
    ETag: e.etag,
    Vary: "Accept-Encoding",
    "Cache-Control": LARGO.has(e.ext) || archivo.includes(`${path.sep}vendor${path.sep}`)
      ? "public, max-age=604800, stale-while-revalidate=86400"
      : "no-cache",
  };
  if (e.ext === ".html") cab.Link = PRECARGA;

  if (req.headers["if-none-match"] === e.etag) { res.writeHead(304, { ...SEGURIDAD, ...cab }); return res.end(); }

  const acepta = String(req.headers["accept-encoding"] || "");
  let cuerpo = e.cuerpo;
  if (e.br && /\bbr\b/.test(acepta)) { cuerpo = e.br; cab["Content-Encoding"] = "br"; }
  else if (e.gzip && /\bgzip\b/.test(acepta)) { cuerpo = e.gzip; cab["Content-Encoding"] = "gzip"; }
  cab["Content-Length"] = cuerpo.length;
  res.writeHead(200, { ...SEGURIDAD, ...cab });
  res.end(req.method === "HEAD" ? undefined : cuerpo);
});

// Contra conexiones lentas (slowloris) y cabeceras gigantes.
servidor.headersTimeout = 15_000;
servidor.requestTimeout = 30_000;
servidor.keepAliveTimeout = 65_000;
servidor.maxHeadersCount = 60;
servidor.listen(PUERTO, () => console.log(`ÁGORA · Venta de Cartera web en el puerto ${PUERTO}`));

module.exports = { CSP, SEGURIDAD, servidor };
