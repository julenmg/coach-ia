// Prueba sin red del chat: simula Telegram, Claude, intervals.icu y el KV.
import assert from "node:assert/strict";
import worker, { Buzon } from "../src/worker.js";
import { webhookSecret } from "../src/chat.js";
import { runCoach, MARKER } from "../src/coach.js";
import { calendario } from "../src/fechas.js";

const kv = new Map();
const env = {
  INTERVALS_API_KEY: "k", INTERVALS_ATHLETE_ID: "i1", ANTHROPIC_API_KEY: "a", TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "7",
  RUN_KEY: "clave", CHAT_MAX_PER_DAY: "4", ATHLETE_PROFILE: "Perfil de prueba",
  COACH_KV: {
    get: async (k, t) => { const v = kv.get(k) ?? null; return v && t === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => void kv.set(k, v),
    delete: async (k) => void kv.delete(k),
    list: async ({ prefix }) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  },
};
// La cola, con su almacén y su alarma. El reloj se adelanta hasta la hora de la alarma en vez de esperar
const cajon = new Map(), reloj = Date.now;
let alarma = null, desfase = 0;
Date.now = () => reloj() + desfase;
const buzon = new Buzon({ storage: {
  get: async (k) => structuredClone(cajon.get(k)), delete: async (k) => void cajon.delete(k), setAlarm: async (t) => { alarma = t; },
  put: async (k, v) => { for (const [a, b] of typeof k === "string" ? [[k, v]] : Object.entries(k)) cajon.set(a, structuredClone(b)); },
} }, env);
env.BUZON = { idFromName: (n) => n, get: () => ({ fetch: (u, i) => buzon.fetch(new Request(u, i)) }) };
async function pasaElTiempo() { while (alarma !== null) { desfase += Math.max(0, alarma - Date.now()); alarma = null; await buzon.alarm(); } }
const start = new Date(Date.now() - 2 * 3600e3).toISOString().slice(0, 19) + "Z";
const acts = [{ id: "i5", name: "Nado", type: "Swim", start_date: start, start_date_local: start.slice(0, 19), moving_time: 1800, elapsed_time: 1800, distance: 1200, description: `${MARKER}\nAnálisis previo` }];
let sent = [], asked = [], replies = [], bajadas = [], registro = [], icuCaido = false;
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
for (const k of ["log", "error"]) { const f = console[k]; console[k] = (...a) => { registro.push(a.join(" ")); if (k === "log" && String(a[0]).startsWith("✅")) f(...a); }; }
const text = (t) => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const tool = (name, input) => ({ stop_reason: "tool_use", content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "tool_use", id: "u1", name, input }] });
globalThis.fetch = async (url, init = {}) => {
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
  if (url.includes("/sendMessage")) { sent.push(JSON.parse(init.body)); return json({ ok: true }); }
  if (url.includes("/sendChatAction")) return json({ ok: true });
  if (url.includes("/getFile")) return json({ ok: true, result: { file_path: `photos/${JSON.parse(init.body).file_id}.jpg` } });
  if (url.includes("/file/bot")) { bajadas.push(url); return url.includes("rota") ? json({}, 404) : new Response(url.includes("rara") ? "hola" : JPG); }
  if (url.includes("api.anthropic.com")) { { const b = JSON.parse(init.body); if (Array.isArray(b.system)) b.system = b.system.map((x) => x.text).join("\n"); asked.push(b); } const r = replies.shift(); return r ? json(r) : json({ error: "caído" }, 500); }
  if (icuCaido) return json({}, 503);
  if (url.includes("/activities?oldest")) return json(acts);
  if (url.includes("/wellness?")) return json([{ id: "2026-12-22", restingHR: 46, avgSleepingHR: 52 }, { id: "2026-12-23", restingHR: 60, avgSleepingHR: 50 }]);
  if (url.includes("/streams.json")) return json([]);
  if (init.method === "PUT") return json({});
  return json({ error: url }, 404);
};
let uid = 1;
const secret = await webhookSecret("clave");
assert.match(secret, /^[0-9a-f]{64}$/);
async function manda(msg, { chat = 7, type = "private", id = uid++, header = secret } = {}) {
  const r = await worker.fetch(new Request("https://w/telegram", {
    method: "POST", headers: { "x-telegram-bot-api-secret-token": header },
    body: JSON.stringify({ update_id: id, message: { chat: { id: chat, type }, date: Math.round(Date.now() / 1000), ...msg } }),
  }), env, { waitUntil() {} });
  return r.status;
}
const limpia = () => { sent = []; asked = []; bajadas = []; };
async function escribe(t, opts) { limpia(); const st = await manda({ text: t }, opts); await pasaElTiempo(); return st; }

// Seguridad: ni sin la cabecera ni desde otro chat
assert.equal(await escribe("hola", { header: "mala" }), 401);
assert.equal(await escribe("hola", { chat: 8 }), 200);
assert.equal(await escribe("hola", { type: "group" }), 200);
assert.equal(sent.length + asked.length + kv.size + cajon.size, 0);

// Pregunta con contexto; el reintento de Telegram no se contesta dos veces
replies = [text("**Va bien**, adelante")];
await escribe("¿Es excesivo?", { id: 100 });
assert.deepEqual(sent.map((m) => [m.chat_id, m.text]), [["7", "Va bien, adelante"]]);
for (const s of ["Perfil de prueba", "Análisis previo", "restingHR", "Nado", "manana"]) assert.ok(asked[0].system.includes(s), s);
assert.ok(asked[0].system.includes('"restingHR":46') && !asked[0].system.includes('"restingHR":60'), "descarta un reposo imposible");
assert.ok(asked[0].max_tokens >= 4096);
await escribe("¿Es excesivo?", { id: 100 });
assert.equal(sent.length + asked.length, 0);

// Recuerda la conversación y guarda una nota
replies = [tool("guardar_nota", { texto: "Molestia en el gemelo" }), text("Apuntado")];
await escribe("Recuerda que me molesta el gemelo");
assert.equal(asked[0].messages.length, 3);
assert.match(asked[0].messages[0].content, /^\[.+\] ¿Es excesivo\?$/);
assert.equal(asked[1].messages.at(-1).content[0].tool_use_id, "u1");
assert.equal(asked[1].messages.at(-2).content[0].type, "thinking", "devuelve el razonamiento intacto");
assert.equal(sent[0].text, "Apuntado");
await escribe("/notas");
assert.match(sent[0].text, /1\. Molestia en el gemelo/);

// El análisis automático ve la nota y queda disponible en el chat
acts.push({ ...acts[0], id: "i6", name: "Rodaje", type: "Run", description: "", start_date: new Date(Date.now() - 3600e3).toISOString(), elapsed_time: 1800 });
replies = [text("Análisis nuevo")]; asked = [];
const store = { get: async (k) => kv.get("done:" + k) ?? null, add: async (k) => void kv.set("done:" + k, "x"), getJson: (k) => env.COACH_KV.get(k, "json"), putJson: (k, v) => env.COACH_KV.put(k, JSON.stringify(v)) };
const r = await runCoach(env, { store, log() {} });
assert.deepEqual([r.procesadas.length, r.errores], [1, []]);
assert.ok(asked[0].messages[0].content.includes("Molestia en el gemelo") && asked[0].messages[0].content.includes("calendario"));

// Con intervals.icu caído contesta igual; borra la nota
icuCaido = true;
replies = [tool("borrar_nota", { id: 1 }), text("Borrada")];
await escribe("Ya no me duele");
assert.ok(asked[0].system.includes("no responde") && asked[0].system.includes("Análisis nuevo"));
await escribe("/notas");
assert.match(sent[0].text, /nada apuntado/);

// Historial: resumen por meses y búsqueda por fechas y deporte
icuCaido = false; env.CHAT_MAX_PER_DAY = "50";
const guardadas = acts.splice(0);
acts.push(
  { id: "h1", name: "Nado", type: "Swim", start_date_local: "2026-09-03T18:00:00", moving_time: 1200, distance: 1000, icu_training_load: 10 },
  { id: "h2", name: "Nado", type: "OpenWaterSwim", start_date_local: "2026-09-10T18:00:00", moving_time: 2400, distance: 2000, icu_training_load: 20 },
  { id: "h3", name: "Baloncesto", type: "Workout", start_date_local: "2026-09-11T21:30:00", elapsed_time: 5400 },
);
replies = [tool("resumen_mensual", {}), tool("buscar_sesiones", { desde: "2026-09-01", hasta: "2026-09-30", deporte: "baloncesto" }), tool("buscar_sesiones", { desde: "ayer", hasta: "hoy" }), text("Mejor")];
await escribe("¿Nado más que en septiembre?");
const res = (i) => asked[i].messages.at(-1).content[0];
assert.deepEqual(JSON.parse(res(1).content)[0], { mes: "2026-09", deporte: "natacion", sesiones: 2, carga: 30, km: 3, horas: 1, ritmo_medio: "2:00 min/100 m" });
const busca = JSON.parse(res(2).content);
assert.deepEqual([busca.total, busca.sesiones[0].duracion_min], [1, 90]);
assert.ok(res(3).is_error, "fechas no válidas");
assert.equal(sent[0].text, "Mejor");
acts.splice(0, 3, ...guardadas); env.CHAT_MAX_PER_DAY = "5";

// Claude falla → avisa y no ensucia la conversación. Después, tope diario
const antes = JSON.parse(kv.get("chat:estado")).hist.length;
await escribe("¿Sigues ahí?");
assert.match(sent[0].text, /no he podido/);
assert.equal(JSON.parse(kv.get("chat:estado")).hist.length, antes);
await escribe("¿Y ahora?");
assert.match(sent[0].text, /tope de 5/);
assert.equal(asked.length, 0);
await escribe("/nuevo");
assert.equal(JSON.parse(kv.get("chat:estado")).hist.length, 0);

// ── Fotos ──
env.CHAT_MAX_PER_DAY = "50";
const foto = (id, extra = {}) => ({ photo: [{ file_id: "mini", file_size: 900 }, { file_id: id, file_size: 90000 }], ...extra });
const imgs = (i = 0) => asked[i].messages.at(-1).content.filter((b) => b.type === "image").length;
const ultimo = () => JSON.parse(kv.get("chat:estado")).hist.at(-2).content;

// Una foto con pie: Claude la recibe en base64 delante del texto, y de ella solo se guarda una línea
limpia(); replies = [text("[[1 captura de Suunto: 11,3 km]]\nBuen ritmo")];
await manda(foto("f1", { caption: "¿Qué tal?" })); await pasaElTiempo();
assert.deepEqual(sent.map((m) => m.text), ["Buen ritmo"]);
const cont = asked[0].messages.at(-1).content;
assert.deepEqual(cont[0], { type: "image", source: { type: "base64", media_type: "image/jpeg", data: Buffer.from(JPG).toString("base64") } });
assert.match(cont[1].text, /¿Qué tal\?$/);
assert.ok(bajadas.length === 1 && bajadas[0].endsWith("/f1.jpg"), "usa la foto grande");
assert.match(ultimo(), /^\[.+\] \[1 captura de Suunto: 11,3 km\] ¿Qué tal\?$/);
assert.ok(![...kv.values()].some((v) => v.includes(cont[0].source.data)), "la imagen no se guarda");

// Álbum de 3 con el pie en la segunda: una sola respuesta con las 3
limpia(); replies = [text("[[3 capturas]] Vistas")];
for (const i of [1, 2, 3]) await manda(foto("a" + i, { media_group_id: "g1", ...(i === 2 ? { caption: "Compáralas" } : {}) }));
assert.equal(asked.length, 0, "espera por si llegan más fotos");
await pasaElTiempo();
assert.deepEqual([asked.length, imgs(), sent.length], [1, 3, 1]);

// Fotos sin texto: pregunta qué mirar y las usa con el siguiente mensaje, una sola vez
limpia();
for (const i of [1, 2, 3]) await manda(foto("b" + i, { media_group_id: "g2" }));
await pasaElTiempo();
assert.deepEqual([asked.length, sent.map((m) => m.text)], [0, ["Tengo 3 fotos. ¿Qué miro?"]]);
replies = [text("Mirado")];
await escribe("El cortafuegos");
assert.deepEqual([imgs(), sent[0].text], [3, "Mirado"]);
assert.match(ultimo(), /\[3 foto\(s\)\] El cortafuegos$/, "si Claude no las describe, queda constancia");
replies = [text("Sí")]; await escribe("¿Seguro?");
assert.equal(typeof asked[0].messages.at(-1).content, "string");
// …el texto justo después, sin esperar; si Claude falla, basta con volver a preguntar; y a los 15 min caducan
limpia(); replies = [];
await manda(foto("c1")); await manda({ text: "¿Y esta?" }); await pasaElTiempo();
assert.ok(imgs() === 1 && /no he podido/.test(sent[0].text));
replies = [text("Ahora sí")]; await escribe("Venga");
assert.equal(imgs(), 1);
limpia(); await manda(foto("c2")); await pasaElTiempo();
desfase += 16 * 60e3; replies = [text("Dime")]; await escribe("Hola");
assert.equal(typeof asked[0].messages.at(-1).content, "string", "caducadas");

// Imagen como archivo, archivo que no es imagen, audio, imagen enorme, formato raro y descarga fallida
limpia(); replies = [text("Leída")];
await manda({ document: { file_id: "d1", mime_type: "image/png", file_size: 5000 }, caption: "Mira" }); await pasaElTiempo();
assert.deepEqual([imgs(), sent[0].text], [1, "Leída"]);
for (const [msg, espera] of [
  [{ document: { file_id: "d2", mime_type: "application/pdf" } }, /Solo leo texto y fotos/], [{ voice: { file_id: "v" } }, /Solo leo texto y fotos/],
  [{ document: { file_id: "d3", mime_type: "image/png", file_size: 6e6 }, caption: "Mira" }, /5 MB/], [{ document: { file_id: "d4", mime_type: "image/png", file_size: 6e6 } }, /5 MB/],
  [foto("rara", { caption: "Mira" }), /formato/], [foto("rota", { caption: "Mira" }), /otra vez/],
]) { limpia(); await manda(msg); await pasaElTiempo(); assert.equal(asked.length, 0); assert.equal(sent.length, 1); assert.match(sent[0].text, espera); }
limpia(); await manda({ pinned_message: {} }); await manda(foto("x", { caption: "Hola" }), { chat: 8 }); await pasaElTiempo();
assert.equal(sent.length + asked.length + bajadas.length, 0, "ni avisos de Telegram ni fotos de otro chat");
assert.ok(!registro.some((l) => /bott|\/file\//.test(l)), "la dirección de descarga no se registra");

const cal = calendario(Date.parse("2026-12-23T17:41:00Z"), "Europe/Madrid");
assert.match(cal.ahora, /miércoles.*23 de diciembre.*18:41/);
assert.match(cal.manana, /^jueves/);
console.log("✅ Todas las pruebas del chat pasan");
