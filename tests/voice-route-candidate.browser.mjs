// 整轮使用公开样例；只在浏览器内返回模型回复和静音 MP3，不连接供应商。
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';
import { launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace } from '../scene3d/scripts/test-support.mjs';

export async function withPublicRound(lines, check, viewport = { width: 1280, height: 720 }) {
    const server = await startTestServer({ gameRoot: workspace });
    let browser;
    let session;
    try {
        browser = await launchBrowser();
        session = await newGameContext(browser, server, {
            payload: await json(path.join(fixturesRoot, 'saves/map.json')),
            channel: 'public-voice-round',
            viewport,
            scene3dPreferences: { schema: 2, enabled: false },
        });
        const page = session.page;
        await startGame(session, server);
        const bytes = [...await readFile(path.join(fixturesRoot, 'audio/silence.mp3'))];
        await page.evaluate(async ({ lines, bytes }) => {
            closeModal();
            mediaContext.invalidate();
            GameMode = gameData.GameMode = 0;
            inputEnable = 1;
            newWeek = gameData.newWeek = 0;
            randomEvent = battleEvent = 0;
            currentRandomEvent = currentBattleEvent = currentSpecialEvent = null;
            isStoryExpanded = false;
            currentPage = 0;
            actionPoints = 3;
            const initial = '公开开场。|山门|09:00|萧白瑚:平静|none';
            renderMainText(initial);
            storageService.replaceUIConversation([{ id: 'before', role: 'assistant', content: initial }]);
            applyLayoutMode(1);
            apiService.updateConfig({
                endpoint: 'https://model.example/v1',
                apiKey: 'fixture',
                model: 'fixture',
                streamMode: 'non-stream',
                toolOutputEnabled: false,
                corsProxyEnabled: true,
                corsProxyUrl: 'https://proxy.example/',
            });
            await speechService.saveConfig({
                provider: { kind: 'fish-drama3', apiKey: 'fixture', speed: 1, model: 's3-pro' },
            });
            await speechRound.savePreferences({ enabled: true });
            const probe = window.publicRound = { requests: [], plays: [], replies: 0 };
            speechPlayer.subscribe(state => {
                if (state.phase === 'playing' && state.view === 'stage-reading') {
                    probe.plays.push(state.unitId);
                }
            });
            const original = window.fetch;
            window.fetch = async (url, options) => {
                const address = new URL(String(url), location.href);
                if (address.origin === location.origin) return original(url, options);
                if (address.origin !== 'https://proxy.example') throw Error('夹具外的请求');
                const target = address.searchParams.get('target');
                if (target === 'https://api.fish.audio/v1/tts') {
                    probe.requests.push({
                        model: new Headers(options.headers).get('model'),
                        text: JSON.parse(options.body).text,
                    });
                    // 每片尾部追加相应序号，直接从缓存核对是否串句。
                    return new Response(new Uint8Array([...bytes, probe.requests.length]), {
                        headers: { 'content-type': 'audio/mpeg' },
                    });
                }
                if (target !== 'https://model.example/v1/chat/completions') throw Error('未知测试目标');
                probe.replies++;
                const content = '<MAIN_TEXT>' + lines.join('\n') + '</MAIN_TEXT><SUMMARY>公开摘要。</SUMMARY><SIDE_NOTE>{"时间":"12:00","用户":{"位置变动":"none"}}</SIDE_NOTE>';
                return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
            };
            document.getElementById('free-action-input').value = '公开行动';
        }, { lines, bytes });
        const send = async () => {
            await page.click('#stage-input');
            await page.click('#free-action-send-btn');
            await page.waitForFunction(() => {
                const latest = storageService.loadUIConversation().at(-1);
                return publicRound.replies > 0 && !pipeline.isBusy() &&
                    latest?.role === 'assistant' && latest.id !== 'before' &&
                    (!latest.roundSpeech?.background || document.querySelector('#speech-background')?.dataset.phase === 'complete');
            });
        };
        await check(page, send);
    } finally {
        await session?.close();
        await browser?.close();
        await server.close();
    }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    const emotions = ['自然', '压着怒气', '性爱中，气息不稳', '欣喜'];
    const lines = emotions.map((emotion, index) =>
        `「公开第${index + 1}句。」【D；${emotion}】|山门|12:00|萧白瑚:平静|none`);
    for (const enabled of [false, true]) {
        await withPublicRound(lines, async (page, send) => {
            await page.evaluate(() => showConfigModal());
            const selector = '#speech-scene-d3';
            await page.waitForSelector(selector, { visible: true });
            assert.equal(await page.$eval(selector, box => box.checked), false);
            if (enabled) {
                await page.click(selector);
                await page.click('#speech-config-form button[type=submit]');
                await page.waitForFunction(async () => (await speechService.getConfig()).provider.sceneD3);
            }
            await page.click('#api-config-modal .cfg-footer button');
            await send();
            const result = await page.evaluate(async () => {
                const record = storageService.loadUIConversation().at(-1);
                if (!record.roundSpeech?.background) throw Error('未记录后台配音身份');
                const plan = presentationPlan.validate(record.content, record.presentationPlan);
                const binding = await speechRound.replay(record, plan, null);
                const marks = [];
                for (const unit of binding.units) {
                    const blob = await speechRound.clip(binding, unit);
                    marks.push(new Uint8Array(await blob.arrayBuffer()).at(-1));
                }
                return { requests: publicRound.requests, marks };
            });
            assert.deepEqual(result.requests, emotions.map((emotion, index) => ({
                model: 's3-pro',
                text: `[${emotion}] 「公开第${index + 1}句。」`,
            })));
            assert.deepEqual(result.marks, [1, 2, 3, 4]);
            console.log('逐句请求及缓存一致：', enabled, result.requests);
        });
    }
}
