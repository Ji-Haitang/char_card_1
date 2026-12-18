// 开场白与固定剧情事件的实时 TTS 编排验收（开启整轮配音 / 刷新复用缓存 / 关闭配音零请求）
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';
import { launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace } from '../scene3d/scripts/test-support.mjs';

const mp3 = [...await readFile(path.join(fixturesRoot, 'audio/silence.mp3'))];

async function installFishMock(page, mp3Bytes) {
    await page.evaluateOnNewDocument(({ mp3Bytes }) => {
        window.__ttsProbe = { calls: [], plays: [] };
        const origFetch = window.fetch.bind(window);
        window.fetch = async (url, opts) => {
            const u = new URL(String(url), location.href);
            if (u.origin === 'https://proxy.example' && u.searchParams.get('target') === 'https://api.fish.audio/v1/tts') {
                const body = JSON.parse(opts.body);
                window.__ttsProbe.calls.push({ text: body.text, voice: body.reference_id, model: opts.headers?.model || opts.headers?.Model || '' });
                return new Response(new Uint8Array(mp3Bytes), { headers: { 'content-type': 'audio/mpeg' } });
            }
            return origFetch(url, opts);
        };
    }, { mp3Bytes });
}

const server = await startTestServer({ gameRoot: process.env.JXZ_TEST_GAME_ROOT || workspace });
const browser = await launchBrowser();
try {
    // === 场景 1：开场白实时 TTS + 刷新复用缓存（不重复合成） ===
    {
        const session = await newGameContext(browser, server, {
            payload: await json(path.join(fixturesRoot, 'saves/map.json')),
            channel: 'opening-tts-on',
            viewport: { width: 844, height: 390, isMobile: true, hasTouch: true },
            scene3dPreferences: { schema: 2, enabled: false },
        });
        const page = session.page;
        await installFishMock(page, mp3);

        // 先在标题页配置 Fish TTS 并开启整轮配音（模拟玩家在标题页设置里开启配音）
        await page.goto(`${server.origin}/start-screen-noST.html`, { waitUntil: 'load', timeout: 45000 });
        await page.evaluate(async () => {
            apiService.updateConfig({
                endpoint: 'https://model.example/v1',
                apiKey: 'fixture',
                model: 'fixture',
                streamMode: 'non-stream',
                corsProxyEnabled: true,
                corsProxyUrl: 'https://proxy.example/',
            });
            await speechService.saveConfig({
                provider: { kind: 'fish-drama3', apiKey: 'fixture', speed: 1 },
                voices: {
                    B: { kind: 'fish-drama3', speakerId: 'voice-B', version: '1' },
                    C: { kind: 'fish-drama3', speakerId: 'voice-C', version: '1' },
                    D: { kind: 'fish-drama3', speakerId: 'voice-D', version: '1' },
                    G: { kind: 'fish-drama3', speakerId: 'voice-G', version: '1' },
                },
            });
            await speechRound.savePreferences({ enabled: true, mode: 'round' });
        });

        // 进入新游戏（带 intent=newGame）
        const creation = { n: '林清风', d: 'normal', t: { 根骨: 20, 悟性: 20, 心性: 20, 魅力: 20 }, bg: 'A', inv: {}, od: '' };
        await page.goto(`${server.origin}/index.html?intent=newGame&creation=${encodeURIComponent(JSON.stringify(creation))}`, { waitUntil: 'load', timeout: 60000 });
        await page.waitForFunction(() => {
            const conv = typeof storageService !== 'undefined' ? storageService.loadUIConversation() : [];
            return typeof pipeline !== 'undefined' && !pipeline.isBusy() && conv.length === 1 && conv[0]?.roundSpeech?.status === 'background' && document.querySelector('#speech-background')?.dataset.phase === 'complete';
        }, { timeout: 30000 });

        const openingResult = await page.evaluate(() => {
            const conv = storageService.loadUIConversation();
            return {
                convLen: conv.length,
                role: conv[0].role,
                kind: conv[0].kind,
                hasRawMarker: /【[^【】]+；[^【】]+】/.test(conv[0].content),
                hasPlayerName: conv[0].content.includes('林清风'),
                roundStatus: conv[0].roundSpeech?.status,
                hasPlan: !!conv[0].presentationPlan,
                ttsCalls: window.__ttsProbe.calls,
                userLocation: typeof userLocation !== 'undefined' ? userLocation : null,
            };
        });

        assert.equal(openingResult.convLen, 1, '开场白只能有 1 条 assistant 记录，不能插入假 user 消息');
        assert.equal(openingResult.role, 'assistant');
        assert.equal(openingResult.kind, 'opening');
        assert.equal(openingResult.hasRawMarker, false, '提交后的开场白正文不得残留【ID；语气】');
        assert.equal(openingResult.roundStatus, 'background', '开场白必须使用后台配音');
        assert.equal(openingResult.hasPlan, true, '开场白必须保存 presentationPlan');
        assert.equal(openingResult.ttsCalls.length, 35, `开场白共有 35 句 B/C/D/G 对白，实际合成 ${openingResult.ttsCalls.length} 句`);
        assert.ok(openingResult.ttsCalls.every(c => /^\[[^\]]+\] 「/.test(c.text)), '每条 TTS 请求须携带 [语气] 前缀与台词');
        assert.ok(openingResult.ttsCalls.some(c => c.voice === 'voice-D'), '萧白瑚声线应被调用');
        assert.ok(openingResult.ttsCalls.some(c => c.voice === 'voice-G'), '呼延显声线应被调用');
        assert.ok(openingResult.ttsCalls.some(c => c.voice === 'voice-B'), '洞庭君声线应被调用');
        assert.ok(openingResult.ttsCalls.some(c => c.voice === 'voice-C'), '钱塘君声线应被调用');

        // 刷新页面：必须恢复已有开场白，0 次重复 TTS 请求，且本地缓存录音可被回放
        await page.reload({ waitUntil: 'load', timeout: 45000 });
        await page.waitForFunction(() => typeof storageService !== 'undefined' && storageService.loadUIConversation().length === 1);
        const afterReload = await page.evaluate(async () => {
            const conv = storageService.loadUIConversation();
            const binding = await speechRound.replay(conv[0], conv[0].presentationPlan, null);
            const firstBlob = binding && binding.units.length ? await speechRound.clip(binding, binding.units[0]) : null;
            return {
                ttsCallsAfterReload: window.__ttsProbe.calls.length,
                replayUnits: binding ? binding.units.length : 0,
                firstClipSize: firstBlob ? firstBlob.size : 0,
            };
        });
        assert.equal(afterReload.ttsCallsAfterReload, 0, '刷新恢复开场白不得重新发起 TTS 请求');
        assert.equal(afterReload.replayUnits, 35, '刷新后应可回放全部 35 段开场白录音');
        assert.ok(afterReload.firstClipSize > 0, '开场白首段缓存 MP3 应可读');

        await session.context.close();
        console.log('PASS [1/5]: 开场白实时 TTS（35 句全合成 + 刷新 0 重复请求 + 本地回放校验通过）');
    }

    // === 场景 2：开场白（关闭配音 -> 0 TTS 请求 + 干净正文） ===
    {
        const session = await newGameContext(browser, server, {
            payload: await json(path.join(fixturesRoot, 'saves/map.json')),
            channel: 'opening-tts-off',
            viewport: { width: 1280, height: 720 },
            scene3dPreferences: { schema: 2, enabled: false },
        });
        const page = session.page;
        await installFishMock(page, mp3);

        const creation = { n: '无声测试', d: 'normal', t: { 根骨: 20, 悟性: 20, 心性: 20, 魅力: 20 }, bg: 'A', inv: {}, od: '' };
        await page.goto(`${server.origin}/index.html?intent=newGame&creation=${encodeURIComponent(JSON.stringify(creation))}`, { waitUntil: 'load', timeout: 60000 });
        await page.waitForFunction(() => typeof storageService !== 'undefined' && storageService.loadUIConversation().length === 1 && !pipeline.isBusy());

        const silentOpening = await page.evaluate(() => {
            const conv = storageService.loadUIConversation();
            return {
                convLen: conv.length,
                hasRawMarker: /【[^【】]+；[^【】]+】/.test(conv[0].content),
                hasRoundSpeech: !!conv[0].roundSpeech,
                speakerSourceVersion: conv[0].speakerSource?.version || null,
                hasSpeakerRawSource: /【[^【】]+；[^【】]+】/.test(conv[0].speakerSource?.rawSource || ''),
                ttsCalls: window.__ttsProbe.calls.length,
            };
        });
        assert.equal(silentOpening.convLen, 1);
        assert.equal(silentOpening.hasRawMarker, false, '关闭配音时开场白正文也不得残留【ID；语气】');
        assert.equal(silentOpening.hasRoundSpeech, false);
        assert.equal(silentOpening.speakerSourceVersion, 'script-v1', '关闭配音时开场白应保留 speakerSource 以支持对话气泡名签');
        assert.equal(silentOpening.hasSpeakerRawSource, true, 'speakerSource.rawSource 应保留原始说话人标记');
        assert.equal(silentOpening.ttsCalls, 0, '关闭配音时不得发起任何 TTS 请求');

        await session.context.close();
        console.log('PASS [2/5]: 开场白关闭配音（0 TTS 请求 + 标记干净剥离）');
    }

    // === 场景 3 & 4：固定剧情事件实时 TTS（开启整轮配音 + 横屏实播 + 关闭配音对比） ===
    {
        const session = await newGameContext(browser, server, {
            payload: await json(path.join(fixturesRoot, 'saves/map.json')),
            channel: 'special-event-tts',
            viewport: { width: 844, height: 390, isMobile: true, hasTouch: true },
            scene3dPreferences: { schema: 2, enabled: false },
        });
        const page = session.page;
        await startGame(session, server);

        await page.evaluate(async ({ mp3 }) => {
            closeModal(); mediaContext.invalidate(); GameMode = gameData.GameMode = 0;
            inputEnable = 1; newWeek = gameData.newWeek = 0; randomEvent = battleEvent = 0;
            currentRandomEvent = currentBattleEvent = currentSpecialEvent = null;
            isStoryExpanded = false; currentPage = 0;
            applyLayoutMode(1);
            apiService.updateConfig({
                endpoint: 'https://model.example/v1',
                apiKey: 'fixture',
                model: 'fixture',
                streamMode: 'non-stream',
                corsProxyEnabled: true,
                corsProxyUrl: 'https://proxy.example/',
            });
            await speechService.saveConfig({
                provider: { kind: 'fish-drama3', apiKey: 'fixture', speed: 1 },
                voices: {
                    A: { kind: 'fish-drama3', speakerId: 'voice-A', version: '1' },
                    B: { kind: 'fish-drama3', speakerId: 'voice-B', version: '1' },
                    M: { kind: 'fish-drama3', speakerId: 'voice-M', version: '1' },
                    O: { kind: 'fish-drama3', speakerId: 'voice-O', version: '1' },
                },
            });
            await speechRound.savePreferences({ enabled: true, mode: 'round' });
            window.__evProbe = { calls: [], plays: [] };
            speechPlayer.subscribe(s => { if (s.phase === 'playing') window.__evProbe.plays.push(s.unitId); });
            const origFetch = window.fetch.bind(window);
            window.fetch = async (url, opts) => {
                const u = new URL(String(url), location.href);
                if (u.origin === 'https://proxy.example' && u.searchParams.get('target') === 'https://api.fish.audio/v1/tts') {
                    const body = JSON.parse(opts.body);
                    window.__evProbe.calls.push({ text: body.text, voice: body.reference_id });
                    return new Response(new Uint8Array(mp3), { headers: { 'content-type': 'audio/mpeg' } });
                }
                return origFetch(url, opts);
            };

            // 场景 3：无已绑定 NPC 对白的固定剧情（只有 NARRATOR / USER / UNKNOWN）
            const ev1 = specialEvents.find(e => e.id === 'Apprenticeship_Storyline_1');
            if (!ev1) throw new Error('未找到 Apprenticeship_Storyline_1');
            await pipeline.handleSpecialEvent(ev1, '1年1月1周，{{user}}在山道触发特殊剧情——拜师剧情1');
        }, { mp3 });

        await page.waitForFunction(() => !pipeline.isBusy() && storageService.loadUIConversation().at(-1)?.roundSpeech?.status === 'silent', { timeout: 20000 });
        const ev1Res = await page.evaluate(() => {
            const last = storageService.loadUIConversation().at(-1);
            return {
                calls: window.__evProbe.calls.length,
                hasRawMarker: /【[^【】]+；[^【】]+】/.test(last.content),
                roundStatus: last.roundSpeech?.status,
            };
        });
        assert.equal(ev1Res.calls, 0, '仅含旁白/玩家/UNKNOWN 的事件不得误发 TTS');
        assert.equal(ev1Res.hasRawMarker, false, '正文不得残留【ID；语气】');
        assert.equal(ev1Res.roundStatus, 'silent');
        console.log('PASS [3/5]: 无绑定 NPC 对白的固定剧情（0 误发 TTS + status=silent + 标记剥离）');

        // 场景 4：多角色固定剧情（Apprenticeship_Storyline_5：含 A:6, O:5, M:3, B:2 共 16 句 + 旁白/USER/UNKNOWN）
        await page.evaluate(async () => {
            window.__evProbe.calls.length = 0;
            const ev5 = specialEvents.find(e => e.id === 'Apprenticeship_Storyline_5');
            if (!ev5) throw new Error('未找到 Apprenticeship_Storyline_5');
            await pipeline.handleSpecialEvent(ev5, '1年1月3周，{{user}}在议事厅触发特殊剧情——拜师剧情5');
        });
        await page.waitForFunction(() => !pipeline.isBusy() && storageService.loadUIConversation().at(-1)?.roundSpeech?.status === 'background' && document.querySelector('#speech-background')?.dataset.phase === 'complete', { timeout: 30000 });

        const evRes = await page.evaluate(async () => {
            const last = storageService.loadUIConversation().at(-1);
            const binding = await speechRound.replay(last, last.presentationPlan, null);
            const firstBlob = binding && binding.units.length ? await speechRound.clip(binding, binding.units[0]) : null;
            return {
                calls: window.__evProbe.calls,
                hasRawMarker: /【[^【】]+；[^【】]+】/.test(last.content),
                roundStatus: last.roundSpeech?.status,
                hasPlan: !!last.presentationPlan,
                replayUnits: binding ? binding.units.length : 0,
                firstClipSize: firstBlob ? firstBlob.size : 0,
            };
        });
        assert.equal(evRes.calls.length, 16, `Apprenticeship_Storyline_5 应现场合成 16 句（A6+O5+M3+B2），实际 ${evRes.calls.length} 句`);
        assert.equal(evRes.replayUnits, 16, '合成数量与可回放片段数量须一致');
        assert.ok(evRes.firstClipSize > 0, '首段固定剧情缓存 MP3 应可读');
        assert.ok(evRes.calls.every(c => /^\[[^\]]+\] 「/.test(c.text)), '每条固定剧情 TTS 请求须含 [语气] 台词格式');
        assert.ok(['voice-A', 'voice-B', 'voice-M', 'voice-O'].every(v => evRes.calls.some(c => c.voice === v)), '4 位出场 NPC 声线均须被调用');
        assert.equal(evRes.hasRawMarker, false, '固定剧情事件提交后的正文不得残留【ID；语气】');
        assert.equal(evRes.roundStatus, 'background');
        assert.equal(evRes.hasPlan, true);
        await page.waitForSelector('.stage-bubble', { timeout: 10000 });
        console.log(`PASS [4/5]: 多角色固定剧情事件实时 TTS（Apprenticeship_Storyline_5 现场合成 16 句 + 横屏演出就绪 + 本地回放校验通过）`);

        // 场景 5：关闭配音后再触发一个固定剧情事件，校验 0 次 TTS 请求
        await page.evaluate(async () => {
            await speechRound.savePreferences({ enabled: false, mode: 'round' });
            window.__evProbe.calls.length = 0;
            const ev2 = specialEvents.find(e => e.id === 'Apprenticeship_Storyline_2');
            await pipeline.handleSpecialEvent(ev2, '1年1月4周，{{user}}在山道触发特殊剧情——拜师剧情2');
        });
        await page.waitForFunction(() => !pipeline.isBusy());
        const evSilent = await page.evaluate(() => {
            const last = storageService.loadUIConversation().at(-1);
            return {
                calls: window.__evProbe.calls.length,
                hasRawMarker: /【[^【】]+；[^【】]+】/.test(last.content),
                hasRoundSpeech: !!last.roundSpeech,
                speakerSourceVersion: last.speakerSource?.version || null,
                hasSpeakerRawSource: /【[^【】]+；[^【】]+】/.test(last.speakerSource?.rawSource || ''),
            };
        });
        assert.equal(evSilent.calls, 0, '关闭配音后固定剧情不得发起任何 TTS 请求');
        assert.equal(evSilent.hasRawMarker, false, '关闭配音后固定剧情正文也不得残留【ID；语气】');
        assert.equal(evSilent.hasRoundSpeech, false);
        assert.equal(evSilent.speakerSourceVersion, 'script-v1', '关闭配音后固定剧情应保留 speakerSource 以支持对话气泡名签');
        assert.equal(evSilent.hasSpeakerRawSource, true);
        console.log('PASS [5/5]: 固定剧情事件关闭配音（0 TTS 请求 + 标记干净剥离）');

        await session.context.close();
    }

    console.log('ALL PASS: 开场白与固定剧情实时 TTS 全部 5 项端到端场景验收通过！');
} finally {
    await browser.close();
    await server.close();
}
