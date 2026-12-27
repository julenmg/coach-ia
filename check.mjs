// ¿Por dónde voy? Comprueba cada clave de .env contra su servicio y dice qué falta.
//   npm run check
import { leeAjustes, privado } from "./ajustes.mjs";

const env = process.env;
const get = (k) => (env[k] || "").trim();
let faltan = 0;
const ok = (t) => console.log(`✅ ${t}`);
const nota = (t, hacer) => console.log(`➖ ${t}\n   → ${hacer}`); // opcional: no cuenta como fallo
const no = (t, hacer) => { faltan++; console.log(`❌ ${t}\n   → ${hacer}`); };

async function call(url, init) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    return { ok: false, status: `sin conexión (${e.cause?.code || e.name})`, body: null };
  }
}
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

async function intervals() {
  const key = get("INTERVALS_API_KEY"), id = get("INTERVALS_ATHLETE_ID");
  if (!key || !id) return no("intervals.icu: falta la clave o el ID", "Settings → Developer Settings, y el ID (i12345) de la URL de tu perfil");
  const r = await call(
    `https://intervals.icu/api/v1/athlete/${id}/activities?oldest=${day(Date.now() - 30 * 864e5)}&newest=${day(Date.now() + 864e5)}&fields=id,name,source,start_date_local`,
    { headers: { Authorization: "Basic " + btoa("API_KEY:" + key) } },
  );
  if (!r.ok) return no(`intervals.icu responde ${r.status}`, "Revisa la clave y que el ID empiece por i");
  const acts = r.body || [];
  const orden = [...acts].sort((a, b) => String(b.start_date_local).localeCompare(String(a.start_date_local)));
  if (!orden.length) return no("intervals.icu: la clave funciona, pero no hay actividades en 30 días", "Settings → Connections: conecta tu reloj (Garmin, Suunto, COROS, Huawei…) con la descarga de actividades marcada");
  ok(`intervals.icu: ${orden.length} actividades en 30 días. Última: ${orden[0].name} (${String(orden[0].start_date_local).slice(0, 10)}), id ${orden[0].id}`);
}

async function telegram() {
  const token = get("TELEGRAM_BOT_TOKEN"), chat = get("TELEGRAM_CHAT_ID");
  if (!token) return no("Telegram: falta el token del bot", "Habla con @BotFather, /newbot");
  const base = `https://api.telegram.org/bot${token}`;
  const me = await call(`${base}/getMe`);
  if (!me.ok) return no(`Telegram responde ${me.status}`, "Revisa el token que te dio @BotFather");
  const bot = me.body.result.username;
  if (!chat) {
    const up = await call(`${base}/getUpdates`);
    const found = (up.body?.result || []).map((u) => u.message?.chat).filter((c) => c?.type === "private").pop();
    return found
      ? no(`Telegram: @${bot} funciona, falta el chat`, `Pon en .env  TELEGRAM_CHAT_ID=${found.id}   (chat con ${found.first_name || "ti"})`)
      : no(`Telegram: @${bot} funciona, falta el chat`, `Escríbele "hola" a @${bot} desde tu móvil y repite`);
  }
  const s = await call(`${base}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text: "✅ Coach IA: Telegram conectado." }),
  });
  s.ok ? ok(`Telegram: mensaje de prueba enviado por @${bot}`) : no(`Telegram no pudo escribirte (${s.status})`, `Escribe primero a @${bot} y revisa TELEGRAM_CHAT_ID`);
}

async function claude() {
  const key = get("ANTHROPIC_API_KEY");
  if (!key) return no("Claude: falta la clave", "Créala en la consola de Claude (API keys)");
  const r = await call("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2026-10-21", "content-type": "application/json" },
    body: JSON.stringify({
      model: get("ANTHROPIC_MODEL") || "claude-sonnet-5-5", max_tokens: 2000, output_config: { effort: "low" },
      messages: [{ role: "user", content: "Responde solo: listo" }],
    }),
  });
  r.ok ? ok("Claude: la clave funciona") : no(`Claude responde ${r.status}: ${r.body?.error?.message || ""}`, "Revisa la clave y que la cuenta tenga saldo");
}

async function polar() {
  const token = get("POLAR_ACCESS_TOKEN");
  if (!token) return nota("Sensor Polar sin reloj: sin configurar. Los demás relojes y sensores llegan por intervals.icu", "Si lo usas: node polar-setup.mjs CLIENT_ID CLIENT_SECRET");
  const r = await call("https://www.polaraccesslink.com/v3/exercises", { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  if (!r.ok) return no(`Polar responde ${r.status}`, "Repite polar-setup.mjs; si es un 403, acepta los consentimientos en account.polar.com");
  const ex = (Array.isArray(r.body) ? r.body : []).sort((a, b) => String(b.start_time).localeCompare(String(a.start_time)));
  ok(ex.length
    ? `Polar: ${ex.length} sesiones visibles. Última: ${String(ex[0].start_time).slice(0, 16).replace("T", " ")} (${ex[0].detailed_sport_info || ex[0].sport})`
    : "Polar: alta hecha. Aún no hay sesiones: solo verá las que sincronices a partir del alta");
}

await intervals();
await telegram();
await claude();
await polar();
const { vars } = leeAjustes();
privado("ajustes.json") ? ok("privado/ajustes.json") : no("Falta privado/ajustes.json", "Copia ajustes.example.json y cámbialo por lo tuyo");
privado("perfil.md")?.trim() ? ok("privado/perfil.md") : no("Falta privado/perfil.md", "Copia perfil.example.md y cuéntale quién eres, qué haces y qué buscas");
vars.PUBLIC_URL ? ok(`PUBLIC_URL: ${vars.PUBLIC_URL}`) : nota("Sin PUBLIC_URL no se envían las fotos de los ejercicios", "Tras el primer despliegue, pon la dirección del Worker en \"vars\" de privado/ajustes.json y ejecuta npm run ajustes -- --reemplazar");
get("RUN_KEY") || get("SETUP_KEY") ? ok("RUN_KEY o SETUP_KEY puesta") : no("Falta RUN_KEY o SETUP_KEY", "Invéntate una contraseña larga de letras y números");

console.log(faltan ? `\nFaltan ${faltan}. Arregla lo marcado con ❌ y repite.` : "\nTodo listo. Siguiente paso:  npm run deploy");
process.exitCode = faltan ? 1 : 0;
