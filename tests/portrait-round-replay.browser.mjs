import assert from 'node:assert/strict';
import { withPublicRound } from './voice-route-candidate.browser.mjs';

const lines = [
    '「等一下。」【D；平静】|山门|12:00|萧白瑚:平静|none',
    '「等一下。」【M；自然】|山门|12:00|玄天青:平静|none',
];
await withPublicRound(lines, async (page, send) => {
    await send();
    await page.setViewport({ width: 390, height: 844 });
    await page.evaluate(() => {
        applyLayoutMode(0);
        currentPage = 0;
        updateStoryDisplay();
        window.heard = [];
        speechPlayer.subscribe(state => {
            if (state.view === 'inline-replay' && state.phase === 'playing') heard.push(state.unitId);
        });
    });
    const selector = '#story-text .story-dialogue-header > .speech-bubble-play';
    await page.waitForFunction(s => document.querySelectorAll(s).length === 2, {timeout:5000}, selector);
    assert.equal(await page.$('.speech-round-choices'), null);
    const buttons = await page.$$(selector);
    for (const [index, name] of ['萧白瑚', '玄天青'].entries()) {
        const button = buttons[index];
        assert.ok((await button.evaluate(el => el.getAttribute('aria-label'))).includes(name));
        await button.click();
        await page.waitForFunction(n => heard.length === n, {}, index + 1);
    }
    const result = await page.evaluate(() => ({ heard, requests: publicRound.requests.length }));
    assert.deepEqual(result.heard, ['b0:0-6/0', 'b1:0-6/0']);
    const stopped = await buttons[1].evaluate(button => {
        button.click();
        if (button.getAttribute('aria-pressed') !== 'true') button.click();
        const active = button.getAttribute('aria-pressed') === 'true';
        button.click();
        return [active,button.getAttribute('aria-pressed'),speechPlayer.getState().phase,currentPage];
    });
    assert.deepEqual(stopped,[true,'false','idle',0]);
    assert.equal(result.requests, 2);
    console.log('竖屏同页两人同词，各读对应缓存，点播不合成。');
});
