// trail.js — Trail: cuándo proponerlo, según las piernas, el baloncesto, el lugar y la previsión.
import { diaDe, dias, lunes, suma } from "../fechas.js";
import { estadoDelDia, estadoDolor, lugarActual, pesada } from "../estado.js";
import { baloncesto, esPartido } from "./baloncesto.js";

const TRAILS_SEMANA = 2; // los que propone por su cuenta

/** Línea para el chat con los sitios donde hay monte. */
export function lineaMonte(c) {
  const montes = c.modulos.trail ? Object.values(c.aj.lugares).filter((l) => l.monte).map((l) => `${l.nombre} (${l.monte})`).join(", ") : "";
  return `${montes ? `- Tiene monte cerca en ${montes}: estando allí, con buen tiempo y piernas frescas, el trail es la primera opción. ` : "- "}${c.modulos.piernas ? "Trail largo y sesión A o B el mismo día, no. " : ""}No inventes senderos, desniveles ni previsión.`;
}

export const modulo = {
  id: "trail", tipo: "deporte", nombre: "Trail", activo: true,
  que: "te propone monte cuando toca, en los lugares que tengan uno cerca",
};

// Correr al aire libre lo bastante como para dejar las piernas cargadas
export const esTrailLargo = (a) => /run/i.test(a.type || "") && !/virtual/i.test(a.type) && ((a.distance || 0) >= 8000 || (a.icu_training_load || 0) >= 50);

/**
 * ¿Trail hoy? ok: se puede; suave: solo corto y fácil; proponer: es la mejor opción del día.
 * @param tiempo análisis de analizaDia para ese día, o null
 */
export function decidirTrail({ hoy, estado: e, wellness = [], actividades = [], tiempo, ajustes: aj }) {
  const dia = estadoDelDia(wellness, hoy), dolor = estadoDolor(e, hoy), lugar = lugarActual(e, hoy, aj);
  const no = [], suave = [];
  const b = baloncesto(e, hoy, aj), manana = baloncesto(e, suma(hoy, 1), aj), pasado = baloncesto(e, suma(hoy, 2), aj);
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
    proponer: ok && !suave.length && !!tiempo?.bueno && aj.modulos.trail && !!aj.lugares[lugar]?.monte && semana < TRAILS_SEMANA && e.rechazada !== hoy,
  };
}

export function textoTrail(t, hrMax, aj) {
  const km = t.suave ? "6-8 km" : "10-12 km", w = t.tiempo;
  const l = [`Trail ${aj.lugares[t.lugar]?.monte || ""} · ${km} · suave`.replace("  ", " "), ""];
  if (w?.bueno) l.push(`• Tiempo: bueno de ${w.desde} a ${w.hasta} h, ${w.temp_min === w.temp_max ? w.temp_max : `${w.temp_min}-${w.temp_max}`} °C, rachas de hasta ${w.racha_max} km/h y ${w.prob_lluvia} % de probabilidad de lluvia como mucho.${w.barro ? " Ha llovido en las horas anteriores: espera barro y piedra resbaladiza." : ""}`);
  else if (!w) l.push("• Tiempo: no he podido ver la previsión. Míralo antes de salir.");
  l.push(`• Ritmo: que puedas hablar${hrMax ? `, casi todo por debajo de ${Math.round(hrMax * 0.8)} pulsaciones` : ""}. Las subidas fuertes, andando; en las bajadas, pasos cortos.`);
  if (t.sin_correr_2_semanas) l.push("• Llevas al menos dos semanas sin correr en exterior: empieza por la distancia corta y, si las piernas pesan, recorta.");
  l.push("• Lleva agua, cortavientos y el móvil cargado, y dile a alguien por dónde vas. Vuelve con luz.");
  l.push("", "Grábalo en el reloj como trail running. Al día siguiente, nada de saltos ni pierna pesada.");
  return l.join("\n");
}
