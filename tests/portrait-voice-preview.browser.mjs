import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {withPublicRound} from './voice-route-candidate.browser.mjs';

const out='.scene3d-work/portrait-voice';
await mkdir(out,{recursive:true});
const lines=[
    '「你怕吗？」【D；平静】',
    '风停了，檐下的铜铃却还在响。',
    '「听见了。你留在这里，我去看看。若是山下的商队到了，就请他们先去客房歇脚，等我回来再一起商量。」【M；自然】',
].map(line=>line+'|山门|12:00|萧白瑚:平静|none');
await withPublicRound(lines,async(page,send)=>{
    await send();
    const selector='#story-text .speech-bubble-play';
    for(const [width,height] of [[320,568],[390,844],[747,826],[768,1024]]) {
        await page.setViewport({width,height});
        for(const style of [0,1,2]) {
            const theme=await page.evaluate(style=>{
                applyLayoutMode(0);applyUIStyle(style);isStoryExpanded=true;currentPage=0;updateStoryDisplay();
                document.querySelector('.story-content-wrapper').scrollTop=0;
                return [...document.body.classList].find(c=>c.startsWith('ui-style-')).slice(9);
            },style);
            await page.waitForFunction(s=>document.querySelectorAll(s).length===2,{timeout:5000},selector);
            await page.evaluate(()=>{applyFontLevel(2);return document.fonts.ready;});
            await page.screenshot({path:`${out}/${theme}-${width}.png`});
            for (const level of [-1,2,5]) {
                await page.evaluate(level=>applyFontLevel(level),level);
                await page.waitForFunction(s=>document.querySelectorAll(s).length===2,{timeout:5000},selector);
                if(level===5 && width===390) await page.screenshot({path:`${out}/${theme}-large.png`});
                for (const button of await page.$$(selector)) {
                    await button.scrollIntoView();
                    const ok=await button.evaluate(b=>{
                        const bubble=b.closest('.story-dialogue-bubble'), r=b.getBoundingClientRect(), box=bubble.getBoundingClientRect(),name=b.previousElementSibling.getBoundingClientRect();
                        const font=el=>parseFloat(getComputedStyle(el).fontSize);
                        const ratio=font(b.previousElementSibling)/font(bubble.querySelector('.story-dialogue-body p'));
                        const label=document.createRange(); label.selectNodeContents(b.previousElementSibling);
                        const body=bubble.querySelector('.story-dialogue-body'), text=body.getBoundingClientRect();
                        const glyphs=document.createRange(); glyphs.selectNodeContents(body);
                        const ink=glyphs.getBoundingClientRect(), header=b.parentElement.getBoundingClientRect();
                        const next=bubble.parentElement.nextElementSibling?.getBoundingClientRect();
                        return ink.height>0 && ink.bottom<=box.bottom+1 && ink.right<=box.right+1 &&
                            text.top>=header.bottom-1 && text.bottom<=box.bottom+1 && (!next || next.top>=box.bottom-1) &&
                            label.getBoundingClientRect().height < font(b.previousElementSibling)*1.6 && Math.abs(ratio-1.08)<.01 && r.left>=name.right-.1 && r.right<=box.right && r.bottom<=box.bottom && box.right<=innerWidth && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                    });
                    assert.ok(ok,`${theme} ${width} level ${level}`);
                }
            }
            // 放大后重新合页，逐页检查有声气泡不丢失也不重复。
            const seen=[];
            const count=await page.evaluate(async()=>{
                isStoryExpanded=false;currentPage=0;updateStoryDisplay();
                await Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getTiming().iterations)).map(a=>a.finished.catch(()=>{})));
                await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                return portraitSpread.pages.length;
            });
            for(let n=0;n<count;n++) {
                await page.evaluate(n=>{currentPage=portraitSpread.pages[n].first;updateStoryDisplay();},n);
                const ready=await page.waitForFunction((s,n)=>{
                    const {first,last}=portraitSpread.pages[n];
                    const expected=[0,2].filter(i=>i>=first && i<=last);
                    const buttons=[...document.querySelectorAll(s)];
                    if(buttons.length!==expected.length) return false;
                    return buttons.map(b=>b.closest('[data-frame]').dataset.frame);
                },{timeout:5000},selector,n);
                seen.push(...await ready.jsonValue());
            }
            if(seen.length!==2) console.log(await page.evaluate(()=>[document.body.className,portraitSpread.pages,storyPages.length,currentPage,document.getElementById('story-text').innerText,displayedPortraitSpread===portraitSpread,portraitSpread.geometry]));
            assert.deepEqual(seen,['0','2']);
            console.log(theme,width,count);
        }
    }
    await page.evaluate(()=>{applyLayoutMode(1);updateStoryDisplay();});
    assert.equal(await page.$(selector),null);
});
