// CLI: node tests/npc-selection-responsive.browser.mjs [new evidence directory]
// Uses isolated fixture saves and an owned local test server; no player profile.
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  findBrowser, newGameContext, startGame, json, fixturesRoot, workspace, assertSessionSafe,
} from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';
import { installObservation, realNpcClick } from './scene3d/npc-focus.browser.mjs';

const require = createRequire(path.join(workspace, 'scene3d/package.json'));
const puppeteer = require('puppeteer-core');
const outputDir = path.resolve(process.argv[2] || path.join(workspace, 'tests/ui-visual', `npc-proportions-${Date.now()}`));
await mkdir(outputDir, { recursive: true });
const profile = await mkdtemp(path.join(os.tmpdir(), 'jxz-npc-proportions-'));
// Avoid captured child-process pipes in the Windows workspace sandbox.
const chrome = spawn(await findBrowser(), [
  '--headless=new', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
  `--user-data-dir=${profile}`, '--disable-background-networking', '--disable-component-update',
  '--no-first-run', '--disable-sync', '--disable-extensions', '--disable-features=MediaRouter',
  '--mute-audio', 'about:blank',
], { stdio: 'ignore', windowsHide: true });
let launchError;
chrome.on('error', error => { launchError = error; });
let browser;
let server;
const results = [];
const screenshots = [];
const sessions = [];
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function sample(page, selector = '.npc-selection-overlay.show') {
  await settle(page);
  return page.$eval(selector, overlay => {
    const frame = overlay.querySelector('.npc-selection-frame');
    const fr = frame.getBoundingClientRect();
    const vp = document.getElementById('main-viewport').getBoundingClientRect();
    const size = Math.min(fr.width, fr.height);
    const read = node => {
      const r = node.getBoundingClientRect(), s = getComputedStyle(node);
      const range = document.createRange(); range.selectNodeContents(node);
      const lines = new Set([...range.getClientRects()].filter(x => x.width && x.height).map(x => Math.round(x.top))).size;
      return {
        text: node.textContent.trim(), font: s.fontFamily, fontSize: parseFloat(s.fontSize),
        ratio: parseFloat(s.fontSize) / size, spacingRatio: parseFloat(s.letterSpacing) / size,
        dx: (r.x + r.width / 2 - fr.x - fr.width / 2) / size,
        dy: (r.y + r.height / 2 - fr.y - fr.height / 2) / size,
        rect: r.toJSON(), lines, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight,
        pointer: s.pointerEvents, background: s.backgroundColor, border: s.borderTopWidth,
        disabled: node.disabled === true,
        hit: node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
      };
    };
    return {
      theme: document.body.classList.contains('ui-style-pixel') ? 'pixel' : document.body.classList.contains('ui-style-ancient') ? 'ancient' : 'flat',
      is3d: overlay.classList.contains('scene3d-npc-selection'), frame: fr.toJSON(), viewport: vp.toJSON(), size,
      name: read(overlay.querySelector('.npc-selection-name')),
      description: read(overlay.querySelector('.npc-selection-desc')),
      actions: [...overlay.querySelectorAll('.npc-selection-option')].map(read),
      image: getComputedStyle(frame, '::before').backgroundImage,
    };
  });
}
function verify(value, reference) {
  const label = `${value.theme}/${value.is3d ? '3D' : '2D'}/${value.viewport.width}x${value.viewport.height}`;
  assert.ok(value.size > 0 && value.image.startsWith('url('), `${label}: original ink artwork`);
  assert.equal(value.actions.length, 3, `${label}: all three actions`);
  assert.ok(value.name.ratio > .08 && value.name.ratio < .095, `${label}: reference name proportion`);
  assert.ok(value.actions[0].ratio > .06 && value.actions[0].ratio < .073, `${label}: reference action proportion (${value.actions[0].ratio})`);
  assert.ok(value.description.ratio > .053 && value.description.ratio < .063, `${label}: reference prose proportion`);
  if (reference) {
    for (const key of ['name', 'description']) assert.ok(Math.abs(value[key].ratio - reference[key].ratio) < .001, `${label}: stable ${key} proportion after resize/theme switch`);
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(value.actions[i].ratio - reference.actions[i].ratio) < .001, `${label}: stable action proportion`);
      assert.ok(Math.abs(value.actions[i].dx - reference.actions[i].dx) < .003 && Math.abs(value.actions[i].dy - reference.actions[i].dy) < .003, `${label}: stable action alignment`);
    }
  }
  for (const action of value.actions) {
    assert.ok(action.rect.left >= value.viewport.left - 1 && action.rect.right <= value.viewport.right + 1 && action.rect.top >= value.viewport.top - 1 && action.rect.bottom <= value.viewport.bottom + 1, `${label}: action inside game viewport`);
    if (!action.disabled) assert.equal(action.hit, true, `${label}: action center remains clickable`);
  }
  const d = value.description.rect;
  assert.ok(d.left >= value.viewport.left - 1 && d.right <= value.viewport.right + 1 && d.bottom <= value.viewport.bottom + 1, `${label}: complete description inside viewport`);
  assert.ok(value.description.scrollHeight <= value.description.clientHeight + 1, `${label}: current NPC description fits`);
  if (value.is3d) assert.ok(value.description.lines <= 3, `${label}: 3D description uses at most three complete lines`);
  if (value.theme === 'pixel') assert.ok(value.name.font.includes('Fusion Pixel UI') && value.actions.every(a => a.font.includes('Fusion Pixel UI')), `${label}: pixel font preserved`);
}
async function capture(page, name) {
  const target = path.join(outputDir, name + '.png');
  await (await page.$('#main-viewport')).screenshot({ path: target });
  screenshots.push(target);
}
async function open2d(page, ids, selected) {
  await page.evaluate(({ ids, selected }) => {
    stageStory.operation();
    closeNpcSelectionOverlay();
    Object.keys(npcs).forEach(id => { currentNpcLocations[id] = 'none'; npcVisibility[id] = true; });
    ids.forEach(id => { currentNpcLocations[id] = 'danfang'; });
    playerStats.金钱 = 10000; npcFavorability[selected] = 0; npcGiftGiven[selected] = false; npcSparred[selected] = false;
    GameMode = 0; userLocation = 'danfang'; switchScene('danfang'); displayNpcs('danfang');
  }, { ids, selected });
  await page.evaluate(async () => { await Promise.all([...document.querySelectorAll('#danfang-npcs .npc-portrait img')].map(img => img.decode().catch(() => {}))); await document.fonts.ready; });
  const point = await page.evaluate(selected => {
    const container = document.getElementById('danfang-npcs');
    const r = container.querySelector(`[data-npc-id="${selected}"] img`).getBoundingClientRect();
    for (const fy of [.3, .5, .7, .9]) for (const fx of [.5, .4, .6, .3, .7]) {
      const x = r.x + r.width * fx, y = r.y + r.height * fy;
      if (findOpaqueNpcAtPoint(container, x, y)?.dataset.npcId === selected) return { x, y };
    }
    return null;
  }, selected);
  assert.ok(point, `Visible opaque pixel for NPC ${selected}`);
  await page.mouse.click(point.x, point.y);
  await page.waitForSelector('#danfang-npcs .npc-selection-overlay.show');
}

try {
  const deadline = Date.now() + 30000;
  let endpoint;
  while (Date.now() < deadline && !endpoint) {
    if (launchError) throw launchError;
    if (chrome.exitCode !== null) throw Error(`Chrome exited during launch: ${chrome.exitCode}`);
    try {
      const [port, socket] = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
      if (port && socket) endpoint = `ws://127.0.0.1:${port}${socket}`;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!endpoint) await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(endpoint, 'Owned browser publishes its debugging endpoint');
  browser = await puppeteer.connect({ browserWSEndpoint: endpoint });
  server = await startTestServer({ gameRoot: workspace });
  console.log(`Browser ready; local test origin ${server.origin}`);
  let baseline2d;
  for (const style of [0, 2]) {
    const channel = `npc-proportions-2d-${style}`;
    const session = await newGameContext(browser, server, {
      payload: await json(path.join(fixturesRoot, 'saves/map.json')), channel, style,
      viewport: { width: 843, height: 476, deviceScaleFactor: 1 },
      scene3dPreferences: { enabled: false, quality: 'low' },
    });
    sessions.push(session);
    const { page } = session;
    await startGame(session, server);
    await page.evaluate(style => { closeModal(); applyUIStyle(style); }, style);
    for (const [mode, sizes] of [
      [1, [[843, 476], [1280, 720], [1920, 1080], [2560, 1080], [844, 390]]],
      [0, [[390, 844], [320, 568], [768, 1024]]],
    ]) {
      await page.setViewport({ width: sizes[0][0], height: sizes[0][1], deviceScaleFactor: 1 });
      await page.evaluate(mode => { layoutMode = mode; applyLayoutMode(mode); }, mode);
      await open2d(page, ['M', 'N'], 'N');
      for (const [width, height] of sizes) {
        // Deliberately keep the same open menu during every viewport resize.
        await page.setViewport({ width, height, deviceScaleFactor: width === 844 ? 2 : 1 });
        const value = await sample(page);
        const portrait = await page.$eval('#danfang-npcs .npc-portrait[data-npc-id="N"]', n => n.getBoundingClientRect().toJSON());
        for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(value.frame[key] - portrait[key]) < 1, `Open selection frame follows portrait ${key} after resizing`);
        verify(value, baseline2d); baseline2d ||= value;
        results.push({ ...value, browser: { width, height }, mode, cast: 2 });
        if ((width === 843 && mode === 1) || width === 390) await capture(page, `${value.theme}-2d-${width}x${height}`);
      }
    }
    await page.setViewport({ width: 843, height: 476, deviceScaleFactor: 1 });
    await page.evaluate(() => { layoutMode = 1; applyLayoutMode(1); });
    for (const [ids, selected] of [[['N'], 'N'], [['M', 'N'], 'M'], [['M', 'N', 'F'], 'M'], [['M', 'N', 'F'], 'N'], [['M', 'N', 'F'], 'F']]) {
      await open2d(page, ids, selected);
      const value = await sample(page); verify(value);
      const portrait = await page.$eval(`#danfang-npcs .npc-portrait[data-npc-id="${selected}"]`, n => n.getBoundingClientRect().toJSON());
      assert.ok(Math.abs(value.frame.width - portrait.width) < 1 && Math.abs(value.frame.height - portrait.height) < 1, 'Selection frame follows the selected portrait, including three-person scenes');
      results.push({ ...value, cast: ids.length, selected });
    }
    await page.evaluate(() => { closeNpcSelectionOverlay(); npcGiftGiven.N = true; const portrait = document.querySelector('#danfang-npcs [data-npc-id="N"]'); showNpcInfo('N', 'danfang', { currentTarget: portrait }); });
    const disabled = (await sample(page)).actions[0];
    assert.equal(disabled.disabled, true); assert.equal(disabled.background, 'rgba(0, 0, 0, 0)'); assert.equal(disabled.border, '0px');
    const blank = await page.evaluate(() => {
      const close = document.querySelector('.npc-selection-close-area'), r = close.getBoundingClientRect();
      for (const [x, y] of [[r.x + 5, r.y + 5], [r.right - 5, r.y + 5], [r.x + 5, r.bottom - 5]]) if (document.elementFromPoint(x, y) === close) return { x, y };
    });
    assert.ok(blank); await page.mouse.click(blank.x, blank.y);
    await page.waitForFunction(() => !document.querySelector('.npc-selection-overlay.show'));
    assertSessionSafe(session, server, channel);
    console.log(`${style === 0 ? 'Ancient' : 'Pixel'} 2D resize/cast/click checks passed`);
    await session.close();
  }

  const channel = 'npc-proportions-3d';
  const session = await newGameContext(browser, server, {
    payload: await json(path.join(fixturesRoot, 'saves/library.json')), channel, style: 0,
    viewport: { width: 843, height: 476, deviceScaleFactor: 1 },
    scene3dPreferences: { enabled: true, quality: 'low' },
  });
  sessions.push(session);
  const { page } = session;
  await startGame(session, server);
  await page.evaluate(() => { closeModal(); layoutMode = 1; applyLayoutMode(1); stageStory.operation(); });
  await page.waitForFunction(() => GameSceneBridge.getDiagnostics().readyScene === 'library' && GameSceneBridge.getDiagnostics().renderer?.npc?.cards > 0, { timeout: 120000 });
  const release = await json(path.join(workspace, 'assets/sect3d/current.json'));
  const cdp = await installObservation(page, release.buildId);
  const id = await page.evaluate(() => GameSceneBridge.getDiagnostics().renderer.npc.residents[0].gameNpcId);
  await realNpcClick(page, id);
  await page.waitForFunction(() => !!document.querySelector('.scene3d-npc-selection.show') && !GameSceneBridge.getDiagnostics().renderer.focusingNpc);
  const descriptions = await page.evaluate(() => Object.values(npcs).map(n => n.description));
  let baseline3d;
  for (const style of [0, 2]) {
    await page.evaluate(async style => { applyUIStyle(style); await document.fonts.ready; }, style);
    for (const [mode, width, height] of [[1, 843, 476], [1, 1920, 1080], [1, 2560, 1080], [0, 390, 844], [0, 320, 568], [0, 768, 1024]]) {
      await page.setViewport({ width, height, deviceScaleFactor: 1 });
      await page.evaluate(mode => { layoutMode = mode; applyLayoutMode(mode); stageStory.operation(); dispatchEvent(new Event('resize')); }, mode);
      const value = await sample(page, '.scene3d-npc-selection.show');
      verify(value, baseline3d); baseline3d ||= value;
      results.push({ ...value, mode, browser: { width, height } });
      for (const text of descriptions) {
        await page.evaluate(text => { document.querySelector('.scene3d-npc-selection .npc-selection-desc').textContent = text; dispatchEvent(new Event('resize')); }, text);
        const prose = await sample(page, '.scene3d-npc-selection.show'); verify(prose, baseline3d);
      }
      if (width === 843 || width === 390) await capture(page, `${value.theme}-3d-${width}x${height}`);
    }
    console.log(`${style === 0 ? 'Ancient' : 'Pixel'} 3D resize/theme/all-NPC-description checks passed`);
  }
  await page.evaluate(() => applyUIStyle(1));
  const flat = await sample(page, '.scene3d-npc-selection.show');
  assert.ok(Math.abs(flat.name.fontSize - Math.max(18, Math.min(36, flat.size * .087))) < .1, 'Flat 3D retains existing bounded name typography');
  await page.evaluate(() => applyUIStyle(2));
  verify(await sample(page, '.scene3d-npc-selection.show'), baseline3d);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.scene3d-npc-selection.show'));
  await cdp.detach();
  assertSessionSafe(session, server, channel);
  await session.close();

  await writeFile(path.join(outputDir, 'report.json'), JSON.stringify({ status: 'passed', results, screenshots, allNpcDescriptions: descriptions.length }, null, 2));
  console.log(JSON.stringify({ status: 'passed', cases: results.length, descriptionCases: descriptions.length * 12, outputDir, screenshots }, null, 2));
} catch (error) {
  await writeFile(path.join(outputDir, 'failure.json'), JSON.stringify({ message: error.message, stack: error.stack, results }, null, 2));
  for (const session of sessions) if (!session.page.isClosed()) await session.page.screenshot({ path: path.join(outputDir, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  for (const session of sessions) await session.close().catch(() => {});
  await browser?.close().catch(() => {});
  if (chrome.exitCode === null) chrome.kill();
  await server?.close();
  const resolvedProfile = path.resolve(profile);
  assert.equal(path.dirname(resolvedProfile), path.resolve(os.tmpdir()));
  assert.ok(path.basename(resolvedProfile).startsWith('jxz-npc-proportions-'));
  await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
