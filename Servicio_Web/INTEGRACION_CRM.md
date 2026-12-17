# Integración CRM ↔ Venta de Cartera (cuentas JyP)

Documento para el **responsable del CRM** (y, si lo prefiere, para pasárselo a una IA que haga la implementación: ver la sección 9).

## 1. Qué se necesita del CRM

Cuando un vendedor aparta créditos **JyP** en la web de venta, esos créditos pasan a revisión. Antes de venderlos, el responsable de cada cuenta en el CRM debe decir si **se pueden liberar para venta o no**. La web de venta ya no espera un correo ni un CSV: el CRM consulta y responde por una API.

El CRM debe hacer sólo dos cosas:

1. **Preguntar** cada 1 o 2 minutos qué cuentas están esperando respuesta.
2. **Responder** por cada cuenta: `LIBERAR` o `NO_LIBERAR`, con el nombre del responsable y un comentario.

Alcance: **sólo cuentas JyP** (una por `vReference`). Los grupos no pasan por aquí.

## 2. Flujo completo

```
Vendedor aparta créditos JyP en la web de Venta
        │  (se crea una consulta PENDIENTE por cada vReference)
        ▼
CRM  ── crm_pendientes ──►  recibe [{id, vreference, creada_en, vence_en}]
        │
        │  el responsable decide en el CRM por cada cuenta
        ▼
CRM  ── crm_responder ───►  envía [{id, decision, responsable, comentario}]
        ▼
Venta: el validador ve la respuesta, confirma o rechaza las cuentas no vendibles,
       y puede aprobar la propuesta.
```

Qué pasa del lado de Venta (para que el CRM entienda el efecto de sus respuestas):

- Mientras haya consultas sin responder dentro del plazo, el validador **no puede aprobar** la propuesta.
- Si una cuenta se responde `NO_LIBERAR`, queda marcada en la web y el validador decide si la quita (confirmar) o la maneja a mano.
- Si el CRM **no responde en 3 días hábiles** (lunes a viernes; los feriados cuentan como hábiles), la consulta pasa a `VENCIDA`, se avisa al validador y la propuesta se puede aprobar con el proceso manual.

## 3. Conexión

La API son dos funciones de Postgres expuestas por Supabase (PostgREST). No hay servidor aparte.

| Dato | Valor |
|---|---|
| URL base | `https://<PROYECTO>.supabase.co/rest/v1/rpc/` |
| Método | `POST` (siempre; así la clave no queda en la URL ni en logs) |
| Encabezados | `apikey: <ANON_KEY>`, `Authorization: Bearer <ANON_KEY>`, `Content-Type: application/json` |
| Clave del CRM | Va **dentro del cuerpo JSON** como `p_clave` |

Lo que entrega el administrador de Venta (por un canal seguro, no por correo abierto ni chat público):

- `<PROYECTO>`: el identificador del proyecto Supabase.
- `<ANON_KEY>`: la clave pública (anon) del proyecto.
- `<CLAVE_CRM>`: la clave propia del CRM, de 64 caracteres. Se muestra **una sola vez** al crearla y no se puede recuperar; si se pierde, se crea otra.

Reglas de seguridad para el CRM:

- Guardar `<CLAVE_CRM>` y `<ANON_KEY>` en variables de entorno o en un gestor de secretos del **servidor** del CRM. Nunca en el código del navegador, en el repositorio ni en logs.
- Llamar a la API **desde el backend** del CRM, no desde el frontend.
- Una clave incorrecta responde con error y tarda 1 segundo en hacerlo (freno contra fuerza bruta). No reintentar en bucle si falla por clave.

## 4. Función 1: `crm_pendientes`

Devuelve las cuentas que esperan respuesta y todavía están dentro del plazo.

**Petición**

```http
POST {URL_BASE}/rest/v1/rpc/crm_pendientes
apikey: <ANON_KEY>
Authorization: Bearer <ANON_KEY>
Content-Type: application/json

{ "p_clave": "<CLAVE_CRM>" }
```

**Respuesta 200** (arreglo, vacío si no hay nada pendiente)

```json
[
  { "id": 412, "vreference": "JYP-0012345", "creada_en": "2026-12-17T16:05:11.2+00:00", "vence_en": "2026-12-22T16:05:11.2+00:00" },
  { "id": 413, "vreference": "JYP-0012399", "creada_en": "2026-12-17T16:05:11.2+00:00", "vence_en": "2026-12-22T16:05:11.2+00:00" }
]
```

| Campo | Significado |
|---|---|
| `id` | Identificador de la consulta. **Es lo que se manda de vuelta al responder.** |
| `vreference` | El crédito JyP. Es lo único que Venta comparte: no se envían datos del cliente; el CRM lo cruza con su propia información. |
| `creada_en` | Cuándo se pidió la respuesta (UTC). |
| `vence_en` | Hasta cuándo tiene el CRM para responder (UTC). Después de esa fecha la consulta deja de aparecer aquí. |

Notas:

- Lo ya respondido, vencido o cancelado **no** vuelve a salir. Es seguro consultar todas las veces que se quiera.
- Una consulta se cancela sola si el validador quita esa cuenta de la propuesta o si la propuesta se rechaza o se libera. Si el CRM ya la tenía en pantalla, al responderla será ignorada (ver sección 5).

## 5. Función 2: `crm_responder`

Envía una o varias decisiones en una sola llamada.

**Petición**

```http
POST {URL_BASE}/rest/v1/rpc/crm_responder
apikey: <ANON_KEY>
Authorization: Bearer <ANON_KEY>
Content-Type: application/json

{
  "p_clave": "<CLAVE_CRM>",
  "p_respuestas": [
    { "id": 412, "decision": "LIBERAR",    "responsable": "Luis Pérez", "comentario": "" },
    { "id": 413, "decision": "NO_LIBERAR", "responsable": "Luis Pérez", "comentario": "Tiene promesa de pago vigente" }
  ]
}
```

| Campo | Obligatorio | Detalle |
|---|---|---|
| `id` | sí | El `id` recibido en `crm_pendientes`. Número entero. |
| `decision` | sí | Exactamente `LIBERAR` (se puede vender) o `NO_LIBERAR` (no se debe vender). Mayúsculas o minúsculas, se normaliza. |
| `responsable` | recomendado | Nombre de quien decidió en el CRM. Máx. 120 caracteres. Se muestra al validador. |
| `comentario` | recomendado en `NO_LIBERAR` | Motivo. Máx. 500 caracteres. Se muestra al validador. |

**Respuesta 200**

```json
{ "aplicadas": 2, "ignoradas": 0 }
```

- `aplicadas`: respuestas guardadas.
- `ignoradas`: respuestas que no se aplicaron. Causas: `id` inexistente o mal formado, `decision` inválida, la consulta **ya estaba contestada**, o fue cancelada (la cuenta se quitó o la propuesta se cerró).

Reglas importantes:

- **Es idempotente.** Reenviar la misma respuesta no duplica ni cambia nada; sólo sube `ignoradas`. Por eso es seguro reintentar si hubo un corte de red.
- **Una respuesta es definitiva.** No existe corrección por API. Si el responsable se equivocó, debe avisar al validador de Venta, que lo resuelve a mano.
- Una respuesta tardía (después de `vence_en`) todavía se acepta mientras la propuesta siga en revisión; si ya se aprobó o cerró, se ignora.
- Se puede mandar un lote mixto: lo válido se aplica y lo inválido se cuenta en `ignoradas`, sin tumbar todo el lote.
- No mandar más de unos cientos de respuestas por llamada; partir en lotes.

## 6. Errores

PostgREST responde con un JSON `{ "code": "...", "message": "..." }`.

| Situación | HTTP | Qué hacer |
|---|---|---|
| Clave del CRM inválida o revocada (`message`: "Clave del CRM inválida") | 401 o 403 | Revisar la clave. No reintentar sin cambiarla. Avisar al administrador de Venta. |
| `apikey` / `Authorization` incorrectos | 401 | Revisar la anon key. |
| `p_respuestas` no es un arreglo | 400 | Corregir el cuerpo. |
| La función no existe (`PGRST202`) | 404 | El SQL de Venta aún no está instalado; avisar al administrador. |
| Error de red o 5xx | — | Reintentar con espera creciente (5 s, 15 s, 60 s). Es seguro por idempotencia. |

## 7. Qué debe implementar el CRM

1. **Tarea periódica** (cada 1–2 minutos, no menos de 30 segundos) que llame a `crm_pendientes`.
2. **Almacén local de consultas**: guardar `id`, `vreference`, `vence_en` y un estado propio (`por_decidir`, `decidida`, `enviada`). Si el `id` ya existe, no duplicar.
3. **Asignación al responsable**: con la lógica propia del CRM, ubicar quién es el responsable de cada `vreference` y mostrarle sus cuentas por decidir (tarea, bandeja o notificación).
4. **Pantalla de decisión**: por cada cuenta, botones Liberar / No liberar, comentario (obligatorio si no libera) y mostrar `vence_en`.
5. **Envío**: al decidir, mandar `crm_responder`. Si `aplicadas` es menor a lo enviado, marcar como atendidas igual (ya estaban contestadas o canceladas) y registrar el aviso.
6. **Reintentos** ante fallas de red, sin perder decisiones ya tomadas.
7. **Alertas internas**: avisar al responsable cuando falte poco para `vence_en`, porque después Venta sigue sin la respuesta del CRM.
8. **Registro** (log) de cada llamada y su resultado, **sin** escribir la clave.

Fuera de alcance: no hace falta recibir webhooks, abrir puertos ni exponer URL pública del CRM. Todas las llamadas salen del CRM hacia Venta.

## 8. Ejemplos

### curl

```bash
curl -s -X POST "$SUPABASE_URL/rest/v1/rpc/crm_pendientes" \
  -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"p_clave\": \"$CLAVE_CRM\"}"

curl -s -X POST "$SUPABASE_URL/rest/v1/rpc/crm_responder" \
  -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"p_clave": "'"$CLAVE_CRM"'", "p_respuestas": [{"id": 412, "decision": "LIBERAR", "responsable": "Luis Pérez"}]}'
```

### Python

```python
import os, requests

URL = os.environ["SUPABASE_URL"] + "/rest/v1/rpc/"
HEAD = {"apikey": os.environ["ANON_KEY"], "Authorization": "Bearer " + os.environ["ANON_KEY"],
        "Content-Type": "application/json"}
CLAVE = os.environ["CLAVE_CRM"]

def pendientes():
    r = requests.post(URL + "crm_pendientes", headers=HEAD, json={"p_clave": CLAVE}, timeout=30)
    r.raise_for_status()
    return r.json()          # [{id, vreference, creada_en, vence_en}]

def responder(respuestas):
    r = requests.post(URL + "crm_responder", headers=HEAD,
                      json={"p_clave": CLAVE, "p_respuestas": respuestas}, timeout=30)
    r.raise_for_status()
    return r.json()          # {aplicadas, ignoradas}
```

### JavaScript (Node 18+)

```js
const URL_BASE = process.env.SUPABASE_URL + "/rest/v1/rpc/";
const HEAD = { apikey: process.env.ANON_KEY, Authorization: `Bearer ${process.env.ANON_KEY}`, "Content-Type": "application/json" };

async function llamar(fn, cuerpo) {
  const r = await fetch(URL_BASE + fn, { method: "POST", headers: HEAD, body: JSON.stringify({ p_clave: process.env.CLAVE_CRM, ...cuerpo }) });
  if (!r.ok) throw new Error(`${fn}: ${r.status} ${await r.text()}`);
  return r.json();
}
const pendientes = () => llamar("crm_pendientes", {});
const responder = (p_respuestas) => llamar("crm_responder", { p_respuestas });
```

## 9. Prompt para una IA que implemente el lado del CRM

Copiar desde aquí. Antes, agregar al final la descripción del CRM (lenguaje, framework, base de datos, cómo se asigna un responsable a una cuenta).

````text
Necesito que implementes, en nuestro CRM interno, la integración con la web de Venta de
Cartera usando el contrato descrito más abajo. Léelo completo antes de escribir código.

OBJETIVO
El CRM consulta por una API qué cuentas JyP (identificadas por vReference) esperan respuesta,
se las muestra al responsable de cada cuenta, y envía su decisión (LIBERAR / NO_LIBERAR).

CONTRATO (no lo cambies, la API ya existe y no se puede modificar desde aquí)
- Base: POST {SUPABASE_URL}/rest/v1/rpc/<funcion>
- Encabezados: apikey y Authorization: Bearer con ANON_KEY; Content-Type: application/json
- Siempre POST. La clave del CRM va en el cuerpo como "p_clave" (nunca en la URL).
- crm_pendientes  cuerpo {"p_clave": "..."}  ->  [{"id": int, "vreference": str, "creada_en": iso, "vence_en": iso}]
- crm_responder   cuerpo {"p_clave": "...", "p_respuestas": [{"id": int, "decision": "LIBERAR"|"NO_LIBERAR",
                  "responsable": str(<=120), "comentario": str(<=500)}]}  ->  {"aplicadas": int, "ignoradas": int}
- Idempotente: reenviar una respuesta no cambia nada (sube "ignoradas"). Una respuesta ya aplicada es definitiva.
- Una consulta deja de aparecer en crm_pendientes al responderse, vencer (vence_en) o cancelarse.
- Errores: clave inválida -> 401/403 con mensaje "Clave del CRM inválida" (no reintentar en bucle);
  red o 5xx -> reintentar con espera creciente (5s, 15s, 60s).
- Sólo se comparte el vReference; no hay datos del cliente. El CRM debe cruzarlo con sus propios datos
  para saber quién es el responsable.

REQUISITOS
1. Variables de entorno: SUPABASE_URL, ANON_KEY, CLAVE_CRM. La clave jamás va a logs, al repositorio
   ni al navegador. Las llamadas salen del backend.
2. Tarea periódica cada 60-120 s (nunca menos de 30 s) que llame a crm_pendientes y guarde en una
   tabla local las consultas nuevas: id (único), vreference, vence_en, estado local
   (por_decidir | decidida | enviada), responsable asignado, decision, comentario, intentos_envio.
   No duplicar por id.
3. Asignar cada consulta al responsable de la cuenta según la lógica del CRM y notificarle.
4. Pantalla o endpoint para que el responsable vea sus cuentas por decidir (con vence_en),
   decida Liberar / No liberar y escriba comentario (obligatorio si no libera).
5. Al decidir, enviar con crm_responder en lotes de hasta 200. Marcar como enviada la respuesta cuando
   la llamada sea 200, aunque "ignoradas" sea > 0 (ya estaba contestada o cancelada); registrar ese aviso.
   Ante falla de red, reintentar sin perder la decisión.
6. Alerta al responsable cuando falten menos de 24 horas para vence_en.
7. Registro de cada llamada y resultado (sin la clave).

PRUEBAS (obligatorias)
- Pruebas unitarias con la API simulada (mock): consulta nueva se guarda; la misma no se duplica;
  respuesta aplicada marca enviada; "ignoradas" > 0 no rompe; 401 no entra en bucle de reintentos;
  5xx reintenta con espera; la clave no aparece en ningún log.
- Prueba de humo contra el entorno de pruebas que me den (no contra producción): llamar crm_pendientes
  y, si hay una consulta de prueba, responderla.

ENTREGABLE
Código, pruebas, y un README corto con las variables de entorno y cómo correrlo.
No inventes campos ni endpoints distintos a los del contrato. Si algo del CRM que no te describí
te impide cumplir un requisito, pregúntame antes de suponerlo.

DESCRIPCIÓN DE NUESTRO CRM (completar):
- Lenguaje / framework:
- Base de datos:
- Cómo se identifica al responsable de una cuenta:
- Cómo se notifica hoy a los responsables:
````

## 10. Pruebas de aceptación (las corre el responsable del CRM con el administrador de Venta)

1. `crm_pendientes` con una clave mala responde 401/403 y no devuelve datos.
2. Con la clave buena devuelve el arreglo (vacío o con cuentas) y los campos de la sección 4.
3. El administrador de Venta aparta una propuesta de prueba con 3 créditos JyP: aparecen 3 filas.
4. Responder 1 `LIBERAR` y 1 `NO_LIBERAR`: `aplicadas = 2`. En la web de Venta el validador ve el motivo.
5. Reenviar la misma respuesta: `aplicadas = 0`, `ignoradas = 1`.
6. Responder la tercera: el validador de Venta recibe el aviso de respuesta completa.
7. Cortar la red a mitad de un envío y reintentar: no hay duplicados ni pérdidas.

## 11. Para el administrador de Venta (una sola vez)

1. Ejecutar `supabase/modulos/71_crm_jyp.sql` en el proyecto Supabase.
2. Crear la clave del CRM desde el editor SQL de Supabase (o con una sesión de administrador de la web; un validador no puede): `select admin_crm_nueva_clave('CRM interno');` Copiar la clave que devuelve y entregarla por un canal seguro (se muestra una sola vez).
3. Revocar una clave: `update crm_claves set activa = false where nombre = 'CRM interno';`
4. Encender la integración cuando el CRM esté listo: `update config_app set valor = 'true' where clave = 'crm_jyp_activo';` (apagada por defecto; con ella apagada no se crean consultas ni se bloquea nada).
5. El plazo (3 días hábiles) se ajusta en `config_app`, clave `crm_jyp_dias_habiles`.


Más detalle técnico de las reglas del lado de Venta: sección "CRM: consulta de cuentas JyP" de `README.md`.
