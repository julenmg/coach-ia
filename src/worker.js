// worker.js — Cloudflare Worker: ejecuta el entrenador cada 10 minutos (cron) y
// expone /setup para instalarlo, /run para pruebas manuales y /telegram para conversar con el bot.
import { runCoach } from "./coach.js";
import { runAviso } from "./avisos.js";
import { esSuyo, webhookSecret } from "./chat.js";
import { entorno } from "./config.js";
import { claveRun, vincula, web } from "./setup.js";
import { kvStore } from "./store.js";
export { Buzon } from "./buzon.js";

export default {
  // Disparado por el cron de wrangler.toml
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      runCoach(env, { store: kvStore(env) })
        .then((r) => console.log(JSON.stringify(r)))
        .catch((e) => console.error("Coach IA:", e.message))
        .then(() => runAviso(env, { store: kvStore(env) }))
        .then((r) => r && console.log("Aviso:", JSON.stringify(r)))
        .catch((e) => console.error("Aviso:", e.message)),
    );
  },

  // La clave de /run es RUN_KEY o, si no está puesta, SETUP_KEY
  // GET /run?key=RUN_KEY            → ejecución real
  // GET /run?key=RUN_KEY&dry=1      → genera el feedback y lo devuelve en JSON, sin enviar nada
  // GET /run?key=RUN_KEY&dry=1&id=i123456 → prueba con una actividad concreta (aunque sea antigua)
  // GET /run?key=RUN_KEY&plan=1     → enseña la propuesta de la mañana que tocaría ahora, sin enviarla
  // /setup, /polar/login, /polar/callback → instalación desde el navegador (src/setup.js)
  // POST /telegram                  → mensajes que el atleta escribe al bot (los envía Telegram)
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/telegram" && request.method === "POST") {
      const secret = claveRun(env) && (await webhookSecret(claveRun(env)));
      if (!secret || request.headers.get("x-telegram-bot-api-secret-token") !== secret) {
        return new Response("No autorizado\n", { status: 401 });
      }
      const u = await request.json().catch(() => null);
      const store = kvStore(env), dueno = (await entorno(env, store)).TELEGRAM_CHAT_ID;
      if (!dueno) return new Response((await vincula(env, store, u)) ? "vinculado" : "ignorado");
      if (!esSuyo(dueno, u)) return new Response("ignorado");
      // La cola contesta al momento y atiende el mensaje después
      return env.BUZON.get(env.BUZON.idFromName("chat")).fetch("https://buzon/", { method: "POST", body: JSON.stringify(u) });
    }
    const pagina = await web(request, env, kvStore(env));
    if (pagina) return pagina;
    if (url.pathname !== "/run") {
      return new Response("Coach IA activo ✅\n", { headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    if (!claveRun(env) || url.searchParams.get("key")?.trim() !== claveRun(env)) {
      return new Response("No autorizado\n", { status: 401 });
    }
    try {
      if (url.searchParams.get("plan") === "1") {
        return Response.json((await runAviso(env, { store: kvStore(env), dryRun: true })) || { texto: null });
      }
      const result = await runCoach(env, {
        store: kvStore(env),
        dryRun: url.searchParams.get("dry") === "1",
        forceId: url.searchParams.get("id") || undefined,
      });
      return Response.json(result);
    } catch (e) {
      return Response.json({ error: e.message }, { status: 500 });
    }
  },
};
