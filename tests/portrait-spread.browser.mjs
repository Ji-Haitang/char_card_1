import assert from 'node:assert/strict';
import path from 'node:path';
import { launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace } from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const portrait = { width: 390, height: 844, isMobile: true, hasTouch: true };
const landscape = { ...portrait, width: 844, height: 390 };
const pageDots = '#page-indicator .page-dot';
const expectedParagraphs = Array.from({ length: 18 }, (_, index) => index + 1);
const story = expectedParagraphs.map(number => {
    const minute = String(number - 1).padStart(2, '0');
    const cast = number % 2 ? '萧白瑚:平静' : '钱塘君:平静';
    return `公开样例第${number}段，山路渐渐安静下来。|演武场|10:${minute}|${cast}|none`;
}).join('\n');

function readCurrentParagraphs(page) {
    return page.$eval('#story-text', element => {
        const style = getComputedStyle(element);
        return [element.innerText, style.fontSize, style.lineHeight, style.textAlign];
    });
}

const server = await startTestServer({ gameRoot: workspace });
let browser;
let session;
try {
    browser = await launchBrowser();
    session = await newGameContext(browser, server, {
        payload: await json(path.join(fixturesRoot, 'saves/map.json')),
        channel: 'portrait-folio',
        viewport: portrait,
    });
    await startGame(session, server);
    const page = session.page;
    await page.evaluate(source => {
        closeModal();
        applyLayoutMode(0);
        GameMode = 0;
        renderMainText(source);
        galPresentation.exit({ curtain: false });
        currentPage = 0;
        updateStoryDisplay();
    }, story);

    // 从第一页读到最后一页：合页后每段仍按原顺序出现一次。
    const frames = await page.evaluate(() => storyPages.length);
    const pages = await page.$$eval(pageDots, dots => dots.length);
    const seen = [];
    for (let i = 0; i < pages; i++) {
        const numbers = await page.$eval('#story-text', el => Array.from(el.textContent.matchAll(/第(\d+)段/g), m => Number(m[1])));
        seen.push(...numbers);
        if (i + 1 < pages) {
            const from = await page.evaluate(() => currentPage);
            await page.click('#story-next-btn');
            await page.waitForFunction(start => galPresentation.isPlaying() && currentPage > start, {}, from);
        }
    }
    assert.deepEqual(seen, expectedParagraphs);
    assert.ok(pages < frames);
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


    // 停在中途旋屏，两种布局继续读同一原帧。
    const anchor = await page.evaluate(() => currentPage);
    for (const [viewport, mode] of [[landscape, 1], [portrait, 0]]) {
        await page.setViewport(viewport);
        await page.evaluate(layout => {
            applyLayoutMode(layout);
            updateStoryDisplay();
        }, mode);
        assert.equal(await page.evaluate(() => currentPage), anchor);
        if (mode === 1) assert.equal(await page.$$eval(pageDots, dots => dots.length), frames);
    }

    // 在同一页从操作切到演出，对比玩家实际读到的段落及其排版。
    await page.evaluate(() => {
        galPresentation.exit({ curtain: false });
        currentPage = 0;
        updateStoryDisplay();
    });
    const operationPage = await readCurrentParagraphs(page);
    await page.click('.story-content-wrapper');
    await page.waitForFunction(() => galPresentation.isPlaying());
    await page.evaluate(() => updateStoryDisplay());
    assert.equal(await page.$$eval(pageDots, dots => dots.length), pages);
    assert.deepEqual(await readCurrentParagraphs(page), operationPage);
    const markerHidden = await page.evaluate(() => !stripInlineSpeechMarkers('完整正文。【D；' + '长'.repeat(25) + '】|山门|10:00|none|none').includes('【'));
    assert.ok(markerHidden);
    console.log(`${frames} 帧 → ${pages} 页；正文次序、旋屏锚点、两态排版及末标隐藏通过。`);
} finally {
    await session?.close();
    await browser?.close();
    await server.close();
}
