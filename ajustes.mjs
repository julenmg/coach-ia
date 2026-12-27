// Lee y comprueba los ajustes personales: privado/ajustes.json y privado/perfil.md o, si no existen, los de ejemplo.
import { existsSync, readFileSync } from "node:fs";
import { deArchivo } from "./src/config.js";

const R = new URL("./", import.meta.url);
/** Texto de un archivo de privado/, o null si no existe. */
export const privado = (f) => { const u = new URL(`privado/${f}`, R); return existsSync(u) ? readFileSync(u, "utf8") : null; };

/** Los ajustes, en el formato que se guarda en el KV. */
export function leeAjustes(ejemplo = false) {
  const texto = (!ejemplo && privado("ajustes.json")) || readFileSync(new URL("ajustes.example.json", R), "utf8");
  let a;
  try { a = JSON.parse(texto); } catch (e) { console.error(`❌ ajustes.json no es un JSON válido: ${e.message}`); process.exit(1); }
  const { ajustes, mal } = deArchivo(a, (!ejemplo && privado("perfil.md")) || "");
  if (mal.length) { console.error("❌ Ajustes:\n- " + mal.join("\n- ")); process.exit(1); }
  return ajustes;
}
