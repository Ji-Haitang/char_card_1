import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';

const lines = [
    '第一句。|none|上午|雨烛:浅笑|none',
    '第二句。|山门|19:15|安慕:平静|none',
    '第三句。|火星基地|24:07|路人甲:生气;施延年:惊讶|xyz',
    '第四句。|none|20:10|雨烛:xyz|none',
];
await withPublicRound(lines, async (page, send) => {
    await page.evaluate(async () => {
        await speechRound.savePreferences({enabled:false});
        userLocation = gameData.userLocation = 'yanwuchang';
    });
    await send();
    const state = await page.evaluate(async () => {
        const latest = storageService.loadUIConversation().at(-1);
        const plan = presentationPlan.validate(latest.content, latest.presentationPlan);
        const summary = frames => frames.map(f => [f.text, f.scene, f.time, f.cast.map(a => a.npc), f.cg]);
        const root = document.createElement('div');
        document.body.appendChild(root);
        const urls = [];
        for (const [frameIndex, frame] of plan.frames.entries()) {
            const layer = galPresentation.renderLayers(root,frame,{mode:0,portraitFallback:true,missing:new Set(),
                context:{...plan.world,frames:plan.frames,frameIndex,skin:'modern',cgEnabled:true}});
            const bg = layer.querySelector('.slg-scene-layer img');
            const actor = layer.querySelector('.slg-emotion-layer img');
            await Promise.all([bg.decode(),actor.decode()]);
            urls.push([bg,actor].map(img=>decodeURI(img.currentSrc).split('/').at(-1)));
        }
        galPresentation.clearLayers(root);
        root.remove();
        return {time:currentGameTime, frames:summary(slgModeData), saved:summary(plan.frames), urls, speech:publicRound.requests.length};
    });
    const expected = [
        ['第一句。','演武场','12:00',['雨烛'],'none'],
        ['第二句。','山门','19:15',['安慕'],'none'],
        ['第三句。','山门','19:15',['施延年'],'none'],
        ['第四句。','山门','20:10',['雨烛'],'none'],
    ];
    assert.deepEqual(state.frames, expected);
    assert.deepEqual(state.saved, expected);
    assert.equal(state.time, '20:10');
    assert.equal(state.speech, 0);
    assert.deepEqual(state.urls,[['演武场_昼.webp','微笑.webp'],['山门_夜.webp','平静.webp'],['山门_夜.webp','惊讶.webp'],['山门_夜.webp','平静.webp']]);
    console.log('PASS local mock turn: per-field display, settlement, frozen reading, image decode');
});
