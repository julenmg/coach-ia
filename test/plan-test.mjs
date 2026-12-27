// Prueba sin red del plan de piernas: reglas, progresión, avisos y fotos.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EJERCICIOS, PLAN_MD, SESIONES, SUSTITUCIONES } from "../src/plan-datos.js";
import * as piernas from "../src/extras/piernas.js";
import * as trail from "../src/deportes/trail.js";
import * as estado from "../src/estado.js";
import { suma } from "../src/fechas.js";
import { KEY_CONFIG } from "../src/config.js";
import { leeAjustes } from "../ajustes.mjs";
import { albumes, runAviso } from "../src/avisos.js";
import { runCoach } from "../src/coach.js";
import { analizaDia } from "../src/extras/tiempo.js";
import { atiende } from "../src/chat.js";

// Las reglas, con los ajustes de ejemplo ya puestos
const AJ = leeAjustes(true), con = (f) => (x) => f({ ...x, ajustes: AJ });
const P = {
  ...piernas, KEY_PLAN: estado.KEY_PLAN, suma, ESTADO_INICIAL: estado.estadoInicial(AJ),
  decidir: con(piernas.decidir), decidirAviso: con(piernas.decidirAviso), decidirTrail: con(trail.decidirTrail),
  textoAviso: (d, e, hoy, hrMax) => piernas.textoAviso(d, e, hoy, hrMax, AJ), lugarActual: (e, hoy) => estado.lugarActual(e, hoy, AJ),
};
// Con los ajustes de ejemplo: entreno lunes y jueves, partido el sábado, sesión A el martes; en "pueblo" hay monte
const est = (x = {}) => ({ ...P.ESTADO_INICIAL, inicio: "2026-12-28", modo: "vacaciones", material: "gimnasio", lugar: "pueblo", ...x });
const temporada = (x) => est({ modo: "temporada", ...x });
const vacas = (x) => est({ modo: "vacaciones", hasta: "2027-03-31", ...x });
const S = (...l) => l.map((t) => ({ fecha: t.slice(2), tipo: t[0] }));
const bien = (f) => [-3, -2, -1, 0].map((n) => ({ id: P.suma(f, n), hrv: 50, sleepSecs: 28800, forma_tsb: 0 }));
const mal = (f, x) => bien(f).map((w) => (w.id === f ? { ...w, ...x } : w));
const que = (hoy, estado, x = {}) => P.decidir({ hoy, estado, wellness: bien(hoy), ...x });
// 2027-01: lunes 11, martes 12, miércoles 13, jueves 14, viernes 15, sábado 16, domingo 17
const [LU, MA, MI, JU, VI, SA, DO] = [11, 12, 13, 14, 15, 16, 17].map((d) => `2027-01-${d}`);

// ── Temporada ──
assert.deepEqual([P.ESTADO_INICIAL.modo, P.ESTADO_INICIAL.lugar], ["temporada", "casa"]);
assert.equal(que(MA, temporada()).sesion, "A", "martes con buen sueño");
assert.ok(["T", null].includes(que(MI, temporada({ sesiones: S("A " + MA) })).sesion), "miércoles con entreno el jueves");
for (const h of [0.5, 8, 9.5, 23]) assert.deepEqual(que(MI, temporada(), { hora: h }).permitidas, ["T"], `miércoles a las ${h}: nunca A`);
assert.equal(que(SA, temporada()).sesion, null); assert.deepEqual(que(SA, temporada()).permitidas, [], "día de partido: nada");
for (const d of [LU, JU]) assert.equal(que(d, temporada()).sesion, null, "día de entreno");
assert.equal(que(SA, temporada(), { pedido: "A" }).sesion, null, "ni aunque la pida");
assert.equal(que(MA, temporada(), { pedido: "B" }).sesion, null);
assert.equal(que(MA, temporada({ excepciones: { [MI]: "partido_liga" } })).sesion, "T", "partido movido al miércoles");
assert.equal(que(MA, temporada({ excepciones: { [JU]: "partido_federado" } })).sesion, "T", "menos de 48 h para el federado");

// ── Estado del día ──
for (const x of [{ sleepSecs: 5 * 3600 }, { hrv: 30 }, { forma_tsb: -25 }]) assert.equal(que(MA, temporada(), { wellness: mal(MA, x) }).sesion, "T", JSON.stringify(x));
assert.equal(que(MA, temporada(), { wellness: [] }).sesion, "A", "sin datos no se inventa un mal día");

// ── Vacaciones ──
const d24 = que(MI, vacas({ sesiones: S(`A ${MA}`) }));
assert.ok(!d24.permitidas.includes("A") && !d24.permitidas.includes("B"), "piernas hace 24 h");
assert.equal(que(JU, vacas({ sesiones: S(`A ${LU}`) })).sesion, "B", "última A hace 3 días");
assert.equal(que(SA, vacas({ sesiones: S(`A ${LU}`, `B ${MI}`) })).sesion, "T", "como mucho una de cada por semana");
assert.equal(que(SA, vacas({ sesiones: S(`A ${LU}`, `B ${MI}`, `T ${VI}`) })).sesion, null);
assert.equal(que(MI, vacas(), { actividades: [{ type: "WeightTraining", start_date_local: `${MA}T10:00:00` }] }).permitidas.join(), "T", "fuerza sin registrar ayer");

// Vuelta al baloncesto: solo la A y en descarga
const vuelta = temporada({ modo: "vacaciones", hasta: LU });
assert.deepEqual([que(MA, vuelta).sesion, que(MA, vuelta).modo.modo, que(MA, vuelta).ajustes.descarga], ["A", "temporada", true]);
assert.equal(que("2027-01-19", vuelta).modo.semana_de_vuelta, false);

// ── Dolor ──
const dolor = (x) => [{ zona: "rodilla", nota: 5, fecha: LU, desde: LU, ...x }];
const cinco = temporada({ dolor: dolor(), inicio: LU, cargas: { "split-squat-bulgaro": { fecha: LU, kg: 20, completado: true } }, material: "gimnasio" });
const d5 = que(MA, cinco), s5 = P.montarSesion("A", d5, cinco);
assert.equal(d5.sesion, "A");
const saltos = new Set([...EJERCICIOS.filter((e) => e.grupo === "Saltos").map((e) => e.slug), "jump-squat"]);
for (const slug of ["pogos", "depth-jump", "broad-jump", "salto-a-caja", "frenada-pivote"]) assert.ok(saltos.has(slug), slug);
for (const b of [1, 2, 3]) for (const t of ["A", "B", "T"]) {
  const s = P.montarSesion(t, { ...d5, plan: { ...d5.plan, bloque: b } }, cinco);
  assert.ok(s.items.length && !s.slugs.some((x) => saltos.has(x)), `sin saltos en ${t}, bloque ${b}`);
}
assert.equal(s5.items.find((i) => i.slugs[0] === "split-squat-bulgaro").kg, 14, "un 30 % menos");
assert.match(P.textoSesion(s5), /30 % menos/);
assert.equal(que(MA, temporada({ dolor: dolor({ nota: 3 }) })).ajustes.sin_saltos, false);
assert.equal(que(MA, temporada({ dolor: dolor({ nota: 3, persiste: true }) })).ajustes.sin_saltos, true);
const al = que(MA, temporada({ dolor: dolor({ nota: 2, alarma: true }) }));
assert.deepEqual([al.sesion, al.permitidas], [null, []]);
assert.match(al.motivos.join(), /profesional/);
assert.match(que(MA, temporada({ dolor: dolor({ desde: "2027-01-02" }) })).motivos.join(), /fisioterapeuta/);

// ── Trail ──
const horas = (f, x = {}) => ({
  daily: { time: [f], sunrise: [`${f}T08:40`], sunset: [`${f}T17:40`] },
  hourly: Object.fromEntries([["time", (i) => `${f}T${String(i).padStart(2, "0")}:00`], ["temperature_2m", () => 9], ["precipitation", () => 0], ["precipitation_probability", () => 10], ["wind_gusts_10m", () => 20], ["weather_code", () => 2]]
    .map(([k, d]) => [k, Array.from({ length: 24 }, (_, i) => x[k]?.(i) ?? d(i))])),
});
const sol = analizaDia(horas(JU), JU);
assert.deepEqual([sol.bueno, sol.desde, sol.hasta, sol.barro], [true, 9, 17, false]);
const parte = (x, h) => analizaDia(horas(JU, x), JU, h);
assert.deepEqual([parte({ precipitation: (i) => (i < 13 ? 1 : 0) }).desde, parte({ precipitation: (i) => (i < 13 ? 1 : 0) }).barro], [13, true], "escampa a mediodía");
assert.equal(parte({ wind_gusts_10m: () => 65 }).bueno, false);
assert.equal(parte({ weather_code: () => 45 }).bueno, false, "niebla");
assert.match(parte({}, 15.5).pegas.join(), /luz/);
assert.equal(analizaDia([], JU), null);
const tr = (hoy, e, x = {}) => P.decidirTrail({ hoy, estado: e, wellness: bien(hoy), tiempo: sol, ...x });
assert.equal(tr(MI, vacas()).proponer, true);
assert.equal(tr(MI, vacas(), { tiempo: parte({ precipitation: () => 2 }) }).ok, false, "lluvia");
assert.deepEqual([tr(MI, vacas(), { tiempo: null }).ok, tr(MI, vacas(), { tiempo: null }).proponer], [true, false], "sin previsión no lo propone");
assert.deepEqual([tr(MI, vacas({ sesiones: S(`A ${MA}`) })).suave, tr(MI, vacas({ sesiones: S(`A ${MA}`) })).proponer], [true, false]);
assert.equal(tr(MI, vacas({ dolor: dolor() })).ok, false);
assert.equal(tr(MI, vacas({ rechazada: MI })).proponer, false);
assert.equal(tr(MI, vacas({ lugar: "casa" })).proponer, false, "sin monte cerca no lo propone");
for (const d of [LU, JU, VI, SA]) assert.equal(tr(d, temporada()).ok, false, d);
assert.deepEqual([tr(MI, temporada()).ok, tr(MI, temporada()).suave], [true, true], "miércoles de temporada: trail suave, como dice el plan");
const run = (f, m = 11000) => ({ type: "TrailRun", start_date_local: `${f}T10:00:00`, distance: m, icu_training_load: m / 160 });
assert.deepEqual(que(MI, vacas(), { actividades: [run(MA)] }).permitidas, ["T"], "trail largo ayer: ni A ni B");
assert.equal(que(MI, vacas(), { actividades: [run(LU)] }).sesion, "A");
assert.equal(tr(VI, vacas(), { actividades: [run(LU), run(MI)] }).proponer, false, "dos por semana");
const avT = (hoy, e) => P.decidirAviso({ hoy, estado: e, wellness: bien(hoy), actividades: [], tiempo: sol });
const at = avT(MI, vacas());
assert.ok(at.trail && at.decision.sesion === "A");
const tt = P.textoAviso(at, vacas(), MI, 189);
assert.match(tt.texto, /^Trail por el valle · 10-12 km/m); assert.match(tt.texto, /151 pulsaciones/); assert.match(tt.texto, /prefieres gimnasio.*sesión A/); assert.deepEqual(tt.slugs, []);
assert.ok(avT("2026-12-24", est()).trail && !avT("2026-12-24", est()).decision, "antes del 28, solo trail");
assert.equal(P.lugarActual(est({ hasta: LU }), MA), "casa");

// ── Rechazo ──
const no = temporada({ rechazada: MA });
assert.equal(que(MA, no).sesion, null, "no repite la propuesta rechazada");
assert.equal(P.decidirAviso({ hoy: MA, estado: no, wellness: bien(MA), actividades: [{ name: "Baloncesto", start_date_local: LU }] }), null);
assert.equal(que(MA, no, { pedido: "A" }).sesion, "A", "si cambia de idea y la pide, sí");
assert.equal(que("2027-01-19", no).sesion, "A", "otro día sí");

// ── Semanas y progresión ──
const sem = (hoy, ...s) => { const x = P.semanaPlan(est({ sesiones: S(...s) }), hoy); return `${x.semana}${x.descarga ? "D" : ""}`; };
assert.equal(P.semanaPlan(est(), "2026-12-24").sin_empezar, true);
assert.equal(sem("2027-01-12"), "1", "la semana 1 no pasa hasta la primera sesión");
assert.equal(sem("2027-01-20", "A 2026-12-30", "A 2027-01-06", "A 2027-01-13"), "4D");
assert.equal(sem("2027-01-20", "A 2026-12-30", "A 2027-01-06"), "4D", "una semana fallada cuenta");
assert.equal(sem("2027-01-27", "A 2026-12-30", "A 2027-01-06"), "2", "dos falladas: repite la última hecha");
assert.equal(sem("2027-02-03", "A 2026-12-30", "A 2027-01-06", "A 2027-01-27"), "3");
assert.equal(sem("2026-12-29", "A 2026-12-24"), "1", "la prueba del 24 no cuenta como semana");
const carga = (bloque, x = {}, aj = {}) => P.siguienteCarga({ kg: 40, completado: true, ...x }, { bloque }, aj);
assert.deepEqual([carga(2), carga(2, { completado: false }), carga(2, {}, { descarga: true }), carga(1), carga(2, {}, { menos_carga: true })], [42, 40, 40, 40, 28]);
const desc = P.montarSesion("A", { plan: { bloque: 1, semana: 4 }, ajustes: { descarga: true }, modo: {} }, est());
assert.deepEqual(desc.items.map((i) => i.series ?? 0), [2, 0, 2, 2, 1, 2, 2, 2, 2, 2, 1, 1]);

// ── Material ──
const monta = (t, b, material) => P.montarSesion(t, { plan: { bloque: b, semana: b * 4 - 3 }, ajustes: {}, modo: {} }, est({ material }));
for (const b of [1, 2, 3]) for (const t of ["A", "B", "T"]) for (const m of ["casa", "nada"]) {
  const s = monta(t, b, m);
  assert.ok(!s.slugs.some((x) => ["sentadilla-trasera", "hip-thrust", "peso-muerto-rumano"].includes(x)), `${t}${b} ${m}: sin gimnasio`);
  if (m === "nada") assert.ok(!/mochila|mancuerna|barra/.test(s.items.map((i) => i.nombre).join()), `${t}${b} sin peso`);
}
assert.ok(monta("A", 2, "gimnasio").slugs.includes("sentadilla-trasera"));
assert.ok(!monta("B", 1, "casa").slugs.includes("pistol-squat") && monta("B", 2, "casa").slugs.includes("pistol-squat"));

// ── Imágenes ──
const slugs = new Set(EJERCICIOS.map((e) => e.slug));
const todos = [...SESIONES.calentamiento, ...Object.values(SESIONES.A).flat(), ...SESIONES.B, ...SESIONES.T, SESIONES.pivote];
assert.ok(todos.length > 45);
for (const i of todos) assert.ok(i.slugs.length && i.slugs.every((s) => slugs.has(s)), `sin imagen: ${i.nombre}`);
for (const s of SUSTITUCIONES.slice(0, 3)) assert.ok(s.slugs_a.length, `sustitución sin imagen: ${s.a}`);
for (const e of EJERCICIOS) assert.equal(readFileSync(new URL(`../plan/ejercicios/${e.slug}.png`, import.meta.url)).subarray(1, 4).toString(), "PNG");
for (const [t, s] of [["Nórdico excéntrico", "nordico"], ["NORDICO COMPLETO", "nordico"], ["Sentadilla sin peso", "sentadilla-goblet"], ["¿cómo se hace el nórdico?", "nordico"], ["peso muerto rumano a una pierna con mochila", "peso-muerto-rumano-una-pierna"], ["press banca", null]]) assert.equal(P.buscaEjercicio(t), s, t);
assert.equal(PLAN_MD, readFileSync(new URL("../plan/piernas-temporada.md", import.meta.url), "utf8"), "plan-datos.js al día");
assert.deepEqual([1, 10, 11, 12, 21].map((n) => albumes(Array(n).fill("x")).map((g) => g.length).join("+")), ["1", "10", "6+5", "6+6", "7+7+7"]);

// ── Avisos de la mañana, con red simulada ──
const kv = new Map([[KEY_CONFIG, AJ]]), vacia = () => { kv.clear(); kv.set(KEY_CONFIG, AJ); };
const store = { get: async () => null, add: async () => {}, getJson: async (k) => structuredClone(kv.get(k) ?? null), putJson: async (k, v) => void kv.set(k, structuredClone(v)) };
const env = { INTERVALS_API_KEY: "k", INTERVALS_ATHLETE_ID: "i1", ANTHROPIC_API_KEY: "a", TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "7", PUBLIC_URL: "https://w" };
let tg = [], acts = [], well = [], claude = [], pedido = [], idsCaducados = false;
globalThis.fetch = async (url, init = {}) => {
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
  if (url.includes("api.telegram.org")) {
    const b = JSON.parse(init.body), m = url.split("/").pop();
    if (m === "sendChatAction") return json({ ok: true });
    const fotos = b.media?.map((x) => x.media) || (b.photo ? [b.photo] : []);
    if (idsCaducados && fotos.some((f) => f.startsWith("id:"))) return json({ ok: false }, 400);
    tg.push({ m, ...b });
    const res = fotos.map((f) => ({ photo: [{ file_id: "mini" }, { file_id: f.startsWith("id:") ? f : "id:" + f.split("/").pop() }] }));
    return json({ ok: true, result: m === "sendMediaGroup" ? res : res[0] || {} });
  }
  if (url.includes("anthropic")) { pedido.push(JSON.parse(init.body)); return json(claude.shift()); }
  if (url.includes("/wellness?")) return json(well);
  if (url.includes("/activities?oldest")) return json(acts);
  return json([]);
};
const aviso = async (iso, opts = {}) => { tg = []; return runAviso(env, { store, now: Date.parse(iso), ...opts }); };
kv.set(P.KEY_PLAN, vacas());
well = bien("2026-12-28");
assert.equal(await aviso("2026-12-28T08:20:00Z"), null, "antes de las 9:30");
assert.deepEqual(await aviso("2026-12-28T08:30:00Z"), { enviado: "A" });
assert.equal(tg[0].m, "sendMessage");
assert.match(tg[0].text, /Sesión A · semana 1/);
assert.deepEqual(tg.slice(1).map((x) => [x.m, x.media.length]), [["sendMediaGroup", 6], ["sendMediaGroup", 6]]);
assert.equal(tg[1].media[0].media, "https://w/movilidad-tobillo-pared.png");
assert.match(tg[1].media[0].caption, /^Movilidad de tobillo/);
assert.equal(await aviso("2026-12-28T08:40:00Z"), null, "uno al día");
kv.set(P.KEY_PLAN, vacas({ sesiones: S("A 2026-12-28") })); well = bien("2026-12-29");
assert.equal(await aviso("2026-12-29T08:30:00Z"), null, "piernas en las últimas 48 h");
well = [];
assert.deepEqual(await aviso("2026-12-30T08:30:00Z"), { esperando: "sueño de hoy" });
assert.deepEqual(await aviso("2026-12-30T09:30:00Z"), { enviado: "B" });
assert.ok(tg.at(-1).media.some((x) => x.media === "id:split-squat-bulgaro.png"), "reutiliza el file_id");
idsCaducados = true;
kv.delete(P.KEY_AVISO);
await aviso("2026-12-30T09:40:00Z");
assert.ok(tg.at(-1).media.every((x) => x.media.startsWith("https://")), "file_id caducado: vuelve a la URL");
idsCaducados = false;
assert.equal(await aviso("2026-12-26T09:00:00Z"), null, "antes de empezar el plan no propone");

// Temporada: el martes la A; el domingo la T solo tras un partido duro; pregunta por el parón sin cambiar de modo
const bb = (f, l) => ({ id: f, type: "Walk", name: "Baloncesto", start_date_local: `${f}T21:30:00`, icu_training_load: l });
const av = (hoy, l) => P.decidirAviso({ hoy, estado: temporada(), wellness: bien(hoy), actividades: l });
assert.equal(av(MA, [bb(LU, 70)]).decision.sesion, "A");
assert.equal(av(DO, [bb(SA, 85)]).decision.sesion, "T");
assert.equal(av(DO, [bb(SA, 50)]), null);
for (const d of [LU, MI, JU, VI, SA]) assert.equal(av(d, [bb(P.suma(d, -1), 90)]), null, d);
vacia(); kv.set(P.KEY_PLAN, temporada()); acts = [bb("2027-01-05", 70)]; well = bien(LU);
assert.deepEqual(await aviso(`${LU}T08:30:00Z`), { enviado: "parón" });
assert.match(tg[0].text, /parón/);
assert.equal(kv.get(P.KEY_PLAN).modo, "temporada");
well = bien(MA);
assert.deepEqual(await aviso(`${MA}T08:30:00Z`), { enviado: "A" });
assert.match(tg[0].text, /^Buenos días, Alex\./);
assert.ok(!/parón/.test(tg[0].text), "no pregunta por el parón cada día");

// ── Chat ──
const text = (t) => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const tool = (...l) => ({ stop_reason: "tool_use", content: l.map(([name, input], i) => ({ type: "tool_use", id: `u${i}`, name, input })) });
let uid = 1;
const di = async (t, ...r) => { tg = []; pedido = []; claude = r; await atiende(env, store, { lee: async () => [], guarda: async () => {} }, { fecha: Date.now() / 1000, texto: t, imagenes: [] }); };
const hoy = new Date(Date.now()).toLocaleDateString("sv", { timeZone: "Europe/Madrid" });
vacia(); kv.set(P.KEY_PLAN, est()); acts = []; well = bien(hoy);
await di("¿qué hago hoy?", tool(["recomendar_entreno", {}]), text("Toca A"));
assert.deepEqual(tg.map((x) => x.m), ["sendMessage", "sendMessage", "sendMediaGroup", "sendMediaGroup"]);
assert.equal(tg[0].text, "Toca A"); assert.match(tg[1].text, /^Sesión A/);
assert.ok(pedido[0].system[0].text.includes(PLAN_MD) && !pedido[0].system[0].text.includes("Hip 90/90"), "el plan original no va en cada llamada");
assert.equal(kv.get(P.KEY_PLAN).propuesta, hoy);
const abiertoMeteo = globalThis.fetch;
globalThis.fetch = async (u, i) => (u.includes("open-meteo") ? new Response(JSON.stringify(horas(P.suma(hoy, 1)))) : abiertoMeteo(u, i));
await di("¿y mañana trail?", tool(["recomendar_entreno", { tipo: "trail", manana: true }]), text("Sí"));
assert.deepEqual([tg.length, /^Trail por el valle/.test(tg[1].text)], [2, true]);
globalThis.fetch = abiertoMeteo;
await di("hoy no", tool(["actualizar_plan", { rechaza_hoy: true }]), text("Vale"));
assert.equal(kv.get(P.KEY_PLAN).rechazada, hoy); assert.equal(tg.length, 1);
await di("Hecho", tool(["registrar_sesion", { tipo: "A", cargas: [{ ejercicio: "búlgaro", series: 3, reps: "8", kg: 12, completado: true }] }], ["registrar_dolor", { zona: "Rodilla", nota: 0 }], ["actualizar_plan", { vacaciones_hasta: P.suma(hoy, 9), material: "nada" }]), text("Apuntado"));
const e = kv.get(P.KEY_PLAN);
assert.deepEqual([e.sesiones, e.cargas["split-squat-bulgaro"].kg, e.dolor, e.material, e.hasta], [[{ fecha: hoy, tipo: "A" }], 12, [], "nada", P.suma(hoy, 9)]);
await di("¿cómo se hace el nórdico?", tool(["ver_ejercicio", { nombre: "nórdico" }]), text("Así"));
assert.deepEqual([tg[1].m, tg[1].photo], ["sendPhoto", "id:nordico.png"]);
assert.match(pedido[1].messages.at(-1).content[0].content, /Ficha original/);
await di("x", tool(["registrar_sesion", { tipo: "Z" }], ["registrar_dolor", { zona: "a", nota: 12 }], ["actualizar_plan", { vacaciones_hasta: "mañana" }]), text("?"));
assert.ok(pedido[1].messages.at(-1).content.every((x) => x.is_error));

// ── Feedback de la fuerza ──
const ini = new Date(Date.now() - 2 * 3600e3).toISOString();
acts = [{ id: "i9", type: "WeightTraining", name: "Fuerza", start_date: ini, start_date_local: `${hoy}T00:00:01`, elapsed_time: 3000 }];
const fb = async () => { claude = [text("Bien")]; pedido = []; tg = []; const r = await runCoach(env, { store, log() {} }); assert.deepEqual(r.errores, []); return JSON.parse(pedido[0].messages[0].content.split("\n\n")[1]); };
let p = await fb();
assert.equal(p.sesion_de_fuerza, true); assert.equal(p.cargas_de_esta_sesion["split-squat-bulgaro"].kg, 12); assert.equal(p.plan_piernas.semana, 1);
kv.set(P.KEY_PLAN, est()); p = await fb();
assert.equal(p.cargas_de_esta_sesion, null, "sin cargas: las pide");
assert.ok(pedido[0].system.includes(PLAN_MD));
console.log("✅ Todas las pruebas del plan pasan");
