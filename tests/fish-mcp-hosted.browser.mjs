// Chromium loads the unmodified title page; serve the real Worker locally with a fake Fish account.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {localServer} from '../fish-web-local.mjs';
import {launchBrowser} from '../scene3d/scripts/test-support.mjs';

const host = 'https://jxz-cors-proxy.nicholaswuai.workers.dev';
const target = 'https://api.fish.audio/mcp';
const calls = [], unexpected = [], downloads = [];
const mp3 = await readFile(new URL('./scene3d/fixtures/audio/silence.mp3',import.meta.url));
// 100 ms silent PCM, deliberately served as MPEG like an older relay.
const wav = Buffer.alloc(1644);
wav.write('RIFF'); wav.write('WAVEfmt ',8); wav.write('data',36);
for (const [offset,value] of [[4,1636],[16,16],[24,8000],[28,16000],[40,1600]]) wav.writeUInt32LE(value,offset);
for (const [offset,value] of [[20,1],[22,1],[32,2],[34,16]]) wav.writeUInt16LE(value,offset);
let sendWav = false;
const recording = i => `https://platform.r2.fish.audio/${i}.mp3?fixture=private`;
let deny = 'initialize', preflights = 0, credits = 42;
async function upstream(url, {headers, body, method:verb, redirect}) {
    if (verb === 'GET') {
        assert.equal(headers,undefined);
        assert.equal(redirect,'manual');
        assert.equal(body,undefined);
        downloads.push(url);
        if (url === recording(35) && downloads.filter(x=>x===url).length <= 2) return new Response(null,{status:503});
        const bytes = sendWav ? wav : mp3;
        sendWav = false;
        return new Response(bytes,{headers:{'content-type':'audio/mpeg'}});
    }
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
    if (method === 'tools/list') return Response.json({id,result:{tools:[
        {name:'list_speech_history',inputSchema:{properties:{limit:{maximum:50}}}},
        {name:'text_to_speech',inputSchema:{properties:{text:{},voice_id:{},model:{}}}}
    ]}});
    if (stage === 'list_speech_history') {
        assert.equal(params.arguments.limit,50);
        const speeches = Array.from({length:35},(_,i)=>({status:'succeeded', voice_id:'fixture-voice', model:'s3-pro',
            text_preview:`line ${i}`,text_bytes:`line ${i}`.length,audio_url:recording(i)}));
        return Response.json({id,result:{structuredContent:{speeches}}});
    }
    if (stage === 'text_to_speech') return Response.json({id,result:{structuredContent:{audio_url:recording(34 + calls.filter(x=>x===stage).length)}}});
    assert.equal(stage, 'get_credit_balance');
    const payload = {id, result:{structuredContent:{package_balance:credits}}};
    return new Response('data: ' + JSON.stringify(payload) + '\n\n', {headers:{'Content-Type':'text/event-stream'}});
}
const workerCode = await readFile(new URL('../worker/cors-proxy.js', import.meta.url), 'utf8');
const worker = vm.runInNewContext(workerCode.replace('export default ', 'globalThis.worker = '), {fetch:upstream, URL, Headers, Response, TextDecoder, ReadableStream});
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
        if (url.origin === origin && url.pathname === '/index.html') {
            return req.respond({contentType:'text/html; charset=utf-8',body:await readFile(new URL('../index.html',import.meta.url))});
        }
        if (url.origin === origin && url.pathname === '/module/speech/fish-auth.js') {
            return req.respond({contentType:'text/javascript',body:'var fishAuth={connected:()=>true,token:async()=>"fixture",billingAccepted:()=>true}'});
        }
        if (url.origin === origin) return req.continue();
        const audio = url.origin === host && url.pathname === '/_fish/audio';
        if (!audio && (url.origin !== host || url.searchParams.get('target') !== target)) {
            if (req.method() === 'POST' || url.hostname.endsWith('fish.audio')) unexpected.push(url.origin);
            return req.abort();
        }
        if (audio) {
            assert.equal(url.search,'');
            for (const key of ['authorization','cookie','mcp-session-id']) assert.equal(req.headers()[key],undefined);
        }
        if (req.method() === 'OPTIONS') preflights++;
        const response = await worker.fetch(new Request(url, {method:req.method(),headers:req.headers(),body:req.postData()}));
        await req.respond({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
    });
    await page.goto(title);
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
    const result = await page.evaluate(async()=>{
        const synth = i => fishMcp.synthesize({text:`line ${i}`,reference_id:'fixture-voice',model:'s3-pro'});
        const decoder = new OfflineAudioContext(1,1,24000);
        const decoded = [];
        for (let i=0;i<35;i+=4) {
            const batch = await Promise.all(Array.from({length:Math.min(4,35-i)},(_,j)=>synth(i+j)));
            for (const blob of batch) decoded.push((await decoder.decodeAudioData(await blob.arrayBuffer())).duration);
        }
        const failure = await synth(35).then(()=>'',e=>e.message);
        const retry = await synth(35);
        return {decoded,failure,bytes:retry.size};
    });
    assert.equal(result.decoded.length,35);
    assert.ok(result.decoded.every(t=>t>0));
    assert.match(result.failure,/下载录音.*HTTP 503/);
    assert.ok(!result.failure.includes('private'));
    assert.equal(result.bytes,mp3.length);
    assert.equal(calls.filter(x=>x==='text_to_speech').length,1);
    assert.equal(downloads.length,38);
    assert.equal(new Set(downloads.slice(0,35)).size,35);
    assert.equal(downloads.filter(x=>x===recording(35)).length,3);
    assert.ok(preflights>0);
    assert.deepEqual(unexpected,[]);
    console.log('PASS hosted MCP: CORS, consent, 403 recovery, SSE balance, 35 history MP3s decoded, one paid fixture submission despite retry');

    // Exercise the real opening scheduler as well as isolated MCP calls.
    credits = 100000;
    await page.evaluate(async()=>{
        const voices = Object.fromEntries(['B','C','D','G'].map(id=>[id,{kind:'fish-drama3',speakerId:'voice-'+id,version:'1'}]));
        await speechService.saveConfig({provider:{kind:'fish-drama3',channel:'mcp',model:'s3-pro',speed:1},voices});
        await speechRound.savePreferences({enabled:true,mode:'round'});
    });
    const creation={n:'林清风',d:'normal',t:{根骨:20,悟性:20,心性:20,魅力:20},bg:'A',inv:{},od:''};
    const count = downloads.length;
    sendWav = true;
    await page.goto(origin+'/index.html?intent=newGame&creation='+encodeURIComponent(JSON.stringify(creation)),{timeout:30000});
    await page.waitForFunction(()=>document.querySelector('#speech-background')?.dataset.phase==='complete',{timeout:30000});
    assert.equal(downloads.length-count,35);
    assert.equal(calls.filter(x=>x==='text_to_speech').length,36);
    await page.reload({waitUntil:'load'});
    await page.waitForFunction(()=>window.storageService?.loadUIConversation()?.length===1);
    const replay = await page.evaluate(async()=>{
        const [opening] = storageService.loadUIConversation();
        const binding = await speechRound.replay(opening,opening.presentationPlan,null);
        const decoder = new OfflineAudioContext(1,1,8000);
        return Promise.all(binding.units.map(async unit=>{
            const clip = await speechRound.clip(binding,unit);
            if (clip.type === 'audio/wav') {
                await speechService.validateAudio(clip);
                const decoded = await decoder.decodeAudioData(await clip.arrayBuffer());
                if (decoded.length !== 800) throw Error('Unexpected decoded WAV length');
            }
            return [clip.type,clip.size];
        }));
    });
    assert.equal(replay.length,35);
    assert.equal(replay.filter(([type,n])=>type==='audio/wav' && n===wav.length).length,1);
    assert.equal(replay.filter(([type,n])=>type==='audio/mpeg' && n===mp3.length).length,34);
    assert.equal(downloads.length-count,35);
    assert.equal(calls.filter(x=>x==='text_to_speech').length,36);
    assert.deepEqual(unexpected,[]);
    console.log('PASS opening MCP: 34 MP3 + 1 mislabeled WAV restored and WAV decoded, 0 extra submissions on reload');
} finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
}
