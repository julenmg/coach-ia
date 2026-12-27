// tiempo.js — Previsión para el trail (Open-Meteo, sin clave). Solo se le mandan las coordenadas del lugar.

export const modulo = {
  id: "tiempo", tipo: "extra", nombre: "Previsión", activo: true,
  que: "mira el tiempo (Open-Meteo) en tus lugares antes de proponerte salir",
};

const HORAS_MIN = 3; // una ruta de 10-12 km con margen

/** Mejor tramo seguido de horas buenas con luz, desde `hora`. */
export function analizaDia(r, fecha, hora = 0) {
  const h = r?.hourly, i0 = r?.daily?.time?.indexOf(fecha) ?? -1;
  if (!h?.time || i0 < 0) return null;
  const hhmm = (s) => +s.slice(11, 13) + s.slice(14, 16) / 60;
  const sale = Math.ceil(hhmm(r.daily.sunrise[i0])), pone = Math.floor(hhmm(r.daily.sunset[i0]));
  const horas = h.time.map((t, i) => ({
    t, h: +t.slice(11, 13), temp: h.temperature_2m[i], lluvia: h.precipitation[i], prob: h.precipitation_probability?.[i] ?? 0, racha: h.wind_gusts_10m[i], cod: h.weather_code[i],
  }));
  const luz = horas.filter((x) => x.t.startsWith(fecha) && x.h >= Math.max(sale, Math.ceil(hora)) && x.h < pone);
  const buena = (x) => x.lluvia < 0.3 && x.prob < 50 && x.racha < 50 && x.temp >= 0 && x.cod < 95 && x.cod !== 45 && x.cod !== 48;
  let mejor = [], act = [];
  for (const x of luz) { act = buena(x) ? [...act, x] : []; if (act.length > mejor.length) mejor = act; }
  const bueno = mejor.length >= HORAS_MIN, v = bueno ? mejor : luz;
  if (!v.length) return { fecha, bueno: false, pegas: ["ya no queda luz suficiente"] };
  const max = (k) => Math.max(...v.map((x) => x[k]));
  const pegas = [];
  if (!bueno) {
    if (luz.length < HORAS_MIN) pegas.push("ya no queda luz suficiente");
    if (max("cod") >= 95) pegas.push("tormenta");
    if (v.some((x) => x.lluvia >= 0.3 || x.prob >= 50)) pegas.push("lluvia");
    if (max("racha") >= 50) pegas.push(`rachas de ${Math.round(max("racha"))} km/h`);
    if (v.some((x) => x.cod === 45 || x.cod === 48)) pegas.push("niebla");
    if (v.some((x) => x.temp < 0)) pegas.push("hielo posible");
  }
  const antes = horas.filter((x) => x.t < v[0].t).slice(-24).reduce((s, x) => s + (x.lluvia || 0), 0);
  return {
    fecha, bueno, pegas, desde: v[0].h, hasta: v.at(-1).h + 1, temp_min: Math.round(Math.min(...v.map((x) => x.temp))), temp_max: Math.round(max("temp")),
    prob_lluvia: max("prob"), racha_max: Math.round(max("racha")), barro: antes >= 3,
  };
}

/** { hoy, manana } o null si no hay previsión. */
export async function prevision(c, lugar, hoy, manana, hora) {
  const l = c.aj.lugares[lugar], { tz } = c;
  if (!l || !c.modulos.tiempo) return null;
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${l.lat}&longitude=${l.lon}&hourly=temperature_2m,precipitation,precipitation_probability,wind_gusts_10m,weather_code&daily=sunrise,sunset&timezone=${encodeURIComponent(tz)}&past_days=1&forecast_days=3`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(String(res.status));
    const r = await res.json();
    const p = { hoy: analizaDia(r, hoy, hora), manana: analizaDia(r, manana) };
    return p.hoy || p.manana ? p : null;
  } catch (e) { console.error("Previsión:", e.message); return null; }
}
