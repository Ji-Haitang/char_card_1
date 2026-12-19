import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
import {openAiConfig,clickVisibleControl} from './speech-settings-actions.mjs';
for(const mode of ['resume','silent','discard'])await withPublicRound(['「遗留待办。」【D；自然】|山门|12:00|萧白瑚:平静|none'],async p=>{
 p.removeAllListeners('dialog');p.on('dialog',d=>d.accept());
 await p.evaluate(()=>{
  const begin=speechService.beginTurn,orig=window.fetch,save=autoSave;
  // Only construct the old persisted pending record through the retained foreground pipeline.
  speechService.beginTurn=()=>begin({background:false});
  window.qa={saves:0,calls:0};window.autoSave=async(...args)=>{await save(...args);qa.saves++};
  window.fetch=async(u,o)=>{
   if(new URL(u,location.href).searchParams.get('target')==='https://api.fish.audio/v1/tts'&&++qa.calls===1)return new Response('',{status:503});
   return orig(u,o);
  };
  window.stats=async()=>({...qa,replies:publicRound.replies,phase:(await speechRound.load())?.phase,pending:speechRound.pendingState().pending,busy:pipeline.isBusy(),published:storageService.loadUIConversation().filter(m=>m.role==='assistant'&&m.content.includes('遗留待办')).length});
 });
 try{
  await p.click('#stage-input');await p.click('#free-action-send-btn');
  await p.waitForSelector('#srd-pause',{visible:true,timeout:5000});await p.click('#srd-pause');
  await p.waitForFunction(()=>!pipeline.isBusy()&&speechRound.pendingState().pending,{timeout:5000});
  const before=await p.evaluate(()=>stats());console.log(mode,'before',before);
  assert.deepEqual(before,{saves:0,calls:1,replies:1,phase:'paused',pending:true,busy:false,published:0});
  await p.evaluate(()=>{speechService.beginTurn=speechTurn.begin});
  await openAiConfig(p);await p.waitForSelector('#sr-'+mode,{visible:true,timeout:5000});
  await clickVisibleControl(p,'#sr-'+mode);
  await p.waitForFunction(()=>!pipeline.isBusy()&&!speechRound.pendingState().pending,{timeout:8000});
  const after=await p.evaluate(()=>stats());console.log(mode,'after',after);
  assert.deepEqual(after,{saves:mode==='discard'?0:1,calls:mode==='resume'?2:1,replies:1,phase:mode==='discard'?'discarded':'published',pending:false,busy:false,published:mode==='discard'?0:1});
  console.log('PASS',mode);
 }catch(e){console.log(await p.evaluate(async()=>({...await stats(),status:document.querySelector('#speech-status')?.textContent})));throw e}
});
