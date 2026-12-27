// Mundo simulado para las pruebas de regresión: reloj fijo, KV, cola y todos los servicios. Solo usa la puerta de
// entrada del Worker (cron, /run y /telegram), así que sirve para cualquier versión del código.
import { fileURLToPath, pathToFileURL } from "node:url";
import { leeAjustes } from "../ajustes.mjs";

export const RAIZ = process.argv.find((a) => a.startsWith("--raiz="))?.slice(7) || fileURLToPath(new URL("../", import.meta.url));
const src = (f) => import(new URL(`src/${f}`, pathToFileURL(RAIZ.replace(/\/?$/, "/"))).href);
export const { default: worker, Buzon } = await src("worker.js");
export const { webhookSecret } = await src("chat.js");
export const AJUSTES = leeAjustes(true); // los de ejemplo: baloncesto lunes, jueves y sábado; en "pueblo" hay monte

const Real = Date, H = 3600e3;
let T = Real.now();
globalThis.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(T); } static now() { return T; } };
export const iso = (t) => new Real(t).toISOString();
export const dia = (n = 0) => iso(T + n * 24 * H).slice(0, 10);
export const registro = [];
export const di = console.log;
console.log = (...a) => void registro.push(a.join(" ")); console.error = console.log;

export const texto = (t) => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
export const usa = (...l) => ({ stop_reason: "tool_use", content: l.map(([name, input], i) => ({ type: "tool_use", id: `u${i}`, name, input: input || {} })) });

/**
 * @param x { cuando, env, kv, acts, polar, streams, cielo, wellness, claude }
 *   acts y polar: `hace` son las horas que hace que empezaron. claude: respuestas en orden; si se acaban, "Texto".
 */
export function mundo(x) {
  T = Real.parse(x.cuando);
  registro.length = 0;
  const kv = new Map(Object.entries({ config: AJUSTES, ...x.kv }).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])), ttl = {};
  const w = { kv, ttl, salidas: [], claude: [...(x.claude || [])], caidos: new Set(), acts: [], polar: [] };
  w.pon = (a) => { const { hace, ...r } = a, t = T - hace * H; w.acts.push({ start_date: iso(t), start_date_local: iso(t + H).slice(0, 19), moving_time: 3600, elapsed_time: 3600, ...r }); };
  (x.acts || []).forEach(w.pon);
  w.polar = (x.polar || []).map(({ hace, ...e }) => ({ start_time: iso(T - hace * H + H).slice(0, 19), start_time_utc_offset: 60, duration: "PT1H", heart_rate: { average: 150, maximum: 180 }, training_load: 90.5, calories: 700, ...e }));
  const env = w.env = {
    INTERVALS_API_KEY: "clave-icu", INTERVALS_ATHLETE_ID: "i1", ANTHROPIC_API_KEY: "clave-claude", TELEGRAM_BOT_TOKEN: "clave-tg", TELEGRAM_CHAT_ID: "7", RUN_KEY: "clave-run",
    PUBLIC_URL: "https://w.example", HR_MAX: "190", ATHLETE_PROFILE: "Perfil de prueba", ...(x.polar ? { POLAR_ACCESS_TOKEN: "clave-polar" } : {}), ...x.env,
    COACH_KV: {
      get: async (k, t) => { const v = kv.get(k) ?? null; return v !== null && t === "json" ? JSON.parse(v) : v; },
      put: async (k, v, o) => { kv.set(k, v); ttl[k] = o?.expirationTtl; }, delete: async (k) => void kv.delete(k),
      list: async ({ prefix }) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
    },
  };
  globalThis.fetch = async (url, init = {}) => {
    const j = (o, status = 200) => new Response(JSON.stringify(o), { status }), m = init.method || "GET", { host, pathname } = new URL(url);
    let body = init.body;
    if (body instanceof FormData) body = { archivo: body.get("file").name }; else if (typeof body === "string") body = JSON.parse(body);
    w.salidas.push({ m, url, body, headers: init.headers });
    if ([...w.caidos].some((c) => url.includes(c))) return j({ error: "caído" }, 500);
    if (host === "api.anthropic.com") return j(structuredClone(w.claude.shift() || texto("Texto")));
    if (host === "api.open-meteo.com") {
      const d = [-1, 0, 1].map(dia), t = d.flatMap((f) => Array.from({ length: 24 }, (_, i) => `${f}T${String(i).padStart(2, "0")}:00`));
      const v = { temperature_2m: 9, precipitation: 0, precipitation_probability: 10, wind_gusts_10m: 20, weather_code: 2, ...x.cielo };
      return j({ daily: { time: d, sunrise: d.map((f) => `${f}T08:40`), sunset: d.map((f) => `${f}T17:40`) }, hourly: { time: t, ...Object.fromEntries(Object.entries(v).map(([k, n]) => [k, t.map(() => n)])) } });
    }
    if (host === "api.telegram.org") {
      if (pathname.startsWith("/file/")) return new Response(new Uint8Array([255, 216, 255, 1]));
      if (pathname.endsWith("/getFile")) return j({ ok: true, result: { file_path: "x.jpg" } });
      if (pathname.endsWith("/sendMediaGroup")) return j({ ok: true, result: body.media.map((f) => ({ photo: [{ file_id: f.media.replace(/^.*\//, "id:") }] })) });
      if (pathname.endsWith("/sendPhoto")) return j({ ok: true, result: { photo: [{ file_id: body.photo.replace(/^.*\//, "id:") }] } });
      return j({ ok: true, result: {} });
    }
    if (host === "www.polaraccesslink.com") {
      if (pathname.endsWith("/exercises")) return j(w.polar);
      if (pathname.endsWith("/fit")) return new Response(new Uint8Array([1, 2]));
      return j({ ...w.polar.find((e) => pathname.endsWith(e.id)), samples: [{ "sample-type": "0", "recording-rate": 1, data: Array.from({ length: 3600 }, (_, i) => 120 + (i % 60)).join(",") }] });
    }
    if (host !== "intervals.icu") return j({}, 404);
    if (m !== "GET") return j({ id: "i9" });
    if (pathname.endsWith("/wellness")) return j(x.wellness || [-3, -2, -1, 0].map((n) => ({ id: dia(n), hrv: 60, sleepSecs: 28000, ctl: 40.4, atl: 45.2, restingHR: 45, avgSleepingHR: 50 })));
    if (pathname.endsWith("/activities")) return j(w.acts);
    if (pathname.endsWith("/map")) return j({ bounds: [[29, -41], [31, -39]] });
    const id = /activity\/([^/]+)/.exec(pathname)?.[1];
    if (pathname.endsWith("/streams.json")) {
      if (x.streams?.[id]) return j(x.streams[id]);
      const t = Array.from({ length: 3600 }, (_, i) => i);
      return j([{ type: "time", data: t }, { type: "heartrate", data: t.map((i) => (i === 5 ? 250 : 110 + (i % 50))) }, { type: "distance", data: t.map((i) => i / 2) }]);
    }
    const a = w.acts.find((y) => y.id === id) || x.antiguas?.[id];
    return a ? j(a) : j({}, 404);
  };
  // La cola, con su alarma: el reloj salta hasta la hora a la que toca
  const cajon = new Map();
  let alarma = null, uid = 1;
  const buzon = new Buzon({ storage: {
    get: async (k) => structuredClone(cajon.get(k)), delete: async (k) => void cajon.delete(k), setAlarm: async (t) => { alarma = t; },
    put: async (k, v) => { for (const [a, b] of typeof k === "string" ? [[k, v]] : Object.entries(k)) cajon.set(a, structuredClone(b)); },
  } }, env);
  env.BUZON = { idFromName: (n) => n, get: () => ({ fetch: (u, i) => buzon.fetch(new Request(u, i)) }) };
  return Object.defineProperties(w, Object.getOwnPropertyDescriptors({
    avanza: (h) => { T += h * H; },
    nuevo: () => { w.salidas.length = 0; return w; },
    json: (k) => JSON.parse(kv.get(k) ?? "null"),
    cron: async () => { const p = []; await worker.scheduled({}, env, { waitUntil: (y) => p.push(y) }); await Promise.all(p); return w; },
    pide: (ruta, init) => worker.fetch(new Request(`https://w.example${ruta}`, init), env, { waitUntil() {} }),
    run: async (q) => (await w.pide(`/run?key=clave-run&${q}`)).json(),
    /** Escribe al bot y espera a que la cola lo atienda. */
    escribe: async (msg, { chat = 7, type = "private", id = uid++, secreto, espera = true } = {}) => {
      const r = await w.pide("/telegram", {
        method: "POST", headers: { "x-telegram-bot-api-secret-token": secreto ?? (await webhookSecret("clave-run")) },
        body: JSON.stringify({ update_id: id, message: { chat: { id: chat, type }, date: Math.round(T / 1000), ...(typeof msg === "string" ? { text: msg } : msg) } }),
      });
      if (espera) await w.cola();
      return r.status;
    },
    cola: async () => { while (alarma !== null) { T = Math.max(T, alarma); alarma = null; await buzon.alarm(); } },
    a: (parte) => w.salidas.filter((s) => s.url.includes(parte)),
    get mensajes() { return w.a("/sendMessage").map((s) => s.body.text); },
    get preguntas() { return w.a("api.anthropic.com").map((s) => s.body); },
    get escrituras() { return w.salidas.filter((s) => s.m !== "GET" && s.url.includes("intervals.icu")); },
    /** Lo que se le manda a Claude para analizar la sesión n. */
    datos: (n = 0) => JSON.parse(w.preguntas[n].messages[0].content.split("\n\n").slice(1).join("\n\n")),
    /** Lo que devuelven las herramientas en la pregunta n. */
    vuelta: (n) => w.preguntas[n].messages.at(-1).content,
  }));
}
