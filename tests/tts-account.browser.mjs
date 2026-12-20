// Offline: real Fish OAuth client and MCP implementation, fake popup and all transports.
import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
import {openAiConfig,clickVisibleControl} from './speech-settings-actions.mjs';
await withPublicRound([],async p=>{
 const init=async()=>p.evaluate(async()=>{
    await fishAuth.ready;
    window.trace={posts:[],balance:0,refresh:0,downloads:0,sessions:0};
    let who='A';
    window.open=()=>({close(){},location:{replace(url){
        const state=new URL(url).searchParams.get('state');
        const ch=new BroadcastChannel(state);
        ch.postMessage({url:location.origin+location.pathname+'?state='+state+'&code='+who});ch.close();
    }}});
    window.signIn=async user=>{who=user;await fishMcp.login()};
    const relay='https://jxz-cors-proxy.nicholaswuai.workers.dev';
    apiService.updateConfig({corsProxyEnabled:true,corsProxyUrl:relay+'/'});
    const original=window.fetch;
    window.fetch=async(url,o)=>{
        const u=new URL(url,location.href);
        if(u.origin===location.origin)return original(url,o);
        if(u.origin===relay && u.pathname==='/_fish/audio'){
            const cdn=new URL(JSON.parse(o.body).url);
            if(cdn.origin!=='https://cdn.fish.audio'||o.method!=='POST'||o.credentials!=='omit'||
               Object.keys(o.headers).join()!=='Content-Type')throw Error('unexpected recording request');
            trace.downloads++;return new Response(cdn.pathname.slice(1));
        }
        if(u.origin===relay){
            if(u.pathname!=='/'||u.searchParams.get('target')!=='https://api.fish.audio/mcp')throw Error('unexpected relay target');
        }else if(u.origin!=='https://api.fish.audio'||!u.pathname.startsWith('/oauth/'))throw Error('fixture boundary');
        if(u.pathname==='/oauth/register')return Response.json({client_id:'local'});
        if(u.pathname==='/oauth/revoke')return new Response(null,{status:204});
        if(u.pathname==='/oauth/token'){
            const f=new URLSearchParams(o.body),user=f.get('code')||f.get('refresh_token');
            if(!f.get('code')){trace.refresh++;if(window.expire)return Response.json({error:'invalid_grant'},{status:400})}
            return Response.json({token_type:'Bearer',access_token:user,refresh_token:user,expires_in:3600});
        }
        if(u.origin!==relay)throw Error('unexpected route');
        const user=o.headers.Authorization.split(' ')[1];
        if(!['A','B'].includes(user))throw Error('bad fake user');
        const {id,method,params}=JSON.parse(o.body);
        if(method==='notifications/initialized')return new Response(null,{status:202});
        let result;
        if(method==='initialize'){trace.sessions++;result={protocolVersion:'2025-06-18'}}
        else if(method==='tools/list')result={tools:[{name:'text_to_speech',inputSchema:{properties:{text:{},model:{},voice_id:{},allow_api_fallback:{},allow_api_credits:{}}}}]};
        else if(params.name==='get_credit_balance'){
            trace.balance++;result={structuredContent:{package_balance:window.credits??1000,api_balance:999999}};
        }else if(params.name==='text_to_speech'){
            const args=params.arguments;
            trace.posts.push({account:user,fallback:args.allow_api_fallback,credits:args.allow_api_credits});
            if(window.ambiguous)throw Error('mock interrupted');
            result={structuredContent:{audio_url:'https://cdn.fish.audio/'+user}};
        }else throw Error('unexpected tool');
        return Response.json({id,result});
    };
    window.say=async(text='同一句')=>{
        try{return await (await fishMcp.synthesize({text,reference_id:'public',model:'s3-pro-free'})).text()}
        catch(e){return e.message}
    };
 });
 const click=s=>clickVisibleControl(p,s),box='#speech-mcp [name=acceptMcp]',save='#speech-config-form button[type=submit]';
 const checked=()=>p.$eval(box,x=>x.checked);
 const consent=async()=>{
    if(!await checked())await click(box);
    await p.evaluate(()=>document.querySelector('#speech-status').textContent='');
    await click(save);await p.waitForFunction(()=>document.querySelector('#speech-status').textContent.includes('已保存'),{timeout:4000});
 };
 const read=async name=>console.log(name,await p.evaluate(()=>JSON.stringify(trace)));
 await init();await p.evaluate(()=>signIn('A'));await openAiConfig(p);
 await p.select('#speech-config-form [name=channel]','mcp');await consent();
 assert.deepEqual(await p.evaluate(()=>Promise.all([say(),say(),say()])),['A','A','A']);
 assert.equal(await p.evaluate(()=>trace.posts.length),1);await read('A authorized');
 await p.evaluate(async()=>{await fishMcp.logout();await signIn('B')});
 const result=await p.evaluate(async()=>({checked:document.querySelector('[name=acceptMcp]').checked,balance:await fishMcp.balance(),say:await say(),calls:trace.posts.length}));
 console.log('B without consent',result);await read('switch');
 assert.equal(result.checked,false);assert.equal(result.balance,1000);assert.equal(result.calls,1);assert.match(result.say,/确认/);
 await p.reload({waitUntil:'domcontentloaded'});await init();await openAiConfig(p);
 assert.equal(await checked(),false);assert.match(await p.evaluate(()=>say()),/确认/);assert.equal(await p.evaluate(()=>trace.posts.length),0);
 await click(save);await p.waitForFunction(()=>document.querySelector('#speech-status').textContent.includes('确认网页积分'));
 assert.match(await p.evaluate(()=>say('拒绝后')),/确认/);
 assert.equal(await p.evaluate(()=>trace.posts.length),0);
 await consent();assert.equal(await p.evaluate(()=>say()),'B');await read('B authorized');
 await p.reload({waitUntil:'domcontentloaded'});await init();await openAiConfig(p);
 assert.equal(await checked(),true);
 assert.equal(await p.evaluate(async()=>{await fishAuth.token(true);return say('新句')}),'B');
 assert.equal(await p.evaluate(()=>trace.refresh),1);
 assert.match(await p.evaluate(async()=>{window.credits=1;return say('无余额')}),/不足/);
 assert.equal(await p.evaluate(()=>trace.posts.length),1);
 assert.match(await p.evaluate(async()=>{window.credits=1000;window.ambiguous=true;return say('未知')}),/可能已扣费/);
 assert.match(await p.evaluate(()=>say('未知')),/未重复合成/);
 assert.equal(await p.evaluate(()=>trace.posts.length),2);
 assert.ok(await p.evaluate(()=>trace.posts.every(x=>!x.fallback&&!x.credits)));
 await p.evaluate(async()=>{window.expire=true;await fishAuth.token(true).catch(()=>{})});
 assert.equal(await p.evaluate(()=>fishMcp.connected()),false);assert.equal(await checked(),false);
 assert.notEqual(await p.evaluate(()=>say('新句')),'B');assert.equal(await p.evaluate(()=>trace.posts.length),2);await read('refresh, balance, unknown, expired');
 await p.evaluate(async()=>{window.ambiguous=false;await signIn('A')});assert.match(await p.evaluate(()=>say()),/确认/);
 await consent();assert.equal(await p.evaluate(()=>say()),'A');
 await p.evaluate(()=>signIn('B'));assert.equal(await checked(),false);assert.match(await p.evaluate(()=>say()),/确认/);
 await read('direct relogin');
 const stale=await p.evaluate(async()=>{
    const clicked=fishAuth.billingConfirmation();
    await signIn('A');
    try {await clicked();return 'unexpected success'}catch(e){return e.message}
 });
 assert.match(stale,/授权已变更/);assert.match(await p.evaluate(()=>say()),/确认/);
 assert.equal(await p.evaluate(()=>trace.posts.length),3);console.log('stale confirmation rejected');
});
