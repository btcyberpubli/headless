require('dotenv').config();

const path = require('path');
const { loadRuntimeConfig } = require('../runtimeConfig');

async function stopProfile(baseUrl, profileId) {
  const normalizedId = String(profileId || '').trim().replace(/\D+/g, '');
  if (!normalizedId) {
    return { profileId: normalizedId, ok: false, reason: 'id-vacio' };
  }

  const url = `${baseUrl}/v1.0/browser_profiles/${normalizedId}/stop`;
  const token = String(process.env.DOLPHIN_API_TOKEN || process.env.DOLPHIN_TOKEN || '').trim();
  const headers = token
    ? { Authorization: `Bearer ${token}`, 'X-API-KEY': token }
    : undefined;
  try {
    const response = await fetch(url, { method: 'GET', headers });
    if (!response.ok) {
      return { profileId: normalizedId, ok: false, reason: `http-${response.status}` };
    }
    return { profileId: normalizedId, ok: true };
  } catch (error) {
    return { profileId: normalizedId, ok: false, reason: error.message };
  }
}

async function main() {
  const outputFile = path.resolve(process.cwd(), process.env.OUTPUT_FILE || './data/latest-cycle.json');
  const outputDir = path.dirname(outputFile);

  const runtimeConfig = loadRuntimeConfig(outputDir);
  const baseUrl = process.env.DOLPHIN_API_URL || 'http://localhost:3001';

  const ids = Object.values(runtimeConfig.profiles || {})
    .map((profile) => String(profile?.profileId || '').trim())
    .filter(Boolean);

  if (ids.length === 0) {
    console.log('No hay perfiles configurados para detener.');
    return;
  }

  console.log(`Deteniendo perfiles Dolphin configurados (${ids.length})...`);

  for (const id of ids) {
    const result = await stopProfile(baseUrl, id);
    if (result.ok) {
      console.log(`STOP ${id}: OK`);
    } else {
      console.log(`STOP ${id}: ${result.reason}`);
    }
  }
}

main().catch((error) => {
  console.error('Error deteniendo perfiles Dolphin:', error.message);
  process.exit(1);
});
