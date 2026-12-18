import test from 'node:test';
import assert from 'node:assert/strict';
import {harness, audioResponse, deferred, mp3} from './media-speech-fixture.mjs';

async function fixture() {
    const h=harness();
    await h.configure(true);
    const service=h.get('speechService');
    const plan=await h.plan([h.raw(),h.raw()].join('\n'));
    const run=(id,options={})=>service.prepare(h.turnFor(plan,id),plan,{background:true,partialRound:true,concurrency:2,...options});
    return {h,service,plan,run};
}

test('后台不占 busy；前台 prepare 和 stop 不打断旧轮在途落盘，软停后补配只补空缺',async()=>{
    const {h,service,run}=await fixture();
    const entered=deferred(),finish=deferred();let stopped=false;
    h.state.fetchHandler=async()=>{
        if(h.requests.length===2)entered.resolve();
        await finish.promise;
        return audioResponse();
    };
    const old=run('old',{stopQueued:()=>stopped});
    await entered.promise;
    assert.equal(service.isBusy(),false);
    const manual=deferred();
    h.state.fetchHandler=async()=>{manual.resolve();await finish.promise;return audioResponse()};
    const fg=run('fg',{background:false,manual:true,concurrency:1});
    await manual.promise;
    assert.equal(service.isBusy(),true);
    stopped=true;
    service.stop();
    finish.resolve();
    await assert.rejects(fg,/取消|停止/);
    const completed=await old;
    assert.equal(completed.stopped,true);
    assert.equal(completed.clips.length,2);
    assert.equal(h.clips.size,2);
    assert.equal(h.requests.length,3);
    const settings=await service.getConfig();
    settings.provider.speed=1.1;
    const ready=[];
    const repaired=await run('old',{manual:true,skipCached:true,settings,onClipReady:id=>ready.push(id)});
    assert.equal(repaired.clips.length,4);
    assert.equal(ready.length,4);
    assert.equal(h.requests.length,5);
    assert.equal(h.clips.size,4);
});

test('手动补配遇到错误的缓存身份时不覆盖或重复收费',async()=>{
    const {h,run}=await fixture();
    await run('old');
    h.clips.values().next().value.speakerId='wrong';
    await assert.rejects(run('old',{manual:true,skipCached:true}),/身份或音频异常/);
    assert.equal(h.requests.length,4);
});

test('后台轮次不叠加并发；软停在读缓存期间生效，未派发请求为零',async()=>{
    const {h,run,plan}=await fixture();
    const blocked=h.pause('getClip',JSON.stringify(['main','one',plan.units[0].id+'/0']));
    let stopped=false;
    const one=run('one',{concurrency:1,stopQueued:()=>stopped});
    await blocked.entered;
    const two=run('two');
    await new Promise(r=>setImmediate(r));
    assert.equal(h.locks.length,1);
    assert.equal(h.requests.length,0);
    stopped=true;blocked.release();
    assert.equal((await one).stopped,true);
    assert.equal((await two).clips.length,4);
    assert.equal(h.requests.length,4);
});

test('硬停止使后台在途和排队任务失效，且不会毒化后续队列',async()=>{
    const {h,service,run}=await fixture();
    const entered=deferred(),finish=deferred();
    h.state.fetchHandler=async()=>{entered.resolve();await finish.promise;return audioResponse()};
    const one=run('one',{concurrency:1});
    await entered.promise;
    const two=run('two');
    service.stopBackground();finish.resolve();
    const results=await Promise.allSettled([one,two]);
    assert.ok(results.every(r=>r.status==='rejected'));
    assert.equal(h.clips.size,0);
    assert.equal(h.requests.length,1);
    assert.equal((await run('new')).clips.length,4);
});

test('后台失败没有弹窗，响应丢失不自动重发，保留已落盘片段',async()=>{
    const {h,run}=await fixture();
    let alerts=0;h.sandbox.showModal=h.sandbox.alert=()=>alerts++;
    h.state.fetchHandler=async()=>{if(h.requests.length>1)throw Error('connection lost');return audioResponse()};
    const result=await run('lost',{concurrency:1});
    assert.equal(result.clips.length,1);
    assert.equal(result.unavailable.length,1);
    assert.equal(h.requests.length,2);
    assert.equal(alerts,0);
});

test('软停打断 MCP 冷却，不重发被拒片段', {timeout:2000},async()=>{
    const {h,run,service}=await fixture();
    const settings=await service.getConfig();settings.provider.channel='mcp';
    const entered=deferred();let calls=0,stopped=false;
    h.sandbox.fishMcp={connected:()=>true,synthesize:async({stopQueued})=>{
        assert.equal(stopQueued(),false);
        if(++calls>1)return new Blob([mp3],{type:'audio/mpeg'});
        entered.resolve();throw Object.assign(Error('limited'),{code:'mcp',status:429,retryAfterMs:5000});
    }};
    const task=run('old',{settings,concurrency:1,stopQueued:()=>stopped});
    await entered.promise;
    await new Promise(r=>setTimeout(r,25));stopped=true;
    assert.equal((await task).stopped,true);
    assert.equal(calls,1);
});

test('API provider 在真实 fetch 边界检查软停',async()=>{
    const {h,service}=await fixture();
    const settings=await service.getConfig();
    const voice=await h.get('speechConfig').resolveVoice(settings.voices.A,'main');
    assert.equal(await h.get('speechDrama3').synthesize(settings.provider,{text:'测试',voice},{stopQueued:()=>true}),null);
    assert.equal(h.requests.length,0);
});
