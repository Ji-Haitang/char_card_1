import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import {
  launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace,
} from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const outputDir = path.join(workspace, 'tests', 'ui-visual', 'pixel-fixes');
await mkdir(outputDir, { recursive: true });
const server = await startTestServer({ gameRoot: workspace });
const browser = await launchBrowser();
const errors = [];
let session;
let alchemyPage;

try {
  alchemyPage = await browser.newPage();
  alchemyPage.on('pageerror', error => errors.push(`alchemy: ${error.message}`));
  await alchemyPage.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  await alchemyPage.goto(`${server.origin}/alchemy.html?theme=pixel`, { waitUntil: 'load', timeout: 60_000 });
  await alchemyPage.waitForFunction(() => document.fonts?.check('16px "Fusion Pixel UI"'), { timeout: 20_000 });
  const alchemy = await alchemyPage.evaluate(() => {
    const button = document.getElementById('start-alchemy-btn');
    const read = () => {
      const rect = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      const radius = style.borderTopLeftRadius;
      return {
        text: button.textContent.trim(),
        x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        radius,
        normalizedRadius: radius.endsWith('%') ? parseFloat(radius) / 100 : parseFloat(radius) / Math.max(1, Math.min(rect.width, rect.height)),
        font: style.fontFamily,
        backgroundImage: style.backgroundImage,
        visible: button.checkVisibility(),
      };
    };
    const pixel = read();
    document.body.classList.remove('ui-style-pixel');
    document.body.classList.add('ui-style-ancient');
    const ancient = read();
    document.body.classList.remove('ui-style-ancient');
    document.body.classList.add('ui-style-pixel');
    return {
      ...pixel,
      fontLoaded: document.fonts?.check('16px "Fusion Pixel UI"') || false,
      sameAncientGeometry: ['x', 'y', 'width', 'height'].every(key => Math.abs(pixel[key] - ancient[key]) < 1)
        && pixel.radius === ancient.radius && pixel.backgroundImage === ancient.backgroundImage,
      ancientFont: ancient.font,
    };
  });
  assert.equal(alchemy.visible, true, 'Alchemy start button must be visible');
  assert.equal(alchemy.text, '开始');
  assert.ok(Math.abs(alchemy.width - alchemy.height) < 1, 'Alchemy start button must remain circular');
  assert.ok(Math.abs(alchemy.normalizedRadius - .5) < .02, 'Alchemy button radius must match ancient style');
  assert.ok(alchemy.backgroundImage.includes('radial-gradient'), 'Alchemy jade gradient must remain');
  assert.ok(alchemy.font.includes('Fusion Pixel UI') && alchemy.fontLoaded, 'Alchemy button text must use the loaded pixel font');
  assert.notEqual(alchemy.font, alchemy.ancientFont, 'Pixel glyph face must differ from ancient');
  assert.equal(alchemy.sameAncientGeometry, true, 'Pixel alchemy button geometry must match ancient');
  await alchemyPage.screenshot({ path: path.join(outputDir, 'alchemy-start-button-pixel-1280x720.png') });

  session = await newGameContext(browser, server, {
    payload: await json(path.join(fixturesRoot, 'saves/map.json')),
    channel: 'pixel-ui-fixes',
    style: 2,
    viewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
    scene3dPreferences: { enabled: false, quality: 'low' },
  });
  const page = session.page;
  page.on('pageerror', error => errors.push(`main: ${error.message}`));
  await startGame(session, server);
  await page.evaluate(() => {
    closeModal();
    applyUIStyle(2);
    layoutMode = 0;
    applyLayoutMode(0);
    GameMode = 0;
    switchScene('houshan');
  });
  await page.waitForFunction(() => document.querySelector('#houshan-scene')?.classList.contains('active'));
  await page.evaluate(() => {
    const container = document.getElementById('houshan-npcs');
    if (!container) throw new Error('Missing 后山 NPC layer');
    const portrait = document.createElement('div');
    portrait.className = 'npc-portrait single';
    portrait.dataset.npcId = 'A';
    const image = document.createElement('img');
    image.src = npcPortraits.A;
    image.alt = npcs.A.name;
    portrait.appendChild(image);
    container.appendChild(portrait);
    showNpcInfo('A', 'houshan', { currentTarget: portrait });
  });
  await page.waitForSelector('#houshan-npcs .npc-selection-overlay.show', { timeout: 20_000 });
  await page.waitForFunction(() => document.querySelector('#houshan-npcs .npc-portrait img')?.complete, { timeout: 15_000 }).catch(() => {});
  await page.evaluate(async () => { await document.fonts.ready; });
  const scene = await page.evaluate(() => {
    const title = document.querySelector('#houshan-scene .scene-title');
    const overlay = document.querySelector('#houshan-npcs .npc-selection-overlay.show');
    const frame = overlay?.querySelector('.npc-selection-frame');
    const name = overlay?.querySelector('.npc-selection-name');
    const close = overlay?.querySelector('.npc-selection-close-area');
    const titleStyle = getComputedStyle(title);
    const nameStyle = getComputedStyle(name);
    const overlayRect = overlay.getBoundingClientRect();
    const closeRect = close.getBoundingClientRect();
    return {
      bodyClass: document.body.className,
      portraitLoaded: !!document.querySelector('#houshan-npcs .npc-portrait img')?.naturalWidth,
      title: { text: title.textContent.trim(), visible: title.checkVisibility(), font: titleStyle.fontFamily, top: titleStyle.top, right: titleStyle.right, writingMode: titleStyle.writingMode },
      name: { text: name.textContent.trim(), font: nameStyle.fontFamily, top: nameStyle.top, letterSpacing: nameStyle.letterSpacing, textShadow: nameStyle.textShadow, ringSize: Math.min(frame.clientWidth, frame.clientHeight) },
      frameImage: getComputedStyle(frame, '::before').backgroundImage,
      closeArea: { pointerEvents: getComputedStyle(close).pointerEvents, zIndex: getComputedStyle(close).zIndex, width: closeRect.width, height: closeRect.height, overlayWidth: overlayRect.width, overlayHeight: overlayRect.height },
    };
  });
  assert.ok(scene.bodyClass.includes('ui-style-pixel'), 'Scene screenshot must use pixel theme');
  assert.equal(scene.title.text, '后山');
  assert.equal(scene.title.visible, true);
  assert.ok(scene.title.font.includes('Fusion Pixel UI'), 'Scene title must use pixel font');
  assert.ok(scene.name.font.includes('Fusion Pixel UI'), 'NPC selection name must use pixel font');
  assert.ok(Math.abs(parseFloat(scene.name.top) / scene.name.ringSize + .04) < .001, 'NPC name offset must scale with the ink ring');
  assert.ok(Math.abs(parseFloat(scene.name.letterSpacing) / scene.name.ringSize - .006) < .001, 'NPC name spacing must scale with the ink ring');
  assert.ok(scene.name.textShadow.includes('rgb(0, 0, 0)'), 'NPC name keeps the ancient black outline');
  assert.ok(scene.frameImage.startsWith('url('), 'Ancient NPC frame artwork must remain');
  assert.equal(scene.closeArea.pointerEvents, 'auto');
  assert.equal(scene.closeArea.zIndex, '50');
  assert.ok(Math.abs(scene.closeArea.width - scene.closeArea.overlayWidth) < 1 && Math.abs(scene.closeArea.height - scene.closeArea.overlayHeight) < 1, 'Blank-area dismissal target must fill the selection plane');

  const blankPoint = await page.evaluate(() => {
    const close = document.querySelector('#houshan-npcs .npc-selection-close-area');
    const rect = close.getBoundingClientRect();
    const candidates = [
      [rect.left + 6, rect.top + 6], [rect.right - 6, rect.top + 6],
      [rect.left + 6, rect.bottom - 6], [rect.right - 6, rect.bottom - 6],
      [rect.left + rect.width * .08, rect.top + rect.height * .92],
    ];
    const point = candidates.find(([x, y]) => close.contains(document.elementFromPoint(x, y)));
    return point ? { x: point[0], y: point[1] } : null;
  });
  assert.ok(blankPoint, 'An unobstructed blank point must hit the NPC close area');
  await page.mouse.click(blankPoint.x, blankPoint.y);
  await page.waitForFunction(() => !document.querySelector('#houshan-npcs .npc-selection-overlay'));
  await page.evaluate(() => {
    const portrait = document.querySelector('#houshan-npcs .npc-portrait');
    showNpcInfo('A', 'houshan', { currentTarget: portrait });
  });
  await page.waitForSelector('#houshan-npcs .npc-selection-overlay.show');
  await page.screenshot({ path: path.join(outputDir, 'scene-npc-selection-pixel-1280x720.png') });

  assert.deepEqual(errors, [], 'Pixel UI captures must have no page errors');
  await writeFile(path.join(outputDir, 'pixel-ui-fixes-report.json'), JSON.stringify({ status: 'passed', alchemy, scene, screenshots: ['alchemy-start-button-pixel-1280x720.png', 'scene-npc-selection-pixel-1280x720.png'] }, null, 2), 'utf8');
  console.log(JSON.stringify({ status: 'passed', alchemy, scene, outputDir }, null, 2));
} finally {
  if (session) await session.close();
  if (alchemyPage && !alchemyPage.isClosed()) await alchemyPage.close();
  await browser.close();
  await server.close();
}
