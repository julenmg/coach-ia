# Instalar tu entrenador desde el navegador

Sin ordenador ni programar: basta con el móvil. Calcula alrededor de una hora, casi toda en crear cuentas.

**Las claves van solo en tu panel de Cloudflare.** No las mandes por chat, no las subas a GitHub y no se las des a nadie,
tampoco a quien te ha pasado esta guía. Guárdalas en tu gestor de contraseñas: Cloudflare no las vuelve a enseñar.

## 1. Consigue las claves

| Cuenta | Qué haces | Qué guardas |
|---|---|---|
| [GitHub](https://github.com/signup) | Crea la cuenta | — |
| [Cloudflare](https://dash.cloudflare.com/sign-up) | Crea la cuenta. El plan gratuito basta | — |
| [intervals.icu](https://intervals.icu) | Conecta tu reloj (paso 2). Después, Settings → Developer Settings → crea la API key | `INTERVALS_API_KEY` y tu Athlete ID, que empieza por `i`: `INTERVALS_ATHLETE_ID` |
| [API de Claude](https://platform.claude.com) | Añade 5 $ de saldo, pon un límite de gasto mensual y crea una API key. Va aparte de la suscripción de Claude | `ANTHROPIC_API_KEY` |
| Telegram | Habla con [@BotFather](https://t.me/BotFather), escribe `/newbot` y sigue los pasos | `TELEGRAM_BOT_TOKEN` |

Y una que te inventas tú: **`SETUP_KEY`**, una contraseña de al menos 12 letras y números, sin espacios. Con ella se
instala el entrenador y el bot sabe que eres su dueño.

## 2. Conecta tu reloj y tus sensores

En intervals.icu → Settings → Connections, conecta la app de tu reloj y marca las actividades y el bienestar (sueño,
pulso en reposo).

| Tienes | Qué haces |
|---|---|
| Reloj Garmin, Suunto, COROS, Polar, Huawei o Amazfit | Conecta su app en intervals.icu. En Huawei, comprueba además en la app HUAWEI Health → Me → 3rd Party Services que «Health Service Kit» está vinculado |
| Banda de pecho o sensor de brazo, de cualquier marca | Empareja el sensor **con el reloj**: su pulso va dentro de la sesión. No hay que configurar nada más. Mira antes que tu reloj acepte ese sensor: no todos los Garmin leen sensores por Bluetooth |
| Un sensor y ningún reloj | Graba con una app del móvil que intervals.icu sepa leer |
| Un sensor Polar que graba solo, sin reloj ni móvil (Verity Sense) | Es el único caso que necesita un paso extra: el 7 |

Si también tienes Strava conectado, desmarca allí la descarga de actividades: saldrían dos veces. En Settings, pon tu
frecuencia cardiaca máxima y la de reposo: sin ellas, la carga sale mal.

## 3. Pon el entrenador en tu Cloudflare

### Si alguien te ha dado acceso a su repositorio

1. Acepta la invitación de GitHub que te ha llegado por correo.
2. En Cloudflare, entra en **Workers & Pages → Create application → From Git repository → Continue with GitHub** y da permiso
   con tu usuario.
3. Elige el repositorio que te han compartido. Como nombre, pon **`coach-ia`**.
4. Si ves un apartado de variables («Build variables»), déjalo vacío: tus claves no van ahí. Pulsa **Save and Deploy** y espera
   a que termine.
5. En tu Worker, abre **Settings → Build → Branch control**. Como rama de producción, pon la tuya, `persona/<tu nombre>`, y
   **desmarca «Enable Preview Builds»**. Así el código de otras ramas no se ejecuta en tu cuenta.

Desde entonces, cada cambio en tu rama se instala solo.

### Si lo instalas por tu cuenta

1. Pulsa este botón. Cloudflare crea una copia del repositorio en tu GitHub y la despliega.

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/julenmg/coach-ia)
2. Deja **`coach-ia`** como nombre del Worker y pega las cinco claves del paso 1. Con eso, sáltate el paso 4.

Es lo más sencillo, pero tu copia queda suelta y no recibe las versiones nuevas.

<details>
<summary>Alternativa: con un fork, para actualizarlo tú con un botón</summary>

1. En [el repositorio](https://github.com/julenmg/coach-ia), pulsa **Fork → Create fork**. Tu copia es pública: no pongas en
   ella claves ni datos tuyos.
2. En Cloudflare, entra en **Workers & Pages → Create application → From Git repository → Continue with GitHub**, da permiso
   y elige tu copia.
3. Como nombre, pon **`coach-ia`**, y deja las variables («Build variables»), vacías. Pulsa **Save and Deploy** y sigue en el paso 4.

Para actualizar, abre tu copia en GitHub y pulsa **Sync fork → Update branch**. En unos minutos se instala sola. Tus claves,
tu perfil y tus notas no cambian.

</details>

## 4. Guarda las claves

En tu Worker: **Settings → Variables and Secrets → Add**. Elige siempre el tipo **Secret**, no Text. Añade estas cinco y
pulsa **Deploy**:

`SETUP_KEY` · `INTERVALS_API_KEY` · `INTERVALS_ATHLETE_ID` · `ANTHROPIC_API_KEY` · `TELEGRAM_BOT_TOKEN`

**Ojo, hay dos sitios parecidos.** Es el apartado «Variables and Secrets» de Settings, no el de «Build variables», que está dentro
de Build: lo que pongas en ese, el entrenador no lo ve.

## 5. Abre la página de instalación

La dirección de tu Worker sale en su página de Cloudflare y es como `https://coach-ia.<algo>.workers.dev`. Ábrela con
**`/setup`** al final, escribe tu `SETUP_KEY` y pulsa «Comprobar y conectar».

Prueba cada clave, conecta el bot y dice qué falta y dónde se pone. Repítelo hasta que solo falte vincular Telegram.

## 6. Vincula tu Telegram

Abre tu bot y escríbele, con tu clave:

```
/start TU_SETUP_KEY
```

El primero que lo mande se queda el bot; a los demás no les contesta. El bot borra ese mensaje, porque lleva tu clave.

Ahora cuéntale quién eres: deportes, reloj y sensores, días de entreno, frecuencia cardiaca máxima, lesiones y objetivos.
`/perfil` enseña lo que ha apuntado y `/modulos`, lo que puedes encender y apagar.

Las sesiones de las últimas 48 horas llegarán comentadas en unos minutos. Las siguientes, al sincronizar el reloj.

## 7. Opcional: un sensor Polar que graba sin reloj

Hazlo cuanto antes: Polar solo da las sesiones que sincronices **después** de este paso.

1. En [admin.polaraccesslink.com](https://admin.polaraccesslink.com), crea un cliente. Como dirección de vuelta
   (redirect URL), pon la de tu Worker terminada en `/polar/callback`.
2. Guarda `POLAR_CLIENT_ID` y `POLAR_CLIENT_SECRET` como en el paso 4.
3. Abre la dirección de tu Worker terminada en `/polar/login`, pon tu clave y acepta.

En ese caso, no conectes también Polar en intervals.icu: las sesiones pueden salir dos veces. El permiso dura alrededor de
un año; `/setup` dice cuándo caduca, y se renueva repitiendo el punto 3.

## Si algo falla

| Síntoma | Qué hacer |
|---|---|
| `/setup` dice que falta una clave que ya has puesto | Lo más normal es que esté en **Build variables**: ponla en Settings → Variables and Secrets y bórrala de Build. Si no, mira que el nombre sea exacto y que pulsaste **Deploy** al guardarla |
| El bot no contesta al `/start` | Abre antes `/setup`, que es lo que lo conecta. Copia la clave tal cual, sin espacios |
| Lo acabas de vincular y no contesta | Espera un minuto y escríbele otra vez |
| Se ha vinculado la cuenta de Telegram equivocada | En Cloudflare, Storage & Databases → KV → el de tu Worker, borra `telegram:dueno`, espera un minuto y repite el paso 6 |
| No llegan los análisis | `/setup` enseña la última sesión que ve en intervals.icu. Si falta la tuya, el problema está en la conexión de tu reloj |
| Cambias una clave | Guárdala en Cloudflare y vuelve a pasar por `/setup` |
