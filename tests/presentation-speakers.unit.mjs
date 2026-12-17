import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import {fakeDom} from './gal/_sandbox.mjs';

const [speechSource, projectionSource, stageSource] = await Promise.all([
    'module/speech/plan.js', 'module/presentation-speakers.js', 'module/stage-story.js',
].map(file => readFile(new URL('../' + file, import.meta.url), 'utf8')));
const roster = [{id:'A',name:'甲'},{id:'B',name:'乙'}];
const plain = value => JSON.parse(JSON.stringify(value));
function projectionBox() {
    const box = vm.createContext({crypto:webcrypto,TextEncoder,fetch(){throw Error('network forbidden');}});
    vm.runInContext(speechSource + '\n' + projectionSource, box);
    return box;
}
async function published(box, rawSource, merge = false) {
    const parsed = await box.speechPlan.fromMainText(rawSource, roster, {roundProjection:true});
    const texts = box.speechPlan.documentFor(parsed.source).blocks.map(block => block.text.trim());
    const frames = (merge ? [texts.join('\n\n')] : texts).map(text => ({text,event:false}));
    return {record:{id:'round-1',content:parsed.source,roundSpeech:{version:'round-v1',status:'silent',rawSource,sourceHash:parsed.sourceHash,omittedVoices:['A','B'],availableClips:[]}},plan:{sourceHash:parsed.sourceHash,frames}};
}
const line = (text, speaker) => `${text}${speaker ? `【${speaker}；平叙】` : ''}|山门|09:00|甲:平静;乙:平静|none`;

test('verified raw labels retain every NPC range despite missing voices/audio and align repeated UTF-16 text', async () => {
    const box = projectionBox(), {record,plan} = await published(box, [line('  甲🐉。甲🐉。  ','A'),'',line('甲🐉。','B')].join('\n'), true);
    const before = JSON.stringify({record,plan});
    const ranges = await box.presentationSpeakers.project(record, plan, roster), frame = plan.frames[0];
    assert.deepEqual(plain(ranges), [
        {frameIndex:0,start:0,end:8,speakerId:'A'},
        {frameIndex:0,start:10,end:14,speakerId:'B'},
    ]);
    assert.equal(box.presentationSpeakers.speakerFor(ranges,frame,{frameIndex:0,start:4,end:10}), 'A');
    assert.equal(box.presentationSpeakers.speakerFor(ranges,frame,{frameIndex:0,start:10,end:14}), 'B');
    assert.equal(JSON.stringify({record,plan}), before, 'projection adds no persistent fields');
});

test('missing raw, wrong hash, changed clean source and different reading source remain neutral', async () => {
    const box = projectionBox(), original = await published(box,line('甲说了同样的话。','A'));
    for (const change of [
        value => {delete value.record.roundSpeech;},
        value => {delete value.record.roundSpeech.rawSource;},
        value => {value.record.roundSpeech.sourceHash='0'.repeat(64);},
        value => {value.record.content=value.record.content.replace('09:00','10:00');},
        value => {value.plan.sourceHash='0'.repeat(64);},
        value => {value.plan.frames[0].text='另一个正文。';},
    ]) {
        const value=structuredClone(original);change(value);
        assert.deepEqual(plain(await box.presentationSpeakers.project(value.record,value.plan,roster)), []);
    }
});

test('narration, unknown, player, unregistered IDs and unmarked names stay neutral; mixed ranges cannot choose one speaker', async () => {
    const box=projectionBox(), bodies=['甲看向乙。','是谁？','我来了。','客人开口。','甲说你好。','好。'];
    const {record,plan}=await published(box,bodies.map((text,index)=>line(text,['NARRATOR','UNKNOWN','USER','GUEST',null,'A'][index])).join('\n'));
    const ranges=await box.presentationSpeakers.project(record,plan,roster);
    const speakers=plan.frames.map((frame,frameIndex)=>box.presentationSpeakers.speakerFor(ranges,frame,{frameIndex,start:0,end:frame.text.length}));
    assert.deepEqual(plain(speakers),[null,null,null,null,null,'A']);
    plan.frames.push({text:'事件页',event:true});
    assert.equal(box.presentationSpeakers.speakerFor(ranges,plan.frames.at(-1),{frameIndex:6,start:0,end:3}),null);
    const merged=await published(box,[line('好。','A'),line('走吧。','B')].join('\n'),true);
    const both=await box.presentationSpeakers.project(merged.record,merged.plan,roster),frame=merged.plan.frames[0],page={frameIndex:0,start:0,end:frame.text.length};
    assert.equal(box.presentationSpeakers.speakerFor(both,frame,page),null);
    const overlap=[...both,{...both[0],speakerId:'B'}];
    assert.equal(box.presentationSpeakers.speakerFor(overlap,frame,{...page,end:2}),null);
});

function deferred() {let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
function stageBox() {
    const dom=fakeDom(), events=new EventTarget(), calls=[], pending=deferred(), lateClear=deferred();
    const proto=dom.Element.prototype;
    Object.defineProperties(proto,{
        isConnected:{configurable:true,get(){return this===dom.body || !!this.parentNode?.isConnected;}},
        firstElementChild:{configurable:true,get(){return this.children[0];}},
        lastElementChild:{configurable:true,get(){return this.children.at(-1);}},
    });
    proto.before=function(node){this.parentNode.insertBefore(node,this);};
    proto.replaceWith=function(node){this.parentNode.insertBefore(node,this);this.remove();};
    proto.focus=function(){};
    proto.closest=function(selector){for(let node=this;node;node=node.parentNode)if(node.matches(selector))return node;return null;};
    proto.cloneNode=function(deep){const node=make(this.tagName);node.className=this.className;node.attributes={...this.attributes};node.dataset={...this.dataset};node.textContent=this.textContent;if(deep)for(const child of this.children)node.append(child.cloneNode(true));return node;};
    const make=(tag='div')=>{const node=new dom.Element(tag);node.style.setProperty=function(key,value){this[key]=value;};node.style.removeProperty=function(key){delete this[key];};return node;};
    dom.body.style=make().style;
    dom.document.createElement=make;dom.document.createComment=()=>make('comment');
    dom.document.addEventListener=events.addEventListener.bind(events);dom.document.removeEventListener=events.removeEventListener.bind(events);
    dom.document.hidden=false;
    const named=(id,parent=dom.body,tag='div')=>{const node=make(tag);node.id=id;parent.append(node);return node;};
    const container=named('container');container.className='container';container.append(dom.viewport);
    const area=named('area',container);area.className='story-area';
    const wrapper=named('wrapper',area);wrapper.className='story-content-wrapper';wrapper.scrollTop=0;
    named('story-text',wrapper);
    const sentence=named('line',area);sentence.className='stage-line';sentence.append(make('button'),make('p'),make('button'));
    const count=named('count',area);count.className='stage-count';
    for(const id of ['stage-full','stage-event','stage-view','stage-operation','stage-input','stage-book','stage-backdrop','story-history-page-input','free-action-send-btn','regenerate-btn','free-action-input','stage-menu-slot','stage-task-slot','stage-event-tail'])named(id,area,'button');
    named('viewport-dock-layer',dom.viewport);named('viewport-task-btn',dom.viewport);
    dom.body.classList.add('layout-landscape');
    const frames=[{text:'甲。乙。',scene:'山门',cast:[{id:'A'}],cg:'none',event:false},{text:'无图。',scene:'none',cast:[],cg:'none',event:false}];
    const plan={sourceHash:'source-1',planHash:'plan-1',world:{},frames,units:frames.map((frame,frameIndex)=>({frameIndex,start:0,end:frame.text.length}))};
    let record={id:'record-1',content:'source',roundSpeech:{version:'round-v1',rawSource:'raw-1',sourceHash:'source-1'}};
    const context={};
    const box=vm.createContext({
        document:dom.document,window:{getSelection:()=>({isCollapsed:true})},console,AbortController,
        GameMode:0,currentStoryText:'source',currentBattleEvent:null,currentRandomEvent:null,inputEnable:1,
        gameData:{},storyHistoryOffset:0,isStoryExpanded:false,storySpeechPages:[],currentPage:0,cgContentEnabled:true,npcs:{A:{name:'甲'},B:{name:'乙'}},
        mediaContext:{capture:()=>context,isCurrent:value=>value===context,isBusy:()=>false,pendingChoice:()=>false,workspaceId:()=> 'main'},
        _getAssistantTurns:()=>[record],parseSlgMainText:()=>frames,
        presentationPlan:{current:()=>({status:'ready',workspaceId:'main',messageId:record.id,plan,unitIndex:0}),unitForPage:()=>0,setCursor:cursor=>calls.push({kind:'cursor',cursor})},
        presentationAdapter:{skinFor:()=>'normal',claim:()=>({}),release:()=>calls.push({kind:'release'})},
        stageStoryMedia:{attach:()=>({sync(){},stop(){}})},getComputedStyle:()=>({fontFamily:'serif',fontSize:'16px'}),toggleViewportDock(){},showModal(message){throw Error(message);},
        presentationSpeakers:{project:()=>pending.promise,speakerFor:projectionBox().presentationSpeakers.speakerFor},
        galPresentation:{
            renderLayers:(viewport,frame,opts)=>{const root=make();root.classList.add(opts.layerClass);viewport.append(root);calls.push({kind:'render',root,frame,opts});return root;},
            updateLayers:(root,frame,opts)=>{calls.push({kind:'update',root,frame,opts});return root;},
            settleLayers:root=>{root.dataset.settled='true';calls.push({kind:'settle',root});},
            disposeLayers:root=>calls.push({kind:'dispose',root}),pauseLayers:(root,paused)=>calls.push({kind:'pause',root,paused}),whenSettled:()=>lateClear.promise,
        },
    });
    box.updateStoryDisplay=()=>vm.runInContext('stageStory.sync()',box);
    box.doToggleStoryExpand=()=>{box.isStoryExpanded=!box.isStoryExpanded;box.updateStoryDisplay();};
    vm.runInContext(stageSource+'\nglobalThis.api=stageStory;',box);
    const art=()=>calls.filter(call=>['render','update'].includes(call.kind));
    return {box,dom,calls,plan,pending,lateClear,art,api:box.api,setRecord:value=>{record=value;},visibility:hidden=>{dom.document.hidden=hidden;events.dispatchEvent(new Event('visibilitychange'));}};
}

test('stage preserves root across sentence/refresh, distinguishes navigation reasons and keeps source identity across park/reopen', () => {
    const h=stageBox();assert.equal(h.api.open(),true);
    const first=h.art()[0];
    h.api.step(1);h.api.step(-1);h.api.sync();
    assert.deepEqual(h.art().map(call=>call.opts.presentation.reason),['enter','advance','seek','refresh']);
    assert.ok(h.art().every(call=>call.root===first.root));
    assert.notEqual(h.art()[0].opts.presentation.positionKey,h.art()[1].opts.presentation.positionKey);
    assert.equal(h.art()[0].opts.presentation.frameKey,h.art()[1].opts.presentation.frameKey);
    h.api.operation();h.api.open();
    const reopened=h.art().at(-1);
    assert.notEqual(reopened.root,first.root);assert.equal(reopened.opts.presentation.sourceKey,first.opts.presentation.sourceKey);
    assert.equal(reopened.opts.presentation.reason,'restore');
    h.api.reset();h.api.open();
    assert.notEqual(h.art().at(-1).opts.presentation.sourceKey,first.opts.presentation.sourceKey);
    h.api.reset();
});

test('stage settles before static wait cloning, disposes no-art/reset roots and pauses full text/input/background but keeps sight breathing', async () => {
    const h=stageBox();h.api.open();const root=h.art()[0].root;
    const preview=h.api.captureWaitView(),clone=preview.view.children[0];
    assert.equal(clone.dataset.settled,'true');assert.equal(clone.getAttribute('data-presentation-static'),'true');
    h.api.toggleFull();assert.equal(h.calls.at(-1).paused,true);
    h.api.sightsee();assert.equal(h.calls.at(-1).paused,false);
    h.api.background();assert.equal(h.calls.at(-1).paused,true);
    h.api.toggleFull();h.api.toggleInput();assert.equal(h.calls.at(-1).paused,true);
    h.api.toggleInput();h.visibility(true);assert.equal(h.calls.at(-1).paused,true);h.visibility(false);assert.equal(h.calls.at(-1).paused,false);
    h.api.step(1);h.api.step(1);
    assert.equal(root.isConnected,false);assert.ok(h.calls.some(call=>call.kind==='dispose'&&call.root===root));
    h.api.step(-1);const next=h.art().at(-1).root;next.remove();h.lateClear.resolve();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.art().at(-1).root.isConnected,true,'late original clear redraws under the existing lease');
    assert.ok(h.calls.some(call=>call.kind==='dispose'&&call.root===next));
    const final=h.art().at(-1).root;h.api.reset();
    assert.equal(final.isConnected,false);assert.ok(h.calls.some(call=>call.kind==='dispose'&&call.root===final));
});

test('late projection updates only the current visible sentence and never a reset or changed record', async () => {
    const h=stageBox();h.api.open();h.api.step(1);
    h.pending.resolve([{frameIndex:0,start:0,end:2,speakerId:'A'},{frameIndex:0,start:2,end:4,speakerId:'B'}]);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.art().at(-1).opts.presentation.speakerId,null,'offstage B stays neutral on current second sentence');
    h.api.step(-1);assert.equal(h.art().at(-1).opts.presentation.speakerId,'A');
    h.api.reset();
    for (const change of ['reset','record']) {
        const stale=stageBox();stale.api.open();const count=stale.art().length;
        if(change==='reset')stale.api.reset();else stale.setRecord({id:'record-2',content:'source',roundSpeech:{version:'round-v1',rawSource:'raw-2',sourceHash:'source-1'}});
        stale.pending.resolve([{frameIndex:0,start:0,end:4,speakerId:'A'}]);
        await new Promise(resolve=>setImmediate(resolve));assert.equal(stale.art().length,count);
        stale.api.reset();
    }
});

test('includeUser and allowScriptSource project USER and script-v1 records without altering default contract', async () => {
    const box = projectionBox();
    const raw = [
        line('旁白开场。', 'NARRATOR'),
        line('「你好啊。」', 'A'),
        line('「我也来了。」', 'USER'),
    ].join('\n');
    const pub = await published(box, raw, false);
    const defaultRanges = await box.presentationSpeakers.project(pub.record, pub.plan, roster);
    assert.equal(box.presentationSpeakers.speakerFor(defaultRanges, pub.plan.frames[2], { frameIndex: 2, start: 0, end: 6 }), null);

    const withUser = await box.presentationSpeakers.project(pub.record, pub.plan, roster, { includeUser: true });
    assert.equal(box.presentationSpeakers.speakerFor(withUser, pub.plan.frames[0], { frameIndex: 0, start: 0, end: 5 }), null);
    assert.equal(box.presentationSpeakers.speakerFor(withUser, pub.plan.frames[1], { frameIndex: 1, start: 0, end: 6 }), 'A');
    assert.equal(box.presentationSpeakers.speakerFor(withUser, pub.plan.frames[2], { frameIndex: 2, start: 0, end: 6 }), 'USER');

    const scriptOnlyRecord = {
        id: 'script-only',
        content: pub.record.content,
        speakerSource: { version: 'script-v1', rawSource: raw, sourceHash: pub.plan.sourceHash },
    };
    assert.deepEqual(plain(await box.presentationSpeakers.project(scriptOnlyRecord, pub.plan, roster)), []);
    const fromScript = await box.presentationSpeakers.project(scriptOnlyRecord, pub.plan, roster, { includeUser: true, allowScriptSource: true });
    assert.equal(box.presentationSpeakers.speakerFor(fromScript, pub.plan.frames[1], { frameIndex: 1, start: 0, end: 6 }), 'A');
    assert.equal(box.presentationSpeakers.speakerFor(fromScript, pub.plan.frames[2], { frameIndex: 2, start: 0, end: 6 }), 'USER');

    const syncSpeakers = box.presentationSpeakers.speakersForFrames(pub.record.content, raw, pub.plan.frames, { roster });
    assert.deepEqual(plain(syncSpeakers), [null, 'A', 'USER']);
    const mismatch = box.presentationSpeakers.speakersForFrames(pub.record.content + '篡改', raw, pub.plan.frames, { roster });
    assert.deepEqual(plain(mismatch), [null, null, null]);
});

test('stage displays USER playerName in .stage-speaker on landscape without dimming portraits, including script-only records', async () => {
    const h = stageBox();
    const speakerNode = h.dom.document.createElement('span');
    speakerNode.className = 'stage-speaker';
    speakerNode.hidden = true;
    const line = h.dom.document.getElementById('line');
    line.insertBefore(speakerNode, line.children[1]);
    h.box.gameData.playerName = '云无衣';
    h.setRecord({
        id: 'record-script-only',
        content: 'source',
        speakerSource: { version: 'script-v1', rawSource: 'raw-script', sourceHash: 'source-1' },
    });
    h.api.open();
    h.pending.resolve([
        { frameIndex: 0, start: 0, end: 2, speakerId: 'A' },
        { frameIndex: 0, start: 2, end: 4, speakerId: 'USER' },
        { frameIndex: 1, start: 0, end: 3, speakerId: 'USER' },
    ]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(speakerNode.hidden, false);
    assert.equal(speakerNode.textContent, '甲');
    assert.equal(speakerNode.dataset.speaker, 'A');
    assert.equal(h.art().at(-1).opts.presentation.speakerId, 'A');

    h.api.step(1);
    assert.equal(speakerNode.hidden, false);
    assert.equal(speakerNode.textContent, '云无衣');
    assert.equal(speakerNode.dataset.speaker, 'USER');
    assert.equal(h.art().at(-1).opts.presentation.speakerId, null, 'USER dialogue keeps onstage portraits neutral');

    h.api.step(1);
    assert.equal(speakerNode.hidden, false);
    assert.equal(speakerNode.textContent, '云无衣');
    assert.equal(speakerNode.dataset.speaker, 'USER');
    h.api.reset();
});
