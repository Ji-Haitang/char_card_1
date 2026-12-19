import {withPublicRound} from './voice-route-candidate.browser.mjs';
import assert from 'node:assert/strict';
const modes=['abort','length','cut','eof','normal','regen','quest','battle','battle-return'];
let failures=0;
for(const mode of process.argv.length>2?process.argv.slice(2):modes){
 try{await withPublicRound([],async p=>{
  p.setDefaultTimeout(7000);
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.evaluate(async mode=>{
   const stream=['abort','length','eof','normal'].includes(mode);
   apiService.updateConfig({streamMode:stream?'stream':'non-stream'});
   await speechService.saveConfig({provider:{kind:'fish-drama3',model:'s3-pro-free',sceneD3:false}});
   const start=performance.now();window.ms=()=>Math.round(performance.now()-start);
   const q=window.qa={mode,voices:[],llm:0,judges:0,saves:[],phases:[],music:[],plays:[],pending:[],baseMoney:playerStats.金钱};
   const player=document.querySelector('#bgm-player');
   if(mode.startsWith('battle')){bgmManager.init(player);bgmManager.stop();gameData.bgmName='';bgmManager.setEnabled(true)}
   player.addEventListener('playing',()=>q.music.push([ms(),bgmManager.getPlayingPath()]));
   speechPlayer.subscribe(s=>{if(s.phase==='playing')q.plays.push([ms(),s.turnId])});
   const play=HTMLMediaElement.prototype.play;q.audio=[];
   HTMLMediaElement.prototype.play=function(...args){
    if(this.src.startsWith('blob:'))for(const type of ['playing','ended','error'])this.addEventListener(type,()=>{
     const modal=document.querySelector('#battle-modal');
     q.audio.push({at:ms(),type,battle:modal.checkVisibility(),time:this.currentTime,path:bgmManager.getPlayingPath(),turn:speechPlayer.getState().turnId});
    },{once:true});
    return play.apply(this,args);
   };
   const save=autoSave,original=window.fetch;
   window.autoSave=async(...args)=>{const result=await save(...args);q.saves.push([ms(),playerStats.金钱-q.baseMoney]);return result};
   window.addEventListener('speech-background-change',({detail:d})=>q.phases.push([ms(),d.phase,d.done]));
   if(mode==='quest'){
    mapLocation=gameData.mapLocation='伊州';playerStats.声望=gameData.playerStats.声望=30;
    gameData.sideQuestConfig={enabled:true,confidenceThreshold:0.7,deadlineWeeks:0};
    gameData.sideQuest={active:null,history:[],lastRefreshWeek:0,judgeDisabled:false};
    const end=title=>({type:'ending',title,endingType:'success',epilogue:'交还书册。',rewards:{'playerStats.金钱':{add:77}}});
    const tree={rootNodeId:'n1',nodes:{n1:{type:'stage',title:'整理书摊',hiddenGoal:'清点书册',interaction:'choice',options:[{id:'go',label:'归还',next:'n2'},{id:'other',label:'放回',next:'e2'}]},n2:{type:'stage',title:'重新整理',hiddenGoal:'整理',interaction:'free',maxTurns:0,onSuccess:'e1'},e1:end('书归原主'),e2:end('另日归还')}};
    const valid=sideQuestService.validateTree(tree,'简单');if(!valid.ok)throw Error(valid.errors.join(';'));
    const active=sideQuestService.acceptQuest({title:'书摊',background:'清点',playerGoal:'归还',difficulty:'简单',relatedLocations:['伊州'],relatedNpcs:[]},tree);
    if(!active||!sideQuestService.checkStageGates(active))throw Error('stage');
    active.pendingInteraction={kind:'choice',state:'awaiting',nodeId:'n1'};
    if(!sideQuestService.applyChoice('go')||active.currentNodeId!=='n2')throw Error('choice fixture');
   }
   window.fetch=async(url,o)=>{
    const target=new URL(url,location.href).searchParams.get('target');
    if(target==='https://api.fish.audio/v1/tts'){
     const n=q.voices.push([ms(),JSON.parse(o.body).text,new Headers(o.headers).get('model')]);
     if((n===1&&['regen','battle','battle-return','normal'].includes(mode))||(n===2&&mode==='quest'))await new Promise(r=>window.release=r);
     if(n===2&&mode==='quest')return new Response('',{status:403});
     return original(url,o);
    }
    if(target!=='https://model.example/v1/chat/completions')return original(url,o);
    const result=(content,finish_reason='stop')=>Response.json({choices:[{message:{content},finish_reason}]});
    if(mode==='quest'&&q.llm&&!q.judges){q.judges++;return result('<SIDE_QUEST_CHECK>{"result":"success","confidence":1,"reason":"已经清点","progressNote":"已归还"}</SIDE_QUEST_CHECK>')}
    q.llm++;
    const first=`<MAIN_TEXT>「${q.llm===1?'旧句':'新句'}。」【D；自然】|山门|12:00|萧白瑚:平静|none\n`;
    const tail=mode==='battle-return'?'旁白验证。|山门|12:00|萧白瑚:平静|none\n':'';
    const rest=tail+'</MAIN_TEXT><SUMMARY>公开摘要。</SUMMARY><SIDE_NOTE>{"时间":"12:00","用户":{"位置变动":"none"}}</SIDE_NOTE>';
    if(!stream)return mode==='cut'?result(first+'「未完','length'):result(first+rest);
    return new Response(new ReadableStream({start(c){
     const write=value=>c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[value]})+'\n\n'));
     write({delta:{content:first+'「未完'}});
     window.finish=()=>{
      if(mode!=='eof'){
       write({delta:{content:'。」【M；自然】|山门|12:00|萧白瑚:平静|none'+rest}});
       write({delta:{},finish_reason:mode==='length'?'length':'stop'});
       c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
      }c.close();
     };
     o.signal?.addEventListener('abort',()=>{q.aborted=ms();c.error(new DOMException('cancel','AbortError'))});
    }}),{headers:{'content-type':'text/event-stream'}});
   };
   window.snapshot=async()=>{
    const history=storageService.loadUIConversation().filter(m=>m.role==='assistant'&&m.id!=='before');
    const m=history.at(-1);
    return {at:ms(),busy:pipeline.isBusy(),assistant:history.length,content:m?.content,id:m?.roundSpeech?.audioTurnId,reason:m?.roundSpeech?.finishReason,cache:(await speechStore.listTurns('main')).map(t=>[t.turnId,t.availableClips.length]),delta:playerStats.金钱-q.baseMoney,quests:gameData.sideQuest?.history?.length,phase:q.phases.at(-1)?.[1],sent:q.voices.length,saves:q.saves.length,preview:document.querySelector('.stage-wait-prose')?.innerText};
   };
  },mode);
  const snap=()=>p.evaluate(()=>snapshot());
  const phase=t=>p.waitForFunction(t=>qa.phases.at(-1)?.[1]===t,{},t);
  try{
   await p.click('#stage-input');await p.click('#free-action-send-btn');
   if(['abort','length','eof','normal'].includes(mode)){
    await p.waitForFunction(()=>window.finish&&document.querySelector('.stage-wait-prose')?.innerText.includes('旧句'));
    const pre=await snap();assert.ok(pre.busy);assert.equal(pre.sent,0);assert.equal(pre.assistant,0);
    await p.evaluate(s=>qa.pending.push(s),pre);
    if(mode==='abort')await p.click('#stream-stop-btn');else await p.evaluate(()=>finish());
   }
   await p.waitForFunction(()=>qa.llm>0&&!pipeline.isBusy());
   if(['abort','length','cut','eof'].includes(mode)){
    await p.evaluate(()=>new Promise(resolve=>setTimeout(resolve,650)));
    const s=await snap();assert.equal(s.sent,0);assert.equal(s.cache.length,0);
    if(mode==='abort'){assert.equal(s.assistant,0);assert.equal(s.saves,0);assert.ok(await p.evaluate(()=>qa.aborted))}
    return;
   }
   if(mode==='quest'){
    await phase('complete');const first=await snap();assert.equal(first.delta,0);assert.equal(first.quests,1);
    assert.ok(await p.evaluate(()=>gameData.sideQuest.active.pendingEpilogue));
    await p.evaluate(s=>{qa.pending.push(s);closeModal();document.querySelector('#free-action-input').value='告辞'},first);
    await p.click('#stage-input');await p.click('#free-action-send-btn');
   }
   await p.waitForFunction(()=>!!window.release&&!pipeline.isBusy());
   const before=await snap();await p.evaluate(s=>qa.pending.push(s),before);
   const rounds=mode==='quest'?2:1;
   assert.equal(before.assistant,rounds);assert.equal(before.saves,rounds);
   if(mode==='regen'){
    await p.click('#stage-input');await p.click('#regenerate-btn');await p.waitForSelector('#regen-msg-input',{visible:true});
    await p.click('#modal-buttons .modal-btn:not(.cancel)');
    await p.waitForFunction(()=>qa.llm===2&&!pipeline.isBusy());
    const next=await snap();assert.notEqual(next.id,before.id);assert.match(next.content,/新句/);assert.equal(next.assistant,1);
   }
   if(mode==='quest'){assert.equal(before.delta,77);assert.equal(before.quests,1)}
   if(mode.startsWith('battle')){
    await p.waitForFunction(()=>qa.music.length&&bgmManager.getPlayingPath()===gameData.bgmName);
    await p.evaluate(()=>{qa.original=gameData.bgmName;showBattleGame({enemy:{name:'测试',maxHealth:100,basicDamage:1,category:'普通'}})});
    await p.waitForFunction(()=>qa.music.at(-1)[1]!==qa.original&&bgmFileManifest['战斗'].includes(qa.music.at(-1)[1]));
   }
   await p.evaluate(()=>release());
   if(mode==='quest'){
    await phase('failed');await p.evaluate(()=>{closeModal();window.confirm=()=>true});
    await p.click('#speech-background [data-action="retry"]');
   }
   await phase('complete');
   if(mode.startsWith('battle')){
    assert.ok(await p.evaluate(()=>bgmFileManifest['战斗'].includes(bgmManager.getPlayingPath())&&gameData.bgmName===qa.original));
    await p.waitForSelector('#stage-voice',{visible:true});
    await p.evaluate(()=>new Promise(r=>setTimeout(r,900)));
    assert.deepEqual(await p.evaluate(()=>qa.audio.filter(e=>e.battle&&e.type==='playing')),[]);
    await p.evaluate(()=>{document.querySelector('#battle-modal').style.display='none';bgmManager.onBattleEnd()});
    await p.waitForFunction(()=>qa.music.at(-1)[1]===qa.original);
    if(mode==='battle-return'){
     for(const [arrow,index,text] of [['last',1,'旁白验证'],['first',0,'旧句']]){
      const selector=`.stage-line button:${arrow}-child`;
      await p.click(selector);if(await p.evaluate(()=>currentPage)!==index)await p.click(selector);
      await p.waitForFunction((index,text)=>currentPage===index&&document.querySelector('.stage-line p').innerText.includes(text),{},index,text);
     }
    }else await p.click('#stage-voice');
    await p.waitForFunction(()=>qa.audio.some(e=>e.type==='playing'&&!e.battle&&e.path===qa.original));
   }
   if(mode==='regen')await p.waitForFunction(()=>qa.audio.some(e=>e.type==='playing'&&e.turn===storageService.loadUIConversation().at(-1).roundSpeech.audioTurnId));
   const after=await snap();const q=await p.evaluate(()=>qa);
   if(mode.startsWith('battle')){assert.equal(after.sent,1);assert.equal(q.audio.filter(e=>e.type==='playing').length,1);assert.equal(q.music.length,3)}
   assert.equal(after.assistant,rounds);assert.equal(after.saves,mode==='regen'?2:rounds);assert.ok(q.voices.every(v=>v[2]==='s3-pro-free'));
   if(mode==='quest'){assert.equal(after.delta,77);assert.equal(after.quests,1);assert.equal(q.judges,1);assert.equal(q.llm,2);assert.equal(after.sent,3);assert.equal(q.voices[2][1],q.voices[1][1]);assert.equal(await p.evaluate(()=>gameData.sideQuest.active),null)}
   if(mode==='regen'){assert.equal(after.sent,2);assert.deepEqual(after.cache,[[after.id,1]]);assert.ok(!q.plays.some(x=>x[1]===before.id))}
   if(mode==='normal'){assert.equal(after.sent,2);assert.deepEqual(after.cache,[[after.id,2]])}
   assert.deepEqual(errors,[]);
  }finally{console.log(JSON.stringify({mode,events:await p.evaluate(()=>qa),final:await snap(),errors}))}
 });console.log('PASS',mode)}catch(e){failures++;console.log('FAIL',mode,e.message,e.stack.split('\n').find(l=>l.includes('tts-story.browser')))}
}
process.exitCode=Number(failures>0);
