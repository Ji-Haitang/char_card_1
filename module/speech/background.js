/** Audio work for published messages only. No gameplay writes, no automatic resume on load. */
var speechBackground = (function () {
    'use strict';
    const policyKey = 'speech-background-policy-v1';
    let queue = [], running = null, visible = null, epoch = 0;
    function policy() {
        try {
            const value = localStorage.getItem(policyKey);
            if (['continue','priority'].includes(value)) return value;
        } catch (_) {}
        return 'stop';
    }
    function setPolicy(value) {
        if (!['stop','continue','priority'].includes(value)) throw Error('未知配音队列策略');
        localStorage.setItem(policyKey, value);
    }
    function notify(job, phase, message = '') {
        if (job !== visible) return;
        window.dispatchEvent(new CustomEvent('speech-background-change', {detail:{
            id:job.id, phase, done:job.done, total:job.total, message,
        }}));
    }
    function current(job) {
        return job.epoch === epoch && mediaContext.isCurrent(job.context) && !job.controller.signal.aborted;
    }
    function stop(id) {
        const matches = job => job && (!id || job.id === id);
        queue = queue.filter(job => !matches(job));
        if (matches(running)) {
            running.stop = true;
            running.yield = false;
        }
        if (matches(visible)) {
            notify(visible,'stopped');
            visible = running && !running.stop ? running : queue[0] || null;
            if (visible) notify(visible,visible===running ? 'running' : 'queued');
        }
    }
    function blockedByFree(provider, model) {
        return provider.model === 's3-pro-free' && model !== provider.model &&
            model !== speechDrama3.modelForScene(provider, true);
    }
    // Web Locks 只保护同一轮的合成；设置与清缓存在同源标签间共享。
    // 只通知收紧权限的操作，不广播凭据、正文或允许启动任务的指令。
    const controlKey = 'speech-background-control-v1';
    function signalTabs(action) {
        try { localStorage.setItem(controlKey, JSON.stringify([mediaContext.workspaceId(), action, crypto.randomUUID()])); }
        catch (_) {} // 禁用本地存储时保留本页控制。
    }
    if (typeof window !== 'undefined') window.addEventListener?.('storage', event => {
        if (event.key !== controlKey || !event.newValue) return;
        let data;
        try { data = JSON.parse(event.newValue); } catch (_) { return; }
        if (!Array.isArray(data) || data[0] !== mediaContext.workspaceId()) return;
        if (data[1] === 'clear') { cancel(); speechService.stop(); }
        else if (data[1] === 'off') stop();
        else if (data[1] === 'free' || data[1] === 'free-scene')
            stopDisallowed({model:'s3-pro-free', sceneD3:data[1] === 'free-scene'});
    });
    function onProviderSaved(provider) {
        stopDisallowed(provider);
        if (provider.model === 's3-pro-free') signalTabs(provider.sceneD3 === true ? 'free-scene' : 'free');
    }
    function stopDisallowed(provider) {
        // 仅停止尚未派发的收费片段，已提交的请求仍可落盘。排队任务在 drain 中复核。
        if (running && blockedByFree(provider, running.saved.audioModel)) stop(running.id);
    }
    function cancel() {
        epoch++;
        stop();
        visible = null;
        running?.controller.abort();
        if (typeof speechService !== 'undefined') return speechService.stopBackground?.();
    }
    function advance() {
        if (running) speechRound.endPreview(running.id);
        if (policy() === 'stop') stop();
    }
    function message(id) {
        const found = storageService.loadUIConversation().filter(m=>m.role==='assistant' && m.roundSpeech?.draftId===id);
        if (found.length!==1 || !found[0].roundSpeech.background) throw Error('未找到唯一的配音正文。');
        return found[0];
    }
    function createJob(saved, plan, readingPlan, provider, approved) {
        return {
            id:saved.draftId, workspaceId:mediaContext.workspaceId(), context:mediaContext.capture(), epoch,
            controller:new AbortController(), saved, plan, readingPlan, channel:provider.channel || 'api',
            done:0, total:plan.units.length, approved, createdAt:Date.now(),
        };
    }
    function enqueue(job) {
        if (!current(job)) return;
        if (running?.id===job.id || queue.some(item=>item.id===job.id)) throw Error('这轮配音仍在处理中，请稍后再试。');
        visible = job;
        if (job.plan.issues.length) return notify(job,'failed','台词标记或长度未通过校验，正文已保留。');
        if (!job.total) return notify(job,'complete');
        if (!job.approved && job.total>speechRound.limits.largeBatch) return notify(job,'approval',`本轮有 ${job.total} 句，确认后才会提交合成。`);
        if (policy()==='priority') {
            if (running && !running.stop) running.yield = true;
            queue.unshift(job);
        } else queue.push(job);
        notify(job,'queued');
        void drain();
    }
    async function drain() {
        if (running) return;
        while (queue.length) {
            const job = running = queue.shift();
            try {
                if (!current(job)) continue;
                if (!visible) visible = job;
                const {settings} = await speechRound.settings(job.workspaceId);
                if (!current(job) || job.stop) continue;
                const {plan,saved} = job;
                if ((settings.provider.channel || 'api')!==job.channel) throw Error('配音渠道已更改，请手动确认补配。');
                const record = message(job.id);
                if (record.content !== plan.source || record.roundSpeech.audioTurnId !== saved.audioTurnId ||
                    record.roundSpeech.planHash !== plan.planHash || record.roundSpeech.rawSource !== plan.rawSource)
                    throw Error('正文已变化，未继续配音。');
                if (blockedByFree(settings.provider, saved.audioModel))
                    throw Error(`当前选择 Free，未提交原模型 ${saved.audioModel} 的付费请求。请先切回原模型再补配。`);
                // Use the original render model even when preferences have since changed.
                settings.provider.model = saved.audioModel;
                settings.provider.sceneD3 = false;
                const onClipReady = speechRound.beginPreview(job,plan,job.controller.signal);
                notify(job,'running');
                const result = await speechService.prepare({workspaceId:job.workspaceId,turnId:saved.audioTurnId,
                    createdAt:job.createdAt,sourceHash:plan.sourceHash},plan,{
                    settings, background:true, partialRound:true, skipCached:true, signal:job.controller.signal,
                    stopQueued:()=>job.stop || job.yield || !current(job), onClipReady,
                    onProgress(done){ job.done=done; if (!job.stop && current(job)) notify(job,'running'); },
                });
                if (!current(job)) continue;
                job.done=result.clips.length;
                if (job.yield && result.stopped && !result.unavailable?.length) {
                    job.yield=false;
                    queue.push(job);
                } else if (job.stop || result.stopped) notify(job,'stopped');
                else if (job.done<job.total) notify(job,'failed',`${job.total-job.done} 句未完成，已保留成功录音。`);
                else notify(job,'complete');
            } catch (err) {
                if (current(job) && !job.stop) notify(job,'failed',err.message || '配音未完成');
            } finally {
                speechRound.endPreview(job.id);
                running=null;
                if (visible===job) visible=null;
            }
        }
    }
    async function retry(id) {
        const context=mediaContext.capture(), record=message(id), saved=record.roundSpeech;
        const reading=presentationPlan.validate(record.content,record.presentationPlan);
        const provider=(await speechService.getConfig()).provider;
        const plan=await speechRoundPlan.compile(saved.rawSource,speechRound.characters(),{
            ...speechRound.limits, expectedSourceHash:saved.sourceHash, finishReason:saved.finishReason,
            dialogueScope:saved.dialogueScope, omittedVoices:saved.omittedVoices, readingPlan:reading,
        });
        if (!mediaContext.isCurrent(context) || plan.source!==record.content || plan.planHash!==saved.planHash ||
            !speechDrama3.models.includes(saved.audioModel) || plan.issues.length || !plan.units.length)
            throw Error('本轮没有可安全补配的对白。');
        plan.audioModel=saved.audioModel;
        const expected=speechRound.record({id,plan,input:{rawSource:saved.rawSource}});
        if (saved.audioTurnId!==expected.audioTurnId) throw Error('配音身份不匹配。');
        enqueue(createJob(saved,plan,reading,provider,true));
    }
    async function publish(ctx, preprocessed, rawText, regenerate, commit) {
        let media, job;
        try {
            const rawSource=responseParser.run(rawText).mainText;
            const characters=speechRound.characters();
            const clean=await speechPlan.fromMainText(rawSource,characters,{roundProjection:true});
            const readingPlan=presentationPlan.validate(clean.source,presentationPlan.captureCurrent(clean.source,'committed',''));
            const {provider,voices}=await speechService.getConfig(ctx.workspaceId);
            const plan=await speechRoundPlan.compile(rawSource,characters,{
                ...speechRound.limits, dialogueScope:'quoted-lead-v2', finishReason:ctx.finishReason, readingPlan, voices,
            });
            plan.audioModel=speechDrama3.modelForScene(provider,ctx.nsfwScene);
            const id='sr_'+crypto.randomUUID().replace(/-/g,'');
            const silent=!plan.units.length && !plan.issues.length;
            const saved=speechRound.record({id,plan,input:{rawSource},finishReason:ctx.finishReason,silent});
            media={mainText:plan.source,readingPlan,roundSpeech:saved};
            if (!silent) {
                Object.assign(saved,{status:'background',background:true});
                job=createJob(saved,plan,readingPlan,provider,false);
            }
        } catch (_) {
            console.warn('[Speech] 无法建立配音计划，继续正常提交正文。');
        }
        if (ctx.controller.signal.aborted || !mediaContext.isCurrent(ctx.context)) throw new DOMException('已取消','AbortError');
        // Never catch a commit error as a speech error or execute this callback a second time.
        const success=await commit(preprocessed,rawText,regenerate,media);
        if (success && job && current(job) && !ctx.controller.signal.aborted) {
            try { enqueue(job); } catch (_) { console.warn('[Speech] 正文已提交，配音任务未启动。'); }
        }
        return success;
    }
    return {publish, advance, stop, cancel, retry, policy, setPolicy, onProviderSaved, signalTabs};
})();
