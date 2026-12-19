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
    // 同一回合退出舞台再进保留已播放片段；只访问页面不消耗首播机会。
    let readingTurn, played;
    function playedFor(record, draftId) {
        const turn = JSON.stringify([mediaContext.workspaceId(), draftId || record.roundSpeech?.draftId || [record.id, record.createdAt]]);
        if (turn !== readingTurn) {
            readingTurn = turn;
            played = new Set();
        }
        return played;
    }

    function attach({signal,read}) {
        const button=document.getElementById('stage-voice'), status=document.getElementById('stage-media-status');
        button.dataset.label ??= button.title;
        let epoch=0, identity='', active=false;
        function stop() {
            epoch++; active=false; button.setAttribute('aria-pressed','false');button.setAttribute('aria-label',button.title=button.dataset.label);status.textContent='';
            if (speechPlayer.getState().view==='stage-reading') speechPlayer.stop();
        }
        let progressive=null, pageUnits=[];
        function sync() {
            // 隐藏时不消费页面身份或预览交接，回前台再按当前页读取已落盘录音。
            if (document.hidden) return;
            const v=read();
            const candidate=typeof speechRound!=='undefined' && speechRound.preview?.(v.source);
            const live=candidate?.published ? (candidate.id===v.record?.roundSpeech?.draftId && candidate) : !v.history && candidate;
            const draftId=live?.id || v.record?.roundSpeech?.draftId;
            const key=JSON.stringify([draftId || v.record?.id,v.source,v.page,v.enabled,draftId?'round':v.record?.roundSpeech?.status,draftId?null:v.record?.singleSpeech?.unitId]);
            const changed=key!==identity;
            if (changed) {
                stop();
                identity=key;
                button.hidden=true;
                available=[];
            }
            button.disabled=!v.enabled;
            const handoff=progressive && !live;
            const newPreview=live && progressive!==live;
            progressive=live || null;
            if (!v.page || !v.enabled) return;
            if (live) {
                if (changed || newPreview) {
                    const blocks=speechPlan.documentFor(v.source).blocks;
                    pageUnits=live.units.filter(u=>contains(blocks,v.plan?.frames||[],v.page,u));
                }
                const clips=pageUnits.filter(u=>live.ready.has(u.id+'/0'))
                    .map(u=>({turnId:live.turnId,unitId:u.id+'/0',load:()=>speechRound.clip(live,u)}));
                if (!changed && clips.length===available.length) return;
                offer(clips,playedFor(null,live.id));
            } else if ((changed || handoff) && v.record?.content===v.source && (v.record.roundSpeech || v.record.singleSpeech)) {
                // The same draft becomes durable without interrupting a playing clip.
                if (!changed && active) return;
                void resolvePage(v,playedFor(v.record));
            }
        }
        let available=[];
        function offer(clips,heard) {
            available=clips.map(c=>({...c,heard,key:JSON.stringify([c.turnId,c.unitId])}));
            button.hidden=!available.length;
            if (active) return;
            const unheard=available.filter(c=>!heard.has(c.key));
            if (unheard.length) play(unheard,true);
        }
        async function resolvePage(v, heard) {
            const m=v.record,n=++epoch,ctx=mediaContext.capture();
            if (!m.id || storageService.loadUIConversation().filter(x=>x.id===m.id).length!==1) return;
            try {
                const fits=u=>contains(speechPlan.documentFor(m.content).blocks,v.plan?.frames||[],v.page,u);
                let clips=[];
                if (['ready','background'].includes(m.roundSpeech?.status) && m.presentationPlan) {
                    const plan=presentationPlan.validate(m.content,m.presentationPlan);
                    const binding=await speechRound.replay(m,plan,null);
                    clips=(binding?.units||[]).filter(fits).map(u=>({turnId:binding.turnId,unitId:u.id+'/0',load:()=>speechRound.clip(binding,u)}));
                } else if (m.singleSpeech) {
                    const characters=Object.entries(npcs).filter(([id])=>id!=='USER').map(([id,c])=>({id,name:c.name}));
                    const hit=await speechReplay.resolve({record:m,workspaceId:mediaContext.workspaceId(),characters});
                    if (hit && fits(hit.unit)) clips=[{turnId:hit.turnId,unitId:hit.unitId,load:()=>hit.clip.blob}];
                }
                if (epoch!==n || signal.aborted || !mediaContext.isCurrent(ctx) || !clips.length) return;
                offer(clips,heard);
            } catch (err) {
                if (epoch===n && !signal.aborted) status.textContent=err.message;
            }
        }
        function play(clips=available,automatic=false) {
            if (active) {stop();return;}
            // 战斗遮罩不改变 document.hidden。保留已就绪按钮和首播资格，不让迟到的剧情对白抢播。
            if (automatic && document.getElementById('battle-modal')?.style?.display === 'block') return;
            if (!clips.length || button.hidden || !read().enabled || document.hidden) return;
            const n=++epoch,ctx=mediaContext.capture();
            const valid=()=>epoch===n && !signal.aborted && !document.hidden && mediaContext.isCurrent(ctx);
            active=true;button.setAttribute('aria-pressed','true');button.setAttribute('aria-label',button.title='停止播放');
            async function piece(i) {
                if (!valid()) return;
                if (!clips[i]) {
                    const next=automatic && available.filter(c=>!c.heard.has(c.key) && !clips.some(old=>old.key===c.key));
                    stop();
                    if (next?.length) play(next,true);
                    return;
                }
                const c=clips[i];
                try {
                    const started=await speechPlayer.play(c.load,{workspaceId:mediaContext.workspaceId(),view:'stage-reading',turnId:c.turnId,unitId:c.unitId},{onEnded:()=>piece(i+1)});
                    if (!valid()) return;
                    if (started) c.heard.add(c.key);
                    else stop();
                }
                catch(err) {if(valid()){stop();status.textContent=err.message;}}
            }
            void piece(0);
        }
        function reset() {
            stop();identity='';available=[];button.hidden=true;
        }
        button.addEventListener('click', ()=>play(), {signal});
        document.addEventListener('visibilitychange',()=>{if(document.hidden)reset();else sync();},{signal});
        window.addEventListener('speech-round-progress',sync,{signal});
        window.addEventListener('speech-cache-change',e=>{
            if (e.detail?.workspaceId && e.detail.workspaceId!==mediaContext.workspaceId()) return;
            // A write is followed by a checked onClipReady signal. Do not stop the current line.
            if (e.detail?.turnId && (progressive || e.detail.turnId!==read().record?.roundSpeech?.audioTurnId && read().record?.roundSpeech)) return;
            reset();sync();
        },{signal});
        signal.addEventListener('abort',reset,{once:true});
        return {sync,stop};
    }
    return {attach,contains};
})();
