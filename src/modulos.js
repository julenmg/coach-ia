// modulos.js — Los módulos que cada persona enciende o apaga con /modulos.
// Lo básico no es un módulo: analizar cualquier sesión de intervals.icu, el chat, las notas y el historial.
// Para añadir uno: un archivo en deportes/ o extras/ que exporte `modulo`, y una línea aquí.
import { modulo as baloncesto } from "./deportes/baloncesto.js";
import { modulo as natacion } from "./deportes/natacion.js";
import { modulo as trail, lineaMonte } from "./deportes/trail.js";
import { modulo as fotos } from "./extras/fotos.js";
import { modulo as piernas } from "./extras/piernas.js";
import { modulo as tiempo } from "./extras/tiempo.js";
import { modulo as tramos } from "./extras/tramos.js";

export const MODULOS = [baloncesto, natacion, trail, piernas, tiempo, fotos, tramos];
export const ID_MODULOS = MODULOS.map((m) => m.id);

const RECOMENDAR = {
  completo: `- Si pregunta qué hacer hoy o mañana, pide una sesión de piernas, fuerza o trail, propone una o pregunta por el tiempo para salir, usa recomendar_entreno y respeta lo que devuelva: las reglas ya están aplicadas y sus límites no se negocian. En "se_enviara" pone qué manda el bot después de tu mensaje (los ejercicios con fotos, o los detalles del trail): tú explica en 2-4 frases por qué toca, sin repetirlo, y menciona la alternativa si la hay. Si es "nada", explica por qué y propón otra cosa.`,
  trail: `- Si quiere salir al monte hoy o mañana, o pregunta por el tiempo para salir, usa recomendar_entreno y respeta lo que devuelva. Si "se_enviara" es "trail", el bot manda después los detalles: tú explica en 2-4 frases por qué toca, sin repetirlos. Si es "nada", explica por qué y propón otra cosa.`,
};

/** Reglas del chat que añaden los módulos encendidos. */
export function reglasChat(c) {
  const { piernas: p, trail: t } = c.modulos;
  return [
    ...(p ? [...piernas.chat(c), RECOMENDAR.completo, lineaMonte(c), ...piernas.chatDespues(c)] : t ? [RECOMENDAR.trail, lineaMonte(c)] : []),
    ...(c.modulos.tramos ? tramos.chat(c) : []),
    ...(c.modulos.fotos ? fotos.chat(c) : []),
  ];
}

/** Herramientas del chat de los módulos encendidos. */
export function herramientasModulos(c) {
  const { piernas: p, trail: t } = c.modulos;
  const tipos = [...(p ? ["A", "B", "T", "gimnasio"] : []), ...(t ? ["trail"] : [])];
  const recomendar = {
    name: "recomendar_entreno",
    description: p
      ? "Aplica las reglas del plan de piernas y la previsión del tiempo, y devuelve qué toca (trail, sesión A, B, T o nada) y por qué. El bot envía después los detalles."
      : "Mira la previsión, el sueño y las últimas sesiones, y devuelve si conviene salir a hacer trail y por qué. El bot envía después los detalles.",
    input_schema: { type: "object", properties: {
      tipo: { type: "string", enum: tipos, description: `Solo si pide expresamente esa sesión.${p ? " gimnasio: la que toque de A, B o T" : ""}` },
      manana: { type: "boolean", description: "true si pregunta por mañana" },
    } },
  };
  return [
    ...(p || t ? [recomendar] : []),
    ...[piernas, baloncesto, tramos].filter((m) => c.modulos[m.id]).flatMap((m) => m.herramientas(c)),
  ];
}
