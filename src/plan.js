// plan.js — Plan de piernas: estado, reglas (sección 8 de piernas-temporada.md) y contenido de las sesiones.
// Todo son funciones puras: ni red ni KV. Las fechas son textos AAAA-MM-DD en hora local.
import { AJUSTES, EJERCICIOS, SESIONES, SUSTITUCIONES } from "./plan-datos.js";
import { buscaSlugs } from "./ejercicios.js";
import { LUGARES } from "./tiempo.js";

export const KEY_PLAN = "plan:estado"; // lo escribe el chat
export const KEY_AVISO = "plan:aviso"; // lo escribe el cron: { fecha, tipo, texto, parón }

// Umbrales que el plan deja abiertos
const HRV_BAJA = 0.8;      // «claramente por debajo de su media»: menos del 80 %
const FORMA_BAJA = -20;    // «muy en negativo»: CTL − ATL
const PARTIDO_DURO = 70;   // carga de intervals.icu a partir de la que un partido fue duro
const DIAS_PARON = 5;
const TRAILS_SEMANA = 2;    // los que propone por su cuenta

export const ESTADO_INICIAL = {
  inicio: AJUSTES.plan.inicio, modo: AJUSTES.plan.modo, hasta: null, vuelta: null, material: AJUSTES.plan.material, lugar: AJUSTES.plan.lugar,
  sesiones: [], cargas: {}, dolor: [], excepciones: {}, rechazada: null, propuesta: null,
};

// ───────────── fechas ─────────────
const ms = (f) => Date.parse(f + "T00:00:00Z");
export const suma = (f, n) => new Date(ms(f) + n * 864e5).toISOString().slice(0, 10);
export const dias = (a, b) => Math.round((ms(b) - ms(a)) / 864e5); // de a hasta b
const dow = (f) => new Date(ms(f)).getUTCDay(); // 0 = domingo
export const lunes = (f) => suma(f, -((dow(f) + 6) % 7));
export const FECHA = /^\d{4}-\d{2}-\d{2}$/;
export const fechaValida = (f) => FECHA.test(f) && !Number.isNaN(ms(f)) && new Date(ms(f)).toISOString().slice(0, 10) === f;

export const esBaloncesto = (a) => /basket|balonc/i.test(`${a.type || ""} ${a.name || ""}`);
export const esFuerza = (a) => /weight|strength/i.test(a.type || "") && !esBaloncesto(a);

// Correr al aire libre lo bastante como para dejar las piernas cargadas
export const esTrailLargo = (a) => /run/i.test(a.type || "") && !/virtual/i.test(a.type) && ((a.distance || 0) >= 8000 || (a.icu_training_load || 0) >= 50);
const diaDe = (a) => String(a.start_date_local).slice(0, 10);

// ───────────── modo, calendario y semana ─────────────
export function modoActual(e, hoy) {
  if (e.modo === "vacaciones" && (!e.hasta || hoy <= e.hasta)) return { modo: "vacaciones", hasta: e.hasta };
  const vuelta = e.modo === "vacaciones" ? suma(e.hasta, 1) : e.vuelta;
  return { modo: "temporada", semana_de_vuelta: !!vuelta && lunes(vuelta) === lunes(hoy) };
}

// Al acabar las vacaciones vuelve a su lugar habitual
export const lugarActual = (e, hoy) => (e.modo === "vacaciones" && modoActual(e, hoy).modo !== "vacaciones" ? AJUSTES.lugar_habitual : e.lugar);

const SEMANA = AJUSTES.semana; // día (0 = domingo) → entreno, partido_liga o partido_federado (el importante)
const JUEGA = Object.keys(SEMANA).length > 0;
export function baloncesto(e, f) {
  const x = e.excepciones?.[f];
  if (x) return x === "nada" ? null : x;
  return modoActual(e, f).modo === "vacaciones" ? null : SEMANA[dow(f)] || null;
}
const esPartido = (b) => !!b && b.startsWith("partido");

const pesada = (s) => s.tipo === "A" || s.tipo === "B";
const ultima = (l) => l.reduce((m, s) => (!m || s.fecha > m.fecha ? s : m), null);

export const nombreBloque = (n) => (n <= 4 ? "Base" : n <= 8 ? "Carga" : "Potencia");
/** Semana del plan. Si falla dos semanas seguidas, se queda en la última hecha hasta que vuelva a hacer una. */
export function semanaPlan(e, hoy) {
  let n = 1, hecha = 0, falladas = 0;
  for (let l = lunes(e.inicio); l < lunes(hoy); l = suma(l, 7)) {
    const ok = e.sesiones.some((s) => pesada(s) && s.fecha >= e.inicio && lunes(s.fecha) === l);
    if (ok) { hecha = n; falladas = 0; n++; }
    else if (hecha && ++falladas < 2) n++; // la semana 1 no pasa hasta que hace la primera
    else n = Math.max(1, hecha);
  }
  const semana = Math.min(n, 12);
  const num = semana <= 4 ? 1 : semana <= 8 ? 2 : 3;
  return {
    semana, bloque: num, nombre: nombreBloque(semana), descarga: semana % 4 === 0,
    ...(hoy < e.inicio ? { sin_empezar: true } : {}), ...(n > 12 ? { terminado: true } : {}),
  };
}

// ───────────── estado del día ─────────────
export function estadoDelDia(wellness, hoy) {
  const w = (wellness || []).find((x) => x.id === hoy) || {};
  const previas = (wellness || []).filter((x) => x.id < hoy && x.hrv > 0).map((x) => x.hrv);
  const media = previas.length >= 3 ? previas.reduce((a, b) => a + b, 0) / previas.length : null;
  const tsb = w.forma_tsb ?? ultima((wellness || []).filter((x) => x.forma_tsb != null).map((x) => ({ ...x, fecha: x.id })))?.forma_tsb;
  const malo = [];
  const h = w.sleepSecs > 0 ? Math.round(w.sleepSecs / 360) / 10 : null;
  if (h != null && w.sleepSecs < 6 * 3600) malo.push(`has dormido ${String(h).replace(".", ",")} h`);
  if (media && w.hrv > 0 && w.hrv < media * HRV_BAJA) malo.push(`tu HRV (${w.hrv}) está claramente por debajo de tu media (${Math.round(media)})`);
  if (tsb != null && tsb <= FORMA_BAJA) malo.push(`tu forma está muy en negativo (${tsb})`);
  return { malo, sueno_h: h, hrv: w.hrv ?? null, con_datos: h != null || w.hrv > 0 };
}

export function estadoDolor(e, hoy) {
  const alto = e.dolor.filter((d) => d.nota > 3 || d.persiste);
  return {
    alarma: e.dolor.find((d) => d.alarma) || null,
    limita: alto.length ? alto : null,
    fisio: e.dolor.filter((d) => d.nota > 0 && dias(d.desde, hoy) > 7),
  };
}

// ───────────── decisión ─────────────
/**
 * Qué sesión toca hoy, según las reglas.
 * @param {object} x { hoy, hora?: 0-24, estado, wellness, actividades, pedido?: "A"|"B"|"T" }
 * @returns { sesion, permitidas, motivos, ajustes, dia, plan, modo }
 */
export function decidir({ hoy, hora = 9.5, estado: e, wellness = [], actividades = [], pedido }) {
  const modo = modoActual(e, hoy), plan = semanaPlan(e, hoy), dia = estadoDelDia(wellness, hoy), dolor = estadoDolor(e, hoy);
  const vac = modo.modo === "vacaciones";
  const motivos = [];
  const hechas = e.sesiones.filter((s) => s.fecha <= hoy);
  const semana = hechas.filter((s) => lunes(s.fecha) === lunes(hoy)).map((s) => s.tipo);
  const fuerte = ultima(hechas.filter(pesada));
  const sinRegistrar = ultima(actividades.filter(esFuerza).map((a) => ({ fecha: String(a.start_date_local).slice(0, 10) }))
    .filter((a) => dias(a.fecha, hoy) <= 1 && dias(a.fecha, hoy) >= 0 && !hechas.some((s) => s.fecha === a.fecha)));
  const ajustes = { sin_saltos: !!dolor.limita, menos_carga: !!dolor.limita, descarga: plan.descarga || !!modo.semana_de_vuelta };
  const fin = (sesion, permitidas) => ({ sesion, permitidas, motivos, ajustes, dia, plan, modo });

  if (dolor.fisio.length) motivos.push(`el dolor de ${dolor.fisio[0].zona} dura más de una semana: que lo vea un fisioterapeuta`);
  if (dolor.alarma) {
    motivos.push(`señal de alarma en ${dolor.alarma.zona}: para, 48 h sin saltos como mínimo, y que lo valore un profesional antes de seguir`);
    return fin(null, []);
  }
  const b = baloncesto(e, hoy);
  if (esPartido(b)) { motivos.push("hoy hay partido"); return fin(null, []); }
  if (hechas.some((s) => s.fecha === hoy)) { motivos.push("ya has hecho una sesión de piernas hoy"); return fin(null, []); }
  if (dolor.limita) motivos.push(`dolor de ${dolor.limita[0].zona} (${dolor.limita[0].nota}/10): sin saltos y con un 30 % menos de carga`);

  // Por qué no se puede A ni B
  const veto = [];
  const manana = baloncesto(e, suma(hoy, 1)), pasado = baloncesto(e, suma(hoy, 2));
  const inicio = (x) => (x === "entreno" ? AJUSTES.hora_entreno : 0); // la hora de los partidos no se sabe: se cuenta desde las 0:00
  if (b) veto.push("hoy tienes entreno de baloncesto");
  else if (manana) veto.push("mañana tienes baloncesto");
  else if (pasado && 48 + inicio(pasado) - hora <= 36) veto.push("tienes baloncesto en menos de 36 h");
  else if (pasado === "partido_federado") veto.push("faltan menos de 48 h para el partido federado");
  if (fuerte && dias(fuerte.fecha, hoy) < 2) veto.push(`hiciste la sesión ${fuerte.tipo} hace menos de 48 h`);
  if (sinRegistrar) veto.push("hay una sesión de fuerza reciente y no sé si fue de piernas");
  if (actividades.some((a) => esTrailLargo(a) && dias(diaDe(a), hoy) >= 0 && dias(diaDe(a), hoy) < 2)) veto.push("hiciste un trail largo hace menos de 48 h");
  if (dia.malo.length) veto.push(...dia.malo);

  const puedeB = vac;
  const pesadas = veto.length ? [] : ["A", ...(puedeB ? ["B"] : [])].filter((t) => !semana.includes(t));
  const permitidas = [...pesadas, "T"];

  if (pedido) {
    if (permitidas.includes(pedido)) return fin(pedido, permitidas);
    motivos.push(...(veto.length ? veto : [pedido === "B" && !puedeB ? "la sesión B es para vacaciones" : `ya has hecho la sesión ${pedido} esta semana`]));
    return fin(null, permitidas);
  }
  if (e.rechazada === hoy) { motivos.push("ya me has dicho que hoy no"); return fin(null, permitidas); }

  motivos.push(...veto);
  if (pesadas.length) {
    const s = pesadas.find((t) => t !== fuerte?.tipo) || pesadas[0];
    if (fuerte) motivos.push(`la última sesión fuerte fue la ${fuerte.tipo}, hace ${dias(fuerte.fecha, hoy)} días`);
    return fin(s, permitidas);
  }
  if (!veto.length) motivos.push("ya has hecho las sesiones fuertes de esta semana");
  if (b || semana.includes("T")) { if (semana.includes("T")) motivos.push("la T de esta semana ya está hecha"); return fin(null, permitidas); }
  return fin("T", permitidas);
}

/**
 * ¿Trail hoy? ok: se puede; suave: solo corto y fácil; proponer: es la mejor opción del día.
 * @param tiempo análisis de analizaDia para ese día, o null
 */
export function decidirTrail({ hoy, estado: e, wellness = [], actividades = [], tiempo }) {
  const dia = estadoDelDia(wellness, hoy), dolor = estadoDolor(e, hoy), lugar = lugarActual(e, hoy);
  const no = [], suave = [];
  const b = baloncesto(e, hoy), manana = baloncesto(e, suma(hoy, 1)), pasado = baloncesto(e, suma(hoy, 2));
  if (dolor.alarma || dolor.limita) no.push(`dolor de ${(dolor.alarma || dolor.limita[0]).zona}`);
  if (b) no.push(esPartido(b) ? "hoy hay partido" : "hoy tienes entreno de baloncesto");
  if (esPartido(manana)) no.push("mañana hay partido");
  if (e.sesiones.some((s) => s.fecha === hoy)) no.push("ya has hecho una sesión de piernas hoy");
  const largos = actividades.filter((a) => /run/i.test(a.type || "") && !/virtual/i.test(a.type)).map((a) => ({ f: diaDe(a), largo: esTrailLargo(a) })).filter((x) => x.f <= hoy);
  if (largos.some((x) => x.f === hoy)) no.push("ya has corrido hoy");
  if (tiempo && !tiempo.bueno) no.push(...tiempo.pegas);
  if (manana === "entreno") suave.push("mañana tienes entreno");
  if (pasado === "partido_federado") suave.push("faltan menos de 48 h para el partido federado");
  if (e.sesiones.some((s) => pesada(s) && s.fecha < hoy && dias(s.fecha, hoy) < 2)) suave.push("ayer hiciste pierna fuerte");
  if (largos.some((x) => x.largo && x.f < hoy && dias(x.f, hoy) < 2)) suave.push("ayer hiciste un trail largo");
  suave.push(...dia.malo);
  const semana = largos.filter((x) => x.largo && lunes(x.f) === lunes(hoy)).length;
  const ok = !no.length;
  return {
    ok, dia, suave: suave.length > 0, motivos: [...no, ...suave], tiempo: tiempo || null, lugar,
    sin_correr_2_semanas: !largos.length || undefined,
    proponer: ok && !suave.length && !!tiempo?.bueno && !!LUGARES[lugar]?.monte && semana < TRAILS_SEMANA && e.rechazada !== hoy,
  };
}

export function textoTrail(t, hrMax) {
  const km = t.suave ? "6-8 km" : "10-12 km", w = t.tiempo;
  const l = [`Trail ${LUGARES[t.lugar]?.monte || ""} · ${km} · suave`.replace("  ", " "), ""];
  if (w?.bueno) l.push(`• Tiempo: bueno de ${w.desde} a ${w.hasta} h, ${w.temp_min === w.temp_max ? w.temp_max : `${w.temp_min}-${w.temp_max}`} °C, rachas de hasta ${w.racha_max} km/h y ${w.prob_lluvia} % de probabilidad de lluvia como mucho.${w.barro ? " Ha llovido en las horas anteriores: espera barro y piedra resbaladiza." : ""}`);
  else if (!w) l.push("• Tiempo: no he podido ver la previsión. Míralo antes de salir.");
  l.push(`• Ritmo: que puedas hablar${hrMax ? `, casi todo por debajo de ${Math.round(hrMax * 0.8)} pulsaciones` : ""}. Las subidas fuertes, andando; en las bajadas, pasos cortos.`);
  if (t.sin_correr_2_semanas) l.push("• Llevas al menos dos semanas sin correr en exterior: empieza por la distancia corta y, si las piernas pesan, recorta.");
  l.push("• Lleva agua, cortavientos y el móvil cargado, y dile a alguien por dónde vas. Vuelve con luz.");
  l.push("", "Grábalo en el reloj como trail running. Al día siguiente, nada de saltos ni pierna pesada.");
  return l.join("\n");
}

/** Mensaje de la mañana: { sesion } y/o { paron: true }, o null si no hay nada que decir. */
export function decidirAviso({ hoy, estado: e, wellness, actividades, icuOk = true, aviso, tiempo }) {
  if (aviso?.fecha === hoy || e.rechazada === hoy || e.propuesta === hoy) return null;
  const { modo } = modoActual(e, hoy);
  let paron = false;
  if (JUEGA && modo === "temporada" && icuOk && !(aviso?.paron && dias(aviso.paron, hoy) < 7)) {
    const ult = [...actividades.filter(esBaloncesto).map((a) => String(a.start_date_local).slice(0, 10)),
      e.modo === "vacaciones" ? suma(e.hasta, 1) : e.vuelta || ""].sort().pop();
    paron = !ult || dias(ult, hoy) > DIAS_PARON;
  }
  let d = null;
  const t = icuOk ? decidirTrail({ hoy, estado: e, wellness, actividades, tiempo }) : null;
  const trail = modo === "vacaciones" && t?.proponer ? t : null;
  if (hoy >= e.inicio) {
    const x = decidir({ hoy, estado: e, wellness, actividades });
    const reciente = e.sesiones.some((s) => s.fecha <= hoy && dias(s.fecha, hoy) < 2);
    const ayer = Math.max(0, ...actividades.filter((a) => esBaloncesto(a) && String(a.start_date_local).startsWith(suma(hoy, -1))).map((a) => a.icu_training_load || 0));
    const toca = modo === "vacaciones" ? !reciente : dow(hoy) === AJUSTES.plan.dia_sesion_a || (baloncesto(e, suma(hoy, -1)) === "partido_federado" && ayer >= PARTIDO_DURO);
    if (toca && x.sesion) d = x;
  }
  return d || trail || paron ? { decision: d, trail, paron } : null;
}

// ───────────── contenido de la sesión ─────────────
const porSlug = new Map(EJERCICIOS.map((e) => [e.slug, e]));
export const ejercicio = (slug) => porSlug.get(slug);
export const buscaEjercicio = (texto) => buscaSlugs(texto, EJERCICIOS)[0] || null;
const esSalto = (slugs) => slugs.some((s) => porSlug.get(s)?.grupo === "Saltos" || s === "jump-squat");
const redondea = (kg) => Math.round(kg * 2) / 2;

function sinGimnasio(it, yaHayBulgaro) {
  const [slug] = it.slugs;
  if (slug === "puente-gluteo-una-pierna") return { ...it, nombre: "Puente de glúteo a una pierna", slugs: [slug] };
  const s = SUSTITUCIONES.find((x) => x.slugs_de.includes(slug === "sentadilla-trasera" ? "sentadilla-goblet" : slug));
  if (slug === "sentadilla-goblet" || slug === "sentadilla-trasera") {
    return yaHayBulgaro
      ? { ...it, nombre: "Sentadilla con mochila cargada (baja en 4 s)", slugs: ["sentadilla-goblet"] }
      : { ...it, nombre: s.a, slugs: s.slugs_a };
  }
  if (s?.slugs_a.length) {
    const reps = /una pierna/.test(s.a) && !/lado/.test(it.reps) ? `${it.reps} por lado` : it.reps;
    return { ...it, reps, nombre: s.a, slugs: s.slugs_a.slice(0, 1) };
  }
  if (slug === "nordico") return { ...it, nota: "pies sujetos bajo el sofá y un cojín bajo las rodillas" };
  if (slug === "propiocepcion") return { ...it, nota: "sobre un cojín doblado, cuando lo domines" };
  if (slug === "salto-a-caja" || slug === "depth-jump") return { ...it, nota: "en un escalón o banco firme de 30–40 cm" };
  return it;
}

function sinPeso(it) {
  const n = it.nombre.replace(/ con mochila cargada| con mochila o mancuerna| con mancuernas ligeras| con carga alta| con carga| con peso| con mochila/g, "");
  return { ...it, nombre: n };
}

/** Peso para hoy a partir del último que contó. */
export function siguienteCarga(ult, plan, ajustes) {
  if (!ult?.kg) return null;
  if (ajustes.menos_carga) return redondea(ult.kg * 0.7);
  if (plan.bloque === 2 && !ajustes.descarga && ult.completado) return Math.max(redondea(ult.kg * 1.05), ult.kg);
  return ult.kg;
}

export function montarSesion(tipo, { plan, ajustes, modo }, e) {
  let items = tipo === "A" ? [...SESIONES.calentamiento, ...SESIONES.A[plan.bloque]] : SESIONES[tipo];
  if (tipo === "B") {
    items = items.filter((i) => plan.bloque >= 2 || !i.slugs.includes("pistol-squat"));
    if (plan.bloque === 3) items = [...items.slice(0, 1), { ...SESIONES.pivote, nota: "solo si tienes pista" }, ...items.slice(1)];
  }
  if (ajustes.sin_saltos) items = items.filter((i) => !esSalto(i.slugs));
  const bulgaro = items.some((i) => i.slugs[0] === "split-squat-bulgaro");
  if (e.material === "casa" || e.material === "nada") items = items.map((i) => sinGimnasio(i, bulgaro));
  if (e.material === "nada") items = items.map(sinPeso);
  items = items.map((i) => {
    const r = { ...i };
    if (ajustes.descarga && r.series > 1 && r.parte !== "Calentamiento") r.series--;
    const ult = e.cargas[i.slugs[0]];
    const kg = e.material === "nada" ? null : siguienteCarga(ult, plan, ajustes);
    if (kg) r.kg = kg;
    return r;
  });
  return { tipo, items, slugs: [...new Set(items.flatMap((i) => i.slugs))], plan, ajustes, modo };
}

const CLAVES = {
  1: "baja lento, en 3-4 s, y acaba cada serie pudiendo hacer 3-4 más.",
  2: "si completaste todo con buena técnica, sube un 5 %. Acaba cada serie pudiendo hacer 2-3 más.",
  3: "menos repeticiones y más velocidad. Acaba cada serie pudiendo hacer 2 más.",
};
export function textoSesion(s) {
  const { tipo, plan, ajustes } = s;
  const min = tipo === "T" ? "20 min" : tipo === "B" ? "45-55 min" : ajustes.descarga || ajustes.sin_saltos ? "45-55 min" : "55-65 min";
  const l = [`Sesión ${tipo} · semana ${plan.semana} (${plan.nombre}${ajustes.descarga ? ", descarga" : ""}) · ${min}`];
  let parte = null;
  const series = (i) => (i.series ? `${i.series}×${i.reps}` : i.reps);
  for (const i of s.items) {
    if (i.parte !== parte && tipo === "A") l.push("", i.parte);
    else if (parte === null) l.push("");
    parte = i.parte;
    const extra = [i.kg && `${String(i.kg).replace(".", ",")} kg`, i.descanso && i.descanso !== "—" && `descansa ${i.descanso}`, i.nota].filter(Boolean);
    l.push(`• ${i.nombre.replace("cuando lo domine,", "cuando lo domines,").replace("si tiene banda", "si tienes banda").replace("si no puede subir", "si no puedes subir")}: ${series(i)}${extra.length ? ` (${extra.join("; ")})` : ""}`);
    if (i.slugs[0] === "pogos") l.push("• Dos series de aproximación del primer ejercicio de fuerza");
  }
  l.push("");
  if (ajustes.sin_saltos) l.push("Hoy sin saltos y con un 30 % menos de carga. Si el dolor sube, para.");
  if (tipo === "T") l.push("Todo lento y controlado, sin saltos.");
  else {
    l.push(`Claves: ${ajustes.descarga ? "es descarga: mismo peso, menos series y sin forzar." : CLAVES[plan.bloque]}${ajustes.sin_saltos ? "" : " Los saltos, en fresco: si pierdes calidad, corta la serie."}`);
    if (!ajustes.sin_saltos && !plan.sin_empezar && tipo === "A" && plan.semana === 12) l.push("Test: salto vertical (CMJ), el mejor de 3 intentos. Lo comparamos con la semana 1.");
    if (!ajustes.sin_saltos && !plan.sin_empezar && tipo === "A" && plan.semana === 1) l.push("Si puedes medirlo, apunta tu salto vertical (CMJ), el mejor de 3 intentos: lo compararemos en la semana 12.");
  }
  l.push("Grábala en el reloj como entrenamiento de fuerza. Al acabar, cuéntame pesos, repeticiones y si te ha molestado algo.");
  return l.join("\n");
}

const mayus = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export function preguntasPendientes(e, hoy) {
  const q = [], m = modoActual(e, hoy);
  if (m.modo === "vacaciones" && !m.hasta) q.push("¿Hasta qué día estás de vacaciones?");
  if (!e.material) q.push("¿Qué material tienes: gimnasio, algo en casa o nada?");
  const viejo = e.dolor.find((d) => d.nota > 0 && dias(d.fecha, hoy) >= 1);
  if (viejo) q.push(`¿Cómo va el dolor de ${viejo.zona}, de 0 a 10?`);
  return q;
}
export function textoAviso({ decision: d, trail, paron }, e, hoy, hrMax) {
  const l = [AJUSTES.nombre ? `Buenos días, ${AJUSTES.nombre}.` : "Buenos días."];
  let sesion = null;
  if (trail) {
    l[0] += " Hoy hace bueno: te propongo monte.";
    if (!trail.dia.con_datos) l.push("Aún no veo tu sueño ni tu HRV de hoy: si has dormido mal, dímelo y lo cambiamos.");
    l.push("", textoTrail(trail, hrMax));
    if (d) l.push("", `Si prefieres gimnasio, dímelo y te paso la sesión ${d.sesion}. Las dos cosas el mismo día, no.`);
  } else if (d) {
    sesion = montarSesion(d.sesion, d, e);
    l[0] += ` Hoy te propongo la sesión ${d.sesion}.`;
    if (d.motivos.length) l.push(mayus(d.motivos.join("; ")) + ".");
    l.push(d.dia.con_datos ? (d.dia.malo.length ? "" : `Estado de hoy, bien: ${[d.dia.sueno_h && `${String(d.dia.sueno_h).replace(".", ",")} h de sueño`, d.dia.hrv && `HRV ${d.dia.hrv}`].filter(Boolean).join(", ")}.`)
      : "Aún no veo tu sueño ni tu HRV de hoy: si has dormido mal, dímelo y la cambiamos.");
    l.push("", textoSesion(sesion));
  }
  if (paron) l.push("", "No me llega ningún baloncesto desde hace más de 5 días. ¿Estáis en un parón? Si quieres, paso el plan al modo vacaciones. Si has jugado, sincroniza el sensor.");
  const q = preguntasPendientes(e, hoy);
  if (q.length) l.push("", q.join(" "));
  if (d || trail) l.push("", "¿Te va bien? Si hoy no, dímelo y no insisto.");
  return { texto: l.filter((x, i) => x !== "" || l[i - 1] !== "").join("\n"), slugs: sesion?.slugs || [] };
}

/** Resumen para el contexto de Claude. */
export function contextoPlan(e, hoy) {
  const m = modoActual(e, hoy);
  return {
    ...semanaPlan(e, hoy), inicio: e.inicio, ...m, material: e.material || "sin saber", lugar: lugarActual(e, hoy),
    ultimas_sesiones: e.sesiones.slice(-8), ultimas_cargas: e.cargas, dolor: e.dolor,
    baloncesto_proximos_7_dias: Object.fromEntries(Array.from({ length: 7 }, (_, i) => suma(hoy, i)).map((f) => [f, baloncesto(e, f) || "nada"])),
    rechazada_hoy: e.rechazada === hoy || undefined, preguntas_pendientes: preguntasPendientes(e, hoy),
  };
}

// ───────────── cambios de estado (herramientas del chat) ─────────────
const falla = (t) => { throw new Error(t); };
const fecha = (f, hoy) => (f == null ? hoy : fechaValida(f) ? f : falla("Las fechas van como AAAA-MM-DD"));

export function aplicar(e, nombre, x, hoy) {
  const n = structuredClone(e);
  if (nombre === "actualizar_plan") {
    if (x.modo) {
      if (!["vacaciones", "temporada"].includes(x.modo)) falla("Modo no válido");
      if (x.modo === "temporada" && modoActual(e, hoy).modo === "vacaciones") n.vuelta = hoy;
      if (x.modo === "vacaciones" && modoActual(e, hoy).modo === "temporada") n.hasta = null;
      n.modo = x.modo;
      if (x.modo === "temporada") { n.hasta = null; n.lugar = AJUSTES.lugar_habitual; }
    }
    if (x.vacaciones_hasta) { if (n.modo !== "vacaciones") falla("Está en modo temporada"); n.hasta = fecha(x.vacaciones_hasta, hoy); }
    if (x.material) { if (!["gimnasio", "casa", "nada"].includes(x.material)) falla("Material no válido"); n.material = x.material; }
    if (x.lugar) { if (!LUGARES[x.lugar]) falla("Lugar no válido"); n.lugar = x.lugar; }
    if (x.inicio) n.inicio = fecha(x.inicio, hoy);
    if (x.rechaza_hoy) n.rechazada = hoy;
  } else if (nombre === "registrar_sesion") {
    const f = fecha(x.fecha, hoy);
    if (f > hoy) falla("La fecha es futura");
    if (x.borrar) { n.sesiones = n.sesiones.filter((s) => !(s.fecha === f && (!x.tipo || s.tipo === x.tipo))); return n; }
    if (x.tipo) {
      if (!["A", "B", "T"].includes(x.tipo)) falla("El tipo es A, B o T");
      n.sesiones = [...n.sesiones.filter((s) => !(s.fecha === f && s.tipo === x.tipo)), { fecha: f, tipo: x.tipo }]
        .sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(-60);
    }
    for (const c of x.cargas || []) {
      const slug = buscaEjercicio(c.ejercicio) || falla(`No conozco el ejercicio «${c.ejercicio}»`);
      if (n.cargas[slug]?.fecha > f) continue;
      n.cargas[slug] = { fecha: f, ...Object.fromEntries(["series", "reps", "kg", "cm", "completado"].filter((k) => c[k] != null).map((k) => [k, c[k]])) };
    }
    if (!x.tipo && !x.cargas?.length) falla("Falta el tipo de sesión o las cargas");
  } else if (nombre === "registrar_dolor") {
    const zona = String(x.zona || "").trim().toLowerCase().slice(0, 60) || falla("Falta la zona");
    if (!(x.nota >= 0 && x.nota <= 10)) falla("La nota va de 0 a 10");
    const antes = n.dolor.find((d) => d.zona === zona);
    n.dolor = n.dolor.filter((d) => d.zona !== zona);
    if (x.nota > 0 || x.alarma) {
      n.dolor.push({ zona, nota: x.nota, fecha: hoy, desde: antes?.desde || hoy, ...(x.persiste_24h ? { persiste: true } : {}), ...(x.alarma ? { alarma: true } : {}) });
    }
    n.dolor = n.dolor.slice(-8);
  } else if (nombre === "cambiar_baloncesto") {
    const f = fecha(x.fecha, hoy);
    if (!["entreno", "partido_liga", "partido_federado", "nada", "habitual"].includes(x.que)) falla("Valor no válido");
    n.excepciones = Object.fromEntries(Object.entries(n.excepciones).filter(([k]) => k !== f && k >= suma(hoy, -14)));
    if (x.que !== "habitual") n.excepciones[f] = x.que;
  } else falla("Herramienta desconocida");
  return n;
}
