// fechas.js — Fechas, horas y zonas horarias. Los días son textos AAAA-MM-DD en hora local.
const ms = (f) => Date.parse(f + "T00:00:00Z");
export const suma = (f, n) => new Date(ms(f) + n * 864e5).toISOString().slice(0, 10);
export const dias = (a, b) => Math.round((ms(b) - ms(a)) / 864e5); // de a hasta b
export const dow = (f) => new Date(ms(f)).getUTCDay(); // 0 = domingo
export const lunes = (f) => suma(f, -((dow(f) + 6) % 7));
export const FECHA = /^\d{4}-\d{2}-\d{2}$/;
export const fechaValida = (f) => FECHA.test(f) && !Number.isNaN(ms(f)) && new Date(ms(f)).toISOString().slice(0, 10) === f;
export const diaDe = (a) => String(a.start_date_local).slice(0, 10);

export const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
/** Número del día (0 = domingo), con o sin tilde, o -1. */
export const numeroDia = (d) => DIAS.findIndex((x) => sinTildes(x) === sinTildes(d));
const sinTildes = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

// "miércoles, 23 de diciembre de 2026, 18:41"
export const fechaLarga = (ms, timeZone, hora = true) => new Intl.DateTimeFormat("es-ES", {
  timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric",
  ...(hora ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
}).format(new Date(ms));

export function calendario(now, tz) {
  const dia = (n) => fechaLarga(now + n * 864e5, tz, false);
  return { ahora: fechaLarga(now, tz), hoy: dia(0), manana: dia(1), pasado_manana: dia(2) };
}

// Minutos de diferencia entre la hora local de `timeZone` y UTC en un instante dado.
export function zoneOffsetMin(timeZone, utcMs) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - utcMs) / 60000);
}

export function ahoraLocal(now, tz) {
  const iso = new Date(now + zoneOffsetMin(tz, now) * 60000).toISOString();
  return { hoy: iso.slice(0, 10), hora: +iso.slice(11, 13) + iso.slice(14, 16) / 60 };
}
