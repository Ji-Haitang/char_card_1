import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const source = async name => readFile(new URL('../module/' + name, import.meta.url), 'utf8');
const ui = await source('game-ui.js');
const pipeline = await source('pipeline.js');
const lines = n => Array.from({length:n}, (_,i)=>`段落${i+1}`).join('\n');
const identity = value => value;
function fixture(GameMode) {
    const wrapper = {scrollTop:180};
    const context = vm.createContext({
        GameMode, wrapper, currentPage:9, currentStoryText:lines(10), isStoryExpanded:false,
        document:{getElementById:id=>id==='story-text'?{parentElement:wrapper}:null},
        window:{markdownit:()=>({disable:()=>({render:identity})})},
        parseSlgMainText:text=>GameMode ? text.split('\n').map(text=>({text})) : [],
        _extractStoryFrameSpeakers:()=>[], _renderStoryBlockHtml:identity, _resolveStoryRawSource:()=>null,
        stripInlineSpeechMarkers:identity, updateStoryDisplay(){},
        _turnReading:{}, _stageTurnTicket:null, _abortRequested:false, _clearTurnPreview(){}, _setStreamLog(){},
        responseParser:{removeThinkingContent:identity, extractMainText:identity},
        clearTimeout, setTimeout, AbortController, apiService:{},
    });
    vm.runInContext(ui.slice(ui.indexOf('function renderMainText('),ui.indexOf('let portraitSpread =')),context);
    vm.runInContext(pipeline.slice(pipeline.indexOf('function _renderCompletedMainText('),pipeline.indexOf('async function _commitResponse(')),context);
    return context;
}
for (const mode of [0,1]) {
    test(`GM${mode}: stream starts at first page only once, rollback restores page ten`,async()=>{
        const ctx=fixture(mode);
        let callbacks;
        ctx.apiService.sendMessagesStream=(_,cb)=>{callbacks=cb;};
        const pending=ctx._requestWithStream([]);
        assert.equal(ctx.currentPage,9);
        callbacks.onToken(lines(12));
        assert.equal(ctx.currentPage,0);
        assert.equal(ctx.wrapper.scrollTop,0);
        ctx.currentPage=4;
        callbacks.onComplete(lines(14));
        await pending;
        ctx.renderMainText(lines(14),{turnReading:ctx._turnReading});
        assert.equal(ctx.currentPage,4);
        ctx.renderMainText(lines(10),{restoreReading:ctx._turnReading.previous});
        assert.equal(ctx.currentPage,9);
        assert.equal(ctx.wrapper.scrollTop,180);
    });
    test(`GM${mode}: non-stream reply resets even for identical text; ordinary redraw keeps cursor`,async()=>{
        const ctx=fixture(mode);
        ctx.apiService.getConfig=()=>({streamMode:'non-stream'});
        ctx.apiService.sendMessages=async()=>({text:lines(10),content:lines(10)});
        await ctx._requestWithStream([]);
        assert.equal(ctx.currentPage,0);
        ctx.currentPage=3;
        ctx.updateStoryText(lines(10));
        assert.equal(ctx.currentPage,3);
    });
}
test('landscape receives final prose even when no preview token arrived',async()=>{
    for (const streamMode of ['stream','non-stream']) {
        const ctx=fixture(1);
        ctx._stageTurnTicket={};
        ctx.stageStory={updateWaitPreview(ticket,text){ticket.source=text;}};
        ctx.apiService.getConfig=()=>({streamMode});
        ctx.apiService.sendMessagesStream=(_,cb)=>cb.onComplete(lines(12));
        ctx.apiService.sendMessages=async()=>({content:lines(12)});
        await ctx._requestWithStream([]);
        assert.equal(ctx._stageTurnTicket.source,lines(12));
        assert.equal(ctx.currentPage,0);
    }
});
test('expanded mode starts at top but keeps scroll during the same reply',()=>{
    const ctx=fixture(0);
    ctx.isStoryExpanded=true;
    const options={turnReading:ctx._turnReading};
    ctx.renderMainText(lines(12),options);
    assert.equal(ctx.isStoryExpanded,true);
    assert.equal(ctx.wrapper.scrollTop,0);
    ctx.wrapper.scrollTop=55;
    ctx.renderMainText(lines(15),options);
    assert.equal(ctx.wrapper.scrollTop,55);
    ctx.renderMainText(lines(10),{restoreReading:ctx._turnReading.previous});
    assert.equal(ctx.wrapper.scrollTop,180);
});
