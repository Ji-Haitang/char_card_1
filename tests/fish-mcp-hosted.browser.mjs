// Chromium loads the unmodified title page; serve the real Worker locally with a fake Fish account.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {localServer} from '../fish-web-local.mjs';
import {launchBrowser} from '../scene3d/scripts/test-support.mjs';

const host = 'https://jxz-cors-proxy.nicholaswuai.workers.dev';
const target = 'https://api.fish.audio/mcp';
const calls = [], unexpected = [];
let deny = 'initialize', preflights = 0;
async function upstream(url, {headers, body}) {
    assert.equal(url, target);
    assert.equal(headers.get('authorization'), 'Bearer fixture');
    const {id, method, params} = await new Response(body).json();
    const stage = params.name || method;
    calls.push(stage);
    if (stage === deny) return new Response('private denial detail', {status:403});
    if (method === 'initialize') return Response.json({id, result:{protocolVersion:'2025-06-18'}}, {headers:{'Mcp-Session-Id':'fixture-id'}});
    assert.equal(headers.get('mcp-session-id'), 'fixture-id');
    assert.equal(headers.get('mcp-protocol-version'), '2025-06-18');
    if (method === 'notifications/initialized') return new Response(null, {status:202});
    assert.equal(stage, 'get_credit_balance');
    const payload = {id, result:{structuredContent:{package_balance:42}}};
    return new Response('data: ' + JSON.stringify(payload) + '\n\n', {headers:{'Content-Type':'text/event-stream'}});
}
const workerCode = await readFile(new URL('../worker/cors-proxy.js', import.meta.url), 'utf8');
const worker = vm.runInNewContext(workerCode.replace('export default ', 'globalThis.worker = '), {fetch:upstream, URL, Headers, Response});
const server = localServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const title = origin + '/start-screen-noST.html';
const html = await readFile(new URL('../start-screen-noST.html',import.meta.url));
let browser;
try {
    browser = await launchBrowser();
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.setRequestInterception(true);
    page.on('request', async req => {
        const url = new URL(req.url());
        if (req.url() === title) return req.respond({contentType:'text/html; charset=utf-8',body:html});
        if (url.origin === origin) return req.continue();
        if (url.origin !== host || url.searchParams.get('target') !== target) {
            if (req.method() === 'POST') unexpected.push(url.origin);
            return req.abort();
        }
        if (req.method() === 'OPTIONS') preflights++;
        const response = await worker.fetch(new Request(url, {method:req.method(),headers:req.headers(),body:req.postData()}));
        await req.respond({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
    });
    await page.goto(title);
    await page.evaluate(() => { window.fishAuth = {connected:()=>true, token:async()=>'fixture'}; });
    await page.locator('[data-action="apiconfig"]').click();
    await page.waitForSelector('#speech-config-form [name=channel]');
    const channel = () => page.select('#speech-config-form [name=channel]', 'mcp');
    const query = async () => {
        await page.$eval('#speech-mcp [data-action=balance]', el=>el.click());
        await page.waitForFunction(()=>!document.querySelector('#speech-mcp [data-action=balance]').disabled);
        return page.$eval('#speech-mcp [data-account]',el=>el.textContent);
    };
    await channel();
    assert.match(await query(), /初始化失败（Fish 上游 HTTP 403）$/);
    deny = 'get_credit_balance';
    assert.match(await query(), /查询积分失败（Fish 上游 HTTP 403）$/);
    assert.deepEqual(calls,['initialize','initialize','notifications/initialized','get_credit_balance']);
    for (const enabled of [false,true]) {
        await page.evaluate(enabled=>apiService.updateConfig({corsProxyEnabled:enabled,corsProxyUrl:'https://custom.invalid/'}),enabled);
        await channel();
        assert.match(await query(),/允许本标签页/);
        assert.equal(calls.length,4);
    }
    deny = '';
    await page.waitForSelector('[data-mcp-relay]',{visible:true});
    await page.$eval('[data-mcp-relay]',el=>el.click());
    assert.match(await query(),/剩余 42 积分/);
    assert.equal(await page.evaluate(()=>apiService.getConfig().corsProxyUrl),'https://custom.invalid/');
    assert.deepEqual(calls.slice(4),['initialize','notifications/initialized','get_credit_balance']);
    assert.ok(preflights>0);
    assert.deepEqual(unexpected,[]);
    console.log('PASS hosted MCP: CORS, scoped consent, handshake, 403 stage, manual recovery and SSE balance');
} finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
}
