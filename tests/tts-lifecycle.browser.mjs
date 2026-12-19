import {withPublicRound} from './voice-route-candidate.browser.mjs';
import {openAiConfig,clickVisibleControl} from './speech-settings-actions.mjs';
import assert from 'node:assert/strict';
const lines=Array.from({length:8},(_,i)=>`「存档测试${i+1}。」【D；自然】|山门|12:00|萧白瑚:平静|none`);
async function clear(p){
 await p.bringToFront();p.removeAllListeners('dialog');p.on('dialog',d=>d.accept());
 await openAiConfig(p);
 await clickVisibleControl(p,'#speech-clear');
 await p.waitForFunction(()=>document.querySelector('#speech-status')?.textContent.includes('本机语音已清除'),{timeout:5000});
}
async function second(p,id){
 const other=await p.browserContext().newPage();
 await other.setViewport({width:1280,height:720});await other.setRequestInterception(true);
 other.on('request',r=>{const u=new URL(r.url());if(u.origin===new URL(p.url()).origin||['data:','blob:'].includes(u.protocol))r.continue();else r.abort()});
 other.on('dialog',d=>d.dismiss());
 const url=new URL(p.url());url.searchParams.set('saveId',id);
 await other.goto(url.href,{waitUntil:'load'});
 await other.waitForFunction(()=>typeof storageService!=='undefined'&&storageService.loadUIConversation().at(-1)?.roundSpeech&&speechRound.pendingState().ready,{timeout:10000});
 await other.evaluate(()=>{closeModal();window.calls=0;const orig=window.fetch;window.fetch=async(u,o)=>{if(new URL(u,location.href).origin===location.origin)return orig(u,o);calls++;throw Error('unexpected request')};window.phases=[];addEventListener('speech-background-change',e=>phases.push([e.detail.phase,e.detail.message]));});
 return other;
}
for(const mode of process.argv.length>2?process.argv.slice(2):['export','legacy','local','lock','remote','free','off'])await withPublicRound(lines,async(p,send)=>{
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.evaluate(async mode=>{
   await speechService.saveConfig({provider:{kind:'fish-drama3',apiKey:'canary-speech-test-only',concurrency:4,model:mode==='free'?'s3-pro':'s3-pro-free',sceneD3:false}});
   apiService.updateConfig({apiKey:'canary-main-test-only'});
   const f=window.fetch;window.gates=[];window.calls=0;window.finished=0;window.phases=[];
   addEventListener('speech-background-change',e=>phases.push(e.detail.phase));
   window.fetch=async(u,o)=>{
    if(new URL(u,location.href).searchParams.get('target')!=='https://api.fish.audio/v1/tts')return f(u,o);
    calls++;
    if(!['export','legacy'].includes(mode)&&calls<=4)await new Promise(r=>gates.push(r));
    const res=await f(u,o);finished++;return res;
   };
   window.stats=async()=>({calls,finished,phases,cache:(await speechStore.listTurns('main')).map(t=>t.availableClips.length)});
 },mode);
 try{
 if(mode==='export'||mode==='legacy'){
   await send();
   const result=await p.evaluate(async mode=>{
     const m=storageService.loadUIConversation().at(-1),id=m.roundSpeech.audioTurnId;
     const check=[];
     for(const vectors of [false,true]){
       const raw=storageService.exportSaveToJson('公开导出',vectors);
       if(/canary-|apiKey|access_token|refresh_token|authorization|blob:http|Bearer /i.test(raw))throw Error('sensitive field found');
       const data=await storageService.importSaveFromJson(new File([raw],'save.json',{type:'application/json'}));
       if(mode==='legacy')for(const item of data.uiConversation){delete item.roundSpeech;delete item.presentationPlan}
       const slot=await storageService.importSavePayload(data);loadSaveSlot(slot);closeModal();
       const next=storageService.loadUIConversation().at(-1);
       if(next.id!==m.id||next.content!==m.content)throw Error('story mismatch');
       const binding=await speechRound.replay(next,next.presentationPlan,null);
       if(mode==='export'){
        if(binding.turnId!==id||binding.units.length!==8)throw Error('missing binding');
        const clip=await speechStore.getClip('main',id,binding.units[0].id+'/0');
        const audio=new Audio(URL.createObjectURL(clip.blob));const ended=new Promise((ok,no)=>{audio.onended=ok;audio.onerror=no});await audio.play();await ended;URL.revokeObjectURL(audio.src);
       }else if(binding)throw Error('legacy misbinding');
       check.push({vectors,bytes:raw.length,bound:binding?.units.length||0});
     }
     return {check,...await stats()};
   },mode);console.log(mode,result);assert.equal(result.calls,8);
 }else{
   await p.click('#stage-input');await p.click('#free-action-send-btn');
   await p.waitForFunction(()=>gates.length===4&&!pipeline.isBusy());
   const slot=await p.evaluate(()=>storageService.createSave('A'));
   const other=mode==='local'?p:await second(p,slot);
   if(mode==='lock'){
     await other.evaluate(()=>speechTurn.retryBackground(storageService.loadUIConversation().at(-1).roundSpeech.draftId));
     await other.waitForFunction(()=>phases.at(-1)?.[0]==='failed',{timeout:5000});
     const info=await other.evaluate(()=>({phases,calls}));console.log(mode,info);assert.match(info.phases.at(-1)[1],/另一页面/);assert.equal(info.calls,0);
   }else if(mode==='off'){
    await other.evaluate(()=>speechRound.savePreferences({enabled:false}));
   }else if(mode==='free'){
    await other.evaluate(()=>speechService.saveConfig({provider:{kind:'fish-drama3',model:'s3-pro-free',sceneD3:false}}).then(()=>true));
   }else await clear(other);
   await p.bringToFront();await p.evaluate(()=>gates.splice(0).forEach(r=>r()));
   await p.waitForFunction(()=>finished>=4&&['complete','stopped','failed'].includes(phases.at(-1)),{timeout:8000});
   await p.evaluate(()=>navigator.locks.request('jxz-speech:'+JSON.stringify(['main',storageService.loadUIConversation().at(-1).roundSpeech.audioTurnId]),()=>{}));
   const end=await p.evaluate(()=>stats());console.log(mode,end);
   if(mode==='lock'){
    assert.deepEqual(end.cache,[8]);assert.equal(end.calls,8);
    await other.bringToFront();
    await other.evaluate(()=>speechTurn.retryBackground(storageService.loadUIConversation().at(-1).roundSpeech.draftId));
    await other.waitForFunction(()=>phases.at(-1)?.[0]==='complete',{timeout:5000}).catch(async e=>{console.log(await other.evaluate(()=>({phases,calls})));throw e});assert.equal(await other.evaluate(()=>calls),0);
   }else if(mode==='free'||mode==='off'){
    assert.equal(end.calls,4);assert.deepEqual(end.cache,[4]);
   }else{
    assert.deepEqual(end.cache,[]);assert.equal(end.calls,4);
    const restored=await p.evaluate(async slot=>{const m=storageService.loadUIConversation().at(-1);loadSaveSlot(slot);const n=storageService.loadUIConversation().at(-1);return [n.id===m.id,n.content===m.content,(await speechService.getConfig()).provider.apiKey==='canary-speech-test-only',await speechRound.replay(n,n.presentationPlan,null),calls]},slot);
    assert.deepEqual(restored,[true,true,true,null,4]);
   }
 }
 assert.deepEqual(errors,[]);console.log('PASS',mode);
 }catch(e){console.log('diagnostic',mode,await p.evaluate(()=>stats()),errors);throw e}
});
