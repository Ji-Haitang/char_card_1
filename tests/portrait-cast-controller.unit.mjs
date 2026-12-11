import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPresentation, read } from './gal/_sandbox.mjs';

const uiSource = await read('module/game-ui.js');

const options = { mask: true, mode: 1, allowEnamor: true, recordLastValid: true };
const text = '公开甲。|演武场|17:00|雨烛:微笑|none\n公开乙。|演武场|17:30|安慕:平静|none';
const sceneChangeText = text.replace('公开乙。|演武场|', '公开乙。|藏经阁|');
const alts = box => box.emotionLayers().map(layer => layer.querySelector('img').alt);
const pair = (frame, time = '18:30') => ({ ...frame, time, portraitFrameIndex: 1,
    portraitCastOrder: ['雨烛', '安慕'], cast: [{ npc: '安慕', emotion: '平静' }, { npc: '雨烛', emotion: '微笑' }] });

for (const mode of [0, 1]) {
    test(`GM${mode} 同原帧索引合页重排后更新双人、昼夜，原游标不变且不重复播纸`, async () => {
        let views;
        const box = loadPresentation({ GameMode: mode, companionNPC: ['雨烛', '安慕'] }, { portraitFrameForPage: index => views?.[index] });
        const raw = box.setFrames(text);
        views = raw.slice();
        if (mode === 0) await box.pres().enter({ pageIndex: 0, curtain: false });
        else box.pres().gotoSlg(0, options);
        assert.deepEqual(alts(box), ['雨烛-微笑']);
        views = [pair(raw[1]), raw[1]];
        if (mode === 0) await box.pres().goto(0);
        else await box.pres().gotoSlg(0, options);
        assert.deepEqual(alts(box), ['雨烛-微笑', '安慕-平静']);
        assert.match(box.dom.viewport.querySelector('.slg-scene-layer').children[0].src, /夜/);
        assert.ok(box.emotionLayers().every(layer => !layer.style.left), '合页站位不套用横屏百分比锚点');
        assert.equal(mode === 0 ? box.pres().index : box.get('window.__lastValidSlgIndex'), 0);
        assert.equal(box.bridgeCalls.curtain.length, 0);
        assert.equal(box.layers().length, 1);
        assert.equal(box.masks().length, 1);
    });

    test(`GM${mode} 翻页动画比较实际合页阵容，不将原首帧A→B误判为换人`, async () => {
        let views;
        const box = loadPresentation({ GameMode: mode, companionNPC: ['雨烛', '安慕'] }, { portraitFrameForPage: index => views?.[index] });
        const raw = box.setFrames(text);
        views = [pair(raw[0]), pair(raw[1])];
        if (mode === 0) await box.pres().enter({ pageIndex: 0, curtain: false });
        else box.pres().gotoSlg(0, options);
        if (mode === 0) await box.pres().goto(1);
        else await box.pres().gotoSlg(1, options);
        assert.deepEqual(alts(box), ['雨烛-微笑', '安慕-平静']);
        assert.equal(box.bridgeCalls.curtain.length, 0);
        assert.equal(mode === 0 ? box.pres().index : box.get('window.__lastValidSlgIndex'), 1);
    });
}

test('GM1 盖纸期间合页重排使旧目标失效，必须揭纸且不得发布旧图层', async () => {
    let views;
    const box = loadPresentation({ GameMode: 1, companionNPC: ['雨烛', '安慕'] }, { portraitFrameForPage: index => views?.[index] });
    const raw = box.setFrames(sceneChangeText);
    views = raw.slice();
    box.pres().gotoSlg(0, options);
    const layer = box.layers()[0];
    let release;
    const original = box.sandbox.GameSceneBridge.playCurtain;
    box.sandbox.GameSceneBridge.playCurtain = (...args) => {
        const played = original(...args);
        return args[0] ? new Promise(resolve => { release = () => resolve(played); }) : played;
    };
    const old = box.pres().gotoSlg(1, options);
    await Promise.resolve();
    assert.equal(typeof release, 'function');
    views = [pair(raw[0]), pair(raw[1])];
    release();
    assert.equal(await old, false);
    assert.equal(box.layers()[0], layer);
    assert.deepEqual(alts(box), ['雨烛-微笑']);
    assert.equal(box.get('window.__lastValidSlgIndex'), 0);
    assert.deepEqual(box.bridgeCalls.curtain.map(call => call.cover), [true, false]);
    box.sandbox.GameSceneBridge.playCurtain = original;
    await box.pres().gotoSlg(1, options);
    assert.deepEqual(alts(box), ['雨烛-微笑', '安慕-平静']);
    assert.equal(box.get('window.__lastValidSlgIndex'), 1);
});

test('原末帧无焦点的 CG 不能借合页累计 NPC 获得错误归属', async () => {
    const box = loadPresentation({ GameMode: 0 });
    const raw = box.setFrames('公开甲。|演武场|17:00|雨烛:微笑|none\n公开乙。|演武场|17:30|none|露胸');
    box.run(uiSource.slice(uiSource.indexOf('function groupPortraitFrames('), uiSource.indexOf('function portraitFrameForPage(')));
    const rows = raw.map(frame => ({ frame, cast: box.pres().castOf(frame), cg: box.pres().cgKeyOf(frame), height: 1, scene: frame.scene }));
    assert.equal(rows[1].cg, null);
    const pages = box.run('groupPortraitFrames')(rows, 100);
    assert.equal(pages.length, 1);
    const views = box.run('buildPortraitPresentations')(rows, pages);
    box.sandbox.portraitFrameForPage = () => views[0];
    await box.pres().enter({ pageIndex: 0, curtain: false });
    assert.deepEqual(alts(box), ['雨烛-微笑']);
    assert.equal(box.dom.viewport.querySelector('.slg-cg-layer'), null);
    assert.equal(box.pres().cgKeyOf(views[0]), null);
    assert.equal(raw[1].cg, '露胸', '原帧保持不变');
    assert.equal(raw[1].cast.length, 0);
});

test('GM0 A→B盖纸期间返回A必须排队，正文游标与最终画面保持一致', async () => {
    const box = loadPresentation({ GameMode: 0 });
    box.setFrames(sceneChangeText);
    await box.pres().enter({ pageIndex: 0, curtain: false });
    let release, held = false;
    const original = box.sandbox.GameSceneBridge.playCurtain;
    box.sandbox.GameSceneBridge.playCurtain = (...args) => {
        const played = original(...args);
        if (args[0] && !held) {
            held = true;
            return new Promise(resolve => { release = () => resolve(played); });
        }
        return played;
    };
    const forward = box.pres().goto(1);
    await Promise.resolve();
    assert.equal(typeof release, 'function');
    assert.equal(box.pres().index, 0, '盖纸前仍显示A');
    const back = box.pres().goto(0);
    const duplicate = box.pres().goto(0); // 真实页面 enter+update 同时触发，执行时去重。
    assert.equal(typeof back?.then, 'function', '返回操作必须入队');
    release();
    await Promise.all([forward, back, duplicate]);
    await box.pres().whenSettled();
    assert.equal(box.pres().index, 0);
    assert.deepEqual(alts(box), ['雨烛-微笑']);
    assert.deepEqual(box.bridgeCalls.curtain.map(call => call.cover), [true, false, true, false]);
    assert.equal(box.layers().length, 1);
    assert.equal(box.masks().length, 1);
});
