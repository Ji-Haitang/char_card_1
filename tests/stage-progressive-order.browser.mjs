import assert from 'node:assert/strict';
import { withPublicRound } from './voice-route-candidate.browser.mjs';
const lines=['春天','夏天','秋天'].map(t=>`「${t}来了。」【D；自然】|山门|12:00|萧白瑚:平静|none`);
await withPublicRound(lines,async page=>{
    await page.evaluate(()=>{
        const fetchOriginal=window.fetch;
        window.gates={};
        window.fetch=async (url,o)=>{
            if(new URL(String(url),location.href).searchParams.get('target')==='https://api.fish.audio/v1/tts'){
                const key=JSON.parse(o.body).text.match(/春|夏|秋/)[0];
                await new Promise(resolve=>{gates[key]=resolve});
            }
            return fetchOriginal(url,o);
        };
    });
    await page.click('#stage-input');await page.click('#free-action-send-btn');
    await page.waitForFunction(()=>Object.keys(gates).length===3);
    const release=key=>page.evaluate(k=>gates[k](),key);
    const ready=n=>page.waitForFunction(count=>speechRound.preview(currentStoryText)?.ready.size===count,{timeout:5000},n);
    try {
        await page.click('.stage-line button:last-child');
        await page.waitForFunction(()=>document.querySelector('.stage-line p')?.textContent.includes('夏天'));
        await release('夏');await ready(1);
        await page.waitForFunction(()=>publicRound.plays.length===1,{timeout:5000});
        await release('春');await ready(2);
        assert.equal(await page.evaluate(()=>publicRound.plays.length),1);
        await page.click('.stage-line button:first-child');
        await page.waitForFunction(()=>publicRound.plays.length===2,{timeout:5000});
        const ids=await page.evaluate(()=>publicRound.plays);
        assert.ok(ids[0].startsWith('b1:')&&ids[1].startsWith('b0:'));
        await page.setViewport({width:390,height:844});
        await page.evaluate(()=>{applyLayoutMode(0);currentPage=0;updateStoryDisplay();window.inlinePlayed=[];speechPlayer.subscribe(s=>{if(s.phase==='playing'&&s.view==='inline-replay')inlinePlayed.push(s.unitId)})});
        const selector='#story-text .speech-bubble-play';
        await page.waitForFunction(s=>document.querySelectorAll(s).length===2,{timeout:5000},selector);
        await page.click(selector);
        await page.waitForFunction(()=>inlinePlayed.length===1,{timeout:5000});
        assert.deepEqual(await page.evaluate(()=>[inlinePlayed[0],pipeline.isBusy(),publicRound.requests.length]),[ids[1],false,2]);
        const pendingHeight=await page.$eval('#story-text .speech-bubble-slot', slot=>{
            const row=slot.closest('.story-dialogue-row');
            if (row.dataset.frame!=='2' || row.querySelector('button') || getComputedStyle(slot).visibility!=='hidden') return 0;
            return row.getBoundingClientRect().height;
        });
        assert.ok(pendingHeight>0);
        await release('秋');
        await page.waitForFunction(()=>document.querySelectorAll('#story-text .speech-bubble-play').length===3);
        assert.equal(await page.$('#story-text .speech-bubble-slot'),null);
        assert.equal(await page.$eval('#story-text .story-dialogue-row[data-frame="2"]',row=>row.getBoundingClientRect().height),pendingHeight);
    } catch(error) {
        console.log(await page.evaluate(()=>[document.querySelector('#story-text')?.innerText,document.querySelectorAll('.story-dialogue-row').length,document.querySelectorAll('.speech-bubble-play').length,publicRound.plays,speechRound.preview(currentStoryText)?.ready.size]));throw error;
    } finally {await release('秋')}
    await page.waitForFunction(()=>!pipeline.isBusy() && !speechRound.preview(currentStoryText));
    assert.equal(await page.evaluate(()=>speechRound.preview(currentStoryText)),null);
    console.log('乱序到达、当前句自动播放、回翻及竖屏后台生成期间点播通过。');
});
