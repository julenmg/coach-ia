// Prueba sin red: simula intervals.icu, Polar, Claude y Telegram.
//   node test/mock-test.mjs
import assert from "node:assert/strict";
import { runCoach as corre, MARKER, _internals as I } from "../src/coach.js";
import { leeAjustes } from "../ajustes.mjs";

const ajustes = { ...leeAjustes(true), vars: {} }; // los de ejemplo, con todos los módulos
const runCoach = (env, opts) => corre(env, { ajustes, ...opts });

const now = Date.now();
const H = 3600e3;
const TZ = "Europe/Madrid";

// Hora local de Madrid "YYYY-MM-DDTHH:MM:SS" para un instante UTC
function madridLocal(ms) {
  const off = I.zoneOffsetMin(TZ, ms);
  return new Date(ms + off * 60000).toISOString().slice(0, 19);
}

// ── Actividades de intervals.icu (las que llegan del Suunto) ──
const runStart = now - 3.4 * H;       // rodaje con reloj (90 min), terminó hace 1,9 h
const swimStart = now - 2 * H;        // natación con sesión Polar
const swim2Start = now - 1.2 * H;     // natación reciente sin Polar → esperar
const oldStart = now - 30 * H;        // ya comentada

const activities = [
  { id: "i100", name: "Rodaje", type: "Run", start_date_local: madridLocal(runStart),
    start_date: new Date(runStart).toISOString().replace(/\.\d+Z$/, "Z"), moving_time: 5400, elapsed_time: 5400,
    average_heartrate: 148, max_heartrate: 186, icu_training_load: 110 },
  { id: "i200", name: "Natación piscina", type: "Swim", start_date_local: madridLocal(swimStart), // sin start_date → usa TZ
    moving_time: 2400, elapsed_time: 2700, distance: 1500, pool_length: 25, icu_training_load: 45 },
  { id: "i300", name: "Natación técnica", type: "Swim", start_date_local: madridLocal(swim2Start),
    moving_time: 1800, elapsed_time: 1800, distance: 1000 },
  { id: "i050", name: "Trail", type: "Run", start_date_local: madridLocal(oldStart), moving_time: 3600,
    elapsed_time: 3600, distance: 9000, description: `${MARKER}\nYa comentado` },
];

const streams = {
  i100: [
    { type: "time", data: Array.from({ length: 5400 }, (_, i) => i) },
    { type: "heartrate", data: Array.from({ length: 5400 }, (_, i) => 120 + Math.round(40 * Math.abs(Math.sin(i / 300)))) },
  ],
  i200: [
    { type: "time", data: Array.from({ length: 2700 }, (_, i) => i) },
    { type: "heartrate", data: Array.from({ length: 2700 }, () => 90) }, // FC de muñeca mala
    { type: "distance", data: Array.from({ length: 2700 }, (_, i) => Math.min(1500, Math.floor(i / 45) * 25)) },
  ],
};

// ── Polar AccessLink ──
// Polar start_time es hora local + offset en minutos
function polarStart(ms) {
  const off = I.zoneOffsetMin(TZ, ms);
  return { start_time: new Date(ms + off * 60000).toISOString().slice(0, 19), start_time_utc_offset: off };
}
const bbStart = now - 5 * H;           // entreno de baloncesto solo con Verity: terminó hace ~3,5 h
const lonelySwimStart = now - 4.5 * H; // natación del Verity sin natación del Suunto
// Polar resume la FC en la lista
const bbSummary = { heart_rate: { average: 160, maximum: 184 }, training_load: 143.2, calories: 900 };
const polarList = [
  { id: "pSWIM", ...polarStart(swimStart + 20e3), duration: "PT44M30S", sport: "SWIMMING", detailed_sport_info: "POOL_SWIMMING" },
  { id: "pBASKET", ...polarStart(bbStart), duration: "PT1H30M", sport: "OTHER", detailed_sport_info: "OTHER_INDOOR", ...bbSummary },
  { id: "pSWIMALONE", ...polarStart(lonelySwimStart), duration: "PT40M", sport: "SWIMMING", detailed_sport_info: "POOL_SWIMMING" },
];
const hrCsv = (n, base) => Array.from({ length: n }, (_, i) => base + (i % 60 === 0 ? 0 : 10)).join(",");
const polarFull = {
  pSWIM: { ...polarList[0], samples: [
    { "sample-type": "0", "recording-rate": 1, data: hrCsv(2670, 130) },
    { "sample-type": "1", "recording-rate": 1, data: "0,1,1" },
  ] },
  pBASKET: { ...polarList[1], samples: [{ "sample-type": "0", "recording-rate": 1, data: hrCsv(5400, 150) }] },
};

// ── fetch simulado ──
const calls = [];
let claudeSinTexto = false, polarCaido = false;
globalThis.fetch = async (url, init = {}) => {
  const method = init.method || "GET";
  calls.push({ url, method, body: init.body, headers: init.headers });
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

  if (url.startsWith("https://intervals.icu/api/v1/athlete/i1/activities?oldest")) {
    assert.match(init.headers.Authorization, /^Basic /);
    return json(activities);
  }
  let m;
  if ((m = url.match(/intervals\.icu\/api\/v1\/activity\/(i\d+)\/streams\.json/))) return json(streams[m[1]] || []);
  if (url.includes("/wellness?")) return json([{ id: "2026-11-09", ctl: 52.3, atl: 61.8, restingHR: 48, hrv: 72, sleepSecs: 26000, weight: null }]);
  if (method === "PUT" && url.match(/intervals\.icu\/api\/v1\/activity\/i\d+$/)) return json({ ok: true });
  if (method === "POST" && url.startsWith("https://intervals.icu/api/v1/athlete/i1/activities?name=")) {
    assert.ok(init.body instanceof FormData, "la subida debe ser multipart");
    return json([{ icu_athlete_id: "i1", id: "i999" }], 201);
  }
  if (url === "https://www.polaraccesslink.com/v3/exercises") return json(polarList);
  if (polarCaido && url.includes("samples=true")) return json({ error: "caído" }, 500);
  if ((m = url.match(/polaraccesslink\.com\/v3\/exercises\/(\w+)\?samples=true/))) return json(polarFull[m[1]] || polarList.find((p) => p.id === m[1]));
  if ((m = url.match(/polaraccesslink\.com\/v3\/exercises\/(\w+)\/fit$/))) return new Response(new Uint8Array([14, 16, 1, 2]));
  if (url === "https://api.anthropic.com/v1/messages") {
    assert.equal(init.headers["anthropic-version"], "2026-10-21");
    const body = JSON.parse(init.body);
    assert.ok(body.max_tokens >= 4096, "el razonamiento cuenta en max_tokens");
    if (claudeSinTexto) return json({ stop_reason: "max_tokens", content: [{ type: "thinking", thinking: "", signature: "x" }] });
    return json({ content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: `Feedback de prueba (${body.model})` }] });
  }
  if (url.includes("api.telegram.org/bot")) return json({ ok: true });
  return json({ error: "no simulado: " + url }, 404);
};

const env = {
  INTERVALS_API_KEY: "k", INTERVALS_ATHLETE_ID: "i1", ANTHROPIC_API_KEY: "a", TELEGRAM_BOT_TOKEN: "t",
  TELEGRAM_CHAT_ID: "1", POLAR_ACCESS_TOKEN: "p", TIMEZONE: TZ, HR_MAX: "192", MAX_PER_RUN: "5",
  ATHLETE_PROFILE: "Perfil de prueba",
};
const uploads = () => calls.filter((c) => c.method === "POST" && c.url.includes("intervals.icu/api/v1/athlete/i1/activities?name="));
const telegrams = () => calls.filter((c) => c.url.includes("api.telegram.org"));

// ── Unit tests ──
assert.equal(I.parseIsoDuration("PT2H44M"), 9840);
assert.equal(I.parseIsoDuration("PT44M30S"), 2670);
const w200 = I.activityWindow(activities[1], TZ);
assert.ok(Math.abs(w200.start - swimStart) < 2000, "start_date_local + TZ → UTC correcto");
const wp = I.polarWindow(polarList[0]);
assert.ok(Math.abs(wp.start - (swimStart + 20e3)) < 2000, "Polar start + offset → UTC correcto");
assert.ok(I.overlapRatio(w200, wp) > 0.9);
const cfg = { polarOnlyName: "Baloncesto", modulos: { baloncesto: true } };
assert.equal(I.polarSessionName(cfg, { sport: "OTHER", detailed_sport_info: "OTHER_INDOOR" }), "Baloncesto");
assert.equal(I.polarSessionName(cfg, { sport: "OTHER", detailed_sport_info: "BASKETBALL" }), "Baloncesto");
assert.equal(I.polarSessionName(cfg, { sport: "RUNNING" }), "Sensor de pulso · running");
assert.ok(I.isPolarSwim(polarList[0]) && !I.isPolarSwim(polarList[1]));

const ids = (r) => r.procesadas.map((p) => p.id).sort();
const puts = () => calls.filter((c) => c.method === "PUT");
const quiet = { log: () => {} };

// Registro simulado: id → fecha ISO
const store = new Map();
const kv = { get: async (id) => store.get(id) ?? null, add: async (id) => void store.set(id, new Date().toISOString()) };
const retrasa = (id, h) => store.set(id, new Date(Date.now() - h * H).toISOString());
async function pasada(opts = {}) { calls.length = 0; return runCoach(env, { store: kv, ...quiet, ...opts }); }

// ── 1: ensayo ──
const dry = await pasada({ dryRun: true });
assert.deepEqual(ids(dry), ["i100", "i200", "polar:pBASKET"], "el baloncesto se comenta directamente desde Polar");
assert.deepEqual(dry.esperando.map((p) => p.id), ["i300"]);
assert.equal(dry.subidas_polar.length, 0, "aún no toca subir nada a intervals.icu");
const datos = (id) => dry.procesadas.find((p) => p.id === id).datos;
assert.match(datos("i200").frecuencia_cardiaca.fuente, /sensor de pulso/i);
assert.ok(datos("i200").frecuencia_cardiaca.fc_media >= 130, "usa FC del Polar, no la de muñeca");
assert.equal(datos("i200").splits_natacion.cada_metros, 100);
assert.equal(datos("i200").splits_natacion.splits.length, 14); // 1475 m registrados → 14 splits completos de 100 m
assert.ok(datos("i200").splits_natacion.splits.every((s) => s.fc_media >= 130));
assert.equal(dry.procesadas.find((p) => p.id === "i100").polar, false, "el rodaje no debe emparejarse con nada del Polar");
assert.match(datos("i100").frecuencia_cardiaca.fuente, /reloj/);
assert.ok(datos("i100").frecuencia_cardiaca.pct_tiempo_por_zona_fcmax);
const bbDatos = datos("polar:pBASKET");
assert.match(bbDatos.frecuencia_cardiaca.fuente, /sin reloj/);
assert.equal(bbDatos.frecuencia_cardiaca.muestras, 5400);
assert.equal(bbDatos.frecuencia_cardiaca.por_tramos.fc_media.length, 90);
assert.equal(bbDatos.sesion.name, "Baloncesto");
assert.equal(bbDatos.sesion.carga_cardio_polar, 143.2);
assert.equal(bbDatos.sesion.start_date_local, madridLocal(bbStart));
assert.equal(telegrams().length + puts().length + uploads().length, 0, "un ensayo no envía, escribe ni sube");

// ── 2: Polar o Claude fallan → no se marca nada y se reintenta ──
polarCaido = true;
const sinPolar = await runCoach({ ...env, MAX_PER_RUN: "1" }, { store: kv, ...quiet, dryRun: true });
assert.ok(sinPolar.errores.some((e) => e.startsWith("polar:pBASKET")), "sin la FC no comenta el baloncesto");
polarCaido = false;
claudeSinTexto = true;
const sinTexto = await pasada();
assert.equal(telegrams().length, 0);
assert.ok(sinTexto.errores.length === 3 && sinTexto.errores.every((e) => /stop_reason: max_tokens/.test(e)));
assert.equal(store.size, 0, "si falla, no queda como hecha");
claudeSinTexto = false;

// ── 3: real ──
const real = await pasada();
assert.equal(real.errores.length, 0, real.errores.join("\n"));
assert.deepEqual(ids(real), ["i100", "i200", "polar:pBASKET"]);
assert.equal(telegrams().length, 3);
assert.equal(puts().length, 2, "la descripción solo se escribe en las que están en intervals.icu");
assert.ok(JSON.parse(puts()[0].body).description.startsWith(MARKER));
const msgs = telegrams().map((c) => JSON.parse(c.body).text);
const bbMsg = msgs.find((t) => t.startsWith("🏀 Baloncesto"));
assert.ok(bbMsg && !bbMsg.includes("intervals.icu"), "el baloncesto aún no tiene enlace a intervals.icu");
assert.equal(msgs.filter((t) => /intervals\.icu\/activities\//.test(t)).length, 2);
assert.equal(uploads().length, 0);

// ── 4: nada nuevo → ni feedback ni subida ──
const again = await pasada();
assert.equal(again.procesadas.length + uploads().length + telegrams().length, 0);

// ── 5a: llega la copia que Health Sync puso en Suunto → ni segundo feedback ni subida ──
activities.push({ id: "i400", name: "Basketball", type: "Workout", start_date_local: madridLocal(bbStart + 30e3),
  moving_time: 5370, elapsed_time: 5370, average_heartrate: 155 });
retrasa("polar:pBASKET", 10);
const copia = await pasada();
assert.equal(copia.procesadas.length + uploads().length + telegrams().length, 0, "la copia no se comenta ni se duplica");
activities.pop();

// ── 5b: no llega ninguna copia → la sube el entrenador pasadas 3 h, una sola vez ──
retrasa("polar:pBASKET", 2.9);
assert.equal((await pasada()).subidas_polar.length, 0, "antes de 3 h espera");
retrasa("polar:pBASKET", 3.1);
const sube = await pasada();
assert.deepEqual(sube.subidas_polar, [{ id: "pBASKET", nombre: "Baloncesto" }]);
assert.equal(uploads().length, 1);
assert.match(uploads()[0].url, /name=Baloncesto$/);
assert.equal((await pasada()).subidas_polar.length, 0, "no repite la subida");
activities.push({ id: "i401", name: "Baloncesto", type: "Workout", start_date_local: madridLocal(bbStart), moving_time: 5400, elapsed_time: 5400 });
assert.equal((await pasada()).procesadas.length, 0, "la que sube el entrenador tampoco se comenta otra vez");
activities.pop();

// ── 6: la copia vía Suunto llega antes de que el entrenador vea la sesión → un solo feedback, con la FC del Verity ──
store.delete("polar:pBASKET"); store.delete("subida:pBASKET");
activities.push({ id: "i402", name: "Basketball", type: "Workout", start_date_local: madridLocal(bbStart), moving_time: 5400, elapsed_time: 5400 });
const antes = await pasada();
assert.deepEqual(antes.procesadas.map((p) => [p.id, p.polar]), [["i402", true]]);
assert.equal((await pasada()).procesadas.length, 0);
activities.pop();

// ── 7: dos copias de la misma sesión en la misma pasada → un solo mensaje ──
store.clear();
activities.push({ ...activities[0], id: "i403" });
assert.equal((await pasada()).procesadas.filter((p) => ["i100", "i403"].includes(p.id)).length, 1);
activities.pop();

// ── 8: sin registro (GitHub Actions) → sube a intervals.icu y comenta en la pasada siguiente ──
const sinKv = await pasada({ store: undefined });
assert.deepEqual(sinKv.subidas_polar.map((p) => p.id), ["pBASKET"]);
assert.ok(!ids(sinKv).includes("polar:pBASKET"));

console.log("✅ Todas las pruebas pasan");
