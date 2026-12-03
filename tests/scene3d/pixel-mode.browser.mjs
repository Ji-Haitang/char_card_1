// Real published 3D assets in an isolated save context; optionally use the running game server.
// GAME_ORIGIN=http://127.0.0.1:8781 node tests/scene3d/pixel-mode.browser.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import { launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace } from '../../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../../scene3d/scripts/test-server.mjs';

const directory = path.join(workspace, 'tests/ui-visual/pixel-scene3d');
await mkdir(directory, { recursive: true });
const server = process.env.GAME_ORIGIN
  ? { origin: new URL(process.env.GAME_ORIGIN).origin, events: [], close: async () => {} }
  : await startTestServer({ gameRoot: workspace });
const browser = await launchBrowser();
const reports = [];
let session;

async function sample(page, label) {
  const state = await page.evaluate(() => {
    const describe = element => {
      if (!element) return null;
      const s = getComputedStyle(element), r = element.getBoundingClientRect();
      return { id: element.id, className: element.className, hidden: element.hidden,
        rect: { x: r.x, y: r.y, width: r.width, height: r.height },
        display: s.display, visibility: s.visibility, opacity: s.opacity,
        background: s.background, borderImage: s.borderImage, zIndex: s.zIndex, pointerEvents: s.pointerEvents };
    };
    const canvas = document.querySelector('.scene3d-canvas');
    const rect = canvas?.getBoundingClientRect();
    const x = rect ? rect.x + rect.width * .5 : 0, y = rect ? rect.y + rect.height * .6 : 0;
    return { body: document.body.className, diagnostics: GameSceneBridge.getDiagnostics(),
      viewport: describe(document.getElementById('main-viewport')),
      root: describe(document.getElementById('sect-3d-root')),
      scene: describe(document.querySelector('#main-viewport > .scene.active')),
      canvas: describe(canvas), stack: document.elementsFromPoint(x, y).slice(0, 12).map(describe),
      notice: (() => { const node = document.querySelector('.scene3d-notice'); return { text: node?.textContent, hidden: node?.hidden, retryHidden: node?.querySelector('button')?.hidden, rect: node?.getBoundingClientRect().toJSON() }; })(),
      stylesheets: [...document.querySelectorAll('link[rel="stylesheet"]')].map(link => ({ href: link.href, disabled: link.disabled })) };
  });
  reports.push({ label, ...state });
  await page.screenshot({ path: path.join(directory, `${label}.png`) });
  await writeFile(path.join(directory, 'report.json'), JSON.stringify({ origin: server.origin, reports, logs: session.logs, networkErrors: session.network.filter(r => r.event === 'requestfailed' || r.status >= 400) }, null, 2));
  console.log(JSON.stringify({ label, body: state.body, readyScene: state.diagnostics.readyScene, enabled: state.diagnostics.preferences.enabled,
    visible: state.diagnostics.snapshot?.visible, blockReasons: state.diagnostics.snapshot?.blockReasons,
    frames: state.diagnostics.renderer?.frames, errors: state.diagnostics.errors,
    notice: state.notice, canvas: state.canvas?.rect }, null, 2));
  return state;
}

try {
  const fileServer = { origin: 'null', baseUrl: pathToFileURL(workspace + path.sep).href };
  session = await newGameContext(browser, fileServer, {
    payload: await json(path.join(fixturesRoot, 'saves/map.json')),
    channel: 'pixel-file', style: 2,
    viewport: { width: 1280, height: 1000, deviceScaleFactor: 1 },
    scene3dPreferences: { enabled: true, quality: 'balanced' },
  });
  // Chromium's file location.origin differs from URL.origin; bootstrap this
  // isolated file save directly instead of using the HTTP fixture's origin gate.
  await session.page.evaluateOnNewDocument(payload => {
    localStorage.clear();
    const save = structuredClone(payload); save.id = 'scene3d-fixture'; save.gameData.uiStyle = 2;
    localStorage.setItem('jxz_saves', JSON.stringify([save]));
    localStorage.setItem('jxz_scene3d_preferences_v1', JSON.stringify({ schema: 2, enabled: true, quality: 'balanced' }));
  }, await json(path.join(fixturesRoot, 'saves/map.json')));
  await session.page.goto(`${fileServer.baseUrl}index.html?intent=loadSave&saveId=scene3d-fixture`, { waitUntil: 'load', timeout: 45_000 });
  await session.page.waitForFunction(() => window.GameSceneBridge?.getDiagnostics().started, { timeout: 30_000 }).catch(async error => {
    console.log(JSON.stringify({ fileBootstrapErrors: session.logs, state: await session.page.evaluate(() => ({ origin: location.origin, url: location.href, bridge: !!window.GameSceneBridge, body: document.body.className })) }));
    throw error;
  });
  await session.page.evaluate(() => closeModal());
  await session.page.waitForFunction(() => GameSceneBridge.getDiagnostics().snapshot);
  const file = await sample(session.page, 'pixel-file');
  assert.equal(file.diagnostics.preferences.enabled, true);
  assert.equal(file.diagnostics.snapshot.visible, false);
  assert.equal(file.diagnostics.renderer, null, 'File pages must retain the supported 2D fallback');
  assert.equal(file.notice.hidden, false, 'Enabled 3D on file:// must explain why the scene is unavailable');
  assert.match(file.notice.text, /file:\/\//);
  assert.match(file.notice.text, /HTTP/);
  assert.ok(file.notice.rect.width > 0 && file.notice.rect.height > 0, 'File-protocol notice must be displayed');
  assert.equal(file.notice.retryHidden, true, 'Retry cannot resolve the file protocol');
  assert.ok(file.diagnostics.snapshot.blockReasons.includes('file-protocol'));
  assert.equal(session.network.some(r => r.url.includes('/assets/sect3d/')), false, 'Unsupported file pages must not request 3D assets');
  await session.page.evaluate(() => {
    const checkbox = document.getElementById('gs-scene3d-enable');
    checkbox.checked = false; gsOnScene3dEnable(checkbox);
  });
  await session.page.waitForFunction(() => document.querySelector('.scene3d-notice').hidden);
  await session.page.evaluate(() => {
    const checkbox = document.getElementById('gs-scene3d-enable');
    checkbox.checked = true; gsOnScene3dEnable(checkbox);
  });
  await session.page.waitForFunction(() => !document.querySelector('.scene3d-notice').hidden);
  await session.close(); session = null;

  session = await newGameContext(browser, server, {
    payload: await json(path.join(fixturesRoot, 'saves/map.json')),
    channel: 'pixel-scene3d', style: 2,
    viewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
    scene3dPreferences: { enabled: true, quality: 'balanced', renderScale: 1, msaa: 2 },
  });
  await startGame(session, server);
  const page = session.page;
  await page.evaluate(() => closeModal());
  try {
    await page.waitForFunction(() => {
      const d = GameSceneBridge.getDiagnostics();
      return (d.readyScene === 'main' && d.renderer?.frames > 2 && d.renderer?.interactionEnabled) || d.errors.length;
    }, { timeout: 120_000 });
  } catch (error) {
    await sample(page, 'pixel-main-timeout');
    throw error;
  }
  const main = await sample(page, 'pixel-main');
  assert.equal(main.diagnostics.readyScene, 'main', 'Pixel mode must load the 3D map');
  assert.deepEqual(main.diagnostics.errors, []);
  assert.equal(main.root.hidden, false);
  assert.ok(main.canvas.rect.width > 0 && main.canvas.rect.height > 0, '3D canvas must have a visible area');
  assert.equal(main.scene.background, 'rgba(0, 0, 0, 0) none repeat scroll 0% 0% / auto padding-box border-box', '2D scene must expose the 3D canvas');
  assert.equal(main.stack[0].className, 'scene3d-canvas', '3D canvas must receive scene input');
  assert.deepEqual(session.logs.filter(x => x.type === 'pageerror'), []);
  console.log(JSON.stringify({ status: 'PASS', origin: server.origin, directory }));
} finally {
  if (session) await session.close();
  await browser.close();
  await server.close();
}
