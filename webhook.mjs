// Conecta los mensajes del bot de Telegram con el Worker, para poder conversar con el entrenador.
//   npm run webhook -- https://coach-ia.<tu-subdominio>.workers.dev    → conecta
//   npm run webhook                                                    → muestra el estado
import { COMANDOS, claveRun, datosWebhook } from "./src/setup.js";

const token = (process.env.TELEGRAM_BOT_TOKEN || "").trim(), key = claveRun(process.env);
if (!token || !key) { console.error("❌ Faltan TELEGRAM_BOT_TOKEN o RUN_KEY (o SETUP_KEY) en .env"); process.exit(1); }
const api = async (method, body = {}) => {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  const j = await r.json();
  if (!j.ok) { console.error(`❌ ${method}: ${j.description}`); process.exit(1); }
  return j.result;
};

const base = process.argv[2];
if (base) {
  await api("setWebhook", await datosWebhook(base, key));
  await api("setMyCommands", { commands: COMANDOS });
}
const i = await api("getWebhookInfo");
console.log(i.url ? `✅ Conectado a ${i.url}. Mensajes en cola: ${i.pending_update_count}` : "Sin conectar");
if (i.last_error_message) console.log(`Último error (${new Date(i.last_error_date * 1000).toISOString()}): ${i.last_error_message}`);
