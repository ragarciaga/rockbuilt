# Runner propio para la CI

Por defecto, la CI de Rockbuilt (`rockbuilt-ci`) corre en los runners de GitHub Actions. En un
repo público eso es gratis. En un repo privado gasta los minutos de Actions de la cuenta o de la
organización (GitHub incluye unos 2.000 al mes y cobra el exceso).

Si prefieres no gastar esos minutos, puedes correr la CI en un runner propio: un contenedor en
Railway o en un servidor con Docker. Las verificaciones son las mismas y el gate no cambia: los
checks del runner propio también los crea la app `github-actions`, que es lo único que acepta
`rb merge-gate`.

Esta guía es opcional. Si no haces nada, todo sigue en los runners de GitHub. Hay una tercera
opción sin servidor: `CI: local`, donde el merge gate corre las verificaciones en la misma sesión
que fusiona ([GUIA.md](GUIA.md#dónde-corren-las-verificaciones-ci)). Con un runner propio pon
`CI: runner` en el encabezado de `AGENTS.md` (`rb vendor --ci runner`), para que `rb doctor` te
avise si falta la variable.

## Cuándo conviene

- El repo es privado y la CI se come la cuota de Actions (por ejemplo, un proyecto con muchos PRs
  por noche).
- Ya tienes Railway o un servidor con Docker y alguien que lo mantenga.

No conviene en un repo público: ahí Actions es gratis, y el workflow ignora el runner propio de
todos modos (ver Seguridad).

## Seguridad

Un runner ejecuta el código de cada PR. Por eso:

1. **Solo repos privados.** El workflow usa el runner propio solo si el repo es privado y el PR
   no viene de un fork. Un repo público o un PR de un fork corre siempre en GitHub. `rb doctor`
   avisa si la variable está puesta en un repo público.
2. **Una máquina o un servicio solo para esto.** Nunca en el servidor de n8n, de una base de datos
   o de cualquier cosa con credenciales: el código de un PR podría leerlas.
3. **Efímero.** Cada contenedor toma un solo job y termina; la plataforma arranca uno limpio.
4. **Sin el socket de Docker.** Montar `/var/run/docker.sock` le da el servidor completo a un job.
5. **El token no llega al job.** El contenedor usa el token solo para registrarse y lo borra del
   entorno antes de correr el job.
6. **Sin sudo.** El usuario del runner no tiene sudo; las librerías de Chromium vienen en la imagen.

## Qué necesitas

- La carpeta [`runner/`](../runner) de este repo: `Dockerfile`, `entrypoint.sh` y
  `docker-compose.yml`.
- Un token fine-grained de GitHub, con acceso solo a lo necesario:
  - Para un repo: el repo, permiso **Administration: Read and write**.
  - Para toda una organización (todos sus repos privados): la organización, permiso
    **Self-hosted runners: Read and write**. Lo crea un administrador de la organización.
- Una etiqueta para el runner, por ejemplo `rb-runner`.

## Opción A: Railway

Recomendada si el equipo ya usa Railway: no hay sistema operativo que mantener, cada miembro del
proyecto ve los logs y se cobra por uso.

1. En Railway, nuevo servicio desde este repo de GitHub (o un fork), con **Root Directory**
   `runner`. Railway construye el `Dockerfile`.
2. Variables del servicio:
   - `GITHUB_REPO=owner/nombre` (un repo) o `GITHUB_ORG=organizacion` (todos los privados).
   - `GITHUB_TOKEN=<el token>` (como variable sellada).
   - `RUNNER_LABEL=rb-runner`.
3. **Restart policy: Always.** Cada job termina el contenedor y Railway arranca uno nuevo.
4. Recursos: 2 vCPU y 3 GB de RAM alcanzan para typecheck, pruebas, build y Playwright. Para dos
   jobs a la vez, sube las réplicas a 2.
5. Reconstruye el servicio una vez al mes (Redeploy): la imagen baja la última versión del runner
   al construirse, y GitHub deja de darle jobs a un runner muy atrasado.
6. **Pon un tope de gasto antes de activarlo.** En el workspace de Railway, Usage, Usage limits:
   un límite duro (por ejemplo 15 USD al mes) y un aviso por correo antes. Si se alcanza, Railway
   apaga el servicio; los jobs quedan en cola hasta que subas el límite o borres `RB_RUNS_ON`, y
   nada se fusiona sin CI verde. Sin tope, un runner que se reinicia en bucle cobra todo el mes.

Railway no permite contenedores privilegiados ni Docker dentro del contenedor. La CI de Rockbuilt
no los usa; si tu `## Setup` levanta servicios con `docker compose`, usa la opción B.

## Opción B: un servidor con Docker (Hetzner u otro)

1. Un servidor solo para el runner, x86 o ARM, con 4 GB de RAM (en Hetzner, el más pequeño que
   tenga 4 GB). No uses el servidor de n8n ni uno con otros servicios.
2. Copia la carpeta `runner/` al servidor y crea `.env` desde `.env.example` con los mismos
   valores de la opción A.
3. `docker compose up -d --build`. Para dos jobs a la vez: `docker compose up -d --scale rb-runner=2`.
4. Reconstruye una vez al mes: `docker compose build --pull && docker compose up -d`.
5. Mantén el sistema operativo al día (actualizaciones de seguridad) y el firewall solo con SSH.

## Activarlo en el repo

1. En GitHub, en el repo: Settings, Secrets and variables, Actions, pestaña **Variables**:
   `RB_RUNS_ON` = `rb-runner` (la misma etiqueta).
2. `node tools/rockbuilt/rb.mjs doctor`: la línea `CI runner` debe decir que hay un runner en línea
   con esa etiqueta.
3. Abre un PR o corre el workflow a mano (Actions, rockbuilt-ci, Run workflow) y revisa en el job
   que el runner sea el tuyo.

## Si el runner se cae

Los jobs quedan en cola y nada se fusiona solo. `rb doctor` lo marca como advertencia. Dos salidas:

- Arrancar el runner otra vez (Railway: Restart; servidor: `docker compose up -d`).
- Volver a GitHub mientras tanto: borra la variable `RB_RUNS_ON`. El siguiente run usa
  `ubuntu-latest` sin tocar código.

Si quieres enterarte antes, una alerta que consulte cada 15 minutos
`GET /repos/<owner>/<repo>/actions/runners` y avise cuando ninguno esté `online` (n8n, por
ejemplo) sirve.

## Qué cuesta

- **Railway:** se cobra por uso (CPU y RAM por segundo). Un runner en espera casi no consume;
  pagas sobre todo los minutos de jobs. Revisa la página de precios de Railway antes de decidir.
- **Servidor:** precio fijo al mes, más el tiempo de mantenerlo.
- **GitHub:** a hoy, los minutos de un runner propio no se cobran. GitHub anunció en diciembre de
  2025 un cargo por minuto para runners propios y lo aplazó; revisa la página de facturación de
  GitHub Actions antes de decidir.

## Qué no cambia

- `rb merge-gate` exige lo mismo: `rockbuilt-ci` en verde y, cuando el PR lo necesita,
  `rockbuilt-e2e`, ambos de la app `github-actions`.
- El alcance de la CI (docs, rápido o completo, DESIGN 35) es igual en los dos tipos de runner.
