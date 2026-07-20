const fs = require('fs');
const path = require('path');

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

function normalizeScope(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'cerrados' || normalized === 'usuarios') {
    return normalized;
  }
  return 'todos';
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
  return {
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
}

function loadRuntimeConfig(outputDir = './data') {
  const runtimeFile = path.join(outputDir, 'runtime-config.json');

  try {
    if (!fs.existsSync(runtimeFile)) {
      return mergeRuntimeConfig(DEFAULT_RUNTIME_CONFIG);
    }

    const raw = fs.readFileSync(runtimeFile, 'utf8');
    const parsed = raw ? JSON.parse(raw) : {};
    return mergeRuntimeConfig(parsed);
  } catch (_) {
    return mergeRuntimeConfig(DEFAULT_RUNTIME_CONFIG);
  }
}

module.exports = {
  loadRuntimeConfig,
  normalizeScope
};
