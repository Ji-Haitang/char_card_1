// Real landscape UI and local MP3 fixture. Keep the second response behind a barrier until first playback.
import assert from 'node:assert/strict';
import { withPublicRound } from './voice-route-candidate.browser.mjs';

const first = '「第一句先到。」', late = '「第二句故意延迟。」';
const lines = [first, late].map(text => `${text}【D；自然】|山门|12:00|萧白瑚:平静|none`);
await withPublicRound(lines, async page => {
    await page.evaluate(late => {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
            if (this.src.startsWith('blob:')) this.loop = true;
            return play.call(this);
        };
        const original = window.fetch;
        const gate = window.progressive = { blocked: false, released: false, states: [] };
        const held = new Promise(resolve => { gate.release = () => { gate.released = true; resolve(); }; });
        speechPlayer.subscribe(state => {
            if (state.view === 'stage-reading' && state.phase === 'playing') {
                gate.states.push({ id: state.unitId, released: gate.released, busy: pipeline.isBusy(),
                    committed: storageService.loadUIConversation().some(m => m.role === 'assistant' && m.id !== 'before') });
            }
        });
        window.fetch = async (url, options) => {
            const target = new URL(String(url), location.href).searchParams.get('target');
            if (target === 'https://api.fish.audio/v1/tts' && JSON.parse(options.body).text.includes(late)) {
                gate.blocked = true;
                await held;
            }
            return original(url, options);
        };
    }, late.slice(1,-1));
    const snapshot = () => page.evaluate(() => ({
        text: document.querySelector('.stage-line p')?.textContent, blocked: progressive.blocked,
        busy: pipeline.isBusy(), released: progressive.released, states: progressive.states,
        requests: publicRound.requests.map(r => r.text), phase:speechPlayer.getState().phase,
        committed: storageService.loadUIConversation().some(m => m.role === 'assistant' && m.id !== 'before'),
    }));
    // The helper's send() waits for commit, so drive its two real UI clicks separately.
    await page.click('#stage-input');
    await page.click('#free-action-send-btn');
    try {
        await page.waitForFunction(() => progressive.blocked && publicRound.requests.length === 1, {timeout: 7000});
        await page.waitForFunction(text => document.querySelector('.stage-line p')?.textContent === text, {timeout: 4000}, first);
        console.log('合成中舞台：', await snapshot());
        await page.waitForFunction(() => progressive.states.length > 0, {timeout: 4000});
        const before = await snapshot();
        assert.equal(before.busy, false);
        assert.equal(before.committed, true);
        assert.equal(before.released, false);
        assert.equal(before.phase, 'playing');
        assert.deepEqual(before.states, [{ id:before.states[0].id, released:false, busy:false, committed:true }]);
    } catch (error) {
        console.error('渐进播放阻塞点：', await snapshot());
        throw error;
    } finally {
        await page.evaluate(() => progressive.release());
    }
    await page.waitForFunction(() => !pipeline.isBusy() && !speechRound.preview(currentStoryText) && storageService.loadUIConversation().at(-1)?.roundSpeech?.status === 'background');
    const ids = await page.evaluate(async () => {
        const m = storageService.loadUIConversation().at(-1);
        const binding = await speechRound.replay(m, presentationPlan.validate(m.content, m.presentationPlan), null);
        return binding.units.map(u => u.id+'/0');
    });
    assert.equal(ids.length,2);
    await page.waitForSelector('#stage-voice',{visible:true});
    const after = await snapshot();
    assert.equal(after.text,first);
    assert.equal(after.phase,'playing','整轮交接不得掐断首句');
    assert.deepEqual(after.states.map(s=>s.id),[ids[0]]);
    assert.equal(after.requests.length,2);
    await page.click('.stage-line button:last-child');
    await page.waitForFunction(() => progressive.states.length >= 2);
    assert.equal((await snapshot()).text,late);
    await page.click('.stage-line button:first-child');
    await page.waitForFunction(text => document.querySelector('.stage-line p')?.textContent === text, {}, first);
    await page.waitForSelector('#stage-voice',{visible:true});
    assert.deepEqual((await snapshot()).states.map(s=>s.id),ids);
    console.log('正式提交后，后台配音未结束时首句已自动播放；后句迟到与提交交接不抢播；翻页后只播新句。');
});
