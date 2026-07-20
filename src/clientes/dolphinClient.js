const axios = require('axios');
const logger = require('../utiles/logger');

function getDolphinHeaders(config = {}) {
  const token = String(config.dolphinApiToken || process.env.DOLPHIN_API_TOKEN || process.env.DOLPHIN_TOKEN || '').trim();
  if (!token) {
    return {};
  }

  return {
    Authorization: `Bearer ${token}`,
    'X-API-KEY': token
  };
}

function getAxiosErrorDetails(error) {
  if (!error || !error.response) {
    return error?.message || 'Error desconocido';
  }

  const status = error.response.status;
  const data = error.response.data;
  return `HTTP ${status} - ${typeof data === 'string' ? data : JSON.stringify(data)}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startProfile(config) {
  if (!config.dolphinProfileId) {
    throw new Error('Falta DOLPHIN_PROFILE_ID en .env');
  }

  const url = `${config.dolphinApiUrl}/v1.0/browser_profiles/${config.dolphinProfileId}/start`;
  const params = {
    automation: 1,
    headless: config.dolphinHeadless ? 1 : 0
  };
  const headers = getDolphinHeaders(config);

  logger.info('Iniciando perfil Dolphin en headless...', { url, params });

  let response;
  let lastError = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      response = await axios.get(url, { params, headers, timeout: 30000 });
      break;
    } catch (error) {
      lastError = error;
      const details = getAxiosErrorDetails(error);
      logger.warn(`Fallo al arrancar perfil Dolphin (intento ${attempt}/3).`, details);

      if (error.response && error.response.status === 401) {
        throw new Error('Dolphin API devolvio 401 Unauthorized. Configura DOLPHIN_API_TOKEN (o DOLPHIN_TOKEN) con el token de API local.');
      }

      if (error.response && error.response.status === 500 && attempt < 3) {
        logger.warn('Aplicando recuperacion: stop + espera + retry de perfil Dolphin...');
        await stopProfile(config);
        await sleep(1800 * attempt);
        continue;
      }

      throw error;
    }
  }

  if (!response) {
    throw lastError || new Error('No se pudo iniciar el perfil Dolphin');
  }

  const data = response.data || {};

  if (!data.automation || !data.automation.port) {
    throw new Error(`Respuesta invalida de Dolphin: ${JSON.stringify(data)}`);
  }

  return {
    wsEndpoint: data.automation.wsEndpoint || null,
    port: data.automation.port,
    raw: data
  };
}

async function stopProfile(config) {
  if (!config.dolphinProfileId) {
    return;
  }

  const url = `${config.dolphinApiUrl}/v1.0/browser_profiles/${config.dolphinProfileId}/stop`;
  try {
    await axios.get(url, { headers: getDolphinHeaders(config), timeout: 15000 });
    logger.info('Perfil Dolphin detenido correctamente.');
  } catch (error) {
    logger.warn('No se pudo detener el perfil Dolphin (continuando).', error.message);
  }
}

module.exports = {
  startProfile,
  stopProfile
};
