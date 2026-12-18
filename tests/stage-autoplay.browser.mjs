// 横屏进入对白即播放缓存；翻到旁白和离开阅读时都须停掉上一句。
import assert from 'node:assert/strict';
import { withPublicRound } from './voice-route-candidate.browser.mjs';

const lines = [
    '「山门已开。」【D；自然】|山门|12:00|萧白瑚:平静|none',
    '风吹过石阶。【NARRATOR；平叙】|山门|12:00|萧白瑚:平静|none',
    '「请进来吧。」【D；自然】|山门|12:00|萧白瑚:平静|none',
];
await withPublicRound(lines, async (page, send) => {
    // 短静音样本循环至离开页面，避免把录音自然播完误判为界面主动停播。
    await page.evaluate(() => {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
            if (this.src.startsWith('blob:')) this.loop = true;
            return play.call(this);
        };
    });
    await send();
    await page.waitForFunction(() => publicRound.plays.length === 1);
    const observed = async () => page.evaluate(() => ({
        text: document.querySelector('.stage-line p')?.textContent,
        ids: [...publicRound.plays],
        phase: speechPlayer.getState().phase,
        requests: publicRound.requests.length,
    }));
    const first = await observed();
    assert.equal(first.text, '「山门已开。」');
    assert.equal(first.phase, 'playing');
    assert.equal(first.requests, 2);
    assert.equal(await page.$('#stage-tools #stage-voice'), null);
    await page.waitForSelector('.stage-line > #stage-voice',{visible:true});
    await page.click('.stage-line button:last-child');
    await page.waitForFunction(() => speechPlayer.getState().phase === 'idle');
    const narrator = await observed();
    assert.equal(narrator.text, '风吹过石阶。');
    assert.deepEqual(narrator.ids, first.ids);
    assert.ok(await page.$eval('#stage-voice', el => el.hidden));
    await page.click('.stage-line button:last-child');
    await page.waitForFunction(() => publicRound.plays.length === 2);
    const last = await observed();
    assert.equal(last.text, '「请进来吧。」');
    const recordedIds = await page.evaluate(async () => {
        const record = storageService.loadUIConversation().at(-1);
        const plan = presentationPlan.validate(record.content, record.presentationPlan);
        const binding = await speechRound.replay(record, plan, null);
        return binding.units.map(unit => unit.id + '/0');
    });
    assert.deepEqual(last.ids, recordedIds);
    assert.notEqual(last.ids[1], first.ids[0]);
    assert.equal(last.phase, 'playing');
    // GM0 末句再向前翻回地图，书本入口出现时舞台已归还播放权。
    await page.click('.stage-line button:last-child');
    await page.waitForSelector('#stage-book', { visible: true });
    const away = await observed();
    assert.equal(away.phase, 'idle');
    assert.equal(away.requests, 2);
    assert.deepEqual(away.ids, last.ids);
    // 重新打开末页、翻回首句都应保持安静，只有明确按重播才再听一次。
    await page.click('#stage-book');
    await page.waitForSelector('.stage-line p', { visible: true });
    assert.equal(await page.$eval('#stage-voice', node => node.getAttribute('aria-pressed')), 'false');
    await page.click('.stage-line button:first-child');
    await page.click('.stage-line button:first-child');
    assert.equal(await page.$eval('#stage-voice', node => node.getAttribute('aria-pressed')), 'false');
    await page.waitForSelector('#stage-voice',{visible:true});
    await page.click('#stage-voice');
    await page.waitForFunction(() => publicRound.plays.length === 3);
    const replay = await observed();
    assert.deepEqual(replay.ids, [...last.ids, first.ids[0]]);
    assert.equal(replay.requests, 2);
    console.log('首次进页自动播放；返回与重进不自动播；手动重播命中同一句，零新增合成。');
});
