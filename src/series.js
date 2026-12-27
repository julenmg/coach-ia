// series.js — Ventanas horarias de las sesiones y series de pulso.
import { zoneOffsetMin } from "./fechas.js";

export function parseIsoDuration(s) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(String(s || ""));
  if (!m) return 0;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}

export const hasZone = (s) => /(Z|[+-]\d\d:?\d\d)$/.test(s);

export function localToUtc(localIso, timeZone) {
  if (hasZone(localIso)) return Date.parse(localIso);
  const guess = Date.parse(localIso + "Z");
  return guess - zoneOffsetMin(timeZone, guess) * 60000;
}

export function activityWindow(a, tz) {
  let start;
  if (a.start_date) start = Date.parse(hasZone(a.start_date) ? a.start_date : a.start_date + "Z");
  else start = localToUtc(a.start_date_local, tz);
  const dur = Number(a.elapsed_time || a.moving_time || 0);
  return { start, end: start + dur * 1000 };
}

// mode "max": solape respecto a la sesión más larga (para emparejar la misma sesión).
// mode "min": respecto a la más corta (más estricto para evitar duplicados al subir).
export function overlapRatio(a, b, mode = "max") {
  const o = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const da = a.end - a.start, db = b.end - b.start;
  const ref = mode === "min" ? Math.min(da, db) : Math.max(da, db);
  return o > 0 && ref > 0 ? o / ref : 0;
}

// ───────────────────────────── series de FC ─────────────────────────────

export function normStreams(raw) {
  const out = {};
  if (Array.isArray(raw)) {
    for (const s of raw) if (s && s.type) out[s.type] = Array.isArray(s.data) ? s.data : [];
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) out[k] = Array.isArray(v) ? v : (v && v.data) || [];
  }
  return out;
}

export function icuHrSeries(streams) {
  const time = streams.time || [];
  const hr = streams.heartrate || [];
  const t = [], v = [];
  for (let i = 0; i < hr.length; i++) {
    const n = Number(hr[i]);
    if (Number.isFinite(n) && n > 25 && n < 240) { t.push(Number(time[i] ?? i)); v.push(n); }
  }
  return v.length ? { t, hr: v } : null;
}

export function hrStats(series) {
  let sum = 0, max = 0, min = Infinity;
  for (const x of series.hr) { sum += x; if (x > max) max = x; if (x < min) min = x; }
  return { fc_media: Math.round(sum / series.hr.length), fc_max: max, fc_min: min, muestras: series.hr.length };
}

export function hrPerBucket(series, durationSec) {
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

export function hrZonesPct(series, hrMax) {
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
