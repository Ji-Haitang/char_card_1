// node tests/stage-event-preview.browser.mjs [portrait|landscape|both] [output-directory]
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';
import {workspace,fixturesRoot,json,launchBrowser,newGameContext,startGame} from '../scene3d/scripts/test-support.mjs';

const mode=process.argv[2] || 'both';
assert.ok(['portrait','landscape','both'].includes(mode));
const out=path.resolve(process.argv[3] || '.scene3d-work/event-preview');
await mkdir(out,{recursive:true});
const server=await startTestServer({gameRoot:workspace});
let browser;
try {
    browser=await launchBrowser();
    for (const orientation of mode==='both'?['portrait','landscape']:[mode]) {
        const wide=orientation==='landscape';
        const session=await newGameContext(browser,server,{
            payload:await json(path.join(fixturesRoot,'saves/map.json')),channel:`event-${orientation}`,
            viewport:wide?{width:844,height:390}:{width:390,height:844},scene3dPreferences:{schema:2,enabled:false}
        });
        const p=session.page;
        try {
            await startGame(session,server);
            await p.evaluate(wide=>{
                closeModal();mediaContext.invalidate();applyLayoutMode(wide?1:0);applyUIStyle(2);
                GameMode=gameData.GameMode=0;inputEnable=1;newWeek=0;isStoryExpanded=false;
                currentBattleEvent=currentSpecialEvent=null;
                const text=['午后的山门静悄悄的。','一名行者在石阶上停了下来。'].map(s=>s+'|山门|12:30|萧白瑚:平静|none').join('\n');
                storageService.replaceUIConversation([{id:'preview',role:'assistant',content:text}]);
                currentRandomEvent={事件类型:'选项事件',事件描述:'山门外的行者把一封信递给了你。',选项一:{描述:'替他送信',奖励:'金钱+1',成功率:'100%'},选项二:{描述:'去驿站打听收信人的下落',奖励:'声望+1',成功率:'80%'},选项三:{描述:'留下口信',奖励:'无',成功率:'100%'}};
                displayRandomEvent(currentRandomEvent);inputEnable=0;updateFreeActionInputState();renderMainText(text);
                if (wide) {
                    if (isStoryExpanded) stageStory.toggleFull();
                    const total=Number(document.querySelector('.stage-count').textContent.split('/').at(-1));
                    for(let i=1;i<total;i++) stageStory.step(1);
                } else {
                    currentPage=storyPages.length-1;updateStoryDisplay();
                }
            },wide);
            await p.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].filter(i=>i.getClientRects().length).map(i=>i.decode().catch(()=>{})));});
            await p.waitForSelector((wide?'#stage-event-tail ':'')+'#random-event-container.show',{visible:true,timeout:5000});
            await p.evaluate(async()=>{await Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getTiming().iterations)).map(a=>a.finished.catch(()=>{})));});
            const file=path.join(out,`${orientation}.png`);
            await p.screenshot({path:file});console.log(file);
            assert.equal(await p.evaluate(()=>isStoryExpanded),false);
            const buttons=await p.$$('#event-options button');
            assert.equal(buttons.length,3);
            // The portrait card scrolls internally. Verify each option after the unscrolled screenshot.
            for (const button of buttons) {
                await button.scrollIntoView();
                assert.ok(await button.evaluate(b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}));
            }
            assert.deepEqual(session.logs.filter(l=>l.type==='pageerror'),[]);
        } finally {await session.close();}
    }
} finally {await browser?.close();await server.close();}
