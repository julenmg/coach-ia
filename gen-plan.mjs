// Junta el plan y los ajustes en src/plan-datos.js, para que el Worker los lleve dentro.
// Usa privado/ajustes.json y privado/piernas-temporada.md si existen; si no, los de ejemplo.
//   node gen-plan.mjs --ejemplo   → siempre los de ejemplo (lo usan las pruebas)
// "npm run deploy" y "npm test" lo ejecutan solos. Si un ejercicio del plan no tiene imagen, falla.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { buscaSlugs } from "./src/ejercicios.js";
import { leeAjustes, privado } from "./ajustes.mjs";

const P = new URL("./plan/", import.meta.url);
const lee = (f) => readFileSync(new URL(f, P), "utf8");
const ejemplo = process.argv.includes("--ejemplo");
const AJUSTES = leeAjustes(ejemplo);
const temporada = (!ejemplo && privado("piernas-temporada.md")) || lee("piernas-temporada.md"), original = lee("piernas-irrompibles.md");
const json = JSON.parse(lee("ejercicios/ejercicios.json"));
const EJERCICIOS = json.ejercicios.map(({ slug, nombre, grupo, alias, caption }) => ({ slug, nombre, grupo, alias, caption }));
const fallos = [];
for (const e of EJERCICIOS) {
  if (!existsSync(new URL(`ejercicios/${e.slug}.png`, P))) fallos.push(`falta la imagen ${e.slug}.png`);
  if (e.caption.length > 1024) fallos.push(`el caption de ${e.slug} pasa de 1024 caracteres`);
}

function entre(texto, desde, hasta) {
  const i = texto.indexOf(desde);
  if (i < 0) throw new Error(`No encuentro «${desde}» en el plan`);
  const j = texto.indexOf(hasta, i + desde.length);
  return texto.slice(i, j < 0 ? undefined : j);
}
const filas = (t) => t.split("\n").filter((l) => /^\|/.test(l)).slice(2).map((l) => l.split("|").slice(1, -1).map((x) => x.trim()));

function item(parte, nombre, dosis, descanso) {
  const slugs = buscaSlugs(nombre, EJERCICIOS);
  if (!slugs.length) fallos.push(`«${nombre}» no tiene imagen en ejercicios.json`);
  const m = /^(\d+)×(.+)$/.exec(dosis);
  return { parte, nombre, slugs, ...(m ? { series: +m[1], reps: m[2] } : { reps: dosis }), ...(descanso ? { descanso } : {}) };
}

const secA = entre(temporada, "## 4.", "\n## ");
const calentamiento = entre(secA, "**Calentamiento", "###").split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2))
  .filter((l) => !/aproximación/.test(l)) // no es un ejercicio: son series ligeras del primero de fuerza
  .map((l) => { const k = l.lastIndexOf(":"); return item("Calentamiento", l.slice(0, k), l.slice(k + 1).trim()); });
const bloqueA = (n) => filas(entre(secA, `### Bloque ${n}`, "\n###")).map(([p, e, s, d]) => item(p, e, s, d));
const secB = entre(temporada, "## 6.", "\n## ");
const pivote = /añadir (\S+) de (frenada con pivote reactivo)/.exec(secB);
if (!pivote) fallos.push("no encuentro la frenada con pivote de la sección 6");

const SESIONES = {
  calentamiento,
  A: { 1: bloqueA(1), 2: bloqueA(2), 3: bloqueA(3) },
  B: filas(secB).map(([e, s]) => item("Sesión B", e, s)),
  T: filas(entre(temporada, "## 5.", "\n## ")).map(([e, s]) => item("Sesión T", e, s)),
  pivote: pivote && item("Saltos", pivote[2], pivote[1]),
};
// Sección 7: el ejercicio sustituto, o el mismo si la fila solo cambia el apoyo o el material
const SUSTITUCIONES = filas(entre(temporada, "## 7.", "\n## ")).map(([de, a]) => ({
  de, a, slugs_de: buscaSlugs(de, EJERCICIOS), slugs_a: buscaSlugs(a, EJERCICIOS),
}));

const FICHAS = {};
for (const f of entre(original, "## 7.", "\n## ").split("\n#### ").slice(1)) {
  const [slug] = buscaSlugs(f.split("\n")[0], EJERCICIOS);
  if (slug) FICHAS[slug] = `${FICHAS[slug] ? FICHAS[slug] + "\n\n" : ""}${f.split("\n### ")[0].trim()}`;
}
if (fallos.length) { console.error("❌ Plan de piernas:\n- " + fallos.join("\n- ")); process.exit(1); }

const out = { AJUSTES: { ...AJUSTES, vars: undefined }, PLAN_MD: temporada, VERSION_FOTOS: json.version, EJERCICIOS, SESIONES, SUSTITUCIONES, FICHAS };
writeFileSync(new URL("./src/plan-datos.js", import.meta.url),
  "// Generado por gen-plan.mjs a partir de plan/ y privado/. No lo edites a mano ni lo subas a git.\n" +
  Object.entries(out).map(([k, v]) => `export const ${k} = ${JSON.stringify(v, null, 1)};\n`).join(""));
console.log(`Ajustes ${ejemplo || !privado("ajustes.json") ? "de ejemplo" : "de privado/"}. Plan de piernas: ${EJERCICIOS.length} ejercicios con imagen, ${Object.keys(FICHAS).length} fichas.`);
