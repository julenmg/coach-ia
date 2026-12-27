// buzon.js — Durable Object que pone en fila los mensajes de Telegram.
// Telegram no manda la segunda foto de un álbum hasta que se le contesta a la primera, y tras contestar un Worker
// solo tiene 30 s. Aquí se guarda el mensaje, se contesta al momento y una alarma lo atiende con calma, de uno en uno.
import { agrupa } from "./extras/fotos.js";
import { atiende } from "./chat.js";
import { kvStore } from "./store.js";

const ESPERA_FOTOS = 2500; // ms desde la última foto, por si vienen más
const CADUCAN = 15 * 60e3; // las fotos sin texto se recuerdan 15 min

export class Buzon {
  constructor(state, env) {
    const s = (this.s = state.storage);
    this.env = env;
    // Aquí y no en KV: lo escrito se lee al instante, y la pregunta puede llegar un segundo después de las fotos
    this.pendientes = {
      async lee() { const f = await s.get("fotos"); return f && Date.now() - f.t < CADUCAN ? f.imagenes : []; },
      guarda: (imagenes) => (imagenes.length ? s.put("fotos", { t: Date.now(), imagenes }) : s.delete("fotos")),
    };
  }

  // La llama el Worker cuando ya ha comprobado que el mensaje es de Telegram y del atleta
  async fetch(request) {
    const u = await request.json();
    const vistos = (await this.s.get("vistos")) || [];
    if (vistos.includes(u.update_id)) return new Response("repetido");
    const cola = (await this.s.get("cola")) || [], ahora = Date.now();
    const m = u.message, foto = !!(m?.photo || m?.document);
    await this.s.put({ vistos: [...vistos, u.update_id].slice(-100), cola: [...cola, { u, t: ahora, foto }] });
    await this.s.setAlarm(ahora + (foto ? ESPERA_FOTOS : 0));
    return new Response("ok");
  }

  async alarm() {
    const cola = (await this.s.get("cola")) || [];
    if (!cola.length) return;
    const ult = cola.at(-1), falta = ult.foto ? ult.t + ESPERA_FOTOS - Date.now() : 0;
    if (falta > 0) return this.s.setAlarm(Date.now() + falta);
    // Se vacía antes de atender: si algo se corta a medias, mejor un mensaje sin respuesta que dos respuestas
    await this.s.put("cola", []);
    for (const m of agrupa(cola.map((x) => x.u))) {
      try { console.log("Chat:", await atiende(this.env, kvStore(this.env), this.pendientes, m)); }
      catch (e) { console.error("Chat:", e.message); }
    }
  }
}
