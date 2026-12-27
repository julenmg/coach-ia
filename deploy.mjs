// "npm run deploy": despliega el Worker. Desde el ordenador sube también las claves de .env. En Cloudflare (Workers
// Builds o el botón «Deploy to Cloudflare») no hay .env: las claves ya están en el panel y no se tocan.
// Lo personal no va aquí: está en el KV. Se cambia con el bot o, desde el ordenador, con "npm run ajustes".
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const claves = existsSync(".env") ? ["--secrets-file", ".env"] : [];
if (!claves.length && !process.env.CI) console.log("Sin .env: subo solo el código. Las claves se ponen en el panel de Cloudflare.");
const r = spawnSync("npx", ["wrangler@4", "deploy", ...claves], { stdio: "inherit", shell: process.platform === "win32" });
process.exit(r.status ?? 1);
