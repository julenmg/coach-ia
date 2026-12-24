// Ejecuta el entrenador en tu ordenador, sin Cloudflare. "npm run dry" enseña el feedback sin enviarlo.
//   node --env-file=.env run-node.mjs --dry            → muestra el feedback sin enviarlo
//   node --env-file=.env run-node.mjs --dry --id=i123  → prueba con una actividad concreta
//   node --env-file=.env run-node.mjs                  → ejecución real
import { runCoach } from "./src/coach.js";
import { leeAjustes, privado } from "./ajustes.mjs";

const args = process.argv.slice(2);
const idArg = args.find((a) => a.startsWith("--id="));

try {
  const result = await runCoach({ ATHLETE_PROFILE: privado("perfil.md") || "", ...leeAjustes().vars, ...process.env }, {
    dryRun: args.includes("--dry"),
    forceId: idArg ? idArg.slice(5) : undefined,
  });
  console.log(JSON.stringify(result, null, 2));
  if (result.errores.length) process.exitCode = 1;
} catch (e) {
  console.error("Coach IA:", e.message);
  process.exit(1);
}
