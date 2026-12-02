import assert from 'node:assert/strict';
import path from 'node:path';
import {launchBrowser,newGameContext,startGame,json,fixturesRoot,workspace} from '../scene3d/scripts/test-support.mjs';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';

const server=await startTestServer({gameRoot:workspace}),browser=await launchBrowser();
let session;
try{
  session=await newGameContext(browser,server,{
    payload:await json(path.join(fixturesRoot,'saves/map.json')),
    channel:'portrait-folio',
    viewport:{width:390,height:844,isMobile:true,hasTouch:true},
  });
  await startGame(session,server);
  const page=session.page;
  const before=await page.evaluate(()=>{
    closeModal();
    applyLayoutMode(0);
    GameMode=0;
    renderMainText(Array.from({length:18},(_,i)=>
      `公开样例第${i+1}段，山路渐渐安静下来。|演武场|10:${String(i).padStart(2,'0')}|${i%2?'钱塘君':'萧白瑚'}:平静|none`
    ).join('\n'));
    galPresentation.exit({curtain:false});
    currentPage=0;
    updateStoryDisplay();
    return {frames:storyPages.length,dots:document.querySelectorAll('#page-indicator .page-dot').length};
  });

  const seen=[];
  for(let i=0;i<before.dots;i++){
    seen.push(...await page.$eval('#story-text',node=>
      Array.from(node.textContent.matchAll(/第(\d+)段/g),match=>+match[1])
    ));
    if(i+1<before.dots){
      const from=await page.evaluate(()=>currentPage);
      await page.click('#story-next-btn');
      await page.waitForFunction(start=>galPresentation.isPlaying()&&currentPage>start,{},from);
    }
  }
  assert.deepEqual(seen,Array.from({length:18},(_,i)=>i+1));
  assert.ok(before.dots<before.frames);
  console.log('PASS portrait arrows preserve spread grouping and enter GAL');

  // 页码点从操作态进入对应 spread 的首帧演出。
  await page.evaluate(()=>{galPresentation.exit({curtain:false});currentPage=0;updateStoryDisplay();});
  await page.click('#page-indicator .page-dot:nth-child(2)');
  await page.waitForFunction(()=>galPresentation.isPlaying()&&currentPage>0);
  const dotPage=await page.evaluate(()=>currentPage);
  assert.ok(dotPage>0);
  console.log('PASS portrait page dots enter GAL at the selected spread');

  // 正文右侧点击向后翻，左侧点击向前翻；两边都应进入对应帧。
  await page.evaluate(()=>{galPresentation.exit({curtain:false});currentPage=0;updateStoryDisplay();});
  const textRect=()=>page.$eval('#story-text',node=>{
    const rect=node.getBoundingClientRect();
    return {left:rect.left,top:rect.top,width:rect.width,height:rect.height};
  });
  let rect=await textRect();
  await page.mouse.click(rect.left+rect.width*0.9,rect.top+rect.height*0.5);
  await page.waitForFunction(()=>galPresentation.isPlaying()&&currentPage>0);
  const rightPage=await page.evaluate(()=>currentPage);

  const lastSpread=await page.evaluate(()=>{
    galPresentation.exit({curtain:false});
    const node=document.getElementById('story-text');
    const spreads=layoutPortraitSpread(node,node.parentElement);
    currentPage=spreads[spreads.length-1].first;
    updateStoryDisplay();
    return currentPage;
  });
  rect=await textRect();
  await page.mouse.click(rect.left+rect.width*0.1,rect.top+rect.height*0.5);
  await page.waitForFunction(start=>galPresentation.isPlaying()&&currentPage<start,{},lastSpread);
  const leftPage=await page.evaluate(()=>currentPage);
  assert.ok(rightPage>0&&leftPage<lastSpread);
  console.log('PASS portrait left/right text zones enter GAL in the selected direction');

  const anchor=await page.evaluate(()=>currentPage);
  await page.setViewport({width:844,height:390,isMobile:true,hasTouch:true});
  await page.evaluate(()=>{applyLayoutMode(1);updateStoryDisplay();});
  assert.equal(await page.evaluate(()=>currentPage),anchor);
  assert.equal(await page.$$eval('#page-indicator .page-dot',nodes=>nodes.length),before.frames);
  await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
  await page.evaluate(()=>{applyLayoutMode(0);updateStoryDisplay();});
  assert.equal(await page.evaluate(()=>currentPage),anchor);
  console.log('PASS rotation retains the current frame anchor');

  await page.evaluate(()=>{galPresentation.exit({curtain:false});currentPage=0;updateStoryDisplay();});
  const readParagraphs=()=>page.$eval('#story-text',node=>{
    const style=getComputedStyle(node);
    return [node.innerText,style.fontSize,style.lineHeight,style.textAlign];
  });
  const operationPage=await readParagraphs();
  await page.click('.story-content-wrapper');
  await page.waitForFunction(()=>galPresentation.isPlaying());
  await page.evaluate(()=>updateStoryDisplay());
  const grouped=await page.$$eval('#page-indicator .page-dot',nodes=>nodes.length);
  assert.equal(grouped,before.dots,'演出与操作的分页应一致');
  assert.deepEqual(await readParagraphs(),operationPage,'两态当前页的段落与排版应一致');
  assert.ok(await page.evaluate(()=>!stripInlineSpeechMarkers('完整正文。【D；'+'长'.repeat(25)+'】|山门|10:00|none|none').includes('【')));
  console.log('PASS center entry remains available; GAL spread layout and marker cleanup stay intact');
}finally{
  if(session)await session.close();
  await browser.close();
  await server.close();
}
