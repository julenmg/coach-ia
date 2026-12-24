# Coach IA

Un entrenador personal que vive en Telegram. Cuando terminas una sesión, lee los datos de tu reloj, se los pasa a
Claude y te manda un análisis. También puedes escribirle, mandarle capturas y preguntarle por tu historial.

- **Análisis de cada sesión:** carga, zonas, ritmo, sueño y qué hacer en las próximas 24–48 h.
- **Chat con memoria:** «¿nado mejor que en septiembre?», «apunta que me molesta el gemelo». Entiende fotos y capturas.
- **Tramos con GPS:** «compárame esta subida en mis tres últimas rutas». Mide tiempo, velocidad de subida y pulso.
- **Plan de piernas opcional:** fuerza y saltos en 12 semanas, encajado con el baloncesto, con dibujos de cada
  ejercicio y una propuesta por la mañana. Si hay monte cerca y hace bueno, propone trail.

Funciona en el plan gratuito de Cloudflare. No hace falta dejar nada encendido en casa.

> No es un servicio médico. Ante un dolor que persiste, consulta a un profesional.

## Qué necesitas

| Qué | Para qué | Coste |
|---|---|---|
| Un reloj que sincronice con [intervals.icu](https://intervals.icu) (Suunto, Garmin, Coros, Polar…) | De ahí salen las sesiones, la carga y el sueño | Gratis |
| Telegram | Crear tu bot y hablar con él | Gratis |
| Una clave de la [API de Claude](https://platform.claude.com) con saldo | Escribir los análisis y las respuestas | De pago por uso, ver abajo |
| Una cuenta de [Cloudflare](https://dash.cloudflare.com/sign-up) | Donde vive el entrenador | Gratis |
| Un ordenador con Node.js 22.19 o más | Solo para montarlo o cambiar algo | — |
| Un sensor Polar Verity Sense | **Opcional.** Deportes sin reloj y pulso nadando | — |

**Coste de la API de Claude**, medido en diciembre de 2026 con `claude-sonnet-5-5`: unos 3 céntimos de dólar por
sesión analizada, entre 2 y 5 por pregunta y unos 7 si lleva fotos. Con 20 sesiones y unas 3 preguntas al día salen
entre 2 y 5 $ al mes. Se paga aparte de la suscripción de Claude. Pon un límite de gasto mensual en la consola. El bot
también tiene un tope diario de preguntas (`CHAT_MAX_PER_DAY`).

## Instalación con Claude Code

Es lo más cómodo: Claude lee `CLAUDE.md`, te guía paso a paso y comprueba cada clave.

```bash
git clone https://github.com/julenmg/coach-ia.git
cd coach-ia
claude
```

Y dile: «Monta el entrenador».

## Instalación a mano

**1. Copia los archivos personales.** `privado/` y `.env` están en `.gitignore`: nunca se suben.

```bash
mkdir -p privado
cp .env.example .env
cp ajustes.example.json privado/ajustes.json
cp perfil.example.md privado/perfil.md
npm run check          # dice qué funciona y qué falta; repítelo cuando quieras
```

**2. intervals.icu.** En Settings → Connections, conecta tu reloj con la descarga de actividades y de bienestar. Si
también tienes Strava, desmarca allí la descarga de actividades para no duplicarlas. Pon tu FC máxima y de reposo y tus
ritmos umbral: sin eso, la carga sale mal. En Developer Settings, crea la API key. Tu ID (`i12345`) está en la
dirección de tu perfil.

**3. Telegram.** Habla con [@BotFather](https://t.me/BotFather), escribe `/newbot` y copia el token en `.env`. Mándale
«hola» a tu bot y ejecuta `npm run check`: te dirá el número que va en `TELEGRAM_CHAT_ID`.

**4. Claude.** Crea una API key en la consola y añade saldo.

**5. `RUN_KEY`.** Invéntate una contraseña larga de letras y números. Protege la dirección de pruebas.

**6. Tu perfil y tus ajustes.** Ver el apartado siguiente.

**7. Despliega.**

```bash
npx wrangler@4 login   # abre el navegador para entrar en Cloudflare
npm run deploy         # crea lo necesario y sube el código, tus ajustes y tus claves
```

Si te pregunta por el KV `COACH_KV`, elige crear uno nuevo. Al acabar imprime la dirección del Worker. Ponla en
`PUBLIC_URL`, dentro de `"vars"` de `privado/ajustes.json`, y repite `npm run deploy`.

**8. Conecta el chat y prueba.** Repite el primer comando si cambias `RUN_KEY`, el bot o la dirección.

```bash
npm run webhook -- https://coach-ia.<tu-subdominio>.workers.dev
curl "https://coach-ia.<tu-subdominio>.workers.dev/run?key=<RUN_KEY>&dry=1"   # ensayo: no envía nada
```

Desde ese momento funciona solo. Comenta las sesiones de las últimas 48 horas, así que es normal que lleguen uno o dos
mensajes enseguida.

## Tu perfil y tus ajustes

**`privado/perfil.md`** es lo que más mejora los mensajes. Cuéntale en texto normal quién eres, tu semana tipo, tu
material, tus objetivos con fecha, tus lesiones y cómo quieres que te hable. Máximo, 5 KB.

**`privado/ajustes.json`:**

| Campo | Qué es |
|---|---|
| `nombre` | Cómo te saluda |
| `vars` | Sustituye a los valores de `wrangler.toml`: `HR_MAX`, `TIMEZONE`, `PUBLIC_URL`, `ANTHROPIC_MODEL`… |
| `lugares` | Sitios donde entrenas, con sus coordenadas aproximadas para la previsión. Con `monte`, propone trail allí |
| `lugar_habitual` | A cuál vuelves al acabar las vacaciones |
| `baloncesto.semana` | Día → `entreno`, `partido_liga` (suave) o `partido_federado` (el importante). `{}` si no juegas |
| `baloncesto.hora_entreno` | Hora del entreno: `21.5` son las 21:30 |
| `plan.propuesta_diaria` | `false` para que no te proponga nada por la mañana |
| `plan.dia_sesion_a` | Día de la sesión fuerte de piernas |
| `plan.inicio` | Primer día del plan, `AAAA-MM-DD`. Mejor un lunes |
| `plan.modo`, `plan.lugar`, `plan.material` | Cómo empieza. Después se cambia hablando con el bot |

¿Otro plan de piernas? Copia `plan/piernas-temporada.md` a `privado/` y edítalo ahí. Mantén los títulos y las tablas,
porque el programa los lee.

Después de cualquier cambio, repite `npm run deploy`.

## Tramos

Dile de dónde a dónde va, con el tiempo transcurrido o el kilómetro, o mándale capturas:

> El cortafuegos va del 40:43 al 1:03:23 de la ruta de hoy. ¿Cuánto tardé las otras veces?

El tramo queda guardado con su nombre. Solo cuentan las pasadas en el mismo sentido y por el mismo camino.

## Opcional: Polar Verity Sense

Sirve para deportes sin reloj, como el baloncesto, y para tener buen pulso nadando.

1. En [admin.polaraccesslink.com](https://admin.polaraccesslink.com), crea un cliente con la URL de redirección
   `http://localhost:8080/callback`.
2. Ejecuta `node polar-setup.mjs CLIENT_ID CLIENT_SECRET`, abre la dirección que imprime y acepta.
3. Repite `npm run deploy`.

Hazlo cuanto antes: Polar solo da las sesiones sincronizadas **después** del alta.

- **Sin reloj:** pon el sensor en modo grabación (LED lateral verde). Al acabar, sincroniza con Polar Flow. El
  entrenador la comenta y, si en 3 horas no ha llegado a intervals.icu por otra vía, la sube. El nombre con el que la
  guarda es `POLAR_ONLY_NAME`.
- **Natación:** ponlo en modo natación (LED blanco), en la cinta de las gafas, y arranca reloj y sensor con pocos
  segundos de diferencia. El entrenador junta los largos del reloj con el pulso del sensor.
- **Para verlo también en la app del reloj:** en Android, [Health Sync](https://healthsync.app) copia de Polar a Suunto
  y a otras. Deja fuera la natación, o la tendrás duplicada.
- Si usas este modo, no conectes Polar a intervals.icu: las sesiones saldrían dos veces.

## Si algo falla

| Síntoma | Qué hacer |
|---|---|
| No llega ningún mensaje | `npm run check`. Si está en verde, `npm run logs` enseña cada pasada en directo |
| El bot no contesta | `npm run webhook` dice si está conectado y el último error |
| No llegan las fotos de los ejercicios | Falta `PUBLIC_URL` en `privado/ajustes.json` |
| Una sesión no se comentó | Tiene más de 48 h (`MAX_AGE_HOURS`). Para forzarla: `/run?key=…&id=iXXXX`, que **sí envía** |
| Errores 401 o 403 de Polar | Acepta los consentimientos en account.polar.com y repite `polar-setup.mjs` |

## Archivos

| Archivo | Para qué |
|---|---|
| `src/worker.js` | Entrada del Worker: cron cada 10 minutos, `/telegram` y `/run` |
| `src/coach.js` | Lee las sesiones y escribe los análisis. El tono está en `DEFAULT_SYSTEM_PROMPT` |
| `src/chat.js`, `src/buzon.js`, `src/fotos.js` | Conversación, cola de mensajes e imágenes |
| `src/tramos.js` | Tramos con GPS |
| `src/plan.js`, `src/avisos.js`, `src/tiempo.js` | Reglas del plan de piernas, propuesta de la mañana y previsión (Open-Meteo) |
| `plan/` | Plan de piernas y dibujos de los ejercicios |
| `gen-plan.mjs`, `ajustes.mjs`, `deploy.mjs` | Juntan el plan y tus ajustes, y despliegan |
| `run-node.mjs` | `npm run dry`: ensayo desde tu ordenador, sin Cloudflare |
| `test/` | `npm test`: pruebas sin red |

## Privacidad

- Tus sesiones pasan por intervals.icu, la API de Claude y Telegram. Tu perfil y las fotos que mandes, también por la
  API de Claude. Tus claves y tu perfil se guardan en tu cuenta de Cloudflare. A Open-Meteo solo van las coordenadas de `lugares`.
- El bot solo atiende a tu chat, y el Worker solo acepta mensajes firmados por Telegram.
- Los dibujos de los ejercicios son públicos en la dirección de tu Worker. No llevan nada tuyo.

## Licencia

[MIT](LICENSE)
