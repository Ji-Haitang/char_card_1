import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
const lines=Array.from({length:12},(_,i)=>`「样本${i+1}。」【${i%2?'M':'D'}；自然】|山门|12:00|萧白瑚:平静|none`);
for(const concurrency of [1,4,8]) await withPublicRound(lines, async page=>{
    await page.evaluate(async concurrency=>{
        await speechService.saveConfig({provider:{kind:'fish-drama3',model:'s3-pro-free',sceneD3:false,concurrency}});
        const start=performance.now(), ms=()=>Math.round(performance.now()-start);
        const log=window.perfLog={concurrency,peak:0,requests:[],errors:[]};
        const original=window.fetch,save=autoSave;
        let active=0;
        window.autoSave=async(...args)=>{const result=await save(...args);log.saved=ms();return result};
        const timer=setInterval(()=>{
            const latest=storageService.loadUIConversation().at(-1);
            if(latest?.role!=='assistant'||!latest.roundSpeech)return;
            log.published??=ms();
            if(!pipeline.isBusy()&&inputEnable===1&&!document.querySelector('#stage-input').disabled){log.unlocked=ms();clearInterval(timer)}
        },10);
        const play=HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play=function(...args){
            const kind=this.src.startsWith('blob:')?'blobPlaying':'otherPlaying';
            this.addEventListener('playing',()=>{log[kind]??=ms()},{once:true});
            return play.apply(this,args);
        };
        addEventListener('speech-background-change',({detail})=>{
            if(detail.phase==='running'&&detail.done)log.firstReady??=ms();
            if(detail.phase==='complete'){log.complete=ms();log.done=detail.done}
            if(detail.phase==='failed')log.errors.push(detail.phase);
        });
        window.fetch=async(url,o)=>{
            if(new URL(url,location.href).searchParams.get('target')!=='https://api.fish.audio/v1/tts')return original(url,o);
            const r={text:JSON.parse(o.body).text,model:new Headers(o.headers).get('model'),start:ms()};
            log.requests.push(r);log.peak=Math.max(log.peak,++active);
            await new Promise(r=>setTimeout(r,250));
            const response=await original(url,o);r.end=ms();active--;return response;
        };
    },concurrency);
    await page.click('#stage-input');await page.click('#free-action-send-btn');
    try{
        await page.waitForFunction(()=>perfLog.complete&&perfLog.unlocked&&perfLog.blobPlaying,{timeout:12000});
        const log=await page.evaluate(()=>perfLog);
        assert.equal(log.peak,concurrency);assert.equal(log.done,12);assert.deepEqual(log.errors,[]);
        assert.equal(log.requests.length,12);assert.equal(new Set(log.requests.map(r=>r.text)).size,12);
        assert.ok(log.requests.every(r=>r.model==='s3-pro-free'&&!/山门|12:00|none/.test(r.text)));
        assert.ok(Math.max(log.published,log.saved,log.unlocked)<Math.min(...log.requests.map(r=>r.end)));
        assert.ok(log.blobPlaying<log.complete);
    }finally{console.log(JSON.stringify(await page.evaluate(()=>perfLog)))}
});
