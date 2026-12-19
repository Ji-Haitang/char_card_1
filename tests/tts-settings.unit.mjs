import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {harness,audioResponse} from './media-speech-fixture.mjs';
const free='s3-pro-free';
for(const [route,scene,status] of [[false,true,429],[false,false,500],[true,false,200],[true,true,200]]){
    test(`Free route=${route} scene=${scene} first=${status}`,async()=>{
        const h=harness();await h.configure(true);
        const plan=await h.plan();plan.nsfwScene=scene;
        const service=h.get('speechService');
        const settings=await service.getConfig('main');
        Object.assign(settings.provider,{model:free,sceneD3:route,concurrency:1});
        const t=Date.now();
        h.state.fetchHandler=async (_,options)=>{
            const code=h.requests.length===1?status:200;
            console.log(Date.now()-t,new Headers(options.headers).get('model'),JSON.parse(options.body).text,code);
            return code===200?audioResponse():new Response(null,{status:code});
        };
        const job=service.prepare(h.turnFor(plan),plan,{partialRound:true,settings});
        if(status===500) await assert.rejects(job,/500/); else await job;
        assert.equal(h.requests.length,status===429?3:status===500?1:2);
        for(const {options,body} of h.requests){
            const model=new Headers(options.headers).get('model');
            assert.equal(model,route&&scene?'drama-3':free);
            const [,direction,text]=body.text.match(/^\[([^\]]+)\] (.+)$/);
            const price=h.get('speechDrama3').estimate(text,direction,Date.now(),model);
            assert.equal(price.billableBytes,Buffer.byteLength(body.text));
            assert.equal(price.usdPerMillionBytes===0,model===free);
        }
    });
}
for(const support of ['all','other','none'])test('MCP '+support,async()=>{
    const calls=[];
    const fetch=async (url,options)=>{
        if(url==='https://cdn.fish.audio/mock.mp3')return audioResponse();
        const {method,id,params}=JSON.parse(options.body);
        if(method==='notifications/initialized')return new Response(null,{status:202});
        const properties={text:{},voice_id:{},allow_api_fallback:{}};
        if(support!=='none')properties.model=support==='all'?{}:{enum:['drama-3']};
        if(params?.name==='text_to_speech')calls.push(params.arguments);
        const result=method==='initialize'?{protocolVersion:'2025-06-18'}:method==='tools/list'?
            {tools:[{name:'text_to_speech',inputSchema:{properties}}]}:
            {structuredContent:params.name==='get_credit_balance'?{package_balance:999}:{audio_url:'https://cdn.fish.audio/mock.mp3'}};
        return Response.json({id,result});
    };
    const source=readFileSync(new URL('../module/speech/fish-mcp.js',import.meta.url),'utf8');
    const client=vm.runInNewContext(source+'\nfishMcp',{fetch,fishAuth:{token:async()=>'fixture'},Blob,URL,TextEncoder,TextDecoder,AbortController,setTimeout,clearTimeout});
    for(const model of [free,free,'drama-3'])await client.synthesize({model,text:'公开',reference_id:'fixture'});
    console.log(support,calls);assert.equal(calls.length,2);
    assert.deepEqual(calls.map(x=>x.model),[support==='all'?free:undefined,support==='none'?undefined:'drama-3']);
    assert.ok(calls.every(x=>x.allow_api_fallback===false));
});
