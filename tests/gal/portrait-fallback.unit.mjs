import test from 'node:test';
import assert from 'node:assert/strict';
import {access} from 'node:fs/promises';
import {loadPresentation} from './_sandbox.mjs';

const box = loadPresentation({ GameMode:0 });
const candidates = (npc, emotion, skin, context = {}) => Array.from(box.get('galSceneResources').portraitCandidates(
  {npc, emotion}, {skin, basePortrait:`img/NPC/${npc}.webp`, ...context}
));

test('15 位 NPC 的经典、全新、像素平静差分与两套静态图均有真实文件且不重复', async () => {
  const names = Object.keys(box.get('npcNameToId'));
  assert.equal(names.length, 15);
  for (const name of names) {
    const all = new Set();
    for (const skin of ['normal','modern','pixel']) {
      const urls = candidates(name, 'none', skin);
      assert.equal(urls.length, skin === 'modern' ? 3 : 2);
      assert.equal(urls.at(-1), `img/NPC/${name}.webp`);
      assert.match(urls[0], /\/平静\.webp$/);
      for (const url of urls) all.add(url);
    }
    assert.equal(all.size, 5);
    await Promise.all([...all].map(url => access(new URL('../../' + url, import.meta.url))));
  }
});

test('新版特殊 CG 保留原目录；静态立绘不重复拼接资源前缀，像素只尝试像素差分和经典静态', async () => {
  const urls = candidates('施延年', '特殊CG1', 'modern');
  assert.deepEqual(urls, ['img/表情差分和CG/施延年/表情差分/特殊CG1.webp', 'img/表情差分和CG/天山派人设新差分/施延年/平静.webp', 'img/NPC/天山派人设新/施延年.webp', 'img/NPC/施延年.webp']);
  await access(new URL('../../' + urls[0], import.meta.url));
  const prefixed = {assetUrl:p => '/game/'+p, basePortrait:'/game/img/NPC/施延年.webp'};
  assert.deepEqual(candidates('施延年', '微笑', 'modern', {...prefixed, staticOnly:true}), urls.slice(2).map(p => '/game/'+p));
  assert.deepEqual(candidates('施延年', '微笑', 'pixel', prefixed), ['/game/img/表情差分和CG/像素/施延年/微笑.webp', '/game/img/表情差分和CG/像素/施延年/平静.webp', prefixed.basePortrait]);
});

test('横屏阅读：首图、平静和新版静态依次失败，翻回本页跳过同轮缺图', () => {
  const stage = box.dom.document.createElement('div'); box.dom.viewport.appendChild(stage);
  const frame = {scene:'山门', cast:[{npc:'施延年', emotion:'微笑'}]};
  const missing = new Set();
  const paint = () => box.pres().renderLayers(stage, frame, {mode:0, context:{skin:'modern'}, portraitFallback:true, missing});
  const img = paint().querySelector('.slg-emotion-layer img');
  const urls = candidates('施延年','微笑','modern');
  for (const url of urls.slice(0, -1)) {
    assert.equal(img.src, url); img.dispatch('error'); assert.ok(missing.has(url));
  }
  assert.equal(img.src, urls.at(-1)); img.dispatch('load');
  assert.equal(paint().querySelector('.slg-emotion-layer img').src, urls.at(-1));
  box.pres().clearLayers(stage);
});
