const path = require('path');
const { normalizeScope } = require('./runtimeConfig');
const {
  normalizeWorkers,
  buildModeSnapshot,
  applyModeSnapshot
} = require('./clientes/modeManager');

function toInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const normalized = String(value).trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

const config = {
  scraperScope: normalizeScope(process.env.SCRAPER_SCOPE || 'todos'),
  forceAllScopesToTodos: toBool(process.env.FORCE_ALL_SCOPES_TO_TODOS, false),
  managedModeProcess: toBool(process.env.MANAGED_MODE_PROCESS, false),
  workerMode: process.env.WORKER_MODE || 'dolphin',
  dolphinApiUrl: process.env.DOLPHIN_API_URL || 'http://localhost:3001',
  dolphinApiToken: process.env.DOLPHIN_API_TOKEN || process.env.DOLPHIN_TOKEN || '',
  dolphinHeadless: process.env.DOLPHIN_HEADLESS !== '0',
  crmUrl: process.env.CRM_URL || 'https://new.clientify.com/team-inbox/',
  pollIntervalMs: toInt(process.env.POLL_INTERVAL_MS, 30000),
  modeCheckIntervalMs: toInt(process.env.MODE_CHECK_INTERVAL_MS, 3000),
  maxChatsPerCycle: toInt(process.env.MAX_CHATS_PER_CYCLE, 25),
  runOnce: toBool(process.env.RUN_ONCE, false),
  maxCycles: toInt(process.env.MAX_CYCLES, 0),
  outputFile: path.resolve(process.cwd(), process.env.OUTPUT_FILE || './data/latest-cycle.json'),
  outputDir: path.dirname(path.resolve(process.cwd(), process.env.OUTPUT_FILE || './data/latest-cycle.json')),
  frontEnabled: toBool(process.env.FRONT_ENABLED, true),
  frontPort: toInt(process.env.FRONT_PORT, 5180)
};

const workers = normalizeWorkers(process.env.USER_WORKER_INDEX, process.env.USER_WORKER_COUNT);
config.userWorkerIndex = workers.safeIndex;
config.userWorkersTotal = workers.safeTotal;

function refreshRuntimeConfig(targetConfig = config) {
  const snapshot = buildModeSnapshot(targetConfig);
  applyModeSnapshot(targetConfig, snapshot);
  targetConfig.effectiveScraperScope = targetConfig.forceAllScopesToTodos ? 'todos' : targetConfig.scraperScope;
  return snapshot;
}

const initialSnapshot = refreshRuntimeConfig(config);
const envProfileId = String(process.env.DOLPHIN_PROFILE_ID || '').trim();
const snapshotProfileId = String(initialSnapshot.profileId || '').trim();

config.dolphinProfileId = snapshotProfileId || envProfileId || '';

config.refreshRuntimeConfig = () => refreshRuntimeConfig(config);

module.exports = config;
