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
| Un reloj que sincronice con [intervals.icu](https://intervals.icu) (Garmin, Suunto, COROS, Polar, Huawei, Amazfit…) | De ahí salen las sesiones, la carga y el sueño | Gratis |
| Telegram | Crear tu bot y hablar con él | Gratis |
| Una clave de la [API de Claude](https://platform.claude.com) con saldo | Escribir los análisis y las respuestas | De pago por uso, ver abajo |
| Una cuenta de [Cloudflare](https://dash.cloudflare.com/sign-up) | Donde vive el entrenador | Gratis |
| Un ordenador con Node.js 22.19 o más | **Opcional.** Solo si lo montas desde el ordenador o cambias el código | — |
| Un sensor de pulso | **Opcional.** Con el reloj vale cualquiera; para grabar sin reloj, uno de Polar | — |

**Coste de la API de Claude**, medido en diciembre de 2026 con `claude-sonnet-5-5`: unos 3 céntimos de dólar por
sesión analizada, entre 2 y 5 por pregunta y unos 7 si lleva fotos. Con 20 sesiones y unas 3 preguntas al día salen
entre 2 y 5 $ al mes. Se paga aparte de la suscripción de Claude. Pon un límite de gasto mensual en la consola. El bot
también tiene un tope diario de preguntas (`CHAT_MAX_PER_DAY`).

## Instalación desde el navegador

También desde el móvil, sin ordenador. Sigue **[INSTALAR.md](INSTALAR.md)**, que explica cómo conseguir cada clave, y
cuando las tengas:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/julenmg/coach-ia)

Si prefieres poder actualizarlo tú, en la guía está también cómo hacerlo con un fork.

## Instalación con Claude Code

Desde el ordenador, es lo más cómodo: Claude lee `CLAUDE.md`, te guía paso a paso y comprueba cada clave.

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
«hola» a tu bot y ejecuta `npm run check`: te dirá el número que va en `TELEGRAM_CHAT_ID` (quítale la almohadilla).

**4. Claude.** Crea una API key en la consola y añade saldo.

**5. `SETUP_KEY`.** Invéntate una contraseña de al menos 12 letras y números. Protege `/setup` y la dirección de pruebas,
salvo que pongas otra para esta en `RUN_KEY`.

**6. Tu perfil y tus ajustes.** Ver el apartado siguiente.

**7. Despliega.**

```bash
npx wrangler@4 login   # abre el navegador para entrar en Cloudflare
npm run deploy         # crea lo necesario y sube el código y tus claves
npm run ajustes        # guarda tu perfil y tus ajustes en el KV
```

Si te pregunta por el KV `COACH_KV`, elige crear uno nuevo. Al acabar imprime la dirección del Worker. Ponla en
`PUBLIC_URL`, dentro de `"vars"` de `privado/ajustes.json`, antes de ejecutar `npm run ajustes`.

**8. Conecta el chat y prueba.** Repite el primer comando si cambias `SETUP_KEY`, `RUN_KEY`, el bot o la dirección.

```bash
npm run webhook -- https://coach-ia.<tu-subdominio>.workers.dev
curl "https://coach-ia.<tu-subdominio>.workers.dev/run?key=<RUN_KEY o SETUP_KEY>&dry=1"   # ensayo: no envía nada
```

Desde ese momento funciona solo. Comenta las sesiones de las últimas 48 horas, así que es normal que lleguen uno o dos
mensajes enseguida.

## Tu perfil y tus ajustes

Se guardan en el KV de tu Worker, no en el código, y se cambian hablando con el bot:

- **`/perfil`** enseña lo que sabe de ti. Para cambiarlo, díselo: «ahora entreno los jueves», «mi FC máxima es 185»,
  «los fines de semana entreno en Benasque, con monte al lado».
- **`/modulos`** enseña lo que hay encendido. `/modulos trail sí` enciende uno y `/modulos fotos no` lo apaga.

| Módulo | Qué añade | De serie |
|---|---|---|
| `baloncesto` | Tu semana de entrenos y partidos cuenta en las propuestas. Con un sensor Polar, también sesiones sin reloj | Apagado |
| `natacion` | Parciales por distancia y, si nadas con un sensor Polar, su pulso junto a los largos del reloj | Encendido |
| `trail` | Propone monte cuando toca, en los lugares que tengan uno cerca | Encendido |
| `piernas` | Plan de fuerza y saltos de 12 semanas, con dibujos y propuesta por la mañana | Apagado |
| `tiempo` | Previsión de Open-Meteo para tus lugares | Encendido |
| `fotos` | Lee fotos y capturas en el chat | Encendido |
| `tramos` | Compara tramos con el GPS | Encendido |

Comenta todas tus sesiones, sea cual sea el deporte: los módulos solo añaden cosas.

### Desde el ordenador

`npm run ajustes` sube lo que tengas en `privado/`. Si el Worker ya tiene ajustes, no los toca, salvo con
`npm run ajustes -- --reemplazar`, que **sustituye también lo que hayas cambiado con el bot**.

**`privado/perfil.md`** es lo que más mejora los mensajes: quién eres, tu semana tipo, tu material, tus objetivos con
fecha, tus lesiones y cómo quieres que te hable. Máximo, 5.000 caracteres.

**`privado/ajustes.json`:**

| Campo | Qué es |
|---|---|
| `nombre` | Cómo te saluda |
| `modulos` | Módulo → `true` o `false` |
| `vars` | `HR_MAX`, `TIMEZONE`, `PUBLIC_URL`, `ANTHROPIC_MODEL`… La lista, con sus valores por defecto, está en `src/config.js` |
| `lugares` | Sitios donde entrenas, con sus coordenadas aproximadas para la previsión. Con `monte`, propone trail allí |
| `lugar_habitual` | A cuál vuelves al acabar las vacaciones |
| `baloncesto.semana` | Día → `entreno`, `partido_liga` (suave) o `partido_federado` (el importante). `{}` si no juegas |
| `baloncesto.hora_entreno` | Hora del entreno: `21.5` son las 21:30 |
| `plan.propuesta_diaria` | `false` para que no te proponga nada por la mañana |
| `plan.dia_sesion_a` | Día de la sesión fuerte de piernas |
| `plan.inicio` | Primer día del plan, `AAAA-MM-DD`. Mejor un lunes |
| `plan.modo`, `plan.lugar`, `plan.material` | Cómo empieza. Después se cambia hablando con el bot |

Las variables también se pueden poner en el panel de Cloudflare, en Settings → Variables and Secrets. Si una está en los
dos sitios, manda la de tus ajustes.

Si existe `privado/piernas-temporada.md`, `npm run ajustes` sube ese texto en lugar del común. Solo cambia lo que lee
Claude: los ejercicios y las series salen de las tablas de `plan/piernas-temporada.md`.

## Tramos

Dile de dónde a dónde va, con el tiempo transcurrido o el kilómetro, o mándale capturas:

> El cortafuegos va del 40:43 al 1:03:23 de la ruta de hoy. ¿Cuánto tardé las otras veces?

El tramo queda guardado con su nombre. Solo cuentan las pasadas en el mismo sentido y por el mismo camino.

## Relojes y sensores

Vale cualquier marca que sincronice con intervals.icu: Garmin, Suunto, COROS, Polar, Huawei, Amazfit… Si emparejas una
banda de pecho o un sensor de brazo **con el reloj**, su pulso llega dentro de la sesión, sin configurar nada. `/setup`
enseña de qué aparatos llegan tus sesiones.

### Opcional: sensor Polar sin reloj

Es el único caso con conexión propia. Sirve para grabar solo con el sensor (un Verity Sense, por ejemplo) deportes sin
reloj, como el baloncesto, y para tener buen pulso nadando.

1. En [admin.polaraccesslink.com](https://admin.polaraccesslink.com), crea un cliente con la dirección de vuelta
   `https://<tu worker>/polar/callback`.
2. Guarda `POLAR_CLIENT_ID` y `POLAR_CLIENT_SECRET` en los secretos del Worker, abre `https://<tu worker>/polar/login` y acepta.
3. Enciende lo que uses: `/modulos baloncesto sí`, `/modulos natacion sí`.

Desde el ordenador también vale: con la dirección `http://localhost:8080/callback`, ejecuta
`node polar-setup.mjs CLIENT_ID CLIENT_SECRET` y repite `npm run deploy`. Si hay permiso de las dos formas, manda el de la web.

Hazlo cuanto antes: Polar solo da las sesiones sincronizadas **después** del alta. El permiso caduca al año.

- **Sin reloj:** graba con el sensor (en el Verity Sense, modo grabación, LED lateral verde) y sincroniza con Polar Flow.
  El entrenador comenta la sesión y, si en 3 horas no ha llegado a intervals.icu por otra vía, la sube. El nombre con el
  que la guarda es `POLAR_ONLY_NAME`, con el módulo de baloncesto encendido.
- **Natación:** en el Verity Sense, modo natación (LED blanco), en la cinta de las gafas. Arranca reloj y sensor con pocos
  segundos de diferencia: el entrenador junta los largos del reloj con el pulso del sensor.
- **Para verlo también en la app del reloj:** en Android, [Health Sync](https://healthsync.app) copia de Polar a Suunto
  y a otras. Deja fuera la natación, o la tendrás duplicada.
- Si usas este modo, no conectes Polar a intervals.icu: las sesiones saldrían dos veces.

## Si algo falla

| Síntoma | Qué hacer |
|---|---|
| No llega ningún mensaje o no sabes qué falta | Abre `https://<tu worker>/setup`. Desde el ordenador, `npm run check`. Si está en verde, `npm run logs` enseña cada pasada en directo |
| El bot no contesta | `npm run webhook` dice si está conectado y el último error |
| No llegan las fotos de los ejercicios | Falta `PUBLIC_URL`: abre `/setup`, que la guarda sola, o ponla en `privado/ajustes.json` y ejecuta `npm run ajustes -- --reemplazar`, o en las variables del Worker |
| Una sesión no se comentó | Tiene más de 48 h (`MAX_AGE_HOURS`). Para forzarla: `/run?key=…&id=iXXXX`, que **sí envía** |
| Errores 401 o 403 de Polar | Acepta los consentimientos en account.polar.com y repite `/polar/login` o `polar-setup.mjs` |

## Archivos

| Archivo | Para qué |
|---|---|
| `src/worker.js` | Entrada del Worker: cron cada 10 minutos, `/setup`, `/telegram` y `/run` |
| `src/setup.js` | Instalación desde el navegador: comprobaciones, dueño del bot y permiso de Polar |
| `src/coach.js` | Lee las sesiones y escribe los análisis. El tono está en `promptAnalisis` |
| `src/chat.js`, `src/buzon.js` | Conversación y cola de mensajes |
| `src/config.js`, `src/modulos.js` | Ajustes de cada persona y lista de módulos |
| `src/deportes/` | Un archivo por deporte: baloncesto, natación y trail |
| `src/extras/` | Plan de piernas, previsión (Open-Meteo), fotos y tramos con GPS |
| `src/polar.js` | Polar AccessLink, para grabar sin reloj. Sin su permiso no se usa |
| `src/avisos.js`, `src/estado.js` | Propuesta de la mañana y lo que vas contando: modo, lugar, dolor |
| `src/servicios.js`, `src/fechas.js`, `src/series.js`, `src/store.js` | Llamadas a los servicios, fechas, series de pulso y KV |
| `plan/` | Plan de piernas y dibujos de los ejercicios |
| `gen-plan.mjs`, `deploy.mjs` | Preparan el plan y despliegan |
| `ajustes.mjs`, `subir-ajustes.mjs` | Leen `privado/` y lo guardan en el KV |
| `run-node.mjs` | `npm run dry`: ensayo desde tu ordenador, sin Cloudflare |
| `test/` | `npm test`: pruebas sin red |

## Privacidad

- Tus sesiones pasan por intervals.icu, la API de Claude y Telegram. Tu perfil y las fotos que mandes, también por la
  API de Claude. Tus claves y tu perfil se guardan en tu cuenta de Cloudflare. A Open-Meteo solo van las coordenadas de `lugares`.
- El bot solo atiende a tu chat, y el Worker solo acepta mensajes firmados por Telegram.
- `/setup` y `/polar/login` piden tu `SETUP_KEY` y nunca enseñan las claves. El permiso de Polar dado desde la web se guarda en tu KV.
- Los dibujos de los ejercicios son públicos en la dirección de tu Worker. No llevan nada tuyo.

## Licencia

[MIT](LICENSE)
