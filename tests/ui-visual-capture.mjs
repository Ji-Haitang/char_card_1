import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

/**
 * Browser-only visual capture for the real game fixture.
 *
 * This intentionally lives in tests/: it drives the shipped index.html and does
 * not add test-only CSS/classes or mutate product files.  The fixture enters
 * index.html with the same new-game intent used by the standalone start screen,
 * then applies the actual UI/layout functions before each capture.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'scene3d', 'package.json'));
const puppeteer = require('puppeteer-core');

const baseUrl = (process.env.UI_CAPTURE_URL || 'http://127.0.0.1:8781').replace(/\/$/, '');
const browserPath = process.env.BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const waitMs = Number.isFinite(Number(process.env.UI_CAPTURE_WAIT_MS))
  ? Math.max(0, Number(process.env.UI_CAPTURE_WAIT_MS))
  : 300;
const outputDir = process.env.UI_CAPTURE_OUTPUT
  ? path.resolve(root, process.env.UI_CAPTURE_OUTPUT)
  : path.join(root, 'tests', 'ui-visual', 'rouge-review');
const reportPath = path.join(outputDir, 'ui-visual-report.json');

function optionalRegex(name) {
  const value = process.env[name];
  if (!value) return null;
  try { return new RegExp(value); }
  catch (error) { throw new Error(`Invalid ${name}: ${error.message}`); }
}

let filter = optionalRegex('UI_CAPTURE_FILTER');
const kindFilter = optionalRegex('UI_CAPTURE_KIND');
const actionFilter = optionalRegex('UI_CAPTURE_ACTION');
const viewportFilter = optionalRegex('UI_CAPTURE_VIEWPORT');

const dimensions = {
  desktop: { width: 1280, height: 720, layoutMode: 1 },
  phonePortrait: { width: 390, height: 844, layoutMode: 0 },
  phoneLandscape: { width: 844, height: 390, layoutMode: 1 },
  phoneSmall: { width: 320, height: 568, layoutMode: 0 },
};

const creation = {
  n: '侠客',
  d: 'normal',
  t: { 根骨: 20, 悟性: 15, 心性: 35, 魅力: 10 },
  s: { 武学: 40, 学识: 40, 声望: 20, 金钱: 1500 },
  bg: 'A',
  inv: { 胡饼: 5, 小麦种子: 5 },
};
const gameUrl = `${baseUrl}/index.html?intent=newGame&creation=${encodeURIComponent(JSON.stringify(creation))}`;
const startUrl = `${baseUrl}/start-screen-noST.html`;

const mainTarget = (name, dimension, action) => ({
  name: `main-${name}-${dimension.width}x${dimension.height}`,
  kind: 'main',
  action,
  ...dimension,
  url: gameUrl,
});
const startTarget = (step, dimension) => ({
  name: `start-${step}-${dimension.width}x${dimension.height}`,
  kind: 'start',
  startStep: step,
  ...dimension,
  url: startUrl,
});

const targets = [];
const allDimensions = Object.values(dimensions);
for (const dimension of allDimensions) {
  // Core pages are deliberately captured at all four viewport sizes.
  targets.push(
    mainTarget('map', dimension, 'map'),
    mainTarget('scene-houshan', dimension, 'scene-houshan'),
    mainTarget('stats', dimension, 'stats'),
    mainTarget('relationships', dimension, 'relationships'),
    mainTarget('inventory', dimension, 'inventory'),
    mainTarget('equipment', dimension, 'equipment'),
    mainTarget('skills', dimension, 'skills'),
    mainTarget('tasks', dimension, 'tasks'),
  );
}
for (const dimension of [dimensions.desktop, dimensions.phonePortrait]) {
  for (const tab of ['switches', 'difficulty', 'summary', 'recall', 'prompts']) {
    targets.push(mainTarget(`settings-${tab}`, dimension, `settings-${tab}`));
  }
  targets.push(
    mainTarget('location-popup', dimension, 'location-popup'),
    mainTarget('saves', dimension, 'saves'),
    mainTarget('auto-saves', dimension, 'auto-saves'),
    mainTarget('confirm', dimension, 'confirm'),
    mainTarget('ai-config', dimension, 'ai-config'),
    mainTarget('prompt-editor', dimension, 'prompt-editor'),
    ...['trading-food','trading-weapon','last-input','history-summary','pipeline-log','difficulty-modal','cheat','music','font','skill-library','bounty','sidequests'].map(action => mainTarget(action, dimension, action)),
  );
}
for (const dimension of allDimensions) {
  for (const step of ['home', 'name', 'difficulty', 'origin', 'custom-origin', 'allocate']) {
    targets.push(startTarget(step, dimension));
  }
  for (const step of ['home', 'difficulty', 'origin', 'custom-origin', 'allocate']) {
    targets.push({ ...startTarget(step, dimension), name: `start-ST-${step}-${dimension.width}x${dimension.height}`, url: `${baseUrl}/start-screen.html`, legacyStart: true });
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const isHttp = url => /^https?:/i.test(url);
const localOrigin = new URL(baseUrl).origin;

function requestClassification(url, failure = '') {
  let parsed;
  try { parsed = new URL(url); } catch { return 'invalid-url'; }
  if (parsed.origin === localOrigin) return 'local';
  if (/fonts\.googleapis|gstatic|googleapis/i.test(parsed.hostname)) return 'external-font';
  if (/openai|generativelanguage|anthropic|ai|api\./i.test(parsed.hostname)) return 'external-ai';
  if (failure && /blocked|aborted|cancel/i.test(failure)) return 'external-blocked';
  return 'external';
}

async function waitForReady(page, kind) {
  await page.waitForFunction((kind) => {
    if (document.readyState !== 'complete') return false;
    if (kind === 'main') return !!document.querySelector('#main-viewport .scene.active');
    return !!document.querySelector('.frame') && !!document.querySelector('.menu');
  }, { timeout: 60000 }, kind);
  // Wait for the font promise and two compositor frames, not an arbitrary 2s sleep.
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready.catch(() => {});
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  if (waitMs > 0) await sleep(waitMs);
}

async function prepareMain(page, target) {
  await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitForReady(page, 'main');
  await page.evaluate(({ desiredLayout, action }) => {
    const visible = node => {
      if (!node) return false;
      let current = node;
      while (current && current.nodeType === 1) {
        const cs = getComputedStyle(current);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity || 1) <= 0) return false;
        current = current.parentElement;
      }
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const required = (name) => {
      if (typeof window[name] !== 'function') throw new Error(`Missing required UI function: ${name}`);
      return window[name];
    };
    // These are the product's functions.  Do not emulate the layout with body classes.
    // applyLayoutMode reads the module-level `layoutMode` later (and does not set it).
    // Assign that real state first; window.layoutMode would not update a top-level let.
    required('applyUIStyle')(0);
    window.eval(`layoutMode = ${Number(desiredLayout)};`);
    required('applyLayoutMode')(desiredLayout);
    required('toggleViewportDock')(true);

    // A fresh fixture can expose the generic initial prompt; close only that prompt.
    const initialModal = document.getElementById('modal');
    if (visible(initialModal)) required('closeModal')();

    const expectVisible = (selector, label = selector) => {
      const node = document.querySelector(selector);
      if (!visible(node)) throw new Error(`Action did not open ${label}`);
      return node;
    };
    const invoke = (name, ...args) => required(name)(...args);

    if (action === 'map') {
      invoke('switchScene', 'map');
      expectVisible('#map-scene', 'map scene');
    } else if (action === 'scene-houshan') {
      invoke('switchScene', 'houshan');
      expectVisible('#houshan-scene', '后山 scene');
    } else if (action === 'location-popup') {
      invoke('switchScene', 'map');
      const anchor = document.getElementById('houshan');
      if (!anchor) throw new Error('Missing map location anchor: #houshan');
      invoke('showLocationInfo', 'houshan', { currentTarget: anchor });
      expectVisible('#location-info-popup', 'location info popup');
    } else if (action === 'stats') {
      invoke('showPlayerStats');
      expectVisible('#player-stats-scene', '角色属性');
    } else if (action === 'relationships') {
      invoke('showRelationships');
      expectVisible('#relationships-scene', '人际关系');
    } else if (action === 'inventory') {
      invoke('showInventory');
      expectVisible('#inventory-modal', '背包');
    } else if (action === 'equipment') {
      invoke('showEquipment');
      expectVisible('#equipment-modal', '装备');
    } else if (action === 'skills') {
      invoke('showSkillEquipment');
      expectVisible('#skill-equipment-modal', '技能');
    } else if (action === 'tasks') {
      invoke('showTaskInfoPanel');
      expectVisible('#task-info-modal', '任务信息');
    } else if (action.startsWith('settings-')) {
      const tab = action.slice('settings-'.length);
      invoke('showGameSettings');
      expectVisible('#game-settings-modal', '游戏设置');
      invoke('gsSelectTab', tab);
      const panel = document.querySelector(`#gs-panel-${tab}`);
      if (!panel || !panel.classList.contains('active') || !visible(panel)) {
        throw new Error(`Action did not select settings tab: ${tab}`);
      }
    } else if (action === 'saves') {
      invoke('showSaveListModal');
      expectVisible('#save-list-modal', '存档管理');
    } else if (action === 'auto-saves') {
      invoke('showLoadModal');
      expectVisible('#load-modal', '自动存档');
    } else if (action === 'confirm') {
      invoke('showConfirmModal', '确认操作', '用于视觉回归的通用确认弹窗。', () => {});
      expectVisible('#modal', '通用确认弹窗');
    } else if (action === 'ai-config') {
      invoke('showConfigModal');
      expectVisible('#api-config-modal', 'AI 配置');
    } else if (action === 'prompt-editor') {
      const manager = window.promptManagerModal;
      if (!manager || typeof manager.open !== 'function') throw new Error('Missing required UI object: promptManagerModal.open');
      // Dynamic editor fixture: intentionally do not click 保存.
      manager.open('UI_CAPTURE', '提示词编辑', true, '测试提示词…');
      expectVisible('#prompt-editor-modal', '动态提示词编辑器');
    } else if (action.startsWith('trading-')) {
      invoke('showTrading', action === 'trading-food' ? 'food' : 'weapon');
      expectVisible('#trading-modal');
      document.querySelector('#trading-list [data-trade-item]')?.click();
    } else {
      const extra = {
        'last-input': ['showLastUserInput', '#last-input-modal'],
        'history-summary': ['showHistorySummary', '#history-summary-modal'],
        'pipeline-log': ['showPipelineLog', '#pipeline-log-modal'],
        'difficulty-modal': ['showDifficultySettings', '#difficulty-modal'],
        cheat: ['showCheatMode', '#cheat-modal'],
        music: ['showMusicSettings', '#music-modal'],
        font: ['showFontSettings', '#font-modal'],
        'skill-library': ['showSkillLibrary', '#skill-library-modal'],
        bounty: ['showBountyModal', '#bounty-modal'],
        sidequests: ['showSideQuestPanel', '#side-quest-modal'],
      }[action];
      if (!extra) throw new Error(`Unknown main capture action: ${action}`);
      invoke(extra[0]);
      expectVisible(extra[1]);
    }
    return { action, layoutMode: desiredLayout, bodyClass: document.body.className };
  }, { desiredLayout: target.layoutMode, action: target.action });
  await sleep(Math.min(1000, waitMs));
}

async function clickRequired(page, selector, label = selector) {
  const found = await page.evaluate(({ selector, label }) => {
    const node = document.querySelector(selector);
    if (!node) throw new Error(`Missing ${label}: ${selector}`);
    node.click();
    return true;
  }, { selector, label });
  if (!found) throw new Error(`Could not click ${label}`);
}

async function prepareStart(page, target) {
  await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitForReady(page, 'start');
  if (target.startStep === 'home') return;
  await clickRequired(page, '[data-action="new"]', '新旅程按钮');
  await page.waitForSelector('#new-journey-modal.show', { timeout: 10000 });

  if (!target.legacyStart) {
    if (target.startStep === 'name') return;
    await page.evaluate(() => {
      const input = document.querySelector('.name-input');
      if (!input) throw new Error('Missing character name input');
      input.value = '侠客';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('btn-next')?.click();
    });
    await sleep(80);
  }
  if (target.startStep === 'difficulty') return;

  await clickRequired(page, '[data-diff="普通"]', '普通难度');
  await clickRequired(page, '#btn-next', '难度下一步');
  await sleep(80);
  if (target.startStep === 'origin') return;

  await clickRequired(page, '[data-origin="自定义"]', '自定义出身');
  await clickRequired(page, '#btn-next', '出身下一步');
  await sleep(80);
  if (target.startStep === 'custom-origin') return;

  await page.evaluate(() => {
    const textarea = document.querySelector('.origin-desc-textarea');
    if (!textarea) throw new Error('Missing custom origin description');
    textarea.value = '出身敦煌商旅之家，少年时随 caravan 远行。';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    const stats = document.querySelector('[data-stats-key="草莽之路"]');
    if (!stats) throw new Error('Missing custom origin asset choice');
    stats.click();
    document.getElementById('btn-next')?.click();
  });
  await sleep(80);
  if (target.startStep === 'allocate') return;
  throw new Error(`Unknown start capture step: ${target.startStep}`);
}

async function collectDiagnostics(page, target, actionResult, eventLog) {
  const state = await page.evaluate(({ targetName, targetWidth, targetHeight, actionResult }) => {
    const rectJSON = node => node ? node.getBoundingClientRect().toJSON() : null;
    const visible = node => {
      if (!node) return false;
      let current = node;
      while (current && current.nodeType === 1) {
        const cs = getComputedStyle(current);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity || 1) <= 0) return false;
        current = current.parentElement;
      }
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const inViewport = rect => !!rect && rect.left >= -1 && rect.top >= -1
      && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
    const computed = node => {
      if (!node) return null;
      const cs = getComputedStyle(node);
      return {
        fontFamily: cs.fontFamily,
        fontSize: cs.fontSize,
        fontWeight: cs.fontWeight,
        lineHeight: cs.lineHeight,
        color: cs.color,
        backgroundColor: cs.backgroundColor,
        borderColor: cs.borderColor,
        overflowX: cs.overflowX,
        overflowY: cs.overflowY,
      };
    };
    const body = document.body;
    const viewport = document.getElementById('main-viewport');
    const activeSceneNode = document.querySelector('.scene.active');
    const candidates = new Set([
      ...document.querySelectorAll('.modal, .dialog-panel, .inventory-panel, .equipment-panel, [role="dialog"], .location-info-popup, .cfg-overlay'),
    ]);
    const visibleDialogs = [...candidates].filter(visible).map(dialog => {
      const buttons = [...dialog.querySelectorAll('button')].filter(visible).map(button => {
        const rect = rectJSON(button);
        return {
          id: button.id || null,
          text: (button.innerText || button.getAttribute('aria-label') || '').trim().slice(0, 120),
          rect,
          inViewport: inViewport(rect),
        };
      });
      return {
        id: dialog.id || null,
        className: String(dialog.className || '').slice(0, 160),
        role: dialog.getAttribute('role'),
        rect: rectJSON(dialog),
        inViewport: inViewport(rectJSON(dialog)),
        computed: computed(dialog),
        buttons,
        allButtonsInViewport: buttons.every(button => button.inViewport),
      };
    });
    const styleNodes = [
      ['body', body],
      ['main-viewport', viewport],
      ['active-scene', activeSceneNode],
      ...visibleDialogs.map((dialog, index) => [`dialog-${dialog.id || index}`, document.getElementById(dialog.id) || null]),
    ];
    const documentOverflow = {
      documentElement: {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        scrollHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight,
        computed: computed(document.documentElement),
      },
      body: {
        scrollWidth: body.scrollWidth,
        clientWidth: body.clientWidth,
        scrollHeight: body.scrollHeight,
        clientHeight: body.clientHeight,
        computed: computed(body),
      },
      viewport: viewport ? {
        scrollWidth: viewport.scrollWidth,
        clientWidth: viewport.clientWidth,
        scrollHeight: viewport.scrollHeight,
        clientHeight: viewport.clientHeight,
        computed: computed(viewport),
      } : null,
      horizontal: document.documentElement.scrollWidth > innerWidth || body.scrollWidth > innerWidth,
      vertical: document.documentElement.scrollHeight > innerHeight || body.scrollHeight > innerHeight,
    };
    return {
      target: targetName,
      requestedScreen: { width: targetWidth, height: targetHeight },
      screen: {
        innerWidth,
        innerHeight,
        outerWidth,
        outerHeight,
        devicePixelRatio,
        screenWidth: screen.width,
        screenHeight: screen.height,
        orientation: screen.orientation?.type || null,
      },
      url: location.href,
      title: document.title,
      bodyClass: body.className,
      activeScene: activeSceneNode?.id || null,
      activePanels: [...document.querySelectorAll('.dialog-panel')].filter(visible).map(node => node.id || null),
      viewport: rectJSON(viewport),
      computed: Object.fromEntries(styleNodes.filter(([, node]) => node).map(([name, node]) => [name, computed(node)])),
      overflow: documentOverflow,
      visibleDialogs,
      actionResult,
    };
  }, {
    targetName: target.name,
    targetWidth: target.width,
    targetHeight: target.height,
    actionResult,
  });
  return { ...state, eventLog };
}

await mkdir(outputDir, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: browserPath,
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-gpu',
    '--disable-background-networking',
    '--disable-component-update',
    '--no-first-run',
    '--mute-audio',
  ],
});

const selectedTargets = targets.filter(target => {
  const viewport = `${target.width}x${target.height}`;
  const action = target.action || target.startStep || '';
  return (!filter || filter.test(target.name))
    && (!kindFilter || kindFilter.test(target.kind))
    && (!actionFilter || actionFilter.test(action))
    && (!viewportFilter || viewportFilter.test(viewport));
});
if (selectedTargets.length === 0) {
  await browser.close();
  throw new Error(`UI_CAPTURE_FILTER matched no targets: ${process.env.UI_CAPTURE_FILTER || ''}`);
}

const selectedNames = new Set(selectedTargets.map(target => target.name));
const retainedResults = process.env.UI_CAPTURE_MERGE === '1'
  ? JSON.parse(await readFile(reportPath, 'utf8')).results.filter(result => !selectedNames.has(result.name))
  : [];
const results = [];
const makeReport = (currentResults) => ({
  generatedAt: new Date().toISOString(),
  baseUrl,
  outputDir: path.relative(root, outputDir),
  filter: process.env.UI_CAPTURE_FILTER || null,
  filters: {
    kind: process.env.UI_CAPTURE_KIND || null,
    action: process.env.UI_CAPTURE_ACTION || null,
    viewport: process.env.UI_CAPTURE_VIEWPORT || null,
  },
  waitMs,
  browserPath,
  fixture: {
    type: 'real-new-game',
    url: gameUrl,
    creation,
    layoutFunctions: { style: 'applyUIStyle(0)', orientation: 'applyLayoutMode(0|1)' },
    externalAiBlocked: true,
  },
  targetCount: selectedTargets.length + retainedResults.length,
  retainedUnchangedTargets: retainedResults.length,
  counts: {
    passed: [...retainedResults, ...currentResults].filter(result => result.actionStatus === 'passed').length,
    failed: [...retainedResults, ...currentResults].filter(result => result.actionStatus === 'failed').length,
  },
  results: [...retainedResults, ...currentResults],
});
const writeIncrementalReport = async () => {
  await writeFile(reportPath, JSON.stringify(makeReport(results), null, 2), 'utf8');
};
try {
  for (const target of selectedTargets) {
    const page = await browser.newPage();
    await page.setViewport({ width: target.width, height: target.height, deviceScaleFactor: 1 });
    const jsErrors = [];
    const consoleErrors = [];
    const networkErrors = [];
    const externalRequests = [];
    const dialogEvents = [];
    const base = new URL(baseUrl);

    await page.setRequestInterception(true);
    page.on('request', request => {
      let parsed;
      try { parsed = new URL(request.url(), base); } catch { parsed = null; }
      const external = parsed && isHttp(parsed.href) && parsed.origin !== base.origin;
      if (external) {
        externalRequests.push({ url: parsed.href, method: request.method(), resourceType: request.resourceType(), classification: requestClassification(parsed.href) });
        request.abort('blockedbyclient').catch(() => {});
      } else {
        request.continue().catch(() => {});
      }
    });
    page.on('requestfailed', request => {
      const failure = request.failure()?.errorText || 'unknown';
      const url = request.url();
      networkErrors.push({ url, failure, classification: requestClassification(url, failure), resourceType: request.resourceType() });
    });
    page.on('response', response => {
      if (response.status() < 400) return;
      const url = response.url();
      networkErrors.push({ url, status: response.status(), classification: requestClassification(url, `HTTP ${response.status()}`), resourceType: response.request().resourceType() });
    });
    page.on('pageerror', error => jsErrors.push({ message: error.message, stack: error.stack || null }));
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push({ text: message.text(), location: message.location() });
    });
    page.on('dialog', async dialog => {
      dialogEvents.push({ type: dialog.type(), message: dialog.message(), action: 'dismiss' });
      await dialog.dismiss().catch(() => {});
    });

    let actionResult = null;
    let actionError = null;
    try {
      if (target.kind === 'main') {
        actionResult = await prepareMain(page, target);
      } else {
        await prepareStart(page, target);
        actionResult = { action: `start-${target.startStep}` };
      }
    } catch (error) {
      actionError = { message: error.message, stack: error.stack || null };
    }

    await sleep(Math.min(1000, waitMs));
    const screenshotPath = path.join(outputDir, `${target.name}.png`);
    let diagnostics;
    try {
      diagnostics = await collectDiagnostics(page, target, actionResult, dialogEvents);
    } catch (error) {
      diagnostics = {
        target: target.name,
        requestedScreen: { width: target.width, height: target.height },
        url: page.url(),
        diagnosticsError: { message: error.message, stack: error.stack || null },
        eventLog: dialogEvents,
      };
      if (!actionError) actionError = diagnostics.diagnosticsError;
    }
    await page.screenshot({ path: screenshotPath, fullPage: false });
    results.push({
      name: target.name,
      kind: target.kind,
      action: target.action || `start-${target.startStep}`,
      requestedUrl: target.url,
      url: diagnostics.url || page.url(),
      screen: diagnostics.screen || { innerWidth: target.width, innerHeight: target.height },
      screenshot: path.relative(root, screenshotPath),
      actionStatus: actionError ? 'failed' : 'passed',
      actionError,
      ...diagnostics,
      errors: { js: jsErrors, console: consoleErrors, network: networkErrors },
      networkExternal: {
        requests: externalRequests,
        errors: networkErrors.filter(error => error.classification !== 'local'),
        counts: externalRequests.reduce((counts, request) => {
          counts[request.classification] = (counts[request.classification] || 0) + 1;
          return counts;
        }, {}),
      },
    });
    await writeIncrementalReport();
    console.log(`[ui-capture ${results.length}/${selectedTargets.length}] ${target.name} ${actionError ? 'FAILED' : 'passed'}`);
    await page.close();
  }
} finally {
  await browser.close();
}

const report = makeReport(results);
await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
const summary = {
  report: path.relative(root, reportPath),
  targets: report.targetCount,
  ...report.counts,
  jsErrors: report.results.reduce((sum, result) => sum + result.errors.js.length, 0),
  localNetworkErrors: report.results.reduce((sum, result) => sum + result.errors.network.filter(error => error.classification === 'local').length, 0),
  horizontalOverflow: report.results.filter(result => result.overflow?.horizontal).map(result => result.name),
};
console.log(JSON.stringify(summary, null, 2));
if (summary.failed > 0 || summary.jsErrors > 0 || summary.localNetworkErrors > 0 || summary.horizontalOverflow.length > 0) process.exitCode = 1;
