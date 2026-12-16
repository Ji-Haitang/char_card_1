import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';
import {workspace,fixturesRoot,json,launchBrowser,newGameContext,startGame} from '../scene3d/scripts/test-support.mjs';
const server=await startTestServer({gameRoot:workspace}), browser=await launchBrowser();
let session;
try {
    session=await newGameContext(browser,server,{payload:await json(path.join(fixturesRoot,'saves/map.json')),channel:'stage-stream',viewport:{width:844,height:390},scene3dPreferences:{schema:2,enabled:false}});
    const p=session.page;
    p.setDefaultTimeout(8000);
    await startGame(session,server);
    await p.evaluate(async bytes=>{
        closeModal();mediaContext.invalidate();applyLayoutMode(1);GameMode=gameData.GameMode=0;newWeek=0;inputEnable=1;currentRandomEvent=currentBattleEvent=currentSpecialEvent=null;
        const source='木门开了。|山门|09:00|萧白瑚:平静|none';
        storageService.replaceUIConversation([{id:'before',role:'assistant',content:source}]);renderMainText(source);
        apiService.updateConfig({endpoint:'https://model.example/v1',apiKey:'fixture',model:'fixture',streamMode:'stream',corsProxyEnabled:true,corsProxyUrl:'https://proxy.example/'});
        await speechService.saveConfig({provider:{kind:'fish-drama3',apiKey:'fixture',speed:1},voices:{D:{kind:'fish-drama3',speakerId:'voice-D',version:'1'}}});
        await speechRound.savePreferences({enabled:true});
        const native=window.fetch;
        const gate=new Promise(resolve=>window.releaseVoice=resolve);
        window.fetch=async function(url,o){
            const u=new URL(String(url),location.href);
            if(u.origin!=='https://proxy.example')return native.call(this,url,o);
            if(u.searchParams.get('target')==='https://api.fish.audio/v1/tts'){
                await gate;
                return new Response(new Uint8Array(bytes),{headers:{'content-type':'audio/mpeg'}});
            }
            return new Response(new ReadableStream({start(controller){
                const write=data=>controller.enqueue(new TextEncoder().encode(`data: ${data}\n\n`));
                window.chunk=content=>write(JSON.stringify({choices:[{delta:{content}}]}));
                window.finish=()=>{write(JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]}));write('[DONE]');controller.close();};
                window.tail='【D；轻声】|山门|12:30|萧白瑚:平静|none\n';
                chunk('<MAIN_TEXT>第一');
            }}),{headers:{'content-type':'text/event-stream'}});
        };
    },Array.from(await readFile(new URL('./scene3d/fixtures/audio/silence.mp3',import.meta.url))));
    await p.click('#stage-input');await p.keyboard.sendCharacter('去山门');await p.click('#free-action-send-btn');
    const waitLine=line=>p.waitForFunction(expected=>document.querySelector('.stage-wait-prose')?.textContent===expected,{},line);
    await waitLine('第一');
    await p.evaluate(()=>chunk('句。'+tail+['二','三','四'].map(n=>'第'+n+'句。'+tail).join('')+'第五'));
    await waitLine('第一句。');
    for(let i=0;i<4;i++)await p.click('.stage-wait-pages button:last-child');
    await waitLine('第五');
    await p.evaluate(()=>chunk('句。'+tail+'第六句。'+tail));
    await waitLine('第五句。');
    await p.evaluate(()=>{chunk('</MAIN_TEXT><SUMMARY>山门问答。</SUMMARY><SIDE_NOTE>{"时间":"20:00","用户":{"位置变动":"none"}}</SIDE_NOTE>');finish();});
    await p.waitForFunction(()=>document.querySelector('#stream-mask.speech-preparing') && stageStory.sentence()===4);
    await p.evaluate(()=>releaseVoice());
    await p.waitForFunction(()=>!pipeline.isBusy());
    for(const index of [4,3,2]){
        if(index!==4)await p.click('.stage-line button:first-child');
        assert.equal(await p.evaluate(()=>stageStory.sentence()),index);
        await p.waitForFunction(i=>{
            const state=speechPlayer.getState();
            return state.phase==='playing' && state.view==='stage-reading' && state.unitId.startsWith(`b${i}:`);
        },{},index);
        assert.equal(await p.$eval('.stage-line p',el=>el.textContent.trim()),`第${'一二三四五六'[index]}句。`);
    }
    await p.click('.stage-line button:last-child');
    assert.equal(await p.evaluate(()=>document.querySelector('#stage-voice').getAttribute('aria-pressed')),'false');
    assert.deepEqual(session.logs.filter(l=>l.type==='pageerror'),[]);
    console.log('PASS stream, page 5, voice 5→4→3, revisit 4');
} catch(error){
    if(session)console.log(await session.page.evaluate(()=>[document.querySelector('.stage-wait-prose')?.textContent,currentStoryText,stageStory.sentence(),speechPlayer.getState(),document.body.innerText.slice(-550)]),session.logs.slice(-5));
    throw error;
} finally {if(session)await session.close();await browser.close();await server.close();}
