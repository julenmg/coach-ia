// setup.js — Instalación desde el navegador: /setup, /polar/login, /polar/callback y /start <SETUP_KEY> en Telegram.
// La clave viaja siempre en el cuerpo de un formulario, nunca en la dirección, y ninguna página enseña claves.
import { webhookSecret } from "./chat.js";
import { KEY_DUENO, KEY_POLAR, KEY_URL, entorno } from "./config.js";
import { isoDate } from "./fechas.js";
import { listPolarExercises, polarAlta, polarAuthUrl } from "./polar.js";
import { ICU, sendTelegram } from "./servicios.js";

const MIN_CLAVE = 12;
const DONDE = "En dash.cloudflare.com: tu Worker → Settings → Variables and Secrets → Add, de tipo Secret, y Deploy. No vale ponerla en «Build variables».";
const val = (env, k) => String(env[k] ?? "").trim();

/** Protege /run y firma los mensajes de Telegram. Quien instala desde el navegador solo necesita SETUP_KEY. */
export const claveRun = (env) => val(env, "RUN_KEY") || val(env, "SETUP_KEY");

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const texto = (t) => new TextEncoder().encode(t);
/** Compara sin dar pistas por el tiempo que tarda. */
async function iguales(a, b) {
  const [x, y] = await Promise.all([a, b].map((t) => crypto.subtle.digest("SHA-256", texto(t))));
  const p = new Uint8Array(x), q = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < p.length; i++) d |= p[i] ^ q[i];
  return d === 0;
}
const claveBuena = async (env, clave) => val(env, "SETUP_KEY").length >= MIN_CLAVE && iguales(String(clave || "").trim(), val(env, "SETUP_KEY"));

async function firma(env, t) {
  const k = await crypto.subtle.importKey("raw", texto("polar-state:" + val(env, "SETUP_KEY")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, texto(t)));
}

// ───────────── Telegram ─────────────
export const COMANDOS = [
  { command: "notas", description: "Lo que tengo apuntado" },
  { command: "nuevo", description: "Empezar la conversación de cero" },
  { command: "perfil", description: "Lo que sé de ti" },
  { command: "modulos", description: "Encender y apagar deportes y extras" },
];
export const datosWebhook = async (base, clave) => ({
  url: new URL("/telegram", base).href,
  secret_token: await webhookSecret(clave),
  allowed_updates: ["message"],
  max_connections: 1, // de uno en uno, para que la conversación no se pise
});

/** Con el bot sin dueño: si es "/start <SETUP_KEY>" en privado, el chat queda vinculado. A lo demás no se contesta. */
export async function vincula(env, store, u) {
  const m = u?.message, clave = /^\/start\s+(\S.*)$/is.exec(m?.text || "")?.[1];
  if (!store || m?.chat?.type !== "private" || !clave || !(await claveBuena(env, clave))) return false;
  await store.putJson(KEY_DUENO, String(m.chat.id));
  const c = { tgToken: val(env, "TELEGRAM_BOT_TOKEN"), tgChat: String(m.chat.id) };
  // El mensaje lleva la clave: se borra del chat
  await telegram(c.tgToken, "deleteMessage", { chat_id: m.chat.id, message_id: m.message_id });
  await sendTelegram(c, "Listo: este bot es tuyo y solo te contesta a ti. He borrado tu mensaje porque llevaba la clave.\n\nCuéntame quién eres: qué deportes haces, con qué reloj o sensores, qué días entrenas, tu frecuencia cardiaca máxima, si tienes alguna lesión y qué buscas. Lo guardo y lo puedes cambiar cuando quieras.\n\n/perfil: lo que sé de ti\n/modulos: deportes y extras")
    .catch((e) => console.error("Bienvenida:", e.message));
  return true;
}

// ───────────── comprobaciones ─────────────
const si = (que, detalle) => ({ icono: "✅", que, detalle }), no = (que, detalle) => ({ icono: "❌", que, detalle }), nota = (que, detalle, enlace) => ({ icono: "➖", que, detalle, enlace });
const falta = (k, como) => no(`Falta ${k}`, `${como} ${DONDE}`);

/** Una petición que no lanza: solo da el estado y el cuerpo, nunca la dirección (la de Telegram lleva el token). */
async function pide(url, init) {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
    return { ok: r.ok, estado: `responde ${r.status}`, cuerpo: await r.json().catch(() => null) };
  } catch { return { ok: false, estado: "no responde", cuerpo: null }; }
}
const telegram = (token, metodo, cuerpo = {}) => pide(`https://api.telegram.org/bot${token}/${metodo}`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo),
});

async function miraIntervals(env) {
  const clave = val(env, "INTERVALS_API_KEY"), id = val(env, "INTERVALS_ATHLETE_ID");
  if (!clave) return [falta("INTERVALS_API_KEY", "Se crea en intervals.icu → Settings → Developer Settings.")];
  const headers = { Authorization: "Basic " + btoa("API_KEY:" + clave), Accept: "application/json" };
  if (!id) {
    const yo = await pide(`${ICU}/athlete/0`, { headers }); // 0 = el dueño de la clave
    return [falta("INTERVALS_ATHLETE_ID", yo.ok && yo.cuerpo?.id ? `El tuyo es ${yo.cuerpo.id}.` : "Está en intervals.icu → Settings → Developer Settings, y empieza por i.")];
  }
  const ahora = Date.now();
  const r = await pide(`${ICU}/athlete/${encodeURIComponent(id)}/activities?oldest=${isoDate(ahora - 30 * 864e5)}&newest=${isoDate(ahora + 864e5)}&fields=id,name,source,device_name,start_date_local,average_heartrate`, { headers });
  if (!r.ok) return [no(`intervals.icu ${r.estado}`, "Revisa INTERVALS_API_KEY y que INTERVALS_ATHLETE_ID sea el tuyo, con la i delante.")];
  const l = (Array.isArray(r.cuerpo) ? r.cuerpo : []).filter((a) => a?.start_date_local).sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
  if (!l.length) return [si("intervals.icu: la clave funciona"), nota("Aún no hay sesiones de los últimos 30 días", "En intervals.icu → Settings → Connections, conecta la app de tu reloj (Garmin, Suunto, COROS, Huawei, Polar, Amazfit…) con las actividades y el bienestar marcados.")];
  const de = [...new Set(l.map((a) => a.device_name || a.source).filter(Boolean))].slice(0, 6).join(", ");
  return [si(`intervals.icu: ${l.length} sesiones en 30 días, ${l.filter((a) => a.average_heartrate).length} con pulso`, `La última, «${l[0].name || "sin nombre"}», del ${l[0].start_date_local.slice(0, 10)}.${de ? ` Llegan de: ${de}.` : ""}`)];
}

async function miraClaude(env) {
  const clave = val(env, "ANTHROPIC_API_KEY");
  if (!clave) return [falta("ANTHROPIC_API_KEY", "Se crea en platform.claude.com → API keys. La cuenta necesita saldo.")];
  const r = await pide("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": clave, "anthropic-version": "2026-10-21", "content-type": "application/json" },
    body: JSON.stringify({ model: val(env, "ANTHROPIC_MODEL") || "claude-sonnet-5-5", max_tokens: 2000, output_config: { effort: "low" }, messages: [{ role: "user", content: "Responde solo: listo" }] }),
  });
  return [r.ok ? si("Claude: la clave funciona") : no(`Claude ${r.estado}`, `${r.cuerpo?.error?.message || ""} Revisa ANTHROPIC_API_KEY y que la cuenta tenga saldo.`.trim())];
}

/** Comprueba el bot y conecta sus mensajes con este Worker. */
async function miraTelegram(env, base) {
  const token = val(env, "TELEGRAM_BOT_TOKEN");
  if (!token) return [falta("TELEGRAM_BOT_TOKEN", "Te lo da @BotFather en Telegram al crear el bot con /newbot.")];
  const yo = await telegram(token, "getMe");
  if (!yo.ok) return [no(`Telegram ${yo.estado}`, "Revisa TELEGRAM_BOT_TOKEN: es el que te dio @BotFather.")];
  const bot = `@${yo.cuerpo?.result?.username || "tu bot"}`;
  const hook = await telegram(token, "setWebhook", await datosWebhook(base, claveRun(env)));
  if (!hook.ok) return [no(`Telegram: no he podido conectar ${bot}`, hook.cuerpo?.description || hook.estado)];
  await telegram(token, "setMyCommands", { commands: COMANDOS });
  return [
    si(`Telegram: ${bot} conectado a este Worker`),
    val(env, "TELEGRAM_CHAT_ID") ? si("Telegram: el bot ya tiene dueño") : no("Falta vincular tu Telegram", `Escribe a ${bot} este mensaje, con tu clave: /start TU_SETUP_KEY. El primero que lo mande se queda el bot.`),
  ];
}

async function miraPolar(env, base) {
  if (val(env, "POLAR_ACCESS_TOKEN")) {
    const guardado = await env.COACH_KV.get(KEY_POLAR, "json");
    const caduca = guardado?.caduca ? ` El permiso caduca el ${isoDate(guardado.caduca)}.` : "";
    try {
      const n = (await listPolarExercises({ polarToken: val(env, "POLAR_ACCESS_TOKEN") })).length;
      return [si("Sensor Polar: conectado", `${n ? `Sesiones a la vista: ${n}.` : "Aún no hay sesiones: solo se ven las que sincronices a partir de ahora."}${caduca}`)];
    } catch (e) {
      return [{ ...no(`Sensor Polar: ${e.status ? `responde ${e.status}` : "no responde"}`, "Si se repite, vuelve a dar el permiso."), enlace: ["/polar/login", "Conectar Polar"] }];
    }
  }
  if (val(env, "POLAR_CLIENT_ID") && val(env, "POLAR_CLIENT_SECRET")) return [nota("Sensor Polar: falta dar el permiso", "", ["/polar/login", "Conectar Polar"])];
  return [nota("Sensor Polar sin reloj: no configurado", `Es opcional. Los relojes de cualquier marca, y los sensores emparejados con ellos, ya llegan por intervals.icu. Solo hace falta si grabas sesiones con un sensor Polar y sin reloj: crea un cliente en admin.polaraccesslink.com con la dirección ${base}/polar/callback y guarda POLAR_CLIENT_ID y POLAR_CLIENT_SECRET.`)];
}

// ───────────── páginas ─────────────
const esc = (t) => String(t).replace(/[&<>"']/g, (x) => `&#${x.charCodeAt(0)};`);
const pagina = (titulo, cuerpo, status = 200) => new Response(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title><style>
:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;max-width:38rem;margin:0 auto;padding:1.5rem 1rem;overflow-wrap:anywhere}h1{font-size:1.5rem}
ul{list-style:none;padding:0}li{padding:.75rem 0 .75rem 2.2rem;border-top:1px solid #8885;position:relative}li>i{position:absolute;left:0;font-style:normal}li p{margin:.25rem 0 0;opacity:.8}
label{display:block;margin:1rem 0 .3rem}input,button,.b{font:inherit;box-sizing:border-box;width:100%;padding:.75rem;border-radius:.5rem;border:1px solid #888}
button,.b{display:block;margin-top:1rem;background:#0b62d6;color:#fff;border:0;text-align:center;text-decoration:none;cursor:pointer}</style></head><body><h1>${esc(titulo)}</h1>${cuerpo}</body></html>`, {
  status,
  headers: {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex",
    "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  },
});
const p = (t) => `<p>${esc(t)}</p>`, volver = `<a class="b" href="/setup">Volver a la instalación</a>`;
const formulario = (titulo, boton, mal) => pagina(titulo, `${mal ? p(mal) : ""}<form method="post"><label for="c">Tu SETUP_KEY</label><input id="c" name="clave" type="password" autocomplete="current-password" required autofocus><button>${esc(boton)}</button></form>`, mal ? 401 : 200);

/** Atiende /setup y /polar/*. Devuelve null si la dirección no es suya. */
export async function web(request, env, store) {
  const url = new URL(request.url), { pathname } = url, base = `https://${url.host}`;
  if (!["/setup", "/polar/login", "/polar/callback"].includes(pathname)) return null;
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) return Response.redirect(base + pathname, 302);
  if (val(env, "SETUP_KEY").length < MIN_CLAVE) {
    return pagina("Falta tu clave", p(`${val(env, "SETUP_KEY") ? "SETUP_KEY es demasiado corta." : "Aún no has puesto SETUP_KEY."} Invéntate una contraseña de al menos ${MIN_CLAVE} letras y números, sin espacios, y guárdala con ese nombre. ${DONDE}`), 503);
  }
  if (!store) return pagina("Falta el almacén", p("Este Worker no tiene enlazado el KV COACH_KV. Vuelve a desplegarlo."), 503);
  if (pathname === "/polar/callback") return vuelta(url, env, store, base);

  const [titulo, boton] = pathname === "/setup" ? ["Instalar tu entrenador", "Comprobar y conectar"] : ["Conectar Polar", "Continuar"];
  if (request.method !== "POST") return formulario(titulo, boton);
  const clave = (await request.formData().catch(() => null))?.get("clave");
  if (!(await claveBuena(env, clave))) return formulario(titulo, boton, "Esa no es la clave.");

  if (pathname === "/polar/login") {
    const id = val(env, "POLAR_CLIENT_ID");
    if (!id || !val(env, "POLAR_CLIENT_SECRET")) return pagina(titulo, p(`Faltan POLAR_CLIENT_ID y POLAR_CLIENT_SECRET. Salen de admin.polaraccesslink.com, al crear un cliente con la dirección ${base}/polar/callback. ${DONDE}`) + volver, 400);
    const t = String(Date.now());
    return pagina(titulo, `${p("Polar te pedirá permiso para leer tus sesiones y te traerá de vuelta aquí.")}<a class="b" href="${esc(polarAuthUrl(id, `${base}/polar/callback`, `${t}.${await firma(env, t)}`))}">Ir a Polar</a>`);
  }

  await store.putJson(KEY_URL, base);
  const e = await entorno(env, store);
  const filas = (await Promise.all([miraIntervals(e), miraClaude(e), miraTelegram(e, base), miraPolar(e, base)])).flat();
  const mal = filas.filter((f) => f.icono === "❌").length;
  return pagina(mal ? `Te ${mal === 1 ? "falta 1 cosa" : `faltan ${mal} cosas`}` : "Todo listo", `${p(mal ? "Arregla lo marcado con ❌ y vuelve a comprobar." : "Ya puedes cerrar esta página: lo demás se hace hablando con el bot.")}<ul>${filas.map((f) =>
    `<li><i>${f.icono}</i>${esc(f.que)}${f.detalle ? p(f.detalle) : ""}${f.enlace ? `<a class="b" href="${f.enlace[0]}">${esc(f.enlace[1])}</a>` : ""}</li>`).join("")}</ul><a class="b" href="/setup">Volver a comprobar</a>`);
}

/** Vuelta de Polar. El state firmado demuestra que el permiso se pidió desde aquí hace menos de 10 minutos. */
async function vuelta(url, env, store, base) {
  const [t, f] = (url.searchParams.get("state") || "").split("."), code = url.searchParams.get("code"), titulo = "Conectar Polar";
  const edad = Date.now() - Number(t);
  if (!f || !(edad >= 0 && edad < 600e3) || !(await iguales(f, await firma(env, t)))) return pagina(titulo, p("Este permiso no se ha pedido desde aquí o ha caducado. Vuelve a empezar.") + volver, 400);
  if (!code) return pagina(titulo, p("Polar no ha dado el permiso. Vuelve a empezar y acepta.") + volver, 400);
  try {
    await store.putJson(KEY_POLAR, await polarAlta(val(env, "POLAR_CLIENT_ID"), val(env, "POLAR_CLIENT_SECRET"), `${base}/polar/callback`, code));
  } catch (e) { return pagina(titulo, p(e.message) + volver, 502); }
  return pagina("Polar conectado", p("Las sesiones que sincronices en Polar Flow a partir de ahora ya las verá el entrenador; las anteriores, no.") + volver);
}
