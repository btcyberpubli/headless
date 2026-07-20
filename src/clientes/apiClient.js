const fs = require('fs');
const path = require('path');
const logger = require('../utiles/logger');

const MAPEOS_SERVER_URL = 'https://higienixservicios.com';
const MAPEOS_SERVER_URL_LOCAL = 'http://localhost:3000'; // fallback para desarrollo
const WORKER_SOURCE = 'worker-headless';

function normalizeUrl(url) {
  return String(url || '').trim();
}

function getMapeosLocalesFile(outputDir = './data') {
  return path.join(outputDir, 'mapeos-locales.json');
}

function getPendientesFile(outputDir = './data') {
  return path.join(outputDir, 'pendientes.json');
}

function getApiBase() {
  return process.env.MAPEOS_SERVER_URL || MAPEOS_SERVER_URL;
}

async function registrarPendienteServidor(url, panel, nomenclaturaBase = '', origen = WORKER_SOURCE) {
  const normalizedUrl = normalizeUrl(url);
  if (!normalizedUrl) {
    return false;
  }

  try {
    const response = await fetch(`${getApiBase()}/pendientes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Machine-ID': process.env.WORKER_MACHINE_ID || WORKER_SOURCE
      },
      body: JSON.stringify({
        url: normalizedUrl,
        panel: panel || 'Sin panel',
        nomenclaturaBase: nomenclaturaBase || '',
        origen
      })
    });

    if (!response.ok) {
      logger.warn(`⚠️ [API] No se pudo registrar pendiente central: HTTP ${response.status}`);
      return false;
    }

    const data = await response.json().catch(() => ({}));
    if (data.ok) {
      logger.info(`📥 [API] Pendiente central registrado: ${normalizedUrl}`);
      return true;
    }

    logger.warn(`⚠️ [API] Respuesta inválida al registrar pendiente central`);
    return false;
  } catch (error) {
    logger.warn(`⚠️ [API] Error registrando pendiente central`, error.message);
    return false;
  }
}

async function eliminarPendienteServidor(url) {
  const normalizedUrl = normalizeUrl(url);
  if (!normalizedUrl) {
    return false;
  }

  try {
    const response = await fetch(`${getApiBase()}/pendientes/${encodeURIComponent(normalizedUrl)}`, {
      method: 'DELETE',
      headers: {
        'X-Machine-ID': process.env.WORKER_MACHINE_ID || WORKER_SOURCE
      }
    });

    if (!response.ok) {
      logger.warn(`⚠️ [API] No se pudo eliminar pendiente central: HTTP ${response.status}`);
      return false;
    }

    const data = await response.json().catch(() => ({}));
    if (data.ok) {
      logger.info(`🧹 [API] Pendiente central eliminado: ${normalizedUrl}`);
      return true;
    }

    logger.warn(`⚠️ [API] Respuesta inválida al eliminar pendiente central`);
    return false;
  } catch (error) {
    logger.warn(`⚠️ [API] Error eliminando pendiente central`, error.message);
    return false;
  }
}

function leerMapeosLocales(outputDir = './data') {
  try {
    const file = getMapeosLocalesFile(outputDir);
    if (!fs.existsSync(file)) {
      return {};
    }

    const content = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    logger.warn('⚠️ [MapeosLocales] Error leyendo mapeos locales', error.message);
    return {};
  }
}

function guardarMapeoLocal(url, letra, outputDir = './data') {
  try {
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const mapeos = leerMapeosLocales(outputDir);
    const normalizedUrl = normalizeUrl(url);
    const normalizedLetter = String(letra || '').trim().toUpperCase();

    if (!normalizedUrl || !normalizedLetter) {
      throw new Error('URL y letra son obligatorias');
    }

    mapeos[normalizedUrl] = normalizedLetter;
    fs.writeFileSync(getMapeosLocalesFile(outputDir), JSON.stringify(mapeos, null, 2), 'utf8');
    logger.info(`✅ [MapeosLocales] Guardado: ${normalizedUrl} → ${normalizedLetter}`);
    return true;
  } catch (error) {
    logger.error('❌ [MapeosLocales] Error guardando mapeo local', error.message);
    return false;
  }
}

function buscarMapeoLocal(url, outputDir = './data') {
  const mapeos = leerMapeosLocales(outputDir);
  const normalizedUrl = normalizeUrl(url);
  if (!normalizedUrl) {
    return null;
  }

  if (mapeos[normalizedUrl]) {
    return mapeos[normalizedUrl];
  }

  const withoutSlash = normalizedUrl.endsWith('/') ? normalizedUrl.slice(0, -1) : normalizedUrl;
  const withSlash = normalizedUrl.endsWith('/') ? normalizedUrl : `${normalizedUrl}/`;

  if (mapeos[withoutSlash]) {
    return mapeos[withoutSlash];
  }
  if (mapeos[withSlash]) {
    return mapeos[withSlash];
  }

  return null;
}

async function consultarMapeo(url, outputDir = './data') {
  try {
    const letraLocal = buscarMapeoLocal(url, outputDir);
    if (letraLocal) {
      logger.info(`✅ [MapeosLocales] Letra encontrada: ${url} → ${letraLocal}`);
      return letraLocal;
    }

    logger.info(`🔍 [API] Consultando mapeo para: ${url}`);

    const encoded = encodeURIComponent(url);
    const urlApi = `${getApiBase()}/mapeos?url=${encoded}`;

    const response = await fetch(urlApi, {
      method: 'GET',
      timeout: 10000
    });

    if (!response.ok) {
      logger.warn(`⚠️ [API] HTTP ${response.status} al consultar mapeo`);
      return null;
    }

    const data = await response.json();

    if (data.ok && data.mapeo) {
      const letra = data.mapeo.letra || data.mapeo;
      logger.info(`✅ [API] Letra encontrada: ${url} → ${letra}`);
      return letra;
    }

    logger.debug(`❌ [API] URL no mapeada: ${url}`);
    return null;
  } catch (error) {
    logger.warn(`⚠️ [API] Error consultando mapeo`, error.message);
    return null;
  }
}

function guardarUrlPendienteLocal(url, panel, nomenclaturaBase, outputDir = './data') {
  try {
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const pendientesFile = getPendientesFile(outputDir);
    let pendientes = [];
    const nowIso = new Date().toISOString();
    const normalizedUrl = normalizeUrl(url);

    if (fs.existsSync(pendientesFile)) {
      const content = fs.readFileSync(pendientesFile, 'utf8');
      pendientes = JSON.parse(content);
    }

    if (!normalizedUrl) {
      return false;
    }

    const entrada = {
      url: normalizedUrl,
      panel: panel || 'Sin panel',
      nomenclaturaBase: nomenclaturaBase || '',
      detectedAt: nowIso,
      updatedAt: nowIso,
      status: 'pendiente',
      attempts: 1,
      origen: WORKER_SOURCE
    };

    const existeIndex = pendientes.findIndex((p) => p.url === normalizedUrl);
    if (existeIndex === -1) {
      pendientes.push(entrada);
      logger.info(`📋 [Pendientes] URL guardada localmente: ${normalizedUrl}`);
    } else {
      const previa = pendientes[existeIndex] || {};
      pendientes[existeIndex] = {
        ...previa,
        ...entrada,
        attempts: Number(previa.attempts || 0) + 1,
        detectedAt: previa.detectedAt || nowIso
      };
      logger.debug(`⏭️ [Pendientes] URL ya existe: actualizando intento (${normalizedUrl})`);
    }

    fs.writeFileSync(pendientesFile, JSON.stringify(pendientes, null, 2), 'utf8');
    return true;
  } catch (error) {
    logger.error(`❌ [Pendientes] Error guardando URL`, error.message);
    return false;
  }
}

async function guardarUrlPendiente(url, panel, nomenclaturaBase, outputDir = './data') {
  const savedLocal = guardarUrlPendienteLocal(url, panel, nomenclaturaBase, outputDir);
  const savedRemote = await registrarPendienteServidor(url, panel, nomenclaturaBase, WORKER_SOURCE);
  return savedLocal || savedRemote;
}

function leerPendientes(outputDir = './data') {
  try {
    const pendientesFile = getPendientesFile(outputDir);

    if (fs.existsSync(pendientesFile)) {
      const content = fs.readFileSync(pendientesFile, 'utf8');
      return JSON.parse(content);
    }

    return [];
  } catch (error) {
    logger.warn(`⚠️ [Pendientes] Error leyendo pendientes`, error.message);
    return [];
  }
}

function marcarCompletada(url, outputDir = './data') {
  try {
    const normalizedUrl = normalizeUrl(url);
    const pendientesFile = getPendientesFile(outputDir);

    // Eliminar de pendientes.json
    if (fs.existsSync(pendientesFile)) {
      let pendientes = JSON.parse(fs.readFileSync(pendientesFile, 'utf8'));

      pendientes = pendientes.filter((p) => p.url !== normalizedUrl);

      fs.writeFileSync(pendientesFile, JSON.stringify(pendientes, null, 2), 'utf8');
      logger.info(`✅ [Pendientes] URL eliminada: ${normalizedUrl}`);
    }

    // Eliminar del mapeo local también
    const mapeos = leerMapeosLocales(outputDir);
    if (mapeos[normalizedUrl]) {
      delete mapeos[normalizedUrl];
      fs.writeFileSync(getMapeosLocalesFile(outputDir), JSON.stringify(mapeos, null, 2), 'utf8');
      logger.info(`✅ [MapeosLocales] Mapeo eliminado: ${normalizedUrl}`);
    }
  } catch (error) {
    logger.error(`❌ [Pendientes] Error eliminando`, error.message);
  }
}

module.exports = {
  consultarMapeo,
  guardarUrlPendiente,
  leerPendientes,
  marcarCompletada,
  registrarPendienteServidor,
  eliminarPendienteServidor,
  leerMapeosLocales,
  guardarMapeoLocal,
  buscarMapeoLocal
};
