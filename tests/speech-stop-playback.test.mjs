// 阅读操作只停播放：翻页、展开、旋转、进舞台都不得中止正在进行的整轮合成，
// 否则已付费合成的片段会被作废重来；显式取消仍然要中止。
import assert from 'node:assert/strict';
import test from 'node:test';
import { harness, audioResponse, deferred, flush } from './media-speech-fixture.mjs';

const COUNT = 4;

function lines(h) {
    const names = h.get('npcs');
    return Array.from({ length: COUNT }, (_, i) => {
        const speaker = i % 2 ? 'B' : 'A';
        return `第${i + 1}句公开对白。【${speaker}；平静】|演武场|08:0${i}|${names[speaker].name}:平静|none`;
    }).join('\n');
}

// 把付费请求卡在飞行中，才能在合成中途插入阅读操作。
function holdFetch(h) {
    const gate = deferred();
    const state = { calls: 0 };
    h.state.fetchHandler = async () => {
        state.calls++;
        await gate.promise;
        return audioResponse();
    };
    return { gate, state };
}

async function untilFirstRequest(state) {
    for (let i = 0; i < 200 && !state.calls; i++) await flush();
    assert.ok(state.calls > 0, '应当已经发出合成请求');
}

test('配音合成期只停播放：stopPlayback 不中止整轮合成，片段照常落盘', async () => {
    const h = harness();
    await h.configure(true);
    const hold = holdFetch(h);
    const draft = await h.createDraft(lines(h));
    const preparing = h.get('speechRound').prepare(draft);
    await untilFirstRequest(hold.state);
    h.get('speechService').stopPlayback();
    hold.gate.resolve();
    await preparing;
    assert.equal(h.clips.size, COUNT, '只停播放不得作废本轮已付费的合成');
});

test('显式取消仍然中止整轮合成：stop 之后不再落盘任何片段', async () => {
    const h = harness();
    await h.configure(true);
    const hold = holdFetch(h);
    const draft = await h.createDraft(lines(h));
    const preparing = h.get('speechRound').prepare(draft);
    await untilFirstRequest(hold.state);
    h.get('speechService').stop();
    hold.gate.resolve();
    await assert.rejects(preparing);
    assert.equal(h.clips.size, 0, '取消后不得留下录音');
});
