// ============================================================
// Configuración del sitio. Es lo ÚNICO que se edita al instalar.
// La "anon key" es pública por diseño: la seguridad la dan el login
// y los permisos (RLS) de Supabase.
// Supabase > Project Settings > API > Project URL / anon public key
// ============================================================
export const CONFIG = {
  SUPABASE_URL: "https://vwlfxkaxiduvolbvdmmg.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ3bGZ4a2F4aWR1dm9sYnZkbW1nIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ1Mjk3MTQsImV4cCI6MjExMDEwNTcxNH0.jXmw09W8CfSxPPiQJyirb998cmniNjTZfYVaFF2_u-I",
  EMPRESA: "Exitus Credit",
  SISTEMA: "ÁGORA",
  // Clave PÚBLICA VAPID para Web Push (avisos con la pestaña cerrada).
  // Genérala una vez con:  npx web-push generate-vapid-keys
  // Pega aquí la "Public Key" y guarda la "Private Key" SÓLO como secreto
  // de la Edge Function (VAPID_PRIVATE_KEY). Si queda vacía, el push se omite
  // y la campana sigue funcionando con el sondeo normal.
  VAPID_PUBLIC_KEY: "BGurWpvER69alX3Gqw-dnQyMRU-O7KclNJVn6qyz9SPOt7Nf-oeoJOD7wdHbMAq5pINcHzOSmZvqO9ZneSLSKtE",
};
