// servicios.js — Llamadas a intervals.icu, Claude y Telegram. Solo usa fetch: funciona en Cloudflare y en Node.
import { isoDate } from "./fechas.js";

export const ICU = "https://intervals.icu/api/v1";
const ANTHROPIC = "https://api.anthropic.com/v1/messages";

const WELLNESS_FIELDS = [
  "id", "ctl", "atl", "rampRate", "restingHR", "avgSleepingHR", "hrv", "sleepSecs", "sleepScore",
  "readiness", "soreness", "fatigue", "stress", "mood", "motivation", "weight",
];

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

export const icuHeaders = (c) => ({ Authorization: "Basic " + btoa("API_KEY:" + c.icuKey), Accept: "application/json" });
export const icuGet = (c, path) => http(ICU + path, { headers: icuHeaders(c) });

export function pick(o, keys) {
  const r = {};
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== "") r[k] = o[k];
  return r;
}

function chunks(text, size) {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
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

export async function callClaude(c, body) {
  return http(ANTHROPIC, {
    method: "POST",
    headers: { "x-api-key": c.anthropicKey, "anthropic-version": "2026-10-21", "content-type": "application/json" },
    body: JSON.stringify({ model: c.model, ...body }),
  });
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
