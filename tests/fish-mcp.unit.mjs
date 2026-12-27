import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../module/speech/fish-mcp.js', import.meta.url), 'utf8');
test('Android uses native transport and reads package_balance independently of API funds',async()=>{
    const methods=[];
    const Capacitor={isNativePlatform:()=>true,getPlatform:()=>'android',Plugins:{CapacitorHttp:{request:async opt=>{
        assert.equal(opt.disableRedirects,true);
        const {id,method,params}=opt.data;
        methods.push(method);
        if(method==='notifications/initialized') return {status:202,data:''};
        const result=method==='initialize'?{protocolVersion:'2025-06-18'}:method==='tools/list'?
            {tools:[{name:'text_to_speech',inputSchema:{properties:{text:{},voice_id:{}}}}]}:
            {structuredContent:{package_balance:0,package_extra_balance:0,api_credit_usd:'200'}};
        if(method==='tools/call') assert.equal(params.name,'get_credit_balance');
        return {status:200,data:{id,result}};
    }}}};
    const api=vm.runInNewContext(source+'\nfishMcp',{Capacitor,fishAuth:{token:async()=>'fixture'},Response,AbortController,setTimeout,clearTimeout,TextEncoder});
    assert.equal(await api.balance(),0);
    assert.deepEqual(methods,['initialize','notifications/initialized','tools/call']);
    await assert.rejects(api.synthesize(line),/不足/);
    assert.deepEqual(methods,['initialize','notifications/initialized','tools/call','tools/list','tools/call']);
});
test('native recovery uses exact history and anonymous CDN request, no paid call',async()=>{
    const calls=[];
    let download={status:200,data:'SUQz\nAw=='};
    const Capacitor={isNativePlatform:()=>true,getPlatform:()=>'android',Plugins:{CapacitorHttp:{request:async opt=>{
        if(opt.method==='GET') {
            assert.equal(opt.headers,undefined);
            assert.equal(opt.disableRedirects,true);
            assert.equal(opt.url,'https://platform.r2.fish.audio/test.mp3');
            return download;
        }
        const {id,method,params}=opt.data;
        if(method==='notifications/initialized')return {status:202};
        if(method==='tools/call')calls.push(params.name);
        const result=method==='initialize'?{protocolVersion:'2025-06-18'}:method==='tools/list'?
            {tools:[{name:'list_speech_history'},{name:'text_to_speech',inputSchema:{properties:{text:{},voice_id:{},model:{}}}}]}:
            {structuredContent:{speeches:[{status:'succeeded',audio_url:'https://platform.r2.fish.audio/test.mp3',model:line.model,voice_id:line.reference_id,text_preview:line.text,text_bytes:6}]}};
        return {status:200,data:{id,result}};
    }}}};
    const api=vm.runInNewContext(source+'\nfishMcp',{Capacitor,fishAuth:{token:async()=>'fixture'},Response,AbortController,setTimeout,clearTimeout,TextEncoder,Blob,URL,atob});
    assert.equal((await api.synthesize(line)).size,4);
    download={status:200,headers:{'CoNtEnt-TyPe':'text/html'},data:btoa('<html>private</html>')};
    await assert.rejects(api.synthesize(line),e=>e.code==='mcp' && !e.message.includes('private'));
    download={status:200,data:'!invalid!'};
    await assert.rejects(api.synthesize(line),e=>e.code==='mcp');
    assert.deepEqual(calls,['list_speech_history']);
});
const line = {text:'你好', reference_id:'test-voice', model:'drama-3'};
function client({amount = 12, audio = 'https://cdn.fish.audio/test.mp3', lost = false, task = false, throttle = '', cdn = null} = {}) {
    const calls = [];
    async function fetch(url, opts) {
        if (url !== 'https://api.fish.audio/mcp') {
            assert.equal(opts.headers, undefined);
            assert.equal(url, audio);
            if (cdn) return cdn();
            return new Response('ID3fixture', {headers:{'Content-Type':'audio/mpeg'}});
        }
        assert.equal(opts.headers.Authorization, 'Bearer fixture');
        const {id, method, params} = JSON.parse(opts.body);
        if (method === 'initialize') return Response.json({id,result:{protocolVersion:'2025-06-18'}}, {headers:{'mcp-session-id':'test'}});
        assert.equal(opts.headers['Mcp-Session-Id'],'test');
        if (method === 'notifications/initialized') return new Response(null,{status:202});
        if (method === 'tools/list') return Response.json({id,result:{tools:[{name:'text_to_speech',inputSchema:{properties:{text:{}, voice_id:{}, model:{}, allow_api_fallback:{}}}}]}});
        calls.push(params.name);
        if (params.name === throttle) return new Response(null,{status:429,headers:{'retry-after':'3'}});
        if (params.name === 'get_credit_balance') return Response.json({id,result:{content:[{type:'text',text:JSON.stringify({api_credit:999,package_credits:{remaining:amount}})}]}});
        if (params.name === 'text_to_speech') {
            assert.deepEqual(params.arguments,{text:line.text,voice_id:line.reference_id,model:line.model,allow_api_fallback:false});
            amount -= 6;
            if (lost) throw Error('do not leak');
            if (task) return Response.json({id,result:{structuredContent:{task_id:'t'}}});
        } else assert.deepEqual(params.arguments,{task_id:'t'});
        const msg = {id,result:{structuredContent:{audio_url:audio}}};
        return new Response(': keepalive\r\n\r\ndata: '+JSON.stringify(msg)+'\r\n\r\n',{headers:{'Content-Type':'text/event-stream'}});
    }
    const fishAuth = {token:async ()=>'fixture',connected:()=>true,logout:async()=>{}};
    const api = vm.runInNewContext(source+'\nfishMcp',{fishAuth,fetch,Blob,URL,TextEncoder,TextDecoder,AbortController,setTimeout,clearTimeout});
    return {api,calls};
}
test('stopQueued during credit check releases the reservation; stopping after POST keeps audio',async()=>{
    const {api,calls}=client();
    assert.equal(await api.synthesize({...line,stopQueued:()=>calls.includes('get_credit_balance')}),null);
    assert.deepEqual(calls,['get_credit_balance']);
    assert.equal((await api.synthesize({...line,stopQueued:()=>calls.includes('text_to_speech')})).type,'audio/mpeg');
    assert.deepEqual(calls,['get_credit_balance','get_credit_balance','text_to_speech']);
});
test('identical concurrent lines only charge once; distinct lines share the credit reservation',async()=>{
    const {api,calls} = client();
    const [a,duplicate,b] = await Promise.allSettled([api.synthesize(line),api.synthesize(line),api.synthesize({...line,text:'再见'})]);
    assert.equal(duplicate.value,a.value);
    assert.equal(a.value.type,'audio/mpeg');
    assert.match(b.reason.message,/不足/);
    assert.deepEqual(calls,['get_credit_balance','text_to_speech','get_credit_balance']);
});
test('eight independent POSTs overlap, sharing one handshake, history and credit snapshot',async()=>{
    const attempts=[];
    let inFlight=0, peak=0;
    const fetch=async (url,options)=>{
        if(!options.body)return new Response('ID3audio');
        const {method,id,params}=JSON.parse(options.body);
        attempts.push(params.name||method);
        const reply=result=>Response.json({id,result});
        if(method==='initialize')return reply({protocolVersion:'2025-06-18'});
        if(method==='notifications/initialized')return new Response(null,{status:202});
        if(method==='tools/list')return reply({tools:[{name:'list_speech_history'},{name:'text_to_speech',inputSchema:{properties:{text:{},voice_id:{},model:{}}}}]});
        if(params.name==='list_speech_history')return reply({structuredContent:{speeches:[]}});
        if(params.name==='get_credit_balance')return reply({structuredContent:{package_balance:1000}});
        peak=Math.max(peak,++inFlight);
        await new Promise(resolve=>setImmediate(resolve));
        inFlight--;
        return reply({structuredContent:{audio_url:`https://cdn.fish.audio/${id}.mp3`}});
    };
    const api=vm.runInNewContext(source+'\nfishMcp',{fishAuth:{token:async()=>'fixture'},fetch,Blob,URL,TextEncoder,AbortController,setTimeout,clearTimeout});
    await Promise.all(Array.from({length:8},(_,i)=>api.synthesize({...line,text:'测试'+i})));
    assert.equal(peak,8);
    for(const method of ['initialize','list_speech_history','get_credit_balance'])assert.equal(attempts.filter(x=>x===method).length,1);
});
test('missing package balance does not substitute API dollars',async()=>{
    const {api,calls} = client({amount:null});
    await assert.rejects(api.synthesize(line),/未识别/);
    assert.deepEqual(calls,['get_credit_balance']);
});
test('no retries or secret leaks after an ambiguous charge',async()=>{
    const {api,calls} = client({lost:true});
    await assert.rejects(api.synthesize(line),e=>e.message.includes('可能已扣费')&&!e.message.includes('leak'));
    assert.equal(calls.length,2);
    await assert.rejects(api.synthesize(line),/未重复合成/);
    assert.equal(calls.length,2);
});
test('only rejected POSTs and preflight 429 expose a retryable status',async()=>{
    for(const throttle of ['get_credit_balance','text_to_speech']){
        const {api}=client({throttle});
        await assert.rejects(api.synthesize(line),e=>e.code==='mcp'&&e.status===429&&e.retryAfterMs===3000);
    }
    const {api,calls}=client({task:true,throttle:'get_speech'});
    await assert.rejects(api.synthesize(line),e=>!e.status&&e.message.includes('可能已扣费'));
    assert.equal(calls.filter(x=>x==='text_to_speech').length,1);
});
test('download failure retries only the CDN and preserves the returned link',async()=>{
    let count=0;
    const {api,calls}=client({cdn:()=>{if(++count<3)throw new Error('offline');return new Response('ID3fixture')}});
    await assert.rejects(api.synthesize(line),/下载录音/);
    assert.equal(count,2);
    await api.synthesize(line);
    assert.equal(count,3);
    assert.equal(calls.filter(x=>x==='text_to_speech').length,1);
});
test('reject unrelated audio origins',async()=>{
    await assert.rejects(client({audio:'https://fish.audio.example.org/a'}).api.synthesize(line),/域名/);
});
test('logout cancels queued synthesis before any requests',async()=>{
    const {api,calls} = client();
    const pending = api.synthesize(line);
    await api.logout();
    await assert.rejects(pending,/取消/);
    assert.deepEqual(calls,[]);
});
test('provider reuses audio validation and never falls through to API even with saved key', async()=>{
    let sent, apiCalls = 0;
    const fishMcp = {connected:()=>true, synthesize:async input=>{
        sent=input;
        return new Blob([new Uint8Array([255,251,144,100,0,1,2,3,4,5,6,7])],{type:'audio/mpeg'});
    }};
    const provider = vm.runInNewContext(readFileSync(new URL('../module/speech/provider.js',import.meta.url),'utf8')+'\nspeechDrama3',
        {fishMcp,Blob,Response,TextEncoder,TextDecoder,Uint8Array,DataView,crypto:globalThis.crypto});
    const cfg = {kind:'fish-drama3',channel:'mcp',apiKey:'unused'};
    const req = {text:'测试',direction:'轻声',voice:{kind:cfg.kind,referenceId:'bf322df2096a46f18c579d0baa36f41d'}};
    const options = {fetch:()=>{ apiCalls++; }};
    const result = await provider.synthesize(cfg,req,options);
    assert.equal(result.blob.size,12);
    assert.equal(sent.reference_id,req.voice.referenceId);
    assert.match(sent.text,/轻声/);
    assert.ok(!JSON.stringify(sent).includes('unused'));
    fishMcp.connected=()=>false;
    await assert.rejects(provider.synthesize(cfg,req,options));
    assert.equal(apiCalls,0);
});
test('poll delayed job without resubmitting speech',async()=>{
    const {api,calls} = client({task:true});
    assert.equal(await (await api.synthesize(line)).text(),'ID3fixture');
    assert.deepEqual(calls,['get_credit_balance','text_to_speech','get_speech']);
});

function recordingProvider(fishMcp) {
    const provider = vm.runInNewContext(readFileSync(new URL('../module/speech/provider.js',import.meta.url),'utf8')+'\nspeechDrama3',
        {fishMcp,Blob,Response,TextEncoder,TextDecoder,Uint8Array,DataView,crypto:globalThis.crypto});
    return () => provider.synthesize({kind:'fish-drama3',channel:'mcp'},
        {text:'测试',voice:{kind:'fish-drama3',referenceId:'bf322df2096a46f18c579d0baa36f41d'}});
}
test('MCP uses bytes despite stale MPEG headers, including bounded padding and stacked tags',async()=>{
    const tag = Buffer.from([73,68,51,4,0,0,0,0,0,0]);
    const frame = Buffer.from([255,251,144,100]);
    for (const [mime,bytes] of [
        ['audio/wav',Buffer.concat([Buffer.from('RIFF0000WAVE'),Buffer.alloc(40)])],
        ['audio/ogg',Buffer.concat([Buffer.from('OggS'),Buffer.alloc(24),Buffer.from('OpusHead')])],
        ['audio/flac',Buffer.concat([Buffer.from('fLaC'),Buffer.alloc(40)])],
        ['audio/mp4',Buffer.from('\0\0\0\x18ftypM4A     ')],
        ['audio/webm',Buffer.from('1a45dfa34282847765626d','hex')],
        ['audio/aac',Buffer.from('fff15080011ffc00','hex')],
        ['audio/mpeg',Buffer.concat([tag,tag,Buffer.alloc(4096),frame])]
    ]) {
        const run = recordingProvider({connected:()=>true,synthesize:async()=>new Blob([bytes],{type:'audio/mpeg'})});
        const {blob} = await run();
        assert.equal(blob.type,mime);
        assert.deepEqual(Buffer.from(await blob.arrayBuffer()),bytes);
    }
    for (const bytes of [tag,Buffer.concat([Buffer.alloc(4097),frame]),Buffer.concat([tag,tag,tag,tag,tag,frame]),Buffer.from('<html>secret</html>')]) {
        const run = recordingProvider({connected:()=>true,synthesize:async()=>new Blob([bytes],{type:'audio/wav'})});
        await assert.rejects(run(),e=>e.code==='content_type' && !e.message.includes('secret'));
    }
});
test('MCP Web download rejects HTTP 200 error pages without charging twice',async()=>{
    const {api,calls}=client({cdn:()=>new Response('<html>private</html>',{headers:{'content-type':'text/html; charset=utf-8'}})});
    await assert.rejects(api.synthesize(line),/网页或错误信息/);
    assert.equal(calls.filter(c=>c==='text_to_speech').length,1);
});
