// Fish Account MCP. Round workers bound concurrency; only initialization and budget snapshots are shared.
var fishMcp = (function () {
    'use strict';
    // OAuth credentials must never follow a user-configurable chat proxy.
    const localRelay = globalThis.location?.hostname === '127.0.0.1' &&
        globalThis.document?.querySelector?.('meta[name="fish-local-relay"]')?.content === 'enabled';
    const endpoint = 'https://api.fish.audio/mcp';
    const relay = 'https://jxz-cors-proxy.nicholaswuai.workers.dev';
    const relayConsent = 'fish.mcp.project-relay.v1';
    function connection() {
        const cap = globalThis.Capacitor;
        if (cap?.isNativePlatform?.() && cap.getPlatform() === 'android') return {url:endpoint, label:'安卓原生'};
        if (localRelay) return {url:'/_fish/mcp', label:'本机服务'};
        if (!/^https?:$/.test(globalThis.location?.protocol)) return {url:endpoint, label:'Fish 直连'};
        let enabled = false;
        try {
            const cfg = globalThis.apiService?.getConfig?.();
            enabled = cfg?.corsProxyEnabled === true && [relay, relay + '/'].includes(cfg.corsProxyUrl?.trim());
        } catch (_) { /* do not fall back to direct fetch */ }
        try { enabled ||= sessionStorage.getItem(relayConsent) === relay; } catch (_) {}
        return {url: relay + '/?target=' + encodeURIComponent(endpoint), audioRelay:relay + '/_fish/audio', label:'项目代理', needsConsent:!enabled};
    }
    function allowProjectRelay() {
        sessionStorage.setItem(relayConsent, relay);
    }
    const version = '2025-06-18';
    const maxAudio = 16 * 1024 * 1024;
    let sequence = 0, epoch = 0, session;
    const active = new Set(), pending = new Map(), recordings = new Map(), uncertain = new Set();
    let budget = { held:0, revision:0 };
    function fail(message, code = 'mcp') {
        throw Object.assign(new Error(message), { code });
    }
    function reset() {
        epoch++;
        session = null;
        for (const controller of active) controller.abort();
        pending.clear();
        recordings.clear();
        uncertain.clear();
        budget = { held:0, revision:0 };
    }
    function run(signal, fn, paid = false) {
        const generation = epoch;
        return Promise.resolve().then(async () => {
            if (generation !== epoch || signal?.aborted) fail('已取消', 'aborted');
            const controller = new AbortController();
            active.add(controller);
            const stop = () => controller.abort();
            signal?.addEventListener('abort', stop);
            const timer = setTimeout(stop, 180000);
            let submitted = false, ctx = { signal: controller.signal, stage: '授权' };
            try {
                ctx.route = connection();
                if (ctx.route.needsConsent) fail('请在语音配置中允许本标签页使用项目代理查询 Fish 积分。');
                ctx.token = await fishAuth.token();
                if (!ctx.token) fail('请先登录 Fish');
                if (paid && fishAuth.billingAccepted && !fishAuth.billingAccepted())
                    fail('请在配音设置中重新确认本次登录的网页积分扣费并保存。');
                if (ctx.signal.aborted) fail('已取消', 'aborted');
                ctx.initializing = session ||= initialize(ctx);
                ctx.session = await ctx.initializing;
                if (ctx.signal.aborted) fail('已取消', 'aborted');
                return await fn(ctx, () => { submitted = true; });
            } catch (e) {
                if (session === ctx.initializing && (!ctx.session || e.invalidSession)) session = null;
                if (signal?.aborted || epoch !== generation) fail('已取消', 'aborted');
                if (e.status === 429 && (!submitted || e.rejectedSubmission)) throw e;
                const reason = e.code === 'mcp' || e.code === 'download' ? e.message : 'Fish ' + ctx.stage + (controller.signal.aborted ? '超时' : e instanceof SyntaxError ? '响应格式错误' : '连接失败');
                fail(submitted ? reason + '；可能已扣费，请先查看 Fish 生成历史，勿直接重试' : reason);
            } finally {
                clearTimeout(timer);
                signal?.removeEventListener('abort', stop);
                active.delete(controller);
            }
        });
    }
    // A snapshot can be shared by a burst of workers. Check + debit is synchronous.
    // A completed charge invalidates any older snapshot still in transit.
    async function reserve(ctx) {
        const ledger = budget, cost = 2 * ctx.bytes;
        for (;;) {
            if (ctx.signal.aborted) fail('已取消', 'aborted');
            const revision = ledger.revision;
            const snapshot = ledger.snapshot ||= readCredits(ctx).finally(() => {
                if (ledger.snapshot === snapshot) ledger.snapshot = null;
            });
            const { balance, maxBytes } = await snapshot;
            if (ctx.signal.aborted) fail('已取消', 'aborted');
            if (revision !== ledger.revision) continue;
            if (ctx.bytes > maxBytes) fail('超过 Fish 单次配音字节上限');
            if (balance - ledger.held >= cost) {
                ledger.held += cost;
                return () => {
                    ledger.held -= cost;
                    ledger.revision++;
                    ledger.snapshot = null;
                    ledger.wake?.();
                    ledger.wait = ledger.wake = null;
                };
            }
            if (!ledger.held) fail('套餐积分不足（按双倍费率预留），已暂停');
            // The server may have already deducted an in-flight reservation. Refresh after settlement.
            await (ledger.wait ||= new Promise(resolve => { ledger.wake = resolve; }));
        }
    }
    // Stop at the matching JSON-RPC reply, even if a server leaves its SSE stream open.
    async function reply(response, id) {
        if (!response.headers.get('content-type')?.includes('text/event-stream')) return response.json();
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let buffer = '', size = 0;
        try {
            while (true) {
                const {value, done} = await reader.read();
                size += value?.length || 0;
                if (size > 4194304) fail('Fish 响应过大');
                buffer += decoder.decode(value, {stream: !done});
                const events = buffer.split(/\r?\n\r?\n/);
                buffer = done ? '' : events.pop();
                for (const event of events) {
                    const data = event.split(/\r?\n/).filter(x => x.startsWith('data:')).map(x => x.slice(5)).join('\n');
                    if (!data || data.trim() === '[DONE]') continue;
                    const message = JSON.parse(data);
                    if (message.id === id) return message;
                }
                if (done) fail('Fish 未返回合成结果');
            }
        } finally { reader.cancel().catch(() => {}); }
    }
    async function rpc(ctx, state, method, params) {
        const notify = method === 'notifications/initialized';
        ctx.stage = params.arguments?.dry_run ? '免费报价' : ({list_speech_history:'读取录音历史', get_credit_balance:'查询积分', text_to_speech:'提交合成', get_speech:'查询任务'})[params.name] ||
            (notify ? '确认初始化' : method === 'tools/list' ? '获取语音工具' : '初始化');
        const id = notify ? undefined : ++sequence;
        const headers = { Authorization: 'Bearer ' + ctx.token, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' };
        if (state.id) headers['Mcp-Session-Id'] = state.id;
        if (state.version) headers['MCP-Protocol-Version'] = state.version;
        const data = {jsonrpc:'2.0', id, method, params};
        const cap = globalThis.Capacitor;
        let response;
        if (ctx.signal.aborted) fail('已取消', 'aborted');
        if (cap?.isNativePlatform?.() && cap.getPlatform() === 'android') {
            // Fish rejects the WebView's https://localhost Origin during MCP initialize.
            // Select native HTTP before submission; never replay a paid request on failure.
            const result = await cap.Plugins.CapacitorHttp.request({url:endpoint, method:'POST', headers, data,
                disableRedirects:true, responseType:'text', connectTimeout:15000, readTimeout:90000});
            if (ctx.signal.aborted) fail('已取消', 'aborted');
            const body = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
            response = new Response(notify || result.status === 204 ? null : body, {status:result.status, headers:result.headers});
        } else {
            response = await fetch(ctx.route.url, {method:'POST', headers, signal:ctx.signal, credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', body:JSON.stringify(data)});
        }
        if (response.status === 429) {
            const raw = response.headers.get('retry-after');
            const delay = raw && /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
            throw Object.assign(new Error('Fish 请求限流（429）'), {code:'mcp', status:429,
                rejectedSubmission:params.name === 'text_to_speech', retryAfterMs:Math.max(1000, delay || 1000)});
        }
        if (!response.ok) {
            const origin = response.headers.get('x-jxz-mcp-source');
            const source = origin === 'upstream' ? 'Fish 上游' : origin === 'relay' ? '项目代理' : ctx.route.label;
            const hint = response.status === 401 || response.status === 404 ? '，请重新登录 Fish' : '';
            throw Object.assign(new Error(`Fish MCP ${ctx.stage}失败（${source} HTTP ${response.status}）${hint}`),
                {code:'mcp', invalidSession:[401,403,404].includes(response.status)});
        }
        if (notify) return;
        if (method === 'initialize') state.id = response.headers.get('mcp-session-id');
        const msg = await reply(response, id);
        if (msg.id !== id || msg.error || !msg.result || msg.result.isError) fail('Fish 未能完成 ' + (params.name || method));
        return msg.result;
    }
    async function initialize(ctx) {
        const state = {};
        const init = await rpc(ctx, state, 'initialize', {protocolVersion:version, capabilities:{}, clientInfo:{name:'jjburst-speech', version:'1.0'}});
        state.version = init.protocolVersion;
        await rpc(ctx, state, 'notifications/initialized', {});
        return state;
    }
    async function loadSpeechTools(ctx, state) {
        let cursor;
        for (let page = 0; page < 12; page++) {
            const result = await rpc(ctx, state, 'tools/list', {cursor});
            const history = result.tools.find(t => t.name === 'list_speech_history');
            if (history) {
                const max = history.inputSchema?.properties?.limit?.maximum;
                state.historyLimit = Number.isSafeInteger(max) && max > 0 ? Math.min(max, 100) : 20;
            }
            const tool = result.tools.find(t => t.name === 'text_to_speech');
            if (tool?.inputSchema) return Object.assign(state, {schema:tool.inputSchema});
            cursor = result.nextCursor;
            if (!cursor) break;
        }
        fail('当前 Fish 账号未提供语音工具');
    }
    async function call(ctx, name, args = {}) {
        const result = await rpc(ctx, ctx.session, 'tools/call', {name, arguments:args});
        if (result.structuredContent) return result.structuredContent;
        for (const part of result.content || []) {
            if (part.type !== 'text') continue;
            try { return JSON.parse(part.text); } catch (_) { /* skip prose */ }
        }
        fail('无法识别 Fish ' + name + ' 返回格式');
    }
    async function readCredits(ctx) {
        const raw = await call(ctx, 'get_credit_balance');
        const info = raw.data || raw.result || raw;
        // Never infer plan credit from total balance, API dollars, or a per-call limit.
        const plan = info.package_credits ?? info.plan_credits ?? info.package ?? info.plan;
        if (info.billing_maintenance === true) fail('Fish 计费维护中，已暂停合成');
        const value = info.package_balance ?? info.remaining_package_credits ?? info.remaining_plan_credits ?? info.package_credits_remaining ?? info.plan_credits_remaining ??
            plan?.remaining ?? plan?.remaining_credits ?? (typeof plan === 'number' && (info.package_credits != null || info.plan_credits != null) ? plan : undefined);
        if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) fail('未识别套餐剩余积分，已暂停合成');
        return {balance:Number(value), maxBytes:info.tts_max_text_bytes_per_call};
    }
    function argumentsFor(line, session) {
        const schema = session.schema, props = schema.properties || {};
        const voice = ['voice_id','reference_id','voice'].find(k => props[k]);
        if (!voice || !props.text || !line.reference_id || !line.text?.trim()) fail('Fish 声线或文本参数不兼容');
        const args = {text:line.text, [voice]:line.reference_id};
        const optional = {model:line.model, format:'mp3', output_format:'mp3', audio_format:'mp3', response_format:'mp3', allow_api_fallback:false, allow_api_credit:false, allow_api_credits:false};
        for (const [key,value] of Object.entries(optional)) {
            const field = props[key];
            if (field && value != null && (!field.enum || field.enum.includes(value))) args[key] = value;
        }
        if (schema.required?.some(k => !(k in args))) fail('Fish 需要额外合成参数，已暂停');
        return args;
    }
    function recording(parts, header) {
        // Keep the download untrusted until the provider checks its bytes.
        const mime = String(header || '').split(';')[0].trim().toLowerCase();
        if (/^(?:text\/(?:html|xml)|application\/(?:json|xml|problem\+json))$/.test(mime))
            fail('Fish 下载返回了网页或错误信息，未取得录音');
        return new Blob(parts, {type: /^audio\/[a-z0-9.+-]+$/.test(mime) ? mime : 'application/octet-stream'});
    }
    async function download(ctx, link) {
        ctx.stage = '下载录音';
        const url = new URL(link);
        if (url.protocol !== 'https:' || !/(^|\.)fish\.audio$/i.test(url.hostname) || url.port || url.username || url.password) fail('未识别 Fish 音频域名');
        const cap = globalThis.Capacitor;
        if (cap?.isNativePlatform?.() && cap.getPlatform() === 'android') {
            if (ctx.signal.aborted) fail('已取消', 'aborted');
            // The audio CDN does not allow WebView fetch. Never forward the MCP bearer to it.
            const result = await cap.Plugins.CapacitorHttp.request({url:url.href, method:'GET', disableRedirects:true,
                responseType:'arraybuffer', connectTimeout:15000, readTimeout:60000});
            if (ctx.signal.aborted) fail('已取消', 'aborted');
            if (result.status >= 500 && result.status < 600) throw new Error('CDN');
            if (result.status !== 200 || typeof result.data !== 'string' || !result.data) fail('Fish 音频下载失败');
            if (result.data.length > maxAudio * 1.5) fail('Fish 音频过大');
            let binary;
            try { binary = atob(result.data.replace(/[\r\n\t ]/g, '')); }
            catch (_) { fail('Fish 录音下载数据编码异常'); }
            if (!binary.length || binary.length > maxAudio) fail('Fish 音频长度异常');
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
            const header = Object.entries(result.headers || {}).find(([k]) => k.toLowerCase() === 'content-type');
            return recording([bytes], header?.[1]);
        }
        const knownCdn = url.hostname === 'platform.r2.fish.audio' || url.hostname === 'cdn.fish.audio';
        const audioRelay = localRelay && url.hostname === 'platform.r2.fish.audio' ? '/_fish/audio' :
            knownCdn ? ctx.route.audioRelay : null;
        ctx.stage = audioRelay ? '下载录音（' + ctx.route.label + '）' : '下载录音（Fish 直连）';
        const response = await fetch(audioRelay || url.href, {
            ...(audioRelay ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:url.href})} : {}),
            signal:ctx.signal, credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', cache:'no-store'
        });
        if (response.status !== 200 || !response.body) {
            response.body?.cancel().catch(() => {});
            const message = 'Fish ' + ctx.stage + '失败，HTTP ' + response.status;
            if (response.status >= 500) throw Object.assign(new Error(message), {code:'download'});
            fail(message);
        }
        const reader = response.body.getReader(), parts = [];
        let size = 0;
        try {
            while (true) {
                const {done, value} = await reader.read();
                if (done) break;
                size += value.byteLength;
                if (size > maxAudio) fail('Fish 音频过大');
                parts.push(value);
            }
        } finally { reader.cancel().catch(() => {}); }
        if (!size) fail('Fish 音频为空');
        return recording(parts, response.headers.get('content-type'));
    }
    async function fetchRecording(ctx, key, link) {
        if (ctx.signal.aborted) fail('已取消', 'aborted');
        uncertain.delete(key);
        recordings.set(key, link);
        if (recordings.size > 128) recordings.delete(recordings.keys().next().value);
        try { return await download(ctx, link); }
        catch (error) {
            if (ctx.signal.aborted || error.code === 'mcp') throw error;
            // Retry only the anonymous CDN GET, never the paid synthesis POST.
            return download(ctx, link);
        }
    }
    function synthesize(line) {
        const key = JSON.stringify([line.model, line.reference_id, line.text]);
        if (!line.signal?.aborted && pending.has(key)) return pending.get(key);
        const job = run(line.signal, async (ctx, markSubmitted) => {
            const session = ctx.session;
            // Balance is a standalone MCP tool. Only synthesis needs the voice schema.
            session.tools ||= loadSpeechTools(ctx, session).catch(error => { session.tools = null; throw error; });
            await session.tools;
            if (ctx.signal.aborted) fail('已取消', 'aborted');
            const args = argumentsFor(line, session);
            if (recordings.has(key)) return fetchRecording(ctx, key, recordings.get(key));
            // Verified third-party voices cost twice the normal UTF-8 byte rate.
            ctx.bytes = new TextEncoder().encode(line.text).length;
            // Recover prior successful charges before requesting new speech. Never match truncated previews.
            if (session.historyLimit) {
                if (!session.recent || Date.now() - session.checkedAt > 60000) {
                    session.checkedAt = Date.now();
                    session.recent = call(ctx, 'list_speech_history', {limit:session.historyLimit}).then(history => {
                        if (!Array.isArray(history.speeches)) fail('无法核对 Fish 历史录音，已暂停合成');
                        return history.speeches;
                    }).catch(error => { session.recent = null; throw error; });
                }
                const previous = (await session.recent).find(item => item.status === 'succeeded' && item.audio_url &&
                    item.voice_id === line.reference_id && item.model === args.model && item.text_preview === line.text &&
                    item.text_bytes === ctx.bytes);
                if (previous) return fetchRecording(ctx, key, previous.audio_url);
            }
            if (uncertain.has(key)) {
                session.recent = null;
                fail('上次提交结果未确认，请稍后核对 Fish 历史，未重复合成');
            }
            if (line.stopQueued?.()) return null;
            const release = await reserve(ctx);
            let result;
            try {
                if (ctx.signal.aborted) fail('已取消', 'aborted');
                // 查余额期间可能已经换轮；只在首次收费提交前软停，提交后继续轮询与下载。
                if (line.stopQueued?.()) return null;
                markSubmitted();
                uncertain.add(key);
                result = await call(ctx, 'text_to_speech', args);
            } catch (error) {
                if (error.rejectedSubmission && !ctx.signal.aborted) uncertain.delete(key);
                session.recent = null;
                throw error;
            } finally { release(); }
            let task;
            while (!ctx.signal.aborted) {
                const data = result.data || result.result || result;
                const clips = data.clips || data.audio_urls || (Array.isArray(data) ? data : null);
                if (clips?.length > 1) fail('Fish 返回多段音频，请缩短单句');
                const link = data.audio_url || clips?.[0]?.audio_url || clips?.[0];
                if (typeof link === 'string') return fetchRecording(ctx, key, link);
                task = data.task_id || task;
                if (!task || /^(failed|error|cancelled|completed)$/i.test(data.status)) fail('未取得 Fish 音频');
                await new Promise(resolve => setTimeout(resolve, 1800));
                result = await call(ctx, 'get_speech', {task_id:task});
            }
            fail('Fish 合成超时');
        }, true).finally(() => {
            if (pending.get(key) === job) pending.delete(key);
        });
        if (!line.signal?.aborted) pending.set(key, job);
        return job;
    }
    return {
        connection, allowProjectRelay,
        connected: () => fishAuth.connected(),
        login: async () => { reset(); return fishAuth.login(); },
        logout: async () => {
            reset();
            try { globalThis.sessionStorage?.removeItem(relayConsent); } catch (_) {}
            return fishAuth.logout();
        },
        balance: () => run(null, async ctx => (await readCredits(ctx)).balance), synthesize
    };
})();
