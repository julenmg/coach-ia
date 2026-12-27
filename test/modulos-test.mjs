// Prueba sin red de los módulos y los ajustes: encender, apagar, cambiar hablando y guardar en KV.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { leeAjustes } from "../ajustes.mjs";
import { atiende, promptChat } from "../src/chat.js";
import { KEY_ANTERIOR, KEY_CONFIG, cambia, cambiaModulo, completa, conAjustes, deArchivo, leeModulos, textoPerfil } from "../src/config.js";
import { promptAnalisis, runCoach } from "../src/coach.js";
import { runAviso } from "../src/avisos.js";
import { ID_MODULOS, MODULOS, herramientasModulos } from "../src/modulos.js";

const env = { INTERVALS_API_KEY: "k", INTERVALS_ATHLETE_ID: "i1", ANTHROPIC_API_KEY: "a", TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "7", ATHLETE_PROFILE: "Perfil del secreto" };
const HOY = "2027-01-12", AJ = leeAjustes(true);
const solo = (...ids) => ({ ...AJ, modulos: Object.fromEntries(ID_MODULOS.map((m) => [m, ids.includes(m)])) });
const nombres = (aj, e = env) => herramientasModulos(conAjustes(e, aj)).map((t) => t.name);

// ── Sin ajustes guardados arranca con lo básico; las variables del entorno siguen valiendo ──
const nada = conAjustes({ ...env, HR_MAX: "180" }, null);
assert.deepEqual(Object.keys(nada.modulos).filter((k) => nada.modulos[k]), MODULOS.filter((m) => m.activo).map((m) => m.id));
assert.ok(!nada.modulos.piernas && !nada.modulos.baloncesto);
assert.deepEqual([nada.profile, nada.hrMax, nada.tz], ["Perfil del secreto", 180, "Europe/Madrid"]);
const mio = conAjustes({ ...env, HR_MAX: "180" }, { perfil: "El mío", vars: { HR_MAX: "190", ANTHROPIC_API_KEY: "otra", TELEGRAM_CHAT_ID: "9" } });
assert.deepEqual([mio.profile, mio.hrMax, mio.anthropicKey, mio.tgChat], ["El mío", 190, "a", "7"], "el KV manda en los ajustes, nunca en las claves");
assert.match(deArchivo({ vars: { RUN_KEY: "x" } }).mal.join(), /RUN_KEY/);

// ── Cada combinación de módulos da instrucciones y herramientas coherentes ──
for (let n = 0; n < 2 ** ID_MODULOS.length; n++) for (const polar of ["", "p"]) {
  const ids = ID_MODULOS.filter((_, i) => n & (1 << i)), c = conAjustes({ ...env, POLAR_ACCESS_TOKEN: polar }, solo(...ids));
  const chat = promptChat(c), an = promptAnalisis(c), h = herramientasModulos(c).map((t) => t.name), on = (m) => ids.includes(m);
  for (const t of [chat, an]) assert.ok(!/undefined|\n\n\n|,\n/.test(t) && !/\n- *\n/.test(t), ids.join());
  assert.equal(new Set(h).size, h.length);
  for (const [m, t] of [["piernas", "registrar_sesion"], ["tramos", "comparar_tramo"], ["baloncesto", "cambiar_baloncesto"]]) assert.equal(h.includes(t), on(m), `${t} con ${ids}`);
  assert.equal(h.includes("recomendar_entreno"), on("piernas") || on("trail"));
  // No se nombra una herramienta que no existe
  for (const t of ["recomendar_entreno", "ver_ejercicio", "actualizar_plan", "comparar_tramo"]) if (chat.includes(t)) assert.ok(h.includes(t), `${t} con ${ids}`);
  assert.equal(chat.includes("FOTOS:"), on("fotos"));
  assert.equal(/plan de piernas/i.test(an), on("piernas"));
  assert.ok(an.includes("Solo sensor de pulso"), "da igual la marca y el deporte");
  assert.ok(!/verity|suunto|garmin/i.test(an + chat), "las instrucciones no dan por hecha ninguna marca");
}
assert.deepEqual(nombres(solo()), []);

// ── Cambios ──
const base = completa(null);
assert.equal(cambiaModulo(base, "piernas", true, HOY).plan.inicio, HOY, "al encender el plan, empieza hoy");
assert.equal(cambiaModulo(AJ, "piernas", true, HOY).plan.inicio, AJ.plan.inicio);
assert.throws(() => cambiaModulo(base, "golf", true, HOY), /No existe/);
let a = cambia(base, { perfil: " Nuevo ", nombre: "Ana", fc_max: 185, lugar: { nombre: "Río Alto", lat: 42.123, lon: -1.987, monte: "por el río" }, baloncesto_semana: { miércoles: "entreno", Domingo: "partido_liga" }, hora_entreno: 19.5, dia_sesion_a: "sábado", modulos: { baloncesto: true } }, HOY);
assert.deepEqual([a.perfil, a.nombre, a.vars.HR_MAX, a.lugares, a.lugar_habitual], ["Nuevo", "Ana", "185", { "rio-alto": { nombre: "Río Alto", monte: "por el río", lat: 42.12, lon: -1.99 } }, "rio-alto"]);
assert.deepEqual([a.semana, a.hora_entreno, a.plan.dia_sesion_a, a.modulos.baloncesto], [{ 3: "entreno", 0: "partido_liga" }, 19.5, 6, true]);
assert.match(textoPerfil(conAjustes(env, a)), /Nuevo[\s\S]*FC máxima: 185[\s\S]*Río Alto \(monte por el río\), el habitual[\s\S]*miércoles, entreno; domingo, partido de liga\. Entreno a las 19:30/);
assert.deepEqual(completa(null), base, "no toca el original");
a = cambia(a, { lugar: { nombre: "Playa", lat: 1, lon: 1 }, lugar_habitual: "playa" }, HOY);
assert.deepEqual(Object.keys(cambia(a, { borrar_lugar: "río alto" }, HOY).lugares), ["playa"]);
for (const x of [{}, { perfil: "" }, { perfil: "x".repeat(5001) }, { fc_max: 20 }, { zona_horaria: "Marte/Olimpo" }, { lugar: { nombre: "X" } }, { borrar_lugar: "playa" }, { lugar_habitual: "luna" }, { baloncesto_semana: { lunes: "golf" } }, { baloncesto_semana: { ayer: "entreno" } }, { hora_entreno: 25 }, { dia_sesion_a: "ayer" }, { modulos: { golf: true } }]) assert.throws(() => cambia(a, x, HOY), undefined, JSON.stringify(x));
for (const [t, r] of [["/modulos trail no", { id: "trail", si: false }], ["/modulos activar Natación", { id: "natacion", si: true }], ["/modulos fotos sí", { id: "fotos", si: true }], ["/modulos", null], ["/modulos golf sí", null], ["/modulos trail", null]]) assert.deepEqual(leeModulos(t), r, t);

// ── Hablando con el bot, con red simulada ──
const kv = new Map();
const store = { get: async (k) => kv.get("done:" + k) ?? null, add: async (k) => void kv.set("done:" + k, new Date().toISOString()), getJson: async (k) => structuredClone(kv.get(k) ?? null), putJson: async (k, v) => void kv.set(k, structuredClone(v)) };
let tg = [], pedido = [], claude = [], urls = [], acts = [], polar = [];
globalThis.fetch = async (url, init = {}) => {
  const j = (o) => new Response(JSON.stringify(o));
  urls.push(url);
  if (url.includes("anthropic")) { pedido.push(JSON.parse(init.body)); return j(claude.shift() || { content: [{ type: "text", text: "Vale" }] }); }
  if (url.includes("/sendMessage")) { tg.push(JSON.parse(init.body).text); return j({ ok: true }); }
  if (url.includes("telegram")) return j({ ok: true, result: {} });
  if (url.includes("/activities?oldest")) return j(acts);
  if (url.endsWith("/v3/exercises")) return j(polar);
  if (url.includes("samples=true")) return j({ ...polar[0], samples: [{ "sample-type": "0", "recording-rate": 1, data: "100,110,120" }] });
  return j([]);
};
const limpia = () => { tg = []; pedido = []; urls = []; };
const di = async (texto, usos = [], imagenes = []) => {
  limpia(); claude = usos.length ? [{ stop_reason: "tool_use", content: usos.map((input, i) => ({ type: "tool_use", id: "u" + i, name: "cambiar_ajustes", input })) }] : [];
  await atiende(env, store, { lee: async () => [], guarda: async () => {} }, { fecha: Date.now() / 1000, texto, imagenes });
};
await di("/perfil"); assert.match(tg[0], /^Perfil del secreto/); assert.equal(pedido.length, 0);
await di("/modulos"); assert.match(tg[0], /✅ trail[\s\S]*⬜ piernas/); assert.equal(pedido.length, 0);
await di("/modulos piernas sí"); assert.match(tg[0], /piernas encendido[\s\S]*✅ piernas/);
assert.ok(kv.get(KEY_CONFIG).modulos.piernas && kv.get(KEY_CONFIG).plan.inicio);
assert.equal(kv.get(KEY_CONFIG).perfil, "Perfil del secreto", "el primer cambio conserva el perfil que venía del secreto");
await di("/perfil ahora nado los jueves", [{ perfil: "Nada los jueves" }]);
assert.match(pedido[0].messages.at(-1).content, /\/perfil ahora nado/);
assert.deepEqual([kv.get(KEY_CONFIG).perfil, kv.get(KEY_ANTERIOR).perfil], ["Nada los jueves", "Perfil del secreto"], "queda copia de lo anterior");
await di("dos a la vez", [{ nombre: "Ana" }, { fc_max: 186 }]);
assert.deepEqual([kv.get(KEY_CONFIG).nombre, kv.get(KEY_CONFIG).vars.HR_MAX, kv.get(KEY_CONFIG).perfil], ["Ana", "186", "Nada los jueves"]);
const antes = JSON.stringify(kv.get(KEY_CONFIG));
await di("mal", [{ fc_max: 900 }]);
assert.ok(pedido[1].messages.at(-1).content[0].is_error); assert.equal(JSON.stringify(kv.get(KEY_CONFIG)), antes);
assert.match(pedido[0].system[1].text, /Nada los jueves/);

// Fotos y tramos apagados
await di("/modulos fotos no"); await di("/modulos tramos no");
await di("", [], [{ file_id: "f", bytes: 1 }]); assert.match(tg[0], /módulo de fotos/); assert.equal(pedido.length, 0);
await di("mira", [], [{ file_id: "f", bytes: 1 }]); assert.equal(typeof pedido[0].messages.at(-1).content, "string"); assert.ok(!urls.some((u) => /getFile/.test(u)));

// Trail sin plan de piernas: recomienda, pero no habla de sesiones A, B o T
kv.set(KEY_CONFIG, solo("trail", "tiempo")); limpia();
claude = [{ stop_reason: "tool_use", content: [{ type: "tool_use", id: "u", name: "recomendar_entreno", input: {} }] }];
await atiende(env, store, { lee: async () => [], guarda: async () => {} }, { fecha: Date.now() / 1000, texto: "¿salgo?", imagenes: [] });
const rec = JSON.parse(pedido[1].messages.at(-1).content[0].content);
assert.ok(rec.trail && !rec.gimnasio); assert.ok(urls.some((u) => u.includes("open-meteo")));
assert.ok(!/plan de piernas/i.test(pedido[0].system[0].text + pedido[0].system[1].text));
kv.set(KEY_CONFIG, solo("trail")); limpia(); await atiende(env, store, { lee: async () => [], guarda: async () => {} }, { fecha: 1, texto: "hola", imagenes: [] });
assert.ok(!urls.some((u) => u.includes("open-meteo")));

// Análisis: sin plan de piernas no lo menciona, y sin propuesta por la mañana. Sin baloncesto, la sesión del sensor conserva su nombre
assert.equal(await runAviso(env, { store, dryRun: true }), null);
const ini = Date.now() - 3 * 3600e3, z = (t) => new Date(t).toISOString();
acts = [{ id: "i1", name: "Pesas", type: "WeightTraining", start_date: z(ini), start_date_local: z(ini).slice(0, 19), elapsed_time: 3600 }];
polar = [{ id: "PX", start_time: z(ini - 2 * 3600e3).slice(0, 19), start_time_utc_offset: 0, duration: "PT1H", sport: "OTHER", detailed_sport_info: "OTHER_INDOOR" }];
limpia(); claude = [];
const r = await runCoach({ ...env, POLAR_ACCESS_TOKEN: "p" }, { store, log() {} });
assert.deepEqual([r.errores, r.procesadas.map((p) => p.nombre).sort()], [[], ["Pesas", "Sensor de pulso · other indoor"]]);
for (const p of pedido) assert.ok(!/plan_piernas|sesion_de_fuerza|PLAN DE PIERNAS/.test(JSON.stringify(p)));
// Sin Polar, ni una llamada a Polar
kv.clear(); limpia(); await runCoach(env, { store, log() {} });
assert.ok(!urls.some((u) => /polar/.test(u)));

// ── Nada personal en lo que se despliega ──
const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8").replace(/#.*$/gm, "");
assert.ok(!/^\[vars\]/m.test(toml) && !/^\s*id\s*=/m.test(toml) && /^keep_vars = true/m.test(toml));
for (const d of ["", "deportes/", "extras/"]) for (const f of readdirSync(new URL(`../src/${d}`, import.meta.url)).filter((x) => x.endsWith(".js")))
  assert.ok(!/privado\//.test(readFileSync(new URL(`../src/${d}${f}`, import.meta.url), "utf8")), `${f} no depende de privado/`);
console.log("✅ Todas las pruebas de módulos pasan");
