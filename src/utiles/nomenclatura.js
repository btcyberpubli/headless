const logger = require('./logger');

function generarNomenclaturaBase(panelName, timeInfo, panelIdMap = {}) {
  let dia, mes;

  if (timeInfo && timeInfo.fullTimestamp) {
    const match = timeInfo.fullTimestamp.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (match) {
      dia = match[1].padStart(2, '0');
      mes = match[2].padStart(2, '0');
    }
  }

  if (!dia || !mes) {
    const now = new Date();
    dia = String(now.getDate()).padStart(2, '0');
    mes = String(now.getMonth() + 1).padStart(2, '0');
  }

  const panelId = panelIdMap[panelName] || panelNameToId(panelName) || '0';

  const base = `${dia}-${mes}-${panelId}`;
  logger.info(`📝 Nomenclatura base generada: ${base} (Panel: ${panelName})`);

  return base;
}

function panelNameToId(panelName) {
  const mapa = {
    'Panel Fortu': '10',
    'Panel Scarlett': '12',
    'Panel Oporto': '1',
    'Goatgaming': '10',
    'ThiagoP': '12',
    'Oporto': '1'
  };

  const normalizado = panelName.toLowerCase().trim();
  for (const [key, value] of Object.entries(mapa)) {
    if (normalizado.includes(key.toLowerCase())) {
      return value;
    }
  }

  return null;
}

function completarNomenclatura(nomenclaturaBase, letra, tieneCarga = false) {
  if (!letra) {
    logger.warn(`⚠️ No hay letra para completar nomenclatura`);
    return null;
  }

  const conLetra = `${nomenclaturaBase}${letra}`;
  const final = tieneCarga ? `${conLetra}!` : conLetra;

  logger.info(`✅ Nomenclatura completa: ${final}`);
  return final;
}

module.exports = {
  generarNomenclaturaBase,
  completarNomenclatura,
  panelNameToId
};
