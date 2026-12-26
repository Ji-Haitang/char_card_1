/** M3 opt-in and local pending-round decisions. Original settings and pipeline own the work. */
var speechRoundUI = (function () {
    'use strict';
    function owner() {
        return mediaContext.workspaceId();
    }
    function mountBackground(root, inGame, current) {
        if (typeof speechTurn === 'undefined' || !speechTurn.backgroundPolicy) return;
        const controls = document.createElement('div');
        controls.className = 'sr-bg-box';
        controls.innerHTML = '<label class="speech-field">进入下一回合时<select id="sr-background-policy">' +
            '<option value="stop">停止旧轮未提交的配音</option>' +
            '<option value="continue">继续完成旧轮配音</option>' +
            '<option value="priority">新回合优先，再补旧轮</option></select></label>' +
            '<p class="speech-hint">整轮配音在后台进行，不影响剧情和存档。停止后已提交的请求仍可能扣费。</p>' +
            '<div id="sr-history" hidden><label class="speech-field">本次会话 · 历史补配<select id="sr-history-select"></select></label>' +
            '<div class="speech-actions-row"><button type="button" class="modal-btn" id="sr-history-retry">补齐所选回合（可能扣费）</button></div></div>' +
            '<p class="speech-status" role="status" id="sr-background-status"></p>';
        root.querySelector('#sr-status').after(controls);
        const policy = controls.querySelector('#sr-background-policy');
        const status = controls.querySelector('#sr-background-status');
        policy.value = speechTurn.backgroundPolicy();
        policy.onchange = () => {
            try {
                current();
                speechTurn.setBackgroundPolicy(policy.value);
                status.textContent = '已更新跨回合配音策略。';
            } catch (error) {
                policy.value = speechTurn.backgroundPolicy();
                status.textContent = error.message;
            }
        };
        if (!inGame || !speechTurn.retryBackground) return;
        const history = () => storageService.loadUIConversation().filter(m =>
            m?.role === 'assistant' && m.roundSpeech?.background === true && m.roundSpeech.draftId);
        const recent = history().reverse();
        if (!recent.length) return;
        const select = controls.querySelector('#sr-history-select');
        const retry = controls.querySelector('#sr-history-retry');
        controls.querySelector('#sr-history').hidden = false;
        recent.forEach((record, index) => {
            const excerpt = String(record.content || '').replace(/\s+/g, ' ').trim().slice(0, 36);
            select.add(new Option(`${index ? `往前 ${index} 轮` : '最近'} · ${excerpt}`, record.roundSpeech.draftId));
        });
        retry.onclick = async () => {
            if (retry.disabled) return;
            try {
                current();
                const id = select.value;
                const record = recent[select.selectedIndex];
                const matches = history().filter(m => m.roundSpeech.draftId === id);
                if (!record || matches.length !== 1 || matches[0].content !== record.content)
                    throw new Error('会话记录已变化，请重新打开语音设置。');
                if (!confirm(`补齐「${select.selectedOptions[0].textContent}」的缺失录音？\n缓存缺失或重试可能再次扣费。确认即同意按 Fish 实际合成量支付本批费用。`)) return;
                retry.disabled = select.disabled = true;
                status.textContent = '正在检查本轮缓存并补配…';
                await speechTurn.retryBackground(id);
                current();
                status.textContent = '已处理本轮补配请求，请查看后台配音提示。';
            } catch (error) {
                status.textContent = error.message || '补配请求失败，请稍后再试。';
            } finally {
                retry.disabled = select.disabled = false;
            }
        };
    }
    async function mount(root, workspaceId, current, showAdvanced, prepareChannel) {
        if (!root) return;
        root.textContent = '读取整轮朗读…';
        try {
            const inGame = typeof pipeline !== 'undefined';
            let prefs = await speechRound.preferences(workspaceId);
            const draft = await speechRound.load(workspaceId);
            current();
            if (!root.isConnected) return;
            root.innerHTML =
                '<label class="speech-master-toggle"><input type="checkbox" id="sr-enabled"> 启用配音</label>' +
                '<div id="sr-options" hidden><label class="speech-field">配音方式<select id="sr-mode"><option value="round">整轮配音</option><option value="single">仅标记单句，手动试听</option></select></label>' +
                '<label class="speech-field" id="sr-target-label">测试角色<select id="sr-target"></select></label></div>' +
                '<p class="speech-status" id="sr-status" role="status"></p><div id="sr-pending" hidden><p id="sr-description"></p><p id="sr-error"></p>' +
                '<div class="speech-actions-row"><button type="button" class="modal-btn" id="sr-resume">继续准备</button><button type="button" class="modal-btn" id="sr-silent">本轮无声继续</button><button type="button" class="modal-btn" id="sr-discard">放弃待办</button></div></div>';
            var $ = function (id) {
                return root.querySelector('#' + id);
            };
            for (const [id, npc] of Object.entries(npcs)) {
                if (id !== 'USER') $('sr-target').add(new Option(npc.name, id));
            }
            function displayPreferences() {
                $('sr-enabled').checked = prefs.enabled;
                $('sr-options').hidden = !prefs.enabled;
                $('sr-mode').value = prefs.mode;
                $('sr-target-label').hidden = prefs.mode !== 'single';
                if (prefs.targetNpcId) $('sr-target').value = prefs.targetNpcId;
                showAdvanced(prefs.enabled);
            }
            displayPreferences();
            mountBackground(root, inGame, current);
            const lastRound=inGame && storageService.loadUIConversation().filter(m=>m.role==='assistant').at(-1)?.roundSpeech;
            if(lastRound?.voiceFailures?.length){
                const failed=lastRound.voiceFailures[0];
                $('sr-status').textContent=failed.reason==='missing-reference'
                    ? `上轮部分对白无录音：${npcs[failed.speakerId]?.name||'该角色'}的声线找不到，请检查绑定。`
                    : '上轮语音服务暂不可用，已保留正文和准备成功的录音。';
            }
            function available(allowDisable = false) {
                current();
                if (!root.isConnected || owner() !== workspaceId)
                    throw new Error('工作区或设置页已经切换');
                if (!allowDisable && mediaContext.isBusy()) throw new Error('当前剧情正在处理，请稍后再试。');
            }
            async function changePreferences() {
                const toggle = $('sr-enabled');
                const mode = $('sr-mode');
                const target = $('sr-target');
                toggle.disabled = true;
                mode.disabled = true;
                target.disabled = true;
                try {
                    available(!toggle.checked);
                    const saveChannel = toggle.checked && prepareChannel ? prepareChannel() : null;
                    if (toggle.checked && mode.value === 'round' && (!prefs.enabled || prefs.mode !== 'round')) {
                        const prompt = saveChannel ? '将保存当前网页积分配置并启用整轮配音。后续正文会消耗 Fish 积分，积分不足时可能扣除 API 余额。确认开启？' : '开启整轮配音后，后续正文会使用已保存的 Fish 配置生成角色语音，并按发送字节计费。确认开启？';
                        if (!confirm(prompt)) {
                            $('sr-status').textContent = '已取消开启整轮配音。';
                            return;
                        }
                    }
                    if (saveChannel) {
                        await saveChannel();
                        available();
                    }
                    prefs = await speechRound.savePreferences({
                        enabled: toggle.checked,
                        mode: mode.value,
                        targetNpcId: target.value,
                    }, workspaceId);
                    current();
                    $('sr-status').textContent = prefs.enabled
                        ? '已保存，下次生成正文时生效。'
                        : '已停用自动配音，已缓存的声音仍可回放。已提交的请求仍可能扣费。';
                } catch (error) {
                    if (root.isConnected) $('sr-status').textContent = error.message;
                } finally {
                    displayPreferences();
                    toggle.disabled = false;
                    mode.disabled = false;
                    target.disabled = false;
                }
            }
            $('sr-enabled').onchange = changePreferences;
            $('sr-mode').onchange = changePreferences;
            $('sr-target').onchange = changePreferences;
            if (!inGame && speechRound.pending(draft)) {
                $('sr-status').textContent = '有一轮正文待处理，进入游戏后可在此继续或无声发布。';
                return;
            }
            if (speechRound.pending(draft)) {
                var phases = {
                    draft: '待处理',
                    preparing: '准备中',
                    paused: '已暂停',
                    ready: '可发布',
                    committing: '提交待核对',
                };
                $('sr-pending').hidden = false;
                $('sr-description').textContent =
                    '待办状态：' +
                    (phases[draft.phase] || draft.phase) +
                    '；' +
                    (draft.plan && draft.plan.units ? draft.plan.units.length : 0) +
                    '个候选语音片段。';
                $('sr-error').textContent = draft.error || '';
                var evidence = storageService.loadUIConversation().filter(function (m) {
                    return m && m.roundSpeech && m.roundSpeech.draftId === draft.id;
                });
                var reconcile =
                    draft.phase === 'committing' &&
                    evidence.length === 1 &&
                    evidence[0].content === draft.input.mainText;
                var uncertain = draft.phase === 'committing';
                $('sr-resume').disabled = uncertain && !reconcile;
                $('sr-silent').disabled = uncertain;
                $('sr-discard').disabled = uncertain;
                if (uncertain)
                    $('sr-error').textContent =
                        '上次提交状态待核对。请检查当前历史，不能自动再次结算。';
                if (reconcile) {
                    $('sr-resume').textContent = '同步已发布状态';
                    $('sr-error').textContent =
                        '当前历史已有同一正文；这里只补齐待办状态，不再次结算。';
                }
                let approvedFingerprint=null, running=false;
                async function resume(silent) {
                    if(running)return;
                    running=true;
                    try {
                        available();
                        var options = { silent: !!silent };
                        if(!reconcile)await speechRound.assertCurrent(draft);
                        available();
                        if (!silent && !reconcile) {
                            var captured = await speechRound.settings(workspaceId);
                            available();
                            if (captured.fingerprint !== draft.settingsFingerprint) {
                                if(approvedFingerprint!==captured.fingerprint){
                                    approvedFingerprint=captured.fingerprint;
                                    $('sr-resume').textContent='确认采用当前配置并继续';
                                    $('sr-error').textContent='连接或声线已改变，部分片段可能重新计费。请再次点按钮确认。';
                                    return;
                                }
                                approvedFingerprint=null;
                                options.adoptSettings = captured.fingerprint;
                            }
                        }
                        closeConfigModal();
                        await pipeline.resumeRoundSpeech(draft.id, options);
                    } catch (error) {
                        if (root.isConnected && root.getClientRects().length) {
                            $('sr-error').textContent = error.message;
                            $('sr-status').textContent = '本次未继续。';
                        } else if (typeof showModal === 'function')
                            showModal(
                                String(error.message || error)
                                    .replace(/&/g, '&amp;')
                                    .replace(/</g, '&lt;')
                                    .replace(/>/g, '&gt;'),
                            );
                    } finally { running=false; }
                }
                $('sr-resume').onclick = function () {
                    resume(false);
                };
                $('sr-silent').onclick = function () {
                    resume(true);
                };
                $('sr-discard').onclick = async function () {
                    try {
                        available();
                        if (
                            !confirm('放弃这份待发布正文？已经生成的录音仍按原缓存规则保留或淘汰。')
                        )
                            return;
                        await speechRound.discard(draft.id);
                        current();
                        await mount(root, workspaceId, current, showAdvanced);
                    } catch (error) {
                        if (root.isConnected) $('sr-status').textContent = error.message;
                    }
                };
            }
        } catch (error) {
            if (root.isConnected) root.textContent = '整轮设置读取失败：' + error.message;
        }
    }
    function decision(draft, error, signal) {
        if (signal.aborted) return Promise.resolve('pause');
        return new Promise(function (resolve) {
            var node = document.createElement('section');
            node.id = 'speech-round-decision-modal';
            node.className = 'modal';
            node.style.display = 'block';
            node.style.zIndex = '5200';
            node.innerHTML =
                '<div class="modal-content" style="max-width:650px;text-align:left"><h3>本轮声音尚未完成</h3><p id="srd-error"></p><p>重试只复用身份一致的成功片段；未成功的请求再次重试仍可能计费。无声继续会按原流程展示本轮正文。</p><div class="modal-buttons"><button class="modal-btn" id="srd-retry">重试声音</button><button class="modal-btn" id="srd-silent">本轮无声继续</button><button class="modal-btn" id="srd-pause">暂停，稍后处理</button></div></div>';
            node.querySelector('#srd-error').textContent = String(
                (error && error.message) || error,
            );
            if(error?.batchHash){node.querySelector('h3').textContent='本轮配音片段较多';node.querySelector('#srd-retry').textContent='确认准备本轮声音';}
            var finished = false;
            function close(choice) {
                if (finished) return;
                finished = true;
                signal.removeEventListener('abort', abort);
                if (node._unbindFit) node._unbindFit();
                node.remove();
                resolve(choice);
            }
            function abort() {
                close('pause');
            }
            ['retry', 'silent', 'pause'].forEach(function (choice) {
                node.querySelector('#srd-' + choice).onclick = function () {
                    close(owner() === draft.workspaceId ? choice : 'pause');
                };
            });
            node.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    close('pause');
                }
            });
            signal.addEventListener('abort', abort, { once: true });
            document.body.appendChild(node);
            if (typeof fitModalToViewport === 'function') fitModalToViewport(node);
            if (typeof bindModalAutoFit === 'function') bindModalAutoFit(node);
            node.querySelector('#srd-pause').focus();
        });
    }
    return { mount: mount, decision: decision };
})();

/** M2a: explicit one-NPC/one-line test. No automatic synthesis, planner request or business settlement. */
var speechSingleTest = (function () {
    'use strict';
    var generation = 0,
        active = null,
        modalOwner = null,
        checkView = null;
    function owner() {
        return mediaContext.workspaceId();
    }
    function chars() {
        return Object.keys(npcs)
            .filter(function (id) {
                return id !== 'USER';
            })
            .map(function (id) {
                return { id: id, name: npcs[id].name };
            });
    }
    function latest() {
        return storageService
            .loadUIConversation()
            .slice()
            .reverse()
            .find(function (m) {
                return m && m.role === 'assistant';
            });
    }
    function viewKey() {
        return JSON.stringify([
            currentStoryText,
            currentPage,
            isStoryExpanded,
            typeof storyHistoryOffset === 'undefined' ? 0 : storyHistoryOffset,
            document.body.classList.contains('layout-landscape'),
            typeof stageStory === 'undefined' ? null : stageStory.sentence(),
        ]);
    }
    function stop() {
        generation++;
        if (active) {
            active.abort();
            active = null;
        }
        speechService.stop();
    }
    function close() {
        checkView = null;
        if (modalOwner === null || modalOwner === owner()) stop();
        else {
            generation++;
            if (active) active.abort();
            active = null;
        }
        modalOwner = null;
        var node = document.getElementById('speech-single-test-modal');
        if (node) {
            if (node._unbindFit) node._unbindFit();
            node.remove();
        }
    }
    async function open() {
        close();
        var ticket = generation,
            workspaceId = owner(),
            context = mediaContext.capture(),
            key = viewKey(),
            record = structuredClone(latest() || null),
            node = document.createElement('div');
        modalOwner = workspaceId;
        node.id = 'speech-single-test-modal';
        node.className = 'modal';
        node.style.display = 'block';
        node.style.zIndex = '5100';
        node.innerHTML =
            '<div class="modal-content" style="max-width:720px;text-align:left"><h3>单句语音测试</h3>' +
            '<p>生成当前正文中所选NPC的第一条已标注台词，使用主回复提供的归属与表现描述。</p>' +
            '<p>连接与声线在“语音配置”保存。使用当前选择的 Fish 模型，简短表现描述随台词发送；本机录音可直接回放。</p>' +
            '<p>测试录音也占用最近10条本机缓存。停止不保证服务端取消或退款。</p>' +
            '<p id="sst-line"></p><p id="sst-emotion"></p><p id="sst-status" role="status">读取当前正文…</p>' +
            '<div class="modal-buttons"><button type="button" id="sst-generate" disabled>合成并播放这一句（可能计费）</button>' +
            '<button type="button" id="sst-play" disabled>只播放本机录音</button><button type="button" id="sst-stop">停止</button>' +
            '<button type="button" id="sst-close">关闭</button></div></div>';
        node.querySelector('.modal-content').style.animation = 'none';
        node.querySelectorAll('button').forEach(function (button) {
            button.classList.add('modal-btn');
        });
        document.body.appendChild(node);
        if (typeof fitModalToViewport === 'function') fitModalToViewport(node);
        if (typeof bindModalAutoFit === 'function') bindModalAutoFit(node);
        var $ = function (id) {
                return node.querySelector('#' + id);
            },
            status = $('sst-status'),
            busy = false,
            selection = null;
        function current(requireView) {
            if (
                !node.isConnected ||
                ticket !== generation ||
                !mediaContext.isCurrent(context) ||
                owner() !== workspaceId
            )
                throw new Error('工作区或测试页已切换，请重新打开');
            if (
                requireView &&
                (document.hidden ||
                    key !== viewKey() ||
                    !record ||
                    latest()?.id !== record.id ||
                    latest()?.content !== record.content ||
                    JSON.stringify(latest()?.singleSpeech) !== JSON.stringify(record.singleSpeech))
            )
                throw new Error('正文或阅读位置已变化，请重新打开');
        }
        checkView = function (force) {
            if (ticket !== generation) return;
            try {
                current(true);
                if (force) throw new Error('页面已离开');
            } catch (e) {
                if (owner() === workspaceId) stop();
                else {
                    generation++;
                    if (active) active.abort();
                    active = null;
                }
                $('sst-generate').disabled = true;
                $('sst-play').disabled = true;
                if (node.isConnected)
                    status.textContent = '阅读位置或页面已变化，已取消本次单句操作。请重新打开。';
            }
        };
        function error(e) {
            if (node.isConnected && owner() === workspaceId)
                status.textContent = e.message || String(e);
        }
        $('sst-close').onclick = function () {
            if (document.getElementById(node.id) === node) close();
        };
        $('sst-stop').onclick = function () {
            try {
                current(false);
                stop();
                status.textContent = '已停止；原音频文件保留。重新测试请关闭后再打开。';
            } catch (e) {
                error(e);
            }
        };
        node.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && document.getElementById(node.id) === node) {
                e.preventDefault();
                e.stopPropagation();
                close();
            }
        });
        function planForOne() {
            return { sourceHash: selection.plan.sourceHash, units: [selection.unit], issues: [], nsfwScene: record.singleSpeech.nsfwScene === true };
        }
        async function loadSelection() {
            if (typeof storyHistoryOffset !== 'undefined' && storyHistoryOffset > 0)
                throw new Error('本小节只测试最新正文，请先返回最新记录');
            if (!record || !record.singleSpeech || record.content !== currentStoryText)
                throw new Error(
                    '当前没有已提交的单句测试记录。在 AI 配置中选择单句模式和角色，再生成新正文。',
                );
            if (
                storageService.loadUIConversation().filter(function (m) {
                    return m.id === record.id;
                }).length !== 1
            )
                throw new Error('正文ID不唯一，未允许配音');
            var saved = record.singleSpeech;
            if (saved.renderVersion !== 'drama3-v1') throw new Error('录音渲染版本不支持');
            if (
                saved.version !== 'inline-v1' ||
                !['stop', 'STOP', 'end_turn', 'tool_calls'].includes(saved.finishReason)
            )
                throw new Error('本轮没有正常完成标志，未允许语音请求');
            var plan = await speechPlan.fromMainText(saved.rawSource, chars(), {
                expectedSourceHash: saved.sourceHash,
                finishReason: saved.finishReason,
            });
            current(true);
            if (
                plan.issues.length ||
                saved.issues.length ||
                plan.sourceHash !== saved.sourceHash ||
                plan.source !== speechPlan.documentFor(record.content).source
            )
                throw new Error('本轮标记或正文身份校验未通过，未允许合成');
            var unit = plan.units.find(function (u) {
                return (
                    u.kind === 'speech' &&
                    u.speakerId === saved.targetNpcId &&
                    u.speakerId !== 'USER' &&
                    npcs[u.speakerId]
                );
            });
            if (!unit) throw new Error('本轮没有测试角色的明确台词。不会猜说话人或追加模型请求。');
            if (Array.from(unit.text).length > 240)
                throw new Error('本小节只测试不超过240字的一条台词，不截断或拆成额外请求');
            const savedConfig = await speechService.getConfig(workspaceId);
            current(true);
            const model = speechDrama3.modelForScene(savedConfig.provider, saved.nsfwScene);
            const channel = savedConfig.provider.channel || 'api';
            selection = { plan, unit, model, channel, turnId: speechReplay.singleTurnId(record.id, model) };
            $('sst-line').textContent = `${npcs[unit.speakerId].name}（${model}）：${unit.text}`;
            var cost = speechDrama3.estimate(unit.text, unit.emotion || '', Date.now(), model);
            $('sst-emotion').textContent =
                '表现描述：' +
                unit.emotion +
                '；发送约' +
                cost.billableBytes +
                ' UTF-8字节，官网估价 $' +
                cost.estimatedUsd.toFixed(5) +
                '（非账单保证）。';
            if (channel === 'mcp') $('sst-emotion').textContent = '表现描述：' + unit.emotion +
                '；预计 ' + cost.billableBytes + '～' + (cost.billableBytes * 2) + ' 积分，可能后备扣除 API 余额。';
            const route = describeChannel(channel);
            $('sst-generate').disabled = !route.configured;
            var cached = await cachedSelection();
            current(true);
            $('sst-play').disabled = !cached;
            status.textContent = !route.configured
                ? route.message
                : cached
                  ? '本机已有录音。'
                  : '尚无本机录音。合成按钮会使用已保存的 Fish 模型与声线，按字节计费。';
        }
        function describeChannel(channel) {
            return channel === 'mcp'
                ? { configured: !!globalThis.fishMcp?.connected(), message: '请先登录 Fish 网页积分账号。' }
                : speechTransport.describe();
        }
        async function cachedSelection() {
            var hit = await speechReplay.resolve({
                workspaceId: workspaceId,
                record: record,
                model: selection.model,
                characters: chars(),
            });
            current(true);
            return hit;
        }
        async function playCached() {
            current(true);
            var cached = await cachedSelection();
            current(true);
            if (!cached) throw new Error('没有匹配的本机录音，不会自动生成');
            var played = await speechService.play(
                workspaceId,
                cached.turnId,
                selection.unit.id + '/0',
            );
            current(true);
            status.textContent = played ? '已启动本机录音播放，可停止或重播。' : '本次播放已取消。';
        }
        $('sst-play').onclick = async function () {
            try {
                if (!selection || busy) return;
                await playCached();
            } catch (e) {
                error(e);
            }
        };
        $('sst-generate').onclick = async function () {
            if (busy || !selection) return;
            try {
                current(true);
                if (pipeline.isStreaming() || speechService.isBusy())
                    throw new Error('原回合或语音仍在处理');
                if (
                    !confirm(
                        '使用当前 Fish 模型配置合成此句及其表现描述并播放，将按UTF-8字节计费。继续？',
                    )
                )
                    return;
                busy = true;
                active = new AbortController();
                var controller = active;
                $('sst-generate').disabled = true;
                $('sst-play').disabled = true;
                status.textContent = '正在处理这一句，不会自动重试…';
                // 试听窗口可能早于另一个页面的关闭操作；发起付费请求前重读总开关。
                const preferences = await speechRound.preferences(workspaceId);
                current(true);
                if (!preferences.enabled) throw new Error('配音已关闭，可回听本机录音。');
                var settings = await speechService.getConfig(workspaceId);
                current(true);
                if ((settings.provider.channel || 'api') !== selection.channel) throw new Error('配音渠道已更改，请重新打开单句测试。');
                if (speechDrama3.modelForScene(settings.provider, record.singleSpeech.nsfwScene) !== selection.model) {
                    throw new Error('配音模型已更改，请重新打开单句测试再试听。');
                }
                if (!settings.voices?.[selection.unit.speakerId]?.speakerId)
                    throw new Error('请先在语音配置中绑定该NPC的测试声线');
                await speechService.prepare(
                    {
                        workspaceId: workspaceId,
                        turnId: selection.turnId,
                        sourceHash: selection.plan.sourceHash,
                        createdAt: record.createdAt,
                    },
                    planForOne(),
                    { manual: true, settings: settings, signal: controller.signal },
                );
                current(true);
                if (controller.signal.aborted) throw new DOMException('已停止', 'AbortError');
                $('sst-play').disabled = false;
                await playCached();
            } catch (e) {
                error(e);
            } finally {
                busy = false;
                if (active === controller) active = null;
                if (node.isConnected && ticket === generation)
                    $('sst-generate').disabled =
                        !selection || !describeChannel(selection.channel).configured;
            }
        };
        try {
            await loadSelection();
        } catch (e) {
            error(e);
        }
        if (node.isConnected && ticket === generation && owner() === workspaceId)
            $('sst-close').focus();
    }
    function invalidate() {
        if (checkView) checkView(false);
    }
    document.addEventListener('visibilitychange', invalidate);
    window.addEventListener('pagehide', function () {
        if (checkView) checkView(true);
    });
    return { open: open, close: close, invalidate: invalidate };
})();

/** Drama 3 BYOK configuration. Saving/reference binding is local; synthesis is always a separate action. */
var speechUI = (function () {
    'use strict';
    var serial = 0;
    function refreshAccount(event) {
        const panel = document.getElementById('speech-mcp');
        if (!panel) return;
        const connected = !!globalThis.fishMcp?.connected();
        if (!connected || (event?.type === 'fish-auth-change' && globalThis.fishAuth?.billingAccepted?.() === false))
            panel.querySelector('[name=acceptMcp]').checked = false;
        const route = globalThis.fishMcp?.connection?.();
        const consent = panel.querySelector('[data-mcp-relay]');
        const hint = panel.querySelector('[data-mcp-route]');
        if (hint && consent) {
            hint.textContent = route?.label === '项目代理' ? '网页积分查询和配音会经项目代理 jxz-cors-proxy.nicholaswuai.workers.dev 转发 Fish 授权和请求，不使用自定义代理。' : '';
            hint.hidden = !hint.textContent;
            consent.hidden = !route?.needsConsent;
        }
        panel.querySelector('[data-account]').textContent = connected ? '已登录' : '未登录';
        panel.querySelector('[data-action="login"]').hidden = connected;
        panel.querySelector('[data-action="logout"]').hidden = !connected;
        panel.querySelector('[data-action="balance"]').hidden = !connected;
    }
    window.addEventListener('fish-auth-change', refreshAccount);
    async function render(root, onDirtyChange) {
        if (!root) return;
        var ticket = ++serial,
            workspaceId = speechService.workspaceId(),
            context = mediaContext.capture();
        root.textContent = '读取语音配置…';
        function current() {
            if (
                ticket !== serial ||
                !root.isConnected ||
                !mediaContext.isCurrent(context) ||
                speechService.workspaceId() !== workspaceId
            )
                throw new Error('游戏上下文或设置页已变更，请重新打开语音设置');
        }
        try {
            var settings = await speechService.getConfig(workspaceId),
                cached = await speechStore.listTurns(workspaceId);
            current();
            const modelLabels = {
                's3-pro': 'S3 Pro（推荐 · $15/百万字节）',
                's3-pro-free': 'S3 Pro Free（免费 · 公平使用限流）',
                'drama-3': 'Drama 3（戏剧表现力）',
            };
            root.innerHTML =
                '<p class="speech-intro">Fish 配音：主回复同次提供台词归属与简短表现描述。整轮朗读默认关闭；连接与参考保存于本机，声音按相应按钮或开关生成。</p>' +
                '<div id="speech-round-controls" class="speech-card"></div>' +
                '<form id="speech-config-form" autocomplete="off">' +
                '<div class="speech-card">' +
                '<h4 class="speech-card-title">连接与模型</h4>' +
                '<div class="speech-grid-2">' +
                '<label class="speech-field">配音渠道<select name="channel"><option value="api">Fish API</option><option value="mcp">Fish 网页积分（MCP）</option></select></label>' +
                '<label class="speech-field">配音模型<select name="model"></select></label>' +
                '</div>' +
                '<div id="speech-mcp" class="speech-mcp-box" hidden>' +
                '<p class="speech-hint">网页积分不足时，Fish 可能后备扣除 API 余额。生成音频持链接即可访问，链接长期有效。</p>' +
                '<label class="speech-checkbox-row"><input type="checkbox" name="acceptMcp"><span>我已了解并同意上述扣费和音频访问方式</span></label>' +
                '<p class="speech-hint" data-mcp-route hidden></p>' +
                '<button type="button" class="modal-btn" data-mcp-relay hidden>仅本标签页允许使用项目代理</button>' +
                '<p class="speech-status" data-account role="status"></p>' +
                '<div class="speech-actions-row"><button class="modal-btn" type="button" data-action="login">登录 Fish</button>' +
                '<button class="modal-btn" type="button" data-action="balance">查询积分</button>' +
                '<button class="modal-btn" type="button" data-action="logout">退出登录</button></div>' +
                '<p class="speech-hint">登录后勾选扣费确认，再启用配音即可保存新渠道。仅支持 Fish 声线 ID，使用默认语速和音量。按双倍费率预留在途积分，实际扣费以 Fish 为准。整轮遇限流后降至 1 路，等待冷却后仅对确认未提交的限流片段重试一次。若工具不支持选择模型，将使用 Fish 默认模型。</p>' +
                '</div>' +
                '<div id="speech-api"><label class="speech-field">Fish API Key<input name="apiKey" type="password" autocomplete="new-password" placeholder="填写 Fish Audio API Key"></label></div>' +
                '<div class="speech-grid-2">' +
                '<label class="speech-field">语速（0.5～2，默认 1）<input name="speed" type="number" min="0.5" max="2" step="0.05"><small id="speech-free-speed" hidden>免费模型仅支持默认语速 1.0</small></label>' +
                '<label class="speech-field"><span>并发合成路数（1～8，留空默认 <span id="speech-default-concurrency"></span>）</span><input name="concurrency" type="number" min="1" max="8" step="1" placeholder="自动"></label>' +
                '</div>' +
                '<div id="speech-route-option"><label class="speech-checkbox-row"><input id="speech-scene-d3" name="sceneD3" type="checkbox"><span>亲密指导开启时整轮优先使用 Drama 3（含暧昧 BGM 触发）；其余回合优先使用所选模型。按当前渠道规则计费。</span></label></div>' +
                '<p id="speech-price" class="speech-price-badge"></p>' +
                '<p id="speech-api-note" class="speech-hint">音频：MP3 / 44.1kHz。Fish Key 保存在本机，合成使用当前玩家的账户。</p>' +
                '<p id="speech-connection-status" class="speech-status" role="status"></p>' +
                '<div class="speech-actions-row"><button type="submit" class="modal-btn">保存语音配置</button><p id="speech-status" class="speech-status" role="status"></p></div>' +
                '</div>' +
                '<div class="speech-card" data-speech-advanced hidden>' +
                '<header class="speech-voice-heading"><h4>角色声线</h4><div class="speech-actions-row"><button type="button" id="speech-check" class="modal-btn">本地校验</button><button id="speech-restore" type="button" class="modal-btn">恢复默认声线</button></div></header>' +
                '<dialog id="speech-restore-dialog" aria-labelledby="speech-restore-title" aria-describedby="speech-restore-note"><strong id="speech-restore-title">恢复默认声线？</strong><p id="speech-restore-note">将本工作区的 14 个预设角色恢复为默认声线并立即保存。其他角色、配音设置和已有录音保持不变。</p><div class="speech-restore-actions"><button type="button" class="modal-btn" data-cancel autofocus>取消</button><button type="button" class="modal-btn" data-restore>确认恢复</button></div></dialog>' +
                '<p class="speech-hint">已预设 14 个公开声线 ID，可按角色调整。留空取消该角色绑定；实际音色可用性以 Fish 返回为准。</p>' +
                '<div id="speech-voices"></div>' +
                '</div></form>' +
                '<div class="speech-card" data-speech-advanced hidden>' +
                '<h4 class="speech-card-title">参考音频与本机缓存</h4>' +
                '<details class="speech-details"><summary>高级：绑定本地参考音频</summary><div class="speech-details-body">' +
                '<p class="speech-hint">可改用 WAV/MP3/FLAC 参考（≤10MiB），建议 10～30 秒干净语音，必须填写准确转录。仅本机保存；合成时才向 Fish 发送此参考。</p>' +
                '<div class="speech-grid-2"><label class="speech-field">角色<select id="speech-reference-npc"></select></label>' +
                '<label class="speech-field">参考音频<input id="speech-reference-file" type="file" accept="audio/wav,audio/mpeg,audio/flac,.wav,.mp3,.flac"></label></div>' +
                '<label class="speech-field">准确转录<textarea id="speech-reference-text" rows="3"></textarea></label>' +
                '<div class="speech-actions-row"><button id="speech-reference-save" type="button" class="modal-btn">本机保存参考绑定</button></div>' +
                '</div></details>' +
                '<p id="speech-cache-status" class="speech-hint"></p>' +
                '<div class="speech-actions-row"><button type="button" id="speech-clear" class="modal-btn">清除本机语音</button><button type="button" class="modal-btn" id="speech-single-open">单句试听</button></div>' +
                '</div>';
            function showPrice() {
                root.querySelector('#speech-route-option').hidden = !['s3-pro', 's3-pro-free'].includes(field('model').value);
                const routed = !root.querySelector('#speech-route-option').hidden && field('sceneD3').checked;
                const price = root.querySelector('#speech-price');
                if (field('channel').value === 'mcp') {
                    price.textContent = '所有模型均按积分计费：每 UTF-8 字节 1 积分，部分认证声线双倍。工具不支持所选模型时使用 Fish 默认模型。';
                    return;
                }
                const quote = speechDrama3.estimate('示例', '', Date.now(), field('model').value);
                price.textContent = quote.usdPerMillionBytes === 0
                    ? 'S3 Pro Free：$0/百万字节，受 Fish 公平使用限流。'
                    : `台词及语气提示按 UTF-8 字节估算：$${quote.usdPerMillionBytes}/百万字节。` +
                      (quote.promotional ? `活动至2026-12-01 08:00 UTC，之后标准价 $${quote.standardUsdPerMillionBytes}。` : '');
                if (routed) {
                    const drama = speechDrama3.estimate('示例', '', Date.now(), 'drama-3');
                    price.textContent += `亲密指导回合整轮改用付费 Drama 3：$${drama.usdPerMillionBytes}/百万字节。`;
                }
            }
            var form = root.querySelector('form'),
                field = function (name) {
                    return form.elements.namedItem(name);
                };
            field('channel').value = settings.provider.channel || 'api';
            field('acceptMcp').checked = settings.provider.channel === 'mcp' && globalThis.fishAuth?.billingAccepted?.() !== false;
            const savedModel = settings.provider.model ?? speechDrama3.model;
            const selectedModels = { [field('channel').value]: savedModel };
            if (field('channel').value === 'mcp') selectedModels.api = settings.provider.apiModel ?? savedModel;
            field('sceneD3').checked = settings.provider.sceneD3 === true;
            field('model').onchange = () => {
                selectedModels[field('channel').value] = field('model').value;
                updateSpeed();
                showPrice();
            };
            field('sceneD3').onchange = showPrice;
            // Chromium 会先删除选区，再过滤字母，导致非法替换被当成主动清空。
            field('concurrency').onbeforeinput = event => {
                if (event.data && /[^0-9eE+.,-]/.test(event.data)) event.preventDefault();
            };
            field('apiKey').value = settings.provider.apiKey || '';
            field('speed').value = String(settings.provider.speed || 1);
            field('concurrency').value = settings.provider.concurrency ? String(settings.provider.concurrency) : '';
            const panel = root.querySelector('#speech-mcp');
            let apiSpeed = field('speed').value;
            function updateSpeed() {
                const speed = field('speed');
                const free = field('model').value === 's3-pro-free';
                if (!speed.disabled) apiSpeed = speed.value;
                speed.disabled = free || field('channel').value === 'mcp';
                speed.value = speed.disabled ? '1' : apiSpeed;
                root.querySelector('#speech-free-speed').hidden = !free;
            }
            function displayChannel() {
                const channel = field('channel').value;
                const mcp = channel === 'mcp';
                const connection = mcp ? null : speechTransport.describe();
                const select = field('model');
                const selected = selectedModels[channel] ?? select.value;
                const models = speechDrama3.models.filter(model => channel === 'api' || model !== 's3-pro-free');
                select.replaceChildren(...models.map(model => {
                    const label = modelLabels[model] || model;
                    return new Option(mcp ? label.split('（')[0] + '（按积分计费）' : label, model);
                }));
                select.value = models.includes(selected) ? selected : 's3-pro';
                selectedModels[channel] = select.value;
                panel.hidden = !mcp;
                root.querySelector('#speech-api').hidden = mcp;
                root.querySelector('#speech-api-note').hidden = mcp;
                root.querySelector('#speech-connection-status').textContent = connection?.message || '';
                root.querySelector('details').hidden = mcp || connection.mode === 'android-native';
                updateSpeed();
                root.querySelector('#speech-default-concurrency').textContent = !mcp && connection.mode === 'android-native' ? '2 路' : '4 路';
                refreshAccount();
                showPrice();
            }
            field('channel').onchange = () => {
                field('acceptMcp').checked = false;
                displayChannel();
            };
            displayChannel();
            panel.querySelector('[data-mcp-relay]').onclick = () => {
                try {
                    fishMcp.allowProjectRelay();
                    refreshAccount();
                } catch (_) {
                    panel.querySelector('[data-account]').textContent = '无法保存授权，请允许当前标签页使用会话存储。';
                }
            };
            const actions = panel.querySelectorAll('[data-action]');
            actions.forEach(button => {
                button.onclick = async () => {
                    const account = panel.querySelector('[data-account]');
                    actions.forEach(item => item.disabled = true);
                    account.textContent = '处理中…';
                    try {
                        current();
                        if (!globalThis.fishMcp) throw new Error('Fish 网页积分模块未加载');
                        const action = button.dataset.action;
                        const result = await fishMcp[action]();
                        current();
                        refreshAccount();
                        if (action === 'balance' && fishMcp.connected()) account.textContent = '已登录，剩余 ' + result + ' 积分';
                    } catch (e) {
                        refreshAccount();
                        account.textContent = e.message;
                    } finally {
                        actions.forEach(item => item.disabled = false);
                    }
                };
            });
            var voicesRoot = root.querySelector('#speech-voices'),
                referenceSelect = root.querySelector('#speech-reference-npc'),
                voiceInputs = [];
            Object.keys(npcs)
                .filter(function (id) {
                    return id !== 'USER' && npcs[id].name;
                })
                .forEach(function (id) {
                    var row = document.createElement('p'),
                        label = document.createElement('label'),
                        voice = document.createElement('input'),
                        version = document.createElement('input');
                    label.textContent = npcs[id].name + ' ';
                    voice.placeholder = 'Fish reference_id';
                    voice.value = settings.voices?.[id]?.speakerId || '';
                    voice.setAttribute('aria-label', npcs[id].name + '音色ID');
                    version.value = settings.voices?.[id]?.version || '1';
                    version.setAttribute('aria-label', npcs[id].name + '声音版本');
                    row.className = 'speech-voice-row';
                    var versionLabel = document.createElement('label');
                    versionLabel.textContent = '版本';
                    versionLabel.append(version);
                    label.append(voice);
                    row.append(label, versionLabel);
                    voicesRoot.append(row);
                    voiceInputs.push({ id: id, voice: voice, version: version });
                    var option = document.createElement('option');
                    option.value = id;
                    option.textContent = npcs[id].name;
                    referenceSelect.append(option);
                });
            var status = root.querySelector('#speech-status');
            const restoreButton = root.querySelector('#speech-restore');
            const restoreDialog = root.querySelector('#speech-restore-dialog');
            const confirmRestore = restoreDialog.querySelector('[data-restore]');
            restoreButton.onclick = () => restoreDialog.showModal();
            restoreDialog.querySelector('[data-cancel]').onclick = () => restoreDialog.close();
            restoreDialog.onclose = () => restoreButton.focus();
            confirmRestore.onclick = async function restoreDefaultVoices() {
                confirmRestore.disabled = true;
                try {
                    current();
                    const voices = speechVoiceDefaults.create();
                    // 单独保存默认绑定，不提交表单里尚未保存的模型、密钥和语速。
                    settings = await speechService.saveConfig({ voices }, workspaceId);
                    current();
                    for (const row of voiceInputs) {
                        const binding = voices[row.id];
                        if (!binding) continue;
                        row.voice.value = binding.speakerId;
                        row.version.value = binding.version;
                    }
                    status.textContent = '默认声线已恢复。';
                } catch (error) {
                    if (ticket === serial) status.textContent = error.message;
                } finally {
                    confirmRestore.disabled = false;
                    restoreDialog.close();
                }
            };
            function values() {
                current();
                if (field('channel').value === 'mcp' && !globalThis.fishMcp?.connected())
                    throw new Error('请先登录 Fish 网页积分账号。');
                if (field('channel').value === 'mcp' && !field('acceptMcp').checked)
                    throw new Error('请先确认网页积分扣费和音频链接访问方式。');
                var concurrency = field('concurrency').value.trim();
                var next = {
                    provider: {
                        kind: 'fish-drama3',
                        channel: field('channel').value,
                        apiKey: field('apiKey').value.trim(),
                        speed: Number(field('speed').disabled ? apiSpeed : field('speed').value),
                        model: field('model').value,
                        apiModel: selectedModels.api,
                        sceneD3: ['s3-pro', 's3-pro-free'].includes(field('model').value) && field('sceneD3').checked,
                        // 留空即清除已保存值，回到按路由自动选择。
                        concurrency: concurrency === '' ? null : Number(concurrency),
                    },
                    voices: {},
                };
                if (voicesRoot.closest('[data-speech-advanced]').hidden) return next;
                voiceInputs.forEach(function (row) {
                    var id = row.voice.value.trim(),
                        old = settings.voices?.[row.id];
                    if (id)
                        next.voices[row.id] = {
                            kind: 'fish-drama3',
                            speakerId: id,
                            version: row.version.value.trim() || '1',
                        };
                    else if (old && old.speakerId) next.voices[row.id] = null;
                });
                return next;
            }
            form.oninput = function () {
                if (onDirtyChange) onDirtyChange(true);
            };
            async function saveForm(next) {
                const confirmBilling = next.provider.channel === 'mcp' && globalThis.fishAuth?.billingConfirmation?.();
                settings = await speechService.saveConfig(next, workspaceId);
                current();
                if (confirmBilling) await confirmBilling();
                if (onDirtyChange) onDirtyChange(false);
                status.textContent = '配音模型和声线配置已保存到本机。';
            }
            function prepareChannel() {
                if (field('channel').value !== 'mcp') {
                    if (settings.provider.channel === 'mcp') throw new Error('请先保存 Fish API 配置，再启用配音。');
                    return null;
                }
                if (!globalThis.fishMcp?.connected()) throw new Error('请先登录 Fish 网页积分账号。');
                if (!field('acceptMcp').checked) {
                    field('acceptMcp').focus();
                    throw new Error('请先勾选下方「我已了解并同意上述扣费和音频访问方式」，再启用配音。');
                }
                if (settings.provider.channel === 'mcp' && globalThis.fishAuth?.billingAccepted?.() !== false) return null;
                const next = values();
                return () => saveForm(next);
            }
            form.onsubmit = async function (event) {
                event.preventDefault();
                try {
                    await saveForm(values());
                } catch (e) {
                    if (ticket === serial) status.textContent = e.message;
                }
            };
            root.querySelector('#speech-check').onclick = async function () {
                try {
                    var next = values();
                    speechDrama3.normalizeConfig(next.provider);
                    var bound = Object.entries(next.voices).filter(function (entry) {
                        return !!entry[1];
                    });
                    if (!bound.length) throw new Error('请至少绑定一个NPC声线');
                    var latest = await speechService.getConfig(workspaceId);
                    current();
                    for (var entry of bound) {
                        var complete = Object.assign({}, latest.voices[entry[0]] || {}, entry[1]);
                        var voice = await speechConfig.resolveVoice(complete, workspaceId);
                        current();
                        if (next.provider.channel === 'mcp') {
                            if (!voice.referenceId) throw new Error('网页积分渠道仅支持 Fish 声线 ID。');
                        } else speechTransport.checkVoice(voice);
                        await speechDrama3.voiceIdentity(voice);
                        current();
                    }
                    status.textContent =
                        '本地字段、' +
                        bound.length +
                        '个绑定与参考哈希通过；账号权限和音质另行验证。';
                } catch (e) {
                    if (ticket === serial) status.textContent = e.message;
                }
            };
            root.querySelector('#speech-reference-save').onclick = async function () {
                try {
                    var next = values(),
                        npc = referenceSelect.value,
                        file = root.querySelector('#speech-reference-file').files[0],
                        text = root.querySelector('#speech-reference-text').value;
                    if (!file) throw new Error('请先选择参考音频');
                    if (!file.size || file.size > 10 * 1024 * 1024)
                        throw new Error('参考音频须为不超过10MiB的文件');
                    if (!text.trim()) throw new Error('请填写参考音频的准确转录');
                    await speechService.validateAudio(file);
                    current();
                    var binding = await speechConfig.putReference(file, text, workspaceId);
                    current();
                    next.voices[npc] = binding;
                    settings = await speechService.saveConfig(next, workspaceId);
                    current();
                    var row = voiceInputs.find(function (r) {
                        return r.id === npc;
                    });
                    row.voice.value = binding.speakerId;
                    row.version.value = binding.version;
                    status.textContent =
                        npcs[npc].name + '参考已保存在本机，原文件未修改；可在单句测试中试听。';
                } catch (e) {
                    if (ticket === serial) status.textContent = e.message;
                }
            };
            root.querySelector('#speech-cache-status').textContent =
                '本机缓存：' +
                cached.length +
                '/10轮。本机录音可直接回放；超出保留范围时淘汰最早音频，正文保持。';
            root.querySelector('#speech-clear').onclick = async function () {
                try {
                    current();
                    if (!confirm('停止后台配音并清除本机语音文件？已提交的请求仍可能扣费。不会删除正文、参考音频或 API 配置。'))
                        return;
                    if (typeof speechTurn !== 'undefined') await speechTurn.cancelBackground?.();
                    current();
                    speechService.stop();
                    await speechStore.clearWorkspace(workspaceId);
                    current();
                    status.textContent = '本机语音已清除。';
                    root.querySelector('#speech-cache-status').textContent = '本机缓存：0/10轮。';
                } catch (e) {
                    if (ticket === serial) status.textContent = e.message;
                }
            };
            const singleButton = root.querySelector('#speech-single-open');
            singleButton.hidden = typeof pipeline === 'undefined';
            singleButton.onclick = speechSingleTest.open;
            function showAdvanced(enabled) {
                for (const panel of root.querySelectorAll('[data-speech-advanced]')) {
                    panel.hidden = !enabled;
                }
            }
            if (typeof speechRoundUI !== 'undefined')
                await speechRoundUI.mount(
                    root.querySelector('#speech-round-controls'),
                    workspaceId,
                    current,
                    showAdvanced,
                    prepareChannel,
                );
        } catch (error) {
            if (ticket === serial) root.textContent = '语音设置读取失败：' + error.message;
        }
    }
    return {
        render: render,
        openSingle: speechSingleTest.open,
        closeSingle: speechSingleTest.close,
        invalidateSingle: speechSingleTest.invalidate,
    };
})();
