// Despliega el Worker: "npm run deploy".
//   1. Sube el código, las variables de wrangler.toml, las de privado/ajustes.json y las claves de .env.
//   2. Sube privado/perfil.md como secreto ATHLETE_PROFILE.
import { spawnSync } from "node:child_process";
import { leeAjustes, privado } from "./ajustes.mjs";

const wrangler = (args, input) => {
  const r = spawnSync("npx", ["wrangler@4", ...args], { input, stdio: [input == null ? "inherit" : "pipe", "inherit", "inherit"], shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status || 1);
};
const perfil = privado("perfil.md")?.trim();
if (Buffer.byteLength(perfil || "") > 5000) { console.error("❌ privado/perfil.md pasa de 5 KB, el máximo de Cloudflare: acórtalo"); process.exit(1); }

const vars = Object.entries(leeAjustes().vars).flatMap(([k, v]) => ["--var", `${k}:${v}`]);
wrangler(["deploy", "--secrets-file", ".env", ...vars]);
if (perfil) wrangler(["secret", "put", "ATHLETE_PROFILE"], perfil);
else console.log("⚠️  Sin privado/perfil.md: el entrenador no sabrá nada de ti. Copia perfil.example.md y complétalo.");
