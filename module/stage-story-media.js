/** Read-only playback of already published clips. Positions are UTF-16 source ranges, not text searches. */
const stageStoryMedia = (() => {
    function contains(blocks, frames, page, unit) {
        if (!page) return true; // full text of this record
        const body = frames.filter(f => !f.event);
        if (body.map(f => f.text).join('\n\n') !== blocks.map(b => b.text.trim()).join('\n\n')) return false;
        const frame = frames[page.frameIndex], block = blocks.find(b => b.sourceLine === unit.sourceLine);
        if (!block || frame.event || block.text.slice(unit.start,unit.end) !== unit.text) return false;
        const base = body.slice(0,body.indexOf(frame)).reduce((n,f) => n+f.text.length+2,0);
        const origin = blocks.slice(0,blocks.indexOf(block)).reduce((n,b) => n+b.text.trim().length+2,0) - (block.text.length-block.text.trimStart().length);
        return origin+unit.start >= base+page.start && origin+unit.end <= base+page.end;
    }
    // 只记本轮在当前游戏页面看过的分句；退出舞台再进时保留，换回合时释放。
    let readingTurn;
    const visitedPages = new Set();

    function takeFirstVisit(record, page) {
        const turn = JSON.stringify([mediaContext.workspaceId(), record.id, record.createdAt]);
        if (turn !== readingTurn) {
            readingTurn = turn;
            visitedPages.clear();
        }
        const position = `${page.frameIndex}:${page.start}:${page.end}`;
        if (visitedPages.has(position)) return false;
        visitedPages.add(position);
        return true;
    }

    function attach({signal,read}) {
        const button=document.getElementById('stage-voice'), status=document.getElementById('stage-media-status');
        button.dataset.label ??= button.title;
        let epoch=0, identity='', active=false;
        function stop() {
            epoch++; active=false; button.setAttribute('aria-pressed','false');button.setAttribute('aria-label',button.title=button.dataset.label);status.textContent='';
            if (speechPlayer.getState().view==='stage-reading') speechPlayer.stop();
        }
        function sync() {
            const v=read(), key=JSON.stringify([v.record?.id,v.source,v.page,v.enabled,v.record?.roundSpeech?.status,v.record?.singleSpeech?.unitId]);
            if (key !== identity) {
                stop();
                identity = key;
                button.hidden = true;
                available=[];
                // 进句时只查本机录音，全文和编辑界面不自动开口。
                const hasRecording = v.record?.roundSpeech || v.record?.singleSpeech;
                // 只认本轮回合的录音：配音合成期记录还是上一轮，既不消耗首访配额，也不提示无录音。
                const ownRecord = !!v.record && v.record.content === v.source;
                if (v.page && v.enabled && !document.hidden && hasRecording && ownRecord) {
                    // 重读时也核对缓存，但不重复自动播放。
                    void resolvePage(v, takeFirstVisit(v.record, v.page));
                }
            }
            button.disabled=!v.enabled;
        }
        let available=[];
        async function resolvePage(v, automatic) {
            const m=v.record,n=++epoch,ctx=mediaContext.capture();
            if (!m.id || storageService.loadUIConversation().filter(x=>x.id===m.id).length!==1) return;
            try {
                const fits=u=>contains(speechPlan.documentFor(m.content).blocks,v.plan?.frames||[],v.page,u);
                let clips=[];
                if (m.roundSpeech?.status==='ready' && m.presentationPlan) {
                    const plan=presentationPlan.validate(m.content,m.presentationPlan);
                    const binding=await speechRound.replay(m,plan,null);
                    clips=(binding?.units||[]).filter(fits).map(u=>({turnId:binding.turnId,unitId:u.id+'/0',load:()=>speechRound.clip(binding,u)}));
                } else if (m.singleSpeech) {
                    const characters=Object.entries(npcs).filter(([id])=>id!=='USER').map(([id,c])=>({id,name:c.name}));
                    const hit=await speechReplay.resolve({record:m,workspaceId:mediaContext.workspaceId(),characters});
                    if (hit && fits(hit.unit)) clips=[{turnId:hit.turnId,unitId:hit.unitId,load:()=>hit.clip.blob}];
                }
                if (epoch!==n || signal.aborted || !mediaContext.isCurrent(ctx) || !clips.length) return;
                available=clips;
                button.hidden=false;
                if (automatic) play();
            } catch (err) {
                if (epoch===n && !signal.aborted) status.textContent=err.message;
            }
        }
        function play() {
            if (active) {stop();return;}
            if (button.hidden || !read().enabled || document.hidden) return;
            const clips=available,n=++epoch,ctx=mediaContext.capture();
            const valid=()=>epoch===n && !signal.aborted && !document.hidden && mediaContext.isCurrent(ctx);
            active=true;button.setAttribute('aria-pressed','true');button.setAttribute('aria-label',button.title='停止播放');
            async function piece(i) {
                if (!valid()) return;
                if (!clips[i]) {stop();return;}
                const c=clips[i];
                try {await speechPlayer.play(c.load,{workspaceId:mediaContext.workspaceId(),view:'stage-reading',turnId:c.turnId,unitId:c.unitId},{onEnded:()=>piece(i+1)});}
                catch(err) {if(valid()){stop();status.textContent=err.message;}}
            }
            void piece(0);
        }
        function reset() {
            stop();identity='';available=[];button.hidden=true;
        }
        button.addEventListener('click', play, {signal});
        document.addEventListener('visibilitychange',()=>{if(document.hidden)reset();else sync();},{signal});
        window.addEventListener('speech-cache-change',()=>{reset();sync();},{signal});
        signal.addEventListener('abort',reset,{once:true});
        return {sync,stop};
    }
    return {attach,contains};
})();
