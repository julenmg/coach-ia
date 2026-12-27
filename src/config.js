// config.js — De dónde salen las claves y los ajustes de cada persona.
//   Claves: secretos del Worker (o .env en el ordenador). Nunca en git.
//   Instalación: quién es el dueño del bot, el permiso de Polar y la dirección del Worker. Los guarda la web en el KV.
//   Ajustes: la clave "config" del KV. Se cambian hablando con el bot, con /perfil y con /modulos.
import { DIAS, fechaValida, isoDate, numeroDia } from "./fechas.js";
import { QUE } from "./deportes/baloncesto.js";
import { normaliza } from "./extras/ejercicios.js";
import { ID_MODULOS, MODULOS } from "./modulos.js";

export const KEY_CONFIG = "config";
export const KEY_ANTERIOR = "config:anterior"; // copia de antes del último cambio, por si hay que volver
export const KEY_PLAN_TEXTO = "plan:texto";    // tu versión del texto del plan de piernas, si la tienes
export const KEY_DUENO = "telegram:dueno";     // el chat que mandó /start <SETUP_KEY>
export const KEY_POLAR = "polar:token";        // { token, caduca }, de /polar/login
export const KEY_URL = "web:url";              // la dirección desde la que se abrió /setup
const MAX_PERFIL = 5000;
const vacia = (v) => v === undefined || v === null || String(v).trim() === "";

// Variables que se pueden ajustar por persona. Lista cerrada: así una clave no puede acabar en el KV por error
const VARS = ["ANTHROPIC_MODEL", "PUBLIC_URL", "TIMEZONE", "HR_MAX", "MAX_AGE_HOURS", "SWIM_WAIT_HOURS", "POLAR_ONLY_DELAY_HOURS",
  "POLAR_ONLY_NAME", "UPLOAD_POLAR_ONLY", "UPLOAD_FALLBACK_HOURS", "MAX_PER_RUN", "CHAT_MAX_PER_DAY", "WRITE_DESCRIPTION"];

const pon = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => VARS.includes(k) && v != null && v !== ""));

/** Rellena lo que falte con los valores por defecto. */
export function completa(x) {
  const a = x || {}, lugares = a.lugares || {}, plan = a.plan || {};
  const habitual = a.lugar_habitual || Object.keys(lugares)[0] || null;
  return {
    nombre: a.nombre || "", perfil: a.perfil || "", vars: pon(a.vars), lugares, lugar_habitual: habitual,
    semana: a.semana || {}, hora_entreno: a.hora_entreno ?? 20, // día (0 = domingo) → entreno, partido_liga o partido_federado
    plan: {
      propuesta_diaria: plan.propuesta_diaria !== false, dia_sesion_a: plan.dia_sesion_a ?? 3, inicio: plan.inicio || null,
      modo: plan.modo || "temporada", lugar: plan.lugar || habitual, material: plan.material ?? null,
    },
    modulos: Object.fromEntries(MODULOS.map((m) => [m.id, a.modulos?.[m.id] ?? m.activo])),
  };
}

/**
 * El entorno, completado con lo que la instalación web guarda en el KV. TELEGRAM_CHAT_ID y PUBLIC_URL, si están
 * puestas, mandan sobre el KV. El permiso de Polar es al revés: caduca al año y el del KV es el que se renueva.
 */
export async function entorno(env, store) {
  if (!store?.getJson) return env;
  const lee = (clave, k) => (vacia(env[clave]) ? store.getJson(k) : null);
  const [dueno, url, polar] = await Promise.all([lee("TELEGRAM_CHAT_ID", KEY_DUENO), lee("PUBLIC_URL", KEY_URL), store.getJson(KEY_POLAR)]);
  return { ...env, ...(dueno ? { TELEGRAM_CHAT_ID: String(dueno) } : {}), ...(url ? { PUBLIC_URL: url } : {}), ...(polar?.token ? { POLAR_ACCESS_TOKEN: polar.token } : {}) };
}
const NECESARIAS = ["INTERVALS_API_KEY", "INTERVALS_ATHLETE_ID", "ANTHROPIC_API_KEY", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"];
/** Las claves imprescindibles que aún no están. */
export const faltan = (env) => NECESARIAS.filter((k) => vacia(env[k]));

/** Claves y variables del entorno. */
export function loadConfig(env) {
  const req = (k) => {
    const v = env[k];
    if (vacia(v)) throw new Error(k === "TELEGRAM_CHAT_ID" ? "Falta vincular Telegram (TELEGRAM_CHAT_ID): abre /setup" : `Falta la variable ${k}: abre /setup`);
    return String(v).trim();
  };
  const num = (k, d) => {
    const v = env[k];
    if (vacia(v)) return d;
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };
  return {
    icuKey: req("INTERVALS_API_KEY"),
    athleteId: req("INTERVALS_ATHLETE_ID"),
    anthropicKey: req("ANTHROPIC_API_KEY"),
    model: (env.ANTHROPIC_MODEL || "claude-sonnet-5-5").trim(), // o "claude-haiku-5-5" para gastar menos
    tgToken: req("TELEGRAM_BOT_TOKEN"),
    tgChat: req("TELEGRAM_CHAT_ID"),
    polarToken: (env.POLAR_ACCESS_TOKEN || "").trim(),
    profile: env.ATHLETE_PROFILE || "",
    publicUrl: (env.PUBLIC_URL || "").trim().replace(/\/$/, ""), // de aquí coge Telegram las fotos de los ejercicios
    tz: env.TIMEZONE || "Europe/Madrid",
    hrMax: num("HR_MAX", 0),
    maxAgeH: num("MAX_AGE_HOURS", 48),                     // no comenta sesiones más antiguas
    swimWaitH: num("SWIM_WAIT_HOURS", 6),                  // con Polar: cuánto espera el pulso del sensor para comentar la natación
    polarOnlyDelayH: num("POLAR_ONLY_DELAY_HOURS", 0.25),  // margen antes de comentar una sesión grabada solo con el sensor
    polarOnlyName: (env.POLAR_ONLY_NAME || "Baloncesto").trim(), // el modo grabación las guarda como "Otro interior"
    uploadFallbackH: num("UPLOAD_FALLBACK_HOURS", 3),      // si en este tiempo no llega la copia por otra vía, la sube el entrenador
    maxPerRun: num("MAX_PER_RUN", 2),
    chatMaxPerDay: num("CHAT_MAX_PER_DAY", 30),
    uploadPolarOnly: String(env.UPLOAD_POLAR_ONLY ?? "1") !== "0",  // "0" para no subir nunca esas sesiones a intervals.icu
    writeDescription: String(env.WRITE_DESCRIPTION ?? "1") !== "0", // guarda el análisis en la descripción de intervals.icu
    systemPrompt: env.COACH_SYSTEM_PROMPT || "",
  };
}

/** Claves del entorno + ajustes de la persona. Lo del KV manda sobre las variables del panel. */
export function conAjustes(env, guardado) {
  const aj = completa(guardado);
  const c = loadConfig({ ...env, ...aj.vars, ...(aj.perfil ? { ATHLETE_PROFILE: aj.perfil } : {}) });
  return { ...c, aj, modulos: aj.modulos };
}
export const leeConfig = async (env, store, ajustes) => conAjustes(await entorno(env, store), ajustes || (await store?.getJson?.(KEY_CONFIG)));

// ───────────── cambios ─────────────
const falla = (t) => { throw new Error(t); };
const clave = (s) => normaliza(s).replace(/ /g, "-");
const buscaLugar = (lugares, x) => (lugares[x] ? x : Object.keys(lugares).find((k) => clave(k) === clave(x) || clave(lugares[k].nombre) === clave(x)));

export function semanaDe(x) {
  const semana = {};
  for (const [d, q] of Object.entries(x || {})) {
    const n = numeroDia(d);
    if (n < 0) falla(`«${d}» no es un día de la semana`);
    if (q === "nada" || q == null) continue;
    if (!QUE.includes(q)) falla(`El baloncesto del ${d} tiene que ser ${QUE.join(", ")}`);
    semana[n] = q;
  }
  return semana;
}
function lugarDe(l) {
  const nombre = String(l?.nombre || "").trim().slice(0, 60) || falla("Falta el nombre del lugar");
  if (!(Math.abs(l.lat) <= 90) || !(Math.abs(l.lon) <= 180)) falla(`Faltan las coordenadas de ${nombre}`);
  return { nombre, ...(l.monte ? { monte: String(l.monte).trim().slice(0, 60) } : {}), lat: Math.round(l.lat * 100) / 100, lon: Math.round(l.lon * 100) / 100 };
}

/** Enciende o apaga un módulo. Devuelve los ajustes nuevos. */
export function cambiaModulo(guardado, id, si, hoy) {
  if (!ID_MODULOS.includes(id)) falla(`No existe el módulo «${id}». Hay: ${ID_MODULOS.join(", ")}`);
  const a = completa(guardado);
  a.modulos = { ...a.modulos, [id]: !!si };
  if (id === "piernas" && si) a.plan = { ...a.plan, inicio: a.plan.inicio || hoy };
  return a;
}

/** Aplica lo que llega de la herramienta cambiar_ajustes. Si algo no vale, lanza un error y no cambia nada. */
export function cambia(guardado, x, hoy) {
  let a = completa(structuredClone(guardado || {}));
  const v = (k, n, min, max) => { if (!(n >= min && n <= max)) falla(`Valor no válido: va de ${min} a ${max}`); a.vars[k] = String(n); };
  if (!Object.keys(x).length) falla("No hay nada que cambiar");
  if (x.perfil != null) {
    const t = String(x.perfil).trim();
    if (!t) falla("El perfil no puede quedar vacío");
    if (t.length > MAX_PERFIL) falla(`El perfil pasa de ${MAX_PERFIL} caracteres: resúmelo`);
    a.perfil = t;
  }
  if (x.nombre != null) a.nombre = String(x.nombre).trim().slice(0, 40);
  if (x.fc_max != null) v("HR_MAX", x.fc_max, 100, 240);
  if (x.espera_sensor_h != null) v("SWIM_WAIT_HOURS", x.espera_sensor_h, 0, 48);
  if (x.zona_horaria != null) {
    try { new Intl.DateTimeFormat("es", { timeZone: x.zona_horaria }); } catch { falla("No conozco esa zona horaria"); }
    a.vars.TIMEZONE = x.zona_horaria;
  }
  if (x.lugar) {
    const l = lugarDe(x.lugar), k = buscaLugar(a.lugares, l.nombre) || clave(l.nombre) || falla("Falta el nombre del lugar");
    a.lugares = { ...a.lugares, [k]: l };
  }
  if (x.lugar_habitual != null) a.lugar_habitual = buscaLugar(a.lugares, x.lugar_habitual) || falla("Ese lugar no está guardado");
  if (x.borrar_lugar != null) {
    const k = buscaLugar(a.lugares, x.borrar_lugar) || falla("Ese lugar no está guardado");
    if (k === a.lugar_habitual && Object.keys(a.lugares).length > 1) falla("Es su lugar habitual: cambia antes cuál es el habitual");
    const { [k]: _, ...resto } = a.lugares;
    a.lugares = resto;
    if (a.lugar_habitual === k) a.lugar_habitual = null;
    if (a.plan.lugar === k) a.plan.lugar = null;
  }
  if (x.baloncesto_semana) a.semana = semanaDe(x.baloncesto_semana);
  if (x.hora_entreno != null) { if (!(x.hora_entreno >= 0 && x.hora_entreno < 24)) falla("La hora va de 0 a 24"); a.hora_entreno = x.hora_entreno; }
  if (x.dia_sesion_a != null) { const n = numeroDia(x.dia_sesion_a); if (n < 0) falla("No es un día de la semana"); a.plan.dia_sesion_a = n; }
  if (x.propuesta_diaria != null) a.plan.propuesta_diaria = !!x.propuesta_diaria;
  for (const [id, si] of Object.entries(x.modulos || {})) a = cambiaModulo(a, id, si, hoy);
  return completa(a);
}

/** Guarda los ajustes y deja una copia de los anteriores. */
export async function guardaConfig(store, antes, despues) {
  if (antes) await store.putJson(KEY_ANTERIOR, { ...antes, guardado: isoDate(Date.now()) });
  await store.putJson(KEY_CONFIG, despues);
}

/** Pasa un ajustes.json (días con nombre) al formato del KV. Devuelve { ajustes, mal }. */
export function deArchivo(a, perfil = "") {
  const mal = [], prueba = (f) => { try { return f(); } catch (e) { mal.push(e.message); } };
  const lugares = {}, plan = a.plan || {};
  for (const [k, l] of Object.entries(a.lugares || {})) lugares[k] = prueba(() => lugarDe(l));
  for (const k of [a.lugar_habitual, plan.lugar]) if (k && !lugares[k]) mal.push(`«${k}» no está en lugares`);
  const dia_sesion_a = numeroDia(plan.dia_sesion_a || "miercoles");
  if (dia_sesion_a < 0) mal.push(`plan.dia_sesion_a: «${plan.dia_sesion_a}» no es un día`);
  if (plan.inicio && !fechaValida(plan.inicio)) mal.push("plan.inicio va como AAAA-MM-DD");
  if (!["temporada", "vacaciones"].includes(plan.modo || "temporada")) mal.push("plan.modo: temporada o vacaciones");
  if (![null, undefined, "gimnasio", "casa", "nada"].includes(plan.material)) mal.push("plan.material: gimnasio, casa, nada o null");
  for (const k of Object.keys(a.vars || {})) if (!VARS.includes(k)) mal.push(`vars.${k}: no es un ajuste. Las claves van en los secretos`);
  for (const k of Object.keys(a.modulos || {})) if (!ID_MODULOS.includes(k)) mal.push(`modulos.${k}: no existe. Hay: ${ID_MODULOS.join(", ")}`);
  const semana = prueba(() => semanaDe(a.baloncesto?.semana)) || {};
  const ajustes = completa({ ...a, perfil: perfil.trim(), lugares, semana, hora_entreno: a.baloncesto?.hora_entreno, plan: { ...plan, dia_sesion_a } });
  if (ajustes.modulos.piernas && !ajustes.plan.inicio) mal.push("Falta plan.inicio (AAAA-MM-DD)");
  if (perfil.trim().length > MAX_PERFIL) mal.push(`El perfil pasa de ${MAX_PERFIL} caracteres`);
  return { ajustes, mal };
}

// ───────────── enseñarlos ─────────────
/** Los ajustes para Claude, sin el perfil, que va aparte. */
export function resumenAjustes(c) {
  const { aj } = c;
  return {
    modulos: Object.fromEntries(MODULOS.map((m) => [m.id, c.modulos[m.id] ? "encendido" : "apagado"])),
    nombre: aj.nombre || undefined, zona_horaria: c.tz, lugares: aj.lugares, lugar_habitual: aj.lugar_habitual || undefined,
    ...(c.modulos.baloncesto ? { baloncesto_semana: Object.fromEntries(Object.entries(aj.semana).map(([d, q]) => [DIAS[d], q])), hora_entreno: aj.hora_entreno } : {}),
    ...(c.modulos.piernas ? { dia_sesion_a: DIAS[aj.plan.dia_sesion_a], propuesta_diaria: aj.plan.propuesta_diaria } : {}),
    ...(c.polarToken && c.modulos.natacion ? { espera_sensor_h: c.swimWaitH } : {}),
  };
}

const hhmm = (h) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
export function textoPerfil(c) {
  const { aj } = c, l = [c.profile || "Aún no sé nada de ti: cuéntame quién eres, qué deportes haces, con qué reloj o sensores y qué buscas.", ""];
  if (aj.nombre) l.push(`Nombre: ${aj.nombre}`);
  l.push(`FC máxima: ${c.hrMax || "sin poner"}`);
  const lugares = Object.entries(aj.lugares);
  l.push(`Lugares: ${lugares.map(([k, x]) => `${x.nombre}${x.monte ? ` (monte ${x.monte})` : ""}${k === aj.lugar_habitual ? ", el habitual" : ""}`).join("; ") || "ninguno"}`);
  if (c.modulos.baloncesto) l.push(`Baloncesto: ${[1, 2, 3, 4, 5, 6, 0].filter((d) => aj.semana[d]).map((d) => `${DIAS[d]}, ${aj.semana[d].replace("_", " de ").replace("de federado", "federado")}`).join("; ") || "sin días fijos"}. Entreno a las ${hhmm(aj.hora_entreno)}`);
  if (c.modulos.piernas) l.push(`Sesión fuerte de piernas: ${DIAS[aj.plan.dia_sesion_a]}. Propuesta por la mañana: ${aj.plan.propuesta_diaria ? "sí" : "no"}`);
  l.push("", "Para cambiar algo, dímelo con tus palabras: «ahora entreno los jueves», «ya no me duele la rodilla». Módulos: /modulos");
  return l.join("\n");
}
export function textoModulos(c) {
  const de = (t) => MODULOS.filter((m) => m.tipo === t).map((m) => `${c.modulos[m.id] ? "✅" : "⬜"} ${m.id}: ${m.que}`);
  return ["Deportes", ...de("deporte"), "", "Extras", ...de("extra"), "",
    `Sensor Polar sin reloj: ${c.polarToken ? "conectado" : "sin conectar (es opcional)"}. Lo demás llega por intervals.icu`, "",
    "Para cambiar uno: /modulos trail sí, /modulos fotos no. Sea cual sea el deporte, comento todas las sesiones."].join("\n");
}
/** "/modulos trail no" → { id, si }, o null si no se entiende. */
export function leeModulos(texto) {
  const p = normaliza(texto).split(" ").slice(1);
  const id = p.map((x) => MODULOS.find((m) => m.id === x || normaliza(m.nombre) === x)?.id).find(Boolean);
  const si = p.some((x) => ["si", "on", "activa", "activar", "enciende", "encender"].includes(x)), no = p.some((x) => ["no", "off", "desactiva", "desactivar", "apaga", "apagar", "quita", "quitar"].includes(x));
  return id && si !== no ? { id, si } : null;
}

export const herramientaAjustes = () => ({
  name: "cambiar_ajustes",
  description: "Cambia de forma permanente el perfil del atleta o sus ajustes. Manda solo lo que cambie.",
  input_schema: { type: "object", properties: {
    perfil: { type: "string", description: `Texto completo del perfil, que sustituye al actual. Máximo ${MAX_PERFIL} caracteres` },
    nombre: { type: "string", description: "Cómo saludarle" },
    fc_max: { type: "integer" },
    zona_horaria: { type: "string", description: "Por ejemplo Europe/Madrid" },
    lugar: { type: "object", description: "Añade o cambia un sitio donde entrena", properties: {
      nombre: { type: "string" }, lat: { type: "number", description: "Aproximada, dos decimales" }, lon: { type: "number" },
      monte: { type: "string", description: "Solo si hay monte cerca para trail, p. ej. «por el valle»" },
    }, required: ["nombre", "lat", "lon"] },
    lugar_habitual: { type: "string" },
    borrar_lugar: { type: "string" },
    baloncesto_semana: { type: "object", description: `La semana completa: día → ${QUE.join(", ")}. Sustituye a la actual`, additionalProperties: { type: "string", enum: QUE } },
    hora_entreno: { type: "number", description: "Hora del entreno de baloncesto: 21.5 son las 21:30" },
    dia_sesion_a: { type: "string", description: "Día de la sesión fuerte de piernas" },
    propuesta_diaria: { type: "boolean", description: "false para no recibir propuestas por la mañana" },
    espera_sensor_h: { type: "number", description: "Horas que la natación espera el pulso del sensor. 0 si no lo está usando" },
    modulos: { type: "object", description: `Módulo → true o false. Hay: ${ID_MODULOS.join(", ")}`, additionalProperties: { type: "boolean" } },
  } },
});
