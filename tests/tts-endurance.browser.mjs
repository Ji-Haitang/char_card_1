import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
const line='「同文校验。」【D；平静】|山门|12:00|萧白瑚:平静|none';
await withPublicRound([line],async p=>{
    const cdp=await p.createCDPSession();
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.evaluate(()=>{
        const origin=Date.now(),start=performance.now();
        Date.now=()=>origin+Math.floor(performance.now()-start);
        const original=window.fetch;
        window.qa={calls:0,phases:[],errors:0,playing:0,created:0,revoked:0,audio:[]};
        const play=HTMLMediaElement.prototype.play,make=URL.createObjectURL,revoke=URL.revokeObjectURL;
        const urls=new Set();
        URL.createObjectURL=function(blob){const u=make.call(URL,blob);if(blob.type?.startsWith('audio/')){urls.add(u);qa.created++}return u};
        URL.revokeObjectURL=function(u){if(urls.delete(u))qa.revoked++;revoke.call(URL,u)};
        HTMLMediaElement.prototype.play=function(...args){if(urls.has(this.src)){
            qa.audio.push(new WeakRef(this));this.addEventListener('playing',()=>qa.playing++,{once:true});
        }return play.apply(this,args)};
        addEventListener('speech-background-change',e=>qa.phases.push(e.detail.phase));
        window.fetch=async (url,o)=>{
            if(new URL(url,location.href).searchParams.get('target')==='https://api.fish.audio/v1/tts'){
                qa.calls++;
                if(new Headers(o.headers).get('model')!=='s3-pro-free')qa.errors++;
                if(qa.i===7)return new Response('',{status:503});
            }
            return original(url,o);
        };
    });
    const success=[];let calls=0;
    const rounds=Number(process.argv[2]||20);
    assert.ok(Number.isInteger(rounds)&&rounds>=20);
    for(let i=1;i<=rounds;i++){
        const enabled=!process.argv.includes('--silent-control')&&i%5!==0;
        await p.evaluate(async ({i,enabled})=>{
            qa.i=i;qa.phases=[];
            await speechService.saveConfig({provider:{kind:'fish-drama3',model:'s3-pro-free',sceneD3:false,concurrency:[1,4,8][i%3]}});
            speechTurn.setBackgroundPolicy(['stop','priority','continue'][i%3]);
            await speechRound.savePreferences({enabled});
        },{i,enabled});
        if(i===1){await p.click('#stage-input');await p.click('#free-action-send-btn')}
        else await p.evaluate(text=>pipeline.handleSpecialEvent({name:'同文',id:crypto.randomUUID(),text},'同文'),`<MAIN_TEXT>${line}</MAIN_TEXT><SUMMARY>公开摘要。</SUMMARY><SIDE_NOTE>{"时间":"12:00","用户":{"位置变动":"none"}}</SIDE_NOTE>`);
        await p.waitForFunction(n=>!pipeline.isBusy()&&storageService.loadUIConversation().filter(m=>m.role==='assistant'&&m.content.includes('同文校验')).length===n,{timeout:10000},i);
        if(enabled){
            calls++;
            await p.waitForFunction(phase=>!pipeline.isBusy()&&qa.phases.at(-1)===phase,{timeout:8000},i===7?'failed':'complete');
        }
        const state=await p.evaluate(async i=>{
            const m=storageService.loadUIConversation().at(-1);
            if(i===9||i===16){loadSaveSlot(await storageService.createSave('test'+i));closeModal();if(storageService.loadUIConversation().at(-1).id!==m.id)throw Error('load mismatch')}
            return {i,calls:qa.calls,errors:qa.errors,id:m.roundSpeech?.audioTurnId,phase:qa.phases.at(-1),cache:(await speechStore.listTurns('main')).map(t=>t.turnId)};
        },i);
        if(enabled&&i!==7)success.push(state.id);
        if(i%10===0){
            await cdp.send('HeapProfiler.collectGarbage');
            state.media=await p.evaluate(()=>({created:qa.created,revoked:qa.revoked,playing:qa.playing,live:new Set(qa.audio.map(r=>r.deref()).filter(Boolean)).size}));
            state.dom=await cdp.send('Memory.getDOMCounters');
        }
        const {usedSize}=await cdp.send('Runtime.getHeapUsage');
        console.log(JSON.stringify({...state,usedSize}));
        assert.equal(state.calls,calls);assert.equal(state.errors,0);
        assert.deepEqual(state.cache,success.slice(-10).reverse());
        assert.equal(new Set(success).size,success.length);
    }
    assert.deepEqual(errors,[]);
});
