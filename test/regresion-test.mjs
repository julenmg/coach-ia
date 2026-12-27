// Lo que el entrenador ya hacía antes de tener módulos, comprobado desde fuera: cron, /run y Telegram.
//   node test/regresion-test.mjs                → este código
//   node test/regresion-test.mjs --raiz=<ruta>  → otra versión, para comprobar que las pruebas la describen bien
//   añade --graba para guardar test/referencia.json con lo que hace esa versión
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { RAIZ, di, dia, mundo, registro, texto, usa, webhookSecret } from "./simulador.mjs";

const pruebas = [], prueba = (nombre, f) => pruebas.push([nombre, f]);
const LUNES = "2027-01-11", MARTES = "2027-01-12", MIERCOLES = "2027-01-13";
const plan = (x) => ({ "plan:estado": { inicio: "2027-01-04", modo: "temporada", hasta: null, vuelta: null, material: "gimnasio", lugar: "casa", sesiones: [], cargas: {}, dolor: [], excepciones: {}, rechazada: null, propuesta: null, ...x } });
const VACAS = { modo: "vacaciones", hasta: "2027-01-31", lugar: "pueblo" };
const nado = { id: "i10", name: "Natación", type: "Swim", distance: 1800, pool_length: 25, icu_training_load: 40 };
const trail = { id: "i11", name: "Trail", type: "TrailRun", distance: 11000, total_elevation_gain: 600, icu_training_load: 90 };
const pesas = { id: "i12", name: "Fuerza", type: "WeightTraining" }, basket = { id: "i13", name: "Baloncesto", type: "Walk", icu_training_load: 85 };
const pBasket = { id: "PB", sport: "OTHER", detailed_sport_info: "OTHER_INDOOR" }, pNado = { id: "PS", sport: "SWIMMING", detailed_sport_info: "POOL_SWIMMING" };
const TARDE = `${MARTES}T19:00:00Z`, MANANA = `${MARTES}T08:45:00Z`;

// ───────────── entrada ─────────────
prueba("la dirección principal responde y /run pide la clave", async () => {
  const w = mundo({ cuando: TARDE });
  assert.match(await (await w.pide("/")).text(), /activo/);
  for (const q of ["/run", "/run?key=mala", "/run?key="]) assert.equal((await w.pide(q)).status, 401, q);
  delete w.env.RUN_KEY;
  assert.equal((await w.pide("/run?key=undefined")).status, 401);
  assert.equal(await w.escribe("hola", { secreto: "x" }), 401, "sin RUN_KEY no hay chat");
  assert.equal(w.salidas.length, 0);
});
prueba("el secreto del webhook no cambia: si cambiara, el bot dejaría de contestar", async () => {
  assert.equal(await webhookSecret("clave-run"), "ed64aec5b75645f42b1b6f49c9d25ce3619474d274b12bde690c329877fcb979");
});
prueba("sin una clave, /run dice cuál falta", async () => {
  const w = mundo({ cuando: TARDE, env: { INTERVALS_API_KEY: " " } }), r = await w.pide("/run?key=clave-run&dry=1");
  assert.equal(r.status, 500); assert.match((await r.json()).error, /INTERVALS_API_KEY/);
});
prueba("el bot solo contesta a su dueño, en privado, y una vez por mensaje", async () => {
  const w = mundo({ cuando: TARDE });
  assert.equal(await w.escribe("hola", { secreto: "malo" }), 401);
  await w.escribe("hola", { chat: 8 }); await w.escribe("hola", { type: "group" });
  assert.equal(w.salidas.length, 0);
  await w.escribe("hola", { id: 50 }); await w.escribe("hola", { id: 50 });
  assert.equal(w.mensajes.length, 1);
});

// ───────────── análisis ─────────────
prueba("carrera: análisis con zonas, historial, bienestar, perfil y enlace", async () => {
  const w = await mundo({ cuando: TARDE, acts: [{ ...trail, hace: 3, description: "Con calor" }, { ...nado, hace: 60 }], claude: [texto("Muy **bien**")] }).cron();
  assert.deepEqual(w.mensajes, ["🏃 Trail · 2027-01-12 17:00\n\nMuy bien\n\nhttps://intervals.icu/activities/i11"]);
  const d = w.datos();
  assert.deepEqual([d.perfil_atleta, d.fc_max_configurada, d.notas_del_atleta], ["Perfil de prueba", 190, "Con calor"]);
  assert.equal(d.frecuencia_cardiaca.fc_max, 159, "descarta los picos imposibles");
  assert.equal(Object.values(d.frecuencia_cardiaca.pct_tiempo_por_zona_fcmax).length, 5);
  assert.equal(d.frecuencia_cardiaca.por_tramos.cada_segundos, 60);
  assert.deepEqual(d.ultimas_2_semanas.map((h) => h.nombre), ["Natación"], "el historial no repite la sesión");
  assert.deepEqual([d.bienestar_ultimos_7_dias.length, d.bienestar_ultimos_7_dias[0].forma_tsb], [4, -5]);
  assert.match(d.calendario.hoy, /^martes, 12 de enero/);
  assert.equal(d.splits_natacion, undefined);
  const [e] = w.escrituras;
  assert.ok(e.m === "PUT" && e.url.endsWith("/activity/i11") && e.body.description === "Con calor\n\n🤖 Coach IA\nMuy **bien**", "conserva lo que había en la descripción");
  assert.equal(w.ttl["done:i11"], 90 * 86400);
  assert.deepEqual(w.json("chat:analisis").map((x) => [x.id, x.analisis]), [["i11", "Muy **bien**"]]);
  await w.nuevo().cron(); assert.equal(w.mensajes.length + w.preguntas.length, 0, "no repite");
});
prueba("las instrucciones del análisis incluyen las reglas de siempre", async () => {
  const w = await mundo({ cuando: TARDE, acts: [{ ...trail, hace: 3 }], polar: [] }).cron(), { system, max_tokens, model } = w.preguntas[0];
  for (const t of ["entrenador personal", "Veredicto", "220 palabras", "artefacto", "diagnósticos médicos", "falta de distancia", "calendario", "notas_guardadas", "día de partido", "sesion_de_fuerza", "carga_cardio_polar", "PLAN DE PIERNAS", "## 4. Sesión A"]) assert.ok(system.includes(t), t);
  assert.deepEqual([max_tokens, model], [8000, "claude-sonnet-5-5"]);
});
prueba("los ajustes del panel se respetan", async () => {
  const w = await mundo({ cuando: TARDE, acts: [{ ...trail, hace: 3 }, { ...nado, hace: 5 }, { ...pesas, hace: 40 }], env: { WRITE_DESCRIPTION: "0", MAX_PER_RUN: "1", ANTHROPIC_MODEL: "claude-haiku-5-5", COACH_SYSTEM_PROMPT: "Sé breve", MAX_AGE_HOURS: "24" } }).cron();
  assert.deepEqual([w.mensajes.length, w.escrituras.length, w.preguntas[0].model], [1, 0, "claude-haiku-5-5"]);
  assert.match(w.preguntas[0].system, /^Sé breve/);
  await w.cron(); await w.cron(); await w.cron();
  assert.deepEqual(w.mensajes.map((m) => m.split(" · ")[0]), ["🏊 Natación", "🏃 Trail"], "de la más antigua a la más nueva, y nada de hace más de 24 h");
});
prueba("sesiones viejas, ya comentadas o sin pulso", async () => {
  const w = await mundo({ cuando: TARDE, acts: [{ ...trail, hace: 60 }, { ...nado, hace: 5, description: "🤖 Coach IA\nYa" }, { ...pesas, hace: 4 }], streams: { i12: [] } }).cron();
  assert.equal(w.mensajes.length, 1); assert.deepEqual(w.datos().frecuencia_cardiaca, { fuente: "Sin datos de FC" });
});
prueba("si algo falla se reintenta, y lo demás sigue", async () => {
  const w = mundo({ cuando: TARDE, acts: [{ ...trail, hace: 3 }], polar: [] });
  for (const c of ["api.anthropic.com", "/sendMessage"]) { w.caidos.add(c); await w.cron(); assert.ok(!w.kv.has("done:i11"), c); w.caidos.clear(); }
  for (const c of ["/wellness", "/streams.json", "polaraccesslink", "/activity/i11"]) w.caidos.add(c);
  await w.nuevo().cron();
  assert.ok(w.mensajes.length === 1 && w.kv.has("done:i11"), "sin bienestar, sin pulso, sin Polar y sin poder escribir la descripción, comenta igual");
  assert.ok(!registro.some((l) => /clave-/.test(l)), "ninguna clave en el registro");
});
prueba("un mensaje largo se parte", async () => {
  const w = await mundo({ cuando: TARDE, acts: [{ ...trail, hace: 3 }], claude: [texto("a".repeat(9000))] }).cron();
  assert.ok(w.mensajes.length === 3 && w.mensajes.every((m) => m.length <= 3900));
});
prueba("/run?dry=1 no envía ni guarda nada, y con id sirve para una sesión antigua", async () => {
  const antigua = { ...trail, id: "i99", start_date: "2026-10-01T10:00:00Z", start_date_local: "2026-10-01T12:00:00", elapsed_time: 3600 };
  const w = mundo({ cuando: TARDE, acts: [{ ...trail, hace: 3 }] }); w.acts.push(antigua);
  const antes = JSON.stringify([...w.kv]);
  const r = await w.run("dry=1"), s = await w.run("dry=1&id=i99");
  assert.deepEqual([r.procesadas[0].id, r.procesadas[0].dry_run, s.procesadas[0].id], ["i11", true, "i99"]);
  assert.match(r.procesadas[0].mensaje, /^🏃 Trail/);
  assert.equal(w.mensajes.length + w.escrituras.length, 0); assert.equal(JSON.stringify([...w.kv]), antes);
  await w.run("id=i99"); assert.equal(w.mensajes.length, 1, "sin dry se envía");
});

// ───────────── natación, baloncesto y Polar ─────────────
prueba("natación: junta el pulso del sensor con los largos del reloj", async () => {
  const w = await mundo({ cuando: TARDE, acts: [{ ...nado, hace: 2 }], polar: [{ ...pNado, hace: 2 }] }).cron(), d = w.datos();
  assert.match(d.frecuencia_cardiaca.fuente, /largos del reloj/); assert.ok(d.frecuencia_cardiaca.fc_min >= 120, "pulso del sensor, no el de la muñeca");
  assert.deepEqual([d.splits_natacion.cada_metros, d.splits_natacion.splits.length, d.splits_natacion.splits[0].tiempo_s], [100, 17, 200]);
});
prueba("natación sin el sensor: espera 6 h, o lo que digan los ajustes", async () => {
  const w = await mundo({ cuando: TARDE, acts: [{ ...nado, hace: 2 }], polar: [] }).cron();
  assert.equal(w.mensajes.length, 0); assert.equal((await w.run("dry=1")).esperando[0].id, "i10");
  w.avanza(6); await w.cron(); assert.equal(w.mensajes.length, 1);
  assert.match(w.datos().frecuencia_cardiaca.fuente, /reloj/);
  const ya = await mundo({ cuando: TARDE, acts: [{ ...nado, hace: 2 }], polar: [], env: { SWIM_WAIT_HOURS: "0" } }).cron();
  assert.equal(ya.mensajes.length, 1);
  assert.equal((await mundo({ cuando: TARDE, acts: [{ ...nado, hace: 2 }] }).cron()).mensajes.length, 1, "sin Polar no espera");
});
prueba("baloncesto sin reloj: lo comenta desde Polar y lo sube a las 3 h, una vez", async () => {
  const w = await mundo({ cuando: TARDE, polar: [{ ...pBasket, hace: 2 }] }).cron();
  assert.match(w.mensajes[0], /^🏀 Baloncesto · 2027-01-12 18:00\n\nTexto$/);
  assert.match(w.datos().sesion.type, /^Solo (sensor de pulso|Verity Sense)$/);
  assert.deepEqual([w.datos().sesion.carga_cardio_polar, w.datos().frecuencia_cardiaca.muestras], [90.5, 3600]);
  assert.equal(w.escrituras.length, 0);
  w.avanza(2.9); await w.cron(); assert.equal(w.escrituras.length, 0, "antes de 3 h espera la copia");
  w.avanza(0.2); await w.cron(); await w.cron();
  assert.equal(w.mensajes.length, 1); assert.deepEqual(w.escrituras.map((e) => [e.m, new URL(e.url).search, e.body.archivo.replace(/^.*_/, "")]), [["POST", "?name=Baloncesto", "PB.fit"]]);
});
prueba("baloncesto: con copia en intervals.icu no duplica, y se puede desactivar la subida", async () => {
  const w = await mundo({ cuando: TARDE, acts: [{ ...basket, hace: 2 }], polar: [{ ...pBasket, hace: 2 }] }).cron();
  w.avanza(4); await w.cron();
  assert.equal(w.mensajes.length, 1); assert.match(w.datos().frecuencia_cardiaca.fuente, /Verity|sensor de pulso \(/i); assert.ok(!w.escrituras.some((e) => e.m === "POST"));
  const n = await mundo({ cuando: TARDE, polar: [{ ...pBasket, hace: 2 }], env: { UPLOAD_POLAR_ONLY: "0", POLAR_ONLY_NAME: "Pachanga" } }).cron();
  n.avanza(4); await n.cron(); assert.match(n.mensajes[0], /Pachanga/); assert.equal(n.escrituras.length, 0);
});
prueba("Polar: la natación suelta no se comenta, otros deportes sí, y nada de hace más de 48 h", async () => {
  const w = await mundo({ cuando: TARDE, polar: [{ ...pNado, hace: 3 }, { id: "PR", sport: "RUNNING", hace: 6 }, { ...pBasket, hace: 60 }] }).cron();
  assert.equal(w.mensajes.length, 1); assert.match(w.mensajes[0], /^🏃 (Sensor de pulso|Verity Sense) · running · 2027/);
  assert.match((await mundo({ cuando: TARDE, polar: [{ id: "PQ", sport: "BASKETBALL", hace: 3 }] }).cron()).mensajes[0], /^🏀 Baloncesto · /);
});
prueba("fuerza: usa las cargas apuntadas ese día, o las pide", async () => {
  const w = await mundo({ cuando: TARDE, acts: [{ ...pesas, hace: 3 }], kv: plan({ cargas: { "hip-thrust": { fecha: MARTES, kg: 60 }, nordico: { fecha: LUNES, kg: 1 } } }) }).cron();
  assert.deepEqual([w.datos().sesion_de_fuerza, w.datos().cargas_de_esta_sesion], [true, { "hip-thrust": { fecha: MARTES, kg: 60 } }]);
  assert.equal(w.datos().plan_piernas.baloncesto_proximos_7_dias["2027-01-14"], "entreno");
  assert.equal((await mundo({ cuando: TARDE, acts: [{ ...pesas, hace: 3 }] }).cron()).datos().cargas_de_esta_sesion, null);
});

// ───────────── propuesta de la mañana ─────────────
prueba("por la mañana propone la sesión del día, con fotos, una vez y de 9:30 a 12:00", async () => {
  const w = mundo({ cuando: `${MARTES}T08:20:00Z`, kv: plan(), acts: [{ ...basket, hace: 13 }], env: { MAX_AGE_HOURS: "1" } });
  await w.cron(); assert.equal(w.mensajes.length, 0, "a las 9:20 no");
  w.avanza(0.2); await w.cron(); await w.cron();
  assert.equal(w.mensajes.length, 1); assert.match(w.mensajes[0], /^Buenos días, Alex\. Hoy te propongo la sesión A\.[\s\S]*Sesión A · semana 1/);
  const fotos = w.a("/sendMediaGroup").flatMap((s) => s.body.media);
  assert.ok(fotos.length === 12 && fotos.every((f) => f.media.startsWith("https://w.example/") && f.caption));
  assert.equal(w.json("plan:aviso").tipo, "A"); assert.equal(Object.keys(w.json("plan:fotos:1")).length, 12);
  assert.equal((await mundo({ cuando: `${MARTES}T11:05:00Z`, kv: plan() }).cron()).mensajes.length, 0, "a las 12:05 ya no");
});
prueba("vacaciones con monte y buen tiempo: trail; con lluvia: gimnasio", async () => {
  const x = { cuando: `${MIERCOLES}T08:45:00Z`, kv: plan(VACAS) };
  const w = await mundo(x).cron(); assert.match(w.mensajes[0], /te propongo monte[\s\S]*Trail por el valle · 10-12 km[\s\S]*152 pulsaciones/);
  assert.match(w.a("open-meteo")[0].url, /latitude=42\.6&longitude=0\.52/);
  assert.match((await mundo({ ...x, cielo: { precipitation: 2 } }).cron()).mensajes[0], /Hoy te propongo la sesión/);
  const sin = mundo(x); sin.caidos.add("open-meteo"); await sin.cron(); assert.match(sin.mensajes[0], /propongo la sesión/, "sin previsión tampoco manda al monte");
});
prueba("espera al sueño de hoy hasta las 10:30 y, si ha dormido mal, no propone la fuerte", async () => {
  const w = await mundo({ cuando: MANANA, kv: plan(), acts: [{ ...basket, hace: 13 }], env: { MAX_AGE_HOURS: "1" }, wellness: [] }).cron();
  assert.equal(w.mensajes.length, 0); w.avanza(1); await w.cron(); assert.match(w.mensajes[0], /Aún no veo tu sueño/);
  const mal = await mundo({ cuando: MANANA, kv: plan(), acts: [{ ...basket, hace: 13 }], env: { MAX_AGE_HOURS: "1" }, wellness: [{ id: MARTES, sleepSecs: 4 * 3600 }] }).cron();
  assert.match(mal.mensajes[0], /sesión T[\s\S]*Has dormido 4 h/);
});
prueba("pregunta por el parón sin baloncesto; con dolor quita los saltos; /run?plan=1 solo lo enseña", async () => {
  assert.match((await mundo({ cuando: `${MIERCOLES}T08:45:00Z`, kv: plan() }).cron()).mensajes[0], /parón/);
  const w = mundo({ cuando: MANANA, kv: plan({ dolor: [{ zona: "rodilla", nota: 5, fecha: LUNES, desde: LUNES }] }), acts: [{ ...basket, hace: 13 }] });
  const r = await w.run("plan=1"); assert.match(r.texto, /Hoy sin saltos/); assert.ok(!r.slugs.includes("pogos"));
  assert.equal(w.mensajes.length, 0); assert.ok(!w.kv.has("plan:aviso"));
});
prueba("un fallo en el análisis no impide la propuesta", async () => {
  const w = mundo({ cuando: MANANA, kv: plan(), acts: [{ ...basket, hace: 13 }] }); w.caidos.add("api.anthropic.com");
  await w.cron(); assert.match(w.mensajes[0], /sesión A/);
});

// ───────────── chat ─────────────
const charla = async (x, mensaje, ...usos) => { const w = mundo({ cuando: `${MARTES}T11:00:00Z`, ...x, claude: [...usos.map((u) => usa(...u)), texto("Vale")] }); await w.escribe(mensaje); return w; };
prueba("contesta con el contexto completo y recuerda la conversación", async () => {
  const w = await charla({ kv: { ...plan(), "chat:notas": [{ id: 3, fecha: LUNES, texto: "Gemelo" }], "chat:analisis": [{ id: "i1", fecha: LUNES, nombre: "X", analisis: "Guardado" }], "plan:aviso": { fecha: MARTES, texto: "Propuesta de hoy" } }, acts: [{ ...trail, hace: 5, description: "🤖 Coach IA\nEn la descripción" }] }, "¿Qué tal voy?");
  assert.deepEqual(w.mensajes, ["Vale"]);
  const [reglas, datos] = w.preguntas[0].system.map((s) => s.text);
  for (const t of ["Perfil de prueba", "Gemelo", "Guardado", "En la descripción", "Propuesta de hoy", '"desnivel_m":600', '"ritmo":"5:27 min/km"', '"fc_max_configurada":190', "plan_piernas"]) assert.ok(datos.includes(t), t);
  for (const t of ["guardar_nota", "resumen_mensual", "recomendar_entreno", "Benasque (por el valle)", "ver_ejercicio", "rechaza_hoy", "TRAMOS", "FOTOS", "chasquido", "PLAN DE PIERNAS", "## 4. Sesión A"]) assert.ok(reglas.includes(t), t);
  for (const t of ["guardar_nota", "borrar_nota", "resumen_mensual", "buscar_sesiones", "recomendar_entreno", "ver_ejercicio", "actualizar_plan", "registrar_sesion", "registrar_dolor", "cambiar_baloncesto", "guardar_tramo", "comparar_tramo", "listar_tramos", "borrar_tramo"]) assert.ok(w.preguntas[0].tools.some((h) => h.name === t), t);
  await w.nuevo().escribe("¿Y mañana?");
  assert.deepEqual(w.preguntas[0].messages.map((m) => m.role), ["user", "assistant", "user"]); assert.equal(w.ttl["chat:estado"], 30 * 86400);
});
prueba("/start, /notas, /nuevo y el tope diario", async () => {
  const w = mundo({ cuando: TARDE, kv: { "chat:notas": [{ id: 1, fecha: LUNES, texto: "Gemelo" }] }, env: { CHAT_MAX_PER_DAY: "2" } });
  await w.escribe("/start"); await w.escribe("/notas"); assert.match(w.mensajes[0], /^Hola[\s\S]*\/notas[\s\S]*\/nuevo/); assert.match(w.mensajes[1], /1\. Gemelo/);
  await w.escribe("a"); await w.escribe("b"); await w.escribe("c"); assert.match(w.mensajes.at(-1), /tope de 2/); assert.equal(w.preguntas.length, 2);
  await w.escribe("/nuevo"); assert.deepEqual([w.json("chat:estado").hist, w.json("chat:notas").length], [[], 1]);
  w.avanza(24); await w.nuevo().escribe("d"); assert.equal(w.preguntas[0].messages.length, 1, "al día siguiente vuelve a contestar, y desde cero");
});
prueba("la conversación guarda 20 mensajes y las notas llegan a 30", async () => {
  const w = mundo({ cuando: TARDE, kv: { "chat:notas": Array.from({ length: 30 }, (_, i) => ({ id: i + 1, fecha: LUNES, texto: "n" })) } });
  for (let i = 0; i < 12; i++) await w.escribe(`m${i}`);
  assert.equal(w.json("chat:estado").hist.length, 20);
  w.nuevo().claude.push(usa(["guardar_nota", { texto: "otra" }]), usa(["borrar_nota", { id: 5 }], ["guardar_nota", { texto: "otra" }]), texto("Vale")); await w.escribe("apunta");
  assert.ok(w.vuelta(1)[0].is_error); assert.deepEqual([w.json("chat:notas").length, w.json("chat:notas").at(-1).texto], [30, "otra"]);
});
prueba("con Claude, intervals.icu o las fotos caídos, avisa o sigue", async () => {
  const w = mundo({ cuando: TARDE }); w.caidos.add("api.anthropic.com"); await w.escribe("hola"); assert.match(w.mensajes[0], /no he podido contestarte/); assert.deepEqual(w.json("chat:estado").hist, []);
  w.caidos.clear(); w.caidos.add("intervals.icu"); await w.nuevo().escribe("hola"); assert.deepEqual(w.mensajes, ["Texto"]); assert.match(w.preguntas[0].system[1].text, /no responde/);
});
prueba("historial: resumen por meses y búsqueda por deporte", async () => {
  const w = await charla({ acts: [{ ...nado, hace: 30 }, { ...basket, hace: 50 }, { ...trail, hace: 80 }] }, "¿?", [["resumen_mensual"], ["buscar_sesiones", { desde: "2027-01-01", hasta: "2027-01-31", deporte: "baloncesto" }], ["buscar_sesiones", { desde: "ayer", hasta: "hoy" }]]);
  const [a, b, c] = w.vuelta(1);
  assert.deepEqual(JSON.parse(a.content).map((x) => x.deporte).sort(), ["baloncesto", "carrera", "natacion"]); assert.equal(JSON.parse(b.content).total, 1); assert.ok(c.is_error);
});
prueba("recomendar: la sesión que toca con fotos, trail en vacaciones, y nunca la fuerte en día de partido", async () => {
  let w = await charla({ kv: plan() }, "¿qué hago?", [["recomendar_entreno"]]);
  assert.equal(JSON.parse(w.vuelta(1)[0].content).se_enviara, "sesión A"); assert.match(w.mensajes[1], /^Sesión A/); assert.equal(w.a("/sendMediaGroup").length, 2); assert.equal(w.json("plan:estado").propuesta, MARTES);
  w = await charla({ kv: plan(VACAS) }, "¿monte?", [["recomendar_entreno", { tipo: "trail", manana: true }]]);
  assert.match(w.mensajes[1], /^Trail por el valle/); assert.equal(w.json("plan:estado").propuesta, null);
  // El jueves sin entreno: faltan menos de 48 h para el partido federado del sábado, así que solo trail corto
  w = await charla({ kv: plan({ lugar: "pueblo", excepciones: { "2027-01-14": "nada" } }), cuando: "2027-01-14T11:00:00Z" }, "¿monte?", [["recomendar_entreno", { tipo: "trail" }]]);
  assert.match(w.mensajes[1], /^Trail por el valle · 6-8 km/); assert.match(w.vuelta(1)[0].content, /48 h para el partido federado/);
  w = await charla({ kv: plan(), cuando: "2027-01-16T11:00:00Z" }, "quiero la A", [["recomendar_entreno", { tipo: "A" }]]);
  assert.deepEqual([JSON.parse(w.vuelta(1)[0].content).se_enviara, w.mensajes.length], ["nada", 1]);
});
prueba("plan: ejercicios, cargas, dolor, modo, lugar, baloncesto y rechazo", async () => {
  const w = await charla({ kv: plan() }, "cambios", [["ver_ejercicio", { nombre: "nórdico" }], ["registrar_sesion", { tipo: "A", cargas: [{ ejercicio: "búlgaro", kg: 12, completado: true }] }], ["registrar_dolor", { zona: "Rodilla", nota: 4 }], ["cambiar_baloncesto", { fecha: "2027-01-14", que: "nada" }], ["actualizar_plan", { modo: "vacaciones", lugar: "pueblo", material: "casa", rechaza_hoy: true }], ["actualizar_plan", { lugar: "luna" }], ["inventada"]]);
  const e = w.json("plan:estado"), v = w.vuelta(1);
  assert.deepEqual([e.sesiones, e.cargas["split-squat-bulgaro"].kg, e.dolor[0].nota, e.excepciones, e.modo, e.lugar, e.material, e.rechazada], [[{ fecha: MARTES, tipo: "A" }], 12, 4, { "2027-01-14": "nada" }, "vacaciones", "pueblo", "casa", MARTES]);
  assert.match(v[0].content, /Ficha original/); assert.deepEqual(v.map((x) => !!x.is_error), [false, false, false, false, false, true, true]); assert.match(w.a("/sendPhoto")[0].body.photo, /nordico\.png$/);
  await w.nuevo().escribe("/nuevo"); assert.deepEqual(w.json("plan:estado"), e, "empezar de cero no borra el plan");
});
prueba("tramos: guardar, comparar, listar y borrar desde el chat", async () => {
  const G = 111195, n = 1500, t = Array.from({ length: n }, (_, i) => i), lat = t.map((i) => 30 + (i * 2) / G);
  const s = [{ type: "time", data: t }, { type: "latlng", data: lat, data2: t.map(() => -40) }, { type: "altitude", data: t.map((i) => i / 5) }, { type: "distance", data: t.map((i) => i * 2) }, { type: "heartrate", data: t.map(() => 150) }];
  const w = await charla({ acts: [{ ...trail, hace: 5, stream_types: ["time", "latlng"] }, { ...trail, id: "i14", hace: 80, stream_types: ["time", "latlng"] }], streams: { i11: s, i14: s } }, "tramo",
    [["guardar_tramo", { nombre: "Cuesta", actividad_id: "i11", inicio: "5:00", fin: "15:00" }]], [["comparar_tramo", { nombre: "cuesta" }], ["listar_tramos"]]);
  assert.equal(JSON.parse(w.vuelta(1)[0].content).en_esa_actividad.tiempo, "10:00");
  const r = JSON.parse(w.vuelta(2)[0].content); assert.deepEqual(r.pasadas.map((p) => [p.id, p.fc_media]), [["i11", 150], ["i14", 150]]);
  await w.nuevo().escribe("otra"); assert.match(w.preguntas[0].system[1].text, /"tramos_guardados":\["Cuesta"\]/);
  w.claude.push(usa(["borrar_tramo", { nombre: "Cuesta" }]), texto("Vale")); await w.escribe("borra"); assert.ok(![...w.kv.keys()].some((k) => k.startsWith("tramo:")));
});
prueba("fotos: con texto, en álbum, sin texto y lo que no se lee", async () => {
  const foto = (x) => ({ photo: [{ file_id: "mini" }, { file_id: "f", file_size: 9 }], ...x }), w = mundo({ cuando: TARDE, claude: [texto("[[dos capturas]] Bien")] });
  const nImg = () => w.preguntas.at(-1).messages.at(-1).content.filter((b) => b.type === "image").length;
  await w.escribe(foto({ media_group_id: "g", caption: "mira" }), { espera: false }); await w.escribe(foto({ media_group_id: "g" }));
  assert.deepEqual([w.mensajes, nImg()], [["Bien"], 2]); assert.match(w.json("chat:estado").hist[0].content, /\[dos capturas\] mira/);
  await w.nuevo().escribe(foto()); assert.deepEqual(w.mensajes, ["Tengo 1 foto. ¿Qué miro?"]); await w.escribe("el ritmo"); assert.equal(nImg(), 1);
  await w.nuevo().escribe({ voice: {} }); assert.match(w.mensajes[0], /Solo leo texto y fotos/);
  assert.ok(!registro.some((l) => /clave-tg|\/file\//.test(l)));
});

// ───────────── despliegue ─────────────
prueba("wrangler.toml mantiene el Worker, el cron, el KV, la cola y las fotos", () => {
  const t = readFileSync(`${RAIZ}/wrangler.toml`, "utf8");
  for (const l of ['name = "coach-ia"', 'main = "src/worker.js"', 'crons = ["*/10 * * * *"]', 'binding = "COACH_KV"', 'name = "BUZON"', 'class_name = "Buzon"', 'tag = "v1"', 'new_sqlite_classes = ["Buzon"]', 'directory = "./plan/ejercicios"', "nodejs_compat"]) assert.ok(t.includes(l), l);
});

// ───────────── referencia: 45 mañanas y qué sale en cada una, en seis situaciones ─────────────
const REF = new URL("./referencia.json", import.meta.url), foto = {};
for (const [nombre, x] of Object.entries({
  temporada: {}, vacaciones: VACAS, vuelta: { ...VACAS, hasta: "2027-01-20" }, casa: { ...VACAS, material: "casa" }, nada: { ...VACAS, lugar: "casa", material: "nada" },
  dolor: { dolor: [{ zona: "rodilla", nota: 5, fecha: LUNES, desde: LUNES }] },
})) prueba(`45 mañanas iguales a las de antes: ${nombre}`, async () => {
  const w = mundo({ cuando: `${LUNES}T08:45:00Z`, kv: plan(x) }), dias = foto[nombre] = {};
  for (let i = 0; i < 45; i++) {
    const hoy = dia(); await w.nuevo().cron();
    const tipo = w.json("plan:aviso")?.fecha === hoy ? w.json("plan:aviso").tipo : null;
    dias[hoy] = { textos: w.mensajes, fotos: w.a("/sendMediaGroup").flatMap((s) => s.body.media.map((f) => f.media)) };
    // Hace lo que le proponen y lo cuenta, para que el plan avance de semana y de bloque
    if (["A", "B", "T"].includes(tipo)) { const e = w.json("plan:estado"); e.sesiones.push({ fecha: hoy, tipo }); e.cargas["split-squat-bulgaro"] = { fecha: hoy, kg: 20 + i, completado: true }; w.kv.set("plan:estado", JSON.stringify(e)); }
    w.avanza(24);
  }
  assert.ok(Object.values(dias).filter((d) => d.textos.length).length >= 5, "casi no propone nada: la prueba no estaría comparando nada");
  if (!process.argv.includes("--graba")) assert.deepEqual(dias, JSON.parse(readFileSync(REF, "utf8"))[nombre]);
});

let mal = 0;
for (const [nombre, f] of pruebas) {
  try { await f(); if (process.argv.includes("--detalle")) di(`  ✓ ${nombre}`); }
  catch (e) { mal++; di(`❌ ${nombre}\n   ${String(e.message).slice(0, 900)}\n   ${e.stack.split("\n").find((l) => l.includes("regresion-test")) || ""}`); }
}
if (mal) { di(`${mal} de ${pruebas.length} pruebas de regresión fallan`); process.exit(1); }
if (process.argv.includes("--graba")) writeFileSync(REF, JSON.stringify(foto, null, 1) + "\n");
di(`✅ Las ${pruebas.length} pruebas de regresión pasan`);
