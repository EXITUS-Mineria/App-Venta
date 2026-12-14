// ============================================================
// Edge Function: enviar-push
//   Envía un Web Push al usuario dueño de un aviso insertado en
//   public.notificaciones. Se dispara con un Database Webhook
//   (INSERT en notificaciones → esta función) o manualmente.
//
// Entrada (Database Webhook de Supabase):
//   { "type": "INSERT", "table": "notificaciones",
//     "record": { "user_id", "titulo", "mensaje", "enlace", ... } }
//   o directamente el "record" (para pruebas manuales).
//
// Secretos (Supabase › Edge Functions › Secrets):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:…),
//   PUSH_WEBHOOK_SECRET
//   SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase.
//
// Despliegue:
//   supabase functions deploy enviar-push --no-verify-jwt
// (la protección es el secreto de cabecera x-webhook-secret)
// ============================================================
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com";
const WEBHOOK_SECRET = Deno.env.get("PUSH_WEBHOOK_SECRET") || "";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

// El enlace del aviso es el id del módulo (#/venta). Lo volvemos URL absoluta
// relativa al sitio, para que abra la pantalla correcta.
function urlDe(enlace: unknown): string {
  const limpio = String(enlace ?? "").replace(/^#?\//, "").replace(/^#/, "");
  return limpio ? `/#/${limpio}` : "/";
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  if (!WEBHOOK_SECRET || req.headers.get("x-webhook-secret") !== WEBHOOK_SECRET) {
    return json({ error: "No autorizado" }, 401);
  }
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
    return json({ error: "Faltan las claves VAPID en los secretos de la función" }, 500);
  }
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

  let cuerpo: any;
  try { cuerpo = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
  const rec = cuerpo?.record ?? cuerpo;               // Database Webhook manda { record }
  const userId = rec?.user_id;
  if (!userId) return json({ error: "Falta user_id" }, 400);

  const sb = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  const { data: subs, error } = await sb
    .from("push_suscripciones")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", userId);
  if (error) return json({ error: error.message }, 500);
  if (!subs || subs.length === 0) return json({ enviados: 0, motivo: "sin suscripciones" });

  const payload = JSON.stringify({
    title: rec.titulo || "Nuevo aviso",
    body: rec.mensaje || "",
    url: urlDe(rec.enlace),
  });

  const muertas: number[] = [];
  let enviados = 0;
  await Promise.all(subs.map(async (s: any) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 60 * 60 * 24 },
      );
      enviados++;
    } catch (e: any) {
      // 404/410 = suscripción caducada: se elimina.
      if (e?.statusCode === 404 || e?.statusCode === 410) muertas.push(s.id);
    }
  }));

  if (muertas.length) {
    await sb.from("push_suscripciones").delete().in("id", muertas);
  }

  return json({ enviados, eliminadas: muertas.length });
});
