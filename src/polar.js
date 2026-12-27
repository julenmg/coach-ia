// polar.js — Polar AccessLink (opcional): sesiones grabadas con un sensor Polar sin reloj (Verity Sense, H10…).
// Es la única marca con código propio. Los demás relojes y sensores llegan por intervals.icu. Sin permiso de Polar no se usa nada de aquí.
import { hasZone, parseIsoDuration } from "./series.js";
import { ICU, http, icuHeaders } from "./servicios.js";

const POLAR = "https://www.polaraccesslink.com/v3";
const polarHeaders = (c, accept = "application/json") => ({ Authorization: "Bearer " + c.polarToken, Accept: accept });

export function polarWindow(ex) {
  const st = String(ex.start_time || "");
  const start = hasZone(st) ? Date.parse(st) : Date.parse(st + "Z") - (Number(ex.start_time_utc_offset) || 0) * 60000;
  return { start, end: start + parseIsoDuration(ex.duration) * 1000 };
}

// Serie de FC del sensor con el tiempo expresado en segundos desde el inicio de la actividad.
export function polarHrSeries(ex, actStartMs) {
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

export function prettySport(ex) {
  return String(ex.detailed_sport_info || ex.sport || "Entrenamiento").replace(/_/g, " ").toLowerCase();
}

// El modo grabación guarda las sesiones como "Otro interior": se suben con el nombre configurado (Baloncesto).
export function polarSessionName(c, ex) {
  const raw = String(ex.detailed_sport_info || ex.sport || "").toUpperCase();
  if (c.modulos.baloncesto && (raw === "" || raw.includes("BASKET") || raw.startsWith("OTHER"))) return c.polarOnlyName;
  return `Sensor de pulso · ${prettySport(ex)}`;
}

// Presenta una sesión grabada solo con el sensor como si fuera una actividad, para comentarla
// directamente desde Polar sin esperar a que llegue a intervals.icu.
export function polarAsActivity(c, ex) {
  return {
    id: `polar:${ex.id}`,
    name: polarSessionName(c, ex),
    type: "Solo sensor de pulso",
    start_date_local: String(ex.start_time || "").slice(0, 19),
    elapsed_time: Math.round(parseIsoDuration(ex.duration)),
    average_heartrate: ex.heart_rate?.average,
    max_heartrate: ex.heart_rate?.maximum,
    calories: ex.calories,
    carga_cardio_polar: ex.training_load,
  };
}

export async function listPolarExercises(c) {
  const r = await http(`${POLAR}/exercises`, { headers: polarHeaders(c) });
  return Array.isArray(r) ? r : [];
}

export async function getPolarExerciseWithSamples(c, id) {
  return http(`${POLAR}/exercises/${encodeURIComponent(id)}?samples=true`, { headers: polarHeaders(c) });
}

export async function uploadPolarFit(c, ex, name) {
  const buf = await http(`${POLAR}/exercises/${encodeURIComponent(ex.id)}/fit`, { headers: polarHeaders(c, "*/*"), expect: "buffer" });
  const fd = new FormData();
  fd.append("file", new Blob([buf], { type: "application/octet-stream" }), `sensor_${ex.id}.fit`);
  const headers = icuHeaders(c);
  return http(`${ICU}/athlete/${c.athleteId}/activities?name=${encodeURIComponent(name)}`, { method: "POST", headers, body: fd });
}

// ───────────── permiso ─────────────
export const polarAuthUrl = (id, vuelta, state) =>
  `https://flow.polar.com/oauth2/authorization?${new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: vuelta, state })}`;

/** Cambia el código por el token y da de alta al usuario. Los errores se pueden enseñar: no llevan claves. */
export async function polarAlta(id, secreto, vuelta, code) {
  const r = await fetch("https://polarremote.com/v2/oauth2/token", {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${id}:${secreto}`), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json;charset=UTF-8" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: vuelta }),
  });
  const t = await r.json().catch(() => ({}));
  if (!r.ok || !t.access_token) throw new Error(`Polar no ha dado el permiso (${r.status}). Revisa el client ID y el secret y vuelve a empezar: el código solo vale una vez.`);
  const alta = await fetch(`${POLAR}/users`, {
    method: "POST",
    headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ "member-id": `coach-ia-${t.x_user_id}` }),
  });
  if (alta.status === 403) throw new Error("Polar responde 403: acepta los consentimientos obligatorios en account.polar.com y repite.");
  if (!alta.ok && alta.status !== 409) throw new Error(`Polar no ha podido darte de alta (${alta.status}). Prueba otra vez en un rato.`); // 409 = ya lo estaba
  return { token: t.access_token, caduca: t.expires_in > 0 ? Date.now() + t.expires_in * 1000 : null };
}
