// ============================================================
// Visor de documentos (mismo que TEMIS / Jurídico): abre el archivo en una ventana dentro del sistema,
// sin descargarlo. PDF, fotos, Word (.docx) y Excel/CSV. Anterior / Siguiente con flechas, Descargar y Otra pestaña.
// El archivo se baja una vez por sesión con liga temporal de 5 minutos (se guarda en memoria, los últimos 12).
// lista: [{ ruta, nombre, mime, bytes, bucket? }] · opciones.bucket: bucket por defecto.
// ============================================================
const XLSX_CDN = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm";
const cache = new Map();

const pesoTxt = (b) => (b == null ? "" : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

async function traer(ctx, d, bucket, alAvance) {
  const clave = `${bucket}/${d.ruta}`;
  if (cache.has(clave)) return cache.get(clave);
  const { data, error } = await ctx.sb.storage.from(bucket).createSignedUrl(d.ruta, 300);
  if (error || !data?.signedUrl) throw new Error(error?.message || "No se pudo abrir el archivo.");
  const r = await fetch(data.signedUrl);
  if (!r.ok) throw new Error(`No se pudo descargar (${r.status}).`);
  const total = Number(r.headers.get("content-length")) || d.bytes || 0;
  let blob;
  if (r.body && total) {
    const lector = r.body.getReader(); const partes = []; let n = 0;
    for (;;) {
      const { done, value } = await lector.read(); if (done) break;
      partes.push(value); n += value.length; alAvance?.(Math.min(99, Math.round((n / total) * 100)));
    }
    blob = new Blob(partes, { type: d.mime || r.headers.get("content-type") || "" });
  } else blob = new Blob([await r.blob()], { type: d.mime || "" });
  cache.set(clave, blob);
  if (cache.size > 12) cache.delete(cache.keys().next().value);
  return blob;
}

export async function descargarDocumento(ctx, d, bucket) {
  try {
    const blob = await traer(ctx, d, d.bucket || bucket);
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: d.nombre });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) { ctx.ui.toast(e.message, "mal"); }
}

let mammoth = null;
async function wordAHtml(blob) {
  if (!mammoth) {
    await new Promise((ok, mal) => {
      const s = Object.assign(document.createElement("script"), {
        src: new URL("./vendor/mammoth.browser.min.js", import.meta.url).href, onload: ok,
        onerror: () => mal(new Error("No se pudo cargar el lector de Word.")) });
      document.head.append(s);
    });
    mammoth = window.mammoth;
  }
  return (await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() })).value;
}

/** Excel / CSV: primera hoja como tabla (máx. 1,000 renglones). */
async function hojaATabla(h, blob) {
  const XLSX = await import(XLSX_CDN);
  const libro = XLSX.read(await blob.arrayBuffer(), { type: "array" });
  const hoja = libro.Sheets[libro.SheetNames[0]];
  const filas = XLSX.utils.sheet_to_json(hoja, { header: 1, raw: false, defval: "" });
  const muestra = filas.slice(0, 1001);
  return h("div", { class: "visor-hoja" },
    libro.SheetNames.length > 1 || filas.length > 1001
      ? h("div", { class: "nota" }, `Hoja «${libro.SheetNames[0]}»${libro.SheetNames.length > 1 ? ` (1 de ${libro.SheetNames.length})` : ""}` +
        `${filas.length > 1001 ? ` · primeros 1,000 de ${(filas.length - 1).toLocaleString("es-MX")} renglones` : ""}. Usa «Descargar» para verlo completo.`) : null,
    h("table", { class: "tabla" },
      muestra.length ? h("thead", {}, h("tr", {}, ...muestra[0].map((c) => h("th", {}, String(c))))) : null,
      h("tbody", {}, ...muestra.slice(1).map((f) => h("tr", {}, ...f.map((c) => h("td", {}, String(c))))))));
}

export function verDocumento(ctx, lista, inicio = 0, opciones = {}) {
  const { h } = ctx.ui;
  const bucketDe = (d) => d.bucket || opciones.bucket;
  let i = Math.max(0, Math.min(inicio, lista.length - 1)), url = null, vivo = true;
  const titulo = h("b", { class: "visor-nombre" });
  const datos = h("span", { class: "nota" });
  const cuerpo = h("div", { class: "visor-cuerpo" });
  const btnAnt = h("button", { class: "btn btn-secundario btn-chico", title: "Anterior (←)", onclick: () => mover(-1) }, "◀ Anterior");
  const btnSig = h("button", { class: "btn btn-secundario btn-chico", title: "Siguiente (→)", onclick: () => mover(1) }, "Siguiente ▶");
  const btnDesc = h("button", { class: "btn btn-secundario btn-chico", onclick: () => descargarDocumento(ctx, lista[i], opciones.bucket) }, "⬇ Descargar");
  const btnPestana = h("button", { class: "btn btn-secundario btn-chico", title: "Abrir en otra pestaña", onclick: () => url && window.open(url, "_blank", "noopener") }, "↗ Otra pestaña");
  const cerrarBtn = h("button", { class: "btn btn-primario btn-chico", onclick: () => cerrar() }, "✕ Cerrar");
  const velo = h("div", { class: "velo visor-velo", onclick: (e) => { if (e.target === velo) cerrar(); } },
    h("div", { class: "visor", role: "dialog", "aria-modal": "true", "aria-label": "Documento" },
      h("div", { class: "visor-enc" }, h("div", { class: "visor-titulo" }, titulo, datos),
        h("div", { class: "visor-acc" }, lista.length > 1 ? [btnAnt, btnSig] : null, btnPestana, btnDesc, cerrarBtn)),
      cuerpo));
  const tecla = (e) => { if (e.key === "Escape") cerrar(); else if (e.key === "ArrowLeft") mover(-1); else if (e.key === "ArrowRight") mover(1); };
  document.addEventListener("keydown", tecla);
  document.body.append(velo);
  document.body.classList.add("sin-scroll");
  cerrarBtn.focus();

  function cerrar() {
    vivo = false;
    document.removeEventListener("keydown", tecla);
    document.body.classList.remove("sin-scroll");
    if (url) URL.revokeObjectURL(url);
    velo.remove();
  }
  function mover(k) { if (lista.length < 2) return; i = (i + k + lista.length) % lista.length; pintar(); }

  async function pintar() {
    const d = lista[i], yo = i;
    titulo.textContent = d.nombre;
    datos.textContent = ` ${lista.length > 1 ? `${i + 1} de ${lista.length} · ` : ""}${pesoTxt(d.bytes)}`;
    if (url) { URL.revokeObjectURL(url); url = null; }
    const avance = h("span", {}, "");
    cuerpo.replaceChildren(h("div", { class: "visor-cargando" }, h("div", { class: "visor-giro" }), h("div", {}, "Abriendo documento… ", avance)));
    let blob;
    try { blob = await traer(ctx, d, bucketDe(d), (p) => { avance.textContent = `${p} %`; }); }
    catch (e) { if (vivo && yo === i) cuerpo.replaceChildren(h("div", { class: "visor-aviso" }, e.message)); return; }
    if (!vivo || yo !== i) return;
    url = URL.createObjectURL(blob);
    const tipo = d.mime || blob.type || "";
    const ext = (d.nombre.split(".").pop() || "").toLowerCase();
    if (tipo === "application/pdf") {
      if (navigator.pdfViewerEnabled === false) {
        cuerpo.replaceChildren(h("div", { class: "visor-aviso" }, "Este navegador no muestra PDF dentro de la página. ",
          h("button", { class: "btn btn-marca btn-chico", onclick: () => window.open(url, "_blank", "noopener") }, "Abrir PDF")));
      } else cuerpo.replaceChildren(h("iframe", { class: "visor-pdf", src: url, title: d.nombre }));
    } else if (tipo.startsWith("image/") && !/hei[cf]/.test(tipo)) {
      cuerpo.replaceChildren(h("div", { class: "visor-img" }, h("img", { src: url, alt: d.nombre })));
    } else if (/wordprocessingml/.test(tipo) || ext === "docx") {
      cuerpo.replaceChildren(h("div", { class: "visor-cargando" }, "Preparando documento de Word…"));
      try {
        const html = await wordAHtml(blob);
        if (vivo && yo === i) { const hoja = h("div", { class: "visor-word" }); hoja.innerHTML = html; cuerpo.replaceChildren(hoja); }
      } catch (e) { if (vivo && yo === i) cuerpo.replaceChildren(h("div", { class: "visor-aviso" }, `${e.message} Usa «Descargar».`)); }
    } else if (/sheet|excel|csv/.test(tipo) || ["xlsx", "xls", "csv"].includes(ext)) {
      cuerpo.replaceChildren(h("div", { class: "visor-cargando" }, "Preparando hoja de cálculo…"));
      try { const t = await hojaATabla(h, blob); if (vivo && yo === i) cuerpo.replaceChildren(t); }
      catch (e) { if (vivo && yo === i) cuerpo.replaceChildren(h("div", { class: "visor-aviso" }, `No se pudo mostrar la hoja (${e.message}). Usa «Descargar».`)); }
    } else {
      cuerpo.replaceChildren(h("div", { class: "visor-aviso" }, "Este tipo de archivo no se puede mostrar aquí (",
        ext.toUpperCase(), "). Usa «Descargar»."));
    }
  }
  pintar();
  return { cerrar };
}
