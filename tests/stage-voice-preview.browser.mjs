import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {withPublicRound} from './voice-route-candidate.browser.mjs';

const out='.scene3d-work/stage-voice';
await mkdir(out,{recursive:true});
await withPublicRound([
    '「师兄，你听见山门外的铃声了吗？」【D；自然】|山门|12:00|萧白瑚:平静|none',
    '风停了，檐下的铜铃却还在响。【NARRATOR；平叙】|山门|12:00|萧白瑚:平静|none',
],async(page,send)=>{
    await send();
    const button='.stage-line > #stage-voice';
    await page.waitForSelector(button,{visible:true,timeout:6000});
    for(const [width,height] of [[844,390],[568,320],[1024,768]]) {
        await page.setViewport({width,height});
        for(const style of [0,1,2]) {
            const theme=await page.evaluate(style=>{
                applyUIStyle(style);
                return [...document.body.classList].find(c=>c.startsWith('ui-style-')).slice(9);
            },style);
            await page.waitForFunction(s=>document.querySelector(s)?.getAttribute('aria-pressed')==='false' && !document.querySelector(s).hidden,{timeout:5000},button);
            await page.evaluate(()=>document.fonts.ready);
            assert.equal(await page.$('#stage-tools #stage-voice'),null);
            assert.ok(await page.$eval(button,b=>{
                const r=b.getBoundingClientRect(),p=b.previousElementSibling.getBoundingClientRect(),next=b.nextElementSibling.getBoundingClientRect();
                return b.previousElementSibling.matches('.stage-speaker') && b.nextElementSibling.matches('p') && p.right<=r.left && r.right<=next.left && r.bottom<=innerHeight && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
            }),`${theme}-${width}`);
            if (theme==='pixel') assert.deepEqual(await page.$eval('.stage-line',line=>
                [line.firstElementChild,line.lastElementChild].map(b=>new DOMMatrix(getComputedStyle(b,'::after').transform).a)),[-1,1]);
            await page.screenshot({path:`${out}/${theme}-${width}-voice.png`});
            await page.click('.stage-line button:last-child');
            await page.waitForSelector(button,{hidden:true});
            await page.screenshot({path:`${out}/${theme}-${width}-silent.png`});
            await page.click('.stage-line button:first-child');
            console.log(theme,width);
        }
    }
},{width:844,height:390});
