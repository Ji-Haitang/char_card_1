import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
const lines=Array.from({length:35},(_,i)=>`「长测${i+1}。」【${i%2?'M':'D'}；自然】|山门|12:00|萧白瑚:平静|none`);
for(const mode of ['slow','mixed','random']) await withPublicRound(lines,async p=>{
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.evaluate(async mode=>{
    await speechService.saveConfig({provider:{kind:'fish-drama3',model:'s3-pro-free',sceneD3:false,concurrency:8}});
    const origin=window.fetch,save=autoSave,t=performance.now(),ms=()=>Math.round(performance.now()-t);
    window.log={mode,calls:[],active:0,peak:0,progress:[],bgm:[]};
    const player=document.querySelector('#bgm-player');
    bgmManager.init(player);bgmManager.stop();gameData.bgmName='';bgmManager.setEnabled(true);
    player.addEventListener('playing',()=>log.bgm.push(ms()));
    window.autoSave=async(...args)=>{await save(...args);log.saved=ms()};
    addEventListener('speech-background-change',e=>{const {phase,done}=e.detail;log.progress.push([phase,done,ms()]);log.phase=phase});
    window.fetch=async(url,o)=>{
        if(new URL(url,location.href).searchParams.get('target')!=='https://api.fish.audio/v1/tts')return origin(url,o);
        const n=Number(JSON.parse(o.body).text.match(/长测(\d+)/)[1]);
        const call={n,model:new Headers(o.headers).get('model'),start:ms()};log.calls.push(call);log.peak=Math.max(log.peak,++log.active);
        const delay=mode==='slow'?15000+n*100:mode==='random'?50+(n*173)%499:n<6?50:400+n*10;
        await new Promise(r=>setTimeout(r,delay));log.active--;call.end=ms();
        if(mode==='mixed'){
            if(n===7){call.status='timeout';throw new DOMException('fixture timeout','TimeoutError')}
            if(n===8){call.status='corrupt';return new Response('invalid',{headers:{'content-type':'audio/mpeg'}})}
            if([6,9,10].includes(n)){call.status=({6:403,9:429,10:404})[n];return new Response(n===10?'reference not found':'',{status:call.status})}
        }
        call.status=200;return origin(url,o);
    };
    window.note=()=>ms();
 },mode);
 await p.click('#stage-input');await p.click('#free-action-send-btn');
 try{
    await p.waitForFunction(()=>storageService.loadUIConversation().at(-1)?.roundSpeech&&!pipeline.isBusy()&&inputEnable===1&&log.calls.length>=8,{timeout:7000});
    await p.evaluate(()=>log.unlockObserved=note());
    if(mode==='slow'){
        for(let i=0;i<12;i++)await p.click('.stage-line button:'+(i<6?'last':'first')+'-child');
        await p.click('#stage-full');await p.waitForFunction(()=>isStoryExpanded);
        await p.click('#stage-full');await p.waitForFunction(()=>!isStoryExpanded);
        await p.evaluate(async()=>{log.slot=await storageService.createSave('slow');log.manual=note();log.bgmPathMatches=!!gameData.bgmName&&gameData.bgmName===bgmManager.getPlayingPath()});
        await p.click('#speech-background [data-action="stop"]');
        await p.waitForFunction(()=>log.phase==='stopped'&&log.active===0,{timeout:21000});
        await p.waitForFunction(async()=>{const m=storageService.loadUIConversation().at(-1);return (await speechStore.getTurn('main',m.roundSpeech.audioTurnId))?.availableClips?.length===8});
        await p.evaluate(()=>{const m=storageService.loadUIConversation().at(-1);loadSaveSlot(log.slot);log.reload=storageService.loadUIConversation().at(-1).id===m.id;delete log.slot});
    }else await p.waitForFunction(()=>['failed','complete'].includes(log.phase)&&log.active===0,{timeout:12000});
    const result=await p.evaluate(async()=>{const m=storageService.loadUIConversation().at(-1);return {...log,cached:(await speechRound.replay(m,m.presentationPlan,null))?.units.map(u=>u.text)}});
    console.log(JSON.stringify(result));
    assert.deepEqual(errors,[]);assert.equal(result.peak,8);assert.ok(result.calls.every(c=>c.model==='s3-pro-free'));
    assert.equal(new Set(result.calls.map(c=>c.n)).size,result.calls.length);
    if(mode==='slow'){
        assert.ok(result.reload);assert.equal(result.calls.length,8);assert.equal(result.cached.length,8);
        assert.ok(Math.max(result.saved,result.unlockObserved,result.manual)<Math.min(...result.calls.map(c=>c.end)));
    }else if(mode==='mixed'){
        assert.equal(result.phase,'failed');for(let i=1;i<=5;i++)assert.ok(result.cached.includes(`「长测${i}。」`));
    }else{
        assert.equal(result.phase,'complete');assert.equal(result.calls.length,35);assert.equal(result.cached.length,35);
        assert.ok(result.progress.every((e,i,a)=>!i||e[1]>=a[i-1][1]));
    }
 }catch(e){console.log(await p.evaluate(()=>log));throw e}
});
