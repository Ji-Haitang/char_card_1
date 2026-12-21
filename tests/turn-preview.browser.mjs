import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';
import {workspace,launchBrowser,newGameContext,startGame,json,fixturesRoot} from '../scene3d/scripts/test-support.mjs';
const dir = process.argv[2];
if (dir) await mkdir(dir,{recursive:true});
const browser=await launchBrowser(), server=await startTestServer({gameRoot:workspace});
try {
 for (const [width,height,mobile] of [[1280,720,false],[720,960,false],[844,390,true],[360,740,true],[640,320,true]]) {
    const session=await newGameContext(browser,server,{payload:await json(path.join(fixturesRoot,'saves/map.json')),channel:'preview-'+width,viewport:{width,height,isMobile:mobile,hasTouch:mobile},scene3dPreferences:{schema:2,enabled:false}});
    const {page}=session;
    await startGame(session,server);
    for(const style of [0,1,2]) {
        await page.evaluate(({style,landscape})=>{
            closeModal();applyLayoutMode(landscape?1:0);applyUIStyle(uiStyle=style);
            const message='时间：第1年第1月第1周<br>季节：冬天<br>地点：天山派<br>在场NPC：唐沐梨<br>主角自由行动："去练剑<img>"'+ '长消息滚动测试'.repeat(100);
            // Hold the snapshot phase, then simulate a failed save without sending any API request.
            window.testTurn=pipeline.runTurn('processed',{previewMessage:message,prepare:()=>new Promise((_,reject)=>{window.failTestSave=()=>reject(Error('test'));})}).catch(e=>e.message);
        },{style,landscape:width>height});
        await page.waitForFunction(()=>!!window.failTestSave,{timeout:5000});
        const result=await page.evaluate(()=>{
            const card=document.querySelector('#turn-preview'), text=card.lastElementChild;
            const bounds=card.getBoundingClientRect(),mask=card.parentElement.getBoundingClientRect();
            const footer=document.querySelector('.stage-wait-footer')?.getBoundingClientRect();
            return {style:document.body.className,height:text.clientHeight,within:bounds.top>=mask.top && bounds.bottom<=(footer?.top??mask.bottom)+1 && bounds.width<=mask.width,scroll:text.scrollHeight>text.clientHeight,safe:!card.querySelector('img')&&text.textContent.startsWith('主角自由行动："去练剑<img>')&&text.textContent.includes('\n季节')};
        });
        console.log(width,style,result);
        if (dir) await page.screenshot({path:path.join(dir,`${width}-${style}.png`)});
        assert.ok(result.within&&result.scroll&&result.safe&&result.height>=32);
        if (mobile) await page.tap('.turn-preview-close');
        else await page.click('.turn-preview-close');
        assert.equal(await page.$('#turn-preview'),null);
        assert.ok(await page.evaluate(()=>pipeline.isBusy() && !!document.querySelector('#stream-mask.active:not(.has-turn-preview)')));
        assert.equal(await page.evaluate(()=>{window.failTestSave();delete window.failTestSave;return window.testTurn;}),'test');
        assert.equal(await page.$('#turn-preview'),null);
    }
    assert.equal(await page.evaluate(async()=>{
        closeModal();
        const previous=showConfirmModal;
        let confirmation='';
        try {
            lastUserMessage='时间：第1年第1月第1周<br>季节：冬天<br>地点：天山派<br>在场NPC：唐沐梨<br>主角自由行动："去练剑"';
            document.getElementById('free-action-input').value='';
            showConfirmModal=(_,body)=>{ confirmation=body; };
            await sendFreeAction();
            return confirmation.includes('去练剑')&&!confirmation.includes('季节');
        } finally {showConfirmModal=previous;}
    }),true);
    await session.close();
 }
} finally {await browser.close();await server.close();}
