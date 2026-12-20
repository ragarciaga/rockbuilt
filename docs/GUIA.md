# Guía de Rockbuilt

Rockbuilt lleva un proyecto desde la idea hasta código verificado y fusionado, y desde la versión
0.3 trabaja solo. Planea, construye, revisa y fusiona por su cuenta, y te llama únicamente para
decisiones de diseño, para cualquier cosa que cueste plata y para cambios delicados.

Tú apruebas el qué (el brief y cada spec). Los agentes hacen el cómo, y un agente distinto revisa
lo que hizo el que programó, sin ver su plan ni su reporte.

## Instalación

Necesitas Node.js 20 o superior, git y GitHub CLI con sesión iniciada (`gh auth login`). En
Windows, instala Git for Windows para que Claude Code use Git Bash.

El plugin es solo el instalador. Una vez por computador, dentro de Claude Code:

```
/plugin marketplace add ragarciaga/rockbuilt
/plugin install rockbuilt@rockbuilt
```

Luego, en cada proyecto, abre Claude Code en la carpeta y escribe `/rockbuilt:install` (o
"instala rockbuilt"). Te hace una sola pregunta con cuatro partes: tipo de proyecto, idioma de los
documentos, si usas Cursor o Codex además de Claude Code, y dónde corren las verificaciones
(`actions`, `local` o `runner`, ver [Dónde corren las verificaciones](#dónde-corren-las-verificaciones-ci)).

Rockbuilt se copia dentro del repo (`tools/rockbuilt/`, `.claude/skills/rb-*`,
`.claude/agents/rb-*`, `AGENTS.md`, la CI). Así lo encuentran las rutinas en la nube, que no
cargan plugins, y también Cursor. Al final te muestra qué cambió, lo sube en una rama y abre el
PR; ese PR lo fusionas tú.

**Actualizar** es lo mismo: `/rockbuilt:install` (o "actualiza rockbuilt"). Copia la versión
nueva y abre el PR. Tus archivos (`AGENTS.md`, `CLAUDE.md`, `docs/`, `LESSONS.md`) nunca se
sobrescriben. Hay una excepción: si a `CLAUDE.md` le falta la línea que manda los pedidos del chat
por un skill, la agrega (solo esa línea, en el mismo PR). Además, si la protección de la rama está
apagada y es gratis, te pregunta si la activa, y si `AGENTS.md` no dice dónde corre el CI (`CI:`),
te pregunta cuál usar. Revisa el [CHANGELOG](../CHANGELOG.md): algunas versiones
piden un paso a mano. Desde la 0.4.0, por ejemplo, el prompt de cada rutina termina en
`[rockbuilt:unattended]`, y las rutinas creadas antes hay que editarlas.

## Proyecto nuevo

**En la nube (lo normal).**

1. En GitHub crea el repo vacío, privado y **con README** (así existe la rama `main`).
2. Dale acceso a la app de Claude: GitHub, Settings, Applications, Claude, Configure,
   Repository access, agrega el repo, Save. Sin esto la sesión no puede clonarlo ni empujar.
   En el repo, Settings, General, activa **Automatically delete head branches**: la nube no
   puede borrar ramas, y sin esto se acumula una rama por cada PR fusionado.
3. Abre una sesión en claude.ai/code con dos repos: el nuevo y `ragarciaga/rockbuilt` (de ahí
   sale el harness que se instala en el proyecto).
4. Escribe "arranquemos un proyecto", "quiero construir ..." o `/rb-kickoff`; las tres hacen lo mismo. Si tienes notas, pégalas; si no,
   describe la idea. Puedes dictar por voz.
5. Responde la entrevista, en rondas de preguntas con la opción recomendada primero. Incluye una
   recomendación honesta de seguir o no, si el proyecto necesita IA y dónde corren las
   verificaciones (GitHub Actions, `local` o un runner propio).
6. Aprueba el brief. Rockbuilt instala el harness, llena `AGENTS.md`, escribe el brief y los
   ADRs, crea las etiquetas, el issue de control y el issue del esqueleto (la app arrancando con
   sus pruebas en verde), y abre el PR de arranque. Ese PR lo fusionas tú.
7. Crea la rutina nocturna (docs/CLOUD.md, paso 4). Esa noche construye el esqueleto.
8. `/rb-spec` en una sesión para la primera funcionalidad. Desde ahí la rutina construye cada
   noche y tú solo respondes lo que te pregunte, en un mensaje por corrida.

**En tu computador.** Crea una carpeta vacía, abre Claude Code ahí, corre `/rockbuilt:install`,
abre una sesión nueva y sigue desde el paso 4. Ahí Rockbuilt sí puede crear el repo con `gh`.

**Idioma.** `Docs language` en `AGENTS.md` decide el idioma de todo lo que queda en el repo y en
GitHub (archivos, commits, issues, PRs, escalamientos). La conversación contigo va en el idioma en
que escribes. Así un equipo puede hablar en español y dejar el repo en inglés (`Docs language: en`).
Los documentos existentes conservan su idioma, salvo que `AGENTS.md` diga otra cosa.

## Proyecto en curso

1. Abre Claude Code en el repo, corre `/rockbuilt:install` y fusiona el PR.
2. Corre `/rb-adopt`. Un agente lee el código y deja el mapa en `docs/current-state.md`. Con eso
   arma `AGENTS.md` con los comandos reales del repo y te lo muestra para aprobarlo, junto con la
   pregunta de dónde corren las verificaciones.
3. Corre las pruebas actuales. Si algo falla, te propone dos caminos: registrar esas fallas como
   conocidas (no bloquean, pero la lista solo puede bajar) y abrir un issue para estabilizar, o
   estabilizar primero antes de construir. Tú decides.
4. Te pregunta qué quieres lograr y propone el camino.

Si el proyecto venía de la versión 0.2 (el contrato estaba en `CLAUDE.md`), `/rb-adopt` lo pasa a
`AGENTS.md` y deja `CLAUDE.md` con `@AGENTS.md`.

## Qué comando usar

| Quieres | Comando |
|---|---|
| Instalar o actualizar Rockbuilt en el repo | `/rockbuilt:install` |
| Funcionalidad nueva o cambio grande | `/rb-spec` (el resto lo hace solo) |
| Arreglar un bug | `/rb-fix` |
| Cambio pequeño que pides en el chat ("agrega", "cambia", "quita") | `/rb-quick`, o simplemente pídelo |
| Cambio pequeño para el ciclo nocturno | Crea un issue con la etiqueta `rb:task`; el ciclo lo toma |
| Avanzar el backlog ahora | `/rb-build` (o `/rb-cycle` para una pasada completa) |
| Probar una funcionalidad completa (E2E, evals, seguridad) | `/rb-verify` |
| Fusionar un PR del harness o en modo supervisado, o el que tú digas | "haz merge del PR 12" o `/rb-merge 12` |
| Explorar si algo es viable antes de la spec | "explora una hora si X funciona" (`/rb-spec`, modo exploración) |
| Atacar la app antes de salir con usuarios reales | "hackea la app antes de salir" (`/rb-attack`) |
| Delegar aprobaciones por un tiempo | "delego todo hasta el viernes", "full auto del milestone MVP" (`/rb-delegate`) |
| Ver qué espera por ti | `rb state` (o `/rb-status`) |
| Hacer varios issues pequeños en un solo PR | "haz en lote el 12 y el 15" o `/rb-quick #12 #15` |
| Ver qué permisos te pide Claude y cuáles permitir | "reporte de permisos" (`rb permissions report`) |
| Deshacer un merge | `/rb-merge revierte el PR 12` |
| Retomar al día siguiente | `/rb-status` |
| Ver tus horas por proyecto, feature y tarea | "reporte de horas" (`/rb-status`) |
| Cerrar una funcionalidad o reportar algo del harness | `/rb-retro` |

Si no sabes cuál aplica, describe lo que quieres. Rockbuilt propone el camino y tú confirmas.

## Cambios rápidos (`/rb-quick`)

Para lo que pides en el chat ("agrega una opción", "cambia este texto", "ponle un límite"). No
hace falta nombrar el comando.

- La sesión abre un issue de lote (`rb:quick`) y una rama. Implementa ella misma, sin planner ni
  implementer.
- Después de cada cambio corren las pruebas y el lint (juzgados por el código de salida) y
  `rb risk`.
- Cuando termina lo que pediste, un verifier y un auditor ciego revisan el lote completo una sola
  vez (más la revisión de seguridad si el diff la exige). Si solo cambia documentación, estilos o
  textos (nivel 1), no corre ningún agente: basta la CI en verde. Solo entonces te dice que está listo,
  con el PR.
- Si el cambio es nivel 3 (rutas sensibles, auth, pagos, CI, borrado), pide tu aprobación
  (esquema, arquitectura, costo, algo irreversible) o el lote pasa de 400 líneas o 12 archivos,
  sale del modo rápido: lo planea `/rb-build`. El merge-gate rechaza
  un PR de lote que creció por encima del límite.

En proyectos que ya tenían Rockbuilt, `rb doctor` avisa si a tu `CLAUDE.md` le falta la línea que
manda estos pedidos por un skill, y te la muestra para que la copies.

## Los tres niveles de revisión

Cada cambio recibe un nivel, calculado con código (`rb risk`) a partir del diff real. El planner
también declara uno, y gana el más alto. Un modelo puede subir el nivel, nunca bajarlo. El nivel
decide quién revisa; no decide si te preguntan.

| Nivel | Qué entra | Quién revisa |
|---|---|---|
| 1 | Documentación, estilos, textos, pruebas que solo agregan | Nadie: basta la CI en verde |
| 2 | Código normal | El verifier; el auditor ciego cuando cambia algo que ves, en cada bug y cada lote rápido, y en uno de cada cinco PRs por muestreo |
| 3 | `Sensitive paths`, auth, pagos, datos personales, borrado, esquema, CI y despliegue, archivos del harness, diffs grandes | Verifier, auditor ciego y revisión de seguridad |

Todos se fusionan solos cuando pasan sus revisiones y la CI. Si prefieres revisar todo como antes,
pon `Autonomy: supervised` en `AGENTS.md`: cada PR espera por ti.

Dos líneas del encabezado de `AGENTS.md` cambian esta tabla:

- `Profile:` (kickoff y adopt te recomiendan uno). `full` es la tabla. `minimal` fusiona los
  niveles 1 y 2 con la CI en verde y solo revisa el nivel 3 (verifier y seguridad): sirve para una
  herramienta que solo usas tú. `none` es sin harness, para algo que nunca llegará a usuarios
  reales (una prueba, una demo); si después sale a producción, corre `/rb-adopt`.
- `Feature review: on`: las tareas de nivel 2 de un spec se fusionan en `rb/feature-<NN-slug>` con
  el verifier, y el auditor ciego y la revisión de seguridad miran la funcionalidad completa una
  sola vez, en su PR a `main`. Las de nivel 3 nunca pasan por esa rama, y el gate rechaza la rama
  si tiene commits que él no fusionó.

En la sección `## Autonomy` de `AGENTS.md`, junto a `Sensitive paths:`, `Tier A paths:` y
`Paid services:`, va una línea opcional desde 1.8.0:

```
Orchestrator-only commands: npm run db:aplicar, node scripts/db-aplicar.mjs
```

Son prefijos de comandos, separados por comas, que solo puede correr la sesión principal (por
ejemplo el que aplica migraciones a producción). El guard se los niega a cualquier subagente
(implementador, verifier, auditor, el que sea), aunque venga encadenado, dentro de `bash -c`, con
`FOO=1` adelante o con más argumentos (`-- --dry-run`). Una línea que solo lee y nombra el comando
(`grep -n db:aplicar package.json`) sigue permitida. `none`, o no poner la línea, significa
ninguno. Ningún subagente puede borrar la línea: `AGENTS.md` solo lo edita la sesión principal.

## Antes de salir con usuarios reales (`/rb-attack`)

El kickoff te pregunta cuándo llegan los usuarios reales (`Launch:` en `AGENTS.md`). Antes de esa
fecha, di "hackea la app antes de salir": `/rb-attack` ataca tu sistema en vivo una vez, como lo
haría alguien de afuera.

1. Te pide el alcance una sola vez: qué sistemas tuyos puede tocar (por ejemplo `app.tudominio.com`
   y tu proyecto de Supabase) y hasta cuándo. Queda con tus palabras en el issue de control. Nunca
   ataca a terceros ni un proveedor completo (Stripe, Vercel, la API del modelo).
2. Arma el modelo de amenaza con el brief y el código.
3. Corre diagnósticos de solo lectura contra producción (`## Security probes` en `AGENTS.md`):
   permisos por fila y por columna, quién puede ejecutar cada función, claves en n8n u otras
   herramientas, qué llega al navegador, y migraciones que están en el repo pero no en producción.
4. Intenta los ataques con cuentas de prueba que tú creas (A y B); nunca con datos de personas.
5. Abre un issue por hallazgo con severidad y el paso a paso para reproducirlo. Los críticos llevan
   `rb:launch-blocker` y salen primero en el estado y el resumen hasta que se arreglen con
   `/rb-fix`.
6. Deja el reporte en `docs/security/attack-<fecha>.md` en un PR que fusionas tú. Si el repo es
   público, el paso a paso de un hallazgo abierto no se publica: te llega a ti y queda fuera de
   GitHub hasta que se arregle.

Las sondas de solo lectura las apruebas junto con el alcance; si alguien las cambia después, no
corren hasta que las vuelvas a aprobar. Los pagos se prueban solo en el modo de prueba del
proveedor.

Después de esa vez, solo corre si se lo pides.

## Trabajo complejo

- **Exploración.** "Antes de la spec, explora una hora si X es viable": trabaja en
  `rb/explore-<slug>` con reloj (`rb explore`, 2 horas si no dices otra cosa), sin planner ni
  revisores. Ese código nunca se fusiona, ni aunque lo pidas; la conclusión queda en
  `docs/research/<slug>.md` y entra con el PR del spec.
- **Calibración.** Para lo que se mide con un puntaje (un prompt, un umbral, un peso): cada
  iteración corre el eval y se queda solo si mejora la mejor; para al llegar al tope de costo del
  plan o tras tres iteraciones sin mejora (`rb calibration`). La revisión normal corre una vez,
  sobre la versión que quedó. Subir el tope es una aprobación de costo.

## Cuándo te pregunta

Solo por una lista cerrada, y siempre sobre el plan, nunca sobre el merge:

- esquema y migraciones;
- arquitectura: un ADR, un spec nuevo, una decisión de diseño que el spec no resolvió;
- el modelo de auth (quién entra y qué puede hacer cada rol);
- costo: un servicio pago que no está en `Paid services` o que pasa su tope;
- algo irreversible: borrados grandes, datos de producción.

Una dependencia nueva de producción pasa un chequeo automático (licencia, si está deprecada, si
tiene mantenimiento) y solo te llega si falla; las de desarrollo y pruebas son libres, y las que
están en el diseño aprobado ya cuentan como aprobadas. Lo demás toma el default seguro y te lo
reporta. Las pruebas usan mocks para los servicios pagos.

**Cómo apruebas.** Escribes "aprobado" en el issue de la tarea, después del plan (sirve desde el
celular). Con eso el merge sale solo cuando pasen las revisiones y la CI. Si el plan cambia, te
lo vuelve a pedir. Nadie más puede escribir esa aprobación por ti: ni una etiqueta ni una bandera
del agente la reemplazan.

**No pregunta lo obvio.** "¿Lo subo?", "¿sigo?" o "¿abro el PR?" tienen respuesta por defecto: lo
hace y te dice qué hizo. Los seguimientos que abren las revisiones quedan con `rb:unplanned`,
fuera de la cola, hasta que les pongas `rb:task`; `rb:parked` los guarda para después.

**Un solo mensaje.** La corrida no se detiene a preguntar: aparta lo que necesita tu decisión
(`rb:approval-pending`, `rb:needs-human`, `rb:needs-local`), sigue con otro trabajo y al final te
manda un mensaje con todo lo pendiente (`rb state`).

**Delegar.** Si vas a estar fuera, dilo en una sesión: "delego todo hasta el viernes", "full auto
del milestone MVP", "full auto #12 #15". `/rb-delegate` guarda tus palabras en el issue de
control, por 14 días si no dices fecha, y sin costos ni cosas irreversibles salvo que las nombres.
Un "full auto" vale solo para esa corrida, nunca para la rutina nocturna. Cada merge que cubre dice
"fusionado por delegación" y el resumen la muestra arriba mientras esté vigente. "Revoca la
delegación" la termina.

## El spec sin huecos

Cada requisito trae un bloque **Decisiones** con seis líneas: números (topes, umbrales,
reintentos), tiempos, qué pasa si (fallas, cancelaciones, duplicados), quién puede, datos
(retención, borrado, a quién se mandan) y definiciones. El spec te las pregunta todas de una vez,
numeradas y con un default propuesto: respondes "acepto todo salvo 3 y 7". `rb spec check` no deja
aprobar un spec con huecos. Si en la construcción aparece algo que el spec no dijo, se toma el
default seguro y te llega en el resumen bajo "Defaults tomados"; solo te pregunta lo de la lista
cerrada.

## Dónde apruebas

1. El brief (kickoff).
2. Los requisitos y luego el diseño de cada funcionalidad (spec).
3. Los planes de la lista cerrada, cuando llegan. Antes de que te lleguen, el revisor de
   seguridad lee el plan y coteja cada decisión con los requisitos (también en planes con datos
   personales); `rb` no deja escalar un plan sin esa lectura.
4. Los PRs del harness (kickoff, adopt, spec, revert, actualizaciones).

Las tareas que salen de un spec aprobado no piden una segunda aprobación.

## El ciclo y el issue de control

`/rb-cycle` hace una pasada completa sin esperar a nadie: revisa el interruptor de parada, toma
el candado, sincroniza, verifica la rama principal, construye hasta 6 tareas, fusiona en fila lo
que pasa el merge gate y deja un resumen. Es lo que corre la rutina nocturna; cómo crearla está
en [CLOUD.md](CLOUD.md).

Todo queda en GitHub, en el issue **Rockbuilt control**:

- Un comentario por corrida con lo fusionado (cada PR con su comando para revertir), lo que
  espera por ti, las preguntas abiertas, las fallas y lo que sigue.
- Los planes que esperan tu aprobación quedan con `rb:approval-pending`: escribes "aprobado" en el
  issue. Las preguntas quedan con `rb:needs-human`: respondes con un comentario y quitas la
  etiqueta.
- Lo que necesita tu computador (un navegador, credenciales locales) queda con `rb:needs-local`
  y los comandos exactos.

**Si trabajas en una sesión mientras corre la rutina.** Cuando empiezas una tarea con `/rb-build`
o `/rb-fix`, la sesión la marca con `rb claim`: pone `rb:in-progress` y deja un comentario con la
hora. La rutina nocturna no toca una tarea con actividad en las últimas 3 horas, así que las dos no
construyen lo mismo. Si dejas una tarea a medias más de 3 horas, la rutina puede retomarla. Si
retomas tu propia tarea en una sesión nueva, Claude te pide confirmar antes de quitarle el claim a
la anterior (`rb claim --take`).

**Al actualizar desde 0.9.** El merge gate ahora exige que cada veredicto esté publicado en el
issue de la tarea. Un PR revisado con 0.9 que siga abierto queda con el motivo `verdicts`;
`/rb-merge` te ofrece publicar el informe del revisor o repetir la revisión.

## Cómo parar todo

Pon la etiqueta `rb:stop` en cualquier issue abierto, también desde el celular. Rockbuilt se
detiene antes de la siguiente tarea y antes de cada merge. Para seguir, quita la etiqueta.

Para frenar **un solo PR** sin parar lo demás, ponle la etiqueta `rb:hold`. El merge gate no lo
fusiona mientras la tenga; quítala cuando quieras que siga. Un comentario en el PR no lo frena.

## El merge

El CI corre con la versión de Node que fije el proyecto en `.nvmrc` o `.node-version` (si no hay
ninguno, Node 22), la misma que usas en tu computador.

No todos los PRs corren lo mismo (desde 1.6.0):

- **Solo documentación** (`docs/`, README, CHANGELOG, y el registro: tasks.md, progress.md,
  LESSONS.md): solo el escaneo de secretos.
- **Tarea hacia una rama de funcionalidad** (`Feature review: on`): Setup y Verification, sin E2E.
  El E2E corre una vez, en el PR de la funcionalidad hacia `main`.
- **Todo lo demás:** el pipeline completo, con E2E si el proyecto lo tiene.

El alcance lo calculan el CI y el merge gate cada uno por su lado, con las reglas de la base del PR,
así que un PR no puede saltarse sus propias pruebas. Si prefieres que todo corra siempre, pon
`CI scope: full` en el encabezado de `AGENTS.md`. Después de un merge, `main` no vuelve a correr el
CI (el gate solo fusiona lo que ya pasó); si quieres una corrida completa, Actions, rockbuilt-ci,
Run workflow.

### Dónde corren las verificaciones (`CI:`)

Al arrancar un proyecto (`/rb-kickoff`), al adoptarlo (`/rb-adopt`) y al actualizar uno que no lo
tiene, Rockbuilt te pregunta dónde corren las verificaciones y guarda tu respuesta como `CI:` en el
encabezado de `AGENTS.md`:

- **`actions`** (por defecto): GitHub Actions, en los runners de GitHub. Gratis en un repo público;
  en uno privado gasta minutos de Actions.
- **`local`**: el merge gate corre él mismo Setup, Verification y E2E (si el alcance lo pide) sobre
  el commit exacto del PR, en una copia limpia, justo antes de fusionar, más el escaneo de
  secretos de cada commit. Deja el resultado en el PR y como estado `rockbuilt-local-ci`. No gasta
  minutos y funciona con tu computador apagado cuando corre en una sesión en la nube o una rutina.
  Como las verificaciones corren donde corre el agente, los PRs de nivel 3 esperan tu merge. Si
  fusionas a mano, corre antes `node tools/rockbuilt/rb.mjs ci-local <pr>`.
- **`runner`**: GitHub Actions en un runner propio (Railway o un servidor con Docker), con las
  mismas verificaciones y sin minutos: [RUNNER.md](RUNNER.md).

Para cambiarlo después: `node tools/rockbuilt/rb.mjs vendor --ci <modo>`. `rb doctor` dice cuál se
está usando.

Solo hay un camino para fusionar: `rb merge-gate`. Fusiona si el nivel de la etiqueta no es menor al del diff
real (con las reglas de `AGENTS.md` leídas desde la base del PR), la CI (`rockbuilt-ci`, y
`rockbuilt-e2e` si el proyecto tiene pruebas E2E) está en verde, las revisiones que pide el nivel
aprobaron el último commit, el plan tiene tu aprobación o una delegación vigente cuando la
necesita, no hay interruptor de parada y la corrida tiene el candado.
Cuando hay dos o más PRs listos, pasan por una **cola de merges**: el harness los apila sobre
`main` uno tras otro y sube cada paso a su propia rama (`rb/queue-...`), así el CI prueba todos los
pasos al mismo tiempo, y después cada PR se fusiona en orden sin actualizarse. El gate solo lo
acepta si la fusión de prueba que calcula GitHub tiene exactamente el contenido que probó el CI, y
lo vuelve a revisar después del merge (si no coincide, se revierte de inmediato). Si algo rompe
esa cadena (otro merge entró antes, un PR cambió, un paso falló en CI), vuelve al camino de uno por
uno. Un PR apilado sobre otro de la cola no entra a la cola.

Fuera de la cola, los PRs se fusionan uno por uno. Si después de un merge lo único nuevo en `main` es el registro
(estados en tasks.md, progreso, lecciones), el siguiente PR se fusiona tal como está, sin otra
vuelta de CI. Si `main` trajo código, el PR se actualiza y el CI corre de nuevo.

Después de esa actualización no siempre se repite toda la revisión. Si los archivos de la tarea
quedaron iguales (solo entró lo nuevo de `main`), el merge gate lo comprueba solo y conserva los
veredictos del verificador, del auditor y de seguridad, sin despachar ningún agente ni editar el
PR; solo vuelve a correr el CI. Lo mismo pasa cuando una devolución solo cambió
archivos de prueba: la app que vio el auditor no cambió, así que su resultado se conserva. El gate
no le cree al verificador: compara él mismo el contenido en GitHub antes de aceptar la revisión
anterior. Si cambió cualquier archivo de la app, la revisión completa se repite. Una corrección
después de abierto el PR entra como un commit más encima (el merge los junta en uno), nunca como
un PR nuevo.

En local, los agentes corren solo las pruebas E2E que la tarea tocó; la suite completa la corre
el CI. Una prueba que falla y pasa al repetirla queda registrada como posible inestable
(`rb flaky list`) para la retro, nunca se salta.

**Cuándo corre la revisión de seguridad.** La decide el diff, no el criterio del planner:
`rb risk` la pide cuando el cambio toca rutas de auth, pagos o esquema, dependencias, hosts
nuevos, variables con forma de secreto, o agrega código que recibe datos de una petición, lanza
procesos, escribe o borra archivos, arma consultas SQL a mano, inserta HTML o maneja contraseñas y
tokens. Una función pura o un parser de flags no la necesitan. El planner puede pedirla de más,
nunca quitarla, y el merge gate no fusiona sin ella cuando `rb risk` la pide.

**Protecciones probadas.** El plan lista cada protección (saltar symlinks, rechazar una ruta de
secretos, validar una copia) con la prueba que falla si se borra. El implementador borra cada una
para comprobarlo y el verificador también.

**Secretos antes del push.** El CI corre gitleaks sobre cada commit del PR, no solo el último, así
que una clave de prueba escrita literal obliga a rehacer el PR. Desde 1.6.1 corre el binario de
gitleaks verificado por su hash, así que funciona igual en repos de una organización, sin licencia. `rb secrets` revisa los commits
que aún no se subieron, y el guard bloquea el `git push` si encuentra algo con forma de secreto.
Al revisarlos no ejecuta nada que defina el repositorio (filtros de diff, herramientas externas), y
solo revisa tu proyecto y sus worktrees. Además el guard exige nombrar la rama al hacer push: un
refspec con comodín (`refs/heads/*`) podría tocar `main` sin nombrarla.
Las claves de prueba se arman por partes en tiempo de ejecución.

Los PRs del harness (kickoff, spec, revert, actualizaciones) los fusionas tú en GitHub, o le dices
a Claude "haz merge del PR 12". Cada
merge deja en el PR el comando para revertirlo.

En un repo privado con el plan gratuito de GitHub no se puede activar la protección de ramas, así
que las reglas las aplica `rb merge-gate`. Con GitHub Pro (USD 4 al mes, decisión tuya) o un repo
público, `rb protect` hace que GitHub mismo exija la CI: el check `rockbuilt-ci` (y `rockbuilt-e2e`
cuando el proyecto tiene E2E), sin exigir que el PR esté al día con main, porque esa regla
bloquearía la cola de merges; el gate ya revisa el árbol que se va a fusionar.

Si el repo es público, `/rb-kickoff` y `/rb-adopt` la activan, porque no cuesta nada. Si es
privado, te preguntan. Mientras siga apagada, cada digest termina recordándotelo: un merge que
haces en la interfaz de GitHub se salta el gate, y así entraron dos PRs con la CI en rojo en un
proyecto real. Si decides no pagar GitHub Pro, escribe en el encabezado de `AGENTS.md`
`Branch protection: declined (<fecha>, <motivo>)` y el aviso desaparece.

## Después del merge

- **Deploy check.** Si tu hosting despliega `main` en cada merge (Railway, Vercel, Fly), agrega a
  `AGENTS.md` una sección `## Deploy check` con un script de npm que salga en 0 cuando el commit
  fusionado ya está en producción, por ejemplo una ruta que devuelve la versión. Después de cada
  merge el harness lo corre. Si falla, abre un issue `rb:bug` y te lo pone primero en el resumen.
- **El esqueleto en tu entorno real.** Si el proyecto corre donde la CI no llega (tu servidor, un
  cliente que se conecta), el kickoff crea un issue `rb:needs-local` para que lo pruebes una vez de
  verdad. Mientras siga abierto, el ciclo no construye funcionalidades.
- **progress.md al día.** `rb doctor` avisa cuando hay PRs fusionados que progress.md no registra
  (después de 48 horas) o cuando pasa de 300 líneas, y `/rb-status` te ofrece actualizarlo.
- **Seed.** La sección `## Seed` de `AGENTS.md` carga datos de prueba y un usuario de prueba para que
  el auditor revise la app en el navegador sin armar todo cada vez.

## Playwright (pruebas en el navegador)

En proyectos web, Playwright viene desde el issue del esqueleto. La instalación deja la
configuración, una prueba de humo y el servidor MCP de Playwright en `.mcp.json`, que le permite
a Claude abrir y recorrer tu app en un navegador real.

Después de que el esqueleto instale las dependencias:
1. Reinicia Claude Code (los MCP solo cargan al arrancar).
2. Aprueba el servidor `playwright` cuando lo pregunte.
3. Escribe `/mcp` y confirma que aparece conectado.

Cada tarea que toque pantallas corre las pruebas E2E antes de abrir el PR. En la nube, si el
navegador no arranca, primero intenta con el Chromium que ya trae la nube
(`node tools/rockbuilt/rb.mjs browser` imprime su ruta y la corrida la pasa como
`PW_CHROMIUM_PATH`; la configuración que escribe el harness lo lee).
Si tampoco arranca, la tarea queda con `rb:needs-local` y los comandos para correrlas en tu
computador.

**Pantallas en el celular.** Una tarea sobre el diseño de una pantalla (encabezado, menú, diálogo,
"en el celular") se revisa en varios tamaños, no en uno: 320x568, 360x740 y 390x844 vertical, uno
horizontal (740x360) y el texto al 125 %. Antes del plan, un agente mide la pantalla actual y el
plan elige el diseño con esos números. Para cambiar los tamaños, agrega en la cabecera de
`AGENTS.md` una línea como `Viewports: 320x568, 390x844, 1280x800`.

**Cuando la suite crece.** El CI le da 30 minutos a cada corrida de E2E. Si tu suite pasa de unos
15 minutos, agrega en la cabecera de `AGENTS.md` la línea `E2E shards: 2` (o 3, hasta 8). El CI la
parte en ese número de trabajos en paralelo, cada uno con su propio límite de 30 minutos, y el
check `rockbuilt-e2e` sale en verde solo si todos pasan. En un repo público no cuesta nada; en uno
privado gasta más minutos de Actions, porque cada parte repite la instalación.

## Cursor y Codex

Si usas Cursor, elige `cursor` al instalar. Cursor lee `AGENTS.md`, los skills y los agentes del
mismo lugar que Claude Code, y el mismo guard bloquea lo peligroso. Codex también está
disponible, pero es experimental: no se ha probado en proyectos reales.

## Paralelo

Si hay varias tareas que tocan archivos distintos y ninguna toca la base de datos, las
dependencias o la configuración, Rockbuilt las corre al tiempo en copias separadas del repo
(worktrees), máximo 3. Para apagarlo, pon `Parallel: off` en `AGENTS.md` o di "una por una".

Ten en cuenta que 3 agentes en paralelo consumen el límite del plan 3 veces más rápido.

## Tiempos

Cada tarea registra cuánto tardó en cada fase: planear, implementar, verificar, auditar,
seguridad, devoluciones, espera del CI y merge. La línea de tiempos de cada PR se va completando
aunque el merge pase en otra corrida, la tabla queda al final de `docs/progress.md` y el resumen
nocturno trae una tabla por fase. Ese es el tiempo de la máquina, no el tuyo.

El auditor tiene un presupuesto de unos 5 minutos por criterio (25 en total). Cuando vuelve a
auditar después de una devolución, revisa lo que falló y lo que el cambio puede afectar, no todo.
Su veredicto queda como comentario en el issue de la tarea, así que eso funciona aunque la
re-auditoría pase en otra sesión.
Si el verificador encuentra un error que solo está en el reporte (una cifra mal contada), lo
anota para corregir el PR y no devuelve la tarea.

## Calidad

El resumen nocturno trae una línea de calidad de los últimos 7 días, y `/rb-retro` la usa para el
periodo que revise. Sale de `node tools/rockbuilt/rb.mjs quality --since <fecha>`:

- **Devoluciones por revisor.** Cada veredicto (verificador, auditor, seguridad), apruebe o
  devuelva, queda como comentario en el issue de la tarea, y el merge gate no fusiona un PR cuyo
  veredicto no esté ahí; por eso los números salen completos también cuando trabajas en una
  sesión y no solo en la rutina. Si el auditor devuelve, encontró algo que el verificador dejó
  pasar; si devuelve el CI, algo que pasó todos los chequeos locales.
- **Minutos por tarea**, de las horas de esos comentarios: hasta el plan, del plan a la primera
  revisión, la revisión, y del PR al merge.
- **Reverts** del periodo.
- **Bugs que vienen de PRs fusionados.** Cuando `/rb-fix` encuentra que la causa está en código
  de un PR del harness, lo anota en el issue (`Introduced by #<pr>`).

Si los tiempos mejoran pero esos números suben, el harness está ganando velocidad a costa de la
calidad, y eso es un hallazgo para la retro.

Al cerrar una funcionalidad, `/rb-verify` termina con el **chequeo del objetivo**. Un auditor que
no vio las tareas ni el código lee el objetivo del brief y usa la funcionalidad como lo haría ese
usuario. Si no cumple lo prometido y los requisitos sí lo pedían, se vuelve una tarea; si los
requisitos no lo cubrían, te llega como pregunta, porque cambiar el spec es decisión tuya.

**Tiempos aunque nadie llame a `rb timing`.** `rb claim`, la creación del PR y el merge dejan
marcas de tiempo solos, así que la retro siempre tiene minutos por tarea. `rb timing report`
avisa cuando un PR fusionado no tiene ninguno.

**Tamaño de las tareas.** `rb tasks` rechaza tareas con más de 8 archivos o más de 4 criterios, y
una de tamaño L sin la razón por la que no se puede partir. Una tarea que nadie puede revisar
completa termina con una revisión superficial. También hay un mínimo: si dos tareas S tocan la misma carpeta y
caben juntas en una, `rb tasks` pide unirlas (o anotar por qué van separadas con
`Size: S (<razón>)`), porque cada tarea paga planner, verificador, auditor y una corrida de CI.

Las notas de progreso y las lecciones van en un solo PR de registro por día
(`rb/bookkeeping-<fecha>`). La corrida lo sube después de cada tarea, así que si la sesión se cae
no se pierde nada; las corridas siguientes lo actualizan y la próxima lo fusiona sola.

## Tus horas (para costear y para el ROI)

Di "reporte de horas" (o "cuántas horas llevo en este proyecto", con un periodo si quieres) y
sale una tabla por proyecto, por feature y por tarea con:

- **Tus horas.** Se estiman por atención: cada mensaje que le escribes a Claude en ese repo y
  cada comentario tuyo en sus issues y PRs dejan una marca con la hora. Las marcas a menos de 10
  minutos se unen en un bloque, y el bloque termina 5 minutos después de la última. Si en el mismo
  rato tocaste dos o tres proyectos, ese tiempo se reparte entre ellos, así que dos horas saltando
  entre tres proyectos suman dos horas y no seis.
- **Minutos del agente** por tarea.
- **Línea base:** la tuya por feature (te la pregunto cuando apruebas los requisitos: cuántas
  horas te tomaría sin agentes) y la del planner por tarea, una al lado de la otra.

Lo que no deja marca (una llamada con el cliente, una sesión en el tablero) lo agregas diciendo,
por ejemplo, "anota 45 minutos de llamada con el cliente en la feature 02". La tarifa por hora
nunca va en el repo: pide el CSV y haz la cuenta en tu hoja de cálculo.

Las marcas viven en el issue `Rockbuilt hours` de cada repo (un comentario por sesión). Nunca se
guarda el texto de tus mensajes, solo la hora y la rama. La rutina nocturna no cuenta como tiempo
tuyo porque su prompt lleva la etiqueta `[rockbuilt:unattended]`; cualquier otra rutina que crees
debe llevarla también.

**Repos de clientes o públicos.** Quien vea el repo ve ese issue (horas y nombres de rama), y
quien lo siga recibe un aviso por cada sesión nueva. En un repo de cliente pon `Hours: local` en
la cabecera de `AGENTS.md`: las marcas y lo que anotes a mano quedan solo en tu computador (en la
nube se pierden al cerrar la sesión). En un repo público eso pasa solo, salvo que pongas
`Hours: github`. `Hours: off` lo apaga. Solo cuentan tus comentarios: si otra persona usa
Rockbuilt en el mismo repo, sus horas no se suman a las tuyas.

Para que el reparto entre proyectos funcione, el reporte tiene que ver todos tus proyectos a la
vez. Desde tu computador los encuentra solo. En una sesión en la nube solo ve los repos que le
agregaste a esa sesión: agrégalos todos o pídelo desde tu computador.

Antes de cotizar con estas cifras, calibra: lleva tus horas a mano una semana y compara.

## Archivos que verás en tu proyecto

| Archivo | Para qué |
|---|---|
| `AGENTS.md` | Las reglas del proyecto: objetivo, stack, convenciones, comandos de verificación y autonomía |
| `CLAUDE.md` | Importa `AGENTS.md` y agrega notas solo para Claude |
| `tools/rockbuilt/` | El CLI `rb`, el guard y la plantilla `AGENTS.template.md` de donde una actualización copia texto nuevo del contrato; no se edita a mano, se actualiza con `/rockbuilt:install` |
| `.claude/skills/rb-*`, `.claude/agents/rb-*` | Los comandos y los agentes de Rockbuilt |
| `docs/progress.md` | Dónde quedamos y qué sigue, más la tabla de tiempos |
| `docs/specs/NN-nombre/` | Requisitos, diseño, tareas y reportes de cada funcionalidad |
| `docs/adr/` | Decisiones de arquitectura con su porqué |
| `docs/research/` | Conclusiones de exploraciones y benchmarks, que alimentan los specs |
| `docs/security/` | Reportes de `/rb-attack` y las sondas de solo lectura que aprobaste |
| `docs/rockbuilt/known-failures.json` | Fallas conocidas aceptadas; la lista solo puede bajar |
| `.claude/LESSONS.md` | Errores que no se deben repetir |
| `.claude/settings.json` | Permisos y el guard: qué corre sin preguntar y qué está prohibido |
| `.github/workflows/rockbuilt-ci.yml` | La CI que exige el merge gate, con escaneo de secretos |

## Qué cuesta

- Rockbuilt y las rutinas usan tu plan de Claude, sin cobro aparte.
- GitHub Actions en repos privados del plan Free: 2.000 minutos gratis al mes. Si se acaban,
  Actions se detiene y no hay cobro, salvo que hayas puesto un límite de gasto y un medio de
  pago. Si la cuota no alcanza, cambia a `CI: local` (sin minutos) o a un runner propio
  ([RUNNER.md](RUNNER.md)).
- Cualquier gasto nuevo te lo pregunta primero, con un estimado.

## Problemas comunes

- **No aparecen los comandos `/rb-*`.** El harness no está instalado en ese repo, o la sesión
  arrancó antes de instalarlo. Corre `/rockbuilt:install` y abre una sesión nueva.
- **En Windows no encuentra Bash.** Instala Git for Windows o define `CLAUDE_CODE_GIT_BASH_PATH`.
- **Rutas demasiado largas en Windows.** `rb worktree add` activa `core.longpaths`. Si el error
  aparece en otro lado: `git config --global core.longpaths true`.
- **Un E2E falla de repente.** Revisa primero si venció una credencial en `.env.local`.
- **Nada se fusionó anoche.** Lee el resumen en el issue de control: casi siempre falta CI en
  verde, un plan espera tu "aprobado" o hay un `rb:stop` puesto.
- **El diagnóstico general.** Pídele a Claude que corra `node tools/rockbuilt/rb.mjs doctor`.

## Mejorar el harness

Cómo se detecta qué sirve y qué no, y cómo se hacen los cambios: [MEJORAR.md](MEJORAR.md).
