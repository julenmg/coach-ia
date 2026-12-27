// tramos.js — Comparar el mismo tramo entre rutas usando el GPS de intervals.icu.
// Arriba, geometría pura (sin red). Abajo, lo que lee intervals.icu y guarda en KV.
import { isoDate } from "../fechas.js";
import { icuGet } from "../servicios.js";
import { normaliza } from "./ejercicios.js";

export const modulo = {
  id: "tramos", tipo: "extra", nombre: "Tramos", activo: true, que: "compara la misma subida o el mismo trozo de ruta entre días, con el GPS",
  chat: () => [
    `- TRAMOS: si pregunta cuánto ha tardado en un trozo concreto de una ruta (una subida, un cortafuegos) o quiere compararlo entre días, usa comparar_tramo: mide con el GPS. Si ese tramo no está en tramos_guardados, defínelo antes con guardar_tramo: saca el inicio y el fin de sus capturas o de lo que diga, y busca el id de la actividad por fecha, distancia y duración. Mejor el tiempo transcurrido que el km, que varía entre aplicaciones. Si no sabes el inicio, el fin o la actividad, pregúntaselo. Ponle un nombre corto y dile cuál es.`,
    `- Al comparar un tramo, da la fecha y el tiempo de cada pasada, di cuál es la mejor y qué dicen la FC y la velocidad de subida. Si salen menos pasadas de las que pide, di cuántas actividades se han mirado, y si quedan por mirar, ofrécele seguir. Todas son el mismo tramo: unos metros más o menos de distancia son ruido del GPS, no lo comentes.`,
  ],
  herramientas: () => [
    {
      name: "guardar_tramo",
      description: "Define un tramo (una subida, un cortafuegos) a partir de una actividad con GPS, para poder compararlo entre rutas. Devuelve sus datos en esa actividad: comprueba que cuadran con lo que ha dicho o con sus capturas.",
      input_schema: { type: "object", properties: {
        nombre: { type: "string", description: "Corto y reconocible, p. ej. «Subida al cortafuegos»" },
        actividad_id: { type: "string", description: "El id de la sesión, p. ej. i12345" },
        inicio: { type: "string", description: "Tiempo transcurrido (40:43 o 1:03:23) o kilómetro (5.42)" },
        fin: { type: "string", description: "Igual que inicio" },
        reemplazar: { type: "boolean", description: "true solo si quiere cambiar un tramo que ya existe" },
      }, required: ["nombre", "actividad_id", "inicio", "fin"] },
    },
    {
      name: "comparar_tramo",
      description: "Busca con el GPS las últimas veces que ha hecho un tramo guardado, de la más reciente hacia atrás, y da el tiempo, la velocidad de subida, el ritmo y la FC de cada una.",
      input_schema: { type: "object", properties: {
        nombre: { type: "string" },
        cuantas: { type: "integer", description: "Cuántas pasadas. Si no lo dice, 3" },
        desde: { type: "string", description: "AAAA-MM-DD. Solo si pide un periodo" },
      }, required: ["nombre"] },
    },
    { name: "listar_tramos", description: "Tramos guardados, con su distancia y su desnivel.", input_schema: { type: "object", properties: {} } },
    { name: "borrar_tramo", description: "Borra un tramo guardado.", input_schema: { type: "object", properties: { nombre: { type: "string" } }, required: ["nombre"] } },
  ],
};

const CERCA = 30;        // m: así de cerca hay que pasar del inicio y del fin
const HUELLA = 40;       // m: separación máxima respecto al recorrido de referencia
const HUELLA_MIN = 0.8;  // parte de la huella que hay que seguir
const DIST = [0.8, 1.25];
const GRADO = 111195;    // m por grado de latitud

// ───────────── lectura de los streams ─────────────
const porTipo = (raw) => Object.fromEntries((Array.isArray(raw) ? raw : []).map((s) => [s.type, s]));

/** Rellena los huecos interpolando; los extremos, con el valor más próximo. */
function rellena(a, t) {
  const out = new Array(a.length);
  let prev = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] == null) continue;
    if (prev < 0) for (let k = 0; k < i; k++) out[k] = a[i];
    else for (let k = prev + 1; k < i; k++) out[k] = a[prev] + ((a[i] - a[prev]) * (t[k] - t[prev])) / (t[i] - t[prev] || 1);
    out[i] = a[i]; prev = i;
  }
  if (prev < 0) return null;
  for (let k = prev + 1; k < a.length; k++) out[k] = a[prev];
  return out;
}

/**
 * Convierte los streams en una pista. `activo` es el reloj sin pausas, el que enseñan Suunto y Garmin:
 * intervals.icu rellena las pausas con segundos sin distancia, o deja un salto en el tiempo.
 */
export function leePista(raw) {
  const s = porTipo(raw), t = s.time?.data, lat = s.latlng?.data, lon = s.latlng?.data2;
  if (!t?.length || !lat?.length || !lon?.length) return null;
  const pts = [];
  for (let i = 0; i < lat.length; i++) if (lat[i] != null && lon[i] != null) pts.push(i);
  if (pts.length < 2) return null;
  let d = s.distance?.data;
  const conPausas = !!d;
  if (!d) { // sin distancia: se suma sobre el GPS
    d = new Array(t.length).fill(null);
    let acc = 0;
    pts.forEach((i, k) => { if (k) acc += metros(lat[pts[k - 1]], lon[pts[k - 1]], lat[i], lon[i]); d[i] = acc; });
  }
  const activo = new Array(t.length);
  let pausa = 0, ult = 0;
  for (let i = 0; i < t.length; i++) {
    if (i && t[i] - t[i - 1] > 5) pausa += t[i] - t[i - 1] - 1;
    if (!conPausas || d[i] != null) {
      if (i - ult > 3 && ult > 0 && t[i] - t[ult] === i - ult) pausa += t[i] - t[ult] - 1;
      ult = i;
    }
    activo[i] = t[i] - pausa;
  }
  return { t, activo, d: rellena(d, t), alt: s.altitude ? rellena(s.altitude.data, t) : null, hr: s.heartrate?.data || null, lat, lon, pts };
}

function metros(la1, lo1, la2, lo2) {
  const x = (lo2 - lo1) * Math.cos((la1 * Math.PI) / 180) * GRADO, y = (la2 - la1) * GRADO;
  return Math.sqrt(x * x + y * y);
}

// Una posición es un índice con decimales dentro de los arrays de la pista
const en = (a, pos) => { const i = Math.min(Math.floor(pos), a.length - 1), j = Math.min(i + 1, a.length - 1); return a[i] + (a[j] - a[i]) * (pos - i); };
function posDonde(a, v) { // a es creciente
  let lo = 0, hi = a.length - 1;
  if (v < a[0] || v > a[hi]) return null;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m; else hi = m; }
  return lo + (a[hi] > a[lo] ? (v - a[lo]) / (a[hi] - a[lo]) : 0);
}
function punto(p, pos) {
  let k = 0, hi = p.pts.length - 1;
  while (hi - k > 1) { const m = (k + hi) >> 1; if (p.pts[m] <= pos) k = m; else hi = m; }
  const i = p.pts[k], j = p.pts[hi], f = Math.min(1, Math.max(0, (pos - i) / (j - i || 1)));
  return [p.lat[i] + (p.lat[j] - p.lat[i]) * f, p.lon[i] + (p.lon[j] - p.lon[i]) * f];
}

/** Desnivel positivo: suaviza el ruido del barómetro y solo suma subidas de más de 2 m. */
function desnivel(p, a, b) {
  if (!p.alt) return null;
  const i0 = Math.round(a), i1 = Math.round(b);
  let base = null, sube = 0;
  for (let i = i0; i <= i1; i += 5) {
    let s = 0, n = 0;
    for (let k = Math.max(i0, i - 5); k <= Math.min(i1, i + 5); k++) { s += p.alt[k]; n++; }
    const h = s / n;
    if (base === null || h < base) base = h;
    else if (h - base >= 2) { sube += h - base; base = h; }
  }
  return sube;
}

function medidas(p, a, b) {
  const tiempo = en(p.activo, b) - en(p.activo, a), pausas = en(p.t, b) - en(p.t, a) - tiempo, dist = en(p.d, b) - en(p.d, a), dmas = desnivel(p, a, b);
  let s = 0, n = 0, max = 0;
  if (p.hr) for (let i = Math.ceil(a); i <= b; i++) { const h = p.hr[i]; if (h > 25 && h < 240) { s += h; n++; if (h > max) max = h; } }
  return {
    segundos: Math.round(tiempo), ...(pausas >= 3 ? { pausas_s: Math.round(pausas) } : {}), distancia_m: Math.round(dist),
    ...(dmas != null ? { desnivel_m: Math.round(dmas), subida_m_h: Math.round((dmas / tiempo) * 3600) } : {}),
    ritmo_s_km: dist > 0 ? Math.round((tiempo / dist) * 1000) : null,
    ...(n ? { fc_media: Math.round(s / n), fc_max: max } : {}), empieza_s: Math.round(en(p.activo, a)),
  };
}

// ───────────── definir un tramo ─────────────
/** «40:43», «1:03:23», «40'43"» → segundos; 5.42 o «5,42 km» → metros. */
export function leeMarca(x) {
  const s = String(x).trim().toLowerCase().replace(/[’′]/g, "'").replace(/["”″]|''/g, "").replace(/'/g, ":").replace(/h/g, ":").replace(/\s/g, "").replace(/:$/, "");
  if (/^\d+(:\d{1,2}){1,2}$/.test(s)) return { s: s.split(":").reduce((a, b) => a * 60 + +b, 0) };
  const km = /^(\d+(?:[.,]\d+)?)(?:km)?$/.exec(s);
  if (km) return { m: parseFloat(km[1].replace(",", ".")) * 1000 };
  throw new Error(`No entiendo «${x}»: usa un tiempo (40:43) o un kilómetro (5.42)`);
}

export function defineTramo(p, inicio, fin) {
  const pos = (x) => { const v = leeMarca(x), r = v.s != null ? posDonde(p.activo, v.s) : posDonde(p.d, v.m); if (r == null) throw new Error(`«${x}» queda fuera de la actividad`); return r; };
  const a = pos(inicio), b = pos(fin);
  if (b <= a) throw new Error("El fin tiene que ir después del inicio");
  const d0 = en(p.d, a), largo = en(p.d, b) - d0;
  if (largo < 100) throw new Error("El tramo es demasiado corto: mínimo 100 m");
  const n = Math.min(100, Math.max(2, Math.round(largo / 100)));
  const huella = Array.from({ length: n + 1 }, (_, k) => (k === n ? punto(p, b) : punto(p, k ? posDonde(p.d, d0 + (largo * k) / n) : a)).map((v) => Math.round(v * 1e6) / 1e6));
  const m = medidas(p, a, b);
  return {
    huella, distancia_m: m.distancia_m, desnivel_m: m.desnivel_m ?? null, referencia: m,
  };
}

// ───────────── detectar pasadas ─────────────
/** Filtro barato con los límites del mapa: si la ruta no llega al inicio y al fin, no hace falta leer su GPS. */
export function puedePasar(bounds, huella) {
  if (!bounds) return true; // sin límites no se puede descartar
  const [[s1, o1], [n1, e1]] = bounds, m = 50 / GRADO, ml = m / Math.cos((huella[0][0] * Math.PI) / 180);
  const s = Math.min(s1, n1) - m, n = Math.max(s1, n1) + m, o = Math.min(o1, e1) - ml, e = Math.max(o1, e1) + ml;
  return [huella[0], huella.at(-1)].every(([la, lo]) => la >= s && la <= n && lo >= o && lo <= e);
}

/** Acercamientos a un punto: el más cercano de cada uno, interpolado entre muestras. */
function acercamientos(X, Y, pts, [px, py]) {
  const out = [];
  let best = null, sube = false;
  const cierra = () => { if (best) out.push(best.pos); best = null; sube = false; };
  for (let k = 0; k + 1 < pts.length; k++) {
    const ax = X[k] - px, ay = Y[k] - py, dx = X[k + 1] - X[k], dy = Y[k + 1] - Y[k], l2 = dx * dx + dy * dy;
    const f = l2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2)) : 0, ex = ax + f * dx, ey = ay + f * dy, dist = Math.sqrt(ex * ex + ey * ey);
    if (dist > CERCA) { cierra(); continue; }
    if (best && dist > best.dist + 10) sube = true;             // se aleja…
    if (best && sube && dist < best.ult - 0.01 && dist < 20) cierra(); // …y vuelve: es otro acercamiento
    if (!best || dist < best.dist) best = { dist, pos: pts[k] + f * (pts[k + 1] - pts[k]) };
    best.ult = dist;
  }
  cierra();
  return out;
}

function sigueHuella(X, Y, pts, H, a, b) {
  let k = 0, ok = 0;
  while (k < pts.length && pts[k] < a - 2) k++;
  for (const [hx, hy] of H) {
    for (let j = k; j < pts.length && pts[j] <= b + 2; j++) {
      const dx = X[j] - hx, dy = Y[j] - hy;
      if (dx * dx + dy * dy <= HUELLA * HUELLA) { ok++; k = j; break; }
    }
  }
  return ok / H.length >= HUELLA_MIN;
}

/** Todas las veces que la pista recorre el tramo en su sentido. */
export function pasadas(p, tramo) {
  const [la0, lo0] = tramo.huella[0], c = Math.cos((la0 * Math.PI) / 180) * GRADO;
  const proy = ([la, lo]) => [(lo - lo0) * c, (la - la0) * GRADO];
  const X = p.pts.map((i) => (p.lon[i] - lo0) * c), Y = p.pts.map((i) => (p.lat[i] - la0) * GRADO), H = tramo.huella.map(proy);
  const ini = acercamientos(X, Y, p.pts, H[0]), fin = acercamientos(X, Y, p.pts, H.at(-1));
  const porFin = new Map(); // si hay varios inicios para el mismo final, vale el último
  for (const a of ini) {
    for (const b of fin) {
      if (b <= a) continue;
      const dist = en(p.d, b) - en(p.d, a);
      if (dist > tramo.distancia_m * DIST[1]) break;
      if (dist < tramo.distancia_m * DIST[0] || !sigueHuella(X, Y, p.pts, H, a, b)) continue;
      porFin.set(b, a);
      break;
    }
  }
  return [...porFin].sort((x, y) => x[1] - y[1]).map(([b, a]) => medidas(p, a, b));
}

// ───────────── intervals.icu y KV ─────────────
const KEY_INDICE = "tramos"; // [{ slug, nombre, distancia_m, desnivel_m }]
const KEY = (slug) => `tramo:${slug}`;
const KEY_ACT = (slug, id) => `tramo:${slug}:act:${id}`;
const CAMPOS = "id,name,type,start_date_local,distance,stream_types";
const STREAMS = "time,latlng,altitude,distance,heartrate";

/** Peticiones que quedan para los tramos en este mensaje: Cloudflare permite 50 en total en el plan gratuito. */
export const presupuesto = (n) => ({ quedan: n, gasta() { if (this.quedan <= 0) return false; this.quedan--; return true; } });

const slugDe = (nombre) => normaliza(nombre).replace(/ /g, "-").slice(0, 40);
export const listarTramos = async (store) => (await store.getJson(KEY_INDICE)) || [];

function encuentra(indice, nombre) {
  const slug = slugDe(nombre || "");
  const l = indice.filter((t) => t.slug === slug);
  const parecidos = l.length ? l : slug ? indice.filter((t) => t.slug.includes(slug) || slug.includes(t.slug)) : [];
  if (parecidos.length === 1) return parecidos[0];
  throw new Error(`No sé qué tramo es «${nombre}». Guardados: ${indice.map((t) => t.nombre).join(", ") || "ninguno"}`);
}

const hms = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(Math.round(s % 60)).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };
const bonito = ({ segundos, ritmo_s_km, empieza_s, ...m }) => ({ tiempo: hms(segundos), segundos, ...m, ...(ritmo_s_km ? { ritmo: `${hms(ritmo_s_km)} min/km` } : {}), empieza_en: hms(empieza_s) });

const idValido = (id) => (/^i?\d+$/.test(String(id)) ? String(id) : (() => { throw new Error("El id de la actividad no es válido: búscala con buscar_sesiones"); })());
const leeStreams = (c, id) => icuGet(c, `/activity/${id}/streams.json?types=${STREAMS}`);

export async function guardarTramo(c, store, { nombre, actividad_id, inicio, fin, reemplazar }, pres) {
  const slug = slugDe(nombre || ""), id = idValido(actividad_id);
  if (!slug) throw new Error("Falta el nombre del tramo");
  const indice = await listarTramos(store);
  if (indice.some((t) => t.slug === slug) && !reemplazar) throw new Error(`Ya hay un tramo «${nombre}»: usa ese con comparar_tramo, o reemplazar si quiere cambiarlo`);
  if (!pres.gasta()) throw new Error("Demasiadas consultas en este mensaje");
  const pista = leePista(await leeStreams(c, id));
  if (!pista) throw new Error("Esa actividad no tiene GPS");
  const { referencia, ...t } = defineTramo(pista, inicio, fin);
  if (reemplazar) await store.borraPrefijo(`${KEY(slug)}:act:`);
  await store.putJson(KEY(slug), { nombre: String(nombre).slice(0, 60), v: Date.now(), actividad_id: id, ...t });
  await store.putJson(KEY_INDICE, [...indice.filter((x) => x.slug !== slug), { slug, nombre: String(nombre).slice(0, 60), distancia_m: t.distancia_m, desnivel_m: t.desnivel_m }]);
  return { guardado: nombre, en_esa_actividad: bonito(referencia) };
}

export async function borrarTramo(store, nombre) {
  const indice = await listarTramos(store), t = encuentra(indice, nombre);
  await store.putJson(KEY_INDICE, indice.filter((x) => x.slug !== t.slug));
  await store.borraPrefijo(KEY(t.slug) + ":");
  await store.borra(KEY(t.slug));
  return { borrado: t.nombre };
}

/** Pasadas por el tramo, de la actividad más reciente hacia atrás. Cada actividad se analiza una sola vez. */
export async function compararTramo(c, store, { nombre, cuantas = 3, desde }, pres, now = Date.now()) {
  const { slug } = encuentra(await listarTramos(store), nombre), tramo = await store.getJson(KEY(slug));
  if (!tramo) throw new Error("Ese tramo ya no está guardado");
  if (desde && !/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw new Error("La fecha va como AAAA-MM-DD");
  if (!pres.gasta()) throw new Error("Demasiadas consultas en este mensaje");
  const quiere = Math.min(20, Math.max(1, Math.round(cuantas) || 3));
  const acts = ((await icuGet(c, `/athlete/${c.athleteId}/activities?oldest=${desde || "2010-01-01"}&newest=${isoDate(now + 864e5)}&fields=${CAMPOS}`)) || [])
    .filter((a) => a?.id && a.stream_types?.includes("latlng") && !(a.distance < tramo.distancia_m * DIST[0]))
    .sort((a, b) => String(b.start_date_local).localeCompare(String(a.start_date_local)));

  const pasan = [];
  let vistas = 0, fallos = 0, agotado = false;
  for (let i = 0; i < acts.length && pasan.length < quiere && !agotado; i += 5) {
    const lote = await Promise.all(acts.slice(i, i + 5).map(async (a) => {
      const g = await store.getJson(KEY_ACT(slug, a.id));
      if (g?.v === tramo.v) return { a, res: g.pasadas };
      if (!pres.gasta()) return { a, sin: true };
      const mapa = await icuGet(c, `/activity/${a.id}/map?boundsOnly=true`).catch(() => null);
      return mapa ? { a, leer: puedePasar(mapa.bounds, tramo.huella) } : { a, fallo: true };
    }));
    for (const x of lote) {
      if (pasan.length >= quiere) break;
      if (x.sin || (x.leer && !pres.gasta())) { agotado = true; break; }
      vistas++;
      if (x.fallo) { fallos++; continue; }
      if (!x.res) {
        try {
          const pista = x.leer ? leePista(await leeStreams(c, x.a.id)) : null;
          x.res = pista ? pasadas(pista, tramo) : [];
        } catch (e) { console.error("Tramo:", x.a.id, e.message); fallos++; continue; }
        await store.putJson(KEY_ACT(slug, x.a.id), { v: tramo.v, pasadas: x.res });
      }
      for (const m of x.res) pasan.push({ fecha: x.a.start_date_local.slice(0, 16), actividad: x.a.name, id: x.a.id, tipo: x.a.type, m });
    }
  }
  const mejor = Math.min(...pasan.map((p) => p.m.segundos));
  return {
    tramo: tramo.nombre, distancia_m: tramo.distancia_m, desnivel_m: tramo.desnivel_m,
    pasadas: pasan.map(({ m, ...p }) => ({ ...p, ...bonito(m), ...(m.segundos === mejor ? { mejor: true } : { mas_que_la_mejor: hms(m.segundos - mejor) }) })),
    actividades_con_gps_miradas: vistas,
    ...(fallos ? { no_se_pudieron_leer: fallos } : {}),
    ...(agotado ? { quedan_por_mirar: acts.length - vistas, aviso: "Tope de consultas por mensaje: si pide seguir, llama otra vez y continúa donde se quedó" }
      : { aviso: pasan.length < quiere ? "No hay más pasadas en el periodo mirado" : "Búsqueda parada al llegar a las pedidas: puede haber pasadas más antiguas" }),
  };
}
