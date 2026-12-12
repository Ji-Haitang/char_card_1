// Real browser acceptance for continuous portraits; no LLM or TTS requests.
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';
import {artifact,workspace,launchBrowser,newGameContext,startGame,json,fixturesRoot,assertSessionSafe} from '../scene3d/scripts/test-support.mjs';

const directory=path.resolve(process.argv[2] || '开发文档/立绘演出效果验收');
await mkdir(directory,{recursive:true});
const server=await startTestServer({gameRoot:workspace}), browser=await launchBrowser();
let session;
const report={checks:[],screenshots:[],motionClips:[],transitions:[],startedAt:new Date().toISOString(),motionFrames:await mkdtemp(path.join(tmpdir(),'gal-motion-'))};
try {
    session=await newGameContext(browser,server,{payload:await json(path.join(fixturesRoot,'saves/map.json')),
        channel:'portrait-motion',viewport:{width:1440,height:900},scene3dPreferences:{schema:2,enabled:false}});
    const page=session.page;
    page.setDefaultTimeout(8000);
    await startGame(session,server);
    await page.evaluate(async()=>{
        closeModal();stageStory.reset();galPresentation.reset();
        applyLayoutMode(1);applyUIStyle(uiStyle=0);
        GameMode=gameData.GameMode=1;inputEnable=1;newWeek=0;isStoryExpanded=false;currentPage=0;
        currentRandomEvent=currentBattleEvent=null;mapLocation='天山派外堡';companionNPC=['萧白瑚','玄天青'];cgContentEnabled=false;
        delete gameData.presentationCursor;
        const raw=[
            '午后的风吹过檐角，她合上手里的账册。【NARRATOR；平叙】|商铺|12:30|萧白瑚:平静|none',
            '「你终于来了！」【D；惊讶】|商铺|12:30|萧白瑚:惊讶;玄天青:平静|none',
            '「路上耽搁了一会儿。」【M；平静】|商铺|12:30|玄天青:微笑;萧白瑚:微笑|none',
            '「下次可不许再迟到了。」【D；生气】|商铺|12:30|萧白瑚:生气;玄天青:微笑|none',
            '「那就一起出发吧。」【D；兴奋】|商铺|12:30|萧白瑚:兴奋|none',
            '她笑着往前走。街上又响起了熟悉的叫卖声。【NARRATOR；平叙】|商铺|12:30|萧白瑚:微笑|none',
            '「这就出发吗？」【D；惊讶】|商铺|12:30|萧白瑚:惊讶|none',
        ].join('\n');
        const roster=Object.entries(npcs).filter(([id])=>id!=='USER').map(([id,npc])=>({id,name:npc.name}));
        const parsed=await speechPlan.fromMainText(raw,roster,{roundProjection:true});
        const record={id:'portrait-motion-demo',role:'assistant',createdAt:Date.now(),content:parsed.source,
            presentationPlan:presentationPlan.captureCurrent(parsed.source,'committed',''),
            roundSpeech:{version:'round-v1',status:'silent',rawSource:raw,sourceHash:parsed.sourceHash}};
        storageService.replaceUIConversation([record]);
        updateStoryText(parsed.source);stageStory.reset();stageStory.open();
        window.portraitDemo={root:document.querySelector('.stage-story-layers'),first:document.querySelector('.stage-story-layers [data-npc-id="D"]')};
        await Promise.all(['萧白瑚/表情差分/平静','萧白瑚/表情差分/惊讶','萧白瑚/表情差分/微笑','萧白瑚/表情差分/生气','萧白瑚/表情差分/兴奋','玄天青/表情差分/平静','玄天青/表情差分/微笑'].map(async name=>{
            const image=new Image();image.src=_assetUrl('img/表情差分和CG/'+name+'.webp');await image.decode();
        }));
    });
    const ready=()=>page.waitForFunction(()=>[...document.querySelectorAll('.stage-story-layers .slg-emotion-layer img')].every(img=>img.complete&&img.naturalWidth>0));
    const settled=()=>page.evaluate(async()=>{
        const root=document.querySelector('.stage-story-layers');
        await Promise.all(root.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));
    });
    const shot=async(name)=>{await ready();await page.screenshot({path:path.join(directory,name)});report.screenshots.push(name);};
    const line=()=>page.$eval('.stage-line p',node=>node.textContent);
    const next=()=>page.click('.stage-line button:last-child');
    const prev=()=>page.click('.stage-line button:first-child');
    const captureReaction=async(key,label,screenshot)=>{
        // Pause in the same browser task that observes the decoded image's reaction.
        await page.waitForFunction(()=>{
            const root=document.querySelector('.stage-story-layers');
            const actions=root.getAnimations({subtree:true}).filter(a=>a.effect.target.classList.contains('gal-reaction'));
            if(!actions.length)return false;
            for(const animation of root.getAnimations({subtree:true}))animation.pause();
            return true;
        });
        await ready();
        const actions=await page.evaluate(()=>document.querySelector('.stage-story-layers').getAnimations({subtree:true})
            .filter(a=>a.effect.target.classList.contains('gal-reaction')).map(a=>({
                npcId:a.effect.target.closest('[data-npc-id]').dataset.npcId,
                durationMs:a.effect.getComputedTiming().duration,keyframes:a.effect.getKeyframes(),
            })));
        assert.ok(actions.length,`首次${label}页播放有限反应`);
        const sample=progress=>page.evaluate(progress=>{
            const animations=document.querySelector('.stage-story-layers').getAnimations({subtree:true});
            for(const a of animations)if(a.effect.getTiming().iterations!==Infinity){
                a.pause();a.currentTime=a.effect.getComputedTiming().duration*progress;
            }
            return animations.filter(a=>a.effect.target.classList.contains('gal-reaction')).map(a=>({
                npcId:a.effect.target.closest('[data-npc-id]').dataset.npcId,currentTime:a.currentTime,
                transform:getComputedStyle(a.effect.target).transform,
            }));
        },progress);
        if(screenshot){await sample(.34);await shot(screenshot);}
        const frameDirectory=path.join(report.motionFrames,key);await mkdir(frameDirectory);
        const frames=[];
        for(let i=0;i<16;i++){
            const progress=i/15,transforms=await sample(progress),file=`motion-${String(i).padStart(2,'0')}.png`;
            await page.screenshot({path:path.join(frameDirectory,file)});
            frames.push({file,progress,transforms});
        }
        assert.ok(new Set(frames.map(frame=>JSON.stringify(frame.transforms.map(actor=>actor.transform)))).size>1,`${label}的真实WAAPI中间帧应有位移变化`);
        report.motionClips.push({key,label,directory:frameDirectory,actions,frames});
        await page.evaluate(()=>{
            for(const a of document.querySelector('.stage-story-layers').getAnimations({subtree:true})){
                if(a.effect.getTiming().iterations!==Infinity)a.finish();else a.play();
            }
        });
    };
    const armTransitionCapture=()=>page.evaluate(()=>{
        if(!window.__galPortraitAnimateHook){
            const original=Element.prototype.animate;
            Element.prototype.animate=function(frames,options){
                const animation=original.call(this,frames,options);
                if(window.__captureGalTransition&&this.classList.contains('gal-motion')){
                    animation.pause();(window.__capturedGalTransitions||(window.__capturedGalTransitions=[])).push(animation);
                }
                return animation;
            };
            window.__galPortraitAnimateHook=true;
        }
        window.__capturedGalTransitions=[];window.__captureGalTransition=true;
    });
    const captureTransition=async(key,label,expected,progress=.3)=>{
        await page.waitForFunction(expected=>{
            const root=document.querySelector('.stage-story-layers');
            const motions=root.getAnimations({subtree:true}).filter(a=>a.effect.target.classList.contains('gal-motion')&&a.effect.getTiming().iterations!==Infinity&&a.effect.getKeyframes().some(k=>('transform'in k)||('opacity'in k)));
            return expected.every(id=>motions.some(a=>a.effect.target.closest('[data-npc-id]').dataset.npcId===id));
        },{},expected);
        const directoryName=`${key}-原始帧`, frameDirectory=path.join(directory,directoryName);
        await mkdir(frameDirectory,{recursive:true});
        const frames=[];
        for(let i=0;i<13;i++){
            const progress=(i/12)*.92;
            const samples=await page.evaluate(progress=>{
                const root=document.querySelector('.stage-story-layers');
                const animations=root.getAnimations({subtree:true});
                animations.filter(a=>a.effect.getTiming().iterations===Infinity).forEach(a=>a.pause());
                return animations.filter(a=>a.effect.target.classList.contains('gal-motion')&&a.effect.getTiming().iterations!==Infinity&&a.effect.getKeyframes().some(k=>('transform'in k)||('opacity'in k))).map(a=>{
                    a.pause();a.currentTime=a.effect.getComputedTiming().duration*progress;
                    return {npcId:a.effect.target.closest('[data-npc-id]').dataset.npcId,currentTime:a.currentTime,
                        durationMs:a.effect.getComputedTiming().duration,transform:getComputedStyle(a.effect.target).transform,
                        opacity:getComputedStyle(a.effect.target).opacity,keyframes:a.effect.getKeyframes()};
                });
            },progress);
            const selectedName=key==='07'?'07-新增角色进场与原角色走位-中间帧.png':'08-角色退场与回位走位-中间帧.png';
            const file=i===4?selectedName:path.join(directoryName,`frame-${String(i).padStart(2,'0')}.png`);
            await page.screenshot({path:path.join(directory,file)});
            if(i===4)report.screenshots.push(selectedName);
            frames.push({file,progress,samples});
        }
        const first=frames[0].samples,last=frames.at(-1).samples;
        assert.ok(first.find(s=>s.npcId==='D').keyframes[0].transform!==first.find(s=>s.npcId==='D').keyframes.at(-1).transform,`${label}留场角色的走位关键帧实际变化`);
        const newcomerStart=Number(first.find(s=>s.npcId==='M').keyframes[0].opacity),newcomerEnd=Number(first.find(s=>s.npcId==='M').keyframes.at(-1).opacity);
        if(key==='07')assert.ok(newcomerStart===0&&newcomerEnd===1,'进场由透明变为可见');
        else assert.ok(newcomerStart===1&&newcomerEnd===0,'退场由可见变为透明');
        report.transitions.push({key,label,frames});
        report.checks.push(`${label}：13帧真实动画采样，校验保留角色位移和进退场透明度端点`);
        await page.evaluate(()=>{window.__captureGalTransition=false;document.querySelector('.stage-story-layers').getAnimations({subtree:true})
            .forEach(a=>{if(a.effect.getTiming().iterations!==Infinity){a.currentTime=0;a.play();}else a.play();});});
        await settled();
    };
    await ready();await settled();await shot('01-单人连续留场.png');
    await armTransitionCapture();await next();await ready();
    await captureTransition('07','新增角色进场 + 留场角色走位',['D','M']);
    await settled();
    assert.equal(await line(),'「你终于来了！」');
    assert.ok(await page.evaluate(()=>portraitDemo.root===document.querySelector('.stage-story-layers')&&portraitDemo.first===document.querySelector('.stage-story-layers [data-npc-id="D"]')));
    report.checks.push('同场景从单人到双人保留舞台根与D演员节点');
    await page.waitForFunction(()=>document.querySelector('.stage-story-layers [data-npc-id="M"] .gal-motion')?.style.filter==='brightness(0.87) saturate(0.94)');
    await shot('02-双人入场与说话聚焦.png');
    const positions=await page.$$eval('.stage-story-layers .slg-emotion-layer',nodes=>Object.fromEntries(nodes.map(n=>[n.dataset.npcId,n.getBoundingClientRect().x])));
    await next();await ready();await settled();
    await page.waitForFunction(()=>document.querySelector('.stage-story-layers [data-npc-id="D"] .gal-motion')?.style.filter==='brightness(0.87) saturate(0.94)');
    assert.deepEqual(await page.$$eval('.stage-story-layers .slg-emotion-layer',nodes=>Object.fromEntries(nodes.map(n=>[n.dataset.npcId,n.getBoundingClientRect().x]))),positions,'cast主次互换不互换左右');
    report.checks.push('两人主次互换保留左右，明确说话人从D切换到M');
    await shot('03-接话时保持站位.png');
    await next();
    await captureReaction('angry','生气','04-生气时轻微前倾.png');
    await prev();await ready();await settled();
    await next();
    await page.waitForFunction(()=>document.querySelector('.stage-story-layers').getAnimations({subtree:true}).filter(a=>a.effect.target.classList.contains('gal-reaction')).length>0,{timeout:5000});
    await ready();await settled();
    report.checks.push('倒翻再翻回已看过的情绪帧，动作照常重播');
    await armTransitionCapture();await next();await ready();
    await captureTransition('08','退场 + 留场角色回到单人站位',['D','M']);
    await settled();
    assert.equal(await page.$$eval('.stage-story-layers .slg-emotion-layer',nodes=>nodes.length),1);
    assert.ok(await page.evaluate(()=>portraitDemo.first===document.querySelector('.stage-story-layers [data-npc-id="D"]')));
    report.checks.push('一人退场，留下角色保留节点并回归单人站位');
    await page.evaluate(()=>{stageStory.step(1);stageStory.step(-1);stageStory.step(1);stageStory.step(-1);});
    await ready();
    assert.equal(await line(),'「那就一起出发吧。」');
    report.checks.push('快速前后翻最终文字和立绘目标一致');
    await page.click('#stage-full');
    assert.equal(await page.evaluate(()=>document.querySelector('.stage-story-layers .gal-breathe')&&getComputedStyle(document.querySelector('.stage-story-layers .gal-breathe')).animationName),'none');
    await page.click('#stage-full');
    const snapshot=await page.evaluate(()=>{const view=stageStory.captureWaitView();return {static:view.view.firstElementChild.dataset.presentationStatic,finite:view.view.getAnimations({subtree:true}).length};});
    assert.equal(snapshot.static,'true');assert.equal(snapshot.finite,0);
    report.checks.push('立绘无持续呼吸动画，等待画面为落定的静态克隆');
    await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
    await prev();await next();
    assert.equal(await page.evaluate(()=>document.querySelector('.stage-story-layers').getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity).length),0);
    report.checks.push('系统减少动态效果时翻页直接落定');
    await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'no-preference'}]);
    // Reach a new surprise frame with unchanged cast/seat, so entry cannot mask the reaction.
    await next();await ready();await settled();
    assert.equal(await line(),'她笑着往前走。');
    await next();await ready();await settled();
    assert.equal(await line(),'街上又响起了熟悉的叫卖声。');
    await next();
    await captureReaction('surprise','惊讶');
    assert.equal(await line(),'「这就出发吗？」');
    report.checks.push('惊讶与生气分别捕获16帧真实WAAPI时间线，确认中间帧变换实际变化');
    // Exercise both original controllers with the same renderer and real portrait geometry.
    await page.evaluate(()=>{stageStory.reset();applyLayoutMode(0);isStoryExpanded=false;GameMode=gameData.GameMode=1;currentPage=0;updateStoryDisplay();});
    await page.waitForFunction(()=>document.querySelector('#main-viewport > .slg-layer-container [data-npc-id] img')?.naturalWidth>0);
    await page.evaluate(async()=>{window.portraitDemo.rawRoot=document.querySelector('#main-viewport > .slg-layer-container');await galPresentation.gotoSlg(1,_slgLayerOptsGm1());});
    assert.ok(await page.evaluate(()=>portraitDemo.rawRoot===document.querySelector('#main-viewport > .slg-layer-container')));
    await page.evaluate(()=>switchScene('player-stats'));
    assert.equal(await page.$('#main-viewport > .slg-layer-container'),null);assert.equal(await page.$('.slg-interaction-mask'),null);
    await page.evaluate(async()=>{switchScene('map');GameMode=gameData.GameMode=0;await galPresentation.enter({pageIndex:0,curtain:false});window.portraitDemo.gm0Root=document.querySelector('#main-viewport > .slg-layer-container');await galPresentation.goto(1);});
    assert.ok(await page.evaluate(()=>portraitDemo.gm0Root===document.querySelector('#main-viewport > .slg-layer-container')));
    await page.evaluate(()=>galPresentation.reset());
    report.checks.push('GM1/GM0共享增量根，特殊页面和reset清掉演员与mask');
    assert.equal(server.requests.length,0,'纯演出验收不发送LLM/TTS请求');
    assertSessionSafe(session,server,'portrait-motion');
    report.checks.push('本地真实素材；零LLM/TTS请求；无未捕获页面异常');
    Object.assign(report,{status:'PASS',completedAt:new Date().toISOString(),browser:await browser.version(),node:process.version,
        localApiRequests:server.requests.length,unmatchedApiRequests:server.events.filter(event=>event.type==='unmatched-api').length,
        logs:session.logs.filter(log=>log.type==='pageerror'),networkViolations:session.violations});
    await artifact(directory,'验收结果.json',report);
    console.log(JSON.stringify({status:report.status,checks:report.checks,screenshots:report.screenshots,motionFrames:report.motionFrames,
        motionClips:report.motionClips.map(({key,label,actions,frames})=>({key,label,actions,frameCount:frames.length})),transitions:report.transitions,
        localApiRequests:report.localApiRequests,unmatchedApiRequests:report.unmatchedApiRequests},null,2));
} catch(error){
    if(session){await session.page.screenshot({path:path.join(directory,'failure.png')});await artifact(directory,'failure.json',{error:error.stack,logs:session.logs.slice(-35)});}
    throw error;
} finally {
    if(session)await session.close();
    await browser.close();await server.close();
}
