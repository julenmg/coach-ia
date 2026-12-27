// Guarda en el KV del Worker lo que hay en privado/: ajustes.json, perfil.md y, si existe, piernas-temporada.md.
//   npm run ajustes                 → solo si el Worker aún no tiene ajustes
//   npm run ajustes -- --reemplazar → sustituye los que tenga, también lo cambiado con el bot
//   añade --kv=<id> si no encuentra el KV
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leeAjustes, privado } from "./ajustes.mjs";
import { KEY_ANTERIOR, KEY_CONFIG, KEY_PLAN_TEXTO } from "./src/config.js";

const para = (t) => { console.error("❌ " + t); process.exit(1); };
const wrangler = (...args) => spawnSync("npx", ["wrangler@4", ...args], { encoding: "utf8", shell: process.platform === "win32", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" } });
const lista = (r, que) => { if (r.status !== 0) para(`${que}: ${r.stderr || r.stdout}`); return JSON.parse(r.stdout.slice(r.stdout.indexOf("["))); };

if (!privado("ajustes.json")) para("Falta privado/ajustes.json");
const ajustes = leeAjustes(), plan = privado("piernas-temporada.md");
let id = process.argv.find((a) => a.startsWith("--kv="))?.slice(5);
if (!id) {
  const hay = lista(wrangler("kv", "namespace", "list"), "No puedo ver los KV").filter((n) => /coach-kv$/i.test(n.title));
  if (hay.length !== 1) para(`Hay ${hay.length} KV que podrían ser el del entrenador. Di cuál con --kv=<id>`);
  id = hay[0].id;
}
const kv = ["--namespace-id", id, "--remote"];
const claves = lista(wrangler("kv", "key", "list", ...kv), "No puedo leer el KV").map((k) => k.name);
if (claves.includes(KEY_CONFIG) && !process.argv.includes("--reemplazar")) para("El Worker ya tiene ajustes. Para sustituirlos: npm run ajustes -- --reemplazar");

const dir = mkdtempSync(join(tmpdir(), "coach-"));
const guarda = (clave, texto) => {
  const f = join(dir, "valor.json");
  writeFileSync(f, texto, { mode: 0o600 });
  const r = wrangler("kv", "key", "put", clave, "--path", f, ...kv);
  if (r.status !== 0) throw new Error(`No se pudo guardar ${clave}: ${r.stderr || r.stdout}`);
  console.log(`✅ ${clave}`);
};
try {
  if (claves.includes(KEY_CONFIG)) {
    const r = wrangler("kv", "key", "get", KEY_CONFIG, ...kv);
    if (r.status !== 0) throw new Error("No se pudo leer los ajustes actuales");
    guarda(KEY_ANTERIOR, r.stdout.trim());
  }
  if (plan) guarda(KEY_PLAN_TEXTO, JSON.stringify(plan));
  guarda(KEY_CONFIG, JSON.stringify(ajustes));
} catch (e) { console.error("❌ " + e.message); process.exitCode = 1; } finally { rmSync(dir, { recursive: true, force: true }); }
