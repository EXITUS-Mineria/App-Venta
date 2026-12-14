// ============================================================
// Service Worker: recibe los Web Push del servidor y muestra la
// notificación del sistema aunque la pestaña esté cerrada.
// El envío lo hace Supabase (Edge Function "enviar-push"); aquí sólo
// se presenta el aviso y se abre/enfoca el sitio al dar clic.
// ============================================================
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* payload vacío o no JSON */ }
  const titulo = data.title || "ÁGORA · Aviso";
  const opciones = {
    body: data.body || "",
    icon: "/ico/app-icon-512x512.png",
    badge: "/ico/favicon-96x96.png",
    tag: "agora-avisos",           // agrupa: un solo aviso por tag (evita ráfagas)
    renotify: true,
    data: { url: data.url || "/" },
  };
  event.waitUntil(self.registration.showNotification(titulo, opciones));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil((async () => {
    const ventanas = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of ventanas) {
      if ("focus" in c) {
        try { await c.navigate(url); } catch { /* algunos navegadores no permiten navigate */ }
        return c.focus();
      }
    }
    return clients.openWindow(url);
  })());
});
