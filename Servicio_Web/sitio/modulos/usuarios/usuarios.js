// ============================================================
// MÓDULO: Usuarios (usuarios maestros: Validador y Administrador)
// Alta de usuarios y edición completa: correo, nombre, rol, activo y contraseña.
// Equipos: por usuario, equipos (navegador/sistema) desde donde ha entrado, IP y bitácora de accesos.
// ============================================================
import { claveAleatoria } from "../../nucleo/ui.js";

const ROLES = [
  ["vendedor", "Vendedor"],
  ["validador", "Validador (maestro)"],
  ["auxiliar", "Auxiliar de venta"],
  ["gerente_cd", "Gerente de control documental (asigna y valida expedientes, sube base de expedientes)"],
  ["control_doc", "Analista de control documental (valida las ventas que le asignan)"],
  ["admin", "Administrador"],
  ["gerente", "Gerente de venta (todo menos bases, usuarios, sub bases, brokers, revisión y restaurar)"],
  ["comprador", "Comprador (portal)"],   // se da de alta en el módulo Compradores
];

export default {
  id: "usuarios",
  titulo: "Usuarios",
  icono: "👥",
  roles: ["validador", "admin"],

  async montar(cont, ctx) {
    const { h, toast, fecha, avisar, pedirTexto, confirmar } = ctx.ui;
    const selectRol = (valor = "vendedor") => {
      const s = h("select", { class: "campo" }, ...ROLES.filter(([v]) => v !== "comprador" || valor === "comprador")
        .map(([v, t]) => h("option", { value: v }, t)));
      s.value = valor;
      return s;
    };

    // ---- alta ----
    const nCorreo = h("input", { class: "campo", type: "email", placeholder: "correo@exitus.com", autocomplete: "off" });
    const nNombre = h("input", { class: "campo", placeholder: "Nombre completo" });
    const nRol = selectRol();
    const nClave = h("input", { class: "campo", value: claveAleatoria("Vta"), autocomplete: "new-password" });
    const btnAlta = h("button", { class: "btn btn-marca", onclick: () => alta() }, "＋ Dar de alta");

    const cuerpo = h("tbody");
    const buscar = h("input", { class: "campo", placeholder: "🔍 Buscar correo o nombre…", style: { maxWidth: "260px" },
      oninput: () => pintar() });
    let usuarios = [];
    let resumen = new Map();   // user_id → { equipos, ultimo_acceso, ultima_ip }
    const abiertos = new Set(); // usuarios con el detalle de equipos desplegado

    cont.append(
      h("div", { class: "tarjeta", style: { marginBottom: "12px" } },
        h("h3", {}, "＋ Nuevo usuario"),
        h("div", { class: "fila", style: { flexWrap: "wrap", alignItems: "flex-end" } },
          h("div", { style: { flex: "2 1 220px" } }, h("span", { class: "etiqueta" }, "Correo"), nCorreo),
          h("div", { style: { flex: "2 1 200px" } }, h("span", { class: "etiqueta" }, "Nombre"), nNombre),
          h("div", { style: { flex: "1 1 170px" } }, h("span", { class: "etiqueta" }, "Rol"), nRol),
          h("div", { style: { flex: "1.5 1 200px" } }, h("span", { class: "etiqueta" }, "Contraseña inicial"),
            h("div", { class: "fila", style: { gap: "4px" } }, nClave,
              h("button", { class: "btn btn-secundario", style: { flex: "0 0 auto" }, title: "Generar otra",
                onclick: () => { nClave.value = claveAleatoria("Vta"); } }, "🎲"))),
          h("div", { style: { flex: "0 0 auto" } }, btnAlta)),
        h("p", { class: "nota", style: { margin: "8px 0 0", fontSize: ".82rem" } },
          "La cuenta queda lista para entrar con ese correo y contraseña. Compártela por un medio seguro; ",
          "la persona puede cambiarla con «¿Olvidaste tu contraseña?» si su correo es real. ",
          "Flujo: Vendedor arma → Validador (maestro) revisa → Auxiliar de venta genera la sub base. ",
          "Los accesos de compradores al portal se dan en 🏢 Compradores.")),
      h("div", { class: "tarjeta" },
        h("div", { class: "fila", style: { marginBottom: "8px", justifyContent: "flex-start" } },
          h("h3", { style: { margin: 0, flex: "0 0 auto" } }, "👥 Usuarios"), buscar,
          h("span", { class: "nota", style: { flex: "1 1 auto" } }, "Edita en la fila y da clic en Guardar (se activa al cambiar algo).")),
        h("div", { class: "tabla-caja" }, h("table", { class: "tabla" },
          h("thead", {}, h("tr", {}, ...["Correo", "Nombre", "Rol", "Activo", "Alta", "Último acceso", ""].map((t) => h("th", {}, t)))),
          cuerpo))));

    async function alta() {
      const correo = nCorreo.value.trim(), clave = nClave.value;
      if (!correo) { toast("Escribe el correo.", "mal"); nCorreo.focus(); return; }
      btnAlta.disabled = true;
      try {
        await ctx.rpc("admin_crear_usuario", { p_email: correo, p_nombre: nNombre.value.trim(), p_rol: nRol.value, p_clave: clave });
        const rolTxt = ROLES.find(([v]) => v === nRol.value)[1];
        await avisar("Usuario creado",
          `Correo: ${correo.toLowerCase()}\nContraseña: ${clave}\nRol: ${rolTxt}\n\nCópialo ahora; la contraseña no se vuelve a mostrar.`);
        nCorreo.value = ""; nNombre.value = ""; nRol.value = "vendedor"; nClave.value = claveAleatoria("Vta");
        await cargar();
      } catch (e) { toast(e.message, "mal", 8000); }
      btnAlta.disabled = false;
    }

    async function cargar() {
      try { usuarios = await ctx.rpc("admin_usuarios"); } catch (e) { toast(e.message, "mal"); return; }
      try { resumen = new Map((await ctx.rpc("accesos_resumen")).map((r) => [r.user_id, r])); }
      catch { resumen = new Map(); } // sin la migración 52 la tabla sigue funcionando
      pintar();
    }

    function pintar() {
      const q = buscar.value.trim().toLowerCase();
      const lista = usuarios.filter((u) => !q || `${u.email} ${u.nombre || ""}`.toLowerCase().includes(q));
      cuerpo.replaceChildren(...lista.flatMap((u) => {
        const correo = h("input", { class: "campo", type: "email", value: u.email });
        const nombre = h("input", { class: "campo", value: u.nombre || "" });
        const rol = selectRol(u.rol);
        const activo = h("input", { type: "checkbox", checked: u.activo });
        const guardar = h("button", { class: "btn btn-primario btn-chico", disabled: true, onclick: async () => {
          const cambioCorreo = correo.value.trim().toLowerCase() !== u.email;
          if (cambioCorreo && !(await confirmar("Cambiar correo",
            `${u.email} → ${correo.value.trim().toLowerCase()}\n\nA partir de ahora entrará con el correo nuevo y la misma contraseña.`,
            "Cambiar"))) return;
          guardar.disabled = true;
          try {
            await ctx.rpc("admin_editar_usuario", { p_user: u.user_id, p_email: correo.value.trim(), p_nombre: nombre.value.trim(),
              p_rol: rol.value, p_activo: activo.checked });
            toast(`${correo.value.trim().toLowerCase()} actualizado.`, "bien");
            cargar();
          } catch (e) { toast(e.message, "mal", 8000); guardar.disabled = false; }
        } }, "Guardar");
        const tr = h("tr", { class: u.activo ? "" : "bloq" });
        const revisar = () => {
          const cambio = correo.value.trim().toLowerCase() !== u.email || nombre.value.trim() !== (u.nombre || "") ||
            rol.value !== u.rol || activo.checked !== u.activo;
          guardar.disabled = !cambio;
          tr.classList.toggle("editado", cambio);
        };
        [correo, nombre].forEach((x) => x.addEventListener("input", revisar));
        [rol, activo].forEach((x) => x.addEventListener("change", revisar));
        const clave = h("button", { class: "btn btn-secundario btn-chico", title: "Asignar nueva contraseña", onclick: async () => {
          const nueva = await pedirTexto("Nueva contraseña", `Nueva contraseña para ${u.email} (mínimo 8 caracteres):`, claveAleatoria("Vta"));
          if (nueva === null) return;
          if (!(await confirmar("Cambiar contraseña", `¿Cambiar la contraseña de ${u.email}?\n\nNueva: ${nueva}`, "Cambiar"))) return;
          try { await ctx.rpc("admin_cambiar_clave", { p_user: u.user_id, p_clave: nueva }); toast("Contraseña cambiada.", "bien"); }
          catch (e) { toast(e.message, "mal"); }
        } }, "🔑 Contraseña");
        const r = resumen.get(u.user_id);
        const detalle = h("tr", { class: "detalle-equipos", hidden: !abiertos.has(u.user_id) },
          h("td", { colspan: 7 }, h("div", { class: "nota" }, "Cargando equipos…")));
        const btnEquipos = h("button", { class: "btn btn-secundario btn-chico", title: "Equipos e IP desde donde ha entrado",
          onclick: () => {
            const abrir = detalle.hidden;
            detalle.hidden = !abrir;
            if (abrir) { abiertos.add(u.user_id); pintarEquipos(u, detalle.firstChild); } else abiertos.delete(u.user_id);
          } }, `Equipos${r ? ` (${r.equipos})` : ""}`);
        if (!detalle.hidden) pintarEquipos(u, detalle.firstChild);
        tr.append(h("td", {}, correo), h("td", {}, nombre, u.comprador ? h("div", { class: "nota" }, `🏢 ${u.comprador}`) : null), h("td", {}, rol),
          h("td", { class: "chk" }, activo), h("td", {}, fecha(u.creado)),
          h("td", {}, r ? [h("div", {}, fecha(r.ultimo_acceso)), h("div", { class: "nota" }, r.ultima_ip || "")] : h("span", { class: "nota" }, "Sin registro")),
          h("td", {}, h("span", { class: "fila", style: { gap: "4px" } }, guardar, clave, btnEquipos)));
        return [tr, detalle];
      }));
    }

    const EVENTO = { login: "Entró con contraseña", apertura: "Abrió el sistema", salida: "Salió", inactividad: "Cierre por inactividad (1 h)" };
    async function pintarEquipos(u, celda) {
      let d;
      try { d = await ctx.rpc("accesos_usuario", { p_user: u.user_id, p_limite: 30 }); }
      catch (e) { celda.replaceChildren(h("div", { class: "nota" }, e.message)); return; }
      const tabla = (cols, filas) => h("table", { class: "tabla" },
        h("thead", {}, h("tr", {}, ...cols.map((c) => h("th", {}, c)))),
        h("tbody", {}, ...filas.map((f) => h("tr", {}, ...f.map((x) => h("td", {}, x ?? ""))))));
      celda.replaceChildren(
        h("b", {}, `Equipos de ${u.nombre || u.email}`),
        d.equipos.length
          ? tabla(["Equipo", "Primera vez", "Última vez", "Última IP", "País", "Zona horaria", "Accesos"],
            d.equipos.map((e) => [e.descripcion || e.equipo_id, fecha(e.primera_vez), fecha(e.ultima_vez), e.ultima_ip, e.pais, e.zona, e.accesos]))
          : h("p", { class: "nota" }, "Todavía no hay accesos registrados."),
        d.accesos.length ? h("b", { style: { display: "block", marginTop: "8px" } }, "Últimos accesos") : null,
        d.accesos.length
          ? tabla(["Fecha", "Evento", "IP", "País", "Equipo"],
            d.accesos.map((a) => [fecha(a.creado), EVENTO[a.evento] || a.evento, a.ip, a.pais,
              d.equipos.find((e) => e.equipo_id === a.equipo_id)?.descripcion || ""]))
          : null);
    }

    await cargar();
  },
};
