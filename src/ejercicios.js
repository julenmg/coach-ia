// ejercicios.js — De un nombre escrito de cualquier manera al slug de su imagen.
export const normaliza = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Slugs de los ejercicios nombrados en un texto, en orden de aparición. Gana el alias más largo. */
export function buscaSlugs(texto, ejercicios) {
  let t = ` ${normaliza(texto)} `;
  const alias = ejercicios.flatMap((e) => [e.nombre, ...e.alias].map((a) => [normaliza(a), e.slug])).sort((x, y) => y[0].length - x[0].length);
  const hits = [];
  for (const [a, slug] of alias) {
    const i = t.indexOf(` ${a} `);
    if (i < 0) continue;
    hits.push([i, slug]);
    t = t.slice(0, i + 1) + "#".repeat(a.length) + t.slice(i + 1 + a.length);
  }
  return [...new Set(hits.sort((x, y) => x[0] - y[0]).map((h) => h[1]))];
}
