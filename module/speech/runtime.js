/** M3 local round draft and cache identity. One pending round per Workspace; never settles gameplay. */
var speechRound = (function () {
    'use strict';
    var MAX_CHARS = 3000,
        MAX_CLIPS = MAX_CHARS, // each non-empty paid clip consumes at least one character
        LARGE_BATCH = 64,
        leaseContext = null;
    // Synchronous user-entry gate. Existing isBusy keeps its actual in-flight meaning.
    var pendingCache = { ready: false, pending: false, id: null, phase: null },
        cacheRevision = 0;
    function rememberPending(draft, revision) {
        if (revision !== undefined && revision !== cacheRevision) return;
        cacheRevision++;
        pendingCache = {
            ready: true,
            pending: !!pending(draft),
            id: draft ? draft.id : null,
            phase: draft ? draft.phase : null,
        };
    }
    function pendingState() {
        return Object.assign({}, pendingCache);
    }
    function owner() {
        return mediaContext.workspaceId();
    }
    function characters() {
        return Object.keys(npcs)
            .filter(function (id) {
                return id !== 'USER';
            })
            .map(function (id) {
                return { id: id, name: npcs[id].name };
            });
    }
    function sorted(value) {
        if (Array.isArray(value)) return value.map(sorted);
        if (value && typeof value === 'object') {
            var out = {};
            Object.keys(value)
                .sort()
                .forEach(function (k) {
                    Object.defineProperty(out, k, { value: sorted(value[k]), enumerable: true });
                });
            return out;
        }
        return value;
    }
    function check(workspaceId, signal) {
        if (
            workspaceId !== owner() ||
            (signal && signal.aborted) ||
            (leaseContext && !mediaContext.isCurrent(leaseContext))
        )
            throw new DOMException('整轮准备已取消或工作区已切换', 'AbortError');
    }
    function key(workspaceId) {
        return 'round-draft:' + workspaceId;
    }
    async function preferences(workspaceId) {
        workspaceId = workspaceId || owner();
        const stored = await speechStore.getSetting('round-speech:' + workspaceId);
        // 旧版只启用单句的玩家保持手动试听，不能因迁移自动产生整轮费用。
        let selected = stored;
        let mode = stored?.mode || 'round';
        if (!stored || (stored.version !== 3 && !stored.enabled)) {
            const single = await speechStore.getSetting('single-test:' + workspaceId);
            if (single?.enabled && single.provider === 'fish-drama3') {
                selected = single;
                mode = 'single';
            }
        }
        return {
            enabled: selected?.enabled === true && selected.provider === 'fish-drama3',
            mode,
            targetNpcId: selected?.targetNpcId || '',
            maxChars: MAX_CHARS,
            maxClips: MAX_CLIPS,
        };
    }
    function requireConnection(provider) {
        speechDrama3.normalizeConfig(provider);
        if (provider.channel !== 'mcp') return speechTransport.endpoint();
        if (!globalThis.fishMcp?.connected()) throw new Error('请先登录 Fish 网页积分账号。');
        return 'https://api.fish.audio/mcp';
    }
    async function savePreferences(value, workspaceId) {
        workspaceId = workspaceId || owner();
        check(workspaceId);
        const previous = await preferences(workspaceId);
        const mode = value.mode ?? previous.mode;
        const targetNpcId = value.targetNpcId ?? previous.targetNpcId;
        if (mode !== 'round' && mode !== 'single') throw new Error('请选择配音方式');
        if (value.enabled && mode === 'round') {
            // 玩家先保存连接，再开启收费整轮；无声线时仍能进入配置，补齐角色绑定。
            const config = await speechService.getConfig(workspaceId);
            requireConnection(config.provider);
        }
        if (value.enabled && mode === 'single' && (!npcs[targetNpcId] || targetNpcId === 'USER')) {
            throw new Error('请选择已注册的单句测试角色');
        }
        check(workspaceId);
        await speechStore.setSetting('round-speech:' + workspaceId, {
            version: 3,
            mode,
            targetNpcId,
            provider: 'fish-drama3',
            enabled: value.enabled === true,
        });
        if (!value.enabled || mode !== 'round') {
            speechTurn.stopBackground();
            if (typeof speechBackground !== 'undefined') speechBackground.signalTabs?.('off');
        }
        return preferences(workspaceId);
    }
    async function settings(workspaceId) {
        var config = structuredClone(await speechService.getConfig(workspaceId));
        check(workspaceId);
        var endpoint = requireConnection(config.provider);
        if (
            !characters().some(function (c) {
                return (
                    config.voices[c.id] &&
                    config.voices[c.id].kind === 'fish-drama3' &&
                    typeof config.voices[c.id].speakerId === 'string' &&
                    config.voices[c.id].speakerId.trim()
                );
            })
        )
            throw new Error('请先保存至少一个NPC声线绑定');
        // 并发路数只影响合成节奏，不改变片段身份：排除在指纹外，改它不必重新确认待办。
        var fingerprintProvider = Object.assign({}, config.provider);
        delete fingerprintProvider.concurrency;
        if (fingerprintProvider.channel === 'mcp') {
            delete fingerprintProvider.apiKey;
            delete fingerprintProvider.speed;
        } else delete fingerprintProvider.channel; // 保留旧 API 待办指纹。
        var fingerprint = await speechPlan.hash(
            JSON.stringify(
                sorted({ provider: fingerprintProvider, voices: config.voices, endpoint: endpoint }),
            ),
        );
        check(workspaceId);
        config.enabled = true;
        return { settings: config, fingerprint: fingerprint };
    }
    async function context(workspaceId, prefs) {
        prefs = prefs || await preferences(workspaceId);
        check(workspaceId);
        if (!prefs.enabled || prefs.mode !== 'round') return null;
        var captured = await settings(workspaceId);
        return {
            version: 'round-v1',
            workspaceId: workspaceId,
            settingsFingerprint: captured.fingerprint,
            maxChars: MAX_CHARS,
            maxClips: MAX_CLIPS,
            finishReason: null,
        };
    }
    async function withLease(workspaceId, operation) {
        check(workspaceId);
        if (!navigator.locks) throw new Error('当前环境不支持整轮语音锁，请先关闭整轮朗读');
        return navigator.locks.request(
            'jxz-round:' + workspaceId,
            { mode: 'exclusive', ifAvailable: true },
            async function (lock) {
                if (!lock) throw new Error('另一个页面正在处理本轮声音');
                check(workspaceId);
                var context = mediaContext.capture();
                leaseContext = context;
                try {
                    return await operation();
                } finally {
                    if (leaseContext === context) leaseContext = null;
                }
            },
        );
    }
    async function load(workspaceId) {
        workspaceId = workspaceId || owner();
        var revision = workspaceId === owner() ? ++cacheRevision : null;
        try {
            var draft = await speechStore.getSetting(key(workspaceId));
            if (
                draft &&
                (draft.schema !== 1 ||
                    draft.renderVersion !== 'drama3-v1' ||
                    draft.workspaceId !== workspaceId ||
                    typeof draft.id !== 'string' ||
                    ![
                        'draft',
                        'preparing',
                        'paused',
                        'ready',
                        'committing',
                        'published',
                        'discarded',
                    ].includes(draft.phase))
            )
                throw new Error('本机整轮待办结构不兼容，未覆盖旧数据');
            if (revision !== null) rememberPending(draft, revision);
            return draft ? structuredClone(draft) : null;
        } catch (error) {
            // Unavailable optional storage must not disable an otherwise default-off text game.
            // A previously observed pending draft remains blocked until a successful read/write resolves it.
            if (revision !== null && revision === cacheRevision) {
                cacheRevision++;
                pendingCache = Object.assign({}, pendingCache, { ready: true });
            }
            throw error;
        }
    }
    function pending(draft) {
        return draft && !['published', 'discarded'].includes(draft.phase);
    }
    async function assertNoPending(workspaceId) {
        var old = await load(workspaceId);
        check(workspaceId);
        if (pending(old))
            throw new Error('此工作区还有整轮语音待办，请先在语音配置中继续、无声发布或放弃');
    }
    // Caller holds the round lease. No key/provider object is persisted with the story draft.
    async function create(input, ctx, signal) {
        input = structuredClone(input);
        ctx = structuredClone(ctx);
        check(ctx.workspaceId, signal);
        await assertNoPending(ctx.workspaceId);
        var baseline = await mediaContext.publicationFingerprint();
        check(ctx.workspaceId, signal);
        var draft = {
            schema: 1,
            renderVersion: 'drama3-v1',
            id: 'sr_' + crypto.randomUUID().replace(/-/g, ''),
            workspaceId: ctx.workspaceId,
            createdAt: Date.now(),
            phase: 'draft',
            fingerprintVersion: 2,
            baseFingerprint: baseline,
            settingsFingerprint: ctx.settingsFingerprint,
            finishReason: ctx.finishReason,
            maxChars: MAX_CHARS,
            maxClips: MAX_CLIPS,
            input: {
                ...(ctx.nsfwScene ? { nsfwScene: true } : {}),
                preprocessed: input.preprocessed,
                rawText: input.rawText,
                rawSource: input.rawSource,
                mainText: input.mainText,
                isRegenerate: !!input.isRegenerate,
                summarySource: input.summarySource || null,
            },
            readingPlan: input.readingPlan,
            plan: input.plan,
            silent: false,
            error: '',
        };
        draft.payloadHash = await speechPlan.hash(
            JSON.stringify({ input: draft.input, readingPlan: draft.readingPlan }),
        );
        check(ctx.workspaceId, signal);
        await speechStore.setSetting(key(draft.workspaceId), draft);
        if (draft.workspaceId === owner()) rememberPending(draft);
        check(ctx.workspaceId, signal);
        return draft;
    }
    async function update(draft, patch) {
        var current = await load(draft.workspaceId);
        if (!current || current.id !== draft.id) throw new Error('整轮待办已失效，未覆盖新待办');
        if (['published', 'discarded'].includes(current.phase)) {
            if (Object.keys(patch).length !== 1 || patch.phase !== current.phase)
                throw new Error('整轮待办已结束');
            return current;
        }
        var fields = ['phase', 'silent', 'error', 'settingsFingerprint', 'plan'];
        if (
            !patch ||
            typeof patch !== 'object' ||
            Array.isArray(patch) ||
            Object.keys(patch).some(function (k) {
                return !fields.includes(k);
            }) ||
            (patch.phase !== undefined &&
                ![
                    'draft',
                    'preparing',
                    'paused',
                    'ready',
                    'committing',
                    'published',
                    'discarded',
                ].includes(patch.phase))
        )
            throw new Error('整轮待办更新字段无效');
        var next = Object.assign({}, current, structuredClone(patch), { updatedAt: Date.now() });
        await speechStore.setSetting(key(draft.workspaceId), next);
        if (draft.workspaceId === owner()) rememberPending(next);
        return next;
    }
    async function assertCurrent(draft, signal) {
        check(draft.workspaceId, signal);
        var current = await load(draft.workspaceId);
        check(draft.workspaceId, signal);
        if (
            !current ||
            current.id !== draft.id ||
            !pending(current) ||
            current.phase === 'committing'
        )
            throw new Error('此待办已结束或上次提交状态待核对，不能重复结算');
        var payloadHash = await speechPlan.hash(
            JSON.stringify({ input: draft.input, readingPlan: draft.readingPlan }),
        );
        check(draft.workspaceId, signal);
        if (payloadHash !== draft.payloadHash)
            throw new Error('整轮待办内容已损坏，未提交游戏状态');
        var baseline = await mediaContext.publicationFingerprint(draft.fingerprintVersion ?? 1);
        check(draft.workspaceId, signal);
        if (baseline !== draft.baseFingerprint)
            throw new Error('游戏进度已变化，不能将旧配音待办发布到当前状态');
    }
    // Transient stage view only. Never commit a partial assistant message to the save.
    let live = null;
    function notifyStage() {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function')
            window.dispatchEvent(new CustomEvent('speech-round-progress'));
    }
    function endPreview(id) {
        if (!live || live.id !== id) return;
        live.signal.removeEventListener('abort', live.cancel);
        live = null;
        notifyStage();
    }
    function preview(source) {
        if (!live || live.source !== source || live.signal.aborted || live.workspaceId !== owner() || !mediaContext.isCurrent(live.context)) return null;
        return live;
    }
    function beginPreview(draft, plan, signal) {
        const view = live = {
            id:draft.id, published:!!draft.saved, source:plan.source, workspaceId:draft.workspaceId, context:mediaContext.capture(),
            turnId:audioTurnId(draft.id,plan.audioModel), sourceHash:plan.sourceHash, planHash:plan.planHash,
            signal, cancel:()=>endPreview(draft.id), units:plan.units, ready:new Set(), readingPlan:draft.readingPlan,
        };
        signal.addEventListener('abort',view.cancel,{once:true});
        const byId = new Map(plan.units.map(unit=>[unit.id+'/0',unit]));
        notifyStage();
        return (id,turn)=>{
            if (preview(view.source)!==view || turn.turnId!==view.turnId || !byId.has(id)) return;
            view.renderHash=turn.renderHash;
            view.renderVersion=turn.renderVersion;
            view.ready.add(id);
            notifyStage();
        };
    }
    async function prepare(draft, options) {
        options = options || {};
        await assertCurrent(draft, options.signal);
        if (draft.renderVersion !== 'drama3-v1')
            throw new Error('语音待办版本不受支持，原记录保持不变');
        var captured = await settings(draft.workspaceId);
        check(draft.workspaceId, options.signal);
        if (captured.fingerprint !== draft.settingsFingerprint) {
            if (options.adoptSettings !== captured.fingerprint)
                throw new Error('连接或声线已经改变，请暂停后从待办入口确认使用当前配置');
            draft = await update(draft, { settingsFingerprint: captured.fingerprint });
            check(draft.workspaceId, options.signal);
        }
        var plan = await speechRoundPlan.compile(draft.input.rawSource, characters(), {
            expectedSourceHash: draft.plan.sourceHash,
            dialogueScope: draft.plan.dialogueScope,
            finishReason: draft.finishReason,
            readingPlan: draft.readingPlan,
            voices: captured.settings.voices,
            maxChars: MAX_CHARS,
            maxClips: MAX_CLIPS,
        });
        check(draft.workspaceId, options.signal);
        if (plan.issues.length) {
            var reasons = {
                'completion-not-confirmed': '主回复结束标志不完整',
                'line-unmarked': '正文行缺少台词标记',
                'uncertain-speaker': '说话人归属不确定',
                'unbound-npc': 'NPC尚未绑定声线',
                'max-chars': '台词超过' + MAX_CHARS + '字上限',
                'max-clips': '语音超过' + MAX_CLIPS + '片段上限',
                'invalid-marker': '台词标记格式不合法',
                'invalid-segment': '台词片段不合法',
                'line-shape': '正文分隔格式不支持',
            };
            throw new Error(
                '本轮台词尚不能自动配音：' +
                    Array.from(
                        new Set(
                            plan.issues.map(function (i) {
                                return (
                                    (i.speakerId && npcs[i.speakerId]
                                        ? npcs[i.speakerId].name + '：'
                                        : '') +
                                    (reasons[i.reason] || '台词或阅读范围未通过校验') +
                                    '（' +
                                    i.reason +
                                    '）'
                                );
                            }),
                        ),
                    )
                        .slice(0, 4)
                        .join('；'),
            );
        }
        if (
            plan.source !== draft.input.mainText ||
            plan.sourceHash !== draft.plan.sourceHash ||
            (!draft.plan.issues.length && !plan.omittedVoices?.length && plan.planHash !== draft.plan.planHash)
        )
            throw new Error('待办编排与原文身份不一致，未准备声音');
        if(plan.units.length>LARGE_BATCH && options.approvedBatch!==plan.planHash){
            const error=new Error(`本轮有 ${plan.units.length} 个配音片段。继续将按实际合成量计费。`);
            error.batchHash=plan.planHash;
            throw error;
        }
        plan.nsfwScene = draft.input.nsfwScene === true;
        plan.audioModel = speechDrama3.modelForScene(captured.settings.provider, plan.nsfwScene);
        draft = await update(draft, { phase: 'preparing', error: '' });
        check(draft.workspaceId, options.signal);
        if (plan.units.length){
            const prepared=await speechService.prepare(
                {
                    workspaceId: draft.workspaceId,
                    turnId: audioTurnId(draft.id, plan.audioModel),
                    sourceHash: plan.sourceHash,
                    createdAt: draft.createdAt,
                },
                plan,
                {
                    settings: captured.settings,
                    partialRound: true,
                    signal: options.signal,
                    onProgress: options.onProgress,
                    onClipReady: options.preview ? beginPreview(draft, plan, options.signal) : undefined,
                },
            );
            if(prepared.unavailable?.length){
                plan.availableClips=prepared.clips.map(c=>c.unitId);
                plan.voiceFailures=prepared.unavailable;
            }
        }
        check(draft.workspaceId, options.signal);
        return update(draft, { phase: 'ready', silent: !(plan.availableClips||plan.units).length, plan: plan, error: '' });
    }
    function audioTurnId(draftId, model = 'drama-3') {
        // D3 已发布录音保留原键；暂停后明确换模型时不覆盖之前已付费的片段。
        return model === 'drama-3' ? 'm3:' + draftId : 'm3:' + model + ':' + draftId;
    }
    function record(draft) {
        return {
            version: 'round-v1',
            draftId: draft.id,
            audioTurnId: audioTurnId(draft.id, draft.plan.audioModel),
            ...(draft.plan.audioModel ? { audioModel: draft.plan.audioModel } : {}),
            rawSource: draft.input.rawSource,
            ...(draft.plan.dialogueScope ? { dialogueScope: draft.plan.dialogueScope } : {}),
            ...(draft.plan.omittedVoices?.length ? {omittedVoices:draft.plan.omittedVoices} : {}),
            ...(draft.plan.availableClips ? {availableClips:draft.plan.availableClips,voiceFailures:draft.plan.voiceFailures} : {}),
            sourceHash: draft.plan.sourceHash,
            planHash: draft.plan.planHash,
            finishReason: draft.finishReason,
            status: draft.silent ? 'silent' : 'ready',
            renderVersion: 'drama3-v1',
        };
    }
    async function discard(id) {
        return withLease(owner(), async function () {
            var draft = await load();
            if (!draft || draft.id !== id) throw new Error('待办不存在');
            if (draft.phase === 'committing') throw new Error('提交状态待核对，不能自动放弃或重放');
            return update(draft, { phase: 'discarded' });
        });
    }
    async function replay(message, readingPlan, index) {
        var workspaceId = owner(),
            copy = structuredClone(message),
            saved = copy && copy.roundSpeech;
        if (
            !saved ||
            saved.version !== 'round-v1' ||
            saved.renderVersion !== 'drama3-v1' ||
            (saved.status !== 'ready' && !(saved.background && saved.status === 'background')) ||
            saved.audioTurnId !== audioTurnId(saved.draftId, saved.audioModel)
        )
            return null;
        var plan = await speechRoundPlan.compile(saved.rawSource, characters(), {
            expectedSourceHash: saved.sourceHash,
            finishReason: saved.finishReason,
            dialogueScope: saved.dialogueScope,
            omittedVoices: saved.omittedVoices,
            readingPlan: readingPlan,
            maxChars: MAX_CHARS,
            maxClips: MAX_CLIPS,
        });
        check(workspaceId);
        if (
            plan.issues.length ||
            plan.source !== copy.content ||
            plan.sourceHash !== saved.sourceHash ||
            plan.planHash !== saved.planHash
        )
            return null;
        var turn = await speechStore.getTurn(workspaceId, saved.audioTurnId);
        check(workspaceId);
        if (
            !turn ||
            turn.id !== JSON.stringify([workspaceId, saved.audioTurnId]) ||
            turn.workspaceId !== workspaceId ||
            turn.turnId !== saved.audioTurnId ||
            turn.sourceHash !== plan.sourceHash ||
            turn.planHash !== plan.planHash ||
            !Array.isArray(turn.units) ||
            turn.units.length !== plan.units.length
        )
            return null;
        if (
            turn.renderVersion !== 'drama3-v1' ||
            (saved.audioModel ?? 'drama-3') !== (turn.model ?? 'drama-3') ||
            turn.renderHash !== (await speechPlan.renderHash(plan.units, turn.model))
        )
            return null;
        check(workspaceId);
        if (
            plan.units.some(function (u, i) {
                var chunk = turn.units[i];
                return (
                    !chunk ||
                    chunk.id !== u.id + '/0' ||
                    ['text', 'speakerId', 'sourceLine', 'start', 'end'].some(function (k) {
                        return chunk[k] !== u[k];
                    })
                );
            })
        )
            return null;
        return {
            workspaceId: workspaceId,
            turnId: saved.audioTurnId,
            sourceHash: plan.sourceHash,
            planHash: plan.planHash,
            renderVersion: turn.renderVersion,
            renderHash: turn.renderHash,
            units: plan.units.filter(function (u) {
                return (index === null || u.readingIndex === index) &&
                    (saved.background ? turn.availableClips?.includes(u.id+'/0') :
                        !saved.availableClips || saved.availableClips.includes(u.id+'/0'));
            }),
        };
    }
    async function clip(binding, unit) {
        check(binding.workspaceId);
        if (
            !unit ||
            !Array.isArray(binding.units) ||
            !binding.units.some(function (u) {
                return [
                    'id',
                    'text',
                    'speakerId',
                    'sourceLine',
                    'start',
                    'end',
                    'readingIndex',
                ].every(function (k) {
                    return u[k] === unit[k];
                });
            })
        )
            throw new Error('台词不属于当前阅读短段');
        var turn = await speechStore.getTurn(binding.workspaceId, binding.turnId);
        check(binding.workspaceId);
        var id = unit.id + '/0',
            entry =
                turn &&
                Array.isArray(turn.units) &&
                turn.units.find(function (u) {
                    return u.id === id;
                });
        if (
            !turn ||
            turn.id !== JSON.stringify([binding.workspaceId, binding.turnId]) ||
            turn.workspaceId !== binding.workspaceId ||
            turn.turnId !== binding.turnId ||
            turn.sourceHash !== binding.sourceHash ||
            turn.planHash !== binding.planHash ||
            turn.renderVersion !== binding.renderVersion ||
            turn.renderHash !== binding.renderHash ||
            !entry ||
            ['text', 'speakerId', 'sourceLine', 'start', 'end'].some(function (k) {
                return entry[k] !== unit[k];
            })
        )
            throw new Error('本段声音已失效');
        var clip = await speechStore.getClip(binding.workspaceId, binding.turnId, id);
        check(binding.workspaceId);
        if (
            !clip ||
            clip.id !== JSON.stringify([binding.workspaceId, binding.turnId, id]) ||
            clip.turnKey !== JSON.stringify([binding.workspaceId, binding.turnId]) ||
            clip.unitId !== id ||
            clip.speakerId !== unit.speakerId ||
            typeof clip.cacheKey !== 'string' ||
            !clip.cacheKey.trim() ||
            !(clip.blob instanceof Blob) ||
            !(globalThis.speechDrama3?.isSupportedAudioMime?.(clip.blob.type) ?? (clip.blob.type === 'audio/mpeg')) ||
            !clip.blob.size ||
            clip.blob.size > 16 * 1024 * 1024 ||
            clip.bytes !== clip.blob.size
        )
            throw new Error('本段没有可播放的完整录音');
        return clip.blob;
    }
    return {
        preferences: preferences,
        savePreferences: savePreferences,
        context: context,
        settings: settings,
        characters: characters,
        withLease: withLease,
        load: load,
        pending: pending,
        pendingState: pendingState,
        assertNoPending: assertNoPending,
        create: create,
        update: update,
        assertCurrent: assertCurrent,
        prepare: prepare,
        record: record,
        discard: discard,
        preview, beginPreview, endPreview,
        limits: Object.freeze({maxChars: MAX_CHARS, maxClips: MAX_CLIPS, largeBatch: LARGE_BATCH}),
        replay: replay,
        clip: clip,
    };
})();

/** Game-facing speech coordination. The supplied commit callback owns all gameplay side effects. */
var speechTurn = (function () {
    'use strict';
    var active = null;
    var COMPLETE = ['stop', 'STOP', 'end_turn', 'tool_calls'];
    function assertContext(ctx) {
        if (!ctx || !mediaContext.isCurrent(ctx.context) || ctx.controller.signal.aborted)
            throw new DOMException('本轮语音准备已取消', 'AbortError');
    }
    function cancel() {
        if (active) active.controller.abort();
        speechService.stop();
    }
    function progressReason() {
        var state = speechRound.pendingState();
        if (!state.ready) return '正在读取本机声音待办，请稍后再行动；游戏设置仍可打开。';
        if (!state.pending) return '';
        return state.phase === 'committing'
            ? '声音待办的提交状态待核对，请先到AI配置 → 语音配置检查已发布状态，暂不能开始新行动。'
            : '请先处理声音待办：在AI配置 → 语音配置中继续准备、本轮无声继续或放弃待办，再进行新行动。';
    }
    function guardProgress() {
        var reason = progressReason();
        if (!reason) return true;
        if (typeof showModal === 'function') showModal(reason);
        return false;
    }
    async function begin(options) {
        const background = options?.background === true && typeof speechBackground !== 'undefined';
        if (background) speechBackground.advance();
        var context = mediaContext.capture(),
            workspaceId = mediaContext.workspaceId();
        var pending;
        try {
            pending = await speechRound.load(workspaceId);
        } catch (_) {
            if (!mediaContext.isCurrent(context))
                throw new DOMException('游戏上下文已变更', 'AbortError');
            if (speechRound.pendingState().pending) throw new Error(progressReason());
            console.warn('[Speech] 本机语音状态暂不可读，本轮继续正文流程');
            return null;
        }
        if (speechRound.pending(pending))
            throw new Error('本机还有待发布的语音正文，请先在语音配置中处理');
        let prefs;
        try {
            prefs = await speechRound.preferences(workspaceId);
        } catch (_) {
            if (!mediaContext.isCurrent(context)) throw new DOMException('游戏上下文已变更', 'AbortError');
            console.warn('[Speech] 本机语音设置暂不可读，本轮继续正文流程');
            return null;
        }
        if (!mediaContext.isCurrent(context)) throw new DOMException('游戏上下文已变更', 'AbortError');
        if (!prefs.enabled) return null;
        // A disconnected account must not prevent a story request. Validate it in the worker.
        const round = background && prefs.mode === 'round' ? {...speechRound.limits, workspaceId} : await speechRound.context(workspaceId, prefs);
        if (!mediaContext.isCurrent(context)) throw new DOMException('游戏上下文已变更', 'AbortError');
        var ctx = {
            kind: prefs.mode,
            background: background && prefs.mode === 'round',
            workspaceId: workspaceId,
            context: context,
            controller: new AbortController(),
            round: round,
            targetNpcId: prefs.targetNpcId,
            finishReason: null,
        };
        active = ctx;
        return ctx;
    }
    function release(ctx) {
        if (active === ctx) active = null;
    }
    function instruction(ctx) {
        if (!ctx) return '';
        // 这里只增补开配音时的表现指导，不改写常驻110格式或模型选择。
        return [
            '本轮准备配音：用1至24字中文短句说明角色怎样把这句话说给对方听。',
            '日常交谈平实，试探、掩饰或情绪转折可写出一句内的变化，例如“问得很轻，最后一个字悬着等对方接话”。',
            '感叹号不等于喊叫，不堆情绪词，不改写台词凑字数。',
            '从双方有意撩拨开始到事后余韵结束，参与并开口的NPC按本句时刻选择一个阶段前缀：调情、诱惑、挑逗、欲迎还拒；前戏中、亲密前戏、欲望升温；性爱中、交合中、激情性爱、激烈性爱、快感强烈；接近高潮；正在高潮、达到高潮；高潮刚过、高潮后喘息；性爱后、事后温存、余韵中。前缀后只写可直接听到的语速、气息、停顿、颤声、哭腔或呻吟，不写身体动作。每句只选一个阶段，完整描述最多24字；旁观、打断或谈论他人时不用，不根据第五字段判定。',
            '归属沿用台本规则，不给世界书临时人物借用其他角色的声线。',
        ].join('');
    }
    async function singlePlan(text, ctx) {
        var plan = await speechPlan.fromMainText(text, speechRound.characters());
        assertContext(ctx);
        if (!COMPLETE.includes(ctx.finishReason))
            plan.issues.push({ reason: 'completion-not-confirmed' });
        return Object.assign(plan, {
            targetNpcId: ctx.targetNpcId,
            finishReason: ctx.finishReason,
            renderVersion: 'drama3-v1',
        });
    }
    function envelope(raw) {
        var parsed = responseParser.run(raw);
        if (
            !parsed.mainText ||
            !parsed.summaries ||
            !parsed.summaries.length ||
            parsed.sideNote === null
        )
            throw new Error('本轮正文格式不完整，未进入语音提交');
        return parsed;
    }
    function evidence(draft) {
        return storageService.loadUIConversation().filter(function (m) {
            return m && m.roundSpeech && m.roundSpeech.draftId === draft.id;
        });
    }
    async function publish(draft, ctx, options, commit, status) {
        options = options || {};
        assertContext(ctx);
        var previous = evidence(draft);
        if (previous.length) {
            if (previous.length !== 1 || previous[0].content !== draft.input.mainText)
                throw new Error('待办发布记录需要核对');
            await speechRound.update(draft, { phase: 'published' });
            return true;
        }
        await speechRound.assertCurrent(draft, ctx.controller.signal);
        assertContext(ctx);
        var commitStarted = false;
        try {
            if (options.silent)
                draft = await speechRound.update(draft, { silent: true, phase: 'ready' });
            while (!draft.silent) {
                assertContext(ctx);
                if (status) status('准备本轮声音…');
                try {
                    draft = await speechRound.prepare(draft, {
                        preview: true,
                        signal: ctx.controller.signal,
                        adoptSettings: options.adoptSettings,
                        approvedBatch: options.approvedBatch,
                        onProgress: function (done, total) {
                            if (status) status('声音准备 ' + done + ' / ' + total);
                        },
                    });
                    assertContext(ctx);
                    break;
                } catch (error) {
                    assertContext(ctx);
                    speechRound.endPreview(draft.id);
                    options.adoptSettings = null;
                    draft = await speechRound.update(draft, {
                        phase: 'paused',
                        error: String(error.message || error).slice(0, 300),
                    });
                    var choice = await speechRoundUI.decision(draft, error, ctx.controller.signal);
                    assertContext(ctx);
                    if (choice === 'pause') return false;
                    if (choice === 'retry' && error.batchHash) options.approvedBatch=error.batchHash;
                    if (choice === 'silent') {
                        draft = await speechRound.update(draft, { silent: true, phase: 'ready' });
                        break;
                    }
                }
            }
            await speechRound.assertCurrent(draft, ctx.controller.signal);
            assertContext(ctx);
            draft = await speechRound.update(draft, { phase: 'committing' });
            assertContext(ctx);
            commitStarted = true;
            var success = await commit(
                draft.input.preprocessed,
                draft.input.rawText,
                draft.input.isRegenerate,
                {
                    mainText: draft.input.mainText,
                    readingPlan: draft.readingPlan,
                    roundSpeech: speechRound.record(draft),
                },
            );
            assertContext(ctx);
            var saved = evidence(draft);
            if (saved.length !== 1 || saved[0].content !== draft.input.mainText)
                throw new Error('本轮提交结果需要核对');
            await speechRound.update(draft, { phase: 'published' });
            return success;
        } catch (error) {
            if (!commitStarted && mediaContext.isCurrent(ctx.context)) {
                var current = await speechRound.load(ctx.workspaceId);
                if (
                    current &&
                    current.id === draft.id &&
                    speechRound.pending(current) &&
                    current.phase !== 'committing'
                )
                    await speechRound.update(current, {
                        phase: 'paused',
                        error: String(error.message || error).slice(0, 300),
                    });
            }
            if (error.name === 'AbortError') return false;
            throw error;
        } finally {
            speechRound.endPreview(draft.id);
        }
    }
    async function finish(ctx, preprocessed, rawText, isRegenerate, commit, status) {
        if (!ctx) return commit(preprocessed, rawText, isRegenerate);
        assertContext(ctx);
        if (ctx.background) {
            return speechBackground.publish(ctx, preprocessed, rawText, isRegenerate, commit);
        }
        var parsed = ctx.kind === 'round' ? envelope(rawText) : responseParser.run(rawText);
        if (ctx.kind === 'single') {
            var single = await singlePlan(parsed.mainText, ctx);
            return commit(preprocessed, rawText, isRegenerate, {
                mainText: single.source,
                singleSpeech: ctx.nsfwScene ? { ...single, nsfwScene: true } : single,
            });
        }
        ctx.round.nsfwScene = ctx.nsfwScene;
        ctx.round.finishReason = ctx.finishReason;
        var clean = await speechPlan.fromMainText(parsed.mainText, speechRound.characters(), {roundProjection:true});
        assertContext(ctx);
        var reading = presentationPlan.validate(
            clean.source,
            presentationPlan.captureCurrent(clean.source, 'committed', ''),
        );
        var plan = await speechRoundPlan.compile(parsed.mainText, speechRound.characters(), {
            dialogueScope: 'quoted-lead-v2',
            finishReason: ctx.finishReason,
            readingPlan: reading,
            maxChars: ctx.round.maxChars,
            maxClips: ctx.round.maxClips,
        });
        assertContext(ctx);
        if (typeof summaryRunner !== 'undefined' && summaryRunner.isRunning())
            summaryRunner.cancel();
        if (typeof eventRunner !== 'undefined' && eventRunner.cancel) eventRunner.cancel();
        if (typeof locationRunner !== 'undefined' && locationRunner.cancel) locationRunner.cancel();
        var draft = await speechRound.create(
            {
                preprocessed: preprocessed,
                rawText: rawText,
                rawSource: parsed.mainText,
                mainText: plan.source,
                isRegenerate: isRegenerate,
                readingPlan: reading,
                plan: plan,
            },
            ctx.round,
            ctx.controller.signal,
        );
        assertContext(ctx);
        return publish(draft, ctx, {}, commit, status);
    }
    async function resume(id, options, commit, status) {
        var ctx = {
            kind: 'round',
            workspaceId: mediaContext.workspaceId(),
            context: mediaContext.capture(),
            controller: new AbortController(),
        };
        active = ctx;
        try {
            return await speechRound.withLease(ctx.workspaceId, async function () {
                var draft = await speechRound.load(ctx.workspaceId);
                assertContext(ctx);
                if (!draft || draft.id !== id) throw new Error('这份语音待办已失效');
                return publish(draft, ctx, options, commit, status);
            });
        } finally {
            release(ctx);
        }
    }
    return {
        stopBackground: id => typeof speechBackground !== 'undefined' && speechBackground.stop(id),
        cancelBackground: () => typeof speechBackground !== 'undefined' && speechBackground.cancel(),
        retryBackground: id => speechBackground.retry(id),
        setBackgroundPolicy: value => speechBackground.setPolicy(value),
        backgroundPolicy: () => typeof speechBackground !== 'undefined' ? speechBackground.policy() : 'stop',
        begin: begin,
        release: release,
        instruction: instruction,
        finish: finish,
        resume: resume,
        cancel: cancel,
        guardProgress: guardProgress,
        progressReason: progressReason,
        active: function () {
            return !!active;
        },
        setCompletion: function (ctx, value) {
            if (ctx) ctx.finishReason = (value && value.finishReason) || null;
        },
    };
})();
