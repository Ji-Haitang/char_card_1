import { clickVisibleControl } from './speech-settings-actions.mjs';
import assert from 'node:assert/strict';
import { withPublicRound } from './voice-route-candidate.browser.mjs';

for (const [width, height] of [[390, 844], [844, 390]]) {
    await withPublicRound([], async page => {
        // 在进游戏前建立移动视口，避免切换设备模式引发页面重载。
        await page.evaluate(async landscape => {
            applyLayoutMode(landscape ? 1 : 0);
            await speechService.saveConfig({ voices: {
                A: { kind: 'fish-drama3', speakerId: 'custom-a', version: '2' },
                B: null,
            } });
            showConfigModal();
        }, width > height);
        const button = '#speech-restore';
        await page.waitForSelector(button, { visible: true, timeout: 5000 }).catch(async error => {
            const state = await page.evaluate(() => ({
                mounted: !!document.querySelector('#api-config-modal'),
                checked: document.querySelector('#sr-enabled')?.checked,
                content: document.querySelector('#speech-panel-root')?.textContent.slice(-160),
            }));
            throw Error(`${width}: ${error.message} ${JSON.stringify(state)}`);
        });
        const original = await page.evaluate(() => speechService.getConfig());
        await clickVisibleControl(page, button);
        await page.waitForSelector('#speech-restore-dialog[open]', { visible: true });
        await clickVisibleControl(page, '#speech-restore-dialog [data-cancel]');
        assert.deepEqual(await page.evaluate(() => speechService.getConfig()), original);

        await clickVisibleControl(page, button);
        await page.waitForSelector('#speech-restore-dialog[open]', { visible: true });
        await page.screenshot({ path: `.scene3d-work/restore-defaults-${width}.png` });
        await clickVisibleControl(page, '#speech-restore-dialog [data-restore]');
        await page.waitForFunction(() => !document.querySelector('#speech-restore-dialog').open);
        const after = await page.evaluate(() => speechService.getConfig());
        assert.equal(after.voices.A.speakerId, 'b6e44b2400a84a2d82ac006b2718aeb1');
        assert.equal(after.voices.A.version, '1');
        assert.equal(after.voices.B.speakerId, '2e86853070c844bf98c37c55ca597846');
        assert.deepEqual(after.provider, original.provider);
        assert.equal(after.enabled, original.enabled);
        console.log(`${width}×${height}: 取消无改动；确认恢复自定义与已清空绑定，连接设置不变。`);
    }, { width, height, isMobile: true, hasTouch: true });
}
