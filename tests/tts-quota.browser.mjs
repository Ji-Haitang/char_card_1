import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
const lines=Array.from({length:16},(_,i)=>`「配额${i+1}。」【D；平静】|山门|12:00|萧白瑚:平静|none`);
for(const mode of ['quota','reload','cancel'])await withPublicRound(lines,async p=>{
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.evaluate(async mode=>{
   await speechService.saveConfig({provider:{kind:'fish-drama3',model:'s3-pro',concurrency:8,sceneD3:false}});
   const save=autoSave,f=window.fetch,put=speechStore.putClip;
   window.q={calls:[],writes:0,saves:0,fault:true,phase:'',confirmations:0};
   window.gates=[];window.confirm=()=>{q.confirmations++;return true};
   addEventListener('speech-background-change',e=>q.phase=e.detail.phase);
   window.autoSave=async(...args)=>{await save(...args);q.saves++};
   window.fetch=async(u,o)=>{
    if(new URL(u,location.href).searchParams.get('target')!=='https://api.fish.audio/v1/tts')return f(u,o);
    q.calls.push(JSON.parse(o.body).text);
    if(q.calls.length<=8)await new Promise(r=>{gates.push(r);if(mode!=='reload'&&gates.length===8)gates.splice(0).forEach(release=>release())});
    return f(u,o);
   };
   speechStore.putClip=async(...args)=>{
    q.writes++;if(q.fault)throw new DOMException('fixture quota','QuotaExceededError');
    return put(...args);
   };
 },mode);
 await p.click('#stage-input');await p.click('#free-action-send-btn');
 await p.waitForFunction(()=>q.calls.length===8&&!pipeline.isBusy(),{timeout:10000});
 if(mode==='reload'){
   const snapshot=await p.evaluate(async()=>{const m=storageService.loadUIConversation().at(-1);return {id:m.id,slot:await storageService.createSave('reload'),content:m.content,saves:q.saves}});
   assert.equal(snapshot.saves,1);
   await p.evaluateOnNewDocument(()=>{const orig=window.fetch;window.qaTts=0;window.fetch=async(u,o)=>{
     const url=new URL(u,location.href);if(url.origin===location.origin)return orig(u,o);
     if(url.href.includes('fish.audio')||decodeURIComponent(url.href).includes('fish.audio'))qaTts++;
     throw Error('offline only');
   }});
   const url=new URL(p.url());url.searchParams.set('saveId',snapshot.slot);await p.goto(url.href,{waitUntil:'load'});
   await p.waitForFunction(()=>window.__scene3dTest.initDone&&speechRound.pendingState().ready);
   const info=await p.evaluate(async()=>{const m=storageService.loadUIConversation().at(-1);return {id:m.id,content:m.content,calls:qaTts,cache:(await speechStore.listTurns('main')).length,busy:pipeline.isBusy(),pending:speechRound.pendingState().pending}});
   assert.deepEqual(info,{id:snapshot.id,content:snapshot.content,calls:0,cache:0,busy:false,pending:false});console.log('PASS reload: 8 in flight, new document, original message, zero TTS',errors);assert.deepEqual(errors,[]);return;
 }
 await p.waitForFunction(()=>q.phase==='failed',{timeout:8000});
 const before=await p.evaluate(async()=>({...q,cache:(await speechStore.listTurns('main')).length}));
 console.log(mode,'before',before);assert.equal(before.saves,1);assert.equal(before.calls.length,8);assert.equal(before.writes,8);assert.equal(before.cache,0);
 await p.evaluate(mode=>{q.fault=false;if(mode==='cancel')window.confirm=()=>{q.confirmations++;return false};document.querySelector('#speech-background [data-action=retry]').click()},mode);
 if(mode==='quota')await p.waitForFunction(()=>q.phase==='complete',{timeout:8000});
 const result=await p.evaluate(async()=>({...q,cache:(await speechStore.listTurns('main')).map(t=>t.availableClips.length),committed:storageService.loadUIConversation().filter(m=>m.roundSpeech).length}));
 console.log(mode,'after',result);assert.equal(result.saves,1);assert.equal(result.committed,1);assert.equal(result.confirmations,1);
 assert.equal(result.calls.length,mode==='quota'?16:8);assert.equal(new Set(result.calls).size,result.calls.length);assert.deepEqual(result.cache,mode==='quota'?[16]:[]);assert.deepEqual(errors,[]);console.log('PASS',mode);
});
