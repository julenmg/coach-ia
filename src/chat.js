// chat.js — Conversación con el entrenador por Telegram.
// Telegram llama a POST /telegram del Worker con cada mensaje (se activa con "npm run webhook"), el Worker lo deja en
// la cola (buzon.js) y la cola llama a atiende().
import { ACTIVITY_FIELDS, KEY_ANALYSES, KEY_NOTES, MARKER, historyRow, textoPlan } from "./coach.js";
import { KEY_CONFIG, cambia, cambiaModulo, conAjustes, entorno, faltan, guardaConfig, herramientaAjustes, leeModulos, resumenAjustes, textoModulos, textoPerfil } from "./config.js";
import { enviarFotos } from "./avisos.js";
import { esBaloncesto, proximos7Dias } from "./deportes/baloncesto.js";
import { decidirTrail, textoTrail } from "./deportes/trail.js";
import { KEY_PLAN, leePlan, lugarActual } from "./estado.js";
import { ErrorDeFoto, MAX_MB, descargaImagenes } from "./extras/fotos.js";
import { KEY_AVISO, aplicar, buscaEjercicio, contextoPlan, decidir, ejercicio, montarSesion, textoSesion } from "./extras/piernas.js";
import { prevision } from "./extras/tiempo.js";
import { borrarTramo, compararTramo, guardarTramo, listarTramos, presupuesto } from "./extras/tramos.js";
import { ahoraLocal, calendario, fechaLarga, isoDate, suma } from "./fechas.js";
import { herramientasModulos, reglasChat } from "./modulos.js";
import { FICHAS } from "./plan-datos.js";
import { callClaude, getWellness, http, icuGet, sendTelegram } from "./servicios.js";

const KEY_CHAT = "chat:estado";
const DAY = 86400;
const MAX_HISTORY = 20; // mensajes (10 preguntas con su respuesta)
const MAX_NOTES = 30;
const MAX_FOTOS = 10; // las que caben en un álbum de Telegram

/** Instrucciones del chat, con las reglas de los módulos encendidos. */
export const promptChat = (c) => [`Eres el entrenador personal de un deportista amateur multideporte y hablas con el atleta por Telegram. Más abajo tienes en JSON su perfil, sus sesiones, su bienestar, tus últimos análisis y las notas que te ha pedido recordar.

Responde en español, directo y cercano, a lo que pregunta. Empieza por la respuesta. Normalmente bastan 60-150 palabras. Texto plano: sin markdown ni tablas.

Reglas:
- Usa solo los datos que tienes y lo que te cuente. Si falta algo, dilo; no inventes cifras.
- Usa el campo calendario para hoy, mañana y los días de la semana. No los calcules por tu cuenta. Cada mensaje suyo lleva delante la fecha en que lo escribió.
- Entre las 0:00 y las 5:00, si dice «mañana» se refiere casi siempre al día que ya ha empezado, el de calendario.hoy: usa ese y di la fecha.
- Si propone un plan, valóralo con su carga, su bienestar y sus objetivos, y ajústalo con cifras concretas. Puedes rectificar tu análisis anterior si lo que cuenta lo cambia.
- No hagas diagnósticos médicos. Ante dolor fuerte, dolor en el pecho, mareos o molestias que persisten, recomienda parar y consultar a un profesional.
- Usa guardar_nota cuando te pida recordar algo o cuente algo que afecte a los próximos entrenos (una molestia, un viaje, un cambio de planes u objetivo). Escribe fechas concretas, no «mañana». Usa borrar_nota cuando una nota deje de valer. Di en tu respuesta qué has apuntado o borrado, y no digas que lo has hecho sin usar la herramienta.
- Los datos de abajo solo cubren las dos últimas semanas. Si pregunta por algo anterior, por su evolución o por comparaciones, usa resumen_mensual o buscar_sesiones antes de contestar. Compara sesiones parecidas y avisa si son pocas. El ritmo se calcula con el tiempo en movimiento, que puede incluir descansos en la piscina.`,
  ...reglasChat(c),
  `- AJUSTES: usa cambiar_ajustes cuando cambie algo de forma permanente en quién es o cómo entrena: objetivos, material, lesiones, días de entreno, lugares, FC máxima o módulos. Para algo puntual, una nota${c.modulos.piernas ? " o las herramientas del plan" : ""}. El perfil se sustituye entero: parte de perfil_atleta y conserva todo lo que siga valiendo. Si el mensaje empieza por /perfil, lo que sigue es un cambio de perfil. Di siempre qué has cambiado.
- Si pide algo de un módulo apagado (ajustes.modulos), dile cuál es y que lo encienda con /modulos.
- No puedes cambiar nada en su reloj, en sus sensores ni en intervals.icu.`].join("\n");

const BASICAS = [
  {
    name: "guardar_nota",
    description: "Guarda una nota breve sobre el atleta para tenerla en cuenta en próximas respuestas y análisis.",
    input_schema: { type: "object", properties: { texto: { type: "string", description: "La nota, en una frase y con fechas concretas" } }, required: ["texto"] },
  },
  {
    name: "borrar_nota",
    description: "Borra una nota guardada que ya no vale.",
    input_schema: { type: "object", properties: { id: { type: "integer", description: "El id de la nota" } }, required: ["id"] },
  },
  {
    name: "resumen_mensual",
    description: "Totales por mes y deporte de todo el historial de intervals.icu: sesiones, km, horas, carga y ritmo medio.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "buscar_sesiones",
    description: "Lista sesiones del historial entre dos fechas, con id, distancia, duración, ritmo, carga y FC media. gps: true si se puede usar para tramos. Devuelve como mucho las 60 más recientes del periodo.",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "AAAA-MM-DD" },
        hasta: { type: "string", description: "AAAA-MM-DD, incluida" },
        deporte: { type: "string", enum: ["natacion", "carrera", "bici", "caminata", "baloncesto", "otro"], description: "Opcional" },
      },
      required: ["desde", "hasta"],
    },
  },
];
const TRAMOS = {
  guardar_tramo: (c, store, input, pres) => guardarTramo(c, store, input, pres),
  comparar_tramo: (c, store, input, pres, now) => compararTramo(c, store, input, pres, now),
  listar_tramos: (c, store) => listarTramos(store),
  borrar_tramo: (c, store, input) => borrarTramo(store, input.nombre),
};
const DEL_PLAN = new Set(["actualizar_plan", "registrar_sesion", "registrar_dolor", "cambiar_baloncesto"]);
const MAX_ROWS = 60;
const HISTORY_FIELDS = "id,name,type,start_date_local,moving_time,elapsed_time,distance,icu_training_load,average_heartrate,total_elevation_gain,stream_types";
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function deporte(a) {
  if (esBaloncesto(a)) return "baloncesto";
  const t = String(a.type || "");
  if (/swim/i.test(t)) return "natacion";
  if (/run/i.test(t)) return "carrera";
  if (/ride|cycl/i.test(t)) return "bici";
  if (/walk|hike/i.test(t)) return "caminata";
  return "otro";
}

// Ritmo ya calculado, para que el modelo no tenga que hacer la división
function ritmo(dep, metros, seg) {
  if (!(metros > 0 && seg > 0) || !["natacion", "carrera", "caminata"].includes(dep)) return undefined;
  const s = Math.round(seg / (metros / (dep === "natacion" ? 100 : 1000)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} min/${dep === "natacion" ? "100 m" : "km"}`;
}
const fila = (a) => ({
  id: a.id, ...historyRow(a), ritmo: ritmo(deporte(a), a.distance, a.moving_time),
  desnivel_m: a.total_elevation_gain ? Math.round(a.total_elevation_gain) : undefined, gps: a.stream_types?.includes("latlng") || undefined,
});

async function historial(c, desde, hasta) {
  const r = await icuGet(c, `/athlete/${c.athleteId}/activities?oldest=${desde}&newest=${hasta}&fields=${HISTORY_FIELDS}`);
  return (r || []).filter((a) => a?.id && a.start_date_local).sort((a, b) => a.start_date_local.localeCompare(b.start_date_local));
}

function resumenMensual(acts) {
  const g = new Map();
  for (const a of acts) {
    const mes = a.start_date_local.slice(0, 7), dep = deporte(a), k = `${mes} ${dep}`;
    const x = g.get(k) || { mes, deporte: dep, sesiones: 0, m: 0, s: 0, carga: 0, rm: 0, rs: 0 };
    x.sesiones++; x.m += a.distance || 0; x.s += a.moving_time || a.elapsed_time || 0; x.carga += a.icu_training_load || 0;
    if (a.distance > 0 && a.moving_time > 0) { x.rm += a.distance; x.rs += a.moving_time; }
    g.set(k, x);
  }
  return [...g.values()].map(({ m, s, rm, rs, ...x }) => ({
    ...x, km: Math.round(m / 100) / 10, horas: Math.round(s / 360) / 10, ritmo_medio: ritmo(x.deporte, rm, rs),
  }));
}

async function consultaHistorial(c, name, input, now) {
  if (name === "resumen_mensual") return resumenMensual(await historial(c, "2010-01-01", isoDate(now + 864e5)));
  if (!FECHA.test(input?.desde) || !FECHA.test(input?.hasta)) throw new Error("Las fechas van como AAAA-MM-DD");
  const acts = (await historial(c, input.desde, input.hasta)).filter((a) => !input.deporte || deporte(a) === input.deporte);
  return { total: acts.length, sesiones: acts.slice(-MAX_ROWS).map(fila) };
}

// Telegram repite este valor en una cabecera: así se sabe que la llamada es suya.
export async function webhookSecret(runKey) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("telegram-webhook:" + runKey));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function buildContext(c, store, now, notas) {
  const conTramos = c.modulos.tramos;
  const [acts, bienestar, guardados, aviso, tramos] = await Promise.all([
    icuGet(c, `/athlete/${c.athleteId}/activities?oldest=${isoDate(now - 14 * 864e5)}&newest=${isoDate(now + 864e5)}&fields=${[...ACTIVITY_FIELDS, "stream_types"].join(",")}`)
      .catch((e) => { console.error("Chat, intervals.icu:", e.message); return null; }),
    getWellness(c, now),
    store.getJson(KEY_ANALYSES),
    store.getJson(KEY_AVISO),
    conTramos ? listarTramos(store) : [],
  ]);
  const lista = (acts || []).filter((a) => a?.id && a.start_date_local)
    .sort((a, b) => a.start_date_local.localeCompare(b.start_date_local));
  const analisis = [...(guardados || [])];
  // Los análisis que solo están en la descripción de intervals.icu
  for (const a of lista) {
    const texto = String(a.description || "").split(MARKER)[1];
    if (texto && !analisis.some((x) => x.id === a.id)) {
      analisis.push({ id: a.id, fecha: a.start_date_local.slice(0, 16), nombre: a.name, analisis: texto.trim() });
    }
  }
  analisis.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const { hoy } = ahoraLocal(now, c.tz);
  return { lista, bienestar, datos: {
    perfil_atleta: c.profile || undefined,
    fc_max_configurada: c.hrMax || undefined,
    calendario: calendario(now, c.tz),
    sesiones_ultimas_2_semanas: acts ? lista.slice(-25).map(fila) : "no disponibles ahora mismo: intervals.icu no responde",
    bienestar_ultimos_7_dias: bienestar,
    ultimos_analisis: analisis.slice(-3),
    notas_guardadas: notas,
    tramos_guardados: conTramos ? tramos.map((t) => t.nombre) : undefined,
    propuesta_de_esta_manana: aviso?.fecha === hoy ? aviso.texto : undefined,
  } };
}

async function answer(env, c, store, hist, pregunta, imagenes, now) {
  let notas = (await store.getJson(KEY_NOTES)) || [];
  let plan = await leePlan(store, c.aj), guardado = await store.getJson(KEY_CONFIG);
  const { hoy, hora } = ahoraLocal(now, c.tz);
  const { lista, bienestar, datos } = await buildContext(c, store, now, notas);
  if (c.modulos.piernas) datos.plan_piernas = contextoPlan(plan, hoy, c.aj);
  else if (c.modulos.baloncesto) datos.baloncesto_proximos_7_dias = proximos7Dias(plan, hoy, c.aj);
  datos.ajustes = resumenAjustes(c);
  const reglas = promptChat(c) + (await textoPlan(c, store)), tools = [...BASICAS, ...herramientasModulos(c), herramientaAjustes()];
  let sesion = null, trail = null, tiempo, fotos = []; // lo que se manda después de la respuesta
  // Cloudflare permite 50 peticiones por mensaje: lo que no gastan la conversación y las fotos queda para los tramos
  const pres = presupuesto(28 - 2 * imagenes.length);
  let vistas = null;
  const messages = [...hist, { role: "user", content: imagenes.length ? [...imagenes, { type: "text", text: pregunta, cache_control: { type: "ephemeral" } }] : pregunta }];
  for (let i = 0; i < 8; i++) {
    const r = await callClaude(c, {
      max_tokens: 8000,
      output_config: { effort: "low" }, // Telegram espera la respuesta: prima la rapidez
      system: [
        { type: "text", text: reglas, cache_control: { type: "ephemeral" } },
        { type: "text", text: `Datos:\n${JSON.stringify(datos)}` },
      ],
      tools,
      messages,
    });
    const content = r.content || [];
    const uses = content.filter((b) => b.type === "tool_use");
    if (r.stop_reason !== "tool_use" || !uses.length) {
      const text = content.filter((b) => b.type === "text").map((b) => b.text).join("\n")
        .replace(/\[\[([\s\S]*?)\]\]/g, (_, d) => { vistas ??= d.trim(); return ""; }).trim();
      if (!text) throw new Error(`Claude no devolvió texto (stop_reason: ${r.stop_reason})`);
      return { text, vistas, sesion: trail ? textoTrail(trail, c.hrMax, c.aj) : sesion && textoSesion(sesion), fotos: [...new Set([...fotos, ...(trail ? [] : sesion?.slugs || [])])] };
    }
    const results = [];
    const antes = notas, planAntes = plan;
    for (const u of uses) {
      let content = "Hecho", is_error = false;
      if (u.name === "guardar_nota" && u.input?.texto) {
        if (notas.length >= MAX_NOTES) { content = "No guardada: hay demasiadas notas, borra alguna antes"; is_error = true; }
        else {
          const id = Math.max(0, ...notas.map((n) => n.id)) + 1;
          notas = [...notas, { id, fecha: isoDate(now), texto: String(u.input.texto).slice(0, 300) }];
          content = `Guardada con id ${id}`;
        }
      } else if (u.name === "borrar_nota" && notas.some((n) => n.id === u.input?.id)) {
        notas = notas.filter((n) => n.id !== u.input.id);
      } else if (u.name === "resumen_mensual" || u.name === "buscar_sesiones") {
        try { content = JSON.stringify(await consultaHistorial(c, u.name, u.input, now)); }
        catch (e) { content = `No se pudo consultar: ${e.message}`; is_error = true; }
      } else if (TRAMOS[u.name]) {
        try { content = JSON.stringify(await TRAMOS[u.name](c, store, u.input || {}, pres, now)); }
        catch (e) { content = e.message; is_error = true; }
      } else if (u.name === "recomendar_entreno") {
        const { tipo, manana } = u.input || {}, dia = manana ? suma(hoy, 1) : hoy;
        if (tiempo === undefined) tiempo = await prevision(c, lugarActual(plan, hoy, c.aj), hoy, suma(hoy, 1), hora);
        const base = { hoy: dia, estado: plan, wellness: bienestar, actividades: lista, ajustes: c.aj }, { piernas, trail: conTrail } = c.modulos;
        const d = piernas && decidir({ ...base, hora: manana ? 9.5 : hora, pedido: ["A", "B", "T"].includes(tipo) ? tipo : undefined });
        const t = decidirTrail({ ...base, tiempo: manana ? tiempo?.manana : tiempo?.hoy });
        trail = !conTrail ? null : tipo === "trail" || !piernas ? (t.ok ? t : null) : !tipo && t.proponer ? t : null;
        sesion = !trail && tipo !== "trail" && d?.sesion ? montarSesion(d.sesion, d, plan) : null;
        if ((sesion || trail) && !manana) plan = { ...plan, propuesta: hoy };
        content = JSON.stringify({
          fecha: dia, se_enviara: trail ? "trail" : sesion ? `sesión ${d.sesion}` : "nada",
          ...(piernas ? { gimnasio: { ...d, ejercicios: sesion?.items.map((x) => x.nombre) } } : {}), ...(conTrail ? { trail: t } : {}), prevision: tiempo || "no disponible",
        });
      } else if (u.name === "ver_ejercicio") {
        const slug = buscaEjercicio(u.input?.nombre || "");
        if (slug) { fotos.push(slug); content = `${ejercicio(slug).caption}\n\nFicha original:\n${FICHAS[slug] || "no tiene"}`; }
        else { content = "No está en el plan: no hay foto"; is_error = true; }
      } else if (DEL_PLAN.has(u.name)) {
        try { plan = aplicar(plan, u.name, u.input || {}, hoy, c.aj); content = `Hecho. Ahora: ${JSON.stringify(c.modulos.piernas ? contextoPlan(plan, hoy, c.aj) : proximos7Dias(plan, hoy, c.aj))}`; }
        catch (e) { content = e.message; is_error = true; }
        if (plan.rechazada === hoy) { sesion = null; trail = null; }
      } else if (u.name === "cambiar_ajustes") {
        try {
          // Sin ajustes guardados, el perfil puede venir aún del secreto: se conserva
          const antes = guardado, nuevo = cambia(antes || { perfil: c.profile }, u.input || {}, hoy);
          conAjustes(env, nuevo); // si algo no cuadra, falla aquí y no se guarda
          await guardaConfig(store, antes, nuevo);
          guardado = nuevo;
          content = "Guardado. Se aplica desde el próximo mensaje.";
        } catch (e) { content = `No guardado: ${e.message}`; is_error = true; }
      } else { content = "No existe esa nota o faltan datos"; is_error = true; }
      results.push({ type: "tool_result", tool_use_id: u.id, content, ...(is_error ? { is_error } : {}) });
    }
    if (notas !== antes) await store.putJson(KEY_NOTES, notas);
    if (plan !== planAntes) await store.putJson(KEY_PLAN, plan);
    messages.push({ role: "assistant", content }, { role: "user", content: results });
  }
  throw new Error("Demasiadas vueltas de herramientas");
}

/** ¿Es un mensaje del atleta? El bot es público: a cualquier otro chat no se le contesta. */
export function esSuyo(dueno, update) {
  const chat = update?.message?.chat;
  return !!dueno && chat?.type === "private" && String(chat.id) === String(dueno).trim();
}

/**
 * Atiende un mensaje ya agrupado: { fecha, texto, imagenes, noLee }. Nunca lanza por un fallo de Claude: avisa en el chat.
 * `pendientes` recuerda unos minutos las fotos que llegan sin texto.
 */
export async function atiende(env, store, pendientes, m) {
  env = await entorno(env, store);
  const falta = faltan(env);
  if (falta.length) {
    await sendTelegram({ tgToken: env.TELEGRAM_BOT_TOKEN.trim(), tgChat: env.TELEGRAM_CHAT_ID.trim() }, `Aún no puedo contestarte: falta ${falta.join(", ")}. Abre la página /setup de tu entrenador, que dice dónde se pone.`);
    return "sin configurar";
  }
  const c = conAjustes(env, await store.getJson(KEY_CONFIG));
  if (!c.modulos.fotos && m.imagenes.length) {
    if (!m.texto) { await sendTelegram(c, "Tengo apagado el módulo de fotos. Enciéndelo con «/modulos fotos sí»."); return "fotos apagadas"; }
    m = { ...m, imagenes: [] };
  }
  if (m.noLee) { await sendTelegram(c, `Solo leo texto${c.modulos.fotos ? " y fotos" : ""}. Escríbemelo y te contesto.`); return "no se lee"; }
  const text = m.texto;
  if (!text) {
    if (m.imagenes.some((i) => i.bytes > MAX_MB * 1024 * 1024)) {
      await sendTelegram(c, `Alguna imagen pasa de ${MAX_MB} MB y no puedo abrirla. Mándala como foto en vez de como archivo.`);
      return "foto grande";
    }
    const fotos = [...(await pendientes.lee()), ...m.imagenes].slice(-MAX_FOTOS);
    await pendientes.guarda(fotos);
    await sendTelegram(c, `Tengo ${fotos.length === 1 ? "1 foto" : `${fotos.length} fotos`}. ¿Qué miro?`);
    return "fotos sin texto";
  }

  const now = Date.now();
  const hoy = calendario(now, c.tz).hoy;
  const st = (await store.getJson(KEY_CHAT)) || {};
  const hist = st.hist || [];
  const n = st.dia === hoy ? st.n || 0 : 0;

  if (/^\/start(\s|$)/i.test(text)) { // con la clave detrás también: nunca debe llegar a Claude
    await sendTelegram(c, "Hola. Te mando el análisis de cada sesión y puedes preguntarme lo que quieras sobre tus entrenos.\n\n/notas: lo que tengo apuntado\n/nuevo: empezar la conversación de cero\n/perfil: lo que sé de ti\n/modulos: deportes y extras");
    return "comando";
  }
  if (text === "/notas") {
    const notas = (await store.getJson(KEY_NOTES)) || [];
    await sendTelegram(c, notas.length ? "Tengo apuntado:\n" + notas.map((x) => `${x.id}. ${x.texto} (${x.fecha})`).join("\n") : "No tengo nada apuntado.");
    return "comando";
  }
  if (text === "/nuevo") {
    await store.putJson(KEY_CHAT, { dia: hoy, n, hist: [] }, 30 * DAY);
    await sendTelegram(c, "Conversación nueva. Mantengo las notas y tus datos.");
    return "comando";
  }
  if (text === "/perfil") { await sendTelegram(c, textoPerfil(c)); return "comando"; }
  if (/^\/modulos(\s|$)/i.test(text)) {
    const x = leeModulos(text);
    if (!x) { await sendTelegram(c, textoModulos(c)); return "comando"; }
    const antes = await store.getJson(KEY_CONFIG);
    const nuevo = cambiaModulo(antes || { perfil: c.profile }, x.id, x.si, ahoraLocal(now, c.tz).hoy);
    await guardaConfig(store, antes, nuevo);
    await sendTelegram(c, `Módulo ${x.id} ${x.si ? "encendido" : "apagado"}.\n\n${textoModulos(conAjustes(env, nuevo))}`);
    return "comando";
  }
  if (n >= c.chatMaxPerDay) {
    await sendTelegram(c, `Hemos llegado al tope de ${c.chatMaxPerDay} mensajes por hoy. Mañana seguimos.`);
    return "tope";
  }

  await http(`https://api.telegram.org/bot${c.tgToken}/sendChatAction`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: c.tgChat, action: "typing" }),
  }).catch(() => {});

  const fecha = `[${fechaLarga((m.fecha || now / 1000) * 1000, c.tz)}]`, corto = text.slice(0, 4000);
  const fotos = [...(await pendientes.lee()), ...m.imagenes].slice(-MAX_FOTOS);
  if (fotos.length) await pendientes.guarda([]);
  let reply = null, vistas = "";
  try {
    const r = await answer(env, c, store, hist, `${fecha} ${corto}`, await descargaImagenes(c, fotos), now);
    // Las imágenes no se guardan: en la conversación queda una línea con lo que mostraban
    if (fotos.length) vistas = `[${r.vistas || `${fotos.length} foto(s)`}] `.slice(0, 1200);
    await sendTelegram(c, r.text);
    reply = r.text;
    if (r.sesion) { await sendTelegram(c, r.sesion); reply += `\n\n${r.sesion}`; }
    await enviarFotos(c, store, r.fotos).catch((e) => console.error("Fotos:", e.message));
  } catch (e) {
    console.error("Chat:", e.message);
    const deFoto = e instanceof ErrorDeFoto;
    if (fotos.length && !deFoto && !reply) await pendientes.guarda(fotos); // para que baste con volver a preguntar
    await sendTelegram(c, deFoto ? e.message : "Ahora mismo no he podido contestarte. Prueba a escribírmelo otra vez en un rato.").catch(() => {});
  }
  const nuevo = reply ? [...hist, { role: "user", content: `${fecha} ${vistas}${corto}` }, { role: "assistant", content: reply }].slice(-MAX_HISTORY) : hist;
  await store.putJson(KEY_CHAT, { dia: hoy, n: n + 1, hist: nuevo }, 30 * DAY);
  return reply ? "respondido" : "error";
}
