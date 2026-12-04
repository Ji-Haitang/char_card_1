import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const source = await readFile(new URL('../module/game-ui.js', import.meta.url), 'utf8');
const start = source.indexOf('function groupPortraitFrames(');
const end = source.indexOf('function layoutPortraitSpread(', start);
assert.ok(start >= 0 && end > start);
const context = vm.createContext({});
vm.runInContext(source.slice(start, end), context);
const group = (...args) => JSON.parse(JSON.stringify(context.groupPortraitFrames(...args)));
const compose = (...args) => JSON.parse(JSON.stringify(context.buildPortraitPresentations(...args)));
const actor = (npc, emotion = '平静') => ({ npc, emotion, id: npc, anchor: null });
const row = (cast, overrides = {}) => {
    const frame = { scene: '演武场', time: '10:00', cast, cg: 'none', npc: cast[0]?.npc || 'none' };
    return { height: 20, scene: frame.scene, event: false, cg: null, cast, frame, ...overrides };
};
const side = frame => frame.portraitCastOrder;

test('无 CG 累计第三人前换页，重复人物及空帧不占新名额，帧不被拆开', () => {
    const rows = [row([actor('A')]), row([actor('B')]), row([]), row([actor('A')]), row([actor('C'), actor('A')]), row([actor('C')])];
    assert.deepEqual(group(rows, 1000), [{ first: 0, last: 3 }, { first: 4, last: 5 }]);
});

test('人数集合在高度、地点、事件或 CG 边界后重新开始统计', () => {
    const rows = [row([actor('A'), actor('B')], { height: 100 }), row([actor('C')]),
        row([actor('A')], { scene: '山门' }), row([actor('B')], { event: true }), row([actor('C'), actor('D')])];
    assert.deepEqual(group(rows, 100), [0, 1, 2, 3, 4].map(i => ({ first: i, last: i })));
    assert.deepEqual(group([row([actor('A'), actor('B')]), row([actor('C')], { cg: 'C:标记' }), row([actor('D'), actor('E')])], 1000),
        [0, 1, 2].map(i => ({ first: i, last: i })));
});

test('有效 CG 页保留 CG 身份边界；关闭 CG 后同样受两人上限保护', () => {
    const rows = [row([actor('A'), actor('B')], { cg: 'A:标记' }), row([actor('A'), actor('C')], { cg: 'A:标记' })];
    assert.deepEqual(group(rows, 1000), [{ first: 0, last: 1 }]);
    assert.deepEqual(group(rows.map(r => ({ ...r, cg: null })), 1000), [{ first: 0, last: 0 }, { first: 1, last: 1 }]);
});

test('合页保留两名 NPC，每人取自己的末次表情；场景与时间取末帧，原帧保持不变', () => {
    const rows = [row([actor('A', '平静')]), row([actor('B', '微笑')]), row([actor('A', '生气')])];
    rows[2].frame.time = '20:30';
    const before = structuredClone(rows);
    const [frame] = compose(rows, group(rows, 1000));
    assert.deepEqual(frame.cast.map(a => [a.npc, a.emotion]), [['A', '生气'], ['B', '微笑']]);
    assert.deepEqual(side(frame), ['A', 'B']);
    assert.equal(frame.time, '20:30');
    assert.equal(frame.scene, '演武场');
    assert.equal(frame.portraitFrameIndex, 2);
    assert.deepEqual(rows, before);
});

test('新双人组合优先按最后非空帧顺序，单人和空尾帧仍保留同页另一名 NPC', () => {
    const rows = [row([actor('A'), actor('B')]), row([actor('B'), actor('A')]), row([])];
    assert.deepEqual(side(compose(rows, [{ first: 0, last: 2 }])[0]), ['B', 'A']);
    const singleTail = [row([actor('A')]), row([actor('B')])];
    assert.deepEqual(side(compose(singleTail, [{ first: 0, last: 1 }])[0]), ['B', 'A']);
});

test('相邻合页同双人沿用站位，单人页隔开后重新按末帧顺序；随机跳页可重算', () => {
    const rows = [row([actor('A'), actor('B')]), row([actor('B'), actor('A')]), row([actor('B')]), row([actor('B'), actor('A')])];
    const pages = rows.map((r, i) => ({ first: i, last: i }));
    const frames = compose(rows, pages);
    assert.deepEqual(frames.map(side), [['A', 'B'], ['A', 'B'], ['B'], ['B', 'A']]);
    assert.deepEqual(frames[1].cast.map(a => a.npc), ['B', 'A'], '焦点顺序与视觉左右独立');
    assert.deepEqual(compose(rows, pages), frames);
});

test('CG 页仍以末帧焦点合成，事件无原帧时保留回退入口；末帧无时间不伪造时间', () => {
    const rows = [row([actor('A'), actor('B')], { cg: 'A:标记' }), row([actor('A'), actor('C')], { cg: 'A:标记' })];
    rows[1].frame.time = null;
    rows.push({ height: 20, event: true, cast: [], cg: null });
    const frames = compose(rows, group(rows, 1000));
    assert.deepEqual(frames[0].cast.map(a => a.npc), ['A', 'C']);
    assert.equal(frames[0].time, null);
    assert.equal(frames[0].portraitFrameIndex, 1);
    assert.equal(frames[1], null);
});
