// One isolated imported save, one browser, sequential local responses. No provider requests leave the page.
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';
import {workspace,fixturesRoot,json,launchBrowser,newGameContext,startGame,assertSessionSafe} from '../scene3d/scripts/test-support.mjs';
const out=path.resolve(process.argv[2]);await mkdir(out,{recursive:true});
const server=await startTestServer({gameRoot:workspace}),browser=await launchBrowser();let session;const checks=[];
try {
 session=await newGameContext(browser,server,{payload:await json(path.join(fixturesRoot,'saves/map.json')),channel:'stage-business',viewport:{width:844,height:390},scene3dPreferences:{schema:2,enabled:false}});
 const p=session.page;p.setDefaultTimeout(10000);await startGame(session,server);
 await p.evaluate(async bytes=>{
    closeModal();mediaContext.invalidate();applyLayoutMode(1);GameMode=gameData.GameMode=0;newWeek=0;inputEnable=1;currentRandomEvent=currentBattleEvent=currentSpecialEvent=null;
    const source='钟声渐远。木门开了。|山门|09:00|萧白瑚:平静|none';
    storageService.replaceUIConversation([{id:'before',role:'assistant',content:source}]);renderMainText(source);
    apiService.updateConfig({endpoint:'https://model.example/v1',apiKey:'fixture',model:'fixture',streamMode:'non-stream',corsProxyEnabled:true,corsProxyUrl:'https://proxy.example/'});
    await speechService.saveConfig({provider:{kind:'fish-drama3',apiKey:'fixture',speed:1},voices:{D:{kind:'fish-drama3',speakerId:'voice-D',version:'1'}}});await speechRound.savePreferences({enabled:true});
    const native=window.fetch;window.testBus={requests:0,voices:0,hold:false};
    window.fetch=async function(url,o){const u=new URL(String(url),location.href);if (u.origin!=='https://proxy.example')return native.call(this,url,o);
      const target=u.searchParams.get('target');
      if(target==='https://api.fish.audio/v1/tts'){testBus.voices++;return new Response(new Uint8Array(bytes),{headers:{'content-type':'audio/mpeg'}});}
      if(target!=='https://model.example/v1/chat/completions')throw Error('unexpected fixture target');
      testBus.requests++;if(testBus.requests===1)await new Promise(resolve=>testBus.release=resolve);if(testBus.hold)await new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true}));
      const body='你听见什么？【D；轻声】|山门|12:30|萧白瑚:平静|none\n我听见了。【D；平静】|客房|20:00|萧白瑚:微笑|none';
      const content=`<MAIN_TEXT>${body}</MAIN_TEXT><SUMMARY>山门问答。</SUMMARY><SIDE_NOTE>{"时间":"20:00","用户":{"位置变动":"none"}}</SIDE_NOTE>`;
      return new Response(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]}),{headers:{'content-type':'application/json'}});
    };
 },Array.from(await readFile(new URL('./scene3d/fixtures/audio/silence.mp3',import.meta.url))));
 const ev=fn=>p.evaluate(fn),snap=key=>p.screenshot({path:path.join(out,key+'.png')});
 await p.click('.stage-line button:last-child');await p.click('#stage-input');await p.keyboard.sendCharacter('去山门');await p.click('#free-action-send-btn');
 await p.waitForFunction(()=>testBus.release&&document.querySelector('.stage-wait-view .slg-emotion-layer img')?.naturalWidth);
 assert.equal(await p.$eval('.stage-wait-prose',e=>e.textContent),'木门开了。');assert.equal(await p.$('.stage-wait-view :is(button,input,textarea,[onclick])'),null);await p.waitForFunction(()=>document.querySelector('#stream-mask .stream-spinner-gif')?.naturalWidth && document.querySelector('#stream-mask .stream-spinner-gif').checkVisibility() && getComputedStyle(document.querySelector('#stream-log span')).animationName==='stream-log-bounce');await snap('send-wait');const stateBefore=await ev(()=>JSON.stringify(gameData.presentationCursor));const proseBox=await p.$eval('.stage-wait-prose',e=>e.getBoundingClientRect().toJSON());await p.mouse.click(proseBox.left+50,proseBox.top+12);assert.equal(await p.$eval('.stage-wait-prose',e=>e.textContent),'钟声渐远。');await p.mouse.click(proseBox.right-50,proseBox.top+12);assert.equal(await p.$eval('.stage-wait-prose',e=>e.textContent),'木门开了。');assert.equal(await ev(()=>JSON.stringify(gameData.presentationCursor)),stateBefore);await ev(()=>testBus.release());
  await p.waitForFunction(()=>!pipeline.isBusy()&&stageStory.reading()&&storageService.loadUIConversation().at(-1)?.roundSpeech?.background && document.querySelector('#speech-background')?.dataset.phase==='complete');
 assert.deepEqual(await ev(()=>[testBus.requests,testBus.voices,storageService.loadUIConversation().length]),[1,2,3]);checks.push('原发送 → 一次本地响应、两段音频、一次提交 → 新舞台');
 const playing=()=>speechPlayer.getState().phase==='playing'&&speechPlayer.getState().view==='stage-reading';
 await p.waitForFunction(playing);
 await p.click('#stage-voice');await p.waitForFunction(()=>speechPlayer.getState().phase!=='playing');
 await p.click('#stage-voice');await p.waitForFunction(playing);
 await p.click('.stage-line button:last-child');assert.notEqual(await ev(()=>speechPlayer.getState().phase),'playing');
 const cursor=await ev(()=>structuredClone(gameData.presentationCursor));assert.ok(cursor.unitIndex>0);const saveId=await ev(()=>storageService.createSave('阅读位置'));
 await ev(()=>{stageStory.reset();stageStory.open();});assert.match(await p.$eval('.stage-line p',e=>e.textContent),/我听见/);
 assert.equal(await p.$('#stage-restart'),null);await p.click('.stage-line button:first-child');assert.equal(await ev(()=>gameData.presentationCursor.unitIndex),0);assert.equal(await ev(()=>testBus.voices),2);checks.push('缓存实播 → 翻句停声 → 原游标续读／上一句');
 await p.click('#stage-input');await p.click('#regenerate-btn');await p.waitForSelector('#regen-msg-input',{visible:true});await ev(()=>{testBus.hold=true;});await p.click('#modal-buttons button[onclick*="_confirmRegenerate"]');
 await p.waitForFunction(()=>testBus.requests===2 && document.querySelector('body.stage-turn-wait #stream-mask #stream-stop-btn')?.checkVisibility());assert.match(await p.$eval('.stage-wait-prose',e=>e.textContent),/你听见什么/);await snap('wait-stop');await ev(()=>applyLayoutMode(0));assert.ok(await p.$eval('.story-expand-slot #stream-stop-btn',e=>e.checkVisibility()));await ev(()=>applyLayoutMode(1));assert.ok(await p.$eval('#stream-mask #stream-stop-btn',e=>e.checkVisibility()));
 await p.click('#stream-stop-btn');await p.waitForFunction(()=>!pipeline.isBusy()&&stageStory.reading());assert.equal(await ev(()=>storageService.loadUIConversation().length),1);await ev(()=>{closeModal();testBus.hold=false;});checks.push('原重生成 → 快照还原 → 原中断 → 无额外提交');
 await ev(()=>{window.businessCalls=[];handleMessageOutput=async m=>{businessCalls.push(m);return true;};const text=Array.from({length:18},(_,i)=>`旅途记事第${i+1}段。|山门|12:30|萧白瑚:平静|none`).join('\n');currentRandomEvent={事件类型:'选项事件',事件描述:'山门外的行者把一封信递给了你。',选项一:{描述:'替他送信',奖励:'金钱+1',成功率:'100%'},选项二:{描述:'去驿站打听收信人的下落',奖励:'声望+1',成功率:'80%'},选项三:{描述:'留下口信',奖励:'无',成功率:'100%'}};displayRandomEvent(currentRandomEvent);inputEnable=0;updateFreeActionInputState();renderMainText(text);});
 const icons=['viewport-dock-gear','stage-input','stage-full','stage-view','viewport-task-btn','stage-event'];const boxes=await p.evaluate(ids=>ids.map(id=>{const e=document.getElementById(id),r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};}),icons);assert.ok(boxes.every((r,i)=>r.hit&&r.width>0&&Math.abs(r.x-boxes[0].x)<2&&(!i||r.y+r.height<=boxes[i-1].y)),JSON.stringify(boxes));await snap('toolbar');
 const next='.stage-line button:last-child';
 await ev(()=>{if(isStoryExpanded)stageStory.toggleFull(); const total=Number(document.querySelector('.stage-count').textContent.split('/').at(-1));for(let i=1;i<total;i++)stageStory.step(1);});
 assert.equal(await p.$eval(next,b=>b.textContent),'事件');
 const popup='.stage-bubble > #stage-event-tail';
 await p.waitForSelector(`${popup} #random-event-container.show`,{visible:true});
 await p.click('.stage-line button:first-child');assert.equal(await ev(()=>document.querySelector('#event-options').checkVisibility()),false);
 await p.click(next);await p.waitForSelector(`${popup} #random-event-container.show`,{visible:true});
 await p.click(next);await p.waitForSelector('#stage-event-tail #random-event-container.show',{visible:true});
 assert.equal(await ev(()=>document.querySelectorAll('.story-content-wrapper #event-options').length),1);await snap('event');
 await p.click('#story-prev-btn');assert.ok(await ev(()=>document.querySelector('#stage-event-tail').inert&&!document.querySelector('#event-options').checkVisibility()));
 await p.$eval('#event-options button',b=>b.click());assert.equal(await ev(()=>businessCalls.length),0);
 await p.click('#story-next-btn');await p.click('#stage-event');const money=await ev(()=>playerStats.金钱);await p.click('#event-options button');await p.$eval('#event-options button',b=>b.click());assert.deepEqual(await ev(()=>[businessCalls.length,playerStats.金钱]),[1,money+1]);checks.push('长文末尾事件 → 历史只读 → 快速重复激活仅一份奖励、一次行动');
 await ev(()=>{gameData.sideQuest.active={status:'active',title:'传信',currentNodeId:'letter',pendingInteraction:{kind:'choice',state:'awaiting',nodeId:'letter'},log:[],nodes:{letter:{title:'信交给谁？',options:[{id:'inn',label:'送到客栈',next:'road'}]},road:{title:'路上'}}};displaySideQuestChoice(sideQuestService.getActive().nodes.letter);});
 await p.click('#stage-full');await p.waitForSelector(`${popup} #sidequest-choice-options button`,{visible:true});await snap('choice-popup');await p.click('#sidequest-choice-options button');assert.deepEqual(await ev(()=>[sideQuestService.getActive().currentNodeId,businessCalls.length]),['road',2]);
 await ev(()=>{const q=sideQuestService.getActive();q.pendingInteraction={kind:'battle',nodeId:'bridge',state:'awaiting'};q.currentNodeId='bridge';q.nodes.bridge={battle:{enemyName:'守桥人',introText:'前路被拦住了。',level:1,winNext:'road',loseNext:'road'}};presentSideQuestBattle(q.nodes.bridge);});
 await p.waitForSelector(`${popup} .battle-action-btn.flee`,{visible:true});await snap('battle-popup');await p.click('.battle-action-btn.flee');assert.deepEqual(await ev(()=>[sideQuestService.getActive().currentNodeId,sideQuestService.getActive().log.at(-1).result,businessCalls.length]),['road','battle-lose',3]);checks.push('异步支线抉择、待战弃战 → 原节点推进与结果各一次');
 await ev(()=>{displayBattleEvent({事件描述:'桥头切磋。',敌方信息:{名称:'桥头弟子',类别:'游侠',属性:{武学:1,攻击力:'中',生命力:'中'}}});updateStoryDisplay();});await p.click('#stage-event');await p.click('.battle-actions .fight');await p.waitForSelector('#battle-modal',{visible:true});assert.equal(await p.$eval('#battle-iframe',e=>new URL(e.src).searchParams.get('enemyName')),'桥头弟子');checks.push('从全文发起战斗：原战斗弹窗取得对应敌人');
 const reload=new URL(p.url());reload.searchParams.set('intent','loadSave');reload.searchParams.set('saveId',saveId);await p.goto(reload.href,{waitUntil:'load'});await p.waitForFunction(()=>window.__scene3dTest?.initDone);await ev(()=>{closeModal();applyLayoutMode(1);});await p.waitForSelector('.stage-line p',{visible:true});assert.match(await p.$eval('.stage-line p',e=>e.textContent),/我听见/);assert.deepEqual(await ev(()=>gameData.presentationCursor),cursor);await p.waitForFunction(playing);checks.push('重载命名存档：原阅读游标和已发布录音仍可用');
 await ev(()=>{currentRandomEvent=currentBattleEvent=null;inputEnable=1;renderMainText('山门周报：春雷初响。');updateFreeActionInputState();});
 // Reload cleared the fetch fixture: install an abortable local response; do not contact a provider.
 await ev(()=>{const native=window.fetch;window.fetch=(url,opts)=>new URL(String(url),location.href).origin==='https://proxy.example'?new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true})):native(url,opts);});
 await ev(()=>renderMainText(Array.from({length:28},(_,i)=>`山门记事第${i+1}段。|山门|09:00|萧白瑚:平静|none`).join('\n')));await p.click('#stage-full');await p.$eval('.story-content-wrapper',e=>e.scrollTop=120);await p.click('#stage-input');await p.keyboard.sendCharacter('读完了');await p.click('#free-action-send-btn');await p.waitForSelector('.stage-wait-prose',{visible:true});const full=await p.$eval('.stage-wait-prose',e=>({text:e.innerText,top:e.scrollTop,height:e.clientHeight,total:e.scrollHeight}));assert.match(full.text,/第28段/);assert.ok(full.total>full.height&&full.top>0,JSON.stringify(full));await p.$eval('.stage-wait-prose',e=>e.scrollTop=e.scrollHeight);await snap('full-send-wait');await p.click('#stream-stop-btn');await p.waitForFunction(()=>!pipeline.isBusy());await ev(()=>{closeModal();renderMainText('山门周报：春雷初响。');updateFreeActionInputState();});checks.push('展开全文发信 → 等待保留全文、滚动位置，可滚至末段并中断');
  await p.click('#stage-input');await p.keyboard.sendCharacter('看周报');await p.click('#free-action-send-btn');await p.waitForSelector('.stage-wait-prose',{visible:true});assert.match(await p.$eval('.stage-wait-prose',e=>e.textContent),/春雷初响/);assert.equal(await p.$('.stage-wait-view .slg-layer-container'),null);await p.click('#stream-stop-btn');await p.waitForFunction(()=>!pipeline.isBusy()&&!document.querySelector('.stage-wait-view'));checks.push('无帧周报等待保留正文，原按钮中断后撤掉预览');
 assert.deepEqual(session.logs.filter(l=>l.type==='pageerror'),[]);assertSessionSafe(session,server,'stage-business');await writeFile(path.join(out,'business.json'),JSON.stringify({checks,cursor},null,2));console.log(checks);
} catch(error){if(session){await session.page.screenshot({path:path.join(out,'failure.png')});await writeFile(path.join(out,'failure.json'),JSON.stringify({checks,error:String(error),logs:session.logs.slice(-24),state:await session.page.evaluate(()=>({stage:document.body.className,modal:document.querySelector('#modal-text')?.innerText,bus:window.testBus,source:currentStoryText,history:storageService.loadUIConversation().map(m=>[m.role,m.roundSpeech?.status])}))},null,2));}throw error;}
finally {if(session)await session.close();await browser.close();await server.close();}
