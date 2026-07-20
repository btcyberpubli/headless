const listEl = document.getElementById('list');
const statusEl = document.getElementById('status');
const refreshBtn = document.getElementById('refreshBtn');
const totalEl = document.getElementById('totalCount');
const updatedEl = document.getElementById('updatedAt');
const clearLogsBtn = document.getElementById('clearLogsBtn');
const startTodosBtn = document.getElementById('startTodosBtn');
const stopTodosBtn = document.getElementById('stopTodosBtn');
const startCerradosBtn = document.getElementById('startCerradosBtn');
const stopCerradosBtn = document.getElementById('stopCerradosBtn');
const startUsuariosBtn = document.getElementById('startUsuariosBtn');
const stopUsuariosBtn = document.getElementById('stopUsuariosBtn');
const todosStatusEl = document.getElementById('todosStatus');
const cerradosStatusEl = document.getElementById('cerradosStatus');
const usuariosStatusEl = document.getElementById('usuariosStatus');

const profileTodosIdEl = document.getElementById('profileTodosId');
const profileCerradosIdEl = document.getElementById('profileCerradosId');
const profileUsuariosIdEl = document.getElementById('profileUsuariosId');
const usersListEl = document.getElementById('usersList');
const todosProfilePill = document.getElementById('todosProfilePill');
const cerradosProfilePill = document.getElementById('cerradosProfilePill');
const usuariosProfilePill = document.getElementById('usuariosProfilePill');

// keep pills updated when user edits the inputs directly
if (profileTodosIdEl) {
  profileTodosIdEl.addEventListener('input', () => {
    try { if (todosProfilePill) todosProfilePill.textContent = onlyDigits(profileTodosIdEl.value) || 'sin ID'; } catch (e) {}
  });
}
if (profileCerradosIdEl) {
  profileCerradosIdEl.addEventListener('input', () => {
    try { if (cerradosProfilePill) cerradosProfilePill.textContent = onlyDigits(profileCerradosIdEl.value) || 'sin ID'; } catch (e) {}
  });
}
if (profileUsuariosIdEl) {
  profileUsuariosIdEl.addEventListener('input', () => {
    try { if (usuariosProfilePill) usuariosProfilePill.textContent = onlyDigits(profileUsuariosIdEl.value) || 'sin ID'; } catch (e) {}
  });
}

const POLL_INTERVAL_ACTIVE_MS = 4000;
const POLL_INTERVAL_HIDDEN_MS = 12000;

let pollTimer = null;
let isLoading = false;
let lastSnapshot = '';
let lastKnownUrls = new Set();

// Resolve API base in this order:
// 1) explicit runtime override: window.__API_BASE__
// 2) meta tag <meta name="api-base" content="https://...">
// 3) current origin + pathname (useful when backend is served under same subpath)
function normalizeUrl(value) {
  if (!value) return '';
  return String(value).trim().replace(/\/$/, '');
}

function resolveApiBase() {
  if (typeof window !== 'undefined' && window.__API_BASE__) {
    return normalizeUrl(window.__API_BASE__);
  }

  const meta = document.querySelector('meta[name="api-base"]');
  if (meta && meta.content) {
    return normalizeUrl(meta.content);
  }

  return normalizeUrl(`${location.protocol}//${location.host}${location.pathname.replace(/\/(?:index.html)?$/, '')}`);
}

function resolveApiPrefix() {
  if (typeof window !== 'undefined' && window.__API_PREFIX__ !== undefined) {
    return String(window.__API_PREFIX__ || '').trim();
  }

  const meta = document.querySelector('meta[name="api-prefix"]');
  if (meta && meta.content !== undefined) {
    return String(meta.content || '').trim();
  }

  return '';
}

function joinUrl(base, relativePath) {
  const normalizedBase = normalizeUrl(base);
  const normalizedPath = String(relativePath || '').replace(/^\/+/, '');
  if (!normalizedPath) {
    return normalizedBase;
  }
  return `${normalizedBase}/${normalizedPath}`;
}

const API_BASE = resolveApiBase();
const API_PREFIX = resolveApiPrefix();
const LOCAL_API_BASE = API_PREFIX ? joinUrl(API_BASE, API_PREFIX) : API_BASE;
console.log('API_BASE=', API_BASE, 'API_PREFIX=', API_PREFIX, 'LOCAL_API_BASE=', LOCAL_API_BASE);

function apiUrl(path) {
  const rawPath = String(path || '').trim();
  if (!rawPath) return LOCAL_API_BASE;
  if (/^https?:\/\//.test(rawPath)) {
    return rawPath;
  }

  const relativePath = rawPath.replace(/^\/+/, '');
  if (LOCAL_API_BASE.endsWith('/api') && relativePath.startsWith('api/')) {
    return `${LOCAL_API_BASE}/${relativePath.slice(4)}`;
  }
  return joinUrl(LOCAL_API_BASE, relativePath);
}

const todosLogEl = document.getElementById('todosLog');
const cerradosLogEl = document.getElementById('cerradosLog');
const usuariosLogEl = document.getElementById('usuariosLog');
const sseSources = {};

function setupModeStream(scope, targetEl) {
  if (!targetEl || typeof EventSource === 'undefined') return;
  try {
    if (sseSources[scope]) {
      // already connected
      return;
    }

    const src = new EventSource(apiUrl(`/api/modes/${scope}/stream`));
    sseSources[scope] = src;

    src.onmessage = (ev) => {
      const text = String(ev.data || '');
      if (!text) return;
      const prev = targetEl.textContent || '';
      const next = (prev ? prev + '\n' : '') + text;
      const clipped = next.split('\n').slice(-150).join('\n');
      targetEl.textContent = clipped;
      targetEl.scrollTop = targetEl.scrollHeight;
    };

    src.onerror = () => {
      // try reconnect after short delay
      try { src.close(); } catch (e) {}
      delete sseSources[scope];
      setTimeout(() => setupModeStream(scope, targetEl), 2000 + Math.random() * 2000);
    };
  } catch (e) {
    // ignore if EventSource not allowed
  }
}

function setStatus(text, type = '') {
  if (!statusEl) {
    return;
  }
  statusEl.textContent = text;
  statusEl.className = `status ${type}`.trim();
}

function escapeHtml(input) {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function localApi(path, options = {}) {
  const response = await fetch(apiUrl(path), {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

function updateModeStatusLabel(el, mode) {
  if (!el) return;
  const statusText = mode.running ? 'Activo' : 'Detenido';
  const profileIdText = mode.profileId ? `ID ${mode.profileId}` : 'sin ID';
  const badgeClass = mode.running ? 'ok' : 'stopped';
  el.innerHTML = `<span class="status-badge ${badgeClass}">${statusText}</span> <small style="color:var(--muted)">· ${profileIdText}</small>`;
}

async function loadModeStatuses() {
  try {
    const data = await localApi('/api/modes/status');
    const modes = Array.isArray(data.modes) ? data.modes : [];
    const byScope = modes.reduce((acc, item) => {
      acc[item.scope] = item;
      return acc;
    }, {});

    updateModeStatusLabel(todosStatusEl, byScope.todos || { running: false, profileId: '' });
    updateModeStatusLabel(cerradosStatusEl, byScope.cerrados || { running: false, profileId: '' });
    updateModeStatusLabel(usuariosStatusEl, byScope.usuarios || { running: false, profileId: '' });

    await loadModeLogs('todos', todosLogEl);
    await loadModeLogs('cerrados', cerradosLogEl);
    await loadModeLogs('usuarios', usuariosLogEl);
    // start SSE streams for live logs
    setupModeStream('todos', todosLogEl);
    setupModeStream('cerrados', cerradosLogEl);
    setupModeStream('usuarios', usuariosLogEl);
  } catch (error) {
    setStatus(`No se pudo cargar estado de procesos: ${error.message}`, 'err');
  }
}

async function loadModeLogs(scope, targetEl) {
  if (!targetEl) return;

  try {
    const data = await localApi(`/api/modes/${scope}/logs`);
    const logs = Array.isArray(data.logs) ? data.logs : [];
    if (logs.length === 0) {
      targetEl.textContent = 'No hay logs recientes.';
      return;
    }

    targetEl.textContent = logs.slice(-10).join('\n');
  } catch (error) {
    targetEl.textContent = `Error cargando logs: ${error.message}`;
  }
}

function clearAllModeLogs() {
  const boxes = [todosLogEl, cerradosLogEl, usuariosLogEl];
  boxes.forEach((box) => {
    if (!box) return;
    box.textContent = 'Logs limpiados.';
  });
}

async function toggleMode(scope, action) {
  try {
    setStatus(`${action === 'start' ? 'Iniciando' : 'Deteniendo'} ${scope.toUpperCase()}...`);
    const options = { method: 'POST' };
    if (action === 'start') {
      const map = {
        todos: profileTodosIdEl,
        cerrados: profileCerradosIdEl,
        usuarios: profileUsuariosIdEl
      };
      const input = map[scope];
      const profileId = input ? onlyDigits(input.value) : '';
      if (profileId) {
        options.body = JSON.stringify({ profileId });
      }
    }
    await localApi(`/api/modes/${scope}/${action}`, options);
    await loadModeStatuses();
    setStatus(`${scope.toUpperCase()} ${action === 'start' ? 'iniciado' : 'detenido'} correctamente.`, 'ok');
  } catch (error) {
    setStatus(`Error ${action} ${scope}: ${error.message}`, 'err');
  }
}

function setupModeButtons() {
  if (startTodosBtn) startTodosBtn.addEventListener('click', () => toggleMode('todos', 'start'));
  if (stopTodosBtn) stopTodosBtn.addEventListener('click', () => toggleMode('todos', 'stop'));
  if (startCerradosBtn) startCerradosBtn.addEventListener('click', () => toggleMode('cerrados', 'start'));
  if (stopCerradosBtn) stopCerradosBtn.addEventListener('click', () => toggleMode('cerrados', 'stop'));
  if (startUsuariosBtn) startUsuariosBtn.addEventListener('click', () => toggleMode('usuarios', 'start'));
  if (stopUsuariosBtn) stopUsuariosBtn.addEventListener('click', () => toggleMode('usuarios', 'stop'));
}

function formatDate(value) {
  if (!value) return 'Sin fecha';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(date);
}

function buildPendientesSnapshot(pendientes) {
  return JSON.stringify(
    pendientes.map((item) => ({
      url: String(item.url || ''),
      panel: String(item.panel || ''),
      letraBase: String(item.nomenclaturaBase || ''),
      status: String(item.status || ''),
      attempts: Number(item.attempts || 0),
      detectedAt: item.detectedAt || null,
      updatedAt: item.updatedAt || null
    }))
  );
}

function countNewUrls(pendientes) {
  const currentUrls = new Set(
    pendientes
      .map((item) => String(item.url || '').trim())
      .filter(Boolean)
  );

  let newCount = 0;
  if (lastKnownUrls.size > 0) {
    currentUrls.forEach((url) => {
      if (!lastKnownUrls.has(url)) {
        newCount += 1;
      }
    });
  }

  lastKnownUrls = currentUrls;
  return newCount;
}

function buildCard(item, index) {
  const card = document.createElement('div');
  card.className = 'card';
  const pendingUrl = String(item.url || '');
  const panelName = String(item.panel || 'Sin panel');
  const baseCode = String(item.nomenclaturaBase || '-');
  const origin = String(item.origen || 'extension');
  const attempts = Number(item.attempts || 0);
  const detectedAt = item.detectedAt || item.updatedAt || null;

  card.innerHTML = `
    <div class="card-head">
      <span class="pill">#${index + 1}</span>
      <span class="badge">${escapeHtml(origin)}</span>
      <span class="time">${escapeHtml(formatDate(detectedAt))}</span>
    </div>
    <div class="meta">
      <span>Panel: ${escapeHtml(panelName)}</span>
      <span>Base: ${escapeHtml(baseCode)}</span>
      <span>Intentos: ${attempts}</span>
    </div>
    <div class="url">${escapeHtml(pendingUrl)}</div>
    <div class="row">
      <input class="letter-input" type="text" maxlength="3" placeholder="Letra" value="" />
      <button class="btn primary">Guardar letra</button>
      <button class="btn">Solo mapear</button>
      <button class="btn danger">Eliminar</button>
    </div>
  `;

  const input = card.querySelector('input');
  const assignAndCompleteBtn = card.querySelectorAll('button')[0];
  const assignOnlyBtn = card.querySelectorAll('button')[1];
  const deleteBtn = card.querySelectorAll('button')[2];

  const submit = async (markAsDone) => {
    const letra = String(input.value || '').trim().toUpperCase();
    if (!letra) {
      setStatus('Debes ingresar una letra.', 'err');
      input.focus();
      return;
    }

    try {
      assignAndCompleteBtn.disabled = true;
      assignOnlyBtn.disabled = true;

      await localApi('/api/pendientes/asignar', {
        method: 'POST',
        body: JSON.stringify({
          url: pendingUrl,
          letra,
          panel: panelName,
          nomenclaturaBase: baseCode,
          origen: origin,
          marcarCompletada: markAsDone
        })
      });

      setStatus(
        markAsDone
          ? `Guardado y quitado de pendientes: ${pendingUrl}`
          : `Mapeo guardado para ${pendingUrl}`,
        'ok'
      );

      await loadPendientes();
    } catch (error) {
      setStatus(`Error: ${error.message}`, 'err');
      assignAndCompleteBtn.disabled = false;
      assignOnlyBtn.disabled = false;
    }
  };

  const removePending = async () => {
    try {
      deleteBtn.disabled = true;
      input.disabled = true;

      await localApi(`/api/pendientes/${encodeURIComponent(pendingUrl)}`, {
        method: 'DELETE'
      });

      setStatus(`Pendiente eliminado: ${pendingUrl}`, 'ok');
      await loadPendientes();
    } catch (error) {
      setStatus(`Error: ${error.message}`, 'err');
      deleteBtn.disabled = false;
      input.disabled = false;
    }
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      submit(true);
    }
  });

  assignAndCompleteBtn.addEventListener('click', () => submit(true));
  assignOnlyBtn.addEventListener('click', () => submit(false));
  deleteBtn.addEventListener('click', removePending);

  return card;
}

function onlyDigits(value) {
  return String(value || '').replace(/\D+/g, '');
}

function renderPendientes(pendientes) {
  listEl.innerHTML = '';

  if (totalEl) totalEl.textContent = String(pendientes.length);
  if (updatedEl) {
    updatedEl.textContent = `Actualizado ${new Date().toLocaleTimeString('es-AR', {
      hour: '2-digit',
      minute: '2-digit'
    })}`;
  }

  if (pendientes.length === 0) {
    listEl.innerHTML = `
      <div class="empty">
        <strong>No hay pendientes ahora.</strong>
        <div>La extensión puede seguir reportando URLs sin letra y aparecerán acá.</div>
      </div>
    `;
    return;
  }

  pendientes.forEach((item, index) => {
    listEl.appendChild(buildCard(item, index));
  });
}

async function loadPendientes({ silent = false, source = 'manual', forceRender = false } = {}) {
  if (isLoading) {
    return;
  }

  isLoading = true;

  try {
    if (!silent) {
      setStatus('Cargando panel de nomenclatura...');
    }

    const data = await localApi('/api/pendientes');
    const pendientes = Array.isArray(data.pendientes) ? data.pendientes : [];
    const snapshot = buildPendientesSnapshot(pendientes);
    const changed = snapshot !== lastSnapshot;
    const newCount = changed ? countNewUrls(pendientes) : 0;

    if (changed || forceRender) {
      renderPendientes(pendientes);
      lastSnapshot = snapshot;
    } else if (updatedEl) {
      updatedEl.textContent = `Verificado ${new Date().toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit'
      })}`;
    }

    if (pendientes.length === 0) {
      setStatus('Sin pendientes.', 'ok');
      return;
    }

    if (source === 'auto' && newCount > 0) {
      setStatus(`Entraron ${newCount} pendiente(s) nuevos. Total: ${pendientes.length}`, 'ok');
      return;
    }

    setStatus(`Pendientes activos: ${pendientes.length}`);
  } catch (error) {
    if (!silent) {
      listEl.innerHTML = '';
    }
    if (totalEl) totalEl.textContent = '0';
    setStatus(`No se pudo cargar el panel: ${error.message}`, 'err');
  } finally {
    isLoading = false;
  }
}

function startAutoRefresh() {
  if (pollTimer) {
    clearInterval(pollTimer);
  }

  const interval = document.hidden ? POLL_INTERVAL_HIDDEN_MS : POLL_INTERVAL_ACTIVE_MS;
  pollTimer = setInterval(() => {
    loadPendientes({ silent: true, source: 'auto' });
  }, interval);
}

// ============= CRUD DE USUARIOS =============

async function loadUsers() {
  try {
    const data = await localApi('/api/usuarios');
    const users = Array.isArray(data.users) ? data.users : [];
    renderUsers(users);
  } catch (error) {
    console.error('Error cargando usuarios:', error);
    renderUsers([]);
  }
}

function renderUsers(users) {
  const listEl = document.getElementById('usersList');
  const emptyEl = document.getElementById('usersEmpty');
  if (!listEl || !emptyEl) return;

  listEl.innerHTML = '';
  if (users.length === 0) {
    emptyEl.style.display = 'block';
    return;
  }

  emptyEl.style.display = 'none';
  users.forEach((user) => {
    const userCard = document.createElement('div');
    userCard.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: 10px; border: 1px solid var(--line); border-radius: 10px; background: rgba(8, 17, 31, 0.8);';
    
    const nameSpan = document.createElement('span');
    nameSpan.textContent = user.name;
    nameSpan.style.cssText = 'flex: 1;';

    const deleteBtn = document.createElement('button');
    deleteBtn.textContent = 'Eliminar';
    deleteBtn.className = 'btn danger';
    deleteBtn.onclick = () => deleteUser(user.name);

    userCard.appendChild(nameSpan);
    userCard.appendChild(deleteBtn);
    listEl.appendChild(userCard);
  });
}

async function addUser() {
  const input = document.getElementById('newUserInput');
  if (!input) return;

  const userName = String(input.value || '').trim();
  if (!userName) {
    setStatus('Ingresa un nombre de usuario', 'err');
    return;
  }

  try {
    await localApi('/api/usuarios', {
      method: 'POST',
      body: JSON.stringify({ name: userName })
    });
    setStatus(`Usuario agregado: ${userName}`, 'ok');
    input.value = '';
    await loadUsers();
  } catch (error) {
    setStatus(`Error: ${error.message}`, 'err');
  }
}

async function deleteUser(userName) {
  if (!confirm(`¿Eliminar usuario "${userName}"?`)) {
    return;
  }

  try {
    await localApi(`/api/usuarios/${encodeURIComponent(userName)}`, {
      method: 'DELETE'
    });
    setStatus(`Usuario eliminado: ${userName}`, 'ok');
    await loadUsers();
  } catch (error) {
    setStatus(`Error: ${error.message}`, 'err');
  }
}

// Setup de botones de usuarios
const addUserBtn = document.getElementById('addUserBtn');
const newUserInput = document.getElementById('newUserInput');
if (addUserBtn) {
  addUserBtn.addEventListener('click', addUser);
}
if (newUserInput) {
  newUserInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      addUser();
    }
  });
}

document.addEventListener('visibilitychange', () => {
  startAutoRefresh();
  if (!document.hidden) {
    loadPendientes({ silent: true, source: 'focus' });
  }
});

window.addEventListener('online', () => {
  loadPendientes({ source: 'online' });
});

refreshBtn.addEventListener('click', () => {
  loadPendientes({ source: 'manual', forceRender: true });
  loadModeStatuses();
});

if (clearLogsBtn) {
  clearLogsBtn.addEventListener('click', clearAllModeLogs);
}

setupModeButtons();
loadPendientes({ source: 'initial', forceRender: true });
loadModeStatuses();
loadUsers();
startAutoRefresh();
