import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';

const source = await readFile(new URL('../module/summary-runner.js', import.meta.url), 'utf8');
function fixture() {
    const queue = [1, 2].map(targetMarkWeek => ({ targetMarkWeek, text: `公开第${targetMarkWeek}周原文` }));
    const weekly = { enabled: true };
    const timers = new Map();
    const sent = [];
    const written = [];
    const pauses = [];
    const notices = [];
    const pauseReasons = [];
    const signals = [];
    const delays = [];
    const errors = new Map();
    const succeeds = new Set();
    let timerId = 0;
    const context = vm.createContext({
        gameData: { summaryConfig: { weekly } },
        AbortController,
        setTimeout(callback, delay) {
            delays.push(delay);
            timers.set(++timerId, callback);
            return timerId;
        },
        clearTimeout(id) { timers.delete(id); },
        storageService: {
            peekSummaryBuff: () => queue[0],
            rotateSummaryBuff: () => queue.push(queue.shift()),
            dequeueSummaryBuff: week => queue.splice(queue.findIndex(row => row.targetMarkWeek === week), 1),
        },
        promptBuilder: { buildBackgroundMessages: input => [{ role: 'user', content: input.materialContent }] },
        apiService: {
            getConfig: () => ({ streamMode: 'non-stream' }),
            async sendMessages(messages, options) {
                const text = messages[0].content;
                sent.push(text);
                signals.push(options.signal);
                if (!succeeds.has(text)) throw errors.has(text) ? errors.get(text) : Error('模拟连接失败');
                return { content: '<SUMMARY>公开摘要</SUMMARY>' };
            },
        },
        responseParser: { extractXmlBlock: () => ({ found: true, closed: true, content: '公开摘要' }) },
        weekHistoryService: { replaceByMarkWeek: (...args) => written.push(args) },
        showModal: text => notices.push(text),
        autoDisableSummarySwitch(kind, reason, limit) {
            pauses.push({ kind, limit });
            pauseReasons.push(reason);
            weekly.enabled = false;
        },
    });
    vm.runInContext(source, context);
    async function tick() {
        const next = timers.entries().next().value;
        if (!next) return false;
        timers.delete(next[0]);
        next[1]();
        await setImmediate();
        return true;
    }
    async function drain() {
        for (let i = 0; i < 45 && await tick(); i++) {}
        assert.equal(timers.size, 0, '同一周第五次失败后须停止后续请求');
    }
    return { runner: context.summaryRunner, api: context.apiService, queue, weekly, sent, written, pauses, pauseReasons, notices, signals, delays, errors, succeeds, tick, drain };
}

test('两周交替失败独立计数；关停保留两周原文，玩家重新开启后仍可完成', async () => {
    const f = fixture();
    const original = structuredClone(f.queue);
    const [a, b] = original.map(row => row.text);
    f.runner.scheduleSummary();
    await f.drain();
    assert.deepEqual(f.sent, [a,b,a,b,a,b,a,b,a]);
    assert.deepEqual(f.pauses, [{kind: 'weekly', limit: 5}]);
    assert.equal(f.notices.length, 1, '两周交替自动重试也只弹一次首次失败提示');
    assert.match(f.notices[0], /每周总结.*自动重试/);
    assert.deepEqual(f.queue, original);
    assert.deepEqual(f.written, []);
    f.runner.scheduleSummary();
    await f.drain();
    assert.equal(f.sent.length, 9);

    f.weekly.enabled = true;
    f.succeeds.add(a);
    f.runner.scheduleSummary();
    await f.drain();
    assert.deepEqual(f.sent.slice(9), [a,b,b,b,b,b]);
    assert.deepEqual(f.queue, [original[1]]);
    assert.deepEqual(f.written, [[1, '公开摘要', 'runSummary']]);
    f.weekly.enabled = true;
    f.succeeds.add(b);
    f.runner.scheduleSummary();
    await f.drain();
    assert.deepEqual(f.queue, []);
    assert.deepEqual(f.written, [[1, '公开摘要', 'runSummary'], [2, '公开摘要', 'runSummary']]);
});

test('轮转中另一周成功不清掉失败周的次数', async () => {
    const f = fixture();
    const [a, b] = f.queue.map(row => row.text);
    f.succeeds.add(b);
    f.runner.scheduleSummary();
    await f.drain();
    assert.deepEqual(f.sent, [a,b,a,a,a,a]);
    assert.deepEqual(f.written, [[2, '公开摘要', 'runSummary']]);
});

test('延迟重试期间换档，同周新材料独立得到五次机会', async () => {
    const f = fixture();
    f.runner.scheduleSummary();
    await f.tick();
    f.runner.cancel();
    f.queue.splice(0, 2, { targetMarkWeek: 1, text: '新的公开原文' });
    f.runner.resumeOnLoad();
    await f.drain();
    assert.deepEqual(f.sent.slice(1), Array(5).fill('新的公开原文'));
    assert.equal(f.pauses.length, 1);
    assert.deepEqual(f.written, []);
});

// AbortError 只是错误类型；只有本次请求的 signal.aborted 才表示玩家主动取消。
test('非主动 AbortError 进入五次重试、保留原文；首次及耗尽诊断均按文本转义', async () => {
    const f = fixture();
    f.queue.splice(1);
    const original = structuredClone(f.queue);
    const error = new Error('<img src=x onerror="fixture()"> & upstream failed');
    error.name = 'AbortError';
    f.errors.set(f.queue[0].text, error);
    f.runner.scheduleSummary();
    await f.drain();
    assert.equal(f.sent.length, 5);
    assert.ok(f.signals.every(signal => !signal.aborted));
    assert.deepEqual(f.delays, [0, 5000, 5000, 5000, 5000]);
    assert.equal(f.notices.length, 1, '自动重试不能逐次弹窗');
    assert.match(f.notices[0], /&lt;img.*&gt; &amp; upstream failed/);
    assert.doesNotMatch(f.notices[0], /<img/);
    assert.deepEqual(f.pauses, [{ kind: 'weekly', limit: 5 }]);
    assert.match(f.pauseReasons[0], /&lt;img.*&gt; &amp; upstream failed/);
    assert.deepEqual(f.queue, original);
    assert.equal(f.runner.isRunning(), false);
});

test('非主动 AbortError 后重试可以成功，队列排空后新批次可再次提示', async () => {
    const f = fixture();
    f.queue.splice(1);
    const text = f.queue[0].text;
    const error = new Error('连接非主动中断');
    error.name = 'AbortError';
    f.errors.set(text, error);
    f.runner.scheduleSummary();
    await f.tick();
    assert.equal(f.runner.isRunning(), true, '非主动中断后仍存在延迟重试');
    assert.equal(f.notices.length, 1);
    f.succeeds.add(text);
    await f.drain();
    assert.deepEqual(f.written, [[1, '公开摘要', 'runSummary']]);
    assert.deepEqual(f.queue, []);
    f.queue.push({ targetMarkWeek: 3, text: '新批次公开原文' });
    f.runner.scheduleSummary();
    await f.tick();
    assert.equal(f.notices.length, 2);
    f.runner.cancel();
});

test('主动取消在途请求不弹窗、不重试、不写入，晚到拒绝仍不提示', async () => {
    const f = fixture();
    let rejectOld;
    let oldSignal;
    f.api.sendMessages = (_messages, options) => {
        oldSignal = options.signal;
        return new Promise((_resolve, reject) => { rejectOld = reject; });
    };
    f.runner.scheduleSummary();
    await f.tick();
    assert.equal(f.runner.isRunning(), true);
    f.runner.cancel();
    assert.equal(oldSignal.aborted, true);
    rejectOld(new Error('取消后晚到的普通错误'));
    await setImmediate();
    assert.equal(f.notices.length, 0);
    assert.equal(f.pauses.length, 0);
    assert.equal(f.runner.isRunning(), false);
    assert.equal(await f.tick(), false);
    assert.deepEqual(f.written, []);
    assert.equal(f.queue.length, 2);
});

for (const [label, error] of [['null', null], ['undefined', undefined], ['字符串', '公开字符串失败']]) {
    test(`${label} 拒绝值也提示并重试至上限，不因读取 message 中断`, async () => {
        const f = fixture();
        f.queue.splice(1);
        f.errors.set(f.queue[0].text, error);
        f.runner.scheduleSummary();
        await f.drain();
        assert.equal(f.sent.length, 5);
        assert.equal(f.notices.length, 1);
        assert.match(f.notices[0], new RegExp('失败原因：' + (typeof error === 'string' ? error : '未知错误')));
        assert.deepEqual(f.pauses, [{ kind: 'weekly', limit: 5 }]);
        assert.equal(f.queue.length, 1);
        assert.equal(f.runner.isRunning(), false);
    });
}

for (const outcome of ['resolve', 'reject']) {
    test(`取消旧请求后其晚到 ${outcome} 不覆盖新请求运行状态或误报`, async () => {
        const f = fixture();
        const requests = [];
        f.api.sendMessages = (_messages, options) => new Promise((resolve, reject) => {
            requests.push({ resolve, reject, signal: options.signal });
        });
        f.runner.scheduleSummary();
        await f.tick();
        f.runner.cancel();
        f.queue.splice(0, 2, { targetMarkWeek: 3, text: '新请求公开原文' });
        f.runner.resumeOnLoad();
        await f.tick();
        assert.equal(requests.length, 2);
        if (outcome === 'resolve') requests[0].resolve({ content: '<SUMMARY>旧公开摘要</SUMMARY>' });
        else requests[0].reject(new Error('旧请求晚到失败'));
        await setImmediate();
        assert.equal(requests[0].signal.aborted, true);
        assert.equal(requests[1].signal.aborted, false);
        assert.equal(f.runner.isRunning(), true);
        assert.deepEqual(f.notices, []);
        assert.deepEqual(f.written, []);
        f.runner.scheduleSummary();
        assert.equal(await f.tick(), false, '新请求在途时不得发出重复请求');
        requests[1].resolve({ content: '<SUMMARY>公开摘要</SUMMARY>' });
        await setImmediate();
        assert.deepEqual(f.written, [[3, '公开摘要', 'runSummary']]);
        assert.equal(f.queue.length, 0);
        assert.equal(f.runner.isRunning(), false);
        assert.deepEqual(f.pauses, []);
    });
}
