// ============================================================
// Vigencia del apartado: una propuesta EN REVISIÓN tiene 5 días naturales para aprobarse;
// si no, sus créditos se quitan de los apartados y vuelven a estar disponibles (expirar_propuestas, pg_cron).
// Se muestra en Venta y Propuesta IA (aviso fijo, confirmación y aviso al apartar).
// ============================================================
export const VIGENCIA_DIAS = 5;

export const TEXTO_VIGENCIA = `La propuesta tiene una vigencia de ${VIGENCIA_DIAS} días naturales para aprobarse. ` +
  "Si no se concreta en ese plazo, sus créditos se quitan de los apartados y vuelven a estar disponibles para vender.";

/** Aviso fijo para las pantallas donde se arman propuestas. */
export function avisoVigencia(h) {
  return h("div", { class: "aviso-vigencia", role: "note" }, h("b", {}, `Vigencia: ${VIGENCIA_DIAS} días naturales. `),
    "Si la propuesta no se concreta en ese plazo, los créditos se liberan solos y vuelven a estar disponibles para vender.");
}

/** Fecha y hora en que vence un apartado (lee `propuestas.vence`; si no se puede, la calcula). */
export async function venceDe(ctx, idPropuesta) {
  let v = null;
  try { v = (await ctx.sb.from("propuestas").select("vence").eq("id_propuesta", idPropuesta).maybeSingle()).data?.vence; } catch { /* calcula */ }
  const f = v ? new Date(v) : new Date(Date.now() + VIGENCIA_DIAS * 864e5);
  return f.toLocaleString("es-MX", { dateStyle: "long", timeStyle: "short" });
}

/** Párrafo para el aviso que sale al apartar. */
export async function textoAlApartar(ctx, idPropuesta) {
  return `Vigencia: ${VIGENCIA_DIAS} días naturales, hasta el ${await venceDe(ctx, idPropuesta)}. ` +
    "Si no se concreta antes, se quitará de los apartados y sus créditos volverán a estar disponibles para vender.";
}
