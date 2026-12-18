import assert from 'node:assert/strict';
import {localServer} from '../fish-web-local.mjs';
import {launchBrowser} from '../scene3d/scripts/test-support.mjs';
const calls=[];
const server=localServer(async(url,{headers,body,redirect})=>{
    assert.equal(redirect,'error'); assert.ok(!headers.origin&&!headers.cookie);
    if(!body){assert.equal(url,'https://platform.r2.fish.audio/test.mp3'); assert.ok(!headers.authorization);calls.push('audio');return new Response('ID3test')}
    assert.equal(url,'https://api.fish.audio/mcp');assert.equal(headers.authorization,'Bearer fixture');
    const {id,method,params}=JSON.parse(body);calls.push(params.name||method);
    if(method==='initialize')return Response.json({id,result:{protocolVersion:'2025-06-18'}},{headers:{'mcp-session-id':'fixture-session'}});
    assert.equal(headers['mcp-session-id'],'fixture-session');
    if(method==='notifications/initialized')return new Response(null,{status:202});
    if(method==='tools/list')return Response.json({id,result:{tools:[{name:'text_to_speech',inputSchema:{properties:{text:{},voice_id:{},model:{}}}},{name:'list_speech_history'}]}});
    const structuredContent=params.name==='get_credit_balance'?{package_balance:42}:{speeches:[{status:'succeeded',text_preview:'hi',text_bytes:2,voice_id:'test',model:'s3-pro',audio_url:'https://platform.r2.fish.audio/test.mp3'}]};
    return new Response('event: message\ndata: '+JSON.stringify({id,result:{structuredContent}})+'\n\n',{headers:{'Content-Type':'text/event-stream'}});
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
    for(const [path,source,data] of [['mcp','https://example.org',{}],['audio',origin,{url:'https://example.org/'}],['mcp',origin,{jsonrpc:'2.0',method:'tools/call',params:{name:'unknown'}}]]){
        const r=await fetch(origin+'/_fish/'+path,{method:'POST',headers:{origin:source,'content-type':'application/json'},body:JSON.stringify(data)});assert.equal(r.status,403);
    }
    browser=await launchBrowser();const page=await browser.newPage();
    for(const entry of ['index.html','start-screen-noST.html']){
        await page.goto(origin+'/'+entry,{waitUntil:'domcontentloaded'});
        assert.ok(await page.$('meta[name=fish-local-relay]'));
    }
    page.on('request',r=>{if(r.url().includes('/_fish/'))console.log(r.method(),r.headers().origin)});
    const result=await page.evaluate(async()=>{window.fishAuth={token:async()=>'fixture',connected:()=>true};return [await fishMcp.balance(),await (await fishMcp.synthesize({text:'hi',reference_id:'test',model:'s3-pro'})).text()]});
    assert.deepEqual(result,[42,'ID3test']);assert.deepEqual(calls,['initialize','notifications/initialized','tools/list','get_credit_balance','list_speech_history','audio']);console.log('PASS browser relay and isolation');
}finally{await browser?.close();server.closeAllConnections();server.close()}
