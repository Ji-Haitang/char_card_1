// Offline real-page coverage for portrait no-CG cast aggregation.
// node tests/portrait-cast.browser.mjs [new absolute .scene3d-work evidence directory]
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import {
  launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace,
  artifact, saveSessionEvidence, assertSessionSafe,
} from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const portrait = { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
const landscape = { ...portrait, width: 844, height: 390 };
const A = '雨烛', B = '安慕', C = '施延年';
const sceneFor = mode => mode === 0 ? '藏经阁' : '沙漠';
const otherSceneFor = mode => mode === 0 ? '伙房' : '客栈';
const row = (mode, text, cast, { scene = sceneFor(mode), time = '09:00', cg = 'none' } = {}) => `${text}|${scene}|${time}|${cast}|${cg}`;
const coreStory = mode => [
  row(mode, '甲。', `${A}:微笑`, { time: '17:57' }),
  row(mode, '乙。', `${B}:平静`, { time: '17:58' }),
  row(mode, '丙。', `${A}:害羞`, { time: '17:59' }),
  row(mode, '丁。', 'none', { time: '18:00' }),
  row(mode, '戊。', `${C}:微笑`, { time: '18:01' }),
].join('\n');
const pairStory = mode => [
  row(mode, '甲。', `${A}:微笑;${B}:平静`),
  row(mode, '乙。', `${B}:大笑;${A}:害羞`, { time: '09:01' }),
  row(mode, '丙。', `${A}:平静;${B}:微笑`, { scene: otherSceneFor(mode), time: '09:02' }),
  row(mode, '丁。', `${A}:大笑;${B}:严肃`, { scene: otherSceneFor(mode), time: '09:03' }),
].join('\n');
const emotions = ['平静', '微笑', '大笑', '害羞', '严肃', '不满', '得意'];
const heightStory = mode => Array.from({ length: 18 }, (_, i) => row(mode,
  `第${i + 1}段，山路渐渐安静下来。`,
  i % 2 ? `${B}:${emotions[(i + 2) % emotions.length]};${A}:${emotions[i % emotions.length]}` : `${A}:${emotions[i % emotions.length]};${B}:${emotions[(i + 2) % emotions.length]}`,
  { time: `10:${String(i).padStart(2, '0')}` },
)).join('\n');

const evidenceRoot = path.join(workspace, '.scene3d-work');
const directory = process.argv[2] || path.join(evidenceRoot, `portrait-cast-${new Date().toISOString().replace(/[:.]/g, '-')}`);
assert.ok(path.isAbsolute(directory), 'Evidence directory must be absolute');
const relativeEvidence = path.relative(evidenceRoot, directory);
assert.ok(relativeEvidence && relativeEvidence !== '..' && !relativeEvidence.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeEvidence), 'Evidence directory must be inside .scene3d-work');
await mkdir(directory);

async function readView(page) {
  return page.evaluate(() => {
    const viewport = document.getElementById('main-viewport');
    const containers = Array.from(viewport.querySelectorAll('.slg-layer-container'));
    const container = containers[containers.length - 1];
    const image = selector => {
      const img = container?.querySelector(`${selector} img`);
      return img ? { alt: img.alt, src: decodeURIComponent(img.src) } : null;
    };
    const cast = Array.from(container?.querySelectorAll('.slg-emotion-layer') || [], layer => {
      const img = layer.querySelector('img');
      const rect = layer.getBoundingClientRect();
      const style = getComputedStyle(layer);
      return {
        alt: img?.alt, src: img ? decodeURIComponent(img.src) : null,
        side: layer.classList.contains('slg-cast-left') ? 'left' : layer.classList.contains('slg-cast-right') ? 'right' : 'single',
        x: rect.x, width: rect.width, height: rect.height,
        display: style.display, visibility: style.visibility,
      };
    }).sort((a, b) => ({ left: 0, single: 1, right: 2 })[a.side] - ({ left: 0, single: 1, right: 2 })[b.side]);
    const node = document.getElementById('story-text');
    return {
      currentPage, expanded: isStoryExpanded, mode: GameMode,
      containers: containers.length,
      masks: viewport.querySelectorAll('.slg-interaction-mask').length,
      cast, scene: image('.slg-scene-layer'), cg: image('.slg-cg-layer'),
      sceneTime: container?.querySelector('.slg-scene-time')?.textContent ?? null,
      sceneName: container?.querySelector('.scene-title')?.textContent ?? null,
      text: node.innerText,
      dotCount: document.querySelectorAll('#page-indicator .page-dot').length,
      playing: galPresentation.isPlaying(),
      paperHidden: document.querySelector('.scene3d-page-turn')?.hidden ?? true,
    };
  });
}

async function expectView(page, expected) {
  try {
    await page.waitForFunction(wanted => {
      const viewport = document.getElementById('main-viewport');
      const containers = Array.from(viewport.querySelectorAll('.slg-layer-container'));
      if (containers.length !== 1) return false;
      const container = containers[0];
      const cast = Array.from(container.querySelectorAll('.slg-emotion-layer'), layer => ({
        alt: layer.querySelector('img')?.alt,
        side: layer.classList.contains('slg-cast-left') ? 0 : layer.classList.contains('slg-cast-right') ? 2 : 1,
      })).sort((a, b) => a.side - b.side).map(entry => entry.alt);
      if (wanted.alts && JSON.stringify(cast) !== JSON.stringify(wanted.alts)) return false;
      if (wanted.currentPage !== undefined && currentPage !== wanted.currentPage) return false;
      if (wanted.cg !== undefined && !!container.querySelector('.slg-cg-layer') !== wanted.cg) return false;
      if (wanted.time !== undefined && (container.querySelector('.slg-scene-time')?.textContent ?? null) !== wanted.time) return false;
      const src = decodeURIComponent(container.querySelector('.slg-scene-layer img')?.src || '');
      if (wanted.dayNight && !(src.includes(`_${wanted.dayNight}.webp`) || src.includes(`/${wanted.dayNight}/`) || src.includes(`-${wanted.dayNight}.webp`))) return false;
      return document.querySelector('.scene3d-page-turn')?.hidden !== false;
    }, { timeout: 8000 }, expected);
  } catch (error) {
    throw new Error(`Actual layers did not settle to ${JSON.stringify(expected)}; actual=${JSON.stringify(await readView(page))}`, { cause: error });
  }
  const view = await readView(page);
  assert.equal(view.containers, 1, 'Only one presentation container may remain');
  assert.equal(view.masks, expected.masks ?? 1, 'Interaction mask count must match the current layout');
  for (const layer of view.cast) {
    assert.notEqual(layer.display, 'none', 'Cast layer must participate in actual layout');
    assert.notEqual(layer.visibility, 'hidden', 'Cast layer must be visible');
    assert.ok(layer.width > 0 && layer.height > 0, 'Cast layer must have actual browser geometry');
  }
  if (view.cast.length === 2) {
    assert.deepEqual(view.cast.map(layer => layer.side), ['left', 'right']);
    assert.ok(view.cast[0].x + view.cast[0].width / 2 < view.cast[1].x + view.cast[1].width / 2, 'Left cast must actually render left of right cast');
  }
  return view;
}

const readFrames = page => page.evaluate(() => JSON.parse(JSON.stringify(slgModeData)));
const rawFrames = page => page.evaluate(() => JSON.stringify(slgModeData));
const spreads = page => page.evaluate(() => {
  const node = document.getElementById('story-text');
  return layoutPortraitSpread(node, node.parentElement).map(({ first, last }) => ({ first, last }));
});

async function displayIndex(page, index, { reset = false } = {}) {
  await page.evaluate(async ({ index, reset }) => {
    if (reset) {
      galPresentation.reset();
      galPresentation.clearLayers(document.getElementById('main-viewport'));
    }
    currentPage = index;
    updateStoryDisplay();
    if (GameMode === 0 && !galPresentation.isPlaying()) await galPresentation.enter({ source: 'page', pageIndex: index, curtain: false });
  }, { index, reset });
}

async function prepare(page, mode, source, { cgEnabled = true } = {}) {
  await page.setViewport(portrait);
  const initial = await page.evaluate(async ({ mode, source, cgEnabled, names }) => {
    if (isStoryExpanded) doToggleStoryExpand();
    galPresentation.reset();
    galPresentation.clearLayers(document.getElementById('main-viewport'));
    GameMode = mode;
    companionNPC = names;
    mapLocation = '龟兹';
    seasonStatus = 'spring';
    dayNightStatus = 'daytime';
    cgContentEnabled = cgEnabled;
    randIdx = 1;
    applyLayoutMode(0);
    const parsedFrames = JSON.parse(JSON.stringify(parseSlgMainText(source)));
    currentStoryText = source;
    renderMainText(source);
    galPresentation.reset();
    galPresentation.clearLayers(document.getElementById('main-viewport'));
    currentPage = 0;
    updateStoryDisplay();
    if (mode === 0) await galPresentation.enter({ source: 'page', pageIndex: 0, curtain: false });
    return { parsedFrames, renderedFrames: JSON.parse(JSON.stringify(slgModeData)) };
  }, { mode, source, cgEnabled, names: [A, B, C] });
  assert.deepEqual(initial.renderedFrames, initial.parsedFrames, 'Initial aggregation must leave parsed source frames unchanged');
}

function expectedCast(frames, spread, previousOrder = null) {
  const latest = new Map();
  let lastOrder = [];
  for (const frame of frames.slice(spread.first, spread.last + 1)) {
    const cast = (frame.cast || []).filter(member => member.npc && member.npc !== 'none');
    if (cast.length) lastOrder = cast.map(member => member.npc);
    for (const member of cast) latest.set(member.npc, member.emotion || '平静');
  }
  let order = [...lastOrder, ...latest.keys()].filter((npc, i, all) => all.indexOf(npc) === i);
  if (order.length === 2 && previousOrder?.length === 2 && previousOrder.every(npc => latest.has(npc))) order = previousOrder;
  return { order, alts: order.map(npc => `${npc}-${latest.get(npc)}`) };
}

async function nextPaint(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function holdAnimationFrames(page) {
  await page.evaluate(() => {
    const raf = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
    const held = { raf, cancel, callbacks: new Map(), next: -1 };
    window.__portraitCastHeldRaf = held;
    window.requestAnimationFrame = callback => {
      const id = held.next--;
      held.callbacks.set(id, callback);
      return id;
    };
    window.cancelAnimationFrame = id => {
      if (!held.callbacks.delete(id)) cancel.call(window, id);
    };
  });
}

async function releaseAnimationFrames(page) {
  return page.evaluate(() => {
    const held = window.__portraitCastHeldRaf;
    if (!held) return 0;
    window.requestAnimationFrame = held.raf;
    window.cancelAnimationFrame = held.cancel;
    delete window.__portraitCastHeldRaf;
    for (const callback of held.callbacks.values()) held.raf.call(window, callback);
    return held.callbacks.size;
  });
}

const checks = [
  ['union-emotion-time-navigation', async (page, mode) => {
    await prepare(page, mode, coreStory(mode));
    const frames = await readFrames(page), original = await rawFrames(page);
    assert.equal(frames.length, 5, 'All three valid NPCs must survive parser filtering in both modes');
    assert.deepEqual(await spreads(page), [{ first: 0, last: 3 }, { first: 4, last: 4 }], 'A→B→A→none fits one page; C starts the next page');
    const first = await expectView(page, { alts: [`${A}-害羞`, `${B}-平静`], time: '18:00', dayNight: '夜', cg: false, currentPage: 0 });
    for (const text of ['甲。', '乙。', '丙。', '丁。']) assert.ok(first.text.includes(text));
    assert.ok(!first.text.includes('戊。'), 'Third NPC paragraph must stay on the next page');
    assert.equal(first.dotCount, 2);
    await page.click('#story-next-btn');
    await expectView(page, { alts: [`${C}-微笑`], time: '18:01', dayNight: '夜', cg: false, currentPage: 4 });
    await page.click('#story-prev-btn');
    await expectView(page, { alts: [`${A}-害羞`, `${B}-平静`], currentPage: 0 });
    await page.click('#page-indicator .page-dot:nth-child(2)');
    await expectView(page, { alts: [`${C}-微笑`], currentPage: 4 });
    await page.click('#page-indicator .page-dot:first-child');
    await expectView(page, { alts: [`${A}-害羞`, `${B}-平静`], currentPage: 0 });
    const rect = await page.$eval('#story-text', node => {
      const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    await page.mouse.click(rect.left + rect.width * 0.9, rect.top + rect.height * 0.5);
    await expectView(page, { alts: [`${C}-微笑`], currentPage: 4 });
    const backRect = await page.$eval('#story-text', node => {
      const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    await page.mouse.click(backRect.left + backRect.width * 0.1, backRect.top + backRect.height * 0.5);
    await expectView(page, { alts: [`${A}-害羞`, `${B}-平静`], currentPage: 0 });
    assert.equal(await rawFrames(page), original, 'Navigation must not mutate source frames');
  }],
  ['terminal-order-and-deterministic-pair-anchors', async (page, mode) => {
    await prepare(page, mode, pairStory(mode));
    const original = await rawFrames(page);
    assert.deepEqual(await spreads(page), [{ first: 0, last: 1 }, { first: 2, last: 3 }]);
    await expectView(page, { alts: [`${B}-大笑`, `${A}-害羞`], time: '09:01', currentPage: 0 });
    await page.click('#story-next-btn');
    await expectView(page, { alts: [`${B}-严肃`, `${A}-大笑`], time: '09:03', currentPage: 2 });
    await page.click('#story-prev-btn');
    await expectView(page, { alts: [`${B}-大笑`, `${A}-害羞`], currentPage: 0 });
    // Reset erases browsing history. The previous spread must still determine anchors.
    await displayIndex(page, 2, { reset: true });
    await expectView(page, { alts: [`${B}-严肃`, `${A}-大笑`], currentPage: 2 });
    assert.equal(await rawFrames(page), original);
  }],
  ['height-regroup-refreshes-same-index', async (page, mode) => {
    await prepare(page, mode, heightStory(mode));
    const frames = await readFrames(page), original = await rawFrames(page);
    const beforeSpreads = await spreads(page), beforeCast = expectedCast(frames, beforeSpreads[0]);
    assert.ok(beforeSpreads[0].last > 0, 'Baseline viewport must hold multiple short frames');
    const before = await expectView(page, { alts: beforeCast.alts, currentPage: 0 });
    let afterSpreads;
    for (const viewport of [{ ...portrait, height: 600 }, { ...portrait, width: 320, height: 500 }, { ...portrait, width: 280, height: 420 }]) {
      await page.setViewport(viewport);
      await page.evaluate(() => { applyLayoutMode(0); updateStoryDisplay(); });
      afterSpreads = await spreads(page);
      if (afterSpreads[0].last !== beforeSpreads[0].last) break;
    }
    assert.notEqual(afterSpreads[0].last, beforeSpreads[0].last, 'Viewport size must change the first spread grouping');
    const afterCast = expectedCast(frames, afterSpreads[0]);
    assert.notDeepEqual(afterCast.alts, beforeCast.alts, 'Fixture must expose a stale same-index render');
    const after = await expectView(page, { alts: afterCast.alts, currentPage: 0 });
    assert.notDeepEqual(after.cast.map(layer => layer.alt), before.cast.map(layer => layer.alt));
    assert.equal(await rawFrames(page), original);
    return { before: beforeSpreads[0], after: afterSpreads[0] };
  }],
  ['viewport-reflow-is-automatic', async (page, mode) => {
    await prepare(page, mode, heightStory(mode));
    const frames = await readFrames(page), original = await rawFrames(page);
    const beforeSpreads = await spreads(page);
    const before = await expectView(page, { alts: expectedCast(frames, beforeSpreads[0]).alts, currentPage: 0 });
    // Do not invoke layoutPortraitSpread/updateStoryDisplay after the mutation until
    // the rendered text itself proves that the production observer has repaginated.
    await page.setViewport({ ...portrait, height: 600 });
    await page.waitForFunction(oldText => currentPage === 0 && document.getElementById('story-text').innerText !== oldText, { timeout: 8000 }, before.text);
    const afterSpreads = await spreads(page);
    assert.notEqual(afterSpreads[0].last, beforeSpreads[0].last);
    const afterCast = expectedCast(frames, afterSpreads[0]);
    assert.notDeepEqual(afterCast.alts, before.cast.map(layer => layer.alt));
    await expectView(page, { alts: afterCast.alts, currentPage: 0 });
    assert.equal(await rawFrames(page), original);
    return { before: beforeSpreads[0], after: afterSpreads[0], explicitDisplayUpdate: false };
  }],
  ['font-reflow-is-automatic', async (page, mode) => {
    await prepare(page, mode, heightStory(mode));
    const frames = await readFrames(page), original = await rawFrames(page);
    const beforeSpreads = await spreads(page), beforeCast = expectedCast(frames, beforeSpreads[0]);
    const before = await expectView(page, { alts: beforeCast.alts, currentPage: 0 });
    const originalStyle = await page.$eval('#story-text', node => node.getAttribute('style'));
    let detail;
    try {
      await page.$eval('#story-text', node => { node.style.fontSize = '30px'; });
      await page.waitForFunction(oldText => currentPage === 0 && document.getElementById('story-text').innerText !== oldText, { timeout: 8000 }, before.text);
      const afterSpreads = await spreads(page), afterCast = expectedCast(frames, afterSpreads[0]);
      assert.notEqual(afterSpreads[0].last, beforeSpreads[0].last);
      assert.notDeepEqual(afterCast.alts, beforeCast.alts);
      await expectView(page, { alts: afterCast.alts, currentPage: 0 });
      assert.equal(await rawFrames(page), original);
      detail = { before: beforeSpreads[0], after: afterSpreads[0], fontSize: '30px', explicitDisplayUpdate: false };
    } finally {
      await page.$eval('#story-text', (node, originalStyle) => {
        if (originalStyle === null) node.removeAttribute('style'); else node.setAttribute('style', originalStyle);
      }, originalStyle);
    }
    await expectView(page, { alts: beforeCast.alts, currentPage: 0 });
    return detail;
  }],
  ['viewport-cache-read-before-observer-still-refreshes-dom', async (page, mode) => {
    await prepare(page, mode, heightStory(mode));
    const frames = await readFrames(page), original = await rawFrames(page);
    const beforeSpreads = await spreads(page);
    const before = await expectView(page, { alts: expectedCast(frames, beforeSpreads[0]).alts, currentPage: 0 });
    await nextPaint(page);
    await holdAnimationFrames(page);
    let preloaded, heldCallbacks;
    try {
      await page.setViewport({ ...portrait, height: 600 });
      preloaded = await page.evaluate(() => {
        const node = document.getElementById('story-text');
        return {
          spreads: layoutPortraitSpread(node, node.parentElement).map(({ first, last }) => ({ first, last })),
          renderedText: node.innerText,
        };
      });
      assert.equal(preloaded.renderedText, before.text, 'Fixture must preload the new cache while old text is still displayed');
      assert.notEqual(preloaded.spreads[0].last, beforeSpreads[0].last);
    } finally {
      heldCallbacks = await releaseAnimationFrames(page);
    }
    await page.waitForFunction(oldText => currentPage === 0 && document.getElementById('story-text').innerText !== oldText, { timeout: 8000 }, before.text);
    await expectView(page, { alts: expectedCast(frames, preloaded.spreads[0]).alts, time: frames[preloaded.spreads[0].last].time, currentPage: 0 });
    assert.equal(await rawFrames(page), original);
    return { before: beforeSpreads[0], preloaded: preloaded.spreads[0], heldCallbacks, explicitDisplayUpdate: false };
  }],
  ['inline-font-cache-read-before-observer-still-refreshes-dom', async (page, mode) => {
    await prepare(page, mode, heightStory(mode));
    const frames = await readFrames(page), original = await rawFrames(page);
    const beforeSpreads = await spreads(page), beforeCast = expectedCast(frames, beforeSpreads[0]);
    const before = await expectView(page, { alts: beforeCast.alts, currentPage: 0 });
    const originalStyle = await page.$eval('#story-text', node => node.getAttribute('style'));
    let detail;
    try {
      const preloaded = await page.evaluate(() => {
        const node = document.getElementById('story-text');
        node.style.fontSize = '30px';
        return {
          spreads: layoutPortraitSpread(node, node.parentElement).map(({ first, last }) => ({ first, last })),
          renderedText: node.innerText,
        };
      });
      assert.equal(preloaded.renderedText, before.text, 'Font mutation and cache read occur before the mutation observer can paint');
      assert.notEqual(preloaded.spreads[0].last, beforeSpreads[0].last);
      await page.waitForFunction(oldText => currentPage === 0 && document.getElementById('story-text').innerText !== oldText, { timeout: 8000 }, before.text);
      await expectView(page, { alts: expectedCast(frames, preloaded.spreads[0]).alts, time: frames[preloaded.spreads[0].last].time, currentPage: 0 });
      assert.equal(await rawFrames(page), original);
      detail = { before: beforeSpreads[0], preloaded: preloaded.spreads[0], explicitDisplayUpdate: false };
    } finally {
      await page.$eval('#story-text', (node, originalStyle) => {
        if (originalStyle === null) node.removeAttribute('style'); else node.setAttribute('style', originalStyle);
      }, originalStyle);
    }
    await expectView(page, { alts: beforeCast.alts, currentPage: 0 });
    return detail;
  }],
  ['font-loadingdone-invalidates-cache-and-reflows-real-glyphs', async (page, mode) => {
    await prepare(page, mode, heightStory(mode));
    const frames = await readFrames(page), original = await rawFrames(page);
    const originalSpreads = await spreads(page), originalCast = expectedCast(frames, originalSpreads[0]);
    await expectView(page, { alts: originalCast.alts, currentPage: 0 });
    const originalStyle = await page.$eval('#story-text', node => node.getAttribute('style'));
    let detail;
    try {
      await page.$eval('#story-text', node => {
        node.style.setProperty('font-family', 'PortraitCastFontEpoch, sans-serif', 'important');
        node.style.setProperty('font-size', '18px', 'important');
      });
      await nextPaint(page);
      const beforeSpreads = await spreads(page), beforeCast = expectedCast(frames, beforeSpreads[0]);
      const before = await expectView(page, { alts: beforeCast.alts, time: frames[beforeSpreads[0].last].time, currentPage: 0 });
      const fontMetrics = await page.evaluate(async () => {
        const node = document.getElementById('story-text');
        const measure = () => {
          const style = getComputedStyle(node), probe = document.createElement('span');
          Object.assign(probe.style, { position: 'fixed', left: '-10000px', whiteSpace: 'pre', visibility: 'hidden' });
          probe.style.setProperty('font-family', style.fontFamily, 'important');
          probe.style.setProperty('font-size', style.fontSize, 'important');
          probe.textContent = '山路渐渐安静下来。';
          document.body.appendChild(probe);
          const width = probe.getBoundingClientRect().width;
          probe.remove();
          return { width, family: style.fontFamily, size: style.fontSize };
        };
        const before = measure();
        window.__portraitCastFontCacheBefore = layoutPortraitSpread(node, node.parentElement);
        const font = new FontFace('PortraitCastFontEpoch', `url("${new URL('assets/fonts/fusion-pixel-zh-hans.woff2', document.baseURI)}")`, { sizeAdjust: '180%' });
        if (font.sizeAdjust !== '180%') throw Error('Chromium must support FontFace.sizeAdjust for the metric-change fixture');
        await font.load();
        document.fonts.add(font);
        window.__portraitCastLoadedFont = font;
        const after = measure();
        document.fonts.dispatchEvent(new Event('loadingdone'));
        return { before, after };
      });
      assert.ok(fontMetrics.before.family.includes('PortraitCastFontEpoch'), `The fixture must override the theme's important font family: ${JSON.stringify(fontMetrics)}`);
      assert.equal(fontMetrics.after.family, fontMetrics.before.family, 'Loading changes font metrics without changing computed family');
      assert.equal(fontMetrics.after.size, fontMetrics.before.size, 'Loading changes font metrics without changing computed size');
      assert.ok(fontMetrics.after.width > fontMetrics.before.width * 1.3, `The local loaded font must measurably change real glyph advances: ${JSON.stringify(fontMetrics)}`);
      await page.waitForFunction(oldText => currentPage === 0 && document.getElementById('story-text').innerText !== oldText, { timeout: 8000 }, before.text);
      const reloaded = await page.evaluate(() => {
        const node = document.getElementById('story-text'), current = layoutPortraitSpread(node, node.parentElement);
        return { rebuilt: current !== window.__portraitCastFontCacheBefore, spreads: current.map(({ first, last }) => ({ first, last })) };
      });
      assert.equal(reloaded.rebuilt, true, 'loadingdone must rebuild the layout cache even when computed typography is unchanged');
      assert.notEqual(reloaded.spreads[0].last, beforeSpreads[0].last);
      await expectView(page, { alts: expectedCast(frames, reloaded.spreads[0]).alts, time: frames[reloaded.spreads[0].last].time, currentPage: 0 });
      // Repeating the event with identical metrics must still invalidate the cache.
      await page.evaluate(() => {
        const node = document.getElementById('story-text');
        window.__portraitCastFontCacheBefore = layoutPortraitSpread(node, node.parentElement);
        document.fonts.dispatchEvent(new Event('loadingdone'));
      });
      await nextPaint(page);
      assert.equal(await page.evaluate(() => {
        const node = document.getElementById('story-text');
        return layoutPortraitSpread(node, node.parentElement) !== window.__portraitCastFontCacheBefore;
      }), true, 'Every loadingdone invalidates the cached font measurement generation');
      await expectView(page, { alts: expectedCast(frames, reloaded.spreads[0]).alts, time: frames[reloaded.spreads[0].last].time, currentPage: 0 });
      assert.equal(await rawFrames(page), original);
      detail = { before: beforeSpreads[0], after: reloaded.spreads[0], fontMetrics, cacheRebuilt: reloaded.rebuilt, explicitDisplayUpdate: false };
    } finally {
      await page.$eval('#story-text', (node, originalStyle) => {
        if (window.__portraitCastLoadedFont) document.fonts.delete(window.__portraitCastLoadedFont);
        delete window.__portraitCastLoadedFont;
        delete window.__portraitCastFontCacheBefore;
        if (originalStyle === null) node.removeAttribute('style'); else node.setAttribute('style', originalStyle);
        document.fonts.dispatchEvent(new Event('loadingdone'));
      }, originalStyle);
    }
    await expectView(page, { alts: originalCast.alts, currentPage: 0 });
    return detail;
  }],
  ['height-breaks-preserve-the-same-pair', async (page, mode) => {
    await prepare(page, mode, heightStory(mode));
    const frames = await readFrames(page), pages = await spreads(page);
    assert.ok(pages.length > 1, 'Height fixture must produce multiple spreads without scene/CG changes');
    const first = expectedCast(frames, pages[0]);
    const second = expectedCast(frames, pages[1], first.order);
    await expectView(page, { alts: first.alts, currentPage: 0 });
    await page.click('#story-next-btn');
    await expectView(page, { alts: second.alts, currentPage: pages[1].first });
    await displayIndex(page, pages[1].first, { reset: true });
    await expectView(page, { alts: second.alts, currentPage: pages[1].first });
  }],
  ['legacy-tail-resolves-preceding-time', async (page, mode) => {
    const source = [
      row(mode, '甲。', `${A}:微笑`, { time: '17:59' }),
      `乙。|${B}|${sceneFor(mode)}|平静|none`,
    ].join('\n');
    await prepare(page, mode, source);
    const original = await rawFrames(page);
    assert.deepEqual(await spreads(page), [{ first: 0, last: 1 }]);
    await page.evaluate(() => { dayNightStatus = 'night'; updateStoryDisplay(); });
    await expectView(page, { alts: [`${B}-平静`, `${A}-微笑`], time: null, dayNight: '昼', currentPage: 0 });
    assert.equal(await rawFrames(page), original, 'Synthetic old-format tail must retain source frame identity/time fallback');
  }],
  ['castless-tail-cannot-resurrect-cg', async (page, mode) => {
    const source = [
      row(mode, '甲。', `${A}:微笑`, { time: '17:59' }),
      row(mode, '乙。', 'none', { time: '18:00', cg: '露胸' }),
    ].join('\n');
    await prepare(page, mode, source);
    const original = await rawFrames(page);
    const frames = await readFrames(page);
    assert.equal(frames[1].cast.length, 0, 'Tail must really have no valid NPC');
    assert.equal(frames[1].cg, '露胸', 'The inert CG marker must remain in the source frame');
    assert.deepEqual(await spreads(page), [{ first: 0, last: 1 }]);
    const view = await expectView(page, { alts: [`${A}-微笑`], cg: false, time: '18:00', dayNight: '夜', currentPage: 0 });
    assert.ok(view.text.includes('甲。') && view.text.includes('乙。'));
    await page.evaluate(() => { cgContentEnabled = false; updateStoryDisplay(); });
    await expectView(page, { alts: [`${A}-微笑`], cg: false, currentPage: 0 });
    await page.evaluate(() => { cgContentEnabled = true; updateStoryDisplay(); });
    await expectView(page, { alts: [`${A}-微笑`], cg: false, currentPage: 0 });
    assert.equal(await rawFrames(page), original, 'Aggregation must not give a castless source frame a CG owner');
  }],
  ['effective-cg-switch-rebuilds-boundaries', async (page, mode) => {
    const source = [
      row(mode, '甲。', `${A}:微笑;${B}:平静`, { cg: '露胸' }),
      row(mode, '乙。', `${A}:害羞;${C}:平静`, { cg: '露胸', time: '09:01' }),
      row(mode, '丙。', `${A}:大笑;${B}:微笑`, { cg: '露胸', time: '09:02' }),
    ].join('\n');
    await prepare(page, mode, source);
    const original = await rawFrames(page);
    assert.deepEqual(await spreads(page), [{ first: 0, last: 2 }], 'Same effective CG does not acquire the no-CG NPC-union boundary');
    const enabled = await expectView(page, { cg: true, currentPage: 0 });
    assert.ok(enabled.cg.src.includes(`/${A}/`) && enabled.cg.src.includes('露胸1.webp'));
    await page.evaluate(() => { cgContentEnabled = false; updateStoryDisplay(); });
    assert.deepEqual(await spreads(page), [{ first: 0, last: 0 }, { first: 1, last: 1 }, { first: 2, last: 2 }], 'Disabled CG makes every AB/AC/AB transition a third-person boundary');
    await expectView(page, { alts: [`${A}-微笑`, `${B}-平静`], cg: false, currentPage: 0 });
    await page.click('#story-next-btn');
    await expectView(page, { alts: [`${A}-害羞`, `${C}-平静`], cg: false, currentPage: 1 });
    // Turn CG back on while the original frame index stays inside the recombined page.
    await page.evaluate(() => { cgContentEnabled = true; updateStoryDisplay(); });
    assert.deepEqual(await spreads(page), [{ first: 0, last: 2 }]);
    await expectView(page, { cg: true, currentPage: 1 });
    assert.equal(await rawFrames(page), original);
  }],
  ['return-to-displayed-page-during-cover-is-not-dropped', async (page, mode) => {
    const source = [
      row(mode, '甲。', `${A}:微笑`),
      row(mode, '乙。', `${B}:平静`, { scene: otherSceneFor(mode), time: '09:01' }),
    ].join('\n');
    await prepare(page, mode, source);
    const original = await rawFrames(page);
    assert.deepEqual(await spreads(page), [{ first: 0, last: 0 }, { first: 1, last: 1 }]);
    await expectView(page, { alts: [`${A}-微笑`], time: '09:00', currentPage: 0 });
    await page.click('#story-next-btn');
    // Click the actual previous button in the same browser task that observes A.
    // This preserves the real page handler and curtain while removing input latency
    // as a race between the assertion and the queued B paint.
    const coverProbe = await page.waitForFunction(npc => {
      const paper = document.querySelector('.scene3d-page-turn'), sheet = document.querySelector('.scene3d-page-sheet');
      const displayed = Array.from(document.querySelectorAll('#main-viewport .slg-emotion-layer img'), img => img.alt);
      if (currentPage !== 1 || paper?.hidden !== false || displayed.length !== 1 || displayed[0] !== `${npc}-微笑`) return false;
      const probe = { currentPage, displayed, opacity: sheet ? Number(getComputedStyle(sheet).opacity) : 0, paperHidden: paper.hidden };
      document.getElementById('story-prev-btn').click();
      return probe;
    }, { timeout: 8000 }, A);
    const duringCover = await coverProbe.jsonValue();
    await coverProbe.dispose();
    assert.deepEqual(duringCover.displayed, [`${A}-微笑`], 'Return must target the currently displayed A while B is still covered');
    assert.equal(duringCover.paperHidden, false);
    await expectView(page, { alts: [`${A}-微笑`], time: '09:00', currentPage: 0 });
    assert.equal(await rawFrames(page), original);
    return { requestedTargetDuringCover: duringCover.currentPage, displayedDuringCover: duringCover.displayed, coverOpacity: duringCover.opacity, finalPage: 0 };
  }],
  ['expand-collapse-and-orientation-preserve-raw-anchor', async (page, mode) => {
    await prepare(page, mode, coreStory(mode));
    const original = await rawFrames(page);
    // Anchor inside a spread rather than at its first frame.
    await displayIndex(page, 1);
    await expectView(page, { alts: [`${A}-害羞`, `${B}-平静`], currentPage: 1, dayNight: '夜' });
    await page.click('#story-expand-btn');
    await page.waitForFunction(() => isStoryExpanded === true);
    const expandedText = await page.$eval('#story-text', node => node.innerText);
    for (const text of ['甲。', '乙。', '丙。', '丁。', '戊。']) assert.ok(expandedText.includes(text), 'Expanded reading must contain every original paragraph');
    await page.click('#story-expand-btn');
    await page.waitForFunction(() => isStoryExpanded === false);
    if (mode === 0) {
      const collapsed = await readView(page);
      assert.equal(collapsed.currentPage, 1, 'GM0 collapse preserves the raw anchor in operation mode');
      assert.equal(collapsed.playing, false, 'GM0 expanded reading exits GAL and collapse keeps operation mode');
      assert.equal(collapsed.containers, 0);
      assert.equal(collapsed.masks, 0);
      for (const text of ['甲。', '乙。', '丙。', '丁。']) assert.ok(collapsed.text.includes(text));
      await page.click('.story-content-wrapper');
    }
    await expectView(page, { alts: [`${A}-害羞`, `${B}-平静`], currentPage: 1, dayNight: '夜' });
    await page.setViewport(landscape);
    await page.evaluate(() => { applyLayoutMode(1); updateStoryDisplay(); });
    const horizontal = await expectView(page, { alts: [`${B}-平静`], currentPage: 1, time: '17:58', dayNight: '昼', masks: 0 });
    assert.equal(horizontal.dotCount, 5, 'Landscape retains original one-frame page dots');
    await page.setViewport(portrait);
    await page.evaluate(() => { applyLayoutMode(0); updateStoryDisplay(); });
    if (mode === 0) {
      const returned = await readView(page);
      assert.equal(returned.currentPage, 1, 'Orientation changes preserve the original frame anchor');
      assert.equal(returned.playing, false, 'The landscape stage exits GM0 GAL; returning portrait keeps operation mode');
      assert.equal(returned.containers, 0);
      assert.equal(returned.masks, 0);
      assert.equal(returned.dotCount, 2);
      for (const text of ['甲。', '乙。', '丙。', '丁。']) assert.ok(returned.text.includes(text));
      await page.click('.story-content-wrapper');
    }
    const vertical = await expectView(page, { alts: [`${A}-害羞`, `${B}-平静`], currentPage: 1, time: '18:00', dayNight: '夜' });
    assert.equal(vertical.dotCount, 2);
    assert.equal(await rawFrames(page), original);
  }],
];

const results = [], failures = [];
const server = await startTestServer({ gameRoot: workspace });
let browser;
try {
  browser = await launchBrowser();
  for (const mode of [0, 1]) {
    const channel = `portrait-cast-gm${mode}`;
    const session = await newGameContext(browser, server, {
      payload: await json(path.join(fixturesRoot, `saves/${mode === 0 ? 'map' : 'gal'}.json`)),
      channel, viewport: portrait, scene3dPreferences: { enabled: false },
    });
    try {
      await startGame(session, server);
      await session.page.evaluate(() => closeModal());
      for (const [name, check] of checks) {
        const label = `gm${mode}-${name}`;
        try {
          const detail = await check(session.page, mode);
          const view = await readView(session.page);
          await artifact(directory, `${label}.json`, { status: 'PASS', detail, view, spreads: await spreads(session.page) });
          if (name === 'union-emotion-time-navigation') await session.page.screenshot({ path: path.join(directory, `${label}.png`) });
          results.push({ label, status: 'PASS', ...(detail ? { detail } : {}) });
          console.log(`PASS ${label}`);
        } catch (error) {
          const failure = { label, status: 'FAIL', message: error.message, stack: error.stack };
          failures.push(failure); results.push(failure);
          await saveSessionEvidence(session, directory, label);
          const capture = async operation => {
            try { return await operation(); }
            catch (captureError) { return { captureError: captureError.message }; }
          };
          await artifact(directory, `${label}-view.json`, {
            view: await capture(() => readView(session.page)),
            spreads: await capture(() => spreads(session.page)),
            frames: await capture(() => readFrames(session.page)),
          });
          console.error(`FAIL ${label}: ${error.message}`);
        }
      }
      try { assertSessionSafe(session, server, channel); }
      catch (error) { failures.push({ label: `${channel}-offline-policy`, message: error.message }); }
      await artifact(directory, `gm${mode}-network.json`, session.network);
      await artifact(directory, `gm${mode}-console.json`, session.logs);
    } finally { await session.close(); }
  }
} finally {
  await browser?.close();
  await server.close();
  await artifact(directory, 'results.json', { results, failures });
}
console.log(`Portrait cast evidence: ${directory}`);
assert.deepEqual(failures, [], `${failures.length} portrait cast/browser checks failed; see ${directory}`);
