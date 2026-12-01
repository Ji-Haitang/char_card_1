import { openAiConfig, clickVisibleControl } from './speech-settings-actions.mjs';
import assert from 'node:assert/strict';
import { withPublicRound } from './voice-route-candidate.browser.mjs';

const master = '#api-config-modal #sr-enabled';
const key = '#speech-config-form [name=apiKey]';
const model = '#speech-config-form [name=model]';
const voice = '#speech-voices input[aria-label="萧白瑚音色ID"]';
const save = '#speech-config-form button[type=submit]';
const close = '#api-config-modal .cfg-footer button';

async function checkControls(page, enabled) {
    assert.equal(await page.$eval(master, box => box.checked), enabled);
    for (const selector of [model, key, save]) {
        assert.equal(await page.$eval(selector, element => element.checkVisibility()), true, selector);
    }
    assert.equal(await page.$eval(key, field => field.type), 'password');
    for (const selector of ['#speech-voices', '#speech-clear', '#speech-restore']) {
        assert.equal(await page.$eval(selector, element => element.checkVisibility()), enabled, selector);
    }
}

async function replaceValue(page, selector, text) {
    await page.locator(selector).fill(text);
    assert.equal(await page.$eval(selector, input => input.value), text);
}

async function toggleRound(page, enabled) {
    await clickVisibleControl(page, master);
    await page.waitForFunction(async target => (await speechRound.preferences()).enabled === target, { timeout: 5000 }, enabled).catch(async error => {
        const status = await page.$eval('#sr-status', node => node.textContent);
        throw Error(`主开关未保存：${status || error.message}`);
    });
    await checkControls(page, enabled);
}

const line = '「明日再来。」【D；自然】|山门|12:00|萧白瑚:平静|none';
await withPublicRound([line], async (page, send) => {
    await page.evaluate(() => showGameSettings());
    assert.equal(await page.$('.gs-tab[data-tab="speech"]'), null, '游戏设置应移除旧入口');
    await page.click('#game-settings-modal button.cancel');

    await openAiConfig(page);
    await checkControls(page, true);
    await replaceValue(page, voice, 'public-voice-edited');
    await clickVisibleControl(page, save);
    await page.waitForFunction(async () => (await speechService.getConfig()).voices.D.speakerId === 'public-voice-edited');

    // 关闭只停用后续配音，允许先存连接；隐藏的角色绑定仍归本机语音库所有。
    await toggleRound(page, false);
    await replaceValue(page, key, 'public-fish-only');
    await page.select(model, 'drama-3');
    await clickVisibleControl(page, save);
    await page.waitForFunction(async () => {
        const config = await speechService.getConfig();
        return config.provider.apiKey === 'public-fish-only' && config.provider.model === 'drama-3';
    });
    await clickVisibleControl(page, close);
    await send();
    const result = await page.evaluate(() => ({
        main: publicRound.replies,
        voice: publicRound.requests.length,
        content: storageService.loadUIConversation().at(-1).content,
    }));
    assert.equal(result.main, 1);
    assert.equal(result.voice, 0);
    assert.match(result.content, /明日再来/);

    // 同源标题页从持久库重载。两个入口共用设置，旧标签不能另持一份开关。
    const titleUrl = new URL('start-screen-noST.html', page.url());
    await page.goto(titleUrl.href);
    await page.locator('[data-action="apiconfig"]').click();
    await page.waitForSelector(master, { visible: true });
    await checkControls(page, false);
    assert.equal(await page.$eval(model, field => field.value), 'drama-3');
    assert.equal(await page.$eval(key, field => field.value === 'public-fish-only'), true);
    page.removeAllListeners('dialog');
    page.once('dialog', dialog => dialog.accept());
    await toggleRound(page, true);
    assert.equal(await page.$eval(voice, field => field.value), 'public-voice-edited');
    await clickVisibleControl(page, close);
    await page.locator('[data-action="apiconfig"]').click();
    await page.waitForSelector(voice, { visible: true });
    await checkControls(page, true);
    console.log('游戏与标题页共用语音设置；关闭时模型和独立Key可存，绑定重开保留，普通回合一次发布、零合成。');
});
