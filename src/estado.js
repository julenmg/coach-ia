// estado.js — Lo que el atleta va contando y usan varios módulos: modo, lugar, dolor y estado del día. Sin red ni KV.
import { dias, lunes, suma } from "./fechas.js";

export const KEY_PLAN = "plan:estado"; // lo escribe el chat

// Umbrales que el plan deja abiertos
const HRV_BAJA = 0.8;      // «claramente por debajo de su media»: menos del 80 %
const FORMA_BAJA = -20;    // «muy en negativo»: CTL − ATL

export const estadoInicial = (aj) => ({
  inicio: aj.plan.inicio, modo: aj.plan.modo, hasta: null, vuelta: null, material: aj.plan.material, lugar: aj.plan.lugar || aj.lugar_habitual,
  sesiones: [], cargas: {}, dolor: [], excepciones: {}, rechazada: null, propuesta: null,
});
export const leePlan = async (store, aj) => ({ ...estadoInicial(aj), ...((await store?.getJson?.(KEY_PLAN)) || {}) });

export function modoActual(e, hoy) {
  if (e.modo === "vacaciones" && (!e.hasta || hoy <= e.hasta)) return { modo: "vacaciones", hasta: e.hasta };
  const vuelta = e.modo === "vacaciones" ? suma(e.hasta, 1) : e.vuelta;
  return { modo: "temporada", semana_de_vuelta: !!vuelta && lunes(vuelta) === lunes(hoy) };
}

// Al acabar las vacaciones vuelve a su lugar habitual
export const lugarActual = (e, hoy, aj) => (e.modo === "vacaciones" && modoActual(e, hoy).modo !== "vacaciones" ? aj.lugar_habitual : e.lugar);

export const pesada = (s) => s.tipo === "A" || s.tipo === "B";
export const ultima = (l) => l.reduce((m, s) => (!m || s.fecha > m.fecha ? s : m), null);

export function estadoDelDia(wellness, hoy) {
  const w = (wellness || []).find((x) => x.id === hoy) || {};
  const previas = (wellness || []).filter((x) => x.id < hoy && x.hrv > 0).map((x) => x.hrv);
  const media = previas.length >= 3 ? previas.reduce((a, b) => a + b, 0) / previas.length : null;
  const tsb = w.forma_tsb ?? ultima((wellness || []).filter((x) => x.forma_tsb != null).map((x) => ({ ...x, fecha: x.id })))?.forma_tsb;
  const malo = [];
  const h = w.sleepSecs > 0 ? Math.round(w.sleepSecs / 360) / 10 : null;
  if (h != null && w.sleepSecs < 6 * 3600) malo.push(`has dormido ${String(h).replace(".", ",")} h`);
  if (media && w.hrv > 0 && w.hrv < media * HRV_BAJA) malo.push(`tu HRV (${w.hrv}) está claramente por debajo de tu media (${Math.round(media)})`);
  if (tsb != null && tsb <= FORMA_BAJA) malo.push(`tu forma está muy en negativo (${tsb})`);
  return { malo, sueno_h: h, hrv: w.hrv ?? null, con_datos: h != null || w.hrv > 0 };
}

export function estadoDolor(e, hoy) {
  const alto = e.dolor.filter((d) => d.nota > 3 || d.persiste);
  return {
    alarma: e.dolor.find((d) => d.alarma) || null,
    limita: alto.length ? alto : null,
    fisio: e.dolor.filter((d) => d.nota > 0 && dias(d.desde, hoy) > 7),
  };
}
