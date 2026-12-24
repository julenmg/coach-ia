// avisos.js — Envío de fotos de ejercicios y propuesta de la mañana.
import { loadConfig, icuGet, getWellness, sendTelegram, http, isoDate, zoneOffsetMin } from "./coach.js";
import { AJUSTES, VERSION_FOTOS } from "./plan-datos.js";
import { ESTADO_INICIAL, KEY_AVISO, KEY_PLAN, decidirAviso, ejercicio, lugarActual, suma, textoAviso } from "./plan.js";
import { prevision } from "./tiempo.js";

const KEY_FOTOS = `plan:fotos:${VERSION_FOTOS}`; // slug → file_id de Telegram

export function ahoraLocal(now, tz) {
  const iso = new Date(now + zoneOffsetMin(tz, now) * 60000).toISOString();
  return { hoy: iso.slice(0, 10), hora: +iso.slice(11, 13) + iso.slice(14, 16) / 60 };
}
export const leePlan = async (store) => ({ ...ESTADO_INICIAL, ...((await store?.getJson?.(KEY_PLAN)) || {}) });

// Álbumes de 2 a 10 fotos, lo más parejos posible (12 → 6 y 6; 11 → 6 y 5)
export function albumes(slugs) {
  const n = Math.ceil(slugs.length / 10), out = [];
  for (let i = 0, k = 0; i < n; i++) { const t = Math.ceil((slugs.length - k) / (n - i)); out.push(slugs.slice(k, k + t)); k += t; }
  return out;
}

/** Manda las fotos en orden, cada una con su explicación. Reutiliza los file_id que ya dio Telegram. */
export async function enviarFotos(c, store, slugs) {
  if (!slugs.length) return;
  if (!c.publicUrl) throw new Error("Falta PUBLIC_URL para enviar las fotos");
  const ids = (await store.getJson(KEY_FOTOS)) || {};
  const nuevos = {};
  const manda = (grupo, usaIds) => {
    const foto = (s) => (usaIds && ids[s]) || `${c.publicUrl}/${s}.png`;
    const uno = grupo.length === 1;
    const body = uno
      ? { photo: foto(grupo[0]), caption: ejercicio(grupo[0]).caption }
      : { media: grupo.map((s) => ({ type: "photo", media: foto(s), caption: ejercicio(s).caption })) };
    return http(`https://api.telegram.org/bot${c.tgToken}/${uno ? "sendPhoto" : "sendMediaGroup"}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: c.tgChat, ...body }),
    });
  };
  for (const grupo of albumes(slugs)) {
    let r;
    try { r = await manda(grupo, true); }
    catch (e) { if (e.status !== 400 || !grupo.some((s) => ids[s])) throw e; r = await manda(grupo, false); } // file_id caducado
    [].concat(r?.result || []).forEach((m, i) => { const id = m.photo?.at(-1)?.file_id; if (id && id !== ids[grupo[i]]) nuevos[grupo[i]] = id; });
  }
  if (Object.keys(nuevos).length) await store.putJson(KEY_FOTOS, { ...ids, ...nuevos });
}

/** Propuesta de la mañana. Se llama en cada pasada del cron; como mucho manda un mensaje al día, de 9:30 a 12:00. */
export async function runAviso(env, { store, now = Date.now(), dryRun = false } = {}) {
  if (!store?.getJson || !AJUSTES.plan.propuesta_diaria) return null;
  const c = loadConfig(env);
  const { hoy, hora } = ahoraLocal(now, c.tz);
  if (!dryRun && (hora < 9.5 || hora >= 12)) return null;
  const aviso = await store.getJson(KEY_AVISO);
  if (aviso?.fecha === hoy && !dryRun) return null;
  const estado = await leePlan(store);
  let icuOk = true;
  const [actividades, wellness, tiempo] = await Promise.all([
    icuGet(c, `/athlete/${c.athleteId}/activities?oldest=${isoDate(now - 14 * 864e5)}&newest=${isoDate(now + 864e5)}&fields=id,name,type,start_date_local,distance,icu_training_load`)
      .catch(() => { icuOk = false; return []; }),
    getWellness(c, now),
    prevision(lugarActual(estado, hoy), c.tz, hoy, suma(hoy, 1), hora),
  ]);
  const d = decidirAviso({ hoy, estado, wellness, actividades: actividades || [], icuOk, aviso: dryRun ? null : aviso, tiempo: tiempo?.hoy });
  if (!d) return null;
  // Espera una hora a que el reloj sincronice el sueño de esta noche
  if (!dryRun && (d.trail || d.decision) && !(d.trail || d.decision).dia.con_datos && hora < 10.5) return { esperando: "sueño de hoy" };
  const { texto, slugs } = textoAviso(d, estado, hoy, c.hrMax);
  if (dryRun) return { texto, slugs };
  // Se apunta antes de enviar, para no repetirlo cada 10 minutos si algo falla después
  await store.putJson(KEY_AVISO, { fecha: hoy, tipo: d.trail ? "trail" : d.decision?.sesion || null, texto, paron: d.paron ? hoy : aviso?.paron });
  try { await sendTelegram(c, texto); }
  catch (e) { await store.putJson(KEY_AVISO, aviso || {}); throw e; }
  await enviarFotos(c, store, slugs).catch((e) => console.error("Fotos:", e.message));
  return { enviado: d.trail ? "trail" : d.decision?.sesion || "parón" };
}
