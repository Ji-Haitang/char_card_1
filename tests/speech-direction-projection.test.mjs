import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const context = vm.createContext({ npcs: { A: { name: '破阵子' } } });
const planSource = readFileSync(new URL('../module/speech/plan.js', import.meta.url), 'utf8');
Object.assign(context, { crypto: globalThis.crypto, TextEncoder });
vm.runInContext(readFileSync(new URL('../module/speech/provider.js', import.meta.url), 'utf8'), context);
vm.runInContext(planSource, context);
context.speechService = { projectDialogue: context.speechPlan.projectDialogue };
const source = readFileSync(new URL('../module/game-ui.js', import.meta.url), 'utf8');
vm.runInContext(source.slice(source.indexOf('const INLINE_SPEECH_MARKER_RE'), source.indexOf('function _buildHistoryPages')), context);
const strip = context.stripInlineSpeechMarkers;
const frame = '|山门|08:30|none|none';

test('关闭配音：告示与纯文本原样可读，流式预览也不吞字', () => {
    for (const line of ['门上写着【CODE；甲等】', '纸条印着【A；甲等】', '半截编号【CODE', '性爱中，她依旧很冷静。']) {
        assert.equal(strip(line, { streaming: true }), line);
    }
});

test('台本只剥有归属的末标，提交后再读同一段不丢字', () => {
    for (const marker of ['【A；放轻声音】', '【NARRATOR；】']) {
        const body = '告示【CODE；甲等】';
        const clean = strip(body + marker + frame);
        assert.equal(clean, body + frame);
        assert.equal(strip(clean), clean);
    }
});

test('实名末标印证的对白外前缀仅从正文消失，语气与原始回包保留', async () => {
    const direction = '性爱中，换口气再接下半句';
    for (const prefix of ['性爱中，', `（${direction}）`, `【${direction}】`, `【A；${direction}】`]) {
        const body = '「等一等。」';
        const raw = prefix + body + `【A；${direction}】` + frame;
        assert.equal(strip(raw), body + frame);
        const plan = await context.speechPlan.fromMainText(raw, [{ id: 'A' }]);
        assert.equal(plan.rawSource, raw);
        assert.equal(plan.source, body + frame);
        assert.equal(plan.units[0].text, body);
        assert.equal(plan.units[0].emotion, direction);
    }
    // 旧录音复建需保留当时的原句、位置与缓存身份，新录音仍取干净对白。
    const oldBody = '性爱中，「等一等。」';
    const raw = oldBody + `【A；${direction}】` + frame;
    const expectedSourceHash = await context.speechPlan.hash(oldBody + frame);
    const oldPlan = await context.speechPlan.fromMainText(raw, [{ id: 'A' }], {
        expectedSourceHash,
    });
    assert.equal(oldPlan.sourceHash, expectedSourceHash);
    assert.equal(oldPlan.units[0].text, oldBody);
    assert.equal(oldPlan.units[0].end, oldBody.length);
    const quoted = `「（${direction}）等一等。」【A；${direction}】` + frame;
    const marked = await context.speechPlan.fromMainText(quoted, [{ id: 'A' }]);
    assert.equal(marked.units[0].emotion, direction);
    assert.equal(marked.units[0].text, '「等一等。」');
    assert.equal(strip(quoted), '「等一等。」' + frame);
    const narrative = '性爱中，她看向窗外。';
    assert.equal(strip(narrative + `【NARRATOR；平叙】` + frame), narrative + frame);
});

test('各亲密阶段前缀只作为导演词投影，不混入NPC口头台词', async () => {
    const prefixes = ['调情，', '诱惑，', '前戏中，', '欲望升温，', '性爱中，', '激烈性爱，', '接近高潮，', '正在高潮，', '高潮刚过，', '事后温存，', '余韵中，'];
    for (const prefix of prefixes) {
        const direction = prefix + '喘息断续，尾句发软';
        const body = '「慢一点。」';
        const raw = prefix + body + `【A；${direction}】` + frame;
        const plan = await context.speechPlan.fromMainText(raw, [{ id: 'A' }]);
        assert.equal(plan.source, body + frame, prefix);
        assert.equal(plan.units[0].text, body, prefix);
        assert.equal(plan.units[0].emotion, direction, prefix);
    }
});
