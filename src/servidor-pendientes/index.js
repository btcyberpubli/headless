const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { URL } = require('url');
const logger = require('../utiles/logger');
const {
  leerPendientes,
  marcarCompletada,
  guardarMapeoLocal,
  leerMapeosLocales
} = require('../clientes/apiClient');

// (rest of pendingServer.js content follows identical to original)

const DEFAULT_RUNTIME_CONFIG = {
  execution: {
    mode: 'parallel',
    maxUsersPerPass: 5,
    maxConcurrencyPerProfile: 3
  },
  profiles: {
    todos: {
      enabled: true,
      profileId: '819393362',
      label: 'TODOS'
    },
    cerrados: {
      enabled: true,
      profileId: '822415401',
      label: 'CERRADOS'
    },
    usuarios: {
      enabled: true,
      profileId: '822415391',
      label: 'USUARIOS'
    }
  },
  users: [],
  updatedAt: null
};

const MODE_SCOPES = ['todos', 'cerrados', 'usuarios'];
const modeWorkers = new Map();
const modeLogs = new Map();
const sseClients = new Map();

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function appendModeLog(scope, message) {
  const normalized = normalizeScope(scope);
  if (!normalized) return;
  const logs = modeLogs.get(normalized) || [];
  const line = `${new Date().toISOString()} ${message}`;
  logs.push(line);
  if (logs.length > 40) {
    logs.splice(0, logs.length - 40);
  }
  modeLogs.set(normalized, logs);
  // Emit to SSE clients if any
  const clients = sseClients.get(normalized) || new Set();
  for (const res of clients) {
    try {
      res.write(`data: ${line.replace(/\n/g, ' ')}\n\n`);
    } catch (e) {
      // ignore write errors; connection close handled elsewhere
    }
  }
}

function getRuntimeConfigFile(outputDir) {
  return path.join(outputDir, 'runtime-config.json');
}

function normalizeUserList(inputUsers) {
  if (!Array.isArray(inputUsers)) {
    return [];
  }

  const seen = new Set();
  const users = [];
  inputUsers.forEach((item) => {
    const name = typeof item === 'string'
      ? item.trim()
      : String(item?.name || '').trim();
    if (!name) {
      return;
    }

    const enabled = typeof item === 'string' ? true : item?.enabled !== false;
    const key = name.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    users.push({ name, enabled });
  });

  return users;
}

function sanitizeProfile(profile, fallback) {
  const profileIdRaw = String(profile?.profileId ?? fallback.profileId ?? '').trim();
  const onlyDigits = profileIdRaw.replace(/\D+/g, '');

  return {
    enabled: profile?.enabled !== undefined ? profile.enabled !== false : fallback.enabled !== false,
    profileId: onlyDigits,
    label: String(profile?.label || fallback.label || '').trim() || fallback.label
  };
}

function mergeRuntimeConfig(raw = {}) {
  const merged = {
    execution: {
      mode: raw.execution?.mode === 'sequential' ? 'sequential' : DEFAULT_RUNTIME_CONFIG.execution.mode,
      maxUsersPerPass: Number.isFinite(Number(raw.execution?.maxUsersPerPass))
        ? Math.max(1, Number.parseInt(raw.execution.maxUsersPerPass, 10))
        : DEFAULT_RUNTIME_CONFIG.execution.maxUsersPerPass,
      maxConcurrencyPerProfile: Number.isFinite(Number(raw.execution?.maxConcurrencyPerProfile))
        ? Math.max(1, Number.parseInt(raw.execution.maxConcurrencyPerProfile, 10))
        : DEFAULT_RUNTIME_CONFIG.execution.maxConcurrencyPerProfile
    },
    profiles: {
      todos: sanitizeProfile(raw.profiles?.todos || {}, DEFAULT_RUNTIME_CONFIG.profiles.todos),
      cerrados: sanitizeProfile(raw.profiles?.cerrados || {}, DEFAULT_RUNTIME_CONFIG.profiles.cerrados),
      usuarios: sanitizeProfile(raw.profiles?.usuarios || {}, DEFAULT_RUNTIME_CONFIG.profiles.usuarios)
    },
    users: normalizeUserList(raw.users),
    updatedAt: raw.updatedAt || null
  };

  return merged;
}

function loadRuntimeConfig(outputDir) {
  const filePath = getRuntimeConfigFile(outputDir);

  try {
    if (!fs.existsSync(filePath)) {
      return mergeRuntimeConfig(DEFAULT_RUNTIME_CONFIG);
    }

    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = raw ? JSON.parse(raw) : {};
    return mergeRuntimeConfig(parsed);
  } catch (error) {
    logger.warn('No se pudo leer runtime-config.json, usando valores por defecto', error.message);
    return mergeRuntimeConfig(DEFAULT_RUNTIME_CONFIG);
  }
}

function saveRuntimeConfig(outputDir, payload) {
  const filePath = getRuntimeConfigFile(outputDir);
  const previous = loadRuntimeConfig(outputDir);

  const next = mergeRuntimeConfig({
    ...previous,
    ...payload,
    execution: {
      ...previous.execution,
      ...(payload.execution || {})
    },
    profiles: {
      ...previous.profiles,
      ...(payload.profiles || {})
    },
    users: payload.users !== undefined ? payload.users : previous.users,
    updatedAt: new Date().toISOString()
  });

  ensureDir(outputDir);
  fs.writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function setScopeEnabled(outputDir, scope, enabled) {
  const runtimeConfig = loadRuntimeConfig(outputDir);
  if (!runtimeConfig.profiles?.[scope]) {
    runtimeConfig.profiles = runtimeConfig.profiles || {};
    runtimeConfig.profiles[scope] = {
      enabled: enabled !== false,
      profileId: '',
      label: scope.toUpperCase()
    };
  } else {
    runtimeConfig.profiles[scope].enabled = enabled !== false;
  }

  return saveRuntimeConfig(outputDir, { profiles: runtimeConfig.profiles });
}

async function stopDolphinProfileById(profileId) {
  const normalizedId = String(profileId || '').trim().replace(/\D+/g, '');
  if (!normalizedId) {
    return { ok: false, reason: 'id-vacio' };
  }

  const baseUrl = process.env.DOLPHIN_API_URL || 'http://localhost:3001';
  const url = `${baseUrl}/v1.0/browser_profiles/${normalizedId}/stop`;
  const token = String(process.env.DOLPHIN_API_TOKEN || process.env.DOLPHIN_TOKEN || '').trim();
  const headers = token
    ? { Authorization: `Bearer ${token}`, 'X-API-KEY': token }
    : undefined;

  try {
    const response = await fetch(url, { method: 'GET', headers });
    if (!response.ok) {
      return { ok: false, reason: `http-${response.status}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

async function stopDisabledProfiles(runtimeConfig) {
  const profiles = runtimeConfig?.profiles || {};
  const entries = Object.entries(profiles);
  const results = [];

  for (const [scope, profile] of entries) {
    const enabled = profile?.enabled !== false;
    const profileId = String(profile?.profileId || '').trim();
    if (enabled || !profileId) {
      continue;
    }

    const result = await stopDolphinProfileById(profileId);
    results.push({ scope, profileId, ...result });
  }

  return results;
}

function normalizeScope(scope) {
  const normalized = String(scope || '').trim().toLowerCase();
  return MODE_SCOPES.includes(normalized) ? normalized : null;
}

function getModeWorker(scope) {
  const entry = modeWorkers.get(scope);
  if (!entry) {
    return null;
  }

  if (entry.proc && entry.proc.exitCode === null && !entry.proc.killed) {
    return entry;
  }

  modeWorkers.delete(scope);
  return null;
}

function buildModeStatus(scope, outputDir) {
  const runtimeConfig = loadRuntimeConfig(outputDir);
  const profile = runtimeConfig.profiles?.[scope] || {};
  const current = getModeWorker(scope);

  return {
    scope,
    enabled: profile.enabled !== false,
    profileId: String(profile.profileId || ''),
    running: Boolean(current),
    pid: current?.proc?.pid || null,
    startedAt: current?.startedAt || null,
    lastExitCode: current?.lastExitCode ?? null,
    lastExitSignal: current?.lastExitSignal ?? null
  };
}

function getAllModeStatuses(outputDir) {
  return MODE_SCOPES.map((scope) => buildModeStatus(scope, outputDir));
}

async function startModeWorker(scope, outputDir) {
  const normalizedScope = normalizeScope(scope);
  if (!normalizedScope) {
    throw new Error('scope invalido');
  }

  setScopeEnabled(outputDir, normalizedScope, true);

  const existing = getModeWorker(normalizedScope);
  if (existing) {
    return { alreadyRunning: true, status: buildModeStatus(normalizedScope, outputDir) };
  }

  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      MANAGED_MODE_PROCESS: '1',
      SCRAPER_SCOPE: normalizedScope,
      FRONT_ENABLED: '0',
      RUN_ONCE: '0',
      OUTPUT_FILE: `./data/latest-cycle-${normalizedScope}.json`
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
    windowsHide: true
  });

  const entry = {
    scope: normalizedScope,
    proc: child,
    startedAt: new Date().toISOString(),
    lastExitCode: null,
    lastExitSignal: null
  };

  modeLogs.set(normalizedScope, []);
  appendModeLog(normalizedScope, `Proceso iniciado para scope ${normalizedScope}`);

  modeWorkers.set(normalizedScope, entry);

  child.stdout.on('data', (chunk) => {
    const text = String(chunk || '').trim();
    if (text) {
      logger.info(`[mode:${normalizedScope}] ${text}`);
      appendModeLog(normalizedScope, text);
    }
  });

  child.stderr.on('data', (chunk) => {
    const text = String(chunk || '').trim();
    if (text) {
      logger.warn(`[mode:${normalizedScope}] ${text}`);
      appendModeLog(normalizedScope, `ERR: ${text}`);
    }
  });

  child.on('exit', (code, signal) => {
    const current = modeWorkers.get(normalizedScope);
    if (current && current.proc === child) {
      current.lastExitCode = code;
      current.lastExitSignal = signal;
      modeWorkers.delete(normalizedScope);
    }
    appendModeLog(normalizedScope, `Proceso finalizado con exit=${code} signal=${signal}`);
    logger.info(`[mode:${normalizedScope}] proceso finalizado`, { code, signal });
  });

  await new Promise((resolve) => setTimeout(resolve, 700));
  return { alreadyRunning: false, status: buildModeStatus(normalizedScope, outputDir) };
}

async function stopModeWorker(scope, outputDir) {
  const normalizedScope = normalizeScope(scope);
  if (!normalizedScope) {
    throw new Error('scope invalido');
  }

  const existing = getModeWorker(normalizedScope);
  if (!existing) {
    const runtimeConfig = loadRuntimeConfig(outputDir);
    const profileId = runtimeConfig.profiles?.[normalizedScope]?.profileId;
    if (profileId) {
      await stopDolphinProfileById(profileId);
    }
    return { alreadyStopped: true, status: buildModeStatus(normalizedScope, outputDir) };
  }

  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve();
    };

    existing.proc.once('exit', done);
    try {
      existing.proc.kill('SIGTERM');
    } catch (_) {
      done();
      return;
    }

    setTimeout(() => {
      try {
        if (existing.proc.exitCode === null && !existing.proc.killed) {
          existing.proc.kill('SIGKILL');
        }
      } catch (_) {}
      done();
    }, 3500);
  });

  const runtimeConfig = loadRuntimeConfig(outputDir);
  const profileId = runtimeConfig.profiles?.[normalizedScope]?.profileId;
  if (profileId) {
    await stopDolphinProfileById(profileId);
  }

  return { alreadyStopped: false, status: buildModeStatus(normalizedScope, outputDir) };
}

async function stopAllModeWorkers(outputDir) {
  for (const scope of MODE_SCOPES) {
    try {
      await stopModeWorker(scope, outputDir);
    } catch (error) {
      logger.warn(`No se pudo detener mode worker ${scope}`, error.message);
    }
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error('Payload demasiado grande'));
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(payload));
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = ext === '.html'
    ? 'text/html; charset=utf-8'
    : ext === '.js'
      ? 'application/javascript; charset=utf-8'
      : ext === '.css'
        ? 'text/css; charset=utf-8'
        : 'text/plain; charset=utf-8';

  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    Pragma: 'no-cache',
    Expires: '0'
  });
  fs.createReadStream(filePath).pipe(res);
}

async function handleApi(req, res, parsedUrl, outputDir) {
  if (req.method === 'OPTIONS') {
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/pendientes') {
    const pendientes = leerPendientes(outputDir);
    sendJson(res, 200, { ok: true, pendientes });
    return true;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/mapeos-locales') {
    const mapeos = leerMapeosLocales(outputDir);
    sendJson(res, 200, { ok: true, mapeos });
    return true;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/runtime-config') {
    const runtimeConfig = loadRuntimeConfig(outputDir);
    sendJson(res, 200, { ok: true, runtimeConfig });
    return true;
  }

  if (req.method === 'POST' && parsedUrl.pathname === '/api/runtime-config') {
    try {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const runtimeConfig = saveRuntimeConfig(outputDir, body);
      const stoppedProfiles = await stopDisabledProfiles(runtimeConfig);
      sendJson(res, 200, { ok: true, runtimeConfig, stoppedProfiles });
      return true;
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
      return true;
    }
  }

  // GET /api/usuarios - obtener lista de usuarios
  if (req.method === 'GET' && parsedUrl.pathname === '/api/usuarios') {
    try {
      const runtimeConfig = loadRuntimeConfig(outputDir);
      const users = Array.isArray(runtimeConfig.users) ? runtimeConfig.users : [];
      sendJson(res, 200, { ok: true, users });
      return true;
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
      return true;
    }
  }

  // POST /api/usuarios - agregar usuario
  if (req.method === 'POST' && parsedUrl.pathname === '/api/usuarios') {
    try {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const name = String(body.name || '').trim();

      if (!name) {
        sendJson(res, 400, { ok: false, error: 'name es obligatorio' });
        return true;
      }

      const runtimeConfig = loadRuntimeConfig(outputDir);
      const users = Array.isArray(runtimeConfig.users) ? runtimeConfig.users : [];
      
      // Evitar duplicados
      if (users.some((u) => u.name === name)) {
        sendJson(res, 400, { ok: false, error: 'usuario ya existe' });
        return true;
      }

      users.push({ name, enabled: true });
      const updated = saveRuntimeConfig(outputDir, { users });
      sendJson(res, 200, { ok: true, users: updated.users });
      return true;
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
      return true;
    }
  }

  // DELETE /api/usuarios/:name - eliminar usuario
  if (req.method === 'DELETE' && parsedUrl.pathname.startsWith('/api/usuarios/')) {
    try {
      const nameEncoded = parsedUrl.pathname.replace('/api/usuarios/', '');
      const name = decodeURIComponent(nameEncoded);

      if (!name) {
        sendJson(res, 400, { ok: false, error: 'name es obligatorio' });
        return true;
      }

      const runtimeConfig = loadRuntimeConfig(outputDir);
      const users = Array.isArray(runtimeConfig.users) ? runtimeConfig.users : [];
      const filtered = users.filter((u) => u.name !== name);
      
      const updated = saveRuntimeConfig(outputDir, { users: filtered });
      sendJson(res, 200, { ok: true, users: updated.users });
      return true;
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
      return true;
    }
  }


  if (req.method === 'GET' && parsedUrl.pathname === '/api/modes/status') {
    sendJson(res, 200, { ok: true, modes: getAllModeStatuses(outputDir) });
    return true;
  }

  if (req.method === 'GET' && parsedUrl.pathname.startsWith('/api/modes/') && parsedUrl.pathname.endsWith('/logs')) {
    const chunks = parsedUrl.pathname.split('/').filter(Boolean);
    const scope = chunks[2];
    const normalizedScope = normalizeScope(scope);
    if (!normalizedScope) {
      sendJson(res, 400, { ok: false, error: 'scope invalido' });
      return true;
    }

    const logs = modeLogs.get(normalizedScope) || [];
    sendJson(res, 200, { ok: true, scope: normalizedScope, logs });
    return true;
  }

  // SSE stream for live logs: /api/modes/:scope/stream
  if (req.method === 'GET' && parsedUrl.pathname.startsWith('/api/modes/') && parsedUrl.pathname.endsWith('/stream')) {
    const chunks = parsedUrl.pathname.split('/').filter(Boolean);
    const scope = chunks[2];
    const normalizedScope = normalizeScope(scope);
    if (!normalizedScope) {
      sendJson(res, 400, { ok: false, error: 'scope invalido' });
      return true;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    res.write('\n');

    const clients = sseClients.get(normalizedScope) || new Set();
    clients.add(res);
    sseClients.set(normalizedScope, clients);

    // Send recent logs on connect
    const recent = modeLogs.get(normalizedScope) || [];
    for (const line of recent.slice(-30)) {
      try { res.write(`data: ${line.replace(/\n/g, ' ')}\n\n`); } catch (e) {}
    }

    req.on('close', () => {
      const setNow = sseClients.get(normalizedScope) || new Set();
      setNow.delete(res);
      if (setNow.size === 0) sseClients.delete(normalizedScope);
      else sseClients.set(normalizedScope, setNow);
    });

    return true;
  }

  if (req.method === 'POST' && parsedUrl.pathname.startsWith('/api/modes/')) {
    const chunks = parsedUrl.pathname.split('/').filter(Boolean);
    const scope = chunks[2];
    const action = chunks[3];

    try {
      if (action === 'start') {
        const rawBody = await readBody(req);
        const body = rawBody ? JSON.parse(rawBody) : {};
        const profileId = String(body.profileId || '').trim().replace(/\D+/g, '');
        if (profileId) {
          const runtimeConfig = loadRuntimeConfig(outputDir);
          runtimeConfig.profiles = runtimeConfig.profiles || {};
          runtimeConfig.profiles[scope] = {
            ...(runtimeConfig.profiles[scope] || {}),
            enabled: runtimeConfig.profiles?.[scope]?.enabled !== false,
            profileId,
            label: scope.toUpperCase()
          };
          saveRuntimeConfig(outputDir, { profiles: runtimeConfig.profiles });
        }

        setScopeEnabled(outputDir, scope, true);
        const result = await startModeWorker(scope, outputDir);
        sendJson(res, 200, { ok: true, action, ...result });
        return true;
      }

      if (action === 'stop') {
        const result = await stopModeWorker(scope, outputDir);
        setScopeEnabled(outputDir, scope, false);
        appendModeLog(scope, `Proceso detenido manualmente para scope ${scope}`);
        sendJson(res, 200, { ok: true, action, ...result });
        return true;
      }

      sendJson(res, 400, { ok: false, error: 'accion invalida' });
      return true;
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
      return true;
    }
  }

  if (req.method === 'POST' && parsedUrl.pathname === '/api/pendientes/asignar') {
    try {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const url = String(body.url || '').trim();
      const letra = String(body.letra || '').trim().toUpperCase();
      const marcar = body.marcarCompletada !== false;

      if (!url || !letra) {
        sendJson(res, 400, { ok: false, error: 'url y letra son obligatorias' });
        return true;
      }

      if (!/^[A-Z0-9]{1,3}$/.test(letra)) {
        sendJson(res, 400, { ok: false, error: 'letra invalida (usa A-Z o 0-9, max 3)' });
        return true;
      }

      const saved = guardarMapeoLocal(url, letra, outputDir);
      if (!saved) {
        sendJson(res, 500, { ok: false, error: 'no se pudo guardar mapeo local' });
        return true;
      }

      if (marcar) {
        marcarCompletada(url, outputDir);
      }

      sendJson(res, 200, { ok: true, url, letra });
      return true;
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
      return true;
    }
  }

  // DELETE /api/pendientes/:url - eliminar una URL de pendientes
  if (req.method === 'DELETE' && parsedUrl.pathname.startsWith('/api/pendientes/')) {
    try {
      const urlEncoded = parsedUrl.pathname.replace('/api/pendientes/', '');
      const url = decodeURIComponent(urlEncoded);

      if (!url) {
        sendJson(res, 400, { ok: false, error: 'url es obligatoria' });
        return true;
      }

      marcarCompletada(url, outputDir);
      sendJson(res, 200, { ok: true, url });
      return true;
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
      return true;
    }
  }

  return false;
}

async function startPendingServer({ port = 5180, outputDir = './data' } = {}) {
  const frontDir = path.resolve(process.cwd(), 'front');

  const server = http.createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || `127.0.0.1:${port}`}`);

      if (parsedUrl.pathname.startsWith('/api/')) {
        const handled = await handleApi(req, res, parsedUrl, outputDir);
        if (handled) {
          return;
        }
        sendJson(res, 404, { ok: false, error: 'endpoint no encontrado' });
        return;
      }

      if (parsedUrl.pathname === '/' || parsedUrl.pathname === '/index.html') {
        sendFile(res, path.join(frontDir, 'index.html'));
        return;
      }

      const requested = parsedUrl.pathname.replace(/^\//, '');
      const safePath = path.normalize(requested).replace(/^\.\.(?:[\\\/]|$)/, '');
      sendFile(res, path.join(frontDir, safePath));
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
    }
  });

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      logger.warn(`No se pudo iniciar front de pendientes en puerto ${port}`, error.message);
      reject(error);
    };

    const onListening = () => {
      server.off('error', onError);
      logger.info(`Front de pendientes disponible en http://127.0.0.1:${port}`);
      resolve();
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });

  return {
    close: () => new Promise((resolve) => {
      const closeServer = () => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close(() => resolve());
      };

      stopAllModeWorkers(outputDir)
        .then(closeServer)
        .catch(() => closeServer());
    })
  };
}

module.exports = {
  startPendingServer
};
