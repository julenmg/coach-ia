// baloncesto.js — Baloncesto, también sin reloj y solo con un sensor de pulso, y la semana de entrenos y partidos.
import { DIAS, dow, suma } from "../fechas.js";
import { modoActual } from "../estado.js";

export const QUE = ["entreno", "partido_liga", "partido_federado"]; // el federado es el importante
/** "martes: entreno, domingo: partido_federado" */
export const semanaTexto = (aj) => [1, 2, 3, 4, 5, 6, 0].filter((d) => aj.semana[d]).map((d) => `${DIAS[d]}: ${aj.semana[d]}`).join(", ") || "sin baloncesto fijo";

export const modulo = {
  id: "baloncesto", tipo: "deporte", nombre: "Baloncesto", activo: false,
  que: "tu semana de entrenos y partidos cuenta en las propuestas; con un sensor Polar, comenta las que grabes sin reloj",
  analisis: ["- El baloncesto se suele grabar sin reloj, solo con un sensor de pulso."],
  herramientas: (c) => [{
    name: "cambiar_baloncesto",
    description: `Cambia el baloncesto de un día concreto respecto a la semana habitual (${semanaTexto(c.aj)}).`,
    input_schema: { type: "object", properties: {
      fecha: { type: "string", description: "AAAA-MM-DD" },
      que: { type: "string", enum: [...QUE, "nada", "habitual"] },
    }, required: ["fecha", "que"] },
  }],
};

export const esBaloncesto = (a) => /basket|balonc/i.test(`${a.type || ""} ${a.name || ""}`);

/** Qué baloncesto hay ese día, o null. Las excepciones mandan sobre la semana, y en vacaciones no hay. */
export function baloncesto(e, f, aj) {
  if (!aj.modulos.baloncesto) return null;
  const x = e.excepciones?.[f];
  if (x) return x === "nada" ? null : x;
  return modoActual(e, f).modo === "vacaciones" ? null : aj.semana[dow(f)] || null;
}
export const esPartido = (b) => !!b && b.startsWith("partido");
export const proximos7Dias = (e, hoy, aj) =>
  Object.fromEntries(Array.from({ length: 7 }, (_, i) => suma(hoy, i)).map((f) => [f, baloncesto(e, f, aj) || "nada"]));
