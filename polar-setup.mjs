// Alta única en Polar AccessLink: pide permiso en el navegador, registra tu usuario y
// guarda el access token en .env. Sin ordenador se hace igual en /polar/login, en la dirección del Worker.
//
// 1) Crea un cliente en https://admin.polaraccesslink.com
//    con la URL de redirección  http://localhost:8080/callback
// 2) node polar-setup.mjs TU_CLIENT_ID TU_CLIENT_SECRET
// 3) Abre la dirección que imprime y acepta.
//
// Si el puerto 8080 está ocupado, copia el valor de "code=" de la barra de direcciones y pásalo
// como tercer argumento (caduca en 10 minutos y solo vale una vez).
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { polarAlta, polarAuthUrl } from "./src/polar.js";

const [clientId, clientSecret, codeArg] = process.argv.slice(2);
if (!clientId || !clientSecret) {
  console.log("Uso: node polar-setup.mjs <CLIENT_ID> <CLIENT_SECRET> [CODIGO]");
  process.exit(1);
}

const state = randomUUID();
const VUELTA = "http://localhost:8080/callback";
const authUrl = polarAuthUrl(clientId, VUELTA, state);

function waitForCode() {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, "http://localhost:8080");
      if (url.pathname !== "/callback") { res.writeHead(404).end(); return; }
      const code = url.searchParams.get("code");
      const ok = code && url.searchParams.get("state") === state;
      res.writeHead(ok ? 200 : 400, { "content-type": "text/plain; charset=utf-8", connection: "close" });
      res.end(ok ? "Listo. Ya puedes cerrar esta pestaña y volver a la terminal." : "No ha llegado un permiso válido. Vuelve a intentarlo.");
      if (ok) { server.close(); resolve(code); }
      else if (url.searchParams.get("error")) { server.close(); reject(new Error(`Polar devolvió: ${url.searchParams.get("error")}`)); }
    });
    server.on("error", reject);
    server.listen(8080, () => console.log(`Abre esta dirección en el navegador y acepta:\n\n${authUrl}\n\nEsperando…`));
  });
}

let code = codeArg;
if (!code) {
  try {
    code = await waitForCode();
  } catch (e) {
    console.error(`❌ ${e.message}`);
    if (e.code === "EADDRINUSE") console.error(`El puerto 8080 está ocupado. Abre ${authUrl}, copia el valor de "code=" y pásalo como tercer argumento.`);
    process.exit(1);
  }
}

let alta;
try { alta = await polarAlta(clientId, clientSecret, VUELTA, code); }
catch (e) { console.error(`❌ ${e.message}`); process.exit(1); }

const line = `POLAR_ACCESS_TOKEN=${alta.token}`;
let env = existsSync(".env") ? readFileSync(".env", "utf8") : readFileSync(".env.example", "utf8");
env = /^POLAR_ACCESS_TOKEN=.*$/m.test(env) ? env.replace(/^POLAR_ACCESS_TOKEN=.*$/m, () => line) : `${env.trimEnd()}\n${line}\n`;
writeFileSync(".env", env);
console.log("✅ Usuario registrado y token guardado en .env.");
console.log("Las sesiones que sincronices en Polar Flow a partir de ahora ya las verá el entrenador; las anteriores, no.");
