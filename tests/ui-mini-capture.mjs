import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'scene3d', 'package.json'));
const puppeteer = require('puppeteer-core');
const baseUrl = process.env.UI_CAPTURE_URL || 'http://127.0.0.1:8781';
const browserPath = process.env.BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const outputDir = path.join(root, 'tests', 'ui-visual', 'mini-review');
const reportPath = path.join(outputDir, 'report.json');
const caseTimeout = 60_000;

const viewports = [
  { name: 'landscape-1280x720', width: 1280, height: 720 },
  { name: 'portrait-390x844', width: 390, height: 844 },
  { name: 'short-landscape-844x390', width: 844, height: 390 },
  { name: 'small-320x568', width: 320, height: 568 },
];

const pages = [
  { key: 'blackjack', file: 'blackjack.html', base: '.game-area', dialogs: [
    { key: 'bankruptcy', selector: '.bankruptcy-dialog', action: 'blackjack-bankruptcy' },
  ] },
  { key: 'battle', file: 'turn-based-battle-new.html', base: '.player-status-area', dialogs: [
    { key: 'stats', selector: '#stats-modal .modal-content', action: 'battle-stats' },
    { key: 'items', selector: '#item-modal .item-modal-content', action: 'battle-items' },
    { key: 'confirm', selector: '#confirm-modal .modal-content', action: 'battle-confirm' },
    { key: 'exit', selector: '#exit-battle-overlay .modal-content', action: 'battle-exit' },
    { key: 'game-over', selector: '#game-over-modal .modal-content', action: 'battle-game-over' },
    { key: 'battle-log', selector: '#log-dropdown', action: 'battle-log' },
    { key: 'field-effect', selector: '#field-effect-dropdown', action: 'battle-field-effect' },
  ] },
  { key: 'farm', file: 'farm.html', base: '#grid', dialogs: [
    { key: 'exit', selector: '#exitOverlay .exit-dialog', action: 'farm-exit' },
    { key: 'alert', selector: '#uiOverlay .exit-dialog', action: 'farm-alert' },
    { key: 'confirm', selector: '#uiOverlay .exit-dialog', action: 'farm-confirm' },
    { key: 'event-rain', selector: '#eventOverlay .event-popup', action: 'farm-event' },
    { key: 'shop', selector: '#shopOverlay .shop', action: 'farm-shop' },
    { key: 'seed-choice', selector: '#popup .popover', action: 'farm-seed-choice' },
    { key: 'batch-actions', selector: '#batch-dropdown', action: 'farm-batch-actions' },
  ] },
  { key: 'alchemy', file: 'alchemy.html', base: '.game-container', dialogs: [
    { key: 'exit', selector: '#exitOverlay .exit-dialog', action: 'alchemy-exit' },
    { key: 'event', selector: '#event-modal', action: 'alchemy-event' },
    { key: 'shop', selector: '#shop-modal-overlay .modal', action: 'alchemy-shop' },
    { key: 'inventory', selector: '#inventory-modal-overlay .modal', action: 'alchemy-inventory' },
    { key: 'herb-choice', selector: '#herb-modal-overlay .modal', action: 'alchemy-herb-choice' },
  ] },
  { key: 'worldmap', file: 'world_map.html', base: '.map-background', dialogs: [
    { key: 'location', selector: '#locationModal > .modal-content', action: 'worldmap-location' },
    { key: 'npc-list', selector: '#locationModal > .modal-content', action: 'worldmap-npc-list' },
  ] },
];

function makeRegexFilter(envName) {
  const source = process.env[envName]?.trim();
  if (!source) return { source: null, test: () => true };
  try {
    const regex = new RegExp(source, 'i');
    return { source, test: value => regex.test(value) };
  } catch (error) {
    throw new Error(`${envName} must be a valid regular expression: ${error.message}`);
  }
}

const miniFilter = makeRegexFilter('MINI_FILTER');
const viewportFilter = makeRegexFilter('MINI_VIEWPORT_FILTER');
const selectedPages = pages.filter(target => miniFilter.test(target.key));
const selectedViewports = viewports.filter(viewport => viewportFilter.test(`${viewport.name} ${viewport.width}x${viewport.height}`));
const failures = [];
const cleanupWarnings = [];
const results = [];
let browser = null;
let expectedCases = 0;
let completedCases = 0;
let currentCase = 'startup';

const report = {
  startedAt: new Date().toISOString(),
  completedAt: null,
  status: 'running',
  baseUrl,
  filters: { MINI_FILTER: miniFilter.source, MINI_VIEWPORT_FILTER: viewportFilter.source },
  viewports: selectedViewports,
  targets: selectedPages.map(target => target.key),
  expectedCases: 0,
  completedCases: 0,
  screenshotCount: 0,
  failingChecks: failures,
  cleanupWarnings,
  pageErrors: [],
  captures: results,
};

async function writeProgress() {
  report.completedCases = completedCases;
  report.screenshotCount = results.filter(row => row.screenshot).length;
  report.failingChecks = failures;
  report.cleanupWarnings = cleanupWarnings;
  report.pageErrors = results.flatMap(row => (row.errors || []).map(message => ({ page: row.page, viewport: row.viewport, kind: row.kind, message })));
  report.captures = results;
  await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
}

function caseError(error, label) {
  const text = error?.stack || error?.message || String(error);
  return /timeout/i.test(text) ? `TIMEOUT after ${caseTimeout}ms [${label}]: ${text}` : `[${label}]: ${text}`;
}

async function closePageSafely(page, label) {
  if (!page) return;
  try {
    if (!page.isClosed()) await page.close({ runBeforeUnload: false });
  } catch (error) {
    const warning = `${label}: page close ignored: ${error?.message || error}`;
    cleanupWarnings.push(warning);
    console.warn(`[CLEANUP] ${warning}`);
  }
}

function attachPageErrors(page) {
  const errors = [];
  const onPageError = error => errors.push(error.message);
  const onConsole = message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); };
  const onRequestFailed = request => errors.push(`request failed: ${request.url()} ${request.failure()?.errorText || ''}`);
  const onResponse = response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('requestfailed', onRequestFailed);
  page.on('response', onResponse);
  return {
    errors,
    dispose() {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
      page.off('requestfailed', onRequestFailed);
      page.off('response', onResponse);
    },
  };
}

// Reuse one Page per target/viewport. Every case navigates afresh so page JS and
// overlays start clean; failed navigation closes the page before the next case.
async function makePage(target, viewport, theme = 'ancient', reusablePage = null) {
  let page = reusablePage;
  if (!page || page.isClosed()) page = await browser.newPage();
  page.setDefaultTimeout(caseTimeout);
  page.setDefaultNavigationTimeout(caseTimeout);
  await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: 1 });
  const listenerSet = attachPageErrors(page);
  const suffix = `?theme=${theme}&miniVisualReview=${Date.now()}`;
  try {
    await page.goto(`${baseUrl}/${target.file}${suffix}`, { waitUntil: 'domcontentloaded', timeout: caseTimeout });
    await page.evaluate(async () => {
      await Promise.race([document.fonts?.ready, new Promise(resolve => setTimeout(resolve, 1800))]);
    });
    await new Promise(resolve => setTimeout(resolve, 250));
    return { page, ...listenerSet };
  } catch (error) {
    error.reviewPage = page;
    error.reviewErrors = listenerSet.errors;
    error.reviewDispose = listenerSet.dispose;
    throw error;
  }
}

async function showDialog(page, action) {
  await page.evaluate(actionKey => {
    switch (actionKey) {
      case 'blackjack-bankruptcy':
        showBankruptcyDialog();
        break;
      case 'battle-stats':
        showStatsModal('player');
        break;
      case 'battle-items':
        openItemModal();
        break;
      case 'battle-confirm':
        document.getElementById('confirm-modal').style.display = 'flex';
        break;
      case 'battle-exit':
        document.getElementById('exit-battle-overlay').style.display = 'flex';
        break;
      case 'battle-game-over':
        document.getElementById('game-over-title').textContent = '本局结束';
        document.getElementById('game-over-message').textContent = '战斗已经结束';
        document.getElementById('game-over-modal').style.display = 'flex';
        break;
      case 'battle-log':
        toggleLogDropdown();
        break;
      case 'battle-field-effect':
        toggleFieldEffectDropdown({ stopPropagation() {} });
        break;
      case 'farm-exit':
        document.getElementById('btnExitFarm').click();
        break;
      case 'farm-alert':
        showAlert('作物长势良好，收获已记入账册。');
        break;
      case 'farm-confirm':
        showConfirm('本周安排已经完成，是否继续？');
        break;
      case 'farm-event':
        showEventPopup('rain', '雨水充沛', '这一周雨水充沛，作物长势良好！<br>所有作物成熟度额外+1');
        break;
      case 'farm-shop':
        openShop();
        break;
      case 'farm-seed-choice':
        openSeedPopup({ x: innerWidth / 2, y: innerHeight / 2, r: 0, c: 0 });
        break;
      case 'farm-batch-actions':
        document.getElementById('batch-dropdown').classList.add('show');
        break;
      case 'alchemy-exit':
        document.getElementById('btnExitAlchemy').click();
        break;
      case 'alchemy-event':
        showEventModal({ icon: '🌧️', name: '灵雨', desc: '丹炉周围灵气充盈。', effectDesc: '品质提升' });
        break;
      case 'alchemy-shop':
        openShopModal();
        break;
      case 'alchemy-inventory':
        openInventoryModal();
        break;
      case 'alchemy-herb-choice':
        openHerbModal();
        break;
      case 'worldmap-location':
        showLocationInfo('伊州');
        break;
      case 'worldmap-npc-list':
        showLocationInfo('伊州');
        showNPCList();
        break;
      default:
        throw new Error(`Unknown dialog action: ${actionKey}`);
    }
  }, action);
}

async function record(page, target, viewport, kind, errors, selector, theme = 'ancient') {
  const relative = path.join(target.key, `${viewport.name}--${theme}--${kind}.png`);
  const filepath = path.join(outputDir, relative);
  const measurements = await page.evaluate(selectorArg => {
    const el = selectorArg ? document.querySelector(selectorArg) : null;
    if (!el) {
      return {
        title: document.title,
        bodyClass: document.body.className,
        bodyFont: getComputedStyle(document.body).fontFamily,
        fontLoaded: document.fonts?.check('16px "Fusion Pixel UI"') || false,
        viewport: { width: innerWidth, height: innerHeight, htmlWidth: document.documentElement.scrollWidth, htmlHeight: document.documentElement.scrollHeight, overflowX: document.documentElement.scrollWidth > innerWidth, overflowY: document.documentElement.scrollHeight > innerHeight },
        selectorExists: false,
        node: null,
      };
    }
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const ancestorVisible = node => {
      for (let current = node; current && current.nodeType === Node.ELEMENT_NODE; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) <= 0) return false;
      }
      try { return typeof el.checkVisibility !== 'function' || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true }); }
      catch (_error) { return true; }
    };
    const visible = ancestorVisible(el) && rect.width > 0 && rect.height > 0;
    const box = { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height), right: Math.round(rect.right), bottom: Math.round(rect.bottom) };
    const withinViewport = { left: box.x >= 0, top: box.y >= 0, right: box.right <= innerWidth, bottom: box.bottom <= innerHeight };
    const actionSelector = '.modal-footer button, .modal-actions button, .modal-buttons button, .item-modal-footer button, .event-confirm, .event-close-btn, .bankruptcy-dialog button, #modalFooter button, .exit-dialog .actions button, #uiActions button, #popup .popover button';
    const isReachableByScroll = button => {
      for (let parent = button.parentElement; parent && parent !== el.parentElement; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        const scrollY = /(auto|scroll|overlay)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight + 1;
        const scrollX = /(auto|scroll|overlay)/.test(style.overflowX) && parent.scrollWidth > parent.clientWidth + 1;
        if (scrollY || scrollX) return true;
        if (parent === el) break;
      }
      return false;
    };
    const clippedButtons = [...el.querySelectorAll(actionSelector)].filter(button => {
      const style = getComputedStyle(button);
      const b = button.getBoundingClientRect();
      const buttonVisible = style.display !== 'none' && style.visibility !== 'hidden' && b.width > 0 && b.height > 0;
      if (!buttonVisible || isReachableByScroll(button)) return false;
      return b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight;
    }).map(button => ({ label: button.innerText.trim(), rect: button.getBoundingClientRect().toJSON() }));
    return {
      title: document.title,
      bodyClass: document.body.className,
      bodyFont: getComputedStyle(document.body).fontFamily,
      fontLoaded: document.fonts?.check('16px "Fusion Pixel UI"') || false,
      viewport: { width: innerWidth, height: innerHeight, htmlWidth: document.documentElement.scrollWidth, htmlHeight: document.documentElement.scrollHeight, overflowX: document.documentElement.scrollWidth > innerWidth, overflowY: document.documentElement.scrollHeight > innerHeight },
      selectorExists: true,
      node: { visible, rect: box, withinViewport, background: cs.backgroundColor, color: cs.color, border: cs.borderColor, radius: cs.borderRadius, scroll: { clientWidth: el.clientWidth, scrollWidth: el.scrollWidth, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }, clippedButtons },
    };
  }, selector);
  const pixelAlchemyStart = target.key === 'alchemy' && theme === 'pixel' && kind === 'base'
    ? await page.evaluate(() => {
        const button = document.getElementById('start-alchemy-btn');
        if (!button) return null;
        const sample = () => {
          const rect = button.getBoundingClientRect();
          const style = getComputedStyle(button);
          const radius = style.borderTopLeftRadius;
          return {
            text: button.textContent.trim(),
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            roundness: radius.endsWith('%') ? parseFloat(radius) / 100 : parseFloat(radius) / Math.max(1, Math.min(rect.width, rect.height)),
            radius,
            font: style.fontFamily,
            backgroundImage: style.backgroundImage,
            visible: button.checkVisibility(),
          };
        };
        const pixel = sample();
        document.body.classList.remove('ui-style-pixel');
        document.body.classList.add('ui-style-ancient');
        const ancient = sample();
        document.body.classList.remove('ui-style-ancient');
        document.body.classList.add('ui-style-pixel');
        return {
          ...pixel,
          fontLoaded: document.fonts?.check('16px "Fusion Pixel UI"') || false,
          geometryMatchesAncient: ['x', 'y', 'width', 'height'].every(key => Math.abs(pixel[key] - ancient[key]) < 1) && pixel.radius === ancient.radius && pixel.backgroundImage === ancient.backgroundImage,
          ancientFont: ancient.font,
          ancient,
        };
      })
    : null;
  const row = { page: target.key, viewport: viewport.name, theme, kind, screenshot: null, selector, ...measurements, ...(pixelAlchemyStart ? { pixelAlchemyStart } : {}), errors: [...errors] };
  if (!row.selectorExists) failures.push(`${target.key}/${viewport.name}/${kind}: selector not found: ${selector}`);
  else if (!row.node.visible) failures.push(`${target.key}/${viewport.name}/${kind}: target is not visible: ${selector}`);
  if (theme === 'pixel' && (!row.bodyClass.split(/\s+/).includes('ui-style-pixel') || !row.bodyFont.includes('Fusion Pixel UI') || !row.fontLoaded)) failures.push(`${target.key}/${viewport.name}/${kind}: pixel theme or Fusion Pixel UI font is not applied`);
  if (row.pixelAlchemyStart && (!row.pixelAlchemyStart.visible || Math.abs(row.pixelAlchemyStart.width - row.pixelAlchemyStart.height) > 1 || Math.abs(row.pixelAlchemyStart.roundness - 0.5) > 0.02 || !row.pixelAlchemyStart.font.includes('Fusion Pixel UI') || !row.pixelAlchemyStart.fontLoaded || !row.pixelAlchemyStart.backgroundImage.includes('radial-gradient') || !row.pixelAlchemyStart.geometryMatchesAncient || row.pixelAlchemyStart.font === row.pixelAlchemyStart.ancientFont)) failures.push(`${target.key}/${viewport.name}/${kind}: pixel alchemy start button must match ancient circular geometry while retaining pixel glyphs`);
  if (row.node?.clippedButtons?.length) failures.push(`${target.key}/${viewport.name}/${kind}: action buttons outside viewport (${row.node.clippedButtons.map(button => button.label || '(无标题)').join(', ')})`);
  await mkdir(path.dirname(filepath), { recursive: true });
  await page.screenshot({ path: filepath, fullPage: false, timeout: caseTimeout });
  row.screenshot = path.relative(root, filepath);
  results.push(row);
  await writeProgress();
  return row;
}

async function recordCaseFailure(label, target, viewport, kind, error, errors = [], theme = 'ancient') {
  const message = caseError(error, label);
  failures.push(message);
  results.push({ page: target.key, viewport: viewport.name, theme, kind, status: 'error', screenshot: null, error: message, errors: [...errors] });
  completedCases++;
  console.error(`[FAIL ${completedCases}/${expectedCases}] ${message}`);
  await writeProgress();
}

function caseList() {
  const cases = [];
  for (const target of selectedPages) {
    for (const viewport of selectedViewports) {
      cases.push({ target, viewport, kind: 'base', selector: target.base, theme: 'ancient' });
      cases.push({ target, viewport, kind: 'base', selector: target.base, theme: 'pixel' });
      for (const dialog of target.dialogs) cases.push({ target, viewport, kind: `dialog-${dialog.key}`, selector: dialog.selector, action: dialog.action, theme: 'ancient' });
      if (target.key === 'blackjack') cases.push({ target, viewport, kind: 'dialog-bankruptcy', selector: '.bankruptcy-dialog', action: 'blackjack-bankruptcy', theme: 'flat' });
    }
  }
  return cases;
}

let cases = [];
try {
  cases = caseList();
  expectedCases = cases.length;
  report.expectedCases = expectedCases;
  if (!selectedPages.length) failures.push(`MINI_FILTER matched no target; available keys: ${pages.map(page => page.key).join(', ')}`);
  if (!selectedViewports.length) failures.push(`MINI_VIEWPORT_FILTER matched no viewport; available names: ${viewports.map(viewport => viewport.name).join(', ')}`);
  await mkdir(outputDir, { recursive: true });
  await writeProgress();
  if (!cases.length) {
    report.status = 'failed';
    report.completedAt = new Date().toISOString();
    await writeProgress();
    console.error(JSON.stringify({ status: report.status, failingChecks: failures }, null, 2));
    process.exitCode = 1;
  } else {
    try {
      browser = await puppeteer.launch({
        executablePath: browserPath,
        headless: true,
        args: ['--no-sandbox', '--disable-gpu', '--disable-background-networking', '--disable-component-update', '--no-first-run', '--mute-audio'],
      });
    } catch (error) {
      currentCase = 'browser launch';
      failures.push(caseError(error, currentCase));
      report.status = 'failed';
      report.completedAt = new Date().toISOString();
      await writeProgress();
      throw error;
    }

    let reusablePage = null;
    let activeGroup = '';
    for (let index = 0; index < cases.length; index++) {
      const testCase = cases[index];
      const label = `${testCase.target.key}/${testCase.viewport.name}/${testCase.theme}/${testCase.kind}`;
      currentCase = label;
      const group = `${testCase.target.key}/${testCase.viewport.name}`;
      if (activeGroup && group !== activeGroup) {
        await closePageSafely(reusablePage, activeGroup);
        reusablePage = null;
      }
      activeGroup = group;
      console.log(`[${index + 1}/${cases.length}] ${label}`);

      let pageContext = null;
      let pageForCleanup = reusablePage;
      let recordedRow = null;
      try {
        pageContext = await makePage(testCase.target, testCase.viewport, testCase.theme, reusablePage);
        reusablePage = pageContext.page;
        pageForCleanup = reusablePage;
        if (testCase.action) await showDialog(pageContext.page, testCase.action);
        if (testCase.kind.startsWith('dialog-')) await new Promise(resolve => setTimeout(resolve, 220));
        const row = await record(pageContext.page, testCase.target, testCase.viewport, testCase.kind, pageContext.errors, testCase.selector, testCase.theme);
        recordedRow = row;

        if (testCase.theme === 'flat' && testCase.target.key === 'blackjack') {
          const flatState = await pageContext.page.$eval('#bankruptcy-overlay', element => ({ open: element.classList.contains('is-open'), ariaHidden: element.getAttribute('aria-hidden') }));
          row.flatOverlay = flatState;
          if (!flatState.open || flatState.ariaHidden !== 'false') failures.push(`${label}: flat bankruptcy did not open or update aria-hidden`);
          await pageContext.page.click('#bankruptcy-overlay button', { timeout: caseTimeout });
          row.flatCloseWorks = await pageContext.page.$eval('#bankruptcy-overlay', element => !element.classList.contains('is-open') && element.getAttribute('aria-hidden') === 'true');
          if (!row.flatCloseWorks) failures.push(`${label}: flat bankruptcy close did not work`);
          await writeProgress();
        }
        completedCases++;
        await writeProgress();
        console.log(`[OK ${completedCases}/${expectedCases}] ${label}${row.screenshot ? ` -> ${row.screenshot}` : ''}`);
      } catch (error) {
        const failedPage = error.reviewPage || pageForCleanup;
        const failedErrors = error.reviewErrors || pageContext?.errors || [];
        if (error.reviewDispose) error.reviewDispose();
        if (pageContext?.dispose) pageContext.dispose();
        if (recordedRow) {
          const message = caseError(error, label);
          failures.push(message);
          recordedRow.postCaptureError = message;
          completedCases++;
          console.error(`[CHECK FAIL ${completedCases}/${expectedCases}] ${message}`);
          try { await writeProgress(); } catch (writeError) { console.error(`Unable to persist post-capture check: ${writeError?.message || writeError}`); }
        } else {
          await recordCaseFailure(label, testCase.target, testCase.viewport, testCase.kind, error, failedErrors, testCase.theme);
        }
        await closePageSafely(failedPage, label);
        if (reusablePage === failedPage) reusablePage = null;
      } finally {
        pageContext?.dispose();
      }
    }
    await closePageSafely(reusablePage, activeGroup || 'final');
    if (failures.length || report.pageErrors.length) report.status = 'failed';
    else report.status = 'passed';
    report.completedAt = new Date().toISOString();
    await writeProgress();
    console.log(JSON.stringify({ status: report.status, outputDir: path.relative(root, outputDir), report: path.relative(root, reportPath), screenshotCount: report.screenshotCount, completedCases, expectedCases, failingChecks: failures.length, pageErrorCount: report.pageErrors.length }, null, 2));
    if (report.status !== 'passed') process.exitCode = 1;
  }
} catch (error) {
  if (report.status === 'running') report.status = 'failed';
  report.completedAt ||= new Date().toISOString();
  if (!failures.some(message => message.includes(String(error?.message || error)))) failures.push(caseError(error, currentCase));
  try { await writeProgress(); } catch (writeError) { console.error(`Unable to persist report: ${writeError?.message || writeError}`); }
  console.error(caseError(error, currentCase));
  process.exitCode = 1;
} finally {
  if (browser) {
    try { await browser.close(); }
    catch (error) {
      const warning = `browser close ignored: ${error?.message || error}`;
      cleanupWarnings.push(warning);
      console.warn(`[CLEANUP] ${warning}`);
      try { await writeProgress(); } catch (_writeError) { /* retain screenshots and prior report */ }
    }
  }
}
