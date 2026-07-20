require('dotenv').config();

const config = require('../config');
const logger = require('../utiles/logger');
const { startPendingServer } = require('../servidor-pendientes');

async function main() {
  const server = await startPendingServer({
    port: config.frontPort,
    outputDir: config.outputDir
  });

  logger.info('Front standalone activo. Presiona Ctrl+C para salir.');

  const close = async () => {
    await server.close();
    process.exit(0);
  };

  process.on('SIGINT', close);
  process.on('SIGTERM', close);
}

main().catch((error) => {
  logger.error('No se pudo iniciar front standalone', error.message);
  process.exit(1);
});
