// coach.js — Entrenador IA
// Reloj o sensor (Garmin, Suunto, COROS, Huawei…) → intervals.icu  +  sensor Polar sin reloj (opcional)  →  Claude  →  Telegram
//
// Funciona igual en Cloudflare Workers (src/worker.js) y en Node 20+ (run-node.mjs).
// Solo usa fetch, FormData, Blob y btoa, disponibles en ambos entornos.

import { leeConfig, KEY_PLAN_TEXTO } from "./config.js";
import { modulo as baloncesto } from "./deportes/baloncesto.js";
import { distanceSplits, esperaSensor, isPolarSwim, isSwim } from "./deportes/natacion.js";
import { leePlan } from "./estado.js";
import { contextoPlan, esFuerza, modulo as piernas } from "./extras/piernas.js";
import { ahoraLocal, calendario, isoDate, zoneOffsetMin } from "./fechas.js";
import { PLAN_MD } from "./plan-datos.js";
import * as P from "./polar.js";
import { activityWindow, hrPerBucket, hrStats, hrZonesPct, icuHrSeries, localToUtc, normStreams, overlapRatio, parseIsoDuration } from "./series.js";
import { ICU, callClaude, getWellness, http, icuGet, icuHeaders, pick, sendTelegram } from "./servicios.js";

export const MARKER = "🤖 Coach IA";
export const KEY_NOTES = "chat:notas"; // lo que el atleta pide recordar en el chat
export const KEY_ANALYSES = "chat:analisis"; // últimos análisis, para poder comentarlos en el chat

export const ACTIVITY_FIELDS = [
  "id", "name", "type", "start_date_local", "start_date", "moving_time", "elapsed_time",
  "distance", "pool_length", "average_heartrate", "max_heartrate", "icu_training_load",
  "icu_intensity", "trimp", "icu_hr_zone_times", "calories", "total_elevation_gain",
  "average_speed", "icu_rpe", "feel", "description", "device_name",
];

/** Instrucciones para el análisis, con las reglas de los módulos encendidos. */
export const promptAnalisis = (c) => [`Eres el entrenador personal de un deportista amateur multideporte. Recibes en JSON los datos de la sesión que acaba de terminar, su historial reciente, su estado de forma y su perfil.

Escribe en español, con tono directo y cercano, como un entrenador que conoce al atleta. Máximo unas 220 palabras. Texto plano apto para Telegram: sin tablas ni markdown complejo; puedes usar algún emoji.

Estructura:
1. Veredicto (1–2 frases): qué tipo de sesión ha sido y cómo encaja en su semana.
2. Lo destacable: 2–3 puntos concretos con números de los datos (FC, zonas, ritmo o splits, carga).
3. A vigilar: 1–2 puntos (fatiga acumulada, subida brusca de carga, deriva cardiaca, sueño o HRV si hay datos).
4. Próximas 24–48 h: una recomendación accionable (recuperación, tipo de sesión, intensidad).

Reglas:
- Usa solo los datos proporcionados. Si falta algo importante (por ejemplo la FC), dilo en una línea y no lo inventes.
- Los sensores ópticos pueden dar artefactos (picos aislados, FC anormalmente baja en el agua). Si algo parece un artefacto, señálalo en vez de interpretarlo.
- No hagas diagnósticos médicos. Si ves algo preocupante, sugiere consultarlo con un profesional.
- Ten en cuenta su perfil y objetivos (campo perfil_atleta) y el calendario semanal que describa.
- Si hay fc_max o zonas en los datos, úsalas; si no, sé prudente con las zonas.
- Algunas sesiones se graban sin reloj o bajo techo y solo traen FC y tiempo, como las de tipo «Solo sensor de pulso». No comentes la falta de distancia, ritmo o GPS.`,
  ...(c.modulos.baloncesto ? baloncesto.analisis : []),
  `- Usa el campo calendario para hoy, mañana y los días de la semana. No los calcules por tu cuenta.
- notas_guardadas son cosas que el atleta te ha pedido recordar: tenlas en cuenta.`,
  ...(c.modulos.piernas ? piernas.analisis : []),
  ...(c.polarToken || c.modulos.baloncesto ? [`- carga_cardio_polar es la carga que calcula Polar. Va en otra escala que la carga de intervals.icu del historial: no las compares entre sí.`] : []),
].join("\n");

const isProcessedText = (a) => String(a.description || "").includes(MARKER);

function emojiFor(a) {
  const t = `${a.type || ""} ${a.name || ""}`.toLowerCase();
  if (t.includes("basket") || t.includes("balonc")) return "🏀";
  if (t.includes("swim")) return "🏊";
  if (t.includes("run")) return "🏃";
  if (t.includes("ride") || t.includes("cycl")) return "🚴";
  if (t.includes("walk") || t.includes("hike")) return "🥾";
  if (t.includes("weight") || t.includes("strength")) return "🏋️";
  return "💪";
}

// ───────────────────────────── servicios ─────────────────────────────

async function getStreams(c, id) {
  try {
    return normStreams(await icuGet(c, `/activity/${id}/streams.json?types=time,heartrate,distance`));
  } catch {
    return {};
  }
}

/** El texto del plan de piernas: el tuyo, si está en el KV, o el común. Vacío si el módulo está apagado. */
export async function textoPlan(c, store) {
  if (!c.modulos.piernas) return "";
  return `\n\nPLAN DE PIERNAS\n\n${(await store?.getJson?.(KEY_PLAN_TEXTO)) || PLAN_MD}`;
}

async function askClaude(c, payload, plan) {
  const r = await callClaude(c, {
    // El modelo razona antes de responder y ese razonamiento cuenta en max_tokens: hay que dejar margen.
    max_tokens: 8000,
    output_config: { effort: "medium" },
    system: (c.systemPrompt || promptAnalisis(c)) + plan,
    messages: [{
      role: "user",
      content: "Datos de la sesión que acabo de terminar (JSON). Dame tu feedback como entrenador.\n\n" + JSON.stringify(payload),
    }],
  });
  const text = (r.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  if (!text) throw new Error(`Claude no devolvió texto (stop_reason: ${r.stop_reason})`);
  return text;
}

async function writeDescription(c, act, feedback) {
  const prev = String(act.description || "").trim();
  const description = (prev ? prev + "\n\n" : "") + `${MARKER}\n${feedback}`;
  await http(`${ICU}/activity/${act.id}`, {
    method: "PUT",
    headers: { ...icuHeaders(c), "content-type": "application/json" },
    body: JSON.stringify({ description }),
  });
}

// ───────────────────────────── análisis de una sesión ─────────────────────────────

async function buildPayload(c, act, win, polarMatch, history, wellness, solo = false) {
  const durationSec = Math.round((win.end - win.start) / 1000);
  const streams = solo ? {} : await getStreams(c, act.id);
  const icuSeries = icuHrSeries(streams);

  let polarSeries = null;
  if (polarMatch) {
    try {
      const full = await P.getPolarExerciseWithSamples(c, polarMatch.id);
      polarSeries = P.polarHrSeries(full, win.start);
    } catch (e) {
      if (solo) throw e; // sin la FC no hay nada que comentar: se reintenta en la siguiente pasada
      polarSeries = null;
    }
  }

  // Preferimos la FC del sensor cuando existe (en natación, la de muñeca no es fiable).
  const series = polarSeries || icuSeries;
  const fuente = polarSeries
    ? isSwim(act)
      ? "Sensor de pulso (grabado aparte y alineado con los largos del reloj)"
      : "Sensor de pulso (grabado aparte, sin reloj)"
    : icuSeries
      ? "Registrada en la actividad (reloj o sensor conectado a él)"
      : "Sin datos de FC";

  const fc = series
    ? {
        fuente,
        ...hrStats(series),
        por_tramos: hrPerBucket(series, durationSec),
        ...(hrZonesPct(series, c.hrMax) ? { pct_tiempo_por_zona_fcmax: hrZonesPct(series, c.hrMax) } : {}),
      }
    : { fuente };

  const sesion = pick(act, [...ACTIVITY_FIELDS, "carga_cardio_polar"]);
  delete sesion.description; // se pasa aparte como notas
  const splits = c.modulos.natacion && isSwim(act) ? distanceSplits(streams, series) : null;

  return {
    perfil_atleta: c.profile || undefined,
    fc_max_configurada: c.hrMax || undefined,
    sesion,
    notas_del_atleta: act.description ? String(act.description).slice(0, 800) : undefined,
    frecuencia_cardiaca: fc,
    splits_natacion: splits || undefined,
    ultimas_2_semanas: history,
    bienestar_ultimos_7_dias: wellness,
  };
}

export const historyRow = (a) => ({
  fecha: String(a.start_date_local || "").slice(0, 16),
  tipo: a.type,
  nombre: a.name,
  duracion_min: Math.round((a.moving_time || a.elapsed_time || 0) / 60),
  distancia_km: a.distance ? Math.round(a.distance / 10) / 100 : undefined,
  carga: a.icu_training_load ?? undefined,
  fc_media: a.average_heartrate ?? undefined,
});

// Guarda los 3 últimos análisis con sus datos, para poder preguntar por ellos en el chat.
async function saveAnalysis(store, a, payload, feedback) {
  const prev = (await store.getJson(KEY_ANALYSES)) || [];
  const { sesion, frecuencia_cardiaca, splits_natacion } = payload;
  await store.putJson(KEY_ANALYSES, [...prev.filter((x) => x.id !== a.id), {
    id: a.id, fecha: String(a.start_date_local || "").slice(0, 16), nombre: a.name, analisis: feedback,
    datos: { sesion, frecuencia_cardiaca, splits_natacion },
  }].slice(-3));
}

// ───────────────────────────── ciclo principal ─────────────────────────────

/**
 * Revisa actividades nuevas y envía feedback.
 * @param {object} env  variables (env de Cloudflare o process.env)
 * @param {object} opts { store?: {get(id), add(id)}, ajustes?: object, dryRun?: boolean, forceId?: string, log?: fn }
 *   store.getJson/putJson (opcionales): notas y análisis compartidos con el chat.
 *   ajustes (opcional): los de config.js, si no se leen del store.
 *   store.get devuelve la fecha ISO en que se apuntó el id, o null si no está.
 */
export async function runCoach(env, opts = {}) {
  const log = opts.log || ((...a) => console.log(...a));
  const c = await leeConfig(env, opts.store, opts.ajustes);
  const now = Date.now();
  const result = { revisadas: 0, procesadas: [], esperando: [], subidas_polar: [], errores: [] };

  const fields = ACTIVITY_FIELDS.join(",");
  const activities = (await icuGet(
    c,
    `/athlete/${c.athleteId}/activities?oldest=${isoDate(now - 14 * 864e5)}&newest=${isoDate(now + 864e5)}&fields=${fields}`,
  )) || [];
  const withWin = activities
    .filter((a) => a && a.id && (a.start_date || a.start_date_local))
    .map((a) => ({ a, win: activityWindow(a, c.tz) }))
    .sort((x, y) => x.win.start - y.win.start);
  result.revisadas = withWin.length;

  // Sesiones del Polar (solo la lista, sin muestras: barato en CPU).
  let polar = [];
  if (c.polarToken) {
    try {
      polar = (await P.listPolarExercises(c)).map((ex) => ({ ex, win: P.polarWindow(ex) })).filter((p) => Number.isFinite(p.win.start));
    } catch (e) {
      result.errores.push(`Polar: ${e.message}`);
    }
  }
  const matchPolar = (win) => {
    let best = null, bestR = 0;
    for (const p of polar) {
      const r = overlapRatio(win, p.win);
      if (r > bestR) { bestR = r; best = p; }
    }
    return bestR >= 0.5 ? best.ex : null;
  };

  // 1) Sesiones grabadas solo con un sensor Polar, sin reloj (baloncesto…).
  //    - Se comentan directamente con los datos de Polar, sin esperar a que lleguen a otro sitio.
  //    - Si por otra vía (p. ej. Health Sync) aparece una copia en intervals.icu,
  //      no se hace nada más. Si a las UPLOAD_FALLBACK_HOURS no hay copia, la sube el entrenador,
  //      para que la carga de intervals.icu las incluya siempre.
  //    - Sin registro (store: GitHub Actions, pruebas con Node) no se puede recordar qué se ha comentado:
  //      se suben a intervals.icu y se comentan en la pasada siguiente.
  //    La natación del sensor no entra aquí: su FC se añade a la natación del reloj.
  const doneWins = []; // ventanas horarias que ya tienen feedback
  const solo = [];
  if (c.polarToken && !opts.forceId) {
    for (const p of polar) {
      if (isPolarSwim(p.ex)) continue;
      const ageH = (now - p.win.end) / 3600e3;
      if (ageH < c.polarOnlyDelayH || ageH > 7 * 24) continue; // pequeño margen por si también grabó el reloj
      const key = `polar:${p.ex.id}`;
      const comentada = opts.store ? await opts.store.get(key) : null;
      if (comentada) doneWins.push(p.win);
      if (withWin.some(({ win }) => overlapRatio(win, p.win, "min") >= 0.2)) continue; // ya está en intervals.icu

      if (opts.store && !comentada) {
        if (ageH <= c.maxAgeH) solo.push({ a: P.polarAsActivity(c, p.ex), win: p.win, polarEx: p.ex });
        continue;
      }
      if (!c.uploadPolarOnly) continue;
      const toca = opts.store ? (now - Date.parse(comentada)) / 3600e3 >= c.uploadFallbackH : ageH <= c.maxAgeH;
      if (!toca || (opts.store && (await opts.store.get(`subida:${p.ex.id}`)))) continue;
      const name = P.polarSessionName(c, p.ex);
      if (opts.dryRun) { result.subidas_polar.push({ id: p.ex.id, nombre: name, dry_run: true }); continue; }
      try {
        await P.uploadPolarFit(c, p.ex, name);
        if (opts.store) await opts.store.add(`subida:${p.ex.id}`);
        result.subidas_polar.push({ id: p.ex.id, nombre: name });
        log(`Subida a intervals.icu la sesión del sensor ${p.ex.id} (${name})`);
      } catch (e) {
        result.errores.push(`Subida Polar ${p.ex.id}: ${e.message}`);
      }
    }
  }

  // 2) Elegir qué actividades necesitan feedback.
  let pending;
  if (opts.forceId) {
    const a = withWin.find((x) => x.a.id === opts.forceId)?.a || (await icuGet(c, `/activity/${opts.forceId}`));
    pending = [{ a, win: activityWindow(a, c.tz), forced: true }];
  } else {
    // Ya comentadas: por la marca en la descripción o por el registro (KV).
    pending = [...solo];
    for (const item of withWin) {
      const ageH = (now - item.win.end) / 3600e3;
      const done = isProcessedText(item.a) || (opts.store && (await opts.store.get(item.a.id)));
      if (done) doneWins.push(item.win);
      else if (ageH <= c.maxAgeH && ageH >= 0) pending.push(item);
    }
  }

  const history = withWin.slice(-25).map(({ a }) => historyRow(a));

  let wellness = null, planMd = null;
  let done = 0;
  for (const item of pending) {
    if (done >= c.maxPerRun) break;
    const { a, win } = item;
    // Una copia de una sesión ya comentada (p. ej. el baloncesto que vuelve a entrar en
    // intervals.icu por otra vía) no recibe un segundo feedback.
    if (!item.forced && doneWins.some((w) => overlapRatio(w, win) >= 0.8)) continue;
    try {
      const match = item.polarEx || (c.polarToken ? matchPolar(win) : null);
      const ageH = (now - win.end) / 3600e3;
      if (!item.forced && esperaSensor(c, a, match, ageH)) {
        result.esperando.push({ id: a.id, nombre: a.name, motivo: "esperando la sesión del sensor" });
        continue;
      }
      if (wellness === null) wellness = await getWellness(c, now);
      const hist = history.filter((h) => h.fecha !== String(a.start_date_local || "").slice(0, 16));
      const payload = await buildPayload(c, a, win, match, hist, wellness, !!item.polarEx);
      payload.calendario = calendario(now, c.tz);
      if (opts.store?.getJson) payload.notas_guardadas = (await opts.store.getJson(KEY_NOTES)) || undefined;
      if (c.modulos.piernas) {
        const plan = await leePlan(opts.store, c.aj);
        payload.plan_piernas = contextoPlan(plan, ahoraLocal(now, c.tz).hoy, c.aj);
        if (esFuerza(a)) {
          const dia = String(a.start_date_local || "").slice(0, 10);
          const cargas = Object.entries(plan.cargas).filter(([, x]) => x.fecha === dia);
          payload.sesion_de_fuerza = true;
          payload.cargas_de_esta_sesion = cargas.length ? Object.fromEntries(cargas) : null;
        }
      }
      planMd ??= await textoPlan(c, opts.store);
      const feedback = await askClaude(c, payload, planMd);

      const header = `${emojiFor(a)} ${a.name || a.type} · ${String(a.start_date_local || "").slice(0, 16).replace("T", " ")}`;
      const link = item.polarEx ? "" : `\n\nhttps://intervals.icu/activities/${a.id}`;
      const message = `${header}\n\n${feedback}${link}`;

      if (opts.dryRun) {
        result.procesadas.push({ id: a.id, nombre: a.name, dry_run: true, polar: !!match, mensaje: message, datos: payload });
      } else {
        // Primero Telegram: si falla, no se marca nada y se reintenta en la siguiente pasada.
        await sendTelegram(c, message);
        if (c.writeDescription && !item.polarEx) {
          try { await writeDescription(c, a, feedback); } catch (e) { result.errores.push(`Descripción ${a.id}: ${e.message}`); }
        }
        if (opts.store) await opts.store.add(a.id);
        if (opts.store?.putJson) {
          try { await saveAnalysis(opts.store, a, payload, feedback); } catch (e) { result.errores.push(`Guardar análisis ${a.id}: ${e.message}`); }
        }
        result.procesadas.push({ id: a.id, nombre: a.name, polar: !!match });
        log(`Feedback enviado para ${a.id} (${a.name})`);
      }
      doneWins.push(win);
      done++;
    } catch (e) {
      result.errores.push(`${a.id}: ${e.message}`);
    }
  }
  return result;
}

// Exportado para pruebas.
export const _internals = {
  parseIsoDuration, zoneOffsetMin, localToUtc, activityWindow, polarWindow: P.polarWindow, overlapRatio,
  normStreams, icuHrSeries, polarHrSeries: P.polarHrSeries, hrStats, hrPerBucket, hrZonesPct, distanceSplits,
  isPolarSwim, polarSessionName: P.polarSessionName,
};
