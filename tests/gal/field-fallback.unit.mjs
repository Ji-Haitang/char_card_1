import test from 'node:test';
import assert from 'node:assert/strict';
import { loadParser, loadTime, plain, read } from './_sandbox.mjs';

test('GM1 仅本轮继承场景，不借未来时间或人物，旧格式无效角色也独立成帧', () => {
    const b = loadParser({ GameMode: 1, mapLocation: '龟兹' });
    b.parse('上轮。|沙漠|21:00|雨烛:微笑|接吻');
    const frames = b.parse([
        '一。|火星基地|早上|安慕:浅笑|none',
        '二。|客房|10:00|雨烛:严肃|接吻',
        '三。|none|19:00|路人甲:微笑;施延年:xyz|xyz',
        '四。|路人甲|山洞|生气|接吻',
        '五。|雨烛|none|害羞|none',
    ].join('\n'));
    assert.deepEqual(frames.map(f => [f.text, f.scene, f.time, f.npc, f.emotion, f.cg]), [
        ['一。', '街道', null, '安慕', '微笑', 'none'],
        ['二。', '客房', '10:00', '雨烛', '严肃', '接吻'],
        ['三。', '客房', '19:00', '施延年', 'none', 'none'],
        ['四。', '山洞', '19:00', 'none', '生气', '接吻'], // 无焦点只禁止显示，不改原始 CG
        ['五。', '山洞', '19:00', '雨烛', '害羞', 'none'],
    ]);
    assert.deepEqual(frames[3].cast, []);
    assert.equal(b.parse('下一轮。|none|07:00|none|none')[0].scene, '街道');
});

test('GM0 只在本轮继承门派地点；缺失时间、无角色、未识别表情互不影响', () => {
    const b = loadParser({ GameMode: 0, userLocation: 'yanwuchang' });
    const frames = b.parse('甲。|none||雨烛:平静|none\n乙。|后山|8:15|none|none\n丙。|未知地点|25:00|安慕:XYZ|none');
    assert.deepEqual(frames.map(f => [f.scene, f.time, f.npc]), [
        ['演武场', null, '雨烛'], ['后山', '08:15', 'none'], ['后山', '08:15', '安慕'],
    ]);
    assert.equal(b.parse('下一轮。|none|早晨|安慕|none')[0].scene, '演武场');
});

test('分隔符数量异常时正文不截断，段落顺序与原文相同', () => {
    for (const GameMode of [0, 1]) {
        const b = loadParser({ GameMode });
        const lines = ['向左|向右|继续。', '这里|也|有|好|多|竖线。'];
        assert.equal(b.parse(lines.join('\n'))[0].text, lines.join('\n\n'));
        const frames = b.parse(lines[0] + '\n甲。|山门|08:00|none|none\n' + lines[1]);
        assert.deepEqual(frames.map(f => f.text), [lines[0] + '\n\n甲。', lines[1]]);
    }
});

test('展示时间按前帧 → SIDE_NOTE → 结算前时间；越界旁注不污染时间或昼夜', () => {
    const b = loadTime({ GameMode: 1, currentGameTime: '06:05' });
    const source = '甲。|山门|上午九点|雨烛:微笑|none\n乙。|none|21:10|none|none\n丙。|山洞|11:75|安慕:微笑|none';
    const time = b.get('turnDisplayTime');
    const display = note => plain(b.get('parseSlgMainText')(source, 1, time(note))).map(f => f.time);
    assert.deepEqual(display({时间:'约 9：05 左右'}), ['09:05', '21:10', '21:10']);
    for (const t of ['24:00','9:75','109:12','11:005']) {
        assert.deepEqual(display({时间:t}), ['06:05', '21:10', '21:10']);
        assert.equal(b.applyFrom('甲。|山门|25:00|雨烛:平静|none', {时间:t}).applied, false);
    }
    assert.equal(b.get('currentGameTime'), '06:05');
    assert.equal(b.bgCalls(), 0);
    assert.equal(b.applyFrom(source, {时间:'09:05'}).resolved.time, '21:10');
});

test('配音预排与结算地点不同：阅读计划保留正文、单元定位，冻结最终地点及显示时间', async () => {
    const b = loadTime({ GameMode: 1, mapLocation:'龟兹' }, {TextEncoder});
    for (const file of ['presentation-adapter', 'presentation-plan']) b.run(await read(`module/${file}.js`));
    const plans = b.get('presentationPlan');
    const source = '一。|none|上午|雨烛:微笑|none\n二。|山洞|20:30|安慕:平静|none';
    const draft = plans.captureCurrent(source, 'committed', '');
    assert.equal(draft.frames[0].scene, '街道');
    b.run("mapLocation='大沙海'");
    const published = plans.withCurrentWorld(source, draft, '9:15');
    assert.deepEqual(plain(published.units), plain(draft.units));
    b.run("mapLocation='龟兹'");
    assert.deepEqual(plain(plans.validate(source, published).frames).map(f => [f.text, f.scene, f.time]), [
        ['一。', '沙漠', '09:15'], ['二。', '山洞', '20:30'],
    ]);
});
