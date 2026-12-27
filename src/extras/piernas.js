// piernas.js — Plan de piernas: reglas (sección 8 de piernas-temporada.md) y contenido de las sesiones.
// Todo son funciones puras: ni red ni KV. `aj` son los ajustes de cada persona (config.js).
import { EJERCICIOS, SESIONES, SUSTITUCIONES } from "../plan-datos.js";
import { diaDe, dias, dow, fechaValida, lunes, suma } from "../fechas.js";
import { estadoDelDia, estadoDolor, lugarActual, modoActual, pesada, ultima } from "../estado.js";
import { baloncesto, esBaloncesto, esPartido, proximos7Dias } from "../deportes/baloncesto.js";
import { decidirTrail, esTrailLargo, textoTrail } from "../deportes/trail.js";
import { buscaSlugs } from "./ejercicios.js";

export const KEY_AVISO = "plan:aviso"; // lo escribe el cron: { fecha, tipo, texto, parón }

const PARTIDO_DURO = 70;   // carga de intervals.icu a partir de la que un partido fue duro
const DIAS_PARON = 5;

export const modulo = {
  id: "piernas", tipo: "extra", nombre: "Plan de piernas", activo: false,
  que: "fuerza y saltos en 12 semanas, con dibujos de los ejercicios y una propuesta por la mañana",
  // Reglas para el análisis de cada sesión
  analisis: [
    `- Sigue el plan de piernas del final. plan_piernas dice en qué semana, bloque y modo está, sus últimas cargas y el dolor que ha contado. No propongas saltos ni pierna pesada en un día de partido, ni saltos con un dolor de más de 3 sobre 10. Ante un dolor puntual en un tendón o un chasquido con dolor, que pare y lo valore un profesional.`,
    `- Si sesion_de_fuerza es true, coméntala según el plan: bloque y semana, y qué progresar la próxima vez. Si cargas_de_esta_sesion es null, no las supongas: pídele en el mismo mensaje qué sesión hizo (A, B o T), pesos, repeticiones y si le molestó algo.`,
  ],
  // Reglas para el chat: antes y después de la línea del monte
  chat: () => [
    `- PLAN DE PIERNAS: está más abajo. Tenlo en cuenta en todo lo que digas. plan_piernas dice en qué semana, bloque y modo está, sus cargas y el dolor que ha contado.`,
  ],
  chatDespues: (c) => [
    `- Si pregunta cómo se hace un ejercicio, usa ver_ejercicio. La foto con la explicación se manda sola: añade solo lo que aporte algo más. Si la ficha y una nota de Revisión se contradicen, vale la Revisión.`,
    `- Actualiza el plan con las herramientas en cuanto cuente algo: vacaciones, material («hoy no tengo pesas» es casa o nada; pregunta si no está claro), sesiones hechas, pesos y repeticiones${c.modulos.baloncesto ? ", dolor o cambios de baloncesto" : " o dolor"}. Para eso no uses guardar_nota. completado es true solo si hizo todas las series con buena técnica. Si cuenta cargas y no sabes si fue la sesión A, B o T, regístralas y pregúntaselo.`,
    `- Si rechaza la propuesta de hoy (propuesta_de_esta_manana o una tuya), usa actualizar_plan con rechaza_hoy y no insistas ese día.`,
    `- No cambies de modo por tu cuenta: pregúntale antes. Si hay preguntas_pendientes, haz una cuando venga a cuento.`,
    `- Dolor puntual en un tendón o chasquido con dolor: registra alarma, dile que pare y que lo valore un profesional.`,
  ],
  herramientas: (c) => [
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
        ...(Object.keys(c.aj.lugares).length ? { lugar: { type: "string", enum: Object.keys(c.aj.lugares), description: "Dónde está" } } : {}),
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
  ],
};

export const esFuerza = (a) => /weight|strength/i.test(a.type || "") && !esBaloncesto(a);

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

// ───────────── decisión ─────────────
/**
 * Qué sesión toca hoy, según las reglas.
 * @param {object} x { hoy, hora?: 0-24, estado, wellness, actividades, pedido?: "A"|"B"|"T" }
 * @returns { sesion, permitidas, motivos, ajustes, dia, plan, modo }
 */
export function decidir({ hoy, hora = 9.5, estado: e, wellness = [], actividades = [], pedido, ajustes: aj }) {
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
  const b = baloncesto(e, hoy, aj);
  if (esPartido(b)) { motivos.push("hoy hay partido"); return fin(null, []); }
  if (hechas.some((s) => s.fecha === hoy)) { motivos.push("ya has hecho una sesión de piernas hoy"); return fin(null, []); }
  if (dolor.limita) motivos.push(`dolor de ${dolor.limita[0].zona} (${dolor.limita[0].nota}/10): sin saltos y con un 30 % menos de carga`);

  // Por qué no se puede A ni B
  const veto = [];
  const manana = baloncesto(e, suma(hoy, 1), aj), pasado = baloncesto(e, suma(hoy, 2), aj);
  const inicio = (x) => (x === "entreno" ? aj.hora_entreno : 0); // la hora de los partidos no se sabe: se cuenta desde las 0:00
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

/** Mensaje de la mañana: { sesion } y/o { paron: true }, o null si no hay nada que decir. */
export function decidirAviso({ hoy, estado: e, wellness, actividades, icuOk = true, aviso, tiempo, ajustes: aj }) {
  if (aviso?.fecha === hoy || e.rechazada === hoy || e.propuesta === hoy) return null;
  const { modo } = modoActual(e, hoy);
  let paron = false;
  if (aj.modulos.baloncesto && Object.keys(aj.semana).length && modo === "temporada" && icuOk && !(aviso?.paron && dias(aviso.paron, hoy) < 7)) {
    const ult = [...actividades.filter(esBaloncesto).map((a) => String(a.start_date_local).slice(0, 10)),
      e.modo === "vacaciones" ? suma(e.hasta, 1) : e.vuelta || ""].sort().pop();
    paron = !ult || dias(ult, hoy) > DIAS_PARON;
  }
  let d = null;
  const t = icuOk ? decidirTrail({ hoy, estado: e, wellness, actividades, tiempo, ajustes: aj }) : null;
  const trail = modo === "vacaciones" && t?.proponer ? t : null;
  if (hoy >= e.inicio) {
    const x = decidir({ hoy, estado: e, wellness, actividades, ajustes: aj });
    const reciente = e.sesiones.some((s) => s.fecha <= hoy && dias(s.fecha, hoy) < 2);
    const ayer = Math.max(0, ...actividades.filter((a) => esBaloncesto(a) && String(a.start_date_local).startsWith(suma(hoy, -1))).map((a) => a.icu_training_load || 0));
    const toca = modo === "vacaciones" ? !reciente : dow(hoy) === aj.plan.dia_sesion_a || (baloncesto(e, suma(hoy, -1), aj) === "partido_federado" && ayer >= PARTIDO_DURO);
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
export function textoAviso({ decision: d, trail, paron }, e, hoy, hrMax, aj) {
  const l = [aj.nombre ? `Buenos días, ${aj.nombre}.` : "Buenos días."];
  let sesion = null;
  if (trail) {
    l[0] += " Hoy hace bueno: te propongo monte.";
    if (!trail.dia.con_datos) l.push("Aún no veo tu sueño ni tu HRV de hoy: si has dormido mal, dímelo y lo cambiamos.");
    l.push("", textoTrail(trail, hrMax, aj));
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
export function contextoPlan(e, hoy, aj) {
  const m = modoActual(e, hoy);
  return {
    ...semanaPlan(e, hoy), inicio: e.inicio, ...m, material: e.material || "sin saber", lugar: lugarActual(e, hoy, aj),
    ultimas_sesiones: e.sesiones.slice(-8), ultimas_cargas: e.cargas, dolor: e.dolor,
    ...(aj.modulos.baloncesto ? { baloncesto_proximos_7_dias: proximos7Dias(e, hoy, aj) } : {}),
    rechazada_hoy: e.rechazada === hoy || undefined, preguntas_pendientes: preguntasPendientes(e, hoy),
  };
}

// ───────────── cambios de estado (herramientas del chat) ─────────────
const falla = (t) => { throw new Error(t); };
const fecha = (f, hoy) => (f == null ? hoy : fechaValida(f) ? f : falla("Las fechas van como AAAA-MM-DD"));

export function aplicar(e, nombre, x, hoy, aj) {
  const n = structuredClone(e);
  if (nombre === "actualizar_plan") {
    if (x.modo) {
      if (!["vacaciones", "temporada"].includes(x.modo)) falla("Modo no válido");
      if (x.modo === "temporada" && modoActual(e, hoy).modo === "vacaciones") n.vuelta = hoy;
      if (x.modo === "vacaciones" && modoActual(e, hoy).modo === "temporada") n.hasta = null;
      n.modo = x.modo;
      if (x.modo === "temporada") { n.hasta = null; n.lugar = aj.lugar_habitual; }
    }
    if (x.vacaciones_hasta) { if (n.modo !== "vacaciones") falla("Está en modo temporada"); n.hasta = fecha(x.vacaciones_hasta, hoy); }
    if (x.material) { if (!["gimnasio", "casa", "nada"].includes(x.material)) falla("Material no válido"); n.material = x.material; }
    if (x.lugar) { if (!aj.lugares[x.lugar]) falla("Lugar no válido"); n.lugar = x.lugar; }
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
