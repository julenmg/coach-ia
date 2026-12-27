// natacion.js — Natación: parciales cada 100 m y, con un sensor Polar que grabe en el agua, su pulso junto a los largos del reloj.

export const modulo = {
  id: "natacion", tipo: "deporte", nombre: "Natación", activo: true,
  que: "parciales por distancia y, si nadas con un sensor Polar, su pulso junto a los largos del reloj",
};

export const isSwim = (a) => /swim/i.test(String(a.type || ""));
export const isPolarSwim = (ex) => /SWIM/i.test(`${ex.sport || ""} ${ex.detailed_sport_info || ""}`);

/** Con Polar, la natación espera unas horas a que llegue el pulso del sensor. */
export const esperaSensor = (c, a, match, horas) => !!(c.modulos.natacion && isSwim(a) && c.polarToken && !match && horas < c.swimWaitH);

// Splits por distancia (natación): tiempo y FC media cada `step` metros.
export function distanceSplits(streams, series) {
  const time = streams.time || [];
  const dist = streams.distance || [];
  if (dist.length < 2) return null;
  const total = Number(dist[dist.length - 1]) || 0;
  if (total < 50) return null;
  const step = total > 6000 ? 500 : total > 3000 ? 200 : 100;
  const marks = [0];
  let next = step;
  for (let i = 0; i < dist.length; i++) {
    const d = Number(dist[i]);
    while (Number.isFinite(d) && d >= next) { marks.push(Number(time[i] ?? i)); next += step; }
  }
  const splits = [];
  for (let k = 1; k < marks.length; k++) {
    const t0 = marks[k - 1], t1 = marks[k];
    let s = 0, n = 0;
    if (series) series.t.forEach((t, i) => { if (t >= t0 && t < t1) { s += series.hr[i]; n++; } });
    splits.push({ hasta_m: k * step, tiempo_s: Math.round(t1 - t0), fc_media: n ? Math.round(s / n) : null });
  }
  return { cada_metros: step, splits };
}
