# ÁGORA · Venta de Cartera Web

**Plataforma web para armar, revisar, vender y dar seguimiento a cartera de crédito.**
Exitus Credit · HTML + JavaScript (módulos ES) + Supabase (PostgreSQL) + Railway.

<p>
  <img alt="HTML5" src="https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white">
  <img alt="JavaScript" src="https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?logo=javascript&logoColor=black">
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-PostgreSQL-3FCF8E?logo=supabase&logoColor=white">
  <img alt="Railway" src="https://img.shields.io/badge/Deploy-Railway-0B0D0E?logo=railway&logoColor=white">
  <img alt="Node" src="https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=nodedotjs&logoColor=white">
  <img alt="Estado" src="https://img.shields.io/badge/estado-en%20construcci%C3%B3n-yellow">
</p>

> Reemplaza gradualmente a la app de escritorio (`venta_cartera.py`, v9), que sigue en producción
> hasta que esta versión quede validada. Sin frameworks ni compilación: HTML + JavaScript + `supabase-js`.

---

## Tabla de contenido

- [Qué hace](#qué-hace)
- [Roles y permisos](#roles-y-permisos)
- [Módulos](#módulos)
- [Arquitectura](#arquitectura)
- [Stack tecnológico](#stack-tecnológico)
- [Empezar en local](#empezar-en-local)
- [Despliegue en Railway](#despliegue-en-railway)
- [Variables de entorno](#variables-de-entorno)
- [Base de datos (Supabase)](#base-de-datos-supabase)
- [Pruebas](#pruebas)
- [Seguridad](#seguridad)
- [Actualización mensual de la cartera](#actualización-mensual-de-la-cartera)
- [Agregar un módulo](#agregar-un-módulo)
- [Estructura del repositorio](#estructura-del-repositorio)

---

## Qué hace

El flujo completo de una venta de cartera, de punta a punta:

| Paso | Quién | Qué hace | Estatus |
|---|---|---|---|
| 1 | Vendedor | Arma la propuesta (JyP / Grupal / Dual) y la **aparta**. Se asigna `VTA-####` | `EN REVISIÓN` |
| 2 | Validador | Revisa partidas, **quita** o **retira con restitución** las que no deben venderse | `EN REVISIÓN` |
| 3 | Validador | **Aprueba** o **rechaza** (todo regresa a disponible) | `APROBADA` / `RECHAZADA` |
| 4 | Auxiliar de venta | **Genera la sub base** (layout Funnel, Latin-1) y la marca | `EN VENTA` |
| 5 | Control documental | Valida expedientes, pagaré y fecha de entrega | Funnel |
| 6 | Comprador / Broker | Portal para aceptar, elegir créditos y dar seguimiento | Portal |

**Capacidades clave**

- 🔒 **Apartado transaccional**: dos vendedores no pueden tomar el mismo crédito o grupo (`pg_advisory_xact_lock`).
- 🎯 **Propuesta IA**: describe en lenguaje natural (*"grupal en Jalisco y Nayarit, de 15 a 26 centavos para Juan Pérez"*) y arma la propuesta dentro del rango.
- 🧮 **Rango objetivo**: capital objetivo −$1,000 / +$2,000 (configurable).
- 🔁 **Restituciones**: cambia un crédito/grupo vendido por otro similar (±$5,000) con folio `RST-####`.
- 📊 **Funnel de ventas**: réplica de la lista SharePoint *VENTAS DE CARTERA* (Propuesta → MD → Control documental → Jurídico → Cierre → Cerrada).
- 🌐 **Portal del comprador** y **portal de brokers**: catálogo, tienda de paquetes, ofertas, lealtad y documentos.
- 🔔 **Notificaciones** en tiempo real (campana) y avisos por correo (Microsoft 365).
- 🗂️ **Carpeta del cliente**: documentos en Storage privado (INE, fiscal, domicilio, alta, pago, NDA).
- 📈 **Dashboard** en vivo desde el Funnel, con metas, candados de comisión y comparativa mensual.

---

## Roles y permisos

| Rol | Descripción | Alcance |
|---|---|---|
| **Vendedor** | Arma, aparta y libera sus propuestas | Sus propuestas y sus ventas |
| **Validador** | *Maestro*: revisa, aprueba/rechaza y da de alta usuarios | Todo |
| **Auxiliar de venta** | Genera sub bases y da seguimiento | Ventas y sub bases |
| **Control documental** (`control_doc`) | Analista: valida expedientes de las ventas asignadas | Sus expedientes |
| **Gerente de control documental** (`gerente_cd`) | Asigna y valida expedientes, sube base de expedientes | Control documental |
| **Gerente de venta** (`gerente`) | Réplica del validador **sin** Cargas, Usuarios, Sub bases, Brokers, Revisión ni Restaurar | Casi todo |
| **Administrador** (`admin`) | *Super usuario*: todo, incluido Restaurar y Bases | Todo |
| **Comprador** | Portal externo: solicita, acepta y da seguimiento | Sólo su portal |
| **Broker** | Portal externo de inversión | Sólo su portal |

> **Maestros** = `admin`, `validador` y `gerente`. Los portales (`comprador`, `broker`) **no** cuentan
> como usuarios internos: todas las funciones y políticas internas los rechazan.

---

## Módulos

Cada módulo es independiente y se registra en `sitio/modulos/modulos.json`.

| Módulo | Título | Roles |
|---|---|---|
| `venta` | Armar propuesta | vendedor, admin |
| `propuesta_ia` | Propuesta IA | vendedor |
| `bitacora` | Bitácora | vendedor, validador, auxiliar, admin |
| `funnel` | Funnel | vendedor, validador, auxiliar, gerente_cd, admin |
| `dashboard` | Dashboard | vendedor, validador, auxiliar, gerente_cd, admin, gerente |
| `compradores` | Compradores | vendedor, auxiliar, validador, admin |
| `control_doc` | Control documental | control_doc, gerente_cd, auxiliar |
| `brokers` | Brokers | auxiliar, validador, admin |
| `restituciones` | Restituciones | vendedor, auxiliar |
| `duplicados` | Ventas duplicadas | admin |
| `revision` | Revisión | validador, admin |
| `restaurar` | Restaurar | admin |
| `subbases` | Sub bases | auxiliar, admin |
| `usuarios` | Usuarios | validador, admin |
| `cargas` | Bases | admin |
| `juridico` | Jurídico | abogado, coord_juridico |

---

## Arquitectura

Diseño **por módulos**: el núcleo no se edita para agregar funcionalidades.

```
Servicio_Web/
├── sitio/                          ← lo que ve el usuario
│   ├── index.html
│   ├── config.js                   ← ÚNICO archivo a editar al instalar (URL + anon key)
│   ├── nucleo/                     ← login, menú, tema, utilidades (estable)
│   │   ├── app.js                  ← sesión, menú, carga de módulos, roles
│   │   ├── estilos.css             ← tema Ejecutivo Exitus
│   │   ├── ui.js · sesion.js · visor.js
│   │   └── iconos/ · fuentes/ · vendor/
│   └── modulos/
│       ├── modulos.json            ← orden del menú (activo:false oculta)
│       ├── _plantilla/             ← copia esto para un módulo nuevo
│       └── <modulo>/               ← venta, funnel, revision, portal, brokers, …
├── supabase/
│   ├── 00_nucleo.sql               ← usuarios, roles, notificaciones, RLS
│   ├── modulos/NN_<modulo>.sql     ← SQL por módulo (idempotente)
│   └── functions/enviar-propuesta/ ← Edge Function (correo Microsoft 365)
├── cargar_supabase.py              ← aplica SQL, sube bases, migra apartados
├── inicio.js · server.js           ← servidor estático + arranque Railway
├── sync_pagos.js                   ← sincronización de pagos (MotherDuck)
└── README.md                       ← documentación técnica detallada
```

**Un módulo** exporta:

```js
export default {
  id: "mi_modulo",
  titulo: "Mi módulo",
  icono: "✨",
  roles: ["vendedor", "admin"],
  async montar(cont, ctx) { /* dibuja la pantalla */ },
  desmontar() { /* opcional: limpia timers/listeners */ },
};
```

---

## Stack tecnológico

- **Frontend:** HTML + JavaScript (módulos ES nativos), sin framework ni build. `supabase-js` por CDN.
- **Backend / datos:** Supabase (PostgreSQL + Auth + Storage + Edge Functions). RLS en todas las tablas; escritura sólo por funciones `security definer`.
- **Servidor:** `server.js` (Node, sin dependencias) con CSP estricta, Brotli/Gzip, ETag y límite por IP.
- **Deploy:** Railway (sitio estático + `sync_pagos.js`).
- **Pruebas:** `node:test` + `jsdom`.

---

## Empezar en local

Requisitos: **Node.js ≥ 18**.

```bash
cd Servicio_Web
npm install
npm start          # http://localhost:8080
```

1. Edita `sitio/config.js` con tu *Project URL* y *anon key* de Supabase (Settings › API).
2. En **Supabase › Authentication › Providers**, desactiva *Allow new users to sign up*.
3. Crea el primer usuario en **Supabase › Authentication › Users** (*Auto Confirm User*) y dale rol `validador` o `admin` en `perfiles`.
4. Aplica el esquema con `CARGAR_SUPABASE.bat` (requiere Python) o ejecutando los `.sql` en orden.

---

## Despliegue en Railway

1. **New Project › Deploy from GitHub repo**, con *Root Directory* = `Servicio_Web`.
2. Railway detecta `package.json` y corre `npm start` (`node inicio.js`).
3. En *Settings › Networking › Generate Domain* obtienes la URL https.
4. Configura las [variables de entorno](#variables-de-entorno) necesarias.
5. En **Supabase › Authentication › URL Configuration**, pon la URL de Railway en *Site URL*.

---

## Variables de entorno

| Variable | Obligatoria | Para qué |
|---|---|---|
| `PORT` | No | Puerto del servidor (Railway lo asigna) |
| `SUPABASE_URL` | Para sync | URL del proyecto (sincronización de pagos) |
| `SUPABASE_SERVICE_ROLE_KEY` | Para sync | Service role key (nunca en el frontend) |
| `MOTHERDUCK_TOKEN` | Para sync | Token de MotherDuck |
| `MOTHERDUCK_PG_HOST` | No | Host Postgres de MotherDuck |
| `PAGOS_CADA_MIN` | No | Intervalo de sincronización (min) |
| `MD_PAGOS_*` | No | Tabla/columnas de pagos (`MD_PAGOS_DB`, `_TABLA`, `_FECHA`, `_MONTO`, `_REF`) |
| `PORTAL_ORIGENES` | No | Orígenes permitidos para embeber el sitio (iframe) |
| `LIMITE_POR_MINUTO` | No | Límite de peticiones por IP (default 1200) |

> La *anon key* es pública por diseño; la seguridad la dan el login y las políticas RLS.
> **Nunca** subas la contraseña de la base ni la *service role key* al repositorio.

---

## Base de datos (Supabase)

Esquema `public`, idempotente y modular:

- `00_nucleo.sql` — `perfiles`, roles, `es_admin()`, `tiene_rol()`, `_exigir_activo()`, notificaciones, RLS.
- `modulos/10_venta.sql` … `62_bases_directas_auto.sql` — cartera, propuestas `VTA-####`, apartado, revisión, sub base, restituciones, Funnel, portal, brokers, control documental, dashboard, duplicados y más.

Al agregar RPC nuevas, el esquema de PostgREST se recarga solo; en local:
`notify pgrst, 'reload schema';`.

**Datos:** `cartera_jyp`, `cartera_grupal`, `propuestas`, `propuesta_detalle`, `apartados_activos`
(PK `J:<vReference>` / `G:<vGroupId>` = candado), `cargas`, `perfiles`.

---

## Pruebas

```bash
cd Servicio_Web
npm test
```

Usa `node:test` + `jsdom`. Las pruebas viven en `sitio/pruebas/`:

| Archivo | Cubre |
|---|---|
| `ui.test.mjs` | Utilidades de UI, CSV y geografía |
| `cartera.test.mjs` | Rango, optimizador y mapeos de cartera |
| `modulos.test.mjs` | Montaje de módulos y flujos |
| `estilos.test.mjs` | Tema y estilos |
| `dashboard.test.mjs` | Cálculos del dashboard |
| `propuesta_ia.test.mjs` | Intérprete de lenguaje natural |
| `propuesta_final.test.mjs` | Layout y base final |
| `sesion.test.mjs` | Sesión e inactividad |

---

## Seguridad

- **Nadie lee ni escribe tablas directo:** todo pasa por funciones SQL `security definer` que validan sesión (`_exigir_activo()`) y rol (`_exigir_rol()` / `es_admin()`).
- **RLS en todas las tablas**; la escritura se hace sólo por RPC.
- **Apartado atómico** con candado de transacción: imposible duplicar créditos.
- **Sólo el dueño** de una propuesta (o un maestro) puede liberarla.
- **`restaurar`** exige `rol = 'admin'` (super usuario) tanto en el menú como en SQL (`_exigir_superadmin()`).
- **Servidor** con CSP estricta, HSTS, `nosniff`, límite por IP y sin servir archivos ocultos, pruebas ni SQL.
- **Storage privado** para documentos; ligas temporales de 5 min; fotos comprimidas en el navegador.

---

## Actualización mensual de la cartera

Los apartados vigentes se conservan. Dos formas:

- **Desde Supabase (sin Python):** reemplaza `BASE_JYP` y `BASE_GRUPAL` (*Table Editor › Import data from CSV*) y ejecuta `select public.cargar_cartera_desde_tablas();`.
- **Desde tu equipo:** `CARGAR_SUPABASE.bat` › opción 2 (sube `Base JyP.csv` y `Base Grupal.csv`).

> `Base JyP.csv` / `Base Grupal.csv` son insumo mensual (Latin-1) y **nunca** se suben al repositorio.

---

## Agregar un módulo

1. Copia `sitio/modulos/_plantilla` a `sitio/modulos/mi_modulo` y edítalo (`id`, `titulo`, `icono`, `roles`, `montar`).
2. Agrega una línea en `sitio/modulos/modulos.json`.
3. Si necesita datos: crea `supabase/modulos/NN_mi_modulo.sql` (tablas con RLS y funciones `security definer`) y córrelo con `CARGAR_SUPABASE.bat` › 1.
4. Publica de nuevo en Railway.

---

## Estructura del repositorio

| Carpeta / archivo | Descripción |
|---|---|
| `Servicio_Web/` | **Servicio web** (esta plataforma). Ver [`Servicio_Web/README.md`](Servicio_Web/README.md) para el detalle técnico. |
| `venta_cartera.py` | App de escritorio (v9) — **productiva**, en retiro gradual. |
| `Pruebas_v10/` | Versión de escritorio conectada a Supabase (en pruebas). |
| `COMPILAR_EXE.bat` | Compila el EXE de la app de escritorio. |

---

<p align="center">
  <sub>Exitus Credit · Dirección de Cobranza · Reportes y minería de datos</sub>
</p>
