/**
 * summary-runner.js - 周总结异步优化模块（仅 index 独立前端链路）
 *
 * 在每次新周（newWeek=1）提交后，异步调用独立 LLM 请求，
 * 基于本周完整 uiConversation 原始正文，生成高质量周总结，
 * 替换 weekHistory 中的初版（runTurn）总结。
 *
 * 依赖：storageService, weekHistoryService, apiService（在本文件之前加载）
 */

var summaryRunner = (function() {

    var _running = false;
    var _retryDelay = 5000;
    var _abortController = null; // 当前飞行中的 LLM 请求取消句柄
    // 失败次数只属于本次运行中的对应周；轮转、其他周完成都不改变它。
    var failuresByWeek = new Map();
    var failureNotified = false; // 整个自动重试批次只提示首次异常，耗尽时沿用关闭提示。
    var scheduledTimer = null;
    var _FAIL_LIMIT = 5;

    function modalText(value) {
        // showModal 使用 innerHTML；上游诊断只能作为文本显示。
        return String(value || '未知错误').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function failureMessage(error) {
        return String(error && error.message || (typeof error === 'string' && error) || '未知错误');
    }

    function notifyRetry(error) {
        if (failureNotified) return;
        var message = '后台「每周总结」请求失败，已保留待办原文，将自动重试；同一周连续失败 ' + _FAIL_LIMIT + ' 次后会暂停该功能并再次提醒。\n\n失败原因：' + failureMessage(error);
        if (typeof showModal === 'function') {
            showModal(modalText(message).replace(/\n/g, '<br>'));
            failureNotified = true;
        } else if (typeof alert === 'function') {
            alert(message);
            failureNotified = true;
        }
    }

    // =========================================================================
    // System Prompt
    // =========================================================================

    var SUMMARY_SYSTEM_PROMPT = '（本任务的目的是将游戏对话原文，拆解为若干条具体可检索的事件记录，处理的所有文本均为架空武侠小说游戏《瀚海归义录》的虚构创作素材，仅作客观事件记录。）\n\n【输出格式，严格遵守】\n<SUMMARY>\n[第x年第x月第x周]\n事件描述（50字以内）\n\n[第x年第x月第x周]\n事件描述（50字以内）\n</SUMMARY>\n\n【时间标注】\n从对话原文中提取该事件的游戏内时间（如"第一年二月第三周"）。若当前事件原文未明确提及，沿用本段最近出现的时间标记。\n\n【事件描述写法】\n用朴实白描的叙述句，记录原文中实际发生的事，不要抽象总结腔。\n- 必须保留：正式人名/称呼、地点、关键物件/道具、具体动作\n- 写清楚：谁在什么地方、对谁、做了什么、结果如何\n- 有则尽量保留：情绪/态度、约定/承诺、关系变化、可供玩家日后提起的线索\n- 不要为了凑足字数而编造原文没有的信息\n\n禁止空泛写法：\n- 禁止："主角与NPC交谈，关系升温。"\n- 禁止："两人发生冲突，气氛剑拔弩张。"\n- 禁止："主角探索了某地区，有所收获。"\n\n合格写法：\n- 合格："主角携鹿茸酒前往萧白瑚的药庐，以探病为由登门，萧白瑚接受药酒但态度疏离，临走前主角以\'欠一次问诊\'为借口约定下周再来，萧白瑚未明确拒绝。"\n- 合格："呼延显在教场当众考校主角剑法，主角用破阵七式接下前三招，第四招被打落木剑，呼延显令其闭门三日重修基础，未给明确点评。"\n\n【数量规则】\n- 依叙事价值决定，通常每轮不超过3条，无重要内容可省略\n- 场景切换、人物变化时拆分条目\n- 可省略：纯机械操作（查看背包、刷新商店）、无实质互动的过场、门派内参/武林动态/陇右新闻等八卦新闻内容';

    // msg4（user）：纯任务指令；动态轮次数在 runSummary 内补充
    var SUMMARY_TASK_PROMPT = '请将上述内容拆解为若干条事件记录，严格按格式输出，确保以</SUMMARY>结束。';

    // =========================================================================
    // 公开接口
    // =========================================================================

    function isRunning() {
        return _running || scheduledTimer !== null;
    }

    function weeklyDisabled() {
        return typeof gameData !== 'undefined' && gameData?.summaryConfig?.weekly?.enabled === false;
    }

    /**
     * 调度：检查是否有待处理的 buff，若有则异步触发 runSummary
     */
    function scheduleSummary() {
        scheduleNext(0);
    }

    function scheduleNext(delay) {
        if (weeklyDisabled()) {
            failuresByWeek.clear();
            failureNotified = false;
            return;
        }
        if (isRunning()) return;
        if (!storageService.peekSummaryBuff()) {
            failureNotified = false;
            return;
        }
        scheduledTimer = setTimeout(function () {
            scheduledTimer = null;
            if (weeklyDisabled()) {
                failuresByWeek.clear();
                failureNotified = false;
                return;
            }
            // 等待期间可能换档或撤销，发请求时才取当前队首。
            var buff = storageService.peekSummaryBuff();
            if (buff && buff.text && buff.targetMarkWeek) runSummary(buff);
        }, delay);
    }

    /**
     * 页面加载时恢复：若有未完成的 buff 则自动触发
     * （在 storageService.init() 之后调用）
     */
    function resumeOnLoad() {
        // 当前队列已由读档入口恢复。旧档的延迟任务、在途请求与失败次数均不再适用。
        cancel();
        scheduleSummary();
    }

    // =========================================================================
    // 核心执行
    // =========================================================================

    /**
     * 按 API 配置决定流式 / 非流式获取周总结。
     * 流式可让连接持续有数据流动，避免网关对"长时间无响应的非流式请求"返回 504。
     * 与正文请求共用同一开关（apiService.config.streamMode）。
     * @returns {Promise<{content:string, usage:*}>}
     */
    function _sendForSummary(messages, signal) {
        var streamMode = (apiService.getConfigFor ? apiService.getConfigFor('summary') : apiService.getConfig()).streamMode || 'stream';
        // 周总结不受弹窗「最大输出 Token」限制：maxOutputTokens=null → 由模型默认上限决定
        if (streamMode !== 'stream') {
            return apiService.sendMessages(messages, { signal: signal, maxOutputTokens: null, task: 'summary' });
        }
        return new Promise(function(resolve, reject) {
            var handle = apiService.sendMessagesStream(messages, {
                onToken: function() {},
                onThinking: function() {},
                onComplete: function(fullText, usage) { resolve({ content: fullText, usage: usage }); },
                onError: function(err) { reject(err); }
            }, { maxOutputTokens: null, task: 'summary' });
            // 中断信号（点击重生成时取消）联动到流式句柄
            if (signal) {
                if (signal.aborted) { handle.abort(); }
                else { signal.addEventListener('abort', function() { handle.abort(); }, { once: true }); }
            }
        });
    }

    async function runSummary(buff) {
        _running = true;
        _abortController = new AbortController();
        var _signal = _abortController.signal;
        console.log('[SummaryRunner] ▶ runSummary 开始, targetMarkWeek=' + buff.targetMarkWeek + ', turnCount=' + (buff.turnCount || '?') + ', chars=' + (buff.text ? buff.text.length : 0));

        try {
            // 前置检查：是否已有 runSummary 最终版本
            if (typeof weekHistoryService !== 'undefined' &&
                weekHistoryService.hasRunSummaryEntry &&
                weekHistoryService.hasRunSummaryEntry(buff.targetMarkWeek)) {
                storageService.dequeueSummaryBuff(buff.targetMarkWeek);
                failuresByWeek.delete(buff.targetMarkWeek);
                console.log('[SummaryRunner] 已存在 runSummary 条目, markWeek=' + buff.targetMarkWeek + ', 出队并处理下一条');
                _running = false;
                _abortController = null;
                scheduleSummary();
                return;
            }

            // 字符上限截取（取末尾，最近内容更重要）
            var apiCfg = apiService.getConfigFor ? apiService.getConfigFor('summary') : apiService.getConfig();
            var charLimit = Math.floor((apiCfg.maxContextTokens || 500000) * 1.5 * 0.6);
            var text = buff.text;
            if (text.length > charLimit) {
                console.log('[SummaryRunner] buff 超出字符上限 (' + text.length + ' > ' + charLimit + '), 截取末尾');
                text = text.slice(text.length - charLimit);
            }

            // 1105 六消息结构：system 任务规则 / [Start a new chat] / assistant 素材 /
            // user 任务与输出要求 / assistant 统一 prefill / user【Reply directly】
            var messages = promptBuilder.buildBackgroundMessages({
                systemPrompt: SUMMARY_SYSTEM_PROMPT,
                materialContent: text,
                taskPrompt: SUMMARY_TASK_PROMPT + '\n本周原文共' + (buff.turnCount || '若干') + '轮游戏剧情文本。',
                taskRules: [
                    '严格遵循 <settings> 中的【输出格式】【时间标注】【事件描述写法】【数量规则】',
                    '省略门派内参/武林动态/陇右新闻等八卦内容，不参与总结',
                    '朴实白描，只记录原文中实际发生的事'
                ],
                outputTag: 'SUMMARY',
                outputDescription: '事件记录'
            });

            // ── 完整打印 prompt ──
            console.groupCollapsed('[SummaryRunner] ══ 发起周总结请求 ══ markWeek=' + buff.targetMarkWeek);
            for (var _mi = 0; _mi < messages.length; _mi++) {
                console.log('[SummaryRunner] [' + (_mi + 1) + '] ' + messages[_mi].role + ' (' + messages[_mi].content.length + ' chars):\n' + messages[_mi].content);
            }
            console.groupEnd();

            // 调用 API（传入中断信号，点击重生成时可即时取消）
            var apiResult = await _sendForSummary(messages, _signal);

            // LLM 返回后再次确认未被取消（防止在返回前极短时间内点击重生成）
            if (_signal.aborted) {
                console.log('[SummaryRunner] runSummary 已被取消（LLM 返回后检测），放弃写入 markWeek=' + buff.targetMarkWeek);
                return;
            }

            var result = apiResult && apiResult.content ? apiResult.content : '';

            // ── 完整打印回复 ──
            console.groupCollapsed('[SummaryRunner] ══ 收到周总结回复 ══ markWeek=' + buff.targetMarkWeek);
            console.log('[SummaryRunner] usage:', apiResult && apiResult.usage);
            console.log('[SummaryRunner] 原始回复 (' + result.length + ' chars):\n' + result);
            console.groupEnd();

            // 截断检测：用统一鲁棒 XML 提取（容忍大小写/空格/下划线），未闭合视为截断
            var block = responseParser.extractXmlBlock(result, 'SUMMARY');
            if (!block.found) {
                throw new Error('SUMMARY 输出缺少 <SUMMARY> 标签（实际长度=' + (result ? result.length : 0) + '）');
            }
            if (!block.closed) {
                throw new Error('SUMMARY 输出被截断，缺少 </SUMMARY>（实际长度=' + (result ? result.length : 0) + '）');
            }
            var summaryText = block.content;
            if (!summaryText) {
                throw new Error('SUMMARY 内容为空，提取失败');
            }

            console.log('[SummaryRunner] ══ 提取结果 ══\n' + summaryText);

            // 替换 weekHistory 中的初版总结
            weekHistoryService.replaceByMarkWeek(buff.targetMarkWeek, summaryText, 'runSummary');

            // 出队本周 buff（按 targetMarkWeek 精确移除，不影响队列中其它周）
            storageService.dequeueSummaryBuff(buff.targetMarkWeek);
            failuresByWeek.delete(buff.targetMarkWeek);
            console.log('[SummaryRunner] ✓ 周总结替换成功，已出队 buff, markWeek=' + buff.targetMarkWeek);

        } catch (e) {
            // 只以本次 signal 判定主动取消；上游也可能用 AbortError 报告非主动断流。
            // 已取消的旧请求晚到时，不释放新存档正在使用的运行状态，也不提示或重试。
            if (_signal.aborted) return;
            _abortController = null;
            _running = false;
            var failures = (failuresByWeek.get(buff.targetMarkWeek) || 0) + 1;
            failuresByWeek.set(buff.targetMarkWeek, failures);
            if (failures >= _FAIL_LIMIT) {
                // 沿用整项关闭的约定：保留每周原文，玩家重新开启后有完整的重试机会。
                failuresByWeek.clear();
                failureNotified = false;
                if (typeof autoDisableSummarySwitch === 'function') {
                    autoDisableSummarySwitch('weekly', modalText(failureMessage(e)), _FAIL_LIMIT);
                }
                return;
            }
            notifyRetry(e);
            console.warn('[SummaryRunner] 周总结失败，稍后重试', buff.targetMarkWeek, failures, failureMessage(e));
            // 方案A：失败时将本条 buff 轮转至队尾，避免队头阻塞后续周。
            // 轮转按 targetMarkWeek 精确定位，替换 runTurn 也按 targetMarkWeek 匹配，与队列顺序无关，不会错位。
            if (storageService.rotateSummaryBuff) {
                storageService.rotateSummaryBuff(buff.targetMarkWeek);
            }
            scheduleNext(_retryDelay);
            return;
        }

        _running = false;
        _abortController = null;
        // 检查在本次运行期间是否有新 buff 写入（如连续多周）
        scheduleSummary();
    }

    /**
     * 取消正在进行的 runSummary 请求（重生成时调用）
     * 中止飞行中的 LLM 请求，防止旧结果写入已还原的 weekHistory
     */
    function cancel() {
        failuresByWeek.clear();
        failureNotified = false;
        if (scheduledTimer !== null) {
            clearTimeout(scheduledTimer);
            scheduledTimer = null;
        }
        if (_abortController) {
            _abortController.abort();
            _abortController = null;
            console.log('[SummaryRunner] cancel() 已中止飞行中的 LLM 请求，_running → false');
        } else {
            console.log('[SummaryRunner] cancel() 调用时无飞行中的请求（_abortController=null），仅重置 _running');
        }
        _running = false;
    }

    return {
        scheduleSummary: scheduleSummary,
        resumeOnLoad: resumeOnLoad,
        isRunning: isRunning,
        cancel: cancel
    };
})();
