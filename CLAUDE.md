# Coach IA: instrucciones para Claude Code

Habla en español con la persona que lo instala, salvo que te escriba en otro idioma. Este archivo te da el contexto: no hace falta que te lo explique.

## Qué es

Un Cloudflare Worker (plan gratuito, cron cada 10 minutos) que, después de cada sesión de entrenamiento, pide un análisis a la API de Claude y lo envía por Telegram. El mismo bot contesta preguntas, lee fotos y compara tramos por GPS.

- **Sesiones con reloj:** llegan a través de intervals.icu.
- **Relojes y sensores de cualquier marca:** llegan por intervals.icu, también las bandas y brazaletes emparejados con el reloj. No des por hecha ninguna marca en los textos.
- **Sensor Polar sin reloj (opcional):** la única conexión propia (`src/polar.js`), para deportes sin reloj y para el pulso en natación. Sin permiso de Polar, el entrenador funciona solo con intervals.icu.

El `README.md` tiene la guía completa y `INSTALAR.md`, la instalación desde el navegador (`src/setup.js`: `/setup`, `/polar/login` y `/start <SETUP_KEY>`). El orden de abajo es para montarlo desde el ordenador. El código está en `src/` y las pruebas sin red en `test/`.

**Lo que cambia de una persona a otra es configuración, no código.** Vive en el KV de cada Worker (clave `config`) y se cambia con el bot: `/perfil`, `/modulos` o hablando. Los deportes son módulos en `src/deportes/` y lo demás en `src/extras/`; la lista está en `src/modulos.js`. Nada de `src/`, `wrangler.toml` ni `plan/` puede llevar datos de alguien. En `wrangler.toml` no hay `[vars]` ni `id` del KV, y tiene que seguir así.

Si existe `COLABORAR.md`, léelo y cumple sus reglas.

## Lo personal va en `privado/`

`privado/` está en `.gitignore`. Nada de lo que hay dentro puede acabar en un archivo del repo, en un commit ni en un ejemplo.

- `privado/perfil.md`: quién es, semana tipo, objetivos y lesiones. `npm run ajustes` lo guarda en el KV.
- `privado/ajustes.json`: nombre, módulos, lugares, baloncesto, plan y variables (`vars`, lista cerrada en `src/config.js`). También van al KV con `npm run ajustes`.
- `privado/piernas-temporada.md` (opcional): sustituye al texto de `plan/piernas-temporada.md` que lee Claude. Los ejercicios salen siempre de `plan/`.
- `privado/ESTADO.md` (opcional): notas del montaje. **Si existe, léelo al empezar** y mantenlo al día.

El KV manda: si el Worker ya tiene ajustes, estos archivos pueden estar desfasados. `npm run ajustes -- --reemplazar` pisa lo cambiado con el bot, así que pregunta antes.

`src/plan-datos.js` lo genera `gen-plan.mjs` a partir de `plan/`, también dentro de `wrangler deploy`: no va a git.

## Objetivo

Dejar el entrenador desplegado y comprobado. Empieza siempre con `npm run check`, que dice qué funciona y qué falta, y sigue desde ahí. Ve paso a paso y di en cada momento qué toca. Ojo: `check` manda un mensaje de prueba por Telegram.

## Orden de montaje

Necesita Node.js 22.19 o más, porque Wrangler ya no funciona con la 20.

1. **Archivos:** si no existen, copia `.env.example` a `.env`, `ajustes.example.json` a `privado/ajustes.json` y `perfil.example.md` a `privado/perfil.md`.
2. **Polar, solo si tiene un sensor de Polar, y lo primero:** Polar solo da a su API las sesiones sincronizadas *después* del alta.
   - En https://admin.polaraccesslink.com, crea un cliente con la URL de redirección `http://localhost:8080/callback`.
   - Lanza en segundo plano `node polar-setup.mjs CLIENT_ID CLIENT_SECRET`. Imprime una dirección: pásasela para que la abra y acepte, y espera a que el script termine. El token se guarda solo en `.env`.
3. **intervals.icu:**
   - En Settings → Connections, conecta el reloj con la descarga de actividades y de bienestar.
   - Si Strava está conectado, desmarca su descarga de actividades. Si usa el alta de Polar del paso 2, no conectes también Polar.
   - En Settings, pon la FC máxima y la de reposo, el ritmo umbral de carrera y el CSS de natación. Para natación, pon el ritmo por delante de la FC al calcular la carga.
   - En Settings → Developer Settings, crea la API key. El ID del atleta (`i12345`) está en la URL del perfil.
4. **Telegram:** crea el bot con @BotFather y guarda el token. Pídele que escriba «hola» al bot desde su móvil, y `npm run check` dirá qué número va en `TELEGRAM_CHAT_ID`.
5. **API de Claude:** crea la clave en https://platform.claude.com y propón un límite de gasto mensual. Va aparte de la suscripción.
6. **SETUP_KEY y RUN_KEY:** genera cada una al azar, por ejemplo con `node -e "console.log(crypto.randomUUID().replaceAll('-', ''))"`.
7. **Perfil y ajustes:** pregunta nombre, edad, semana tipo, FC máxima, próximas carreras con fecha, lesiones, si juega a baloncesto y qué días, dónde entrena y qué módulos quiere (están en el README). Con eso, completa `privado/perfil.md` y `privado/ajustes.json` (los campos están en el README). Si no quiere el plan de piernas, `modulos.piernas` va en `false`.
8. **Desplegar:** con `npm test` y `npm run check` en verde, ejecuta `npx wrangler@4 login` (acepta en el navegador) y `npm run deploy`. Si Wrangler pregunta por el KV `COACH_KV`, elige crear uno nuevo. Si la cuenta es nueva, Cloudflare pide elegir un subdominio `workers.dev`.
9. **Ajustes:** pon la dirección del Worker en `PUBLIC_URL`, dentro de `vars` de `privado/ajustes.json`, y ejecuta `npm run ajustes`. Sin `PUBLIC_URL` no llegan las fotos de los ejercicios.
10. **Probar:** `curl "https://<dirección del worker>/run?key=<RUN_KEY>&dry=1"`, y otra vez añadiendo `&id=<id>` con una actividad reciente. Enséñale el mensaje que se generaría. **Sin `dry=1` se envía de verdad.** Con `npm run logs` ves cada pasada en directo.
11. **Chat:** `npm run webhook -- https://<dirección del worker>`. Sin dirección, muestra el estado. Hay que repetirlo si cambia `RUN_KEY`. Con el webhook activo, `npm run check` ya no puede averiguar `TELEGRAM_CHAT_ID`.

## Navegador

Si arrancó con `claude --chrome`, puedes hacer tú los pasos web en su Chrome. Para y pídeselo cuando haya que iniciar sesión, resolver un CAPTCHA, aceptar un permiso (OAuth), crear una cuenta o pagar.

## Si no está delante del PC

Puede estar manejándote desde el móvil con Remote Control. Los pasos que abren el navegador del PC no le llegarán:

- **Polar:** que abra en el móvil la dirección de autorización y acepte. La página a la que salta dará error, y es normal. Que copie el valor de `code=` de la barra de direcciones. Repite `node polar-setup.mjs CLIENT_ID CLIENT_SECRET CODIGO` con ese valor, antes de 10 minutos.
- **Cloudflare:** en lugar de `wrangler login`, que cree un token de API con la plantilla «Edit Cloudflare Workers». Pásalo como variable de entorno (`CLOUDFLARE_API_TOKEN=... npm run deploy`). **No lo pongas en `.env`**: `npm run deploy` sube a Cloudflare todo lo que hay en `.env`.

## Claves

- Van solo en `.env` o en los secretos del Worker, en el panel de Cloudflare. No las muestres en tus respuestas, no las copies a otros archivos y no las subas a git.
- Para comprobarlas, usa `npm run check`, no `cat .env`.
- La dirección de descarga de archivos de Telegram lleva el token del bot: ni se registra ni se manda a ningún sitio.
- Si prefiere pegarlas a mano en `.env`, di dónde va cada una y espera.

## Si cambias el código

- Ejecuta `npm test` antes de volver a desplegar. Usa siempre los ajustes de ejemplo, no los de `privado/`. Simula intervals.icu, Polar, Claude y Telegram. `test/modulos-test.mjs` prueba todas las combinaciones de módulos encendidos y apagados. `test/regresion-test.mjs` fija lo que el entrenador ya hacía, entrando por el cron, `/run` y Telegram: si falla, algo se ha roto. `test/setup-test.mjs` instala un Worker desde cero y comprueba que ninguna página ni registro enseña una clave. `test/referencia.json` solo se regraba (`--graba`) cuando el cambio en las propuestas es a propósito.
- Pide permiso antes de `npm run deploy`.
- Límites del plan gratuito de Cloudflare: 10 ms de CPU por ejecución y 50 peticiones. Lo pesado va en la cola (`src/buzon.js`, un Durable Object), que tiene más margen.
- Al subir cambios, comprueba con `git status` que no aparece nada de `privado/`, `.env` ni `src/plan-datos.js`.
