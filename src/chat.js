// chat.js — Conversación con el entrenador por Telegram.
// Telegram llama a POST /telegram del Worker con cada mensaje (se activa con "npm run webhook"), el Worker lo deja en
// la cola (buzon.js) y la cola llama a atiende().
import {
  loadConfig, icuGet, getWellness, callClaude, sendTelegram, http, isoDate, historyRow, calendario, fechaLarga,
  ACTIVITY_FIELDS, MARKER, KEY_NOTES, KEY_ANALYSES,
} from "./coach.js";
import { AJUSTES, PLAN_MD, FICHAS } from "./plan-datos.js";
import { KEY_AVISO, KEY_PLAN, aplicar, buscaEjercicio, contextoPlan, decidir, decidirTrail, ejercicio, esBaloncesto, lugarActual, montarSesion, suma, textoSesion, textoTrail } from "./plan.js";
import { ahoraLocal, enviarFotos, leePlan } from "./avisos.js";
import { LUGARES, prevision } from "./tiempo.js";
import { ErrorDeFoto, MAX_MB, descargaImagenes } from "./fotos.js";
import { borrarTramo, compararTramo, guardarTramo, listarTramos, presupuesto } from "./tramos.js";

const KEY_CHAT = "chat:estado";
const DAY = 86400;
const MAX_HISTORY = 20; // mensajes (10 preguntas con su respuesta)
const MAX_NOTES = 30;
const MAX_FOTOS = 10; // las que caben en un álbum de Telegram

// Lo que depende de los ajustes de cada persona
const DIA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const SEMANA_TXT = [1, 2, 3, 4, 5, 6, 0].filter((d) => AJUSTES.semana[d]).map((d) => `${DIA[d]}: ${AJUSTES.semana[d]}`).join(", ") || "sin baloncesto fijo";
const MONTES = Object.values(LUGARES).filter((l) => l.monte).map((l) => `${l.nombre} (${l.monte})`).join(", ");

export const CHAT_PROMPT = `Eres el entrenador personal de un deportista amateur multideporte y hablas con el atleta por Telegram. Más abajo tienes en JSON su perfil, sus sesiones, su bienestar, tus últimos análisis y las notas que te ha pedido recordar.

Responde en español, directo y cercano, a lo que pregunta. Empieza por la respuesta. Normalmente bastan 60-150 palabras. Texto plano: sin markdown ni tablas.

Reglas:
- Usa solo los datos que tienes y lo que te cuente. Si falta algo, dilo; no inventes cifras.
- Usa el campo calendario para hoy, mañana y los días de la semana. No los calcules por tu cuenta. Cada mensaje suyo lleva delante la fecha en que lo escribió.
- Entre las 0:00 y las 5:00, si dice «mañana» se refiere casi siempre al día que ya ha empezado, el de calendario.hoy: usa ese y di la fecha.
- Si propone un plan, valóralo con su carga, su bienestar y sus objetivos, y ajústalo con cifras concretas. Puedes rectificar tu análisis anterior si lo que cuenta lo cambia.
- No hagas diagnósticos médicos. Ante dolor fuerte, dolor en el pecho, mareos o molestias que persisten, recomienda parar y consultar a un profesional.
- Usa guardar_nota cuando te pida recordar algo o cuente algo que afecte a los próximos entrenos (una molestia, un viaje, un cambio de planes u objetivo). Escribe fechas concretas, no «mañana». Usa borrar_nota cuando una nota deje de valer. Di en tu respuesta qué has apuntado o borrado, y no digas que lo has hecho sin usar la herramienta.
- Los datos de abajo solo cubren las dos últimas semanas. Si pregunta por algo anterior, por su evolución o por comparaciones, usa resumen_mensual o buscar_sesiones antes de contestar. Compara sesiones parecidas y avisa si son pocas. El ritmo se calcula con el tiempo en movimiento, que puede incluir descansos en la piscina.
- PLAN DE PIERNAS: está más abajo. Tenlo en cuenta en todo lo que digas. plan_piernas dice en qué semana, bloque y modo está, sus cargas y el dolor que ha contado.
- Si pregunta qué hacer hoy o mañana, pide una sesión de piernas, fuerza o trail, propone una o pregunta por el tiempo para salir, usa recomendar_entreno y respeta lo que devuelva: las reglas ya están aplicadas y sus límites no se negocian. En "se_enviara" pone qué manda el bot después de tu mensaje (los ejercicios con fotos, o los detalles del trail): tú explica en 2-4 frases por qué toca, sin repetirlo, y menciona la alternativa si la hay. Si es "nada", explica por qué y propón otra cosa.
${MONTES ? `- Tiene monte cerca en ${MONTES}: estando allí, con buen tiempo y piernas frescas, el trail es la primera opción. ` : "- "}Trail largo y sesión A o B el mismo día, no. No inventes senderos, desniveles ni previsión.
- Si pregunta cómo se hace un ejercicio, usa ver_ejercicio. La foto con la explicación se manda sola: añade solo lo que aporte algo más. Si la ficha y una nota de Revisión se contradicen, vale la Revisión.
- Actualiza el plan con las herramientas en cuanto cuente algo: vacaciones, material («hoy no tengo pesas» es casa o nada; pregunta si no está claro), sesiones hechas, pesos y repeticiones, dolor o cambios de baloncesto. Para eso no uses guardar_nota. completado es true solo si hizo todas las series con buena técnica. Si cuenta cargas y no sabes si fue la sesión A, B o T, regístralas y pregúntaselo.
- Si rechaza la propuesta de hoy (propuesta_de_esta_manana o una tuya), usa actualizar_plan con rechaza_hoy y no insistas ese día.
- No cambies de modo por tu cuenta: pregúntale antes. Si hay preguntas_pendientes, haz una cuando venga a cuento.
- Dolor puntual en un tendón o chasquido con dolor: registra alarma, dile que pare y que lo valore un profesional.
- TRAMOS: si pregunta cuánto ha tardado en un trozo concreto de una ruta (una subida, un cortafuegos) o quiere compararlo entre días, usa comparar_tramo: mide con el GPS. Si ese tramo no está en tramos_guardados, defínelo antes con guardar_tramo: saca el inicio y el fin de sus capturas o de lo que diga, y busca el id de la actividad por fecha, distancia y duración. Mejor el tiempo transcurrido que el km, que varía entre aplicaciones. Si no sabes el inicio, el fin o la actividad, pregúntaselo. Ponle un nombre corto y dile cuál es.
- Al comparar un tramo, da la fecha y el tiempo de cada pasada, di cuál es la mejor y qué dicen la FC y la velocidad de subida. Si salen menos pasadas de las que pide, di cuántas actividades se han mirado, y si quedan por mirar, ofrécele seguir. Todas son el mismo tramo: unos metros más o menos de distancia son ruido del GPS, no lo comentes.
- FOTOS: si el mensaje trae imágenes, léelas con cuidado y usa sus cifras. Empieza la respuesta final con una línea [[qué son y qué muestran, con las cifras clave]], por ejemplo [[3 capturas de Suunto: …]]. Esa línea no se envía: es lo único que recordarás de las fotos.
- No puedes cambiar nada en su reloj, en Polar ni en intervals.icu.`;

const TOOLS = [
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
  {
    name: "recomendar_entreno",
    description: "Aplica las reglas del plan de piernas y la previsión del tiempo, y devuelve qué toca (trail, sesión A, B, T o nada) y por qué. El bot envía después los detalles.",
    input_schema: { type: "object", properties: {
      tipo: { type: "string", enum: ["A", "B", "T", "gimnasio", "trail"], description: "Solo si pide expresamente esa sesión. gimnasio: la que toque de A, B o T" },
      manana: { type: "boolean", description: "true si pregunta por mañana" },
    } },
  },
  {
    name: "ver_ejercicio",
    description: "Manda la foto y la explicación de un ejercicio del plan, y te devuelve su ficha técnica.",
    input_schema: { type: "object", properties: { nombre: { type: "string" } }, required: ["nombre"] },
  },
  {
    name: "actualizar_plan",
    description: "Cambia el modo, el fin de las vacaciones, el material, el lugar o la fecha de inicio del plan de piernas, o apunta que hoy no quiere sesión. Manda solo lo que cambie.",
    input_schema: { type: "object", properties: {
      modo: { type: "string", enum: ["vacaciones", "temporada"] },
      vacaciones_hasta: { type: "string", description: "Último día de vacaciones, AAAA-MM-DD" },
      material: { type: "string", enum: ["gimnasio", "casa", "nada"], description: "casa: mochila, escalón, sofá; nada: sin ningún peso" },
      ...(Object.keys(LUGARES).length ? { lugar: { type: "string", enum: Object.keys(LUGARES), description: "Dónde está" } } : {}),
      inicio: { type: "string", description: "AAAA-MM-DD" },
      rechaza_hoy: { type: "boolean" },
    } },
  },
  {
    name: "registrar_sesion",
    description: "Apunta una sesión de piernas hecha o las cargas de sus ejercicios. Con borrar, quita la sesión de esa fecha.",
    input_schema: { type: "object", properties: {
      tipo: { type: "string", enum: ["A", "B", "T"] },
      fecha: { type: "string", description: "AAAA-MM-DD; si falta, hoy" },
      cargas: { type: "array", items: { type: "object", properties: {
        ejercicio: { type: "string" }, series: { type: "integer" }, reps: { type: "string" }, kg: { type: "number" },
        cm: { type: "number", description: "Altura o distancia, en los saltos" }, completado: { type: "boolean" },
      }, required: ["ejercicio"] } },
      borrar: { type: "boolean" },
    } },
  },
  {
    name: "registrar_dolor",
    description: "Apunta o actualiza un dolor. Con nota 0 se da por resuelto.",
    input_schema: { type: "object", properties: {
      zona: { type: "string", description: "Usa el mismo nombre si ya está apuntada" }, nota: { type: "integer", description: "De 0 a 10. Si no la dice, pregúntasela" },
      persiste_24h: { type: "boolean", description: "No se le ha pasado en 24 h" },
      alarma: { type: "boolean", description: "Dolor puntual en un tendón o chasquido con dolor" },
    }, required: ["zona", "nota"] },
  },
  {
    name: "cambiar_baloncesto",
    description: `Cambia el baloncesto de un día concreto respecto a la semana habitual (${SEMANA_TXT}).`,
    input_schema: { type: "object", properties: {
      fecha: { type: "string", description: "AAAA-MM-DD" },
      que: { type: "string", enum: ["entreno", "partido_liga", "partido_federado", "nada", "habitual"] },
    }, required: ["fecha", "que"] },
  },
  {
    name: "guardar_tramo",
    description: "Define un tramo (una subida, un cortafuegos) a partir de una actividad con GPS, para poder compararlo entre rutas. Devuelve sus datos en esa actividad: comprueba que cuadran con lo que ha dicho o con sus capturas.",
    input_schema: { type: "object", properties: {
      nombre: { type: "string", description: "Corto y reconocible, p. ej. «Subida al cortafuegos»" },
      actividad_id: { type: "string", description: "El id de la sesión, p. ej. i12345" },
      inicio: { type: "string", description: "Tiempo transcurrido (40:43 o 1:03:23) o kilómetro (5.42)" },
      fin: { type: "string", description: "Igual que inicio" },
      reemplazar: { type: "boolean", description: "true solo si quiere cambiar un tramo que ya existe" },
    }, required: ["nombre", "actividad_id", "inicio", "fin"] },
  },
  {
    name: "comparar_tramo",
    description: "Busca con el GPS las últimas veces que ha hecho un tramo guardado, de la más reciente hacia atrás, y da el tiempo, la velocidad de subida, el ritmo y la FC de cada una.",
    input_schema: { type: "object", properties: {
      nombre: { type: "string" },
      cuantas: { type: "integer", description: "Cuántas pasadas. Si no lo dice, 3" },
      desde: { type: "string", description: "AAAA-MM-DD. Solo si pide un periodo" },
    }, required: ["nombre"] },
  },
  { name: "listar_tramos", description: "Tramos guardados, con su distancia y su desnivel.", input_schema: { type: "object", properties: {} } },
  { name: "borrar_tramo", description: "Borra un tramo guardado.", input_schema: { type: "object", properties: { nombre: { type: "string" } }, required: ["nombre"] } },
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
  const [acts, bienestar, guardados, aviso, tramos] = await Promise.all([
    icuGet(c, `/athlete/${c.athleteId}/activities?oldest=${isoDate(now - 14 * 864e5)}&newest=${isoDate(now + 864e5)}&fields=${[...ACTIVITY_FIELDS, "stream_types"].join(",")}`)
      .catch((e) => { console.error("Chat, intervals.icu:", e.message); return null; }),
    getWellness(c, now),
    store.getJson(KEY_ANALYSES),
    store.getJson(KEY_AVISO),
    listarTramos(store),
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
    tramos_guardados: tramos.map((t) => t.nombre),
    propuesta_de_esta_manana: aviso?.fecha === hoy ? aviso.texto : undefined,
  } };
}

async function answer(c, store, hist, pregunta, imagenes, now) {
  let notas = (await store.getJson(KEY_NOTES)) || [];
  let plan = await leePlan(store);
  const { hoy, hora } = ahoraLocal(now, c.tz);
  const { lista, bienestar, datos } = await buildContext(c, store, now, notas);
  datos.plan_piernas = contextoPlan(plan, hoy);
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
        { type: "text", text: `${CHAT_PROMPT}\n\nPLAN DE PIERNAS\n\n${PLAN_MD}`, cache_control: { type: "ephemeral" } },
        { type: "text", text: `Datos:\n${JSON.stringify(datos)}` },
      ],
      tools: TOOLS,
      messages,
    });
    const content = r.content || [];
    const uses = content.filter((b) => b.type === "tool_use");
    if (r.stop_reason !== "tool_use" || !uses.length) {
      const text = content.filter((b) => b.type === "text").map((b) => b.text).join("\n")
        .replace(/\[\[([\s\S]*?)\]\]/g, (_, d) => { vistas ??= d.trim(); return ""; }).trim();
      if (!text) throw new Error(`Claude no devolvió texto (stop_reason: ${r.stop_reason})`);
      return { text, vistas, sesion: trail ? textoTrail(trail, c.hrMax) : sesion && textoSesion(sesion), fotos: [...new Set([...fotos, ...(trail ? [] : sesion?.slugs || [])])] };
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
        if (tiempo === undefined) tiempo = await prevision(lugarActual(plan, hoy), c.tz, hoy, suma(hoy, 1), hora);
        const base = { hoy: dia, estado: plan, wellness: bienestar, actividades: lista };
        const d = decidir({ ...base, hora: manana ? 9.5 : hora, pedido: ["A", "B", "T"].includes(tipo) ? tipo : undefined });
        const t = decidirTrail({ ...base, tiempo: manana ? tiempo?.manana : tiempo?.hoy });
        trail = tipo === "trail" ? (t.ok ? t : null) : !tipo && t.proponer ? t : null;
        sesion = !trail && tipo !== "trail" && d.sesion ? montarSesion(d.sesion, d, plan) : null;
        if ((sesion || trail) && !manana) plan = { ...plan, propuesta: hoy };
        content = JSON.stringify({
          fecha: dia, se_enviara: trail ? "trail" : sesion ? `sesión ${d.sesion}` : "nada",
          gimnasio: { ...d, ejercicios: sesion?.items.map((x) => x.nombre) }, trail: t, prevision: tiempo || "no disponible",
        });
      } else if (u.name === "ver_ejercicio") {
        const slug = buscaEjercicio(u.input?.nombre || "");
        if (slug) { fotos.push(slug); content = `${ejercicio(slug).caption}\n\nFicha original:\n${FICHAS[slug] || "no tiene"}`; }
        else { content = "No está en el plan: no hay foto"; is_error = true; }
      } else if (DEL_PLAN.has(u.name)) {
        try { plan = aplicar(plan, u.name, u.input || {}, hoy); content = `Hecho. Ahora: ${JSON.stringify(contextoPlan(plan, hoy))}`; }
        catch (e) { content = e.message; is_error = true; }
        if (plan.rechazada === hoy) { sesion = null; trail = null; }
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
export function esSuyo(env, update) {
  const chat = update?.message?.chat;
  return chat?.type === "private" && String(chat.id) === loadConfig(env).tgChat;
}

/**
 * Atiende un mensaje ya agrupado: { fecha, texto, imagenes, noLee }. Nunca lanza por un fallo de Claude: avisa en el chat.
 * `pendientes` recuerda unos minutos las fotos que llegan sin texto.
 */
export async function atiende(env, store, pendientes, m) {
  const c = loadConfig(env);
  if (m.noLee) { await sendTelegram(c, "Solo leo texto y fotos. Escríbemelo y te contesto."); return "no se lee"; }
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

  if (text === "/start") {
    await sendTelegram(c, "Hola. Te mando el análisis de cada sesión y puedes preguntarme lo que quieras sobre tus entrenos.\n\n/notas: lo que tengo apuntado\n/nuevo: empezar la conversación de cero");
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
    const r = await answer(c, store, hist, `${fecha} ${corto}`, await descargaImagenes(c, fotos), now);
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
