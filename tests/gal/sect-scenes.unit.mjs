import assert from 'node:assert/strict';
import { loadPresentation, read } from './_sandbox.mjs';

const logs = [];
const capture = (...args) => logs.push(args);
const box = loadPresentation({GameMode: 0, userLocation: 'yanwuchang'}, {console: {log: capture, warn: capture}});
const locations = box.get('locationNames');
// 天山派是总览，非门派子场景；none 是格式要求的占位符。
const expected = Object.entries(locations).filter(([id]) => id !== 'tianshanpai').map(([, name]) => name).sort();
box.run(await read('module/prompt-data-core.js'));
for (const [source, template] of [['105列表', await read('char_card_information/105列表.txt')], ['运行时', box.get('PROMPT_CORE_105')]]) {
    const blocks = [...template.matchAll(/<SceneList>\s*场景列表：[\s\S]*?<\/SceneList>/g)];
    assert.equal(blocks.length, 2, source);
    const names = [...blocks[1][0].matchAll(/^\s*-\s*([^\s:：]+)/gm)].map(m => m[1]);
    assert.deepEqual(names.sort(), expected, `${source} 门派 SceneList 与 locationNames 不一致`);
}
const parse = box.get('parseSlgMainText');
const line = scene => `走进公田。|${scene}|19:15|none|none`;
for (const name of ['公田', '天山派·公田', '公田附近', '公田内', '天山派·公田附近']) {
    assert.equal(parse(line(name))[0].scene, '公田');
    assert.equal(parse(`走进公田。|none|${name}|平静|none`)[0].scene, '公田');
}
assert.equal(parse('正文。|公田附近|上午|none|none')[0].scene, '公田');
const frames = parse(['none','公田内','演武场到公田','none','山门'].map(line).join('\n'));
assert.deepEqual(Array.from(frames, f => f.scene), ['演武场','公田','公田','公田','山门']);
assert.ok(logs.some(([tag, data]) => tag.includes('场景回退') && data.reason === '未知场景' && data.fallback === '公田'));
assert.ok(logs.some(([tag]) => tag.includes('模型指定转场')));
assert.ok(logs.some(([tag]) => tag.includes('场景归一化')));
const layer = box.pres().renderLayers(box.dom.viewport, frames[1], {mode: 0});
const img = layer.querySelector('.slg-scene-layer img');
assert.match(img.src, /公田_夜\.webp$/);
img.onerror();
assert.ok(logs.some(([tag, data]) => tag.includes('背景加载失败') && data.next === img.src));
console.log('PASS: 门派场景列表、归一化、回退及背景诊断');
