import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
const line=t=>`「${t}。」【D；自然】|山门|12:00|萧白瑚:平静|none`;
const raw=t=>`<MAIN_TEXT>${line(t)}</MAIN_TEXT><SUMMARY>公开摘要。</SUMMARY><SIDE_NOTE>{"时间":"12:00","用户":{"位置变动":"none"},"剧情基调":{"基调归类":"紧张","置信度":0.98}}</SIDE_NOTE>`;
for(const policy of ['stop','priority','continue'])await withPublicRound(['旧一','旧二','旧三'].map(line),async page=>{
    await page.evaluate(async policy=>{
        await speechService.saveConfig({provider:{kind:'fish-drama3',concurrency:1}});
        speechTurn.setBackgroundPolicy(policy);
        const original=window.fetch, save=autoSave, update=bgmManager.updateByTone;
        window.logbook={calls:[],saves:[],music:[],plays:[],phases:[]};
        window.addEventListener('speech-background-change',e=>logbook.phases.push(e.detail.phase));
        speechPlayer.subscribe(s=>{if(s.phase==='playing')logbook.plays.push(s.turnId)});
        window.autoSave=async(...args)=>{await save(...args);logbook.saves.push(storageService.loadUIConversation().at(-1).roundSpeech?.draftId)};
        bgmManager.updateByTone=(...args)=>{logbook.music.push(args[0]?.基调归类||'default');return update(...args)};
        window.fetch=async(url,o)=>{
            if(new URL(url,location.href).searchParams.get('target')==='https://api.fish.audio/v1/tts'){
                const t=JSON.parse(o.body).text.match(/「(.*)。」/)[1];logbook.calls.push(t);
                if(logbook.calls.length===1)await new Promise(r=>window.releaseOld=r);
            }
            return original(url,o);
        };
    },policy);
    await page.click('#stage-input');await page.click('#free-action-send-btn');
    await page.waitForFunction(()=>window.releaseOld && !pipeline.isBusy(),{timeout:7000});
    const snapshot=()=>page.evaluate(()=>({ ...logbook, busy:pipeline.isBusy()||speechService.isBusy(),pending:speechRound.pendingState().pending,
        turns:storageService.loadUIConversation().filter(m=>m.roundSpeech).map(m=>m.roundSpeech)}));
    const initial=await snapshot();assert.deepEqual(initial.saves,[initial.turns[0].draftId]);assert.equal(initial.music.length,1);assert.equal(initial.busy,false);
    await page.evaluate(text=>pipeline.handleSpecialEvent({name:'公开事件',id:'fixture',text},'公开事件'),raw('新一'));
    const b=await snapshot();assert.equal(b.busy,false);assert.equal(b.pending,false);assert.equal(b.turns.length,2);assert.deepEqual(b.calls,['旧一']);
    assert.deepEqual(b.saves,b.turns.map(t=>t.draftId));assert.equal(b.music.at(-1),'紧张');
    await page.evaluate(()=>releaseOld());
    const expected=policy==='stop'?['旧一','新一']:policy==='priority'?['旧一','新一','旧二','旧三']:['旧一','旧二','旧三','新一'];
    await page.waitForFunction(n=>logbook.calls.length===n && logbook.phases.at(-1)==='complete' && !speechRound.preview(currentStoryText),{timeout:7000},expected.length);
    const after=await snapshot();assert.deepEqual(after.calls,expected);assert.deepEqual(after.saves,b.saves);assert.ok(!after.plays.includes(b.turns[0].audioTurnId));
    if(policy==='stop'){
        const old=b.turns[0];
        const count=()=>page.evaluate(async()=>{const record=storageService.loadUIConversation().find(m=>m.roundSpeech);const binding=await speechRound.replay(record,record.presentationPlan,null);return binding.units.length});
        assert.equal(await count(),1);
        await page.evaluate(id=>speechTurn.retryBackground(id),old.draftId);
        await page.waitForFunction(()=>logbook.phases.at(-1)==='complete',{timeout:5000});
        assert.equal(await count(),3);assert.deepEqual((await snapshot()).calls,['旧一','新一','旧二','旧三']);
        assert.deepEqual((await snapshot()).saves,b.saves);
    }
    console.log('PASS',policy,'BGM and autosave before release, no stale autoplay or duplicate payment');
});
await withPublicRound([line('失败测试')],async page=>{
    await page.evaluate(()=>{const original=window.fetch;window.fetch=(url,o)=>new URL(url,location.href).searchParams.get('target')==='https://api.fish.audio/v1/tts'?Promise.resolve(new Response('',{status:403})):original(url,o)});
    await page.click('#stage-input');await page.click('#free-action-send-btn');
    await page.waitForSelector('#speech-background[data-phase="failed"]',{timeout:6500});
    assert.deepEqual(await page.evaluate(()=>[pipeline.isBusy(),speechRound.pendingState().pending,!!document.querySelector('#speech-round-decision-modal'),storageService.loadUIConversation().at(-1).role]),[false,false,false,'assistant']);
    console.log('PASS provider 403 does not block story');
});
