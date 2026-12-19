// node tests/tts-play.browser.mjs [slow|fast|reject|portrait] [次数]
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
const tones=JSON.parse(execFileSync('python',['-c',`
import io,json,base64,numpy as np,soundfile as sf
t=np.arange(9600)/24000
out=[]
for hz in [330,440,550,660]:
 b=io.BytesIO();sf.write(b,0.1*np.sin(2*np.pi*hz*t),24000,format='MP3');out.append(base64.b64encode(b.getvalue()).decode())
print(json.dumps(out))`]));
async function setup({tones,mode,delays}) {
    await speechService.saveConfig({provider:{kind:'fish-drama3',concurrency:4,model:'s3-pro-free',sceneD3:false}});
    const data=tones.map(t=>Uint8Array.from(atob(t),c=>c.charCodeAt(0)));
    const hash=async buf=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),x=>x.toString(16).padStart(2,'0')).join('');
    const hashes=await Promise.all(data.map(hash));
    const ctx=new OfflineAudioContext(1,9600,24000);
    for(const d of data) await ctx.decodeAudioData(d.buffer.slice(0));
    let start=performance.now(), reject=mode==='reject';
    const log=window.events=[];
    const record=window.mark=(type,extra={})=>{
        const e={ms:Math.round(performance.now()-start),type,page:currentPage,...extra};log.push(e);return e;
    };
    window.voices=['D','M'].map(id=>speechVoiceDefaults.create()[id].speakerId);
    window.names=['D','M'].map(id=>npcs[id].name);
    const urls=new Map(),create=URL.createObjectURL;
    URL.createObjectURL=function(blob){
        const url=create.call(URL,blob);
        if(blob.type?.startsWith('audio')){
            const info={};urls.set(url,info);
            blob.arrayBuffer().then(hash).then(h=>Object.assign(info,{n:hashes.indexOf(h)+1,sha:h}));
        }
        return url;
    };
    const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(){
        const clip=urls.get(this.src);
        if(!clip)return play.call(this);
        if(mode==='repeat'){
            const previous=window.lastTestAudio;
            if(previous&&!previous.paused)record('overlap');
            window.lastTestAudio=this;
            this.addEventListener('emptied',()=>record('emptied',{clip,paused:this.paused,src:this.getAttribute('src')}),{once:true});
        }
        const note=type=>record(type,{clip,time:this.currentTime});
        for(const event of ['playing','timeupdate','pause','ended','error'])this.addEventListener(event,()=>note(event),true);
        note('attempt');
        const promise=reject?Promise.reject(new DOMException('fixture','NotAllowedError')):play.call(this);
        reject=false;
        return promise.then(x=>{note('resolved');return x},err=>{note(err.name);throw err});
    };
    const put=speechStore.putClip;
    speechStore.putClip=async(turn,c)=>{
        const entry=record('validated',{unit:c.unitId,role:c.speakerId});
        const result=await put(turn,c);
        const cache=record('cached',{unit:c.unitId});
        c.blob.arrayBuffer().then(hash).then(h=>entry.n=cache.n=hashes.indexOf(h)+1);
        return result;
    };
    const begin=speechRound.beginPreview;
    speechRound.beginPreview=(...args)=>{
        const ready=begin(...args);
        return (id,t)=>{record('onClipReady',{id});return ready(id,t)};
    };
    addEventListener('speech-round-progress',()=>{
        const p=speechRound.preview(currentStoryText);
        record('preview',{ready:p?[...p.ready]:null,bound:!!p&&p.id===storageService.loadUIConversation().at(-1)?.roundSpeech?.draftId});
    });
    addEventListener('speech-background-change',e=>record(e.detail.phase));
    const fetch0=window.fetch;
    window.fetch=async(url,o)=>{
        if(new URL(url,location.href).searchParams.get('target')!=='https://api.fish.audio/v1/tts')return fetch0(url,o);
        const {text,reference_id}=JSON.parse(o.body);
        const n=Number(text.match(/第(\d)句/)?.[1])||window.voices.indexOf(reference_id)+1;
        record('request',{n,model:new Headers(o.headers).get('model'),sha:hashes[n-1]});
        await new Promise(r=>setTimeout(r,delays[n-1]));
        record('response',{n,text:document.querySelector('.stage-line p')?.innerText??document.querySelector('#story-text').innerText});
        return new Response(data[n-1],{headers:{'content-type':'audio/mpeg'}});
    };
    window.resetClock=()=>{start=performance.now();record('send',{names,hashes})};
}
async function run(mode){
    const portrait=mode==='portrait';
    const delays=mode==='slow'?[10000,2000,5000,1000]:portrait?[400,2200,2700,3200]:[3200,700,1600,350];
    const lines=['D','M','D','M'].map((id,i)=>`「${portrait&&i<2?'同一句':`第${i+1}句`}。」【${id}；平静】|山门|12:00|萧白瑚:平静|none`);
    await withPublicRound(lines,async page=>{
        await page.evaluate(setup,{tones,mode,delays});
        try{
            await page.click('#stage-input');await page.evaluate(()=>resetClock());await page.click('#free-action-send-btn');
            await page.waitForFunction(()=>{const m=storageService.loadUIConversation().at(-1);return m?.role==='assistant'&&m.id!=='before'&&!pipeline.isBusy()&&inputEnable===1},{timeout:7000});
            await page.evaluate(()=>mark('submitted/unlocked'));
            const wait=(type,n,timeout=5000)=>page.waitForFunction((type,n)=>events.some(e=>e.type===type&&(!n||e.clip?.n===n)),{timeout},type,n);
            async function at(i){
                await page.waitForFunction(i=>currentPage===i&&document.querySelector('.stage-line p').innerText.includes(`第${i+1}句`),{timeout:1500},i);
                const state=await page.evaluate(()=>{
                    const old=document.querySelector('#story-text');
                    return mark('at',{text:document.querySelector('.stage-line p').innerText,legacy:old.innerText,legacyVisible:old.checkVisibility(),count:document.querySelector('.stage-count').innerText});
                });
                assert.equal(state.count,`${i+1} / 4`);
                if(state.legacyVisible)assert.ok(state.legacy.includes(`第${i+1}句`));
            }
            async function step(i){
                const delta=i-await page.evaluate(()=>currentPage);assert.equal(Math.abs(delta),1);
                const selector='.stage-line > '+(delta>0?':last-child':':first-child');
                await page.click(selector);
                if(await page.evaluate(()=>currentPage)!==i)await page.click(selector);
                await at(i);
            }
            if(mode==='repeat'){
                await at(0);await wait('complete');await wait('ended',1);
                for(let i=1;i<=10;i++){
                    await page.waitForSelector('#stage-voice:not([hidden])[aria-pressed="false"]',{visible:true,timeout:2000});
                    await page.click('#stage-voice');
                    await page.waitForFunction(n=>events.filter(e=>e.type==='ended'&&e.clip.n===1).length===n+1,{timeout:3000},i);
                }
                await step(1);await wait('playing',2);await step(2);await wait('emptied',2);await wait('ended',3);
                assert.ok(await page.evaluate(()=>events.some(e=>e.type==='emptied'&&e.clip.n===2&&e.paused&&e.src===null)&&!events.some(e=>e.type==='overlap')));
                for(let i=0;i<6;i++){await step(1);await step(2)}
                await page.click('#stage-full');await page.waitForFunction(()=>isStoryExpanded);
                await page.click('#stage-full');await page.waitForFunction(()=>!isStoryExpanded);
                await at(2);await step(1);
                await page.waitForSelector('#stage-voice:not([hidden])[aria-pressed="false"]',{visible:true,timeout:2000});
                await page.click('#stage-voice');await wait('ended',2);
                const log=await page.evaluate(()=>events);
                const of=t=>log.filter(e=>e.type===t);
                assert.deepEqual(of('playing').map(e=>e.clip.n),[...Array(11).fill(1),2,3,2]);
                assert.equal(of('request').length,4);assert.equal(of('error').length,0);
                assert.equal(of('ended').length,13);return;
            }
            if(mode==='legacy'){
                await at(0);
                for(const target of [1,2,1,0,1]){
                    await page.evaluate(i=>i>currentPage?nextPage():prevPage(),target);
                    await page.waitForFunction(i=>currentPage===i&&document.querySelector('#story-text').innerText.includes(`第${i+1}句`),{timeout:1500},target);
                    const state=await page.evaluate(()=>mark('legacy-step',{legacy:document.querySelector('#story-text').innerText,visible:document.querySelector('.stage-line p').innerText}));
                    if(target===1&&state.ms<1000)await page.waitForFunction(()=>events.some(e=>e.type==='cached'&&e.n===2),{timeout:3000});
                    if(target===2)await wait('complete');
                }
                return;
            }
            if(portrait){
                const rotate=async landscape=>{
                    await page.setViewport(landscape?{width:1280,height:720}:{width:390,height:844});
                    await page.evaluate(l=>{applyLayoutMode(+l);mark(l?'landscape':'portrait')},landscape);
                };
                await rotate(false);
                const bubble=i=>`#story-text .story-dialogue-row[data-frame="${i}"][data-speaker="${i%2?'M':'D'}"] .speech-bubble-play`;
                async function tap(i){
                    await page.waitForSelector(bubble(i),{visible:true,timeout:4500});
                    await page.$eval(bubble(i),b=>{const r=b.closest('.story-dialogue-row');mark('tap',{role:r.dataset.speaker,frame:r.dataset.frame,text:r.innerText})});
                    await page.click(bubble(i));await wait('ended',i+1);
                }
                await tap(0);await tap(1);await wait('complete');
                await tap(2);await tap(3);await rotate(true);await rotate(false);
                await page.waitForSelector(bubble(0),{visible:true,timeout:2500});
                await page.evaluate(()=>mark('retap'));
                await page.click(bubble(0));
                await page.waitForFunction(()=>events.some(e=>e.type==='ended'&&e.clip.n===1&&e.ms>events.find(x=>x.type==='retap').ms),{timeout:2000});
                const log=await page.evaluate(()=>events);
                const of=t=>log.filter(e=>e.type===t);
                assert.deepEqual(of('playing').slice(0,4).map(e=>e.clip.n),[1,2,3,4]);
                assert.ok(of('playing')[0].ms<of('response')[1].ms);
                assert.equal(of('request').length,4);assert.equal(of('error').length,0);
                assert.ok(of('tap').slice(0,2).every(e=>e.text.includes('同一句')));
                return;
            }
            await at(0);await step(1);
            if(mode==='reject'){
                await wait('NotAllowedError',2);await step(0);await step(1);
            }
            await wait('ended',2);await step(2);await wait('ended',3,6500);await wait('complete',0,7500);
            await step(1);await step(0);await wait('ended',1);await step(1);
            await page.waitForSelector('#stage-voice:not([hidden])[aria-pressed="false"]',{visible:true,timeout:2000});
            await page.evaluate(()=>mark('manual'));await page.click('#stage-voice');
            await page.waitForFunction(()=>events.filter(e=>e.type==='ended').length===4,{timeout:2000});
            const log=await page.evaluate(()=>events);
            const of=t=>log.filter(e=>e.type===t);
            assert.deepEqual(of('response').map(e=>e.n),[4,2,3,1]);
            assert.equal(of('response')[1].page,1);assert.match(of('response')[1].text,/第2句/);
            assert.deepEqual(of('playing').map(e=>e.clip.n),[2,3,1,2]);
            assert.deepEqual(of('playing').map(e=>e.page),[1,2,0,1]);
            assert.equal(of('request').length,4);assert.ok(of('request').every(e=>e.model==='s3-pro-free'));
            assert.ok(of('playing')[0].ms<of('response')[2].ms);
            assert.ok(of('playing')[1].ms<of('response')[3].ms);
            assert.ok(of('playing')[3].ms>=of('manual')[0].ms);
            assert.equal(of('request').at(-1).ms<of('response')[0].ms,true);
            assert.deepEqual(of('cached').map(e=>e.n),[4,2,3,1]);
            assert.equal(of('onClipReady').length,4);
            assert.equal(of('NotAllowedError').length,mode==='reject'?1:0);
            assert.equal(of('attempt').length,mode==='reject'?5:4);
            assert.equal(of('error').length,0);assert.ok(of('ended').every(e=>e.time>0));
        }finally{console.log(JSON.stringify({mode,...await page.evaluate(()=>({events,page:currentPage,text:document.querySelector('.stage-line p')?.innerText??document.querySelector('#story-text').innerText,status:document.querySelector('#stage-media-status').innerText}))}));}
    });
}
for(const mode of process.argv[2]?[process.argv[2]]:['slow','fast','reject','portrait'])for(let i=0;i<Number(process.argv[3]||(['slow','fast'].includes(mode)?3:1));i++)await run(mode);
