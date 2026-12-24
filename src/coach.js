// coach.js — Entrenador IA
// Reloj (Suunto, Garmin…) → intervals.icu  +  Polar Verity Sense (opcional)  →  Claude  →  Telegram
//
// Funciona igual en Cloudflare Workers (src/worker.js) y en Node 20+ (run-node.mjs).
// Solo usa fetch, FormData, Blob y btoa, disponibles en ambos entornos.

import { ESTADO_INICIAL, KEY_PLAN, contextoPlan, esFuerza } from "./plan.js";
import { PLAN_MD } from "./plan-datos.js";

export const MARKER = "🤖 Coach IA";
export const KEY_NOTES = "chat:notas"; // lo que el atleta pide recordar en el chat
export const KEY_ANALYSES = "chat:analisis"; // últimos análisis, para poder comentarlos en el chat

const ICU = "https://intervals.icu/api/v1";
const POLAR = "https://www.polaraccesslink.com/v3";
const ANTHROPIC = "https://api.anthropic.com/v1/messages";

export const ACTIVITY_FIELDS = [
  "id", "name", "type", "start_date_local", "start_date", "moving_time", "elapsed_time",
  "distance", "pool_length", "average_heartrate", "max_heartrate", "icu_training_load",
  "icu_intensity", "trimp", "icu_hr_zone_times", "calories", "total_elevation_gain",
  "average_speed", "icu_rpe", "feel", "description", "device_name",
];

const WELLNESS_FIELDS = [
  "id", "ctl", "atl", "rampRate", "restingHR", "avgSleepingHR", "hrv", "sleepSecs", "sleepScore",
  "readiness", "soreness", "fatigue", "stress", "mood", "motivation", "weight",
];

export const DEFAULT_SYSTEM_PROMPT = `Eres el entrenador personal de un deportista amateur multideporte. Recibes en JSON los datos de la sesión que acaba de terminar, su historial reciente, su estado de forma y su perfil.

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
- El baloncesto y las sesiones de tipo «Solo Verity Sense» se graban con un sensor de pulso, sin reloj: solo hay FC y tiempo. No comentes la falta de distancia, ritmo o GPS.
- Usa el campo calendario para hoy, mañana y los días de la semana. No los calcules por tu cuenta.
- notas_guardadas son cosas que el atleta te ha pedido recordar: tenlas en cuenta.
- Sigue el plan de piernas del final. plan_piernas dice en qué semana, bloque y modo está, sus últimas cargas y el dolor que ha contado. No propongas saltos ni pierna pesada en un día de partido, ni saltos con un dolor de más de 3 sobre 10. Ante un dolor puntual en un tendón o un chasquido con dolor, que pare y lo valore un profesional.
- Si sesion_de_fuerza es true, coméntala según el plan: bloque y semana, y qué progresar la próxima vez. Si cargas_de_esta_sesion es null, no las supongas: pídele en el mismo mensaje qué sesión hizo (A, B o T), pesos, repeticiones y si le molestó algo.
- carga_cardio_polar es la carga que calcula Polar. Va en otra escala que la carga de intervals.icu del historial: no las compares entre sí.`;

// ───────────────────────────── configuración ─────────────────────────────

export function loadConfig(env) {
  const req = (k) => {
    const v = env[k];
    if (v === undefined || v === null || String(v).trim() === "") throw new Error(`Falta la variable ${k}`);
    return String(v).trim();
  };
  const num = (k, d) => {
    const v = env[k];
    if (v === undefined || v === null || String(v).trim() === "") return d;
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };
  return {
    icuKey: req("INTERVALS_API_KEY"),
    athleteId: req("INTERVALS_ATHLETE_ID"),
    anthropicKey: req("ANTHROPIC_API_KEY"),
    model: (env.ANTHROPIC_MODEL || "claude-sonnet-5-5").trim(),
    tgToken: req("TELEGRAM_BOT_TOKEN"),
    tgChat: req("TELEGRAM_CHAT_ID"),
    polarToken: (env.POLAR_ACCESS_TOKEN || "").trim(),
    profile: env.ATHLETE_PROFILE || "",
    publicUrl: (env.PUBLIC_URL || "").trim().replace(/\/$/, ""),
    tz: env.TIMEZONE || "Europe/Madrid",
    hrMax: num("HR_MAX", 0),
    maxAgeH: num("MAX_AGE_HOURS", 48),
    swimWaitH: num("SWIM_WAIT_HOURS", 6),
    polarOnlyDelayH: num("POLAR_ONLY_DELAY_HOURS", 0.25),
    polarOnlyName: (env.POLAR_ONLY_NAME || "Baloncesto").trim(),
    uploadFallbackH: num("UPLOAD_FALLBACK_HOURS", 3),
    maxPerRun: num("MAX_PER_RUN", 2),
    chatMaxPerDay: num("CHAT_MAX_PER_DAY", 30),
    uploadPolarOnly: String(env.UPLOAD_POLAR_ONLY ?? "1") !== "0",
    writeDescription: String(env.WRITE_DESCRIPTION ?? "1") !== "0",
    systemPrompt: env.COACH_SYSTEM_PROMPT || DEFAULT_SYSTEM_PROMPT,
  };
}

// ───────────────────────────── HTTP ─────────────────────────────

const redact = (url) => url.replace(/\/bot[^/]+\//, "/bot***/");

export async function http(url, { method = "GET", headers = {}, body, expect = "json" } = {}) {
  const res = await fetch(url, { method, headers, body });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    const err = new Error(`${method} ${redact(url)} → ${res.status} ${txt.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  if (expect === "buffer") return res.arrayBuffer();
  const text = await res.text();
  if (expect === "text") return text;
  return text ? JSON.parse(text) : null;
}

const icuHeaders = (c) => ({ Authorization: "Basic " + btoa("API_KEY:" + c.icuKey), Accept: "application/json" });
export const icuGet = (c, path) => http(ICU + path, { headers: icuHeaders(c) });
const polarHeaders = (c, accept = "application/json") => ({ Authorization: "Bearer " + c.polarToken, Accept: accept });

// ───────────────────────────── tiempo ─────────────────────────────

export const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

// "miércoles, 23 de diciembre de 2026, 18:41"
export const fechaLarga = (ms, timeZone, hora = true) => new Intl.DateTimeFormat("es-ES", {
  timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric",
  ...(hora ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
}).format(new Date(ms));

export function calendario(now, tz) {
  const dia = (n) => fechaLarga(now + n * 864e5, tz, false);
  return { ahora: fechaLarga(now, tz), hoy: dia(0), manana: dia(1), pasado_manana: dia(2) };
}

function parseIsoDuration(s) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(String(s || ""));
  if (!m) return 0;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}

// Minutos de diferencia entre la hora local de `timeZone` y UTC en un instante dado.
export function zoneOffsetMin(timeZone, utcMs) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - utcMs) / 60000);
}

const hasZone = (s) => /(Z|[+-]\d\d:?\d\d)$/.test(s);

function localToUtc(localIso, timeZone) {
  if (hasZone(localIso)) return Date.parse(localIso);
  const guess = Date.parse(localIso + "Z");
  return guess - zoneOffsetMin(timeZone, guess) * 60000;
}

function activityWindow(a, tz) {
  let start;
  if (a.start_date) start = Date.parse(hasZone(a.start_date) ? a.start_date : a.start_date + "Z");
  else start = localToUtc(a.start_date_local, tz);
  const dur = Number(a.elapsed_time || a.moving_time || 0);
  return { start, end: start + dur * 1000 };
}

function polarWindow(ex) {
  const st = String(ex.start_time || "");
  const start = hasZone(st) ? Date.parse(st) : Date.parse(st + "Z") - (Number(ex.start_time_utc_offset) || 0) * 60000;
  return { start, end: start + parseIsoDuration(ex.duration) * 1000 };
}

// mode "max": solape respecto a la sesión más larga (para emparejar la misma sesión).
// mode "min": respecto a la más corta (más estricto para evitar duplicados al subir).
function overlapRatio(a, b, mode = "max") {
  const o = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const da = a.end - a.start, db = b.end - b.start;
  const ref = mode === "min" ? Math.min(da, db) : Math.max(da, db);
  return o > 0 && ref > 0 ? o / ref : 0;
}

// ───────────────────────────── series de FC ─────────────────────────────

function normStreams(raw) {
  const out = {};
  if (Array.isArray(raw)) {
    for (const s of raw) if (s && s.type) out[s.type] = Array.isArray(s.data) ? s.data : [];
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) out[k] = Array.isArray(v) ? v : (v && v.data) || [];
  }
  return out;
}

function icuHrSeries(streams) {
  const time = streams.time || [];
  const hr = streams.heartrate || [];
  const t = [], v = [];
  for (let i = 0; i < hr.length; i++) {
    const n = Number(hr[i]);
    if (Number.isFinite(n) && n > 25 && n < 240) { t.push(Number(time[i] ?? i)); v.push(n); }
  }
  return v.length ? { t, hr: v } : null;
}

// Serie de FC del Verity Sense con el tiempo expresado en segundos desde el inicio de la actividad.
function polarHrSeries(ex, actStartMs) {
  const s = (ex.samples || []).find((x) => String(x["sample-type"] ?? x.sample_type) === "0");
  if (!s) return null;
  const rate = Number(s["recording-rate"] ?? s.recording_rate) || 1;
  const offset = (polarWindow(ex).start - actStartMs) / 1000;
  const t = [], v = [];
  String(s.data || "").split(",").forEach((raw, i) => {
    const n = Number(raw);
    if (raw !== "" && Number.isFinite(n) && n > 25 && n < 240) { t.push(offset + i * rate); v.push(n); }
  });
  return v.length ? { t, hr: v } : null;
}

function hrStats(series) {
  let sum = 0, max = 0, min = Infinity;
  for (const x of series.hr) { sum += x; if (x > max) max = x; if (x < min) min = x; }
  return { fc_media: Math.round(sum / series.hr.length), fc_max: max, fc_min: min, muestras: series.hr.length };
}

function hrPerBucket(series, durationSec) {
  const bucket = durationSec > 3 * 3600 ? 300 : durationSec > 90 * 60 ? 120 : 60;
  const acc = new Map();
  series.t.forEach((t, i) => {
    if (t < 0) return;
    const k = Math.floor(t / bucket);
    const a = acc.get(k) || [0, 0];
    a[0] += series.hr[i]; a[1]++;
    acc.set(k, a);
  });
  const keys = [...acc.keys()].sort((a, b) => a - b);
  return { cada_segundos: bucket, fc_media: keys.map((k) => Math.round(acc.get(k)[0] / acc.get(k)[1])) };
}

function hrZonesPct(series, hrMax) {
  if (!hrMax) return null;
  const edges = [0.6, 0.7, 0.8, 0.9];
  const counts = [0, 0, 0, 0, 0];
  for (const x of series.hr) {
    const p = x / hrMax;
    let z = 0;
    while (z < edges.length && p >= edges[z]) z++;
    counts[z]++;
  }
  const n = series.hr.length;
  const labels = ["<60%", "60-70%", "70-80%", "80-90%", ">90%"];
  return Object.fromEntries(labels.map((l, i) => [l, Math.round((counts[i] / n) * 100)]));
}

// Splits por distancia (natación): tiempo y FC media cada `step` metros.
function distanceSplits(streams, series) {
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

// ───────────────────────────── utilidades ─────────────────────────────

function pick(o, keys) {
  const r = {};
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== "") r[k] = o[k];
  return r;
}

const isSwim = (a) => /swim/i.test(String(a.type || ""));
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

function chunks(text, size) {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

function prettySport(ex) {
  return String(ex.detailed_sport_info || ex.sport || "Entrenamiento").replace(/_/g, " ").toLowerCase();
}

const isPolarSwim = (ex) => /SWIM/i.test(`${ex.sport || ""} ${ex.detailed_sport_info || ""}`);

// El modo grabación guarda las sesiones como "Otro interior": se suben con el nombre configurado (Baloncesto).
function polarSessionName(c, ex) {
  const raw = String(ex.detailed_sport_info || ex.sport || "").toUpperCase();
  if (raw === "" || raw.includes("BASKET") || raw.startsWith("OTHER")) return c.polarOnlyName;
  return `Verity Sense · ${prettySport(ex)}`;
}

// Presenta una sesión grabada solo con el Verity como si fuera una actividad, para comentarla
// directamente desde Polar sin esperar a que llegue a Suunto o a intervals.icu.
function polarAsActivity(c, ex) {
  return {
    id: `polar:${ex.id}`,
    name: polarSessionName(c, ex),
    type: "Solo Verity Sense",
    start_date_local: String(ex.start_time || "").slice(0, 19),
    elapsed_time: Math.round(parseIsoDuration(ex.duration)),
    average_heartrate: ex.heart_rate?.average,
    max_heartrate: ex.heart_rate?.maximum,
    calories: ex.calories,
    carga_cardio_polar: ex.training_load,
  };
}

// ───────────────────────────── servicios ─────────────────────────────

async function listPolarExercises(c) {
  const r = await http(`${POLAR}/exercises`, { headers: polarHeaders(c) });
  return Array.isArray(r) ? r : [];
}

async function getPolarExerciseWithSamples(c, id) {
  return http(`${POLAR}/exercises/${encodeURIComponent(id)}?samples=true`, { headers: polarHeaders(c) });
}

async function uploadPolarFit(c, ex, name) {
  const buf = await http(`${POLAR}/exercises/${encodeURIComponent(ex.id)}/fit`, { headers: polarHeaders(c, "*/*"), expect: "buffer" });
  const fd = new FormData();
  fd.append("file", new Blob([buf], { type: "application/octet-stream" }), `verity_${ex.id}.fit`);
  const headers = icuHeaders(c);
  return http(`${ICU}/athlete/${c.athleteId}/activities?name=${encodeURIComponent(name)}`, { method: "POST", headers, body: fd });
}

export async function getWellness(c, now) {
  try {
    const rows = await icuGet(c, `/athlete/${c.athleteId}/wellness?oldest=${isoDate(now - 7 * 864e5)}&newest=${isoDate(now)}`);
    return (rows || []).map((r) => {
      const w = pick(r, WELLNESS_FIELDS);
      // Un reposo mayor que la FC media durmiendo no es una medición: suele ser un valor puesto a mano.
      if (w.restingHR > w.avgSleepingHR) delete w.restingHR;
      if (typeof w.ctl === "number" && typeof w.atl === "number") w.forma_tsb = Math.round(w.ctl - w.atl);
      if (typeof w.ctl === "number") w.ctl = Math.round(w.ctl);
      if (typeof w.atl === "number") w.atl = Math.round(w.atl);
      return w;
    });
  } catch {
    return [];
  }
}

async function getStreams(c, id) {
  try {
    return normStreams(await icuGet(c, `/activity/${id}/streams.json?types=time,heartrate,distance`));
  } catch {
    return {};
  }
}

export async function callClaude(c, body) {
  return http(ANTHROPIC, {
    method: "POST",
    headers: { "x-api-key": c.anthropicKey, "anthropic-version": "2026-10-21", "content-type": "application/json" },
    body: JSON.stringify({ model: c.model, ...body }),
  });
}

async function askClaude(c, payload) {
  const r = await callClaude(c, {
    // El modelo razona antes de responder y ese razonamiento cuenta en max_tokens: hay que dejar margen.
    max_tokens: 8000,
    output_config: { effort: "medium" },
    system: `${c.systemPrompt}\n\nPLAN DE PIERNAS\n\n${PLAN_MD}`,
    messages: [{
      role: "user",
      content: "Datos de la sesión que acabo de terminar (JSON). Dame tu feedback como entrenador.\n\n" + JSON.stringify(payload),
    }],
  });
  const text = (r.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  if (!text) throw new Error(`Claude no devolvió texto (stop_reason: ${r.stop_reason})`);
  return text;
}

export async function sendTelegram(c, text) {
  // Se envía como texto plano: fuera las negritas de markdown
  for (const part of chunks(text.replace(/\*\*(.+?)\*\*/g, "$1"), 3900)) {
    await http(`https://api.telegram.org/bot${c.tgToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: c.tgChat, text: part, disable_web_page_preview: true }),
    });
  }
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
      const full = await getPolarExerciseWithSamples(c, polarMatch.id);
      polarSeries = polarHrSeries(full, win.start);
    } catch (e) {
      if (solo) throw e; // sin la FC no hay nada que comentar: se reintenta en la siguiente pasada
      polarSeries = null;
    }
  }

  // Preferimos la FC del Verity Sense cuando existe (en natación, la de muñeca no es fiable).
  const series = polarSeries || icuSeries;
  const fuente = polarSeries
    ? isSwim(act)
      ? "Polar Verity Sense en las gafas (grabación interna, alineada con los largos del reloj)"
      : "Polar Verity Sense (grabación interna, sin reloj)"
    : icuSeries
      ? "Registrada en la actividad (reloj o archivo del Verity)"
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
  const splits = isSwim(act) ? distanceSplits(streams, series) : null;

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
 * @param {object} opts { store?: {get(id), add(id)}, dryRun?: boolean, forceId?: string, log?: fn }
 *   store.getJson/putJson (opcionales): notas y análisis compartidos con el chat.
 *   store.get devuelve la fecha ISO en que se apuntó el id, o null si no está.
 */
export async function runCoach(env, opts = {}) {
  const log = opts.log || ((...a) => console.log(...a));
  const c = loadConfig(env);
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
      polar = (await listPolarExercises(c)).map((ex) => ({ ex, win: polarWindow(ex) })).filter((p) => Number.isFinite(p.win.start));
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

  // 1) Sesiones grabadas solo con el Verity Sense (baloncesto, sin reloj).
  //    - Se comentan directamente con los datos de Polar, sin esperar a que lleguen a otro sitio.
  //    - Health Sync las lleva a Suunto. Si de ahí (o por otra vía) aparece una copia en intervals.icu,
  //      no se hace nada más. Si a las UPLOAD_FALLBACK_HOURS no hay copia, la sube el entrenador,
  //      para que la carga de intervals.icu incluya siempre el baloncesto.
  //    - Sin registro (store: GitHub Actions, pruebas con Node) no se puede recordar qué se ha comentado:
  //      se suben a intervals.icu y se comentan en la pasada siguiente.
  //    La natación del Verity no entra aquí: su FC se añade a la natación del Suunto.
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
        if (ageH <= c.maxAgeH) solo.push({ a: polarAsActivity(c, p.ex), win: p.win, polarEx: p.ex });
        continue;
      }
      if (!c.uploadPolarOnly) continue;
      const toca = opts.store ? (now - Date.parse(comentada)) / 3600e3 >= c.uploadFallbackH : ageH <= c.maxAgeH;
      if (!toca || (opts.store && (await opts.store.get(`subida:${p.ex.id}`)))) continue;
      const name = polarSessionName(c, p.ex);
      if (opts.dryRun) { result.subidas_polar.push({ id: p.ex.id, nombre: name, dry_run: true }); continue; }
      try {
        await uploadPolarFit(c, p.ex, name);
        if (opts.store) await opts.store.add(`subida:${p.ex.id}`);
        result.subidas_polar.push({ id: p.ex.id, nombre: name });
        log(`Subida a intervals.icu la sesión del Verity ${p.ex.id} (${name})`);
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

  let wellness = null;
  let done = 0;
  for (const item of pending) {
    if (done >= c.maxPerRun) break;
    const { a, win } = item;
    // Una copia de una sesión ya comentada (p. ej. el baloncesto que vuelve a entrar en
    // intervals.icu desde Suunto) no recibe un segundo feedback.
    if (!item.forced && doneWins.some((w) => overlapRatio(w, win) >= 0.8)) continue;
    try {
      const match = item.polarEx || (c.polarToken ? matchPolar(win) : null);
      const ageH = (now - win.end) / 3600e3;
      if (!item.forced && isSwim(a) && c.polarToken && !match && ageH < c.swimWaitH) {
        result.esperando.push({ id: a.id, nombre: a.name, motivo: "esperando la sesión del Verity Sense" });
        continue;
      }
      if (wellness === null) wellness = await getWellness(c, now);
      const hist = history.filter((h) => h.fecha !== String(a.start_date_local || "").slice(0, 16));
      const payload = await buildPayload(c, a, win, match, hist, wellness, !!item.polarEx);
      payload.calendario = calendario(now, c.tz);
      if (opts.store?.getJson) payload.notas_guardadas = (await opts.store.getJson(KEY_NOTES)) || undefined;
      const plan = { ...ESTADO_INICIAL, ...((await opts.store?.getJson?.(KEY_PLAN)) || {}) };
      const hoy = new Date(now + zoneOffsetMin(c.tz, now) * 60000).toISOString().slice(0, 10);
      payload.plan_piernas = contextoPlan(plan, hoy);
      if (esFuerza(a)) {
        const dia = String(a.start_date_local || "").slice(0, 10);
        const cargas = Object.entries(plan.cargas).filter(([, x]) => x.fecha === dia);
        payload.sesion_de_fuerza = true;
        payload.cargas_de_esta_sesion = cargas.length ? Object.fromEntries(cargas) : null;
      }
      const feedback = await askClaude(c, payload);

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
  parseIsoDuration, zoneOffsetMin, localToUtc, activityWindow, polarWindow, overlapRatio,
  normStreams, icuHrSeries, polarHrSeries, hrStats, hrPerBucket, hrZonesPct, distanceSplits,
  isPolarSwim, polarSessionName,
};
