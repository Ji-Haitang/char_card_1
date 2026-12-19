import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../module/stage-story-media.js',import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup() {
    const record={id:'turn',createdAt:1,content:'八九十',presentationPlan:{},roundSpeech:{status:'ready'}};
    const view={record,source:record.content,enabled:true,plan:{frames:[{text:record.content}]}};
    const button=Object.assign(new EventTarget(),{dataset:{},setAttribute(){}});
    const doc=Object.assign(new EventTarget(),{getElementById:()=>button});
    const units=[{id:'8',sourceLine:1,start:0,end:1,text:'八'}];
    const round={replay:async()=>({turnId:'t',units}),clip:async()=>new Blob()};
    const calls=[];
    const player={getState:()=>({}),play:async(load,identity,opts)=>{calls.push(identity.unitId);return player.start(opts)}};
    player.start=()=>true;
    const stage=vm.runInNewContext(src+'\nstageStoryMedia',{document:doc,window:new EventTarget(),speechPlayer:player,speechRound:round,
        mediaContext:{workspaceId:()=>1,capture:()=>1,isCurrent:()=>true},storageService:{loadUIConversation:()=>[record]},
        presentationPlan:{validate:()=>({})},speechPlan:{documentFor:()=>({blocks:[{sourceLine:1,text:record.content}]})}});
    const ctrl=stage.attach({signal:new AbortController().signal,read:()=>view});
    const go=(start,end=start+1)=>{view.page={frameIndex:0,start,end};ctrl.sync();return tick()};
    return {go,record,round,player,units,calls,button,doc};
}
test('隐藏期间整轮完成，返回同页恢复按钮与未听首播；二次恢复不重播',async()=>{
    const {go,record,round,doc,calls,button}=setup();
    record.roundSpeech={status:'background',draftId:'pending'};
    const preview={id:'pending',published:true,turnId:'t',ready:new Set(),units:[]};
    round.preview=()=>preview;
    const visible=async hidden=>{doc.hidden=hidden;doc.dispatchEvent(new Event('visibilitychange'));await tick()};
    await go(0);await visible(true);await go(0);
    round.preview=()=>null;await go(0);assert.deepEqual(calls,[]);
    await visible(false);assert.equal(button.hidden,false);assert.deepEqual(calls,['8/0']);
    await visible(true);await go(0);await visible(false);
    assert.equal(button.hidden,false);assert.deepEqual(calls,['8/0']);
});
test('第八句未就绪时翻走，晚到不抢播，回翻首播一次',async()=>{
    const {go,record,calls,button}=setup();
    record.roundSpeech.status='preparing'; await go(0); await go(2);
    record.roundSpeech.status='ready'; await go(2); assert.deepEqual(calls,[]);
    await go(0); await go(2); await go(0); assert.deepEqual(calls,['8/0']);
    button.dispatchEvent(new Event('click')); await tick(); assert.deepEqual(calls,['8/0','8/0']);
});
test('停留原页时 ready 自动播放，切页后晚到的查询无效',async()=>{
    const {go,record,round,calls}=setup();
    const original=round.replay; let release;
    round.replay=()=>new Promise(resolve=>{release=()=>resolve(original())});
    await go(0); round.replay=original; await go(2); release(); await tick(); assert.deepEqual(calls,[]);
    record.roundSpeech.status='preparing'; await go(0); record.roundSpeech.status='ready'; await go(0);
    assert.deepEqual(calls,['8/0']);
});
test('启动失败、取消、失效回调均保留首播资格',async()=>{
    const {go,player,calls}=setup(); let release;
    player.start=()=>{throw Error('blocked')}; await go(0); await go(2);
    player.start=()=>false; await go(0); await go(2);
    player.start=()=>new Promise(resolve=>{release=resolve}); await go(0); await go(2); release(true); await tick();
    player.start=()=>true; await go(0); await go(2); await go(0); assert.equal(calls.length,4);
});
test('同页多句只自动播放尚未开始的片段',async()=>{
    const {go,units,calls}=setup();units.push({id:'9',sourceLine:1,start:1,end:2,text:'九'});
    await go(0,2);await go(2);await go(0,2);await go(2);await go(0,2);
    assert.deepEqual(calls,['8/0','9/0']);
});
