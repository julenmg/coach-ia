// Prueba sin red de los tramos: una traza inventada en medio del Atlántico, con subida, bajada y camino paralelo.
import assert from "node:assert/strict";
import { borrarTramo, compararTramo, defineTramo, guardarTramo, leeMarca, leePista, listarTramos, pasadas, presupuesto, puedePasar } from "../src/extras/tramos.js";

const LAT = 30, LON = -40, G = 111195, C = Math.cos((LAT * Math.PI) / 180);
const alto = (x) => Math.max(0, Math.min(300, (x - 1000) * 0.3)); // sube 300 m entre x = 1000 y x = 2000
/** Recorre los puntos [x, y] (metros) a las velocidades dadas (m/s), con una muestra por segundo. */
function traza(puntos, vel, { pausa } = {}) {
  const s = { time: [], lat: [], lon: [], altitude: [], distance: [], heartrate: [] };
  let d = 0, t = 0;
  const pon = (x, y, dist = d) => {
    s.time.push(t++); s.lat.push(LAT + y / G); s.lon.push(LON + x / (G * C)); s.altitude.push(alto(x)); s.distance.push(dist); s.heartrate.push(150);
  };
  pon(...puntos[0]);
  for (let i = 1; i < puntos.length; i++) {
    const [x0, y0] = puntos[i - 1], [x1, y1] = puntos[i], l = Math.hypot(x1 - x0, y1 - y0), n = Math.round(l / vel[i - 1]);
    for (let k = 1; k <= n; k++) { d += l / n; pon(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n); }
    if (pausa === i) for (let k = 0; k < 60; k++) pon(x1, y1, null); // así rellena las pausas intervals.icu
  }
  s.lat[0] = s.lon[0] = s.altitude[0] = null; // el GPS tarda en coger señal
  return [{ type: "time", data: s.time }, { type: "latlng", data: s.lat, data2: s.lon }, ...["altitude", "distance", "heartrate"].map((type) => ({ type, data: s[type] }))];
}
const cerca = (a, b, m, que) => assert.ok(Math.abs(a - b) <= m, `${que}: ${a}, se esperaba ${b} ± ${m}`);

// Marcas de tiempo y de kilómetro
for (const [x, v] of [["40:43", { s: 2443 }], ["1:03:23", { s: 3803 }], ["40'43\"", { s: 2443 }], [5.42, { m: 5420 }], ["5,42 km", { m: 5420 }]]) assert.deepEqual(leeMarca(x), v);
assert.throws(() => leeMarca("la cima"), /No entiendo/);

// Tramo: de x = 1000 a x = 2000, subiendo a 1 m/s. Se definió por tiempo y por km
const ref = traza([[0, 0], [1000, 0], [2000, 0], [3000, 0]], [2, 1, 2]);
const T = defineTramo(leePista(ref), "8:20", "25:00"), Tkm = defineTramo(leePista(ref), "1.0", "2.0");
cerca(T.referencia.segundos, 1000, 1, "tiempo"); cerca(Tkm.referencia.segundos, 1000, 1, "tiempo por km");
cerca(T.distancia_m, 1000, 2, "distancia"); cerca(T.desnivel_m, 300, 8, "desnivel");
assert.deepEqual([T.huella.length, T.referencia.fc_media], [11, 150]);
assert.throws(() => defineTramo(leePista(ref), "25:00", "8:20"), /después/);
assert.throws(() => defineTramo(leePista(ref), "8:20", "9:59:00"), /fuera/);

const tiempos = (raw) => pasadas(leePista(raw), T).map((p) => p.segundos);
const una = (raw, s, que) => { const r = tiempos(raw); assert.equal(r.length, 1, que); cerca(r[0], s, 3, que); };
una(traza([[0, 0], [2500, 0]], [2]), 500, "subida al doble de rápido");
una(traza([[0, 10], [2500, 10]], [1.25]), 800, "el GPS se desvía 10 m");
una(traza([[0, 0], [1500, 0], [2500, 0]], [2, 2], { pausa: 1 }), 500, "con una pausa en medio, que no cuenta");
una(traza([[500, 0], [1000, 0], [900, 0], [2500, 0]], [2, 2, 2]), 500, "vuelve atrás y arranca otra vez");
assert.equal(pasadas(leePista(traza([[0, 0], [1500, 0], [2500, 0]], [2, 2], { pausa: 1 })), T)[0].pausas_s, 60);
assert.deepEqual(tiempos(traza([[3000, 0], [0, 0]], [3])), [], "la bajada no cuenta");
assert.deepEqual(tiempos(traza([[0, 60], [3000, 60]], [2])), [], "un camino paralelo no cuenta");
assert.deepEqual(tiempos(traza([[0, 0], [1000, 0], [1200, 120], [1800, 120], [2000, 0]], [2, 2, 2, 2])), [], "sale y llega igual, pero por otro sitio");
assert.deepEqual(tiempos(traza([[0, 0], [1700, 0], [0, 0]], [2, 2])), [], "no llega arriba");
const dos = tiempos(traza([[0, 0], [2100, 0], [900, 0], [2100, 0]], [2, 3, 1.25]));
assert.equal(dos.length, 2, "dos subidas en la misma actividad"); cerca(dos[0], 500, 3, "1.ª"); cerca(dos[1], 800, 3, "2.ª");
assert.equal(leePista([{ type: "time", data: [0, 1] }]), null, "sin GPS");
const caja = (x0, x1) => [[LAT - 0.001, LON + x0 / (G * C)], [LAT + 0.001, LON + x1 / (G * C)]];
assert.deepEqual([puedePasar(caja(0, 3000), T.huella), puedePasar(caja(0, 1500), T.huella), puedePasar(null, T.huella)], [true, false, true]);

// ── Con intervals.icu y el KV simulados ──
const kv = new Map(), pedidas = [];
const store = {
  getJson: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), putJson: async (k, v) => void kv.set(k, JSON.stringify(v)), borra: async (k) => void kv.delete(k),
  borraPrefijo: async (p) => { for (const k of [...kv.keys()]) if (k.startsWith(p)) kv.delete(k); },
};
const c = { icuKey: "k", athleteId: "i1" };
const rutas = { 1: ref, 2: traza([[0, 0], [2500, 0]], [2]), 3: traza([[3000, 0], [0, 0]], [3]), 4: traza([[0, 0], [2500, 0]], [1.25]), 5: [], 6: traza([[0, 0], [2500, 0]], [1.6]) };
let rota = null;
const acts = Object.keys(rutas).map((n) => ({ id: `i${n}`, name: `Ruta ${n}`, type: "TrailRun", start_date_local: `2026-10-0${7 - n}T10:00:00`, distance: 3000, stream_types: n === "5" ? ["time", "heartrate"] : ["time", "latlng"] }));
globalThis.fetch = async (url) => {
  pedidas.push(url);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
  if (url.includes("/activities?")) return json(acts);
  const id = /activity\/i(\d+)/.exec(url)[1];
  if (id === rota) return json({}, 500);
  return url.includes("/map?") ? json({ bounds: caja(0, id === "3" ? 1500 : 3000) }) : json(rutas[id]);
};
const g = await guardarTramo(c, store, { nombre: "Cortafuegos Prueba", actividad_id: "i1", inicio: "8:20", fin: "25:00" }, presupuesto(28));
assert.equal(g.en_esa_actividad.tiempo, "16:40");
await assert.rejects(guardarTramo(c, store, { nombre: "cortafuegos prueba", actividad_id: "i1", inicio: "1", fin: "2" }, presupuesto(28)), /Ya hay/);
await assert.rejects(guardarTramo(c, store, { nombre: "Otro", actividad_id: "../x", inicio: "1", fin: "2" }, presupuesto(28)), /no es válido/);
await assert.rejects(guardarTramo(c, store, { nombre: "Otro", actividad_id: "i5", inicio: "1", fin: "2" }, presupuesto(28)), /no tiene GPS/);
assert.deepEqual((await listarTramos(store)).map((t) => [t.nombre, t.distancia_m > 990]), [["Cortafuegos Prueba", true]]);

pedidas.length = 0;
let r = await compararTramo(c, store, { nombre: "cortafuegos" }, presupuesto(28));
assert.deepEqual(r.pasadas.map((p) => [p.id, !!p.mejor]), [["i1", false], ["i2", true], ["i4", false]]);
assert.ok(!pedidas.some((u) => u.includes("i5/")) && !pedidas.some((u) => u.includes("i3/streams")), "descarta sin leer el GPS lo que no puede pasar");
cerca(r.pasadas[1].segundos, 500, 3, "tiempo"); cerca(r.pasadas[1].subida_m_h, 2160, 80, "velocidad de subida");
assert.match(r.pasadas[1].ritmo, /^8:\d\d min\/km$/);
pedidas.length = 0;
assert.deepEqual((await compararTramo(c, store, { nombre: "Cortafuegos Prueba" }, presupuesto(28))).pasadas, r.pasadas);
assert.ok(!pedidas.some((u) => u.includes("/streams")), "la segunda vez no vuelve a leer el GPS");
r = await compararTramo(c, store, { nombre: "cortafuegos", cuantas: 9 }, presupuesto(28));
assert.ok(r.pasadas.length === 4 && /No hay más/.test(r.aviso));

// Con poco presupuesto avisa, y al seguir termina. Un fallo de red no se guarda como «no pasa»
await guardarTramo(c, store, { nombre: "Cortafuegos Prueba", actividad_id: "i1", inicio: "8:20", fin: "25:00", reemplazar: true }, presupuesto(28));
assert.ok(![...kv.keys()].some((k) => k.includes(":act:")), "al cambiar el tramo se olvidan los resultados");
r = await compararTramo(c, store, { nombre: "cortafuegos", cuantas: 9 }, presupuesto(7));
assert.ok(r.quedan_por_mirar > 0 && r.pasadas.length < 4);
rota = "6"; r = await compararTramo(c, store, { nombre: "cortafuegos", cuantas: 9 }, presupuesto(28));
assert.deepEqual([r.no_se_pudieron_leer, r.pasadas.length], [1, 3]);
rota = null; r = await compararTramo(c, store, { nombre: "cortafuegos", cuantas: 9 }, presupuesto(28));
assert.equal(r.pasadas.length, 4);
await assert.rejects(compararTramo(c, store, { nombre: "muralla" }, presupuesto(28)), /Guardados: Cortafuegos Prueba/);
await borrarTramo(store, "cortafuegos");
assert.deepEqual([...kv.entries()], [["tramos", "[]"]]);
console.log("✅ Todas las pruebas de tramos pasan");
