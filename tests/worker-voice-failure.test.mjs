import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { harness, audioResponse } from './media-speech-fixture.mjs';

const source = fs.readFileSync(new URL('../worker/cors-proxy.js', import.meta.url), 'utf8');
for (const [status, message, local] of [
    [400, 'reference_id not found', true],
    [404, 'Reference not found', true],
    [422, 'Reference not found', true],
    [400, 'model not found', false],
    [400, 'reference_id was valid; model not found', false],
    [401, 'Reference not found', false],
    [503, 'Reference not found', false],
]) {
    test(`代理错误 ${status} ${message}：只隔离确属声线的问题`, async () => {
        const h = harness();
        await h.configure(true);
        let replies = 0;
        const worker = vm.runInNewContext(source.replace('export default', 'globalThis.worker ='), {
            Request, Response, Headers, URL, TextDecoder, setTimeout, clearTimeout,
            fetch: async () => {
                replies++;
                if (replies > 1) return audioResponse();
                return Response.json({ message: message + ' PRIVATE-DIAGNOSTIC' }, { status });
            },
        });
        let publicFailure;
        h.state.fetchHandler = async (url, options) => {
            const response = await worker.fetch(new Request(url, { ...options, duplex: 'half' }));
            if (!response.ok) {
                publicFailure = await response.clone().json();
            }
            return response;
        };
        const lines = h.raw().split('\n');
        const repeatedVoice = lines[0].replace('第一句', '第三句').replace('08:00', '08:02');
        const draft = await h.createDraft([...lines, repeatedVoice].join('\n'));
        const preparation = h.get('speechRound').prepare(draft);
        if (local) {
            await preparation;
            assert.equal(h.requests.length, 2);
            assert.equal([...h.clips.values()][0].speakerId, 'B');
        } else {
            await assert.rejects(preparation);
            assert.equal(h.requests.length, 1);
            assert.equal(h.clips.size, 0);
        }
        assert.doesNotMatch(JSON.stringify(publicFailure), /PRIVATE-DIAGNOSTIC/);
        assert.equal(publicFailure.code, local ? 'missing-reference' : undefined);
    });
}
