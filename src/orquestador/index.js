require('dotenv').config();

const { chromium } = require('playwright-core');
const config = require('../config');
const logger = require('../utiles/logger');
const { startProfile, stopProfile } = require('../clientes/dolphinClient');
const { runCycle, writeCycleToFile } = require('../scrappers/scraper');
const { startPendingServer } = require('../servidor-pendientes');

let browser = null;
let context = null;
let page = null;
let running = true;
let pendingServer = null;

async function connectBrowser() {
  if (config.workerMode === 'dolphin') {
    const dolphin = await startProfile(config);
    const cdpUrl = `http://127.0.0.1:${dolphin.port}`;
    logger.info('Conectando al perfil Dolphin via CDP...', { cdpUrl });
    browser = await chromium.connectOverCDP(cdpUrl);
  } else {
    logger.info('Modo local activado: lanzando chromium local headless.');
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    });
  }

  context = browser.contexts()[0] || await browser.newContext();
  page = context.pages()[0] || await context.newPage();
}

async function disconnectBrowser({ stopDolphinProfile = false } = {}) {
  try {
    if (page) {
      await page.close();
    }
  } catch (error) {
    logger.warn('Error cerrando page', error.message);
  } finally {
    page = null;
  }

  try {
    if (context) {
      await context.close();
    }
  } catch (error) {
    logger.warn('Error cerrando context', error.message);
  } finally {
    context = null;
  }

  try {
    if (browser) {
      await browser.close();
    }
  } catch (error) {
    logger.warn('Error cerrando browser', error.message);
  } finally {
    browser = null;
  }

  if (stopDolphinProfile && config.workerMode === 'dolphin') {
    await stopProfile(config);
  }
}

async function ensureBrowserConnected() {
  if (page && context && browser) {
    return;
  }
  await connectBrowser();
}

async function shutdown() {
  running = false;

  try {
    if (pendingServer) {
      await pendingServer.close();
      pendingServer = null;
      logger.info('Servidor front de pendientes detenido.');
    }
  } catch (error) {
    logger.warn('Error cerrando servidor front', error.message);
  }

  await disconnectBrowser({ stopDolphinProfile: true });
}

function installSignalHandlers() {
  const onSignal = async (signal) => {
    logger.warn(`Senal recibida: ${signal}. Cerrando worker...`);
    await shutdown();
    process.exit(0);
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
}

async function loop() {
  let cycleCount = 0;

  while (running) {
    const start = Date.now();
    try {
      const modeSnapshot = config.refreshRuntimeConfig ? config.refreshRuntimeConfig() : null;
      if (modeSnapshot && modeSnapshot.enabled === false) {
        if (browser || context || page) {
          logger.info('Modo apagado desde front: cerrando browser y perfil Dolphin...');
          await disconnectBrowser({ stopDolphinProfile: true });
        }

        if (config.managedModeProcess) {
          logger.info('Modo deshabilitado: finalizando proceso gestionado por front.');
          break;
        }

        logger.info('Modo deshabilitado para este scope. Saltando ciclo.', {
          scope: config.scraperScope,
          workerIndex: config.userWorkerIndex,
          workersTotal: config.userWorkersTotal
        });

        const idleWait = Math.max(1000, Number(config.modeCheckIntervalMs || 3000));
        await new Promise((resolve) => setTimeout(resolve, idleWait));
        continue;
      } else {
        await ensureBrowserConnected();

        logger.info('Iniciando ciclo de scraping...', {
          scope: config.scraperScope,
          workerIndex: config.userWorkerIndex,
          workersTotal: config.userWorkersTotal,
          usersAsignados: Array.isArray(config.users) ? config.users.length : 0,
          usersTotalesConfigurados: modeSnapshot?.usersTotalConfigured
        });
        const cycleData = await runCycle(page, config);
        writeCycleToFile(config.outputFile, cycleData);
        cycleCount += 1;

        logger.info('Ciclo completado.', {
          ciclo: cycleCount,
          chatsProcesados: cycleData.chats.length,
          outputFile: config.outputFile
        });
      }
    } catch (error) {
      logger.error('Error en ciclo de scraping', error.message);

      // Ante errores de sesión/CDP, limpiamos estado para que el siguiente ciclo reconecte limpio.
      await disconnectBrowser({ stopDolphinProfile: false });
    }

    if (config.runOnce) {
      logger.info('RUN_ONCE=1 detectado: finalizando tras un ciclo.');
      break;
    }

    if (config.maxCycles > 0 && cycleCount >= config.maxCycles) {
      logger.info(`MAX_CYCLES alcanzado (${config.maxCycles}): finalizando worker.`);
      break;
    }

    const elapsed = Date.now() - start;
    const wait = Math.max(1000, config.pollIntervalMs - elapsed);
    logger.debug(`Esperando ${wait}ms para el siguiente ciclo...`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

async function main() {
  logger.info('Inicializando worker headless...', {
    scraperScope: config.scraperScope,
    workerMode: config.workerMode,
    dolphinProfileId: config.dolphinProfileId,
    userWorkerIndex: config.userWorkerIndex,
    userWorkersTotal: config.userWorkersTotal,
    modeCheckIntervalMs: config.modeCheckIntervalMs,
    crmUrl: config.crmUrl,
    pollIntervalMs: config.pollIntervalMs,
    maxChatsPerCycle: config.maxChatsPerCycle,
    runOnce: config.runOnce,
    maxCycles: config.maxCycles
  });

  installSignalHandlers();

  if (config.frontEnabled) {
    pendingServer = await startPendingServer({
      port: config.frontPort,
      outputDir: config.outputDir
    });
  }

  await loop();
  await shutdown();
}

main().catch(async (error) => {
  logger.error('Fallo fatal del worker', error.message);
  await shutdown();
  process.exit(1);
});
