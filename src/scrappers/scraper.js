const fs = require('fs');
const path = require('path');
const logger = require('../utiles/logger');
const { generarNomenclaturaBase, completarNomenclatura } = require('../utiles/nomenclatura');
const {
  consultarMapeo,
  guardarUrlPendiente,
  marcarCompletada,
  eliminarPendienteServidor
} = require('../clientes/apiClient');
const { escribirEnObservaciones } = require('../automation/tagger');

const CARGA_PATTERNS = [
  'segui los pasos a continuacion para que tu acr3dit4ci0n se procese sin demoras',
  'segui los pasos a continuacion para que tu acr3ditacion se procese sin demoras',
  'segui los pasos a continuacion para que tu acr3dit4cion se procese sin demoras'
];

function ensureDirFor(filePath) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
}

function normalizarTexto(texto) {
  return (texto || '')
    .toLowerCase()
    .replace(/[áàäâ]/g, 'a')
    .replace(/[éèëê]/g, 'e')
    .replace(/[íìïî]/g, 'i')
    .replace(/[óòöô]/g, 'o')
    .replace(/[úùüû]/g, 'u')
    .replace(/[.,!?¿¡;:\-—–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getInboxLabelsForScope(scope = 'todos') {
  if (scope === 'cerrados') {
    return ['Cerradas', 'Cerrados', 'CERRADAS', 'CERRADOS'];
  }
  if (scope === 'usuarios') {
    return ['Usuarios', 'USUARIOS'];
  }
  return ['Todas', 'TODAS', 'Todos', 'TODOS'];
}

/**
 * Clickea la bandeja según el scope configurado y espera que cargue la lista.
 */
async function clickInboxByScopeAndWait(page, scope = 'todos') {
  const allLabels = ['Todas', 'TODAS', 'Todos', 'TODOS'];
  const closedLabels = ['Cerradas', 'Cerrados', 'CERRADAS', 'CERRADOS'];

  async function clickButtonWithLabels(labels, description) {
    logger.info(`Buscando boton(s) ${JSON.stringify(labels)} para ${description}...`);

    for (const label of labels) {
      logger.info(`Intentando localizar boton con texto exacto: "${label}" (${description})`);

      const result = await page.evaluate((targetLabel) => {
        const labelNormalized = String(targetLabel || '').trim().toLowerCase();
        const candidatos = Array.from(document.querySelectorAll('button, a, span, div[role="button"], [tabindex], [aria-label], [title]'));

        const isClickable = (el) => {
          if (!el || el.nodeType !== 1) return false;
          const tag = el.tagName.toLowerCase();
          return tag === 'button' || tag === 'a' || el.getAttribute('role') === 'button' || el.hasAttribute('tabindex');
        };

        const normalize = (el) => {
          const text = (el.textContent || '').trim().toLowerCase();
          const aria = String(el.getAttribute('aria-label') || '').trim().toLowerCase();
          const title = String(el.getAttribute('title') || '').trim().toLowerCase();
          const dataLabel = String(el.dataset?.label || '').trim().toLowerCase();
          const childAria = Array.from(el.querySelectorAll('[aria-label]'))
            .map((child) => String(child.getAttribute('aria-label') || '').trim().toLowerCase())
            .filter(Boolean)
            .join(' ');
          return [text, aria, title, dataLabel, childAria].filter(Boolean).join(' ');
        };

        const match = candidatos.find((el) => {
          const combined = normalize(el);
          return combined === labelNormalized || combined.startsWith(`${labelNormalized} `) || combined.includes(labelNormalized);
        });

        if (!match) {
          return { clicked: false };
        }

        let target = match;
        while (target && !isClickable(target)) {
          target = target.parentElement;
        }
        if (!target) target = match;

        const matched = {
          tag: match.tagName,
          text: (match.textContent || '').trim(),
          aria: String(match.getAttribute('aria-label') || '').trim(),
          title: String(match.getAttribute('title') || '').trim(),
          childAria: Array.from(match.querySelectorAll('[aria-label]'))
            .map((child) => String(child.getAttribute('aria-label') || '').trim())
            .filter(Boolean)
            .join(' '),
          clickedTag: target.tagName,
          clickedAria: String(target.getAttribute('aria-label') || '').trim(),
          clickedTitle: String(target.getAttribute('title') || '').trim(),
          clickedTabindex: target.getAttribute('tabindex') || ''
        };

        target.scrollIntoView({ behavior: 'instant', block: 'center' });
        target.click();
        return { clicked: true, matched };
      }, label);

      if (result.clicked) {
        logger.info(`Boton "${label}" clickeado para ${description}. Matched: ${JSON.stringify(result.matched)}. Esperando carga...`);
        await page.waitForTimeout(2500);
        return true;
      }

      try {
        logger.info(`Intento nativo Playwright: buscando boton "${label}" (${description})...`);
        const btnLocator = page.locator(`button:has-text("${label}"), [role="button"]:has-text("${label}")`).first();
        const visible = await btnLocator.isVisible({ timeout: 2500 }).catch(() => false);
        if (visible) {
          await btnLocator.scrollIntoViewIfNeeded();
          await btnLocator.click();
          logger.info(`Boton "${label}" clickeado (Playwright) para ${description}. Esperando carga...`);
          await page.waitForTimeout(2500);
          return true;
        }
      } catch (e) {
        logger.debug(`Playwright intento fallo para "${label}" (${description}): ${e.message}`);
      }

      try {
        logger.info(`Intento Playwright alternativo: buscando aria-label/title "${label}" (${description})...`);
        const altSelector = `[aria-label="${label}"], [title="${label}"]`;
        const altLocator = page.locator(altSelector).first();
        const visibleAlt = await altLocator.isVisible({ timeout: 2500 }).catch(() => false);
        if (visibleAlt) {
          const matchedValue = await altLocator.evaluate((el) => ({
            tag: el.tagName,
            text: el.textContent?.trim() || '',
            aria: el.getAttribute('aria-label') || '',
            title: el.getAttribute('title') || ''
          }));
          await altLocator.scrollIntoViewIfNeeded();
          await altLocator.click();
          logger.info(`Boton alternativo "${label}" clickeado (Playwright) para ${description}. Matched: ${JSON.stringify(matchedValue)}. Esperando carga...`);
          await page.waitForTimeout(2500);
          return true;
        }
      } catch (e) {
        logger.debug(`Playwright intento alternativo fallo para "${label}" (${description}): ${e.message}`);
      }

      await page.waitForTimeout(400);
    }

    logger.warn(`No se encontro ningun boton entre ${JSON.stringify(labels)} para ${description}.`);
    return false;
  }

  try {
    if (scope === 'cerrados') {
      logger.info('Scope cerrados: primero seleccionando Todas, luego Cerradas.');
      await clickButtonWithLabels(allLabels, 'bandeja Todas');
      await page.waitForTimeout(1500);
      await clickButtonWithLabels(closedLabels, 'filtro Cerradas');
      return;
    }

    const labelDescription = scope === 'usuarios' ? 'bandeja Usuarios' : 'bandeja Todas';
    await clickButtonWithLabels(scope === 'usuarios' ? ['Usuarios', 'USUARIOS'] : allLabels, labelDescription);
  } catch (error) {
    logger.warn(`Error intentando clickear inbox para scope=${scope}`, error.message);
  }
}

async function collectAllChatHandlesByScrolling(page, maxChats = 25) {
  logger.info('🔄 Colectando TODOS los chat handles mediante scroll...');

  let lastChatCount = 0;
  let noChangeCount = 0;
  let iteraciones = 0;
  const maxIteraciones = 30;
  let maxChatsDetected = 0;

  while (noChangeCount < 3 && iteraciones < maxIteraciones) {
    iteraciones++;

    await page.evaluate(() => {
      const selectors = ['.MuiBox-root.mui-16q2ue4', '.MuiBox-root.mui-2m10ek'];
      const container = selectors
        .map((selector) => document.querySelector(selector))
        .find(Boolean) || document.body;

      if (container && typeof container.scrollTop === 'number' && container.scrollHeight > container.clientHeight) {
        container.scrollTop = container.scrollHeight;
      }
    });

    await page.waitForTimeout(600);

    const chatCount = await page.evaluate(() => {
      const selectors = ['.MuiBox-root.mui-16q2ue4', '.MuiBox-root.mui-2m10ek'];
      const container = selectors
        .map((selector) => document.querySelector(selector))
        .find(Boolean) || document.body;

      const nodes = Array.from(container.querySelectorAll('p'))
        .filter((p) => (p.textContent || '').includes('🕐'))
        .map((p) => p.closest('div'))
        .filter(Boolean);

      return Array.from(new Set(nodes)).length;
    });

    maxChatsDetected = Math.max(maxChatsDetected, chatCount);
    logger.info(`   [${iteraciones}] Chats detectados: ${chatCount} (máx: ${maxChatsDetected})`);

    if (chatCount === lastChatCount) {
      noChangeCount++;
      logger.info(`   ⏳ Sin cambio (${noChangeCount}/3)`);
    } else {
      noChangeCount = 0;
    }

    lastChatCount = chatCount;
  }

  logger.info(`✅ [Scroll] Total máximo detectado: ${maxChatsDetected}`);
  return maxChatsDetected;
}

async function scrollChatListToTop(page) {
  await page.evaluate(() => {
    const container = document.querySelector('.MuiBox-root.mui-2m10ek') || document.querySelector('.MuiBox-root.mui-16q2ue4');
    if (container && typeof container.scrollTop === 'number') {
      container.scrollTop = 0;
    }
  });
  await page.waitForTimeout(600);
}

async function getFirstChatIndexes(page, maxChatsPerCycle) {
  await scrollChatListToTop(page);
  return page.evaluate((maxChats) => {
    const selectors = ['.MuiBox-root.mui-16q2ue4', '.MuiBox-root.mui-2m10ek'];
    const container = selectors
      .map((selector) => document.querySelector(selector))
      .find(Boolean) || document.body;

    const nodes = Array.from(container.querySelectorAll('p'))
      .filter((p) => (p.textContent || '').includes('🕐'))
      .map((p) => p.closest('div'))
      .filter(Boolean);

    return Array.from(new Set(nodes)).slice(0, maxChats).map((_, index) => index);
  }, maxChatsPerCycle);
}

async function getChatHandles(page, maxChatsPerCycle) {
  const handles = await page.evaluate((maxChats) => {
    const selectors = ['.MuiBox-root.mui-16q2ue4', '.MuiBox-root.mui-2m10ek'];
    const container = selectors
      .map((selector) => document.querySelector(selector))
      .find(Boolean) || document.body;

    const nodes = Array.from(container.querySelectorAll('p'))
      .filter((p) => (p.textContent || '').includes('🕐'))
      .map((p) => p.closest('div'))
      .filter(Boolean);

    return Array.from(new Set(nodes)).slice(0, maxChats).map((_, index) => index);
  }, maxChatsPerCycle);

  return handles;
}

async function collectDiagnostics(page) {
  return page.evaluate(() => {
    const byEmojiParagraph = Array.from(document.querySelectorAll('p'))
      .filter((p) => (p.textContent || '').includes('🕐')).length;

    const selectors = {
      allParagraphs: document.querySelectorAll('p').length,
      chatScrollContainerLegacy: document.querySelectorAll('.MuiBox-root.mui-2m10ek').length,
      messagesContainerLegacy: document.querySelectorAll('.MuiBox-root.mui-ylizsf').length,
      chatWindowLegacy: document.querySelectorAll('.mui-npbckn').length,
      messageItems: document.querySelectorAll('div[id^="message-"]').length,
      unreadBadges: document.querySelectorAll('[aria-label*="unread"], [aria-label*="sin leer"]').length,
      chatLinks: document.querySelectorAll('a[href*="team-inbox"]').length,
      emojiParagraphs: byEmojiParagraph
    };

    return {
      currentUrl: window.location.href,
      title: document.title,
      selectors
    };
  });
}

async function clickChatByIndex(page, index) {
  const clicked = await page.evaluate((i) => {
    const selectors = ['.MuiBox-root.mui-16q2ue4', '.MuiBox-root.mui-2m10ek'];
    const container = selectors
      .map((selector) => document.querySelector(selector))
      .find(Boolean) || document.body;

    if (container && typeof container.scrollTop === 'number') {
      container.scrollTop = 0;
    }

    const nodes = Array.from(container.querySelectorAll('p'))
      .filter((p) => (p.textContent || '').includes('🕐'))
      .map((p) => p.closest('div'))
      .filter(Boolean);

    const uniqueNodes = Array.from(new Set(nodes));
    const target = uniqueNodes[i];
    if (!target) return false;

    target.scrollIntoView({ behavior: 'instant', block: 'center' });
    target.click();
    return true;
  }, index);

  if (clicked) {
    logger.info(`Chat ${index} clickeado`);
    await page.waitForTimeout(1000);
  }
  return clicked;
}

async function scrollMessagesToTop(page) {
  await page.evaluate(async () => {
    const container = document.querySelector('.MuiBox-root.mui-ylizsf');
    if (!container) return;

    let previous = container.scrollTop;
    let noChangeCount = 0;

    for (let i = 0; i < 50; i += 1) {
      container.scrollTop = 0;
      await new Promise((resolve) => setTimeout(resolve, 150));

      const current = container.scrollTop;
      if (current === previous) {
        noChangeCount += 1;
        if (noChangeCount >= 3) break;
      } else {
        noChangeCount = 0;
      }

      previous = current;
    }
  });
}

async function extractChatData(page) {
  const data = await page.evaluate((patterns) => {
    const normalize = (text) => (text || '')
      .toLowerCase()
      .replace(/[áàäâ]/g, 'a')
      .replace(/[éèëê]/g, 'e')
      .replace(/[íìïî]/g, 'i')
      .replace(/[óòöô]/g, 'o')
      .replace(/[úùüû]/g, 'u')
      .replace(/[.,!?¿¡;:\-—–]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const result = {
      panel: null,
      urlsMeta: [],
      hasCaida: false,
      hasCargaMessage: false,
      firstTimestamp: null,
      scannedAt: new Date().toISOString()
    };

    const panelContainer = document.querySelector('div[aria-label="Asignar conversación"]');
    if (panelContainer) {
      const panelName = panelContainer.querySelector('p.MuiTypography-root.MuiTypography-body1.mui-1586szk');
      result.panel = panelName ? panelName.textContent.trim() : null;
    }

    if (!result.panel) {
      const candidate = Array.from(document.querySelectorAll('[class*="MuiTypography"], p, span, div'))
        .map((el) => (el.textContent || '').trim())
        .find((text) => text.toLowerCase().includes('panel') && text.length > 0 && text.length < 100);
      result.panel = candidate || null;
    }

    let messagesContainer = document.querySelector('.MuiBox-root.mui-ylizsf') || document.querySelector('[class*="mui-ylizsf"]');
    if (!messagesContainer) {
      messagesContainer = Array.from(document.querySelectorAll('div[class*="MuiBox"]'))
        .find((div) => div.querySelector('div[id^="message-"]'));
    }

    if (!messagesContainer) {
      return result;
    }

    const allText = (messagesContainer.innerText || messagesContainer.textContent || '').toLowerCase();
    result.hasCaida = allText.includes('business account locked');

    let messages = Array.from(messagesContainer.querySelectorAll('div[id^="message-"]'));
    if (messages.length === 0) {
      messages = Array.from(messagesContainer.querySelectorAll('div[class*="message"]'));
    }

    if (messages.length > 0) {
      const firstTimeBox = messages[0].querySelector('[aria-label]');
      result.firstTimestamp = firstTimeBox ? firstTimeBox.getAttribute('aria-label') : null;
    }

    const uniqueUrls = new Set();
    for (const message of messages) {
      const links = message.querySelectorAll('a[href]');
      for (const link of links) {
        const href = link.getAttribute('href') || '';
        if (href.startsWith('https://fb.me') || href.includes('instagram.com/p/')) {
          uniqueUrls.add(href);
        }
      }
    }
    result.urlsMeta = Array.from(uniqueUrls);

    const normalized = normalize(allText);
    result.hasCargaMessage = patterns.some((phrase) => normalized.includes(phrase));

    return result;
  }, CARGA_PATTERNS.map((x) => normalizarTexto(x)));

  return data;
}

async function selectUsuarioFilter(page, userName) {
  const normalizedName = String(userName || '').trim();
  if (!normalizedName) {
    return false;
  }

  logger.info(`👤 Seleccionando usuario: ${normalizedName}`);

  try {
    const selectedByDom = await page.evaluate((targetName) => {
      const normalize = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
      const wanted = normalize(targetName);

      // Si existe campo de búsqueda de usuarios, filtramos para acelerar el match.
      const searchInput = Array.from(document.querySelectorAll('input'))
        .find((input) => normalize(input.placeholder).includes('buscar usuario'));
      if (searchInput) {
        searchInput.focus();
        searchInput.value = targetName;
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        searchInput.dispatchEvent(new Event('change', { bubbles: true }));
      }

      const texts = Array.from(document.querySelectorAll('p,span,div,button,a'));
      const candidate = texts.find((el) => {
        const text = normalize(el.textContent);
        return text === wanted || text.startsWith(`${wanted} `);
      });

      if (!candidate) {
        return false;
      }

      const clickable = candidate.closest('button, [role="button"], a, .MuiBox-root') || candidate;
      clickable.scrollIntoView({ behavior: 'instant', block: 'center' });
      clickable.click();
      return true;
    }, normalizedName);

    if (selectedByDom) {
      await page.waitForTimeout(1300);
      return true;
    }
  } catch (error) {
    logger.warn(`Error seleccionando usuario ${normalizedName} por DOM`, error.message);
  }

  try {
    const locator = page.locator('button, [role="button"], div, a').filter({ hasText: normalizedName }).first();
    const visible = await locator.isVisible({ timeout: 2000 }).catch(() => false);
    if (visible) {
      await locator.click();
      await page.waitForTimeout(1300);
      return true;
    }
  } catch (error) {
    logger.warn(`Error seleccionando usuario ${normalizedName} por Playwright`, error.message);
  }

  logger.warn(`No se encontró el usuario en el panel: ${normalizedName}`);
  return false;
}

async function processChatIndexes(page, chatIndexes, config, output, meta = {}) {
  for (const index of chatIndexes) {
    try {
      const clicked = await clickChatByIndex(page, index);
      if (!clicked) {
        continue;
      }

      await page.waitForTimeout(2500);
      await page.waitForSelector('.mui-npbckn', { timeout: 12000 });
      await scrollMessagesToTop(page);
      await page.waitForTimeout(800);

      const chatData = await extractChatData(page);
      const chatInfo = { index, ...chatData, ...meta };

      // ===== LÓGICA DE NOMENCLATURA =====
      if (chatData.panel && chatData.urlsMeta && chatData.urlsMeta.length > 0) {
        const nomenclaturaBase = generarNomenclaturaBase(
          chatData.panel,
          {
            fullTimestamp: chatData.firstTimestamp,
            relativeTime: null,
            calculatedTime: null
          },
          {} // panelIdMap vacío por ahora, usa fallback
        );

        chatInfo.nomenclaturaBase = nomenclaturaBase;

        // Procesamos cada URL
        for (const url of chatData.urlsMeta) {
          try {
            logger.info(`📍 Procesando URL: ${url}`);

            // Consultar mapeo para obtener letra
            const letra = await consultarMapeo(url, config.outputDir || './data');

            if (letra) {
              // Si tiene letra, completar nomenclatura y escribir
              const nomenclaturaCompleta = completarNomenclatura(
                nomenclaturaBase,
                letra,
                chatData.hasCargaMessage
              );

              if (nomenclaturaCompleta) {
                chatInfo.nomenclaturaCompleta = nomenclaturaCompleta;

                // Intentar escribir en observaciones
                const escrito = await escribirEnObservaciones(page, nomenclaturaCompleta);
                chatInfo.tageoIntentado = true;
                chatInfo.tageoExitoso = escrito;

                if (escrito) {
                  marcarCompletada(url, config.outputDir || './data');
                  await eliminarPendienteServidor(url);
                  logger.info(`✅ Chat tagueado correctamente: ${nomenclaturaCompleta}`);
                  await page.waitForTimeout(1500);
                } else {
                  await guardarUrlPendiente(
                    url,
                    chatData.panel,
                    nomenclaturaBase,
                    config.outputDir || './data'
                  );
                  logger.warn(`⚠️ No se pudo escribir en observaciones`);
                }
              }
            } else {
              // Si no tiene letra, guardar en pendientes
              logger.info(`❌ No hay letra para: ${url} → guardando en pendientes`);
              await guardarUrlPendiente(
                url,
                chatData.panel,
                nomenclaturaBase,
                config.outputDir || './data'
              );

              chatInfo.pendiente = true;
              chatInfo.urlSinMapeo = url;
            }
          } catch (urlError) {
            logger.warn(`⚠️ Error procesando URL ${url}`, urlError.message);
            chatInfo.urlError = urlError.message;
          }
        }
      }

      output.chats.push(chatInfo);
    } catch (error) {
      logger.warn(`Error procesando chat ${index}`, error.message);
      output.chats.push({ index, ...meta, error: error.message, scannedAt: new Date().toISOString() });
    }
  }
}

async function runCycle(page, config) {
  const scope = config.effectiveScraperScope || config.scraperScope || 'todos';

  await page.goto(config.crmUrl, { waitUntil: 'networkidle', timeout: 60000 });

  // Espera activa: hasta que haya más de 10 párrafos en el DOM (React montó la UI)
  logger.info('Esperando que Clientify monte la interfaz...');
  try {
    await page.waitForFunction(
      () => document.querySelectorAll('p').length > 10,
      { timeout: 20000 }
    );
    logger.info('Interfaz cargada correctamente.');
  } catch (_) {
    logger.warn('Timeout esperando interfaz, procediendo igual...');
  }

  // Cerrar banner de "¿Tienes dudas?" si aparece (puede tapar elementos)
  try {
    const cerrarBanner = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
      const x = btns.find((b) => (b.textContent || '').trim() === '×' || (b.getAttribute('aria-label') || '').toLowerCase().includes('cerrar'));
      if (x) { x.click(); return true; }
      return false;
    });
    if (cerrarBanner) {
      logger.info('Banner de aviso cerrado.');
      await page.waitForTimeout(500);
    }
  } catch (_) {}

  // Seleccionar bandeja según scope del worker
  await clickInboxByScopeAndWait(page, scope);

  // Intentar confirmar que la bandeja cambió mostrando texto relacionado con el filtro
  try {
    const found = await page.waitForFunction((s) => {
      const needle = String(s || '').toLowerCase();
      const texts = Array.from(document.querySelectorAll('p,span,div'))
        .map((el) => String(el.textContent || '').toLowerCase());
      return texts.some((t) => t.includes(needle));
    }, { timeout: 5000 }, scope === 'cerrados' ? 'cerrad' : scope).catch(() => false);

    if (found) {
      logger.info(`Bandeja confirmada para scope=${scope}`);
    } else {
      logger.warn(`No se pudo confirmar visualmente la bandeja para scope=${scope}`);
    }
  } catch (e) {
    logger.warn(`Error confirmando bandeja ${scope}`, e.message);
  }

  // Guardar screenshot inmediato después de seleccionar bandeja
  try {
    const inboxScreenshotPath = path.join(
      path.dirname(config.outputFile),
      `${path.basename(config.outputFile, '.json')}-inbox-${scope}.png`
    );
    await page.screenshot({ path: inboxScreenshotPath, fullPage: false });
    logger.info('Screenshot inbox guardado en: ' + inboxScreenshotPath);
  } catch (e) {
    logger.warn('No se pudo guardar screenshot de inbox', e.message);
  }

  // ⭐ NUEVO: Contar todos los chats disponibles mediante scroll (virtualización)
  const totalChatCount = await collectAllChatHandlesByScrolling(page, config.maxChatsPerCycle);
  const chatIndexes = await getFirstChatIndexes(page, config.maxChatsPerCycle);

  // Screenshot DESPUÉS de la colección de chats
  try {
    const screenshotPath = path.join(
      path.dirname(config.outputFile),
      `${path.basename(config.outputFile, '.json')}-screenshot.png`
    );
    await page.screenshot({ path: screenshotPath, fullPage: false });
    logger.info('Screenshot guardado en: ' + screenshotPath);
  } catch (e) {
    logger.warn('No se pudo guardar screenshot', e.message);
  }

  const diagnostics = await collectDiagnostics(page);

  const output = {
    cycleAt: new Date().toISOString(),
    requestedScope: config.scraperScope || 'todos',
    scope,
    diagnostics,
    totalChatsDetected: totalChatCount,
    maxChatsPerCycle: config.maxChatsPerCycle,
    usersTargeted: [],
    usersProcessed: [],
    chats: []
  };

  if (scope === 'usuarios') {
    const targetUsers = Array.isArray(config.users)
      ? config.users.map((item) => String(item.name || '').trim()).filter(Boolean)
      : [];
    const selectedUsers = targetUsers.slice(0, Math.max(1, Number(config.maxUsersPerPass || 5)));
    output.usersTargeted = selectedUsers;

    if (selectedUsers.length === 0) {
      logger.warn('Scope usuarios activo pero no hay usuarios configurados. Procesando lista general.');
      output.totalChatsDetected = chatIndexes.length;
      logger.info(`Chats encontrados para ciclo: ${chatIndexes.length}`);
      await processChatIndexes(page, chatIndexes, config, output);
      return output;
    }

    for (const userName of selectedUsers) {
      const selected = await selectUsuarioFilter(page, userName);
      if (!selected) {
        output.usersProcessed.push({ user: userName, selected: false, chatsDetected: 0 });
        continue;
      }

      const userChatCount = await collectAllChatHandlesByScrolling(page, config.maxChatsPerCycle);
      const userChatIndexes = await getFirstChatIndexes(page, config.maxChatsPerCycle);
      output.totalChatsDetected += userChatIndexes.length;
      output.usersProcessed.push({
        user: userName,
        selected: true,
        chatsDetected: userChatCount
      });

      logger.info(`👤 [${userName}] Chats encontrados: ${userChatCount}`);
      await processChatIndexes(page, userChatIndexes, config, output, { userFilter: userName });
    }

    return output;
  }

  output.totalChatsDetected = totalChatCount;
  logger.info(`Chats encontrados para ciclo: ${totalChatCount}`);

  await processChatIndexes(page, chatIndexes, config, output);

  return output;
}

function writeCycleToFile(outputFile, cycleData) {
  ensureDirFor(outputFile);
  fs.writeFileSync(outputFile, JSON.stringify(cycleData, null, 2), 'utf8');
}

module.exports = {
  runCycle,
  writeCycleToFile
};
