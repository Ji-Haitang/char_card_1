// Offline Chromium: real native HTTP adapter → provider → service → round/turn → existing modal DOM.
// Only CapacitorHttp, storage and the game commit callback are fixtures; no server or external API.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, before, after } from 'node:test';
import { launchBrowser } from '../scene3d/scripts/test-support.mjs';
import { parserSlice } from './gal/_sandbox.mjs';
import { sourceFiles, mp3 } from './media-speech-fixture.mjs';

const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const ui = await read('module/game-ui.js');
const settings = await read('ui/speech/settings.js');
const modalSource = ui.slice(ui.indexOf('function showModal(text)'), ui.indexOf('// 显示确认弹窗'));
const decisionSource = settings.slice(0, settings.indexOf('/** M2a:'));
assert.ok(modalSource.includes('modalText.innerHTML = text'));
assert.ok(decisionSource.includes('document.body.appendChild(node)'));
const scripts = await Promise.all([
    'module/game-config.js', 'module/game-utils.js', 'module/illustration-http.js',
    ...sourceFiles.map(file => 'module/' + file + '.js'),
].map(read));
let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function fixture(mode, status = 404) {
    const page = await browser.newPage();
    const unexpected = [];
    await page.setRequestInterception(true);
    page.on('request', request => {
        if (request.url() === 'https://speech-fixture.invalid/') {
            request.respond({ status: 200, contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,"><div id="modal" style="display:none"><div id="modal-text"></div><div id="modal-buttons"></div></div>' });
        } else { unexpected.push(request.url()); request.abort(); }
    });
    await page.goto('https://speech-fixture.invalid/');
    await page.addScriptTag({ content: scripts[0] });
    await page.addScriptTag({ content: scripts[1] });
    await page.addScriptTag({ content: `let GameMode=0,gameData={playerName:'公开测试角色',revision:1},currentStoryText='同一段正文',mapLocation='天山派',userLocation='yanwuchang',currentRandomEvent=null,currentBattleEvent=null,companionNPC=[],seasonStatus='spring',dayNightStatus='daytime',enamor=0,cgContentEnabled=true,randIdx=0,newWeek=0,isStoryExpanded=false,currentPage=0,slgModeData=[],storyPages=[],currentGameTime='08:00';` });
    await page.evaluate(({ mode, status, base64 }) => {
        const settings = new Map(), turns = new Map(), clips = new Map(), history = [];
        const clone = value => value === undefined ? null : structuredClone(value);
        window.publicSpeech = { calls: [], notices: [], history, clips, done: false, mode };
        window.speechStore = {
            limit: 10,
            async getSetting(key) { return clone(settings.get(key)); },
            async setSetting(key, value) { settings.set(key, clone(value)); },
            async listTurns(owner) { return [...turns.values()].filter(turn => turn.workspaceId === owner).map(clone); },
            async getTurn(owner, id) { return clone(turns.get(JSON.stringify([owner, id]))); },
            async getClip(owner, id, unit) { return clone(clips.get(JSON.stringify([owner, id, unit]))); },
            async putClip(turn, clip) {
                const turnKey = JSON.stringify([turn.workspaceId, turn.turnId]);
                turns.set(turnKey, clone(turn));
                clips.set(JSON.stringify([turn.workspaceId, turn.turnId, clip.unitId]), clone(clip));
                return { retained: true, removedTurnIds: [] };
            },
        };
        window.storageService = { loadUIConversation: () => clone(history) };
        window.apiService = { getConfig: () => ({ corsProxyEnabled: true, corsProxyUrl: 'https://proxy-fixture.invalid' }) };
        window.Capacitor = {
            isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true,
            Plugins: { CapacitorHttp: { request(request) {
                const probe = publicSpeech;
                probe.calls.push(request);
                if (mode === 'cancel') return new Promise(resolve => { probe.resolveNative = resolve; });
                const missing = ['missing', 'cancel-final-progress'].includes(mode) && request.data.reference_id === 'public-fixture-a';
                if (mode === 'global' || missing || mode === 'late-global' && probe.calls.length === 2) {
                    return { status, headers: { 'content-type': 'application/json' }, data: {
                        message: (missing ? 'reference_id not found' : 'reference_id was valid; model not found') + ' PRIVATE-DIAGNOSTIC <img src=x onerror="window.injected=true">',
                    } };
                }
                return { status: 200, headers: { 'content-type': 'audio/mpeg' }, data: base64 };
            } } },
        };
        // Any accidental web fallback also fails before network access.
        window.fetch = () => { throw Error('Unexpected browser fetch'); };
    }, { mode, status, base64: mp3.toString('base64') });
    await page.addScriptTag({ content: parserSlice() });
    for (const content of scripts.slice(2)) await page.addScriptTag({ content });
    await page.addScriptTag({ content: modalSource + '\n' + decisionSource });
    await page.evaluate(async () => {
        const originalModal = showModal;
        window.showModal = text => { publicSpeech.notices.push(text); originalModal(text); };
        // 首片失败用例验证单路立刻停止；默认 Android 双路可能已同时发出第二片。
        const serial = publicSpeech.mode === 'global' ? {concurrency:1} : {};
        await speechConfig.save({ enabled: true, provider: { kind: 'fish-drama3', apiKey: 'public-not-real-key', speed: 1, ...serial }, voices: {
            A: { kind: 'fish-drama3', speakerId: 'public-fixture-a', version: '1' },
            B: { kind: 'fish-drama3', speakerId: 'public-fixture-b', version: '1' },
        } });
        await speechRound.savePreferences({ enabled: true });
        const last = publicSpeech.mode === 'cancel-final-progress' ? 'B' : 'A';
        const lines = ['第一句。【A；平静】|演武场|08:00|' + npcs.A.name + ':平静|none',
            '第二句。【B；平静】|演武场|08:01|' + npcs.B.name + ':平静|none',
            '第三句。【' + last + '；平静】|演武场|08:02|' + npcs[last].name + ':平静|none'];
        // Instrument the real progress callback to cancel at the final successful clip.
        if (publicSpeech.mode === 'cancel-final-progress') {
            const prepare = speechService.prepare;
            speechService.prepare = (turn, plan, options) => prepare(turn, plan, {
                ...options,
                onProgress(done, total) {
                    options.onProgress?.(done, total);
                    if (done === total - 1) speechTurn.cancel();
                },
            });
        }
        const raw = '<MAIN_TEXT>' + lines.join('\n') + '</MAIN_TEXT><SUMMARY>公开摘要。</SUMMARY><SIDE_NOTE>{}</SIDE_NOTE>';
        const ctx = await speechTurn.begin();
        speechTurn.setCompletion(ctx, { finishReason: 'stop' });
        publicSpeech.finished = speechRound.withLease('main', () => speechTurn.finish(ctx, {}, raw, false, (_preprocessed, _raw, _regenerate, media) => {
            publicSpeech.history.push({ role: 'assistant', content: media.mainText, roundSpeech: media.roundSpeech });
            return true;
        })).then(value => { publicSpeech.done = true; return value; }).finally(() => speechTurn.release(ctx));
    });
    return { page, unexpected };
}

for (const status of [400, 404, 422]) {
    test(`原生 ${status} model not found：首片全局失败进入真实决策弹窗，A/B/A 不再只播 B`, async () => {
        const { page, unexpected } = await fixture('global', status);
        try {
            await page.waitForSelector('#speech-round-decision-modal', { visible: true });
            const before = await page.evaluate(() => ({ calls: publicSpeech.calls.length, clips: publicSpeech.clips.size,
                notices: publicSpeech.notices.length, history: publicSpeech.history.length, text: document.querySelector('#srd-error').textContent }));
            assert.equal(before.calls, 1);
            assert.equal(before.clips, 0);
            assert.equal(before.notices, 0, '全部失败只使用既有决策弹窗');
            assert.equal(before.history, 0);
            assert.match(before.text, new RegExp(String(status)));
            assert.match(before.text, /model：资源不存在/, '提示也应定位 model，不能把有效的 reference_id 指作缺失资源');
            assert.doesNotMatch(before.text, /PRIVATE-DIAGNOSTIC|<img/);
            await page.click('#srd-pause');
            assert.equal(await page.evaluate(() => publicSpeech.finished), false);
            assert.equal(await page.evaluate(async () => (await speechRound.load()).phase), 'paused');
            assert.deepEqual(unexpected, []);
        } finally { await page.close(); }
    });
    test(`原生 ${status} missing reference：A/B/A 只合成 B，部分 ready 汇总真实弹窗一次`, async () => {
        const { page, unexpected } = await fixture('missing', status);
        try {
            await page.waitForFunction(() => publicSpeech.done);
            await page.waitForSelector('#modal', { visible: true });
            const result = await page.evaluate(() => ({ calls: publicSpeech.calls.length, clips: [...publicSpeech.clips.values()].map(clip => clip.speakerId),
                notices: publicSpeech.notices, text: document.getElementById('modal-text').textContent,
                decision: !!document.getElementById('speech-round-decision-modal'), record: publicSpeech.history[0]?.roundSpeech,
                injection: window.injected === true, images: document.getElementById('modal-text').querySelectorAll('img').length }));
            assert.equal(result.calls, 2);
            assert.deepEqual(result.clips, ['B']);
            assert.equal(result.notices.length, 1);
            assert.match(result.text, /未全部完成.*1\/3/);
            assert.match(result.text, /1 条声线不存在/);
            assert.equal(result.decision, false);
            assert.equal(result.record.status, 'ready');
            assert.equal(result.record.availableClips.length, 1);
            assert.equal(result.record.voiceFailures[0].reason, 'missing-reference');
            assert.doesNotMatch(result.text, /PRIVATE-DIAGNOSTIC|<img/);
            assert.equal(result.injection, false);
            assert.equal(result.images, 0);
            assert.deepEqual(unexpected, []);
        } finally { await page.close(); }
    });
}

test('已有成功片段后全局失败：保留录音与正文，并弹一次部分失败提示', async () => {
    const { page, unexpected } = await fixture('late-global', 422);
    try {
        await page.waitForFunction(() => publicSpeech.done);
        await page.waitForSelector('#modal', { visible: true });
        const result = await page.evaluate(() => ({ calls: publicSpeech.calls.length, notices: publicSpeech.notices,
            clips: [...publicSpeech.clips.values()].map(clip => clip.speakerId), record: publicSpeech.history[0].roundSpeech }));
        assert.equal(result.calls, 2);
        assert.equal(result.notices.length, 1);
        assert.match(result.notices[0], /语音服务请求失败/);
        assert.deepEqual(result.clips, ['A']);
        assert.equal(result.record.voiceFailures[0].reason, 'provider-unavailable');
        assert.deepEqual(unexpected, []);
    } finally { await page.close(); }
});

test('主动取消原生语音准备不出现异常弹窗', async () => {
    const { page, unexpected } = await fixture('cancel');
    try {
        await page.waitForFunction(() => publicSpeech.calls.length === 2);
        const source = await page.evaluate(async () => (await speechRound.load()).input.mainText);
        assert.equal(await page.evaluate(text => !!speechRound.preview(text), source), true);
        await page.evaluate(() => speechTurn.cancel());
        assert.equal(await page.evaluate(text => speechRound.preview(text), source), null);
        assert.equal(await page.evaluate(() => publicSpeech.finished), false);
        const result = await page.evaluate(() => ({ notices: publicSpeech.notices.length,
            decision: !!document.getElementById('speech-round-decision-modal'), history: publicSpeech.history.length }));
        assert.deepEqual(result, { notices: 0, decision: false, history: 0 });
        assert.deepEqual(unexpected, []);
    } finally { await page.close(); }
});

test('最后一个成功片段的进度回调主动取消：保留已缓存录音，不弹部分失败汇总', async () => {
    const { page, unexpected } = await fixture('cancel-final-progress');
    try {
        assert.equal(await page.evaluate(() => publicSpeech.finished), false);
        const result = await page.evaluate(() => ({ calls: publicSpeech.calls.length, clips: publicSpeech.clips.size,
            notices: publicSpeech.notices.length, decision: !!document.getElementById('speech-round-decision-modal'), history: publicSpeech.history.length }));
        assert.deepEqual(result, { calls: 3, clips: 2, notices: 0, decision: false, history: 0 });
        assert.deepEqual(unexpected, []);
    } finally { await page.close(); }
});
