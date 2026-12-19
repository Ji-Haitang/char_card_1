import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
const lines=(turn,n)=>Array.from({length:n},(_,i)=>`「${turn}${i+1}。」【D；自然】|山门|12:00|萧白瑚:平静|none`);
const event=(p,t,n)=>p.evaluate(text=>pipeline.handleSpecialEvent({name:'公开事件',id:crypto.randomUUID(),text},'公开事件'),`<MAIN_TEXT>${lines(t,n).join('\n')}</MAIN_TEXT><SUMMARY>公开摘要。</SUMMARY><SIDE_NOTE>{"时间":"12:00","用户":{"位置变动":"none"}}</SIDE_NOTE>`);
const wait=(p,fn,arg)=>p.waitForFunction(fn,{timeout:12000},arg);
const phase=(p,v)=>wait(p,v=>probe.phase===v,v);
const info=p=>p.evaluate(()=>({...probe,turns:storageService.loadUIConversation().filter(m=>m.roundSpeech).map(m=>m.roundSpeech.audioTurnId)}));
async function setup(p,mode){
 p.on('pageerror',err=>console.error(err.message));
 await p.evaluate(async mode=>{
  await speechService.saveConfig({provider:{kind:'fish-drama3',concurrency:4,model:'s3-pro',sceneD3:false}});
  speechTurn.setBackgroundPolicy(mode==='continue'||mode==='priority'?mode:'stop');
  const start=performance.now(),time=()=>Math.round(performance.now()-start),fetch0=window.fetch,save=autoSave;
  window.probe={calls:[],peak:0,active:0,finished:0,phases:[],saves:[],confirm:0};
  window.confirm=()=>{probe.confirm++;return true};
  window.autoSave=async(...args)=>{await save(...args);probe.saves.push(time())};
  window.addEventListener('speech-background-change',({detail:d})=>{if(probe.phase!==d.phase)probe.phases.push([d.phase,d.done,time()]);probe.phase=d.phase;probe.done=d.done});
  window.gates=[];
  window.release=()=>gates.splice(0).forEach(f=>f());
  window.fetch=async(url,o)=>{
   if(new URL(url,location.href).searchParams.get('target')!=='https://api.fish.audio/v1/tts')return fetch0(url,o);
   const text=JSON.parse(o.body).text.match(/「(.*)。」/)[1],i=probe.calls.push([text,new Headers(o.headers).get('model'),time()]);
   probe.peak=Math.max(probe.peak,++probe.active);
   if((['stop','continue','priority','off','load','switch'].includes(mode)&&i>=13&&i<=16)||(mode==='priority'&&i>=17&&i<=20))await new Promise(r=>gates.push(r));
   if(mode==='retry'&&i>=33&&i<=35){
    await new Promise(r=>{gates.push(r);if(gates.length===3)release()});
   }
   const res=mode==='retry'&&i>=33&&i<=35?new Response('',{status:404,headers:{'content-type':'application/json'}}):await fetch0(url,o);
   probe.active--;probe.finished++;
   if(mode==='load')return new Response(new Blob([await res.blob(),Uint8Array.of(i)]),{headers:{'content-type':'audio/mpeg'}});
   return res;
  };
  if(mode==='load'){gameData.qaSlot='B';window.b=await storageService.createSave('B');gameData.qaSlot='A'}
 },mode);
 await p.click('#stage-input');await p.click('#free-action-send-btn');
 await wait(p,()=>!pipeline.isBusy()&&storageService.loadUIConversation().at(-1)?.roundSpeech&&probe.phase);
}
for(const mode of process.argv.length>2?process.argv.slice(2):['stop','continue','priority','off','load','64','65','skip','retry','switch','history']){
 const n=mode==='64'?64:['65','skip','history'].includes(mode)?65:35;
 await withPublicRound(lines('甲',n),async p=>{
 try{
 await setup(p,mode);
 if(mode==='history'){
  await phase(p,'approval');assert.equal((await info(p)).calls.length,0);
  await p.evaluate(async()=>{await speechService.saveConfig({provider:{kind:'fish-drama3',model:'s3-pro-free',sceneD3:false}});
   document.querySelector('#speech-background [data-action="retry"]').click()});
  await wait(p,()=>probe.calls.length>0||document.querySelector('#speech-background .sb-detail').textContent.includes('s3-pro'));
  assert.equal((await info(p)).calls.length,0);
 }else if(['64','65','skip','retry'].includes(mode)){
  if(n===65){await phase(p,'approval');assert.equal((await info(p)).calls.length,0)}
  if(mode==='retry'){await phase(p,'failed');assert.equal((await info(p)).done,32)}
  if(mode!=='64')await p.evaluate(action=>{const btn=document.querySelector(`#speech-background [data-action="${action}"]`);btn.click();btn.click()},mode==='skip'?'stop':'retry');
  await phase(p,mode==='skip'?'stopped':'complete');
  const a=await info(p);assert.equal(a.confirm,['retry','65'].includes(mode)?1:0);
  assert.equal(a.calls.length,mode==='skip'?0:mode==='retry'?38:n);
  if(mode==='retry')assert.deepEqual(a.calls.slice(35).map(c=>c[0]).sort(),['甲33','甲34','甲35']);
  if(mode!=='skip'){await p.evaluate(()=>speechTurn.retryBackground(storageService.loadUIConversation().at(-1).roundSpeech.draftId));await phase(p,'complete');assert.equal((await info(p)).calls.length,a.calls.length)}
 }else{
  await wait(p,()=>gates.length===4);const first=await info(p);assert.equal(first.finished,12);assert.equal(first.saves.length,1);
  if(mode==='load'){
   await p.evaluate(async()=>{window.a=await storageService.createSave('A');loadSaveSlot(b);closeModal()});
   assert.equal(await p.evaluate(()=>gameData.qaSlot),'B');await event(p,'甲',35);
   await p.evaluate(()=>release());await phase(p,'complete');const after=await info(p);
   assert.equal(after.turns.length,1);assert.notEqual(after.turns[0],first.turns[0]);assert.equal(after.calls.length,51);
   const slots=await p.evaluate(async()=>{const out=[];for(const id of [await storageService.createSave('B2'),a]){loadSaveSlot(id);closeModal();const m=storageService.loadUIConversation().at(-1);const r=await speechRound.replay(m,m.presentationPlan,null);
    const decoder=new OfflineAudioContext(1,1,44100);
    for(const unit of r.units){
     const {blob}=await speechStore.getClip('main',r.turnId,unit.id+'/0');
     const bytes=await blob.arrayBuffer();
     if(new Uint8Array(bytes).at(-1)!==(gameData.qaSlot==='B'?16:0)+Number(unit.text.match(/\d+/)[0]))throw Error('跨档音频标记错误');
     if(!(await decoder.decodeAudioData(bytes)).duration)throw Error('重载音频无法解码');
    }
    out.push([gameData.qaSlot,m.roundSpeech.audioTurnId,r.units.length])}return out});
   console.log('slots',slots);assert.deepEqual(slots,[['B',after.turns[0],35],['A',first.turns[0],12]]);assert.equal((await info(p)).calls.length,51);
  }else if(mode==='off'||mode==='switch'){
   await p.evaluate(async mode=>{if(mode==='off')await speechRound.savePreferences({enabled:false});else await speechService.saveConfig({provider:{kind:'fish-drama3',model:'s3-pro-free',sceneD3:false,concurrency:4}});release()},mode);
   await wait(p,()=>['complete','stopped'].includes(probe.phase)&&probe.active===0);
   await event(p,'乙',1);if(mode==='switch'){await phase(p,'complete');assert.equal((await info(p)).calls.at(-1)[1],'s3-pro-free')}await wait(p,()=>probe.active===0);assert.equal((await info(p)).calls.filter(c=>c[1]==='s3-pro').length,16);
  }else{
   await event(p,'乙',15);if(mode==='priority'){await p.evaluate(()=>release());await wait(p,()=>gates.length===4)}
   await event(p,'丙',10);await p.evaluate(()=>release());
   const expected=mode==='stop'?'甲'.repeat(16)+'丙'.repeat(10):mode==='continue'?'甲'.repeat(35)+'乙'.repeat(15)+'丙'.repeat(10):'甲'.repeat(16)+'乙'.repeat(4)+'丙'.repeat(10)+'甲'.repeat(19)+'乙'.repeat(11);
   await wait(p,n=>probe.finished>=n&&probe.phase==='complete',expected.length);
   const a=await info(p);assert.equal(a.calls.map(c=>c[0][0]).join(''),expected);assert.equal(a.saves.length,3);assert.equal(new Set(a.calls.map(c=>c[0])).size,expected.length);
  }
 }
 assert.ok((await info(p)).peak<=4);console.log('PASS',mode);
 }finally{console.log(mode,JSON.stringify(await info(p)))}
 });
}
