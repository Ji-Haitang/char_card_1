// 并发合成的行为边界：整轮并发且不超上限、限流退避、试听保持串行、失败后不再发起新请求。
import assert from 'node:assert/strict';
import test from 'node:test';
import { harness, audioResponse, mp3, deferred } from './media-speech-fixture.mjs';

const COUNT = 6;

function lines(h, count = COUNT) {
    const names = h.get('npcs');
    return Array.from({ length: count }, (_, i) => {
        const speaker = i % 2 ? 'B' : 'A';
        return `第${i + 1}句公开对白。【${speaker}；平静】|演武场|08:0${i}|${names[speaker].name}:平静|none`;
    }).join('\n');
}

async function mcpFixture(concurrency, synthesize) {
    const h = harness();
    await h.configure(true);
    await h.get('speechConfig').save({ provider: { kind:'fish-drama3', channel:'mcp', apiKey:'', concurrency } });
    h.sandbox.fishMcp = { connected: () => true, synthesize };
    return h;
}
const clip = () => new Blob([mp3], { type:'audio/mpeg' });
const limited = retryAfterMs => Object.assign(new Error('限流'), { code:'mcp', status:429, retryAfterMs });

for (const concurrency of [null, 1, 8]) {
    test(`MCP 整轮并发 ${concurrency ?? '默认 4'} 路，保留配置并复用缓存`, async () => {
        let peak = 0, running = 0, calls = 0;
        const h = await mcpFixture(concurrency, async () => {
            calls++;
            peak = Math.max(peak, ++running);
            await new Promise(resolve => setTimeout(resolve, 20));
            running--;
            return clip();
        });
        const draft = await h.createDraft(lines(h, 9));
        await h.get('speechRound').prepare(draft);
        assert.equal(peak, concurrency ?? 4);
        assert.equal(h.clips.size, 9);
        await h.get('speechRound').prepare(draft);
        assert.equal(calls, 9);
        assert.equal(h.requests.length, 0);
    });
}

test('MCP 并发 429 取最长冷却，后续串行且每个被拒片段只重排一次', async () => {
    const firstWave = deferred(), calls = new Map();
    let nextAt = 0, running = 0, peak = 0, earliest = Infinity;
    const h = await mcpFixture(2, async ({text}) => {
        calls.set(text, (calls.get(text) || 0) + 1);
        if (calls.size <= 2 && calls.get(text) === 1) {
            const delay = calls.size === 1 ? 90 : 20;
            if (calls.size === 2) firstWave.resolve();
            await firstWave.promise;
            nextAt = Math.max(nextAt, Date.now() + delay);
            throw limited(delay);
        }
        earliest = Math.min(earliest, Date.now());
        peak = Math.max(peak, ++running);
        await new Promise(resolve => setTimeout(resolve, 5));
        running--;
        return clip();
    });
    const draft = await h.createDraft(lines(h));
    await h.get('speechRound').prepare(draft);
    assert.equal(peak, 1);
    assert.ok(earliest >= nextAt);
    assert.deepEqual([...calls.values()], [2, 2, 1, 1, 1, 1]);
    assert.equal(h.clips.size, COUNT);
});

test('MCP 重复限流或结果不明时保留部分缓存，不重发已提交片段', async () => {
    for (const refused of [true, false]) {
        let attempts = 0;
        const h = await mcpFixture(1, async ({text}) => {
            if (text.includes('第2句')) {
                attempts++;
                throw refused ? limited(5) : Object.assign(new Error('已提交，下载失败'), { code:'mcp' });
            }
            return clip();
        });
        const plan = await h.plan(lines(h));
        const result = await h.get('speechService').prepare(h.turnFor(plan), plan, {partialRound:true});
        assert.equal(attempts, refused ? 2 : 1);
        assert.equal(result.clips.length, refused ? COUNT-1 : 1);
        assert.equal(result.unavailable[0].piece, 2);
        assert.equal(h.clips.size, result.clips.length);
    }
});

test('MCP 冷却期间取消立即退出，不再调度合成', { timeout: 2000 }, async () => {
    const start = deferred(), controller = new AbortController();
    let calls = 0;
    const h = await mcpFixture(1, async () => {
        calls++;
        start.resolve();
        throw limited(5000);
    });
    const plan = await h.plan(lines(h));
    const job = h.get('speechService').prepare(h.turnFor(plan), plan, {partialRound:true, signal:controller.signal});
    await start.promise;
    await new Promise(resolve => setTimeout(resolve, 30));
    controller.abort();
    await assert.rejects(job, {name:'AbortError'});
    assert.equal(calls, 1);
    assert.equal(h.get('speechService').isBusy(), false);
});

function trackInFlight(h, delay) {
    const tracker = { inFlight: 0, peak: 0, calls: 0 };
    h.state.fetchHandler = async () => {
        tracker.calls++;
        tracker.inFlight++;
        tracker.peak = Math.max(tracker.peak, tracker.inFlight);
        await new Promise((resolve) => setTimeout(resolve, delay));
        tracker.inFlight--;
        return audioResponse();
    };
    return tracker;
}

test('整轮配音并发合成：在飞不超过网页上限，片段全部落盘且进度单调', async () => {
    const h = harness();
    await h.configure(true);
    const tracker = trackInFlight(h, 20);
    const progress = [];
    const draft = await h.createDraft(lines(h));
    await h.get('speechRound').prepare(draft, {
        onProgress: (done, total) => progress.push([done, total]),
    });
    assert.ok(tracker.peak > 1, `应当并发合成，实际峰值 ${tracker.peak}`);
    assert.ok(tracker.peak <= 4, `并发不得超过网页上限 4，实际 ${tracker.peak}`);
    assert.equal(h.requests.length, COUNT, '每句只发一次付费请求');
    assert.equal(h.clips.size, COUNT, '每句都应落盘');
    assert.deepEqual(
        progress.map((entry) => entry[0]),
        Array.from({ length: COUNT }, (_, i) => i + 1),
        '进度必须单调递增到总数',
    );
    assert.ok(progress.every((entry) => entry[1] === COUNT));
});

test('429 限流：被拒片段排到队尾重试一次，整轮仍全部落盘', async () => {
    const h = harness();
    await h.configure(true);
    let calls = 0;
    h.state.fetchHandler = async () => {
        calls++;
        if (calls === 1) return Response.json({ message: 'Too Many Requests' }, { status: 429 });
        return audioResponse();
    };
    const draft = await h.createDraft(lines(h));
    await h.get('speechRound').prepare(draft);
    assert.equal(h.clips.size, COUNT, '限流不应让整轮缺片段');
    assert.equal(h.requests.length, COUNT + 1, '被限流的一句只重试一次');
});

test('试听等非整轮调用保持串行，不改变原有付费节奏', async () => {
    const h = harness();
    await h.configure(false);
    const tracker = trackInFlight(h, 10);
    const plan = await h.plan(lines(h));
    const settings = await h.get('speechService').getConfig('main');
    await h.get('speechService').prepare(h.turnFor(plan, 'manual-turn'), plan, {
        manual: true,
        settings,
    });
    assert.equal(tracker.peak, 1, '非整轮调用必须串行');
    assert.equal(h.clips.size, COUNT);
});

test('全局失败后不再发起新的合成请求', async () => {
    const h = harness();
    await h.configure(true);
    h.state.fetchHandler = async () => Response.json({ message: 'server error' }, { status: 500 });
    const draft = await h.createDraft(lines(h));
    await assert.rejects(h.get('speechRound').prepare(draft));
    assert.equal(h.clips.size, 0, '全部失败时不得留下录音');
    assert.ok(
        h.requests.length <= 4,
        `停止后不应继续发起请求，实际发出 ${h.requests.length} 次`,
    );
});
