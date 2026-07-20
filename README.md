# Worker Headless Clientify (separado de la extension)

Este proyecto corre en una carpeta aparte y NO modifica la extension existente.

## Que hace esta version

- Se conecta a Dolphin por API local (`localhost:3001`) en modo headless.
- Entra a `team-inbox` de Clientify.
- Recorre los primeros chats con emoji `🕐`.
- Abre chat, sube mensajes al tope y extrae:
  - panel detectado
  - URLs de Meta (`fb.me` / `instagram.com/p/`)
  - bandera de caida (`Business Account locked`)
  - bandera de mensaje de carga
- Guarda resultados por ciclo en un JSON local.

## Estructura

- `src/index.js`: arranque del worker y ciclo de scraping.
- `src/dolphinClient.js`: start/stop del perfil Dolphin via API.
- `src/scraper.js`: logica de extraccion por ciclo.
- `src/apiClient.js`: manejo de URL pendientes y mapeos.
- `src/tagger.js`: escritura en observaciones.
- `src/nomenclatura.js`: construye nomenclaturas.
- `src/logger.js`: logs simples.
- `ecosystem.config.cjs`: config para PM2.
- `.env.example`: variables configurables.

## Requisitos

- Node.js 18+
- Dolphin instalado y logueado
- Perfil Dolphin ya creado para Clientify

## Instalacion local

```bash
cd worker-headless
npm install
```

## Configuracion

1. Copia `.env.example` a `.env`.
2. Completa `DOLPHIN_PROFILE_ID`.
3. Deja `WORKER_MODE=dolphin`.

Ejemplo minimo:

```env
WORKER_MODE=dolphin
DOLPHIN_API_URL=http://localhost:3001
DOLPHIN_PROFILE_ID=TU_PROFILE_ID
DOLPHIN_HEADLESS=1
CRM_URL=https://new.clientify.com/team-inbox/
POLL_INTERVAL_MS=30000
MAX_CHATS_PER_CYCLE=25
OUTPUT_FILE=./data/latest-cycle.json
VERBOSE=1
```

## Ejecucion manual

```bash
npm run start
```

Salida esperada:

- logs en consola
- archivo JSON en `data/latest-cycle.json`

## Ejecutar front y monitorear desde consola

### 1) Levantar el front

```bash
npm run front
```

Luego abrí en el navegador:

```text
http://127.0.0.1:5180/
```

### 2) Levantar el worker en modo monitor

En una segunda terminal:

```bash
npm run monitor
```

Esto arranca el worker con el scope `todos` activo y en modo continuo para ver los logs en tiempo real.

Si querés probar otros scopes:

```bash
npm run monitor:cerrados
npm run monitor:usuarios
```

## Ejecucion 24/7 con PM2 (en tu PC o VPS)

Instalar PM2 una vez:

```bash
npm install -g pm2
```

Levantar proceso:

```bash
pm2 start ecosystem.config.cjs
```

Ver estado y logs:

```bash
pm2 status
pm2 logs clientify-headless-worker
```

Detener:

```bash
pm2 stop clientify-headless-worker
```

## Notas importantes

- Si `WORKER_MODE=dolphin`, Dolphin debe estar abierto y logueado para exponer la API local.
- Esta primera version prioriza extraccion robusta y salida a archivo.
- El siguiente paso es conectar estos datos con tus endpoints actuales (paneles/mapeos/alertas) sin tocar la extension.
