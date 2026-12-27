// Prueba sin red de la instalación desde el navegador: de un Worker vacío, sin ninguna clave, a un entrenador en marcha.
import assert from "node:assert/strict";
import { di, mundo, registro, texto } from "./simulador.mjs";
import { webhookSecret } from "../src/chat.js";
import { entorno, faltan } from "../src/config.js";

const CLAVE = "clave-de-instalar-1", CUANDO = "2027-01-12T19:00:00Z";
const VACIO = Object.fromEntries(["INTERVALS_API_KEY", "INTERVALS_ATHLETE_ID", "ANTHROPIC_API_KEY", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "RUN_KEY", "PUBLIC_URL", "HR_MAX", "ATHLETE_PROFILE"].map((k) => [k, undefined]));
const LLENO = { INTERVALS_API_KEY: "secreto-icu", INTERVALS_ATHLETE_ID: "i1", ANTHROPIC_API_KEY: "secreto-claude", TELEGRAM_BOT_TOKEN: "secreto-tg", SETUP_KEY: CLAVE };
const POLAR = { POLAR_CLIENT_ID: "cliente-polar", POLAR_CLIENT_SECRET: "secreto-polar" };
const SECRETOS = [CLAVE, "secreto-icu", "secreto-claude", "secreto-tg", "secreto-polar", "permiso-polar"];

/** El mundo del simulador, sin nada configurado, más lo que solo usa la instalación. */
function nuevo(env = {}, x = {}) {
  const w = mundo({ cuando: CUANDO, ...x, env: { ...VACIO, ...env } }), red = globalThis.fetch;
  w.kv.delete("config");
  Object.assign(w, { getMe: 200, claudeMal: 0, alta: 200, permiso: 200, webhook: [], borrados: [], paginas: [] });
  globalThis.fetch = async (url, init = {}) => {
    const j = (o, status = 200) => new Response(JSON.stringify(o), { status }), b = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    if (url.endsWith("/getMe")) return j({ ok: w.getMe === 200, result: { username: "mi_bot" } }, w.getMe);
    if (url.endsWith("/setWebhook")) { w.webhook.push(b); return j({ ok: true, result: true }); }
    if (url.endsWith("/deleteMessage")) { w.borrados.push(b); return j({ ok: true }); }
    if (url.endsWith("/athlete/0")) return j({ id: "i777" });
    if (url.includes("polarremote.com")) { w.canje = [Object.fromEntries(b), init.headers.Authorization]; return j(w.permiso === 200 ? { access_token: "permiso-polar", x_user_id: 5, expires_in: 31535999 } : { error: "invalid_grant" }, w.permiso); }
    if (url.endsWith("/v3/users")) return j({}, w.alta);
    if (w.claudeMal && url.includes("api.anthropic.com")) return j({ error: { message: "saldo <b>agotado</b>" } }, w.claudeMal);
    return red(url, init);
  };
  const lee = async (r) => { const t = await r.text(); w.paginas.push(t); return { status: r.status, t, r }; };
  w.ve = async (ruta) => lee(await w.pide(ruta));
  w.manda = async (ruta, clave) => lee(await w.pide(ruta, { method: "POST", body: new URLSearchParams({ clave }) }));
  w.dice = (msg, o) => w.escribe({ message_id: 55, text: msg }, { secreto: w.secreto, ...o });
  return w;
}
const sinSecretos = (w) => { const todo = [...w.paginas, ...registro].join("\n"); for (const s of SECRETOS) assert.ok(!todo.includes(s), `se ve una clave: ${s}`); };

const pruebas = [], prueba = (n, f) => pruebas.push([n, f]);

prueba("sin ninguna clave arranca: responde, el cron no falla y no llama a nadie", async () => {
  const w = nuevo();
  assert.equal((await w.ve("/")).status, 200);
  await w.cron();
  assert.equal(w.salidas.length, 0);
  for (const r of ["/run", "/run?key=", "/run?key=undefined"]) assert.equal((await w.ve(r)).status, 401);
  assert.equal(await w.escribe("hola", { secreto: "" }), 401);
  for (const r of ["/setup", "/polar/login", "/polar/callback?code=x&state=1.2"]) { const x = await w.ve(r); assert.equal(x.status, 503); assert.match(x.t, /SETUP_KEY/); }
});
prueba("una SETUP_KEY corta no vale", async () => {
  const w = nuevo({ ...LLENO, SETUP_KEY: "corta" });
  assert.equal((await w.manda("/setup", "corta")).status, 503);
  w.secreto = await webhookSecret("corta"); await w.dice("/start corta"); assert.ok(!w.kv.has("telegram:dueno"));
  assert.equal(w.webhook.length, 0);
});
prueba("/setup pide la clave y sin ella no hace nada", async () => {
  const w = nuevo(LLENO), f = await w.ve("/setup");
  assert.ok(f.status === 200 && /type="password"/.test(f.t));
  assert.ok((await w.ve(`/setup?clave=${CLAVE}`)).t.includes("<form"), "en la dirección no vale");
  for (const c of ["", "otra-clave-cualquiera", CLAVE + "x", CLAVE.slice(0, -1)]) assert.equal((await w.manda("/setup", c)).status, 401, c);
  assert.equal((await w.pide("/setup", { method: "POST" })).status, 401);
  assert.equal(w.salidas.length + w.webhook.length + w.kv.size, 0);
  assert.match(f.r.headers.get("content-security-policy"), /default-src 'none'/);
  assert.deepEqual([f.r.headers.get("cache-control"), f.r.headers.get("referrer-policy")], ["no-store", "no-referrer"]);
  const http = await (await import("../src/worker.js")).default.fetch(new Request("http://w.example/setup"), w.env, {});
  assert.deepEqual([http.status, http.headers.get("location")], [302, "https://w.example/setup"]);
});
prueba("dice qué falta y dónde se pone, y ayuda con el ID de intervals.icu", async () => {
  const w = nuevo({ SETUP_KEY: CLAVE }), { t } = await w.manda("/setup", CLAVE);
  for (const s of ["INTERVALS_API_KEY", "ANTHROPIC_API_KEY", "TELEGRAM_BOT_TOKEN", "Variables and Secrets", "faltan 3 cosas"]) assert.ok(t.includes(s), s);
  w.env.INTERVALS_API_KEY = "secreto-icu";
  assert.match((await w.manda("/setup", CLAVE)).t, /INTERVALS_ATHLETE_ID[\s\S]*El tuyo es i777/);
  sinSecretos(w);
});
prueba("claves que no funcionan: lo explica sin enseñarlas ni colar HTML ajeno", async () => {
  const w = nuevo(LLENO, { acts: [{ id: "i1", name: "<script>x</script>", type: "Run", hace: 3 }] });
  w.getMe = 401; w.claudeMal = 400;
  const { t } = await w.manda("/setup", CLAVE);
  assert.match(t, /Telegram responde 401/); assert.match(t, /Claude responde 400/); assert.match(t, /faltan 2 cosas/);
  assert.ok(!t.includes("<script") && !t.includes("<b>agotado"));
  w.caidos.add("intervals.icu");
  assert.match((await w.manda("/setup", CLAVE)).t, /intervals\.icu responde 500/);
  sinSecretos(w);
});
prueba("da igual la marca: enseña de qué relojes y sensores llegan las sesiones", async () => {
  const w = nuevo(LLENO, { acts: [
    { id: "i1", name: "Rodaje", type: "Run", hace: 30, device_name: "Garmin Forerunner 265", source: "GARMIN_CONNECT", average_heartrate: 140 },
    { id: "i2", name: "Ruta", type: "Ride", hace: 5, source: "SUUNTO" }, { id: "i3", name: "Paseo", type: "Walk", hace: 50, device_name: "HUAWEI WATCH", average_heartrate: 90 },
  ] });
  const { t } = await w.manda("/setup", CLAVE);
  assert.match(t, /3 sesiones en 30 días, 2 con pulso/); assert.match(t, /«Ruta»/);
  for (const s of ["Garmin Forerunner 265", "SUUNTO", "HUAWEI WATCH", "Es opcional"]) assert.ok(t.includes(s), s);
  assert.match((await nuevo(LLENO).manda("/setup", CLAVE)).t, /Aún no hay sesiones/);
});
prueba("de cero a funcionar: conecta el bot, se vincula el dueño y comenta las sesiones", async () => {
  const w = nuevo(LLENO, { acts: [{ id: "i11", name: "Rodaje", type: "Run", hace: 3 }] });
  assert.match((await w.manda("/setup", ` ${CLAVE} `)).t, /@mi_bot[\s\S]*\/start TU_SETUP_KEY/);
  const [h] = w.webhook;
  assert.deepEqual([h.url, h.secret_token, h.max_connections], ["https://w.example/telegram", await webhookSecret(CLAVE), 1]);
  assert.equal(w.a("/setMyCommands").length, 1);
  assert.equal((await entorno(w.env, { getJson: async (k) => w.json(k) })).PUBLIC_URL, "https://w.example", "las fotos de los ejercicios salen de aquí");
  await w.nuevo().cron();
  assert.equal(w.mensajes.length + w.preguntas.length, 0, "sin dueño no analiza ni gasta");

  w.secreto = h.secret_token;
  for (const [m, o] of [["hola"], ["/start"], ["/start otra-clave-larga"], [`/start ${CLAVE}`, { type: "group" }], [CLAVE], [`/start ${CLAVE}`, { secreto: "malo" }]]) await w.dice(m, { chat: 9, ...o });
  assert.ok(w.salidas.length === 0 && !w.kv.has("telegram:dueno"), "a quien no tiene la clave, ni una respuesta");

  await w.dice(`/start ${CLAVE}`, { chat: 42 });
  assert.equal(w.json("telegram:dueno"), "42");
  assert.deepEqual(w.borrados, [{ chat_id: 42, message_id: 55 }]);
  assert.deepEqual(w.a("/sendMessage").map((s) => s.body.chat_id), ["42"]); assert.match(w.mensajes[0], /es tuyo[\s\S]*reloj o sensores/);

  w.nuevo(); await w.dice(`/start ${CLAVE}`, { chat: 9 }); await w.dice("hola", { chat: 9 });
  assert.ok(w.salidas.length === 0 && w.json("telegram:dueno") === "42", "el segundo no se lo queda, aunque tenga la clave");
  await w.dice(`/start ${CLAVE}`, { chat: 42 });
  assert.ok(w.mensajes.length === 1 && w.preguntas.length === 0, "la clave no llega nunca a Claude");

  await w.nuevo().cron();
  assert.ok(w.mensajes.length === 1 && w.a("/sendMessage")[0].body.chat_id === "42");
  w.claude.push(texto("Hola, Alex")); await w.nuevo().dice("¿qué tal?", { chat: 42 });
  assert.deepEqual(w.mensajes, ["Hola, Alex"]);
  assert.match((await w.manda("/setup", CLAVE)).t, /Todo listo/);
  assert.equal((await w.pide(`/run?key=${CLAVE}&dry=1`)).status, 200, "sin RUN_KEY, /run va con SETUP_KEY");
  assert.ok(![...w.kv.values()].some((v) => SECRETOS.some((s) => v.includes(s))), "ninguna clave en el KV");
  sinSecretos(w);
});
prueba("vinculado pero sin terminar: el bot dice qué falta", async () => {
  const w = nuevo({ ...LLENO, ANTHROPIC_API_KEY: " " }, { kv: { "telegram:dueno": '"42"' } });
  w.secreto = await webhookSecret(CLAVE);
  await w.dice("hola", { chat: 42 });
  assert.match(w.mensajes[0], /falta ANTHROPIC_API_KEY.*\/setup/s); assert.equal(w.preguntas.length, 0);
  assert.deepEqual(faltan({}).length, 5);
});
prueba("quien ya lo tenía montado no nota nada: mandan su RUN_KEY y su TELEGRAM_CHAT_ID", async () => {
  const w = nuevo({ ...LLENO, RUN_KEY: "clave-run", TELEGRAM_CHAT_ID: "7" }, { kv: { "telegram:dueno": '"99"' } });
  await w.manda("/setup", CLAVE);
  assert.equal(w.webhook[0].secret_token, await webhookSecret("clave-run"));
  assert.equal((await w.ve(`/run?key=${CLAVE}&dry=1`)).status, 401);
  await w.nuevo().escribe("/start", { chat: 99 }); assert.equal(w.mensajes.length, 0);
  await w.escribe("/start", { chat: 7 }); assert.equal(w.mensajes.length, 1);
});
prueba("Polar: permiso en el navegador, guardado en el KV y por delante del secreto antiguo", async () => {
  const w = nuevo({ ...LLENO, ...POLAR, TELEGRAM_CHAT_ID: "7", POLAR_ACCESS_TOKEN: undefined }, { polar: [{ id: "PB", sport: "OTHER", hace: 2 }] });
  assert.match((await w.manda("/setup", CLAVE)).t, /href="\/polar\/login"/);
  assert.match((await w.ve("/polar/login")).t, /type="password"/);
  assert.equal((await w.manda("/polar/login", "mala")).status, 401);
  const { t } = await w.manda("/polar/login", CLAVE), ir = new URL(/href="(https:\/\/flow[^"]+)"/.exec(t)[1].replace(/&#38;/g, "&"));
  assert.deepEqual([ir.origin + ir.pathname, ir.searchParams.get("client_id"), ir.searchParams.get("redirect_uri")], ["https://flow.polar.com/oauth2/authorization", "cliente-polar", "https://w.example/polar/callback"]);
  const state = ir.searchParams.get("state");
  for (const s of ["", "1.2", state + "0", `${Number(state.split(".")[0]) - 1}.${state.split(".")[1]}`]) assert.equal((await w.ve(`/polar/callback?code=c&state=${s}`)).status, 400, s);
  assert.equal((await w.ve(`/polar/callback?error=access_denied&state=${state}`)).status, 400);
  w.permiso = 400; assert.equal((await w.ve(`/polar/callback?code=c&state=${state}`)).status, 502); w.permiso = 200;
  w.alta = 403; assert.match((await w.ve(`/polar/callback?code=c&state=${state}`)).t, /consentimientos/);
  assert.ok(!w.kv.has("polar:token"));
  w.alta = 409; assert.equal((await w.ve(`/polar/callback?code=codigo&state=${state}`)).status, 200);
  assert.deepEqual(w.canje, [{ grant_type: "authorization_code", code: "codigo", redirect_uri: "https://w.example/polar/callback" }, "Basic " + btoa("cliente-polar:secreto-polar")]);
  assert.equal(w.json("polar:token").token, "permiso-polar");
  w.env.POLAR_ACCESS_TOKEN = "viejo";
  await w.nuevo().cron();
  assert.ok(w.a("polaraccesslink").length && w.a("polaraccesslink").every((s) => s.headers.Authorization === "Bearer permiso-polar"));
  assert.match(w.mensajes[0], /Sensor de pulso/);
  assert.match((await w.manda("/setup", CLAVE)).t, /Sensor Polar: conectado[\s\S]*caduca el 2028-01/);
  w.avanza(0.2); assert.equal((await w.ve(`/polar/callback?code=c&state=${state}`)).status, 400, "a los 10 minutos caduca");
  sinSecretos(w);
});

let mal = 0;
for (const [nombre, f] of pruebas) {
  try { await f(); } catch (e) { mal++; di(`❌ ${nombre}\n   ${e.stack.slice(0, 900)}`); }
}
if (mal) process.exit(1);
di(`✅ Las ${pruebas.length} pruebas de la instalación web pasan`);
