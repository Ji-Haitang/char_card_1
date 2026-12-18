import assert from 'node:assert/strict';
import { launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace } from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const server = await startTestServer({gameRoot: workspace});
const browser = await launchBrowser();
const errors = [];
try {
  const session = await newGameContext(browser, server, {
    payload: await json(fixturesRoot + '/saves/map.json'), channel: 'pixel-landscape', style: 2,
    viewport: {width: 390, height: 844, deviceScaleFactor: 1},
    scene3dPreferences: {enabled: false, quality: 'low'}
  });
  const p = session.page;
  p.on('pageerror', error => errors.push(error.message));
  await startGame(session, server);
  await p.evaluate(() => { closeModal(); layoutMode = 0; applyLayoutMode(0); applyUIStyle(2); });
  await p.waitForSelector('.px-river', {visible: true});
  const image = () => p.evaluate(() => document.querySelector('.px-river').toDataURL());
  const checkAspect = async () => {
    const ratio = await p.$eval('.px-river', el => {
      const rect = el.getBoundingClientRect();
      return [el.width / el.height, rect.width / rect.height];
    });
    assert.deepEqual(ratio, [3, 3]);
  };
  await checkAspect();
  assert.match(await p.$eval('.px-river', el=>getComputedStyle(el).maskImage), /linear-gradient.*linear-gradient/);
  const first = await image();
  await p.waitForFunction(frame => document.querySelector('.px-river').toDataURL() !== frame, {timeout: 4000}, first);
  await p.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
  const stills = new Set();
  for (const season of ['spring', 'summer', 'autumn', 'winter']) {
    for (const light of ['day','night']) {
      await p.evaluate((s,l) => { seasonStatus = s; dayNightStatus = l === 'night' ? 'night' : 'daytime'; }, season, light);
      await p.waitForFunction((s,l) => document.body.dataset.pxSeason === s && document.body.dataset.pxLight === l, {timeout: 4000}, season, light);
      stills.add(await image());
    }
  }
  assert.equal(stills.size, 8);
  const staticFrame = await image();
  await p.type('#free-action-input', '天山');
  await p.click('#viewport-dock-gear');
  await p.waitForSelector('.viewport-dock.open', {timeout: 3000});
  await p.click('#viewport-dock-gear');
  await p.evaluate(() => showGameSettings());
  await p.waitForSelector('#game-settings-modal', {visible: true});
  await p.evaluate(() => closeGameSettings());
  assert.ok(staticFrame === await image(), 'reduced motion is still');
  for (const style of [0, 2, 1, 2]) {
    await p.evaluate(style => applyUIStyle(style), style);
    assert.equal(await p.$$eval('.px-river', nodes => nodes.length), style === 2 ? 1 : 0);
    assert.equal(await p.$eval('#free-action-input', el => el.value), '天山');
    if (style !== 2) {
      const unchanged = await p.evaluate(() => {
        const read = () => ['#main-viewport','.story-area','#free-action-send-btn','.viewport-dock-gear','#game-settings-modal .modal-content'].map(sel => {
          const el = document.querySelector(sel), style = getComputedStyle(el);
          return [style.background, style.color, style.fontFamily, style.border, style.boxShadow, el.offsetWidth, el.offsetHeight];
        });
        const links = [...document.querySelectorAll('link[href*="module/pixel-"]')];
        const original = read();
        links.forEach(link => link.disabled = true);
        const comparison = read();
        links.forEach(link => link.disabled = false);
        return JSON.stringify(original) === JSON.stringify(comparison) && !document.body.dataset.pxLight;
      });
      assert.ok(unchanged, `style ${style} changed`);
    }
  }
  await p.setViewport({width: 844, height: 390, deviceScaleFactor: 1});
  await p.evaluate(() => { layoutMode = 1; applyLayoutMode(1); });
  await p.waitForSelector('.stage-bubble .px-river', {visible: true});
  await checkAspect();
  await p.click('#stage-full');
  await p.waitForSelector('.stage-bubble.stage-full', {timeout: 3000});
  await p.click('#stage-full');
  await p.waitForSelector('.stage-bubble:not(.stage-full)', {timeout: 3000});
  assert.ok(await p.$$eval('.px-river', nodes => nodes.every(el => getComputedStyle(el).pointerEvents === 'none')));
  const geometry=await p.$eval('.stage-bubble .px-river', art=>{
    const rect=art.getBoundingClientRect(), bubble=art.parentElement.getBoundingClientRect();
    const gear=document.getElementById('viewport-dock-gear'), icon=gear.getBoundingClientRect();
    const expectedHeight=1.8*Math.min(bubble.height-2-12,innerHeight*.11,96);
    if(Math.abs(expectedHeight-rect.height)>0.1) throw Error(`River height ${rect.height}, expected ${expectedHeight}`);
    return {gap:bubble.top+2-(rect.top+rect.height*74/96), eaveGap:icon.left-(rect.left+rect.width*260/288),
      clickable:gear.contains(document.elementFromPoint(icon.left+2,icon.top+icon.height/2))};
  });
  assert.ok(Math.abs(geometry.gap)<=2 && geometry.eaveGap>=0 && geometry.eaveGap<=4 && geometry.clickable,JSON.stringify(geometry));
  assert.deepEqual(errors, []);
  console.log('Pixel landscape, 8 season/light states, reduced motion, switch isolation, input, settings, menu and reading passed');
} finally {
  await browser.close();
  await server.close();
}
