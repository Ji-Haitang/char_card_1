// Real API stream handlers + summary retry runner + existing game modal/auto-disable UI.
// Chromium receives only intercepted fixture HTML; all LLM responses are in-memory streams.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, after, test } from 'node:test';
import { launchBrowser } from '../scene3d/scripts/test-support.mjs';

const read = file => readFile(new URL('../module/' + file + '.js', import.meta.url), 'utf8');
const [api, parser, runner, ui, helpers] = await Promise.all(['api-service', 'response-parser', 'summary-runner', 'game-ui', 'game-helpers'].map(read));
const modal = ui.slice(ui.indexOf('function showModal(text)'), ui.indexOf('// 显示确认弹窗'));
const disable = helpers.slice(helpers.indexOf('var BG_SUMMARY_TASK_META ='), helpers.indexOf('// 显示互动输入弹窗'));
assert.ok(disable.includes('showModal('));
let browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function fixture(type, intentionalCancel = false) {
    const page = await browser.newPage();
    const unexpected = [];
    await page.setRequestInterception(true);
    page.on('request', request => {
        if (request.url() === 'https://summary-fixture.invalid/') request.respond({ status: 200, contentType: 'text/html',
            body: '<!doctype html><link rel="icon" href="data:,"><div id="modal" style="display:none"><div id="modal-text"></div><div id="modal-buttons"></div></div>' });
        else { unexpected.push(request.url()); request.abort(); }
    });
    await page.goto('https://summary-fixture.invalid/');
    await page.evaluate(({ type, intentionalCancel }) => {
        const queue = [{ targetMarkWeek: 1, text: '公开周记' }];
        const timers = new Map();
        let timerId = 0;
        window.publicSummary = { queue, timers, notices: [], requests: 0, signals: [], writes: 0, rotations: 0, saves: 0 };
        window.gameData = { summaryConfig: { weekly: { enabled: true } } };
        window.setTimeout = (callback, delay) => { timers.set(++timerId, { callback, delay }); return timerId; };
        window.clearTimeout = id => timers.delete(id);
        window.storageService = {
            peekSummaryBuff: () => queue[0],
            rotateSummaryBuff: () => { publicSummary.rotations++; },
            dequeueSummaryBuff: () => queue.shift(),
            saveAppState: () => { publicSummary.saves++; },
        };
        window.weekHistoryService = { replaceByMarkWeek: () => { publicSummary.writes++; } };
        window.promptBuilder = { buildBackgroundMessages: input => [{ role: 'user', content: input.materialContent }] };
        window.fetch = async (_url, options) => {
            publicSummary.requests++;
            publicSummary.signals.push(options.signal);
            let sent = false;
            return new Response(new ReadableStream({
                start(controller) {
                    options.signal.addEventListener('abort', () => controller.error(new DOMException('主动取消', 'AbortError')), { once: true });
                },
                pull(controller) {
                    if (intentionalCancel) return new Promise(() => {});
                    if (sent) {
                        const error = new Error('非主动断流 <img src=x onerror="window.injected=true"> & 诊断');
                        error.name = 'AbortError';
                        controller.error(error);
                        return;
                    }
                    sent = true;
                    const chunk = type === 'openai' ? { choices: [{ delta: { content: '部分周总结' } }] }
                        : { candidates: [{ content: { parts: [{ text: '部分周总结' }] } }] };
                    controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(chunk) + '\n\n'));
                },
            }));
        };
    }, { type, intentionalCancel });
    await page.addScriptTag({ content: [modal, disable, api, parser, runner].join('\n') });
    await page.evaluate(type => {
        const original = showModal;
        window.showModal = text => { publicSummary.notices.push(text); original(text); };
        apiService.updateConfig({ type, endpoint: 'https://fixture.invalid', apiKey: 'public-not-real-key', model: 'fixture', streamMode: 'stream' });
        summaryRunner.scheduleSummary();
    }, type);
    const tick = async attempt => {
        await page.evaluate(() => {
            const [id, timer] = publicSummary.timers.entries().next().value;
            publicSummary.timers.delete(id);
            timer.callback();
        });
        await page.waitForFunction(attempt => publicSummary.requests === attempt &&
            (publicSummary.timers.size > 0 || !gameData.summaryConfig.weekly.enabled), {}, attempt);
    };
    return { page, unexpected, tick };
}

for (const type of ['openai', 'gemini']) {
    test(`${type} 非主动 AbortError：首次重试与五次耗尽各弹一次真实弹窗，诊断不执行 HTML`, async () => {
        const { page, unexpected, tick } = await fixture(type);
        try {
            await tick(1);
            await page.waitForSelector('#modal', { visible: true });
            let result = await page.evaluate(() => ({ notices: publicSummary.notices, delays: [...publicSummary.timers.values()].map(timer => timer.delay) }));
            assert.equal(result.notices.length, 1);
            assert.match(result.notices[0], /自动重试/);
            assert.match(result.notices[0], /&lt;img/);
            assert.deepEqual(result.delays, [5000]);
            for (let attempt = 2; attempt <= 5; attempt++) await tick(attempt);
            result = await page.evaluate(() => ({ requests: publicSummary.requests, notices: publicSummary.notices,
                activeSignals: publicSummary.signals.some(signal => signal.aborted), pending: publicSummary.queue.length,
                timers: publicSummary.timers.size, writes: publicSummary.writes, rotations: publicSummary.rotations,
                enabled: gameData.summaryConfig.weekly.enabled, saves: publicSummary.saves,
                text: document.getElementById('modal-text').textContent, images: document.querySelectorAll('img').length, injection: window.injected === true }));
            assert.equal(result.requests, 5);
            assert.equal(result.notices.length, 2);
            assert.match(result.notices[1], /连续失败 5 次.*自动关闭/);
            assert.equal(result.activeSignals, false);
            assert.equal(result.pending, 1);
            assert.equal(result.writes, 0);
            assert.equal(result.rotations, 4);
            assert.equal(result.timers, 0);
            assert.equal(result.enabled, false);
            assert.equal(result.saves, 1);
            assert.match(result.text, /<img src=x/);
            assert.equal(result.images, 0);
            assert.equal(result.injection, false);
            assert.deepEqual(unexpected, []);
        } finally { await page.close(); }
    });
    test(`${type} 主动取消流式周总结：没有弹窗或重试`, async () => {
        const { page, unexpected } = await fixture(type, true);
        try {
            await page.evaluate(() => {
                const [id, timer] = publicSummary.timers.entries().next().value;
                publicSummary.timers.delete(id);
                timer.callback();
            });
            await page.waitForFunction(() => publicSummary.requests === 1);
            await page.evaluate(() => summaryRunner.cancel());
            const result = await page.evaluate(() => ({ notices: publicSummary.notices.length, timers: publicSummary.timers.size,
                writes: publicSummary.writes, pending: publicSummary.queue.length, running: summaryRunner.isRunning(),
                enabled: gameData.summaryConfig.weekly.enabled, aborted: publicSummary.signals.every(signal => signal.aborted) }));
            assert.deepEqual(result, { notices: 0, timers: 0, writes: 0, pending: 1, running: false, enabled: true, aborted: true });
            assert.deepEqual(unexpected, []);
        } finally { await page.close(); }
    });
}
