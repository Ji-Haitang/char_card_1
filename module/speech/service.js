/** TTS底层编排：单提供商、整轮并发台词、成功缓存复用；不提交剧情，不自动重试。 */
var speechService = (function () {
    'use strict';
    var active = null,
        generation = 0,
        backgroundGeneration = 0,
        backgroundJob = null,
        // 串行取得整轮派发权；轮内才开 worker，后台补配与下一轮不会叠加并发。
        backgroundTail = Promise.resolve(),
        backgroundUnsaved = new Map(),
        UNSAVED_LIMIT = 8,
        // 已合成但尚未落盘的片段按 pendingKey 暂存：暂停后继续时不再为同一句重复付费。
        unsaved = new Map();
    // 按游戏角色校准新录音，免费模型只在本地播放时补偿，其他模型由服务端处理。
    const volumeDbBySpeaker = Object.freeze({
        D: -3,   // 萧白瑚
        H: -2.5, // 雨烛
        J: 3.5,  // 唐沐梨
        K: 2,    // 洛潜幽
        G: -2,   // 呼延显
    });
    function owner() {
        return mediaContext.workspaceId();
    }
    function getConfig(workspaceId) {
        return speechConfig.get(workspaceId || owner());
    }
    function saveConfig(value, workspaceId) {
        return speechConfig.save(value, workspaceId || owner());
    }
    function renderHash(units, model) {
        return speechPlan.renderHash(units, model);
    }
    // 硬停止仅供切档、清缓存等失效场景；正常换轮用 stopQueued 保留在途录音。
    function stopBackground() {
        backgroundGeneration++;
        backgroundUnsaved.clear();
        backgroundJob?.controller.abort();
    }
    function stop() {
        generation++;
        unsaved.clear();
        if (active) active.controller.abort();
        if (typeof speechPlayer !== 'undefined') speechPlayer.stop();
    }
    // 只停播放：翻页、展开、旋转、进舞台等阅读操作不得中止正在进行的整轮合成，
    // 否则已付费合成的片段会被作废重来。
    function stopPlayback() {
        if (typeof speechPlayer !== 'undefined') speechPlayer.stop();
    }
    async function validateAudio(blob) {
        var audio = new Audio(),
            url = URL.createObjectURL(blob);
        try {
            await new Promise(function (resolve, reject) {
                var timer = setTimeout(function () {
                    finish(new Error('音频解码超时'));
                }, 10000);
                function finish(error) {
                    clearTimeout(timer);
                    audio.onloadedmetadata = audio.onerror = null;
                    if (error) reject(error);
                    else resolve();
                }
                audio.onloadedmetadata = function () {
                    finish();
                };
                audio.onerror = function () {
                    finish(new Error('返回的音频不能解码，未标记为就绪'));
                };
                audio.preload = 'metadata';
                audio.src = url;
                audio.load();
            });
        } finally {
            audio.removeAttribute('src');
            audio.load();
            URL.revokeObjectURL(url);
        }
    }
    async function prepare(turn, plan, options) {
        options = options || {};
        const background = options.background === true;
        var requestGeneration = background ? backgroundGeneration : generation,
            context = mediaContext.capture();
        turn = structuredClone(turn);
        plan = structuredClone(plan);
        var settings = structuredClone(options.settings || (await getConfig(turn.workspaceId)));
        if (!mediaContext.isCurrent(context))
            throw new DOMException('游戏上下文已变更', 'AbortError');
        if (turn.workspaceId !== owner()) throw new Error('语音正文不属于当前Workspace');
        if (!settings.enabled && !options.manual) return { disabled: true, clips: [] };
        options = Object.assign({}, options, { settings, context, background });
        var locks = options.locks || (typeof navigator !== 'undefined' && navigator.locks);
        if (!locks) throw new Error('当前环境不支持跨页面语音锁，未发送付费请求');
        function requestLock() {
            return locks.request(
                'jxz-speech:' + JSON.stringify([turn.workspaceId, turn.turnId]),
                { mode: 'exclusive', ifAvailable: true },
                function (lock) {
                    if (
                        requestGeneration !== (background ? backgroundGeneration : generation) ||
                        !mediaContext.isCurrent(context) ||
                        options.signal?.aborted
                    )
                        throw new DOMException('已取消语音准备', 'AbortError');
                    if (!lock) throw new Error('另一页面正在准备此正文语音，请等待后重试');
                    return prepareLocked(turn, plan, options);
                },
            );
        }
        if (!background) return requestLock();
        const result = backgroundTail.then(requestLock);
        backgroundTail = result.then(() => {}, () => {});
        return result;
    }
    async function prepareLocked(turn, plan, options) {
        options = options || {};
        const background = options.background;
        const pendingAudio = background ? backgroundUnsaved : unsaved;
        if (!background && active) throw new Error('上一轮语音仍在处理');
        let stopped = false;
        function stopQueued() {
            if (!stopped && options.stopQueued?.()) stopped = true;
            return stopped;
        }
        turn = structuredClone(turn);
        plan = structuredClone(plan);
        if (turn.workspaceId !== owner()) throw new Error('语音正文不属于当前Workspace');
        if (
            typeof turn.turnId !== 'string' ||
            !turn.turnId ||
            typeof turn.sourceHash !== 'string' ||
            !turn.sourceHash ||
            !Number.isFinite(turn.createdAt)
        )
            throw new Error('正文缺少稳定ID、来源或创建时间，未发送合成请求');
        var controller = new AbortController(),
            job = { controller: controller },
            ticket = background ? backgroundGeneration : ++generation;
        if (background) backgroundJob = job;
        else active = job;
        function check() {
            if (
                ticket !== (background ? backgroundGeneration : generation) ||
                !mediaContext.isCurrent(options.context) ||
                controller.signal.aborted ||
                turn.workspaceId !== owner()
            )
                throw new DOMException('已停止本轮语音', 'AbortError');
        }
        function abort() {
            controller.abort();
        }
        if (options.signal) {
            if (options.signal.aborted) abort();
            else options.signal.addEventListener('abort', abort, { once: true });
        }
        try {
            var settings = options.settings;
            check();
            if (!plan.sourceHash || plan.sourceHash !== turn.sourceHash)
                throw new Error('台词编排不属于这份正文，未发送合成请求');
            turn.planHash = await speechPlan.hash(
                JSON.stringify(
                    plan.units.map(function (u) {
                        return [u.id, u.text, u.speakerId, u.kind, u.sourceLine, u.start, u.end];
                    }),
                ),
            );
            check();
            if (speechPlan.requiresDecision(plan, settings.voices))
                throw new Error('部分对白归属尚未确认，请核对标记或选择无声继续');
            var units = [];
            speechPlan.speakable(plan, settings.voices).forEach(function (u) {
                var offset = 0;
                speechPlan.splitText(u.text, 240).forEach(function (text, part) {
                    units.push(
                        Object.assign({}, u, {
                            id: u.id + '/' + part,
                            text: text,
                            start: u.start + offset,
                            end: u.start + offset + text.length,
                        }),
                    );
                    offset += text.length;
                });
            });
            if (!units.length) return { disabled: false, clips: [] };
            var provider = speechDrama3.normalizeConfig(settings.provider);
            var route = provider.channel === 'mcp'
                ? {
                      endpoint: 'https://api.fish.audio/mcp',
                      checkVoice(voice) {
                          if (!voice.referenceId) throw new Error('网页积分渠道仅支持 Fish 声线 ID，不支持本地参考音频。');
                      },
                  }
                : options.fetch
                ? {
                      endpoint: speechDrama3.endpoint,
                      fetch: options.fetch,
                      checkVoice: function () {},
                  }
                : speechTransport.capture();
            var endpoint = route.endpoint,
                transport = route.fetch;
            // Validate the entire plan before any paid POST, including references and direction text.
            var resolved = new Map(),
                identities = new Map();
            for (var pending of units) {
                speechDrama3.composeText(pending.text, pending.emotion || '');
                if (!resolved.has(pending.speakerId)) {
                    var resolvedVoice = await speechConfig.resolveVoice(
                        settings.voices[pending.speakerId],
                        turn.workspaceId,
                    );
                    check();
                    route.checkVoice(resolvedVoice);
                    identities.set(
                        pending.speakerId,
                        await speechDrama3.voiceIdentity(resolvedVoice),
                    );
                    check();
                    resolved.set(pending.speakerId, resolvedVoice);
                }
            }
            turn.renderVersion = 'drama3-v1';
            turn.model = speechDrama3.modelForScene(settings.provider, plan.nsfwScene);
            turn.renderHash = await renderHash(plan.units, turn.model);
            check();
            var existing = await speechStore.listTurns(turn.workspaceId);
            check();
            var prior = existing.find(function (t) {
                return t.turnId === turn.turnId;
            });
            if (prior && prior.sourceHash !== turn.sourceHash)
                throw new Error('正文版本已变化，不能复用旧语音身份');
            if (prior && prior.planHash !== turn.planHash)
                throw new Error('此正文已有不同的台词编排；请使用新的版本ID，未发送合成请求');
            if (
                prior &&
                (prior.renderVersion !== turn.renderVersion || prior.renderHash !== turn.renderHash)
            )
                throw new Error(
                    '音频身份与当前版本或表现描述不一致；原缓存保留，请使用新的录音身份',
                );
            if (
                !existing.some(function (t) {
                    return t.turnId === turn.turnId;
                }) &&
                existing.length >= speechStore.limit &&
                turn.createdAt <= existing[existing.length - 1].createdAt
            )
                throw new Error('此正文已在最近10轮语音保留范围之外，未发送合成请求');
            var account = await speechPlan.hash(
                JSON.stringify([speechDrama3.provider, endpoint, provider.apiKey]),
            );
            turn.units = units;
            var results = new Array(units.length);
            var unavailable = [], badVoices = new Set(), halted = false, failures = [], done = 0, failure = null;
            // 整轮默认 MCP 4 路、API 网页 4 路 / Android 2 路。试听等非整轮调用保持串行。
            const mcp = provider.channel === 'mcp';
            var wanted = 1;
            if (options.partialRound && units.length > 1) {
                var configured = Number(settings.provider && settings.provider.concurrency);
                wanted = Number.isFinite(options.concurrency)
                    ? Math.floor(options.concurrency)
                    : Number.isInteger(configured) && configured >= 1
                      ? Math.min(configured, 8)
                      : !mcp && route.mode === 'android-native' ? 2 : 4;
            }
            var limit = Math.max(1, Math.min(wanted, units.length, 8));
            var inFlight = 0, cursor = 0, queue = [], retried = new Set(), cooldownUntil = 0;
            function waitForCooldown(ms) {
                return new Promise(resolve => {
                    const timer = setTimeout(finish, Math.min(ms, 2147483647));
                    function finish() {
                        clearTimeout(timer);
                        controller.signal.removeEventListener('abort', finish);
                        resolve();
                    }
                    controller.signal.addEventListener('abort', finish, { once: true });
                });
            }
            async function runUnit(index) {
                var unit = units[index];
                check();
                var voice = settings.voices[unit.speakerId];
                const model = turn.model;
                const localGain = model === 's3-pro-free';
                const volumeDb = volumeDbBySpeaker[unit.speakerId] ?? 0;
                var spoken = speechDrama3.composeText(unit.text, unit.emotion || '');
                var cacheKey = await speechPlan.hash(
                    JSON.stringify([
                        speechDrama3.provider,
                        model,
                        account,
                        identities.get(unit.speakerId),
                        voice.version,
                        spoken,
                        localGain ? 1 : provider.speed,
                        ...(!localGain && volumeDb ? [volumeDb] : []),
                        'mp3',
                        44100,
                    ]),
                );
                check();
                var cached = await speechStore.getClip(turn.workspaceId, turn.turnId, unit.id);
                check();
                // 补配只补空缺：完整轮身份已核对，不能因服务密钥、声线版本等变化覆盖旧录音。
                const retained = options.skipCached === true && prior && cached &&
                    cached.unitId === unit.id && cached.speakerId === unit.speakerId &&
                    cached.blob instanceof Blob && (globalThis.speechDrama3?.isSupportedAudioMime?.(cached.blob.type) ?? (cached.blob.type === 'audio/mpeg')) &&
                    cached.blob.size > 0 && cached.blob.size <= 16 * 1024 * 1024;
                if (options.skipCached === true && cached && !retained)
                    throw new Error('已有录音片段身份或音频异常，未重新合成');
                if (!retained && (!cached || cached.cacheKey !== cacheKey)) {
                    // 已停止或该声线不存在时不再发起新的付费请求；已缓存片段照常计入结果。
                    if (halted || badVoices.has(identities.get(unit.speakerId))) return;
                    var pendingKey = JSON.stringify([
                        turn.workspaceId,
                        turn.turnId,
                        unit.id,
                        cacheKey,
                    ]);
                    var pending = pendingAudio.get(pendingKey);
                    if (!pending) {
                        // 读缓存时其他请求也可能刚收到 429。尚未发送的片段退回队列，
                        // 让已在飞的片段先完成，不能绕过新上限和整个批次的冷却期。
                        if (failure) return;
                        if (inFlight > limit) {
                            queue.push(index);
                            return;
                        }
                        while (cooldownUntil > Date.now()) {
                            if (stopQueued()) return;
                            // 软停没有 abort 事件；限流中的旧轮应及时让出队列。
                            const remaining = cooldownUntil - Date.now();
                            await waitForCooldown(options.stopQueued ? Math.min(remaining, 100) : remaining);
                            check();
                        }
                        if (stopQueued() || failure || halted) return;
                        var audio = await speechDrama3.synthesize(
                            { ...settings.provider, model },
                            {
                                text: unit.text,
                                volumeDb,
                                direction: unit.emotion || '',
                                voice: resolved.get(unit.speakerId),
                            },
                            { signal: controller.signal, fetch: transport, stopQueued: options.stopQueued ? stopQueued : undefined },
                        ).catch(error => {
                            if(error.status)error.message=`片段 ${index+1}/${units.length}（${/^[A-Z]{1,2}$/.test(unit.speakerId)?unit.speakerId:'NPC'}）：${error.message}`;
                            if(!options.partialRound || !(error.status || ['network','timeout','stream','mcp'].includes(error.code)))throw error;
                            // MCP 仅在确认未提交计费调用时暴露 429；其他失败（包括下载）绝不重发。
                            if (error.status === 429 && !retried.has(index)) {
                                retried.add(index);
                                limit = 1;
                                if (mcp && Number.isFinite(error.retryAfterMs) && error.retryAfterMs > 0)
                                    cooldownUntil = Math.max(cooldownUntil, Date.now() + error.retryAfterMs);
                                queue.push(index);
                                return null;
                            }
                            failures.push({ piece: index + 1, error: error });
                            if(error.missingReference)badVoices.add(identities.get(unit.speakerId));
                            else halted=true;
                            unavailable.push({piece:index+1,speakerId:unit.speakerId,reason:error.missingReference?'missing-reference':'provider-unavailable',status:error.status||0});
                            return null;
                        });
                        check();
                        if (!audio) return;
                        await (options.validateAudio || validateAudio)(audio.blob);
                        check();
                        // 暂存有上限：落盘持续失败时不再无限占用内存，最早的一条让位重新合成。
                        while (pendingAudio.size >= UNSAVED_LIMIT) pendingAudio.delete(pendingAudio.keys().next().value);
                        pendingAudio.set(pendingKey, audio);
                        pending = audio;
                    }
                    var saved = await speechStore.putClip(turn, {
                        unitId: unit.id,
                        cacheKey: cacheKey,
                        speakerId: unit.speakerId,
                        blob: pending.blob,
                        ...(localGain && volumeDb ? { playbackDb: volumeDb } : {}),
                    });
                    check();
                    if (!saved.retained) throw new Error('本轮已超出语音保留范围，未发布声音');
                    pendingAudio.delete(pendingKey);
                }
                results[index] = { unitId: unit.id, speakerId: unit.speakerId };
                // Only committed IndexedDB writes and validated cache hits are visible to the stage.
                if (options.onClipReady) options.onClipReady(unit.id, turn);
                if (options.onProgress) options.onProgress(++done, units.length);
            }
            async function worker() {
                // 首个未预期错误后不再领取新片段；在飞请求自然收尾，不留半成品记录。
                // 限流后多余 worker 完成在飞任务就退出，最后一个负责清空队列。
                while (!failure && inFlight < limit && !stopQueued()) {
                    // 限流重排的片段排在原文顺序之后，避免反复抢占。
                    var index = cursor < units.length ? cursor++ : queue.length ? queue.shift() : -1;
                    if (index < 0) break;
                    inFlight++;
                    try {
                        await runUnit(index);
                    } catch (error) {
                        if (!failure) failure = error;
                    } finally {
                        inFlight--;
                    }
                }
            }
            await Promise.all(
                Array.from({ length: limit }, function () {
                    return worker();
                }),
            );
            if (failure) throw failure;
            var result = results.filter(Boolean);
            // 并发完成后按片段序号归并，部分失败汇总与串行时一致。
            unavailable.sort(function (a, b) {
                return a.piece - b.piece;
            });
            var firstError = failures.length
                ? failures.slice().sort(function (a, b) {
                      return a.piece - b.piece;
                  })[0].error
                : null;
            // 最后一次进度回调也可能停止本轮；取消后不再显示部分失败汇总。
            check();
            if (stopQueued()) return { disabled: false, clips: result, unavailable, stopped: true };
            if (options.partialRound && !result.length && unavailable.length && firstError)
                throw firstError; // 后台任务由调度方记录错误，不进入前台弹窗。
            if (!background && options.partialRound && unavailable.length) {
                // 按本次准备汇总一次，不能逐片弹窗，也不能把部分就绪当作完全成功。
                var notice = '本轮配音未全部完成（已准备 ' + result.length + '/' + units.length + ' 个片段）。';
                if (badVoices.size)
                    notice += '\n有 ' + badVoices.size + ' 条声线不存在，已跳过这些声线的未缓存对白，请在语音配置中检查绑定。';
                if (halted)
                    notice += '\n语音服务请求失败，已停止其余未缓存片段的合成，请检查服务配置或网络后再试。';
                notice += '\n已准备成功的录音已保留，其余对白本轮无录音。';
                if (firstError) notice += '\n首次失败原因：' + firstError.message;
                if (typeof showModal === 'function')
                    showModal(notice.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>'));
                else if (typeof alert === 'function') alert(notice);
            }
            return { disabled: false, clips: result, unavailable };
        } finally {
            if (options.signal) options.signal.removeEventListener('abort', abort);
            if (active === job) active = null;
            if (backgroundJob === job) backgroundJob = null;
        }
    }
    async function play(workspaceId, turnId, unitId) {
        var context = mediaContext.capture();
        if (workspaceId !== owner()) throw new Error('不能播放其他Workspace的语音');
        return speechPlayer.play(
            async function () {
                var clip = await speechStore.getClip(workspaceId, turnId, unitId);
                if (workspaceId !== owner() || !mediaContext.isCurrent(context))
                    throw new DOMException('游戏上下文已变更', 'AbortError');
                if (!clip) throw new Error('本机无此语音，可能已超出最近10轮；不会自动重新生成');
                return clip.blob;
            },
            { workspaceId: workspaceId, turnId: turnId, unitId: unitId },
        );
    }
    // The game-facing entry: storage/provider objects stay within the speech feature.
    return {
        projectDialogue: speechPlan.projectDialogue,
        getConfig: getConfig,
        saveConfig: saveConfig,
        prepare: prepare,
        play: play,
        stop: stop,
        stopBackground: stopBackground,
        stopPlayback: stopPlayback,
        isBusy: function () {
            return !!active;
        },
        workspaceId: owner,
        validateAudio: validateAudio,
        renderHash: renderHash,
        hash: speechPlan.hash,
        beginTurn: speechTurn.begin,
        finishTurn: speechTurn.finish,
        resumeTurn: speechTurn.resume,
        releaseTurn: speechTurn.release,
        setTurnCompletion: speechTurn.setCompletion,
        turnInstruction: speechTurn.instruction,
        hasActiveTurn: speechTurn.active,
        cancelBackground: speechTurn.cancelBackground,
        cancelTurn: speechTurn.cancel,
        guardProgress: speechTurn.guardProgress,
        progressReason: speechTurn.progressReason,
        loadPending: speechRound.load,
        withRoundLease: speechRound.withLease,
    };
})();
