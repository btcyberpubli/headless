const { loadRuntimeConfig } = require('../runtimeConfig');

function toInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeWorkers(index, total) {
  const safeTotal = Math.max(1, toInt(total, 1));
  const safeIndex = Math.min(Math.max(0, toInt(index, 0)), safeTotal - 1);
  return { safeIndex, safeTotal };
}

function splitUsersByWorker(users, workerIndex, workerTotal) {
  if (!Array.isArray(users) || users.length === 0) {
    return [];
  }

  return users.filter((_, index) => index % workerTotal === workerIndex);
}

function buildModeSnapshot(config) {
  const runtimeConfig = loadRuntimeConfig(config.outputDir);
  const profile = runtimeConfig.profiles?.[config.scraperScope] || runtimeConfig.profiles?.todos || {};
  const modeProfile = runtimeConfig.profiles?.[config.scraperScope] || {};

  const allUsers = Array.isArray(runtimeConfig.users)
    ? runtimeConfig.users.filter((item) => item && item.enabled !== false && String(item.name || '').trim())
    : [];

  const usersForScope = config.scraperScope === 'usuarios'
    ? splitUsersByWorker(allUsers, config.userWorkerIndex, config.userWorkersTotal)
    : allUsers;

  return {
    runtimeConfig,
    enabled: modeProfile.enabled !== false,
    profileId: String(profile.profileId || '').trim(),
    executionMode: runtimeConfig.execution?.mode || 'parallel',
    maxUsersPerPass: Math.max(1, toInt(runtimeConfig.execution?.maxUsersPerPass, 5)),
    maxConcurrencyPerProfile: Math.max(1, toInt(runtimeConfig.execution?.maxConcurrencyPerProfile, 3)),
    users: usersForScope,
    usersTotalConfigured: allUsers.length
  };
}

function applyModeSnapshot(config, snapshot) {
  config.executionMode = snapshot.executionMode;
  config.maxUsersPerPass = snapshot.maxUsersPerPass;
  config.maxConcurrencyPerProfile = snapshot.maxConcurrencyPerProfile;
  config.users = snapshot.users;
  config.modeEnabled = snapshot.enabled;

  if (snapshot.profileId) {
    config.dolphinProfileId = snapshot.profileId;
    return;
  }

  if (!config.dolphinProfileId && process.env.DOLPHIN_PROFILE_ID) {
    config.dolphinProfileId = String(process.env.DOLPHIN_PROFILE_ID).trim();
  }
}

module.exports = {
  normalizeWorkers,
  buildModeSnapshot,
  applyModeSnapshot
};
