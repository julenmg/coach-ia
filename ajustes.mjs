// Lee y comprueba los ajustes personales: privado/ajustes.json o, si no existe, ajustes.example.json.
import { existsSync, readFileSync } from "node:fs";

const R = new URL("./", import.meta.url);
/** Texto de un archivo de privado/, o null si no existe. */
export const privado = (f) => { const u = new URL(`privado/${f}`, R); return existsSync(u) ? readFileSync(u, "utf8") : null; };

const DIAS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
const QUE = ["entreno", "partido_liga", "partido_federado"];
const dia = (d) => DIAS.indexOf(String(d).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());

export function leeAjustes(ejemplo = false) {
  const texto = (!ejemplo && privado("ajustes.json")) || readFileSync(new URL("ajustes.example.json", R), "utf8");
  const mal = [];
  let a;
  try { a = JSON.parse(texto); } catch (e) { console.error(`❌ ajustes.json no es un JSON válido: ${e.message}`); process.exit(1); }
  const lugares = a.lugares || {}, plan = a.plan || {};
  for (const [k, l] of Object.entries(lugares)) if (!l.nombre || !Number.isFinite(l.lat) || !Number.isFinite(l.lon)) mal.push(`lugares.${k}: faltan nombre, lat o lon`);
  for (const k of [a.lugar_habitual, plan.lugar]) if (k && !lugares[k]) mal.push(`«${k}» no está en lugares`);
  // Los días pasan a ser números, como en Date.getUTCDay (0 = domingo)
  const semana = {};
  for (const [d, q] of Object.entries(a.baloncesto?.semana || {})) {
    if (dia(d) < 0) mal.push(`baloncesto.semana: «${d}» no es un día`);
    else if (!QUE.includes(q)) mal.push(`baloncesto.semana.${d}: tiene que ser ${QUE.join(", ")}`);
    else semana[dia(d)] = q;
  }
  const dia_sesion_a = dia(plan.dia_sesion_a || "miercoles");
  if (dia_sesion_a < 0) mal.push(`plan.dia_sesion_a: «${plan.dia_sesion_a}» no es un día`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plan.inicio || "")) mal.push("plan.inicio va como AAAA-MM-DD");
  if (!["temporada", "vacaciones"].includes(plan.modo || "temporada")) mal.push("plan.modo: temporada o vacaciones");
  if (![null, undefined, "gimnasio", "casa", "nada"].includes(plan.material)) mal.push("plan.material: gimnasio, casa, nada o null");
  if (mal.length) { console.error("❌ Ajustes:\n- " + mal.join("\n- ")); process.exit(1); }
  const habitual = a.lugar_habitual || Object.keys(lugares)[0] || null;
  return {
    nombre: a.nombre || "", vars: Object.fromEntries(Object.entries(a.vars || {}).filter(([, v]) => v !== "" && v != null)),
    lugares, lugar_habitual: habitual, semana, hora_entreno: a.baloncesto?.hora_entreno ?? 20,
    plan: { propuesta_diaria: plan.propuesta_diaria !== false, dia_sesion_a, inicio: plan.inicio, modo: plan.modo || "temporada", lugar: plan.lugar || habitual, material: plan.material ?? null },
  };
}
