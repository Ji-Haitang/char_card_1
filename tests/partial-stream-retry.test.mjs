import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = name => fs.readFileSync(new URL(`../module/${name}.js`, import.meta.url), 'utf8');
const pipeline = source('pipeline');
const requests = ['_requestWithStream', '_fallbackNonStream'].map(name =>
    pipeline.match(new RegExp(`    (?:async )?function ${name}\\([^]*?\\n    \\}`))[0]
).join('\n');

for (const field of ['content', 'reasoning_content']) {
    test(`${field} 已到达后断流，不自动重发；玩家可再次请求`, async () => {
        const messages = [{ role: 'user', content: '公开测试' }];
        const calls = [];
        const scope = vm.createContext({
            console, window: {}, AbortController, TextDecoder, setTimeout, clearTimeout,
            localStorage: { getItem() { return null; }, setItem() {} },
            _speechRequest: null, _setStreamLog() {},
            fetch: async (url, options) => {
                calls.push(JSON.parse(options.body));
                if (calls.length > 1) {
                    return new Response('data: {"choices":[{"delta":{"content":"完成"}}]}\n\ndata: [DONE]\n\n');
                }
                let sent = false;
                return new Response(new ReadableStream({
                    pull(controller) {
                        if (sent) {
                            const error = new Error('公开断流夹具');
                            if (field === 'content') error.name = 'AbortError';
                            return controller.error(error);
                        }
                        sent = true;
                        const chunk = { choices: [{ delta: { [field]: '片段' } }] };
                        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`));
                    },
                }));
            },
        });
        vm.runInContext(source('api-service') + '\n' + source('response-parser') + '\n' + requests, scope);
        scope.apiService.updateConfig({ type: 'openai', endpoint: 'https://fixture.invalid', apiKey: 'public', model: 'fixture' });
        await assert.rejects(scope._requestWithStream(messages));
        assert.equal(calls.length, 1);
        const retry = await scope._requestWithStream(messages);
        assert.equal(retry.text, '完成');
        assert.equal(calls.length, 2);
    });
}
