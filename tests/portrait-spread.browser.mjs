import assert from 'node:assert/strict';
import path from 'node:path';
import {launchBrowser,newGameContext,startGame,json,fixturesRoot,workspace} from '../scene3d/scripts/test-support.mjs';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';
const server=await startTestServer({gameRoot:workspace}),browser=await launchBrowser();let s;
try{
 s=await newGameContext(browser,server,{payload:await json(path.join(fixturesRoot,'saves/map.json')),channel:'portrait-folio',viewport:{width:390,height:844,isMobile:true,hasTouch:true}});
 await startGame(s,server);const p=s.page;
 const before=await p.evaluate(()=>{closeModal();applyLayoutMode(0);GameMode=0;renderMainText(Array.from({length:18},(_,i)=>`公开样例第${i+1}段，山路渐渐安静下来。|演武场|10:${String(i).padStart(2,'0')}|${i % 2 ? '钱塘君:平静' : '萧白瑚:平静'}|none`).join('\n'));galPresentation.exit({curtain:false});currentPage=0;updateStoryDisplay();return {frames:storyPages.length,dots:document.querySelectorAll('#page-indicator .page-dot').length};});
 const seen=[];for(let i=0;i<before.dots;i++){seen.push(...await p.$eval('#story-text',n=>Array.from(n.textContent.matchAll(/第(\d+)段/g),m=>+m[1])));if(i+1<before.dots)await p.click('#story-next-btn');}
 assert.deepEqual(seen,Array.from({length:18},(_,i)=>i+1));assert.ok(before.dots<before.frames);await p.click('#story-prev-btn');await p.click('#page-indicator .page-dot');assert.equal(await p.evaluate(()=>currentPage),0);console.log('Portrait:',before,'all paragraphs visited once');
 await p.click('#story-next-btn');const anchor=await p.evaluate(()=>currentPage);
 await p.setViewport({width:844,height:390,isMobile:true,hasTouch:true});await p.evaluate(()=>{applyLayoutMode(1);updateStoryDisplay();});
 assert.equal(await p.evaluate(()=>currentPage),anchor);assert.equal(await p.$$eval('#page-indicator .page-dot',ns=>ns.length),before.frames);
 await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true});await p.evaluate(()=>{applyLayoutMode(0);updateStoryDisplay();});assert.equal(await p.evaluate(()=>currentPage),anchor);console.log('PASS rotation keeps frame anchor');
 const readParagraphs = () => p.$eval('#story-text', el => {
     const style = getComputedStyle(el);
     return [el.innerText, style.fontSize, style.lineHeight, style.textAlign];
 });
 const operationPage = await readParagraphs();
 await p.click('.story-content-wrapper');await p.waitForFunction(()=>galPresentation.isPlaying());await p.evaluate(()=>updateStoryDisplay());const grouped=await p.$$eval('#page-indicator .page-dot',dots=>dots.length);assert.equal(grouped, before.dots, '演出与操作的分页应一致');
 assert.deepEqual(await readParagraphs(), operationPage, '两态当前页的段落与排版应一致');assert.ok(await p.evaluate(()=>!stripInlineSpeechMarkers('完整正文。【D；'+'长'.repeat(25)+'】|山门|10:00|none|none').includes('【')));console.log('PASS portrait GAL spreads:',grouped,'and long marker is hidden');
}finally{if(s)await s.close();await browser.close();await server.close();}
