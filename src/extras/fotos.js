// fotos.js — Imágenes que manda el atleta por Telegram: juntarlas, descargarlas y prepararlas para Claude.
import { Buffer } from "node:buffer";
import { http } from "../servicios.js";

export const modulo = {
  id: "fotos", tipo: "extra", nombre: "Fotos", activo: true, que: "lee las fotos y capturas que mandas al chat",
  chat: () => [
    `- FOTOS: si el mensaje trae imágenes, léelas con cuidado y usa sus cifras. Empieza la respuesta final con una línea [[qué son y qué muestran, con las cifras clave]], por ejemplo [[3 capturas de la app del reloj: …]]. Esa línea no se envía: es lo único que recordarás de las fotos.`,
  ],
};

export const MAX_MB = 5;
const MAX_TOTAL = 12 * 1024 * 1024; // el Worker tiene 128 MB de memoria
const NO_LEE = ["voice", "audio", "video", "video_note", "sticker", "animation", "document", "location", "contact", "poll"];

/** Imagen de un mensaje de Telegram, o null. La última PhotoSize es la más grande. */
function imagenDe(msg) {
  const f = msg.photo?.at(-1) || (/^image\//.test(msg.document?.mime_type || "") ? msg.document : null);
  return f ? { file_id: f.file_id, bytes: f.file_size || 0 } : null;
}

/**
 * Convierte updates seguidos en mensajes: cada foto de un álbum llega en un update distinto, y a veces el texto
 * va en el siguiente. Devuelve { fecha, texto, imagenes, noLee }.
 */
export function agrupa(updates) {
  const out = [];
  for (const { message: msg } of updates) {
    if (!msg) continue;
    const img = imagenDe(msg), texto = String(msg.text || msg.caption || "").trim(), prev = out.at(-1);
    const mismoAlbum = img && msg.media_group_id && prev?.album === msg.media_group_id;
    if (prev?.imagenes.length && (mismoAlbum || (!prev.texto && (img || msg.text)))) {
      if (img) prev.imagenes.push(img);
      if (texto) prev.texto = prev.texto ? `${prev.texto}\n${texto}` : texto;
      prev.album = msg.media_group_id;
      continue;
    }
    const noLee = !img && !texto ? NO_LEE.find((k) => msg[k]) : null;
    if (!img && !texto && !noLee) continue; // avisos de Telegram: mensaje fijado, etc.
    out.push({ fecha: msg.date, texto, imagenes: img ? [img] : [], album: msg.media_group_id, noLee });
  }
  return out;
}

function tipoReal(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49) return "image/gif";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** Error con un texto que se le puede enseñar al atleta. */
export class ErrorDeFoto extends Error {}

/**
 * Descarga las imágenes y las devuelve como bloques para Claude, en base64.
 * La dirección de descarga lleva el token del bot: ni se registra, ni se manda a Claude, ni sale en los errores.
 */
export async function descargaImagenes(c, imagenes) {
  if (imagenes.some((i) => i.bytes > MAX_MB * 1024 * 1024)) throw new ErrorDeFoto(`Alguna imagen pasa de ${MAX_MB} MB y no puedo abrirla. Mándala como foto en vez de como archivo.`);
  const bufs = await Promise.all(imagenes.slice(0, 10).map(async ({ file_id }) => {
    let datos;
    try {
      const r = await http(`https://api.telegram.org/bot${c.tgToken}/getFile`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ file_id }) });
      const res = await fetch(`https://api.telegram.org/file/bot${c.tgToken}/${r.result.file_path}`);
      if (!res.ok) throw new Error(String(res.status));
      datos = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      console.error("Foto: no se pudo descargar", e.status || "");
      throw new ErrorDeFoto("No he podido descargar la foto de Telegram. ¿Me la mandas otra vez?");
    }
    if (datos.length > MAX_MB * 1024 * 1024) throw new ErrorDeFoto(`Alguna imagen pasa de ${MAX_MB} MB y no puedo abrirla. Mándala como foto en vez de como archivo.`);
    return datos;
  }));
  if (bufs.reduce((s, b) => s + b.length, 0) > MAX_TOTAL) throw new ErrorDeFoto("Son demasiadas imágenes de golpe. Mándame menos, o como foto en vez de como archivo.");
  return bufs.map((b) => {
    const media_type = tipoReal(b);
    if (!media_type) throw new ErrorDeFoto("No reconozco el formato de esa imagen. Mándamela como foto o en JPG o PNG.");
    return { type: "image", source: { type: "base64", media_type, data: b.toString("base64") } };
  });
}
