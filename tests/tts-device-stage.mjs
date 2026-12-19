// Public game fixture in a separate loopback origin on the phone's WebView. No app data access.
import {connect,loopback,tones,adb} from './tts-device-support.mjs';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';
import {workspace,fixturesRoot,json} from '../scene3d/scripts/test-support.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const mode=process.argv[2]||'stage';assert.ok(['stage','home','screen'].includes(mode));
const data=tones().map(t=>Buffer.from(t,'base64')),hashes=data.map(d=>createHash('sha256').update(d).digest('hex'));
const payload=await json(fixturesRoot+'/saves/map.json');
function boot(payload,hashes,mode){
 const events=[],start=performance.now(),realFetch=window.fetch.bind(window);
 const log=(type,info={})=>{events.push({type,ms:Math.round(performance.now()-start),hidden:document.hidden,...info});parent.postMessage({test:'tts-qa',events},'https://localhost')};
 const wait=async(fn,ms=17000)=>{const t=performance.now();while(!fn()){if(performance.now()-t>ms)throw Error('timeout '+String(fn).slice(0,100));await new Promise(r=>setTimeout(r,40))}};
 const click=s=>{const el=document.querySelector(s);if(!el||el.disabled)throw Error('no control '+s);el.click()};
 const digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
 addEventListener('visibilitychange',()=>log('visibility'));
 addEventListener('unhandledrejection',()=>log('unhandled'));
 window.addEventListener('message',async e=>{if(e.origin==='https://localhost'&&e.source===parent&&e.data==='cleanup'){
  localStorage.removeItem('jxz_saves');localStorage.removeItem('jxz_apiConfig');localStorage.clear();sessionStorage.clear();
  for(const entry of await indexedDB.databases())indexedDB.deleteDatabase(entry.name);log('cleanup');
 }});
 if(location.hostname!=='127.0.0.1'||window===parent)throw Error('isolation');
 payload.id='qa-device';payload.gameData.layoutMode=1;
 localStorage.setItem('jxz_saves',JSON.stringify([payload]));localStorage.setItem('jxz_scene3d_preferences_v1',JSON.stringify({schema:2,enabled:false}));
 log('init',{size:[innerWidth,innerHeight]});
 document.addEventListener('DOMContentLoaded',()=>{
  const init=window.onload;
  window.onload=async function(...args){try{
   await init.apply(this,args);log('loaded');closeModal();mediaContext.invalidate();GameMode=gameData.GameMode=0;inputEnable=1;newWeek=gameData.newWeek=0;
   randomEvent=battleEvent=0;currentRandomEvent=currentBattleEvent=currentSpecialEvent=null;isStoryExpanded=false;currentPage=0;actionPoints=3;
   const initial='公开开场。|山门|09:00|萧白瑚:平静|none';renderMainText(initial);storageService.replaceUIConversation([{id:'before',role:'assistant',content:initial}]);applyLayoutMode(1);
   apiService.updateConfig({endpoint:'https://model.example/v1',apiKey:'fixture',model:'fixture',streamMode:'non-stream',toolOutputEnabled:false,corsProxyEnabled:true,corsProxyUrl:'https://proxy.example/'});
   await speechService.saveConfig({provider:{kind:'fish-drama3',apiKey:'fixture',speed:1,model:'s3-pro-free',sceneD3:false,concurrency:4}});await speechRound.savePreferences({enabled:true});
   const lines=['D','M','D','M'].map((id,i)=>`「第${i+1}句。」【${id}；平静】|山门|12:00|萧白瑚:平静|none`);
   const content='<MAIN_TEXT>'+lines.join('\n')+'</MAIN_TEXT><SUMMARY>公开摘要。</SUMMARY><SIDE_NOTE>{"时间":"12:00","用户":{"位置变动":"none"}}</SIDE_NOTE>';
   window.fetch=async(u,o)=>{
    const url=new URL(u,location.href);if(url.origin===location.origin)return realFetch(u,o);
    const target=url.searchParams.get('target');if(target==='https://model.example/v1/chat/completions')return Response.json({choices:[{message:{content},finish_reason:'stop'}]});
    if(target!=='https://api.fish.audio/v1/tts')throw Error('fixture only');
    const n=Number(JSON.parse(o.body).text.match(/第(\d)句/)[1]);log('request',{n,model:new Headers(o.headers).get('model')});
    const response=await realFetch('/tone/'+n);log('response',{n});return response;
   };
   const create=URL.createObjectURL,urls=new Map(),play=HTMLMediaElement.prototype.play;
   URL.createObjectURL=function(blob){const url=create.call(URL,blob);if(blob.type.startsWith('audio'))urls.set(url,digest(blob));return url};
   HTMLMediaElement.prototype.play=function(){const hash=urls.get(this.src);if(hash){this.volume=.06;for(const type of ['playing','ended','error','pause'])this.addEventListener(type,async()=>{const hiddenNow=document.hidden,time=this.currentTime;log(type,{n:hashes.indexOf(await hash)+1,hiddenNow,time,page:currentPage})},{once:true,capture:true})}return play.call(this)};
   addEventListener('speech-background-change',e=>log('progress',{phase:e.detail.phase,done:e.detail.done}));
   const save=autoSave;window.autoSave=async(...args)=>{await save(...args);log('save')};
   document.getElementById('free-action-input').value='公开行动';click('#stage-input');click('#free-action-send-btn');
   await wait(()=>storageService.loadUIConversation().at(-1)?.roundSpeech&&!pipeline.isBusy()&&inputEnable===1);log('unlocked');
   const step=async i=>{const s='.stage-line button:'+(i>currentPage?'last':'first')+'-child';click(s);if(currentPage!==i)click(s);await wait(()=>currentPage===i&&document.querySelector('.stage-line p')?.innerText.includes(`第${i+1}句`),3000);log('page',{i})};
   const seen=(t,n)=>events.some(e=>e.type===t&&e.n===n);
   if(mode==='stage'){
    await step(1);await wait(()=>seen('ended',2));await step(2);await wait(()=>seen('ended',3));
   }
   await wait(()=>events.some(e=>e.phase==='complete')&& !document.hidden,mode==='screen'?90000:29000);
   if(mode==='stage'){
    await step(1);await step(0);await wait(()=>seen('ended',1));await step(1);
    await wait(()=>document.querySelector('#stage-voice:not([hidden])[aria-pressed="false"]'));click('#stage-voice');await wait(()=>events.filter(e=>e.type==='ended').length===4);
   }else{
    await new Promise(r=>setTimeout(r,1000));const btn=document.getElementById('stage-voice');const m=storageService.loadUIConversation().at(-1);
    log('resumed',{buttonHidden:btn.hidden,pressed:btn.getAttribute('aria-pressed'),disabled:btn.disabled,page:currentPage,display:document.querySelector('.stage-line p')?.innerText,bindings:(await speechRound.replay(m,m.presentationPlan,null))?.units.length});
    if(btn.hidden)throw Error('cache ready but replay hidden');
    if(!seen('playing',1)){await wait(()=>document.querySelector('#stage-voice:not([hidden])[aria-pressed="false"]'));log('manual');click('#stage-voice')}
    await wait(()=>seen('ended',1));
   }
   const turns=await speechStore.listTurns('main');log('done',{cache:turns[0]?.availableClips?.length,replies:storageService.loadUIConversation().filter(m=>m.roundSpeech).length});
  }catch(e){log('failure',{reason:String(e.message).slice(0,130)})}};
 });
}
const upstream=await startTestServer({gameRoot:workspace});
let d,local;const requests=[];
try{
 d=await connect();
 local=await loopback(async(req,res)=>{
  try{
   const path=new URL(req.url,'http://127.0.0.1').pathname;
   if(req.method!=='GET'||req.headers.host!==new URL(local.url).host){res.writeHead(403).end();return}
   if(/^\/tone\/[1-4]$/.test(path)){const n=Number(path.at(-1));requests.push(n);await delay(mode==='stage'?[6400,1600,3600,600][n-1]:2300+n*150);res.writeHead(200,{'content-type':'audio/mpeg','cache-control':'no-store'}).end(data[n-1]);return}
   const file=await fetch(upstream.origin+path);let bytes=Buffer.from(await file.arrayBuffer());
   if(path==='/index.html'){
    const html=bytes.toString('utf8');const code=`<script>(${boot})(${JSON.stringify(payload).replaceAll('<','\\u003c')},${JSON.stringify(hashes)},${JSON.stringify(mode)})</script>`;
    bytes=Buffer.from(html.replace(/<head[^>]*>/i,m=>m+code));
   }
   res.writeHead(file.status,{'content-type':file.headers.get('content-type')||'application/octet-stream','cache-control':'no-store','content-security-policy':"default-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval'; connect-src 'self' blob: data:; form-action 'none'"});res.end(bytes);
  }catch{res.writeHead(500).end()}
 });
 await d.evaluate(url=>{
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)||!document.querySelector('#start-menu')?.offsetWidth||document.hidden)throw Error('must be on visible game title');
  const f=document.createElement('iframe');f.id='device-qa-frame';f.allow='autoplay';f.style.cssText='position:fixed;inset:0;z-index:2147483647;display:block;width:100vw;height:100vh;border:none;background:#222';
  f.src=url+'/index.html?intent=loadSave&saveId=qa-device';const receive=e=>{if(e.origin===url&&e.source===f.contentWindow&&e.data?.test==='tts-qa')f.qa=e.data.events};
  f.release=()=>{window.removeEventListener('message',receive);f.remove()};window.addEventListener('message',receive);document.body.append(f);
 },local.url);
 let switched=false,events=[];const start=Date.now();
 while(Date.now()-start<(mode==='screen'?100000:48000)){
  await delay(180);events=await d.evaluate(()=>document.getElementById('device-qa-frame')?.qa||[]);
  if(mode!=='stage'&&!switched&&requests.length===4&&events.some(e=>e.type==='unlocked')){
   switched=true;assert.ok(adb('shell','dumpsys','window').split('\n').some(l=>l.includes('mCurrentFocus=')&&l.includes('com.jihaitang.jxz')));
   adb('shell','input','keyevent',mode==='home'?'KEYCODE_HOME':'KEYCODE_SLEEP');await delay(4600);
   if(mode==='home')adb('shell','am','start','-W','-n','com.jihaitang.jxz/.MainActivity','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER');else adb('shell','input','keyevent','KEYCODE_WAKEUP');
  }
  if(['failure','done'].includes(events.at(-1)?.type))break;
 }
 console.log(JSON.stringify({mode,requests,events,sameProcess:adb('shell','pidof','com.jihaitang.jxz')===d.pid}));
 assert.equal(events.at(-1)?.type,'done');assert.equal(events.at(-1).cache,4);assert.equal(events.at(-1).replies,1);
 assert.deepEqual([...requests].sort(),[1,2,3,4]);assert.equal(events.filter(e=>e.type==='save').length,1);
 assert.ok(events.filter(e=>e.type==='request').every(e=>e.model==='s3-pro-free'));
 assert.ok(events.find(e=>e.type==='unlocked').ms<events.find(e=>e.type==='response').ms);
 assert.equal(events.filter(e=>e.type==='unhandled'||e.type==='error'||(e.type==='playing'&&e.hiddenNow)).length,0);
 if(mode!=='stage'){assert.ok(switched);assert.ok(events.some(e=>e.type==='visibility'&&e.hidden));assert.ok(events.some(e=>e.type==='visibility'&&!e.hidden))}
 assert.equal(events.filter(e=>e.type==='ended'&&e.time>0).length,mode==='stage'?4:1);
 assert.ok(!events.some(e=>e.type==='manual'&&mode!=='stage'));
 assert.deepEqual(events.filter(e=>e.type==='playing').map(e=>e.n),mode==='stage'?[2,3,1,2]:[1]);
}finally{
 if(d&&local){await d.evaluate(url=>document.getElementById('device-qa-frame')?.contentWindow.postMessage('cleanup',url),local.url).catch(()=>{});await delay(200);await d.evaluate(()=>document.getElementById('device-qa-frame')?.release()).catch(()=>{})}
 local?.close();await upstream.close();d?.close();
}
