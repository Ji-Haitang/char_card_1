// node tests/pixel-river-preview.browser.mjs [output-directory]
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';
import {workspace,fixturesRoot,json,launchBrowser,newGameContext,startGame} from '../scene3d/scripts/test-support.mjs';

const out=path.resolve(process.argv[2]||'.scene3d-work/pixel-river');
await mkdir(out,{recursive:true});
const server=await startTestServer({gameRoot:workspace});
let browser;
try {
    browser=await launchBrowser();
    const shots=[];
    for(const orientation of ['portrait','landscape']) {
        const wide=orientation==='landscape';
        const session=await newGameContext(browser,server,{
            payload:await json(path.join(fixturesRoot,'saves/map.json')),channel:`river-${orientation}`,
            viewport:wide?{width:844,height:390}:{width:390,height:844},scene3dPreferences:{schema:2,enabled:false}
        });
        const p=session.page;
        try {
            await startGame(session,server);
            await p.evaluate(wide=>{
                closeModal();mediaContext.invalidate();applyLayoutMode(wide?1:0);applyUIStyle(2);
                GameMode=gameData.GameMode=0;newWeek=0;inputEnable=1;currentRandomEvent=currentBattleEvent=currentSpecialEvent=null;
                stageStory.reset();isStoryExpanded=false;currentPage=0;
            },wide);
            for(const [season,week] of [['spring',13],['summer',25],['autumn',37],['winter',45]]) {
                for(const light of ['day','night']) {
                    const file=`${orientation}-${season}-${light}.png`;
                    await p.evaluate(({week,light,file})=>{
                        const time=light==='day'?'12:00':'21:00';
                        currentWeek=gameData.currentWeek=week;
                        seasonStatus=gameData.seasonStatus=calculateSeason(currentWeek);
                        applyTurnTime({time,source:'preview'});gameData.dayNightStatus=dayNightStatus;
                        updateDateDisplay();
                        const text=`山风拂过。|山门|${time}|萧白瑚:平静|none`;
                        storageService.replaceUIConversation([{id:file,role:'assistant',content:text}]);
                        renderMainText(text);
                    },{week,light,file});
                    await p.waitForFunction(({season,light})=>{
                        const art=document.querySelector('.px-river');
                        return document.body.dataset.pxSeason===season && document.body.dataset.pxLight===light &&
                            art?.checkVisibility() && !art.classList.contains('px-covered') && !document.querySelector('#stage-event-tail .show,.modal.show,#random-event-container.show,#battle-event-container.show');
                    },{timeout:6000},{season,light});
                    const crop=await p.evaluate(async()=>{
                        await document.fonts.ready;
                        await Promise.all([...document.images].filter(i=>i.getClientRects().length).map(i=>i.decode().catch(()=>{})));
                        await Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getTiming().iterations)).map(a=>a.finished.catch(()=>{})));
                        const r=document.querySelector('.px-river').getBoundingClientRect();
                        const x=Math.max(0,Math.floor(r.left)-4),y=Math.max(0,Math.floor(r.top)-4);
                        return {x,y,w:Math.min(innerWidth,Math.ceil(r.right)+4)-x,h:Math.min(innerHeight,Math.ceil(r.bottom)+4)-y,ratio:devicePixelRatio};
                    });
                    assert.ok(crop.ratio===1 && crop.w>8 && crop.h>8,JSON.stringify(crop));
                    const png=await p.screenshot({path:path.join(out,file)});
                    shots.push({orientation,season,light,file,crop,data:Buffer.from(png).toString('base64')});
                    console.log(file,crop);
                }
            }
            assert.deepEqual(session.logs.filter(l=>l.type==='pageerror'),[]);
        } finally {await session.close();}
    }
    // Copy integer source pixels from the actual PNGs. No thumbnails or game canvas exports.
    const sheet=await browser.newPage();
    for(const mode of ['portrait','landscape','both']) {
        const data=await sheet.evaluate(async shots=>{
            const cols=[...new Set(shots.map(s=>s.orientation+' '+s.light))];
            const seasons=['spring','summer','autumn','winter'];
            const widths=cols.map(c=>Math.max(110,...shots.filter(s=>s.orientation+' '+s.light===c).map(s=>s.crop.w))+12);
            const height=Math.max(...shots.map(s=>s.crop.h))+12;
            const canvas=document.createElement('canvas');canvas.width=widths.reduce((a,b)=>a+b,76);canvas.height=32+height*4;
            const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.fillStyle='#25252a';ctx.fillRect(0,0,canvas.width,canvas.height);
            ctx.font='14px sans-serif';ctx.fillStyle='#f6e2bb';ctx.textAlign='center';
            for(const [i,s] of seasons.entries())ctx.fillText(s,38,36+(i+.5)*height);
            let x=76;
            for(const [i,col] of cols.entries()) {
                ctx.fillText(col,x+widths[i]/2,22);
                for(const shot of shots.filter(s=>s.orientation+' '+s.light===col)) {
                    const img=new Image();img.src='data:image/png;base64,'+shot.data;await img.decode();
                    const c=shot.crop;
                    ctx.drawImage(img,c.x,c.y,c.w,c.h,x+6,38+height*seasons.indexOf(shot.season),c.w,c.h);
                }
                x+=widths[i];
            }
            return canvas.toDataURL().split(',')[1];
        },shots.filter(s=>mode==='both'||s.orientation===mode));
        await writeFile(path.join(out,`${mode}-detail.png`),Buffer.from(data,'base64'));
    }
    console.log(out);
} finally {await browser?.close();await server.close();}
