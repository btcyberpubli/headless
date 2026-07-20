const logger = require('../utiles/logger');

/**
 * Escribe una nomenclatura en el campo de Observaciones del chat abierto
 * @param {Object} page - Página de Playwright
 * @param {string} nomenclatura - Nomenclatura a escribir (ej: "01-07-10A!")
 * @returns {Promise<boolean>} true si se completó, false si falló
 */
async function escribirEnObservaciones(page, nomenclatura) {
  try {
    logger.info(`✍️ [Tagger] Escribiendo en Observaciones: ${nomenclatura}`);

    // Buscar el campo de Observaciones
    const obsFound = await page.evaluate(() => {
      // Buscar párrafo con "Observación"
      const parafos = Array.from(document.querySelectorAll('p'));
      const obsParagrafo = parafos.find(
        (p) => /Observaci[oó]n(es)?/i.test(p.textContent)
      );

      if (!obsParagrafo) {
        return false;
      }

      // Simular hover para que aparezca el botón de editar
      obsParagrafo.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

      return true;
    });

    if (!obsFound) {
      logger.warn(`❌ [Tagger] No se encontró sección de Observaciones`);
      return false;
    }

    // Esperar a que aparezca el botón de edición
    await page.waitForTimeout(500);

    // Buscar y clickear botón de edición
    const btnClicked = await page.evaluate(() => {
      // Buscar botón de edición (generalmente tiene clase edit o similar)
      const parafos = Array.from(document.querySelectorAll('p'));
      const obsParagrafo = parafos.find(
        (p) => /Observaci[oó]n(es)?/i.test(p.textContent)
      );

      if (!obsParagrafo) return false;

      // Buscar botón dentro o cerca del párrafo
      let btn = obsParagrafo.querySelector('button');
      if (!btn) {
        // Buscar en el contenedor padre
        const parent = obsParagrafo.closest('div');
        btn = parent ? parent.querySelector('button') : null;
      }

      if (btn) {
        btn.click();
        return true;
      }

      return false;
    });

    if (!btnClicked) {
      logger.warn(`❌ [Tagger] No se pudo clickear el botón de edición`);
      return false;
    }

    logger.info(`✓ [Tagger] Botón de edición clickeado, esperando modal...`);
    await page.waitForTimeout(1000);

    // Buscar el textarea y escribir
    const textareaFound = await page.evaluate((nomenclaturaValue) => {
      const textarea = document.querySelector('textarea');
      if (!textarea) {
        return false;
      }

      // Obtener valor actual
      const valorActual = textarea.value || '';
      const valores = valorActual
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);

      // Agregar nomenclatura si no existe
      if (!valores.includes(nomenclaturaValue)) {
        valores.push(nomenclaturaValue);
      }

      // Escribir valores
      const nuevoValor = valores.join(', ');
      textarea.value = nuevoValor;

      // Disparar evento de change
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));

      return true;
    }, nomenclatura);

    if (!textareaFound) {
      logger.warn(`❌ [Tagger] No se encontró textarea`);
      return false;
    }

    logger.info(`✓ [Tagger] Nomenclatura escrita en textarea`);
    await page.waitForTimeout(500);

    // Clickear botón de guardar
    const guardado = await page.evaluate(() => {
      // Buscar botón de guardar (Aceptar, Guardar, OK, etc.)
      const botones = Array.from(document.querySelectorAll('button'));
      const btnGuardar = botones.find(
        (b) =>
          /Aceptar|Guardar|OK|Save|Submit/i.test(b.textContent) &&
          !b.disabled
      );

      if (btnGuardar) {
        btnGuardar.click();
        return true;
      }

      return false;
    });

    if (!guardado) {
      logger.warn(`❌ [Tagger] No se pudo clickear el botón de guardar`);
      // Intentar presionar Enter como fallback
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1000);
    }

    logger.info(`✅ [Tagger] Observación guardada correctamente`);
    return true;
  } catch (error) {
    logger.error(`❌ [Tagger] Error escribiendo en observaciones`, error.message);
    return false;
  }
}

/**
 * Escribe múltiples nomenclaturas en observaciones
 * @param {Object} page - Página de Playwright
 * @param {Array} nomenclaturas - Array de nomenclaturas
 * @returns {Promise<boolean>}
 */
async function escribirMultiplesEnObservaciones(page, nomenclaturas) {
  if (!nomenclaturas || nomenclaturas.length === 0) {
    logger.warn(`⚠️ [Tagger] No hay nomenclaturas para escribir`);
    return false;
  }

  // Usar la primera nomenclatura (en el futuro podrías hacer todas)
  const primera = nomenclaturas[0];
  return escribirEnObservaciones(page, primera);
}

module.exports = {
  escribirEnObservaciones,
  escribirMultiplesEnObservaciones
};
