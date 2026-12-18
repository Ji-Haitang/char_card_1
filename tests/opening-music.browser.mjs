import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';
await withPublicRound([],async page=>{
    const state=await page.evaluate(async()=>{
        const player=document.querySelector('#bgm-player');
        bgmManager.init(player);bgmManager.stop();gameData.bgmName='';bgmManager.setEnabled(true);
        window.starts=0;
        player.addEventListener('playing',()=>starts++);
        const old=window.fetch;
        window.fetch=async(url,opts)=>{
            if(new URL(url,location.href).searchParams.get('target')==='https://api.fish.audio/v1/tts')await new Promise(r=>window.releaseVoice=r);
            return old(url,opts);
        };
        const raw='<MAIN_TEXT>「第一句。」【D；自然】|山门|12:00|萧白瑚:平静|none</MAIN_TEXT><SUMMARY>公开摘要。</SUMMARY><SIDE_NOTE>{"时间":"12:00","用户":{"位置变动":"none"}}</SIDE_NOTE>';
        window.opening=pipeline.handleOpening(raw);
        return player.id;
    });
    assert.equal(state,'bgm-player');
    try{
        await page.waitForFunction(()=>window.releaseVoice && starts===1,{timeout:6000});
        const before=await page.evaluate(()=>[pipeline.isBusy(),gameData.bgmName,bgmManager.getPlayingPath()]);
        assert.deepEqual(before.slice(0,2),[false,before[2]]);assert.ok(before[2]);
        await page.evaluate(()=>{releaseVoice();return opening});
        assert.deepEqual(await page.evaluate(()=>[starts,gameData.bgmName,bgmManager.getPlayingPath()]),[1,before[2],before[2]]);
        await page.waitForFunction(()=>publicRound.requests.length===1 && !speechRound.preview(currentStoryText));
        assert.equal(await page.evaluate(()=>starts),1);
        console.log('PASS BGM playing before first TTS reply, committed and unlocked without replay');
    }catch(e){console.log(await page.evaluate(()=>[typeof window.releaseVoice,starts,bgmManager.getPlayingPath(),document.querySelector('#bgm-player').error?.message]));throw e}
});
