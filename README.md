# 🧀 Quesitos — Trivia con amigos, sin anuncios

Webapp móvil de preguntas tipo *Preguntados/Trivial*: partidas de **1 vs 1** o **grupos de 2 a 5 jugadores**, ruleta de categorías, rachas y **quesitos**. Sin registros (solo tu nombre), sin anuncios y sin servidor propio: la web es 100% estática y la sincronización la hace **Firebase Realtime Database** (plan gratuito).

## Cómo se juega

1. Escribe tu nombre y **crea una partida** (1 vs 1 o grupo).
2. Comparte el **enlace** (o el código de 6 letras) por WhatsApp.
3. Cuando haya al menos 2 jugadores, **solo el creador** puede pulsar **Empezar**.
4. En tu turno, **gira la ruleta**: caerá una categoría (o la 👑 Corona).
5. Responde antes de 20 segundos. Si aciertas, **sigues tirando** y tu racha sube.
6. Cada **3 aciertos seguidos** (o al caer en Corona) eliges una categoría que te falte: si aciertas esa pregunta, **ganas su quesito** 🧀.
7. Gana el primero que consiga los **6 quesitos**.
8. El creador puede **terminar la partida** en cualquier momento.

Si un jugador se desconecta, su turno se pasa automáticamente. La partida no depende de que el creador siga conectado.

### Avisos de turno
En la pantalla de inicio puedes activar **avisos de turno**. Cuando sea tu turno saltará una notificación del navegador. Funcionan mientras la app está abierta o en segundo plano; las notificaciones push con la app completamente cerrada requieren un backend y no están incluidas.

## Categorías

🌍 Geografía · 🏛️ Historia · 🔬 Ciencia y Naturaleza · 🎨 Arte y Literatura · ⚽ Deportes y Ocio · 🎬 Entretenimiento

El banco local trae **180 preguntas en español** (`data/*.json`). Al crear la partida puedes marcar "mezclar preguntas externas" para añadir preguntas de [Open Trivia DB](https://opentdb.com/): se traducen automáticamente al español con [MyMemory](https://mymemory.translated.net/) cuando la cuota lo permite; si no, aparecen en inglés como fallback.

---

## Puesta en marcha (una sola vez, ~10 minutos)

### 1. Crear el proyecto Firebase (gratis)

1. Entra en [console.firebase.google.com](https://console.firebase.google.com) con tu cuenta Google.
2. **Añadir proyecto** → ponle un nombre (p. ej. `quesitos`) → puedes **desactivar Google Analytics** → Crear.
3. En el menú lateral: **Compilación → Realtime Database** → **Crear base de datos**.
   - Ubicación: la que prefieras (p. ej. `europe-west1`).
   - Reglas de seguridad: empieza en **modo bloqueado** (ya las cambiaremos en el paso 3).
4. Vuelve a la **Descripción general del proyecto** (⚙️ → Configuración del proyecto).
5. En "Tus apps", pulsa el icono **Web** `</>`, registra la app (nombre cualquiera, **sin** Firebase Hosting) y copia el objeto `firebaseConfig` que te muestra.

### 2. Pegar la configuración

Edita [`js/firebase-config.js`](js/firebase-config.js) y sustituye los valores:

```js
export const firebaseConfig = {
  apiKey: "AIza....",
  authDomain: "quesitos-xxxx.firebaseapp.com",
  databaseURL: "https://quesitos-xxxx-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "quesitos-xxxx",
  appId: "1:1234...:web:abcd...",
};
```

> ⚠️ Importante: copia también el `databaseURL` que aparece en tu consola (pestaña Realtime Database). Este archivo **no es secreto**: la seguridad la dan las reglas del paso 3.

### 3. Publicar las reglas de la base de datos

En la consola: **Realtime Database → Reglas**, borra el contenido y pega el de [`database.rules.json`](database.rules.json) → **Publicar**.

Permiten leer/escribir solo dentro de `/games` (las partidas). Cualquiera con el enlace de 6 caracteres puede escribir en esa sala; para jugar con amigos es suficiente.

### 4. Publicar la web

Elige una opción:

**A) GitHub Pages**
1. Sube este repo a GitHub.
2. En el repo: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, rama `main`, carpeta `/ (root)` → Save.
3. En ~1 minuto estará en `https://TU_USUARIO.github.io/preguntasyrespuestas/`.

**B) Vercel**
1. En [vercel.com](https://vercel.com) → **Add New → Project** → importa el repo de GitHub.
2. No hace falta configurar nada (es estático) → **Deploy**.

Abre la URL desde tu móvil, crea la partida y comparte el enlace. 🎉
Consejo: usa "Añadir a pantalla de inicio" para que se abra como app.

---

## Probar en local

Necesitas servir los archivos por HTTP (el `fetch` del banco de preguntas no funciona con `file://`):

```bash
npx serve .        # o: python -m http.server 8080
```

y abre `http://localhost:3000` (o el puerto que indique). Para probar el multijugador, abre la misma URL en dos pestañas o en el móvil con la IP de tu PC.

## Desarrollo

```bash
npm test     # tests de la lógica de juego (16 tests, Node puro, sin Firebase)
npm run check
```

### Añadir más preguntas

Edita el JSON de la categoría en `data/` y añade elementos con este formato (id único con el prefijo de la categoría, 4 opciones, `answer` = índice 0-3 de la correcta):

```json
{"id":"geo31","q":"¿Cuál es la capital de Islandia?","options":["Oslo","Reikiavik","Helsinki","Tallin"],"answer":1}
```

Prefijos: `geo` geografia · `his` historia · `cie` ciencia · `art` arte · `dep` deportes · `ent` entretenimiento.

## Estructura

```
index.html               SPA con todas las pantallas
css/styles.css           estilos mobile-first
js/app.js                orquestación, routing #/CÓDIGO, acciones
js/game.js               sincronización Firebase (transacciones, presencia, watchdog)
js/game-logic.js         máquina de estados PURA (testeada en Node)
js/questions.js          banco local + Open Trivia DB
js/wheel.js              ruleta en canvas
js/ui.js                 componentes HTML (marcador, quesitos SVG…)
js/firebase-config.js    ← aquí pegas tu config (paso 2)
data/*.json              180 preguntas en español (30 por categoría)
database.rules.json      reglas para Realtime Database (paso 3)
test/logic.test.mjs      tests de la lógica
```

## Notas y límites conocidos

- Las preguntas viajan en el cliente, así que un jugador con conocimientos técnicos podría inspeccionar las respuestas. Es un juego entre amigos 🙂.
- Las salas no se borran solas; si quieres limpiar, borra `/games` desde la consola de Firebase de vez en cuando.
- El plan gratuito de Firebase (Spark) permite ~100 conexiones simultáneas y 1 GB almacenado: de sobra para jugar con amigos.
