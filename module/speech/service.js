/** TTS底层编排：单提供商、整轮并发台词、成功缓存复用；不提交剧情，不自动重试。 */
var speechService = (function () {
    'use strict';
    var active = null,
        generation = 0,
        UNSAVED_LIMIT = 8,
        // 已合成但尚未落盘的片段按 pendingKey 暂存：暂停后继续时不再为同一句重复付费。
        unsaved = new Map();
    // 按游戏角色校准新录音，换模型仍用同一补偿；回听不再叠加增益。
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
                    finish(new Error('返回的MP3不能解码，未标记为就绪'));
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
        var requestGeneration = generation,
            context = mediaContext.capture();
        turn = structuredClone(turn);
        plan = structuredClone(plan);
        var settings = structuredClone(options.settings || (await getConfig(turn.workspaceId)));
        if (!mediaContext.isCurrent(context))
            throw new DOMException('游戏上下文已变更', 'AbortError');
        if (turn.workspaceId !== owner()) throw new Error('语音正文不属于当前Workspace');
        if (!settings.enabled && !options.manual) return { disabled: true, clips: [] };
        options = Object.assign({}, options, { settings: settings, context: context });
        var locks = options.locks || (typeof navigator !== 'undefined' && navigator.locks);
        if (!locks) throw new Error('当前环境不支持跨页面语音锁，未发送付费请求');
        return locks.request(
            'jxz-speech:' + JSON.stringify([turn.workspaceId, turn.turnId]),
            { mode: 'exclusive', ifAvailable: true },
            function (lock) {
                if (
                    requestGeneration !== generation ||
                    !mediaContext.isCurrent(context) ||
                    options.signal?.aborted
                )
                    throw new DOMException('已取消语音准备', 'AbortError');
                if (!lock) throw new Error('另一页面正在准备此正文语音，请等待后重试');
                return prepareLocked(turn, plan, options);
            },
        );
    }
    async function prepareLocked(turn, plan, options) {
        options = options || {};
        if (active) throw new Error('上一轮语音仍在处理');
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
            ticket = ++generation;
        active = job;
        function check() {
            if (
                ticket !== generation ||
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
            var route = options.fetch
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
            // 整轮配音并发合成：网页代理 4 路；Android 原生桥并发能力未验证，保守取 2 路。
            // 试听等非整轮调用保持串行，付费与失败语义不变。
            var wanted = 1;
            if (options.partialRound && units.length > 1) {
                var configured = Number(settings.provider && settings.provider.concurrency);
                wanted = Number.isFinite(options.concurrency)
                    ? Math.floor(options.concurrency)
                    : Number.isInteger(configured) && configured >= 1
                      ? Math.min(configured, 8)
                      : route.mode === 'android-native' ? 2 : 4;
            }
            var limit = Math.max(1, Math.min(wanted, units.length));
            var inFlight = 0, cursor = 0, queue = [], retried = new Set();
            function sleep(ms) {
                return new Promise(function (resolve) {
                    setTimeout(resolve, ms);
                });
            }
            // 并发闸门：limit 可在运行中下调（限流后降为串行），已在飞的请求不受影响。
            async function gate() {
                while (!failure && inFlight >= limit) await sleep(30);
                if (failure) return false;
                inFlight++;
                return true;
            }
            async function runUnit(index) {
                var unit = units[index];
                check();
                var voice = settings.voices[unit.speakerId];
                const model = turn.model;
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
                        provider.speed,
                        ...(volumeDb ? [volumeDb] : []),
                        'mp3',
                        44100,
                    ]),
                );
                check();
                var cached = await speechStore.getClip(turn.workspaceId, turn.turnId, unit.id);
                check();
                if (!cached || cached.cacheKey !== cacheKey) {
                    // 已停止或该声线不存在时不再发起新的付费请求；已缓存片段照常计入结果。
                    if (halted || badVoices.has(identities.get(unit.speakerId))) return;
                    var pendingKey = JSON.stringify([
                        turn.workspaceId,
                        turn.turnId,
                        unit.id,
                        cacheKey,
                    ]);
                    var pending = unsaved.get(pendingKey);
                    if (!pending) {
                        var audio = await speechDrama3.synthesize(
                            { ...settings.provider, model },
                            {
                                text: unit.text,
                                volumeDb,
                                direction: unit.emotion || '',
                                voice: resolved.get(unit.speakerId),
                            },
                            { signal: controller.signal, fetch: transport },
                        ).catch(error => {
                            if(error.status)error.message=`片段 ${index+1}/${units.length}（${/^[A-Z]{1,2}$/.test(unit.speakerId)?unit.speakerId:'NPC'}）：${error.message}`;
                            if(!options.partialRound || !(error.status || ['network','timeout','stream'].includes(error.code)))throw error;
                            // 429 限流不是这一句的问题：降为串行并让它排到队尾重试一次，避免整轮被中止。
                            // 503 等其余状态可能是全局故障或伪装的声线诊断，按原语义停止其余片段，不重试。
                            if (error.status === 429 && !retried.has(index)) {
                                retried.add(index);
                                limit = 1;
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
                        while (unsaved.size >= UNSAVED_LIMIT) unsaved.delete(unsaved.keys().next().value);
                        unsaved.set(pendingKey, audio);
                        pending = audio;
                    }
                    var saved = await speechStore.putClip(turn, {
                        unitId: unit.id,
                        cacheKey: cacheKey,
                        speakerId: unit.speakerId,
                        blob: pending.blob,
                    });
                    check();
                    if (!saved.retained) throw new Error('本轮已超出语音保留范围，未发布声音');
                    unsaved.delete(pendingKey);
                }
                results[index] = { unitId: unit.id, speakerId: unit.speakerId };
                if (options.onProgress) options.onProgress(++done, units.length);
            }
            async function worker() {
                // 首个未预期错误后不再领取新片段；在飞请求自然收尾，不留半成品记录。
                while (!failure) {
                    // 限流重排的片段排在原文顺序之后，避免反复抢占。
                    var index = cursor < units.length ? cursor++ : queue.length ? queue.shift() : -1;
                    if (index < 0) break;
                    if (!(await gate())) break;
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
            if (options.partialRound && !result.length && unavailable.length && firstError)
                throw firstError; // 全部失败由整轮既有的重试／无声继续决策弹窗处理。
            if (options.partialRound && unavailable.length) {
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
        cancelTurn: speechTurn.cancel,
        guardProgress: speechTurn.guardProgress,
        progressReason: speechTurn.progressReason,
        loadPending: speechRound.load,
        withRoundLease: speechRound.withLease,
    };
})();
