import assert from 'node:assert/strict';
import { withPublicRound } from './voice-route-candidate.browser.mjs';

const lines = [
    '「茶还热着。」【D；自然】|山门|12:00|萧白瑚:平静|none',
    '「别过来。」【D；压着怒气】|山门|12:01|萧白瑚:平静|none',
    '「慢一点。」【D；性爱中，换口气再说】|山门|12:02|萧白瑚:平静|none',
];
for (const preset of ['ny', 'xiajin']) {
    await withPublicRound(lines, async (page, send) => {
        await page.evaluate(async preset => {
            await speechService.saveConfig({ provider: { kind: 'fish-drama3', sceneD3: true } });
            apiService.updateConfig({ promptPreset: preset });
            enamor = gameData.enamor = preset === 'ny' ? 1 : 0;
            gameData.bgmName = preset === 'xiajin' ? bgmFileManifest['暧昧'][0] : '';
            const previous = window.fetch;
            window.fetch = (url, options) => {
                if (decodeURIComponent(String(url)).includes('model.example')) {
                    // 请求已经组装；之后任何读档或音乐变化都不应重判该轮应使用的模型。
                    enamor = gameData.enamor = 0;
                    gameData.bgmName = '';
                }
                return previous(url, options);
            };
        }, preset);
        await send();
        const requests = await page.evaluate(() => publicRound.requests);
        assert.deepEqual(requests.map(r => r.model), ['drama-3', 'drama-3', 'drama-3']);
        assert.equal(requests[2].text, '[性爱中，换口气再说] 「慢一点。」');
        console.log(preset, '发送后关场景，前段、愤怒、表演提示三句仍走本轮 D3');
    });
}
