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
    const succeeds = new Set();
    let timerId = 0;
    const context = vm.createContext({
        gameData: { summaryConfig: { weekly } },
        AbortController,
        setTimeout(callback) {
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
            async sendMessages(messages) {
                const text = messages[0].content;
                sent.push(text);
                if (!succeeds.has(text)) throw Error('模拟连接失败');
                return { content: '<SUMMARY>公开摘要</SUMMARY>' };
            },
        },
        responseParser: { extractXmlBlock: () => ({ found: true, closed: true, content: '公开摘要' }) },
        weekHistoryService: { replaceByMarkWeek: (...args) => written.push(args) },
        autoDisableSummarySwitch(kind, reason, limit) {
            pauses.push({ kind, limit });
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
    return { runner: context.summaryRunner, queue, weekly, sent, written, pauses, succeeds, tick, drain };
}

test('两周交替失败独立计数；关停保留两周原文，玩家重新开启后仍可完成', async () => {
    const f = fixture();
    const original = structuredClone(f.queue);
    const [a, b] = original.map(row => row.text);
    f.runner.scheduleSummary();
    await f.drain();
    assert.deepEqual(f.sent, [a,b,a,b,a,b,a,b,a]);
    assert.deepEqual(f.pauses, [{kind: 'weekly', limit: 5}]);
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
