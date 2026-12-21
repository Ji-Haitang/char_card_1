/**
 * game-ui.js - UI更新和显示函数
 * 
 * 文件概述：
 * 负责所有用户界面的更新和显示逻辑，包括状态栏、属性面板、关系界面等。
 * 处理弹窗显示、文本渲染和动态内容更新。
 * 
 * 主要功能：
 * 1. 更新各种显示元素（日期、体力、行动点、属性等）
 * 2. 管理弹窗和提示框
 * 3. 处理Markdown文本渲染
 * 4. 管理悬浮提示框
 * 
 * 对外暴露的主要函数：
 * - updateDateDisplay(): 更新日期显示（年/月/周）
 * - updateMoodDisplay(): 更新体力值显示
 * - updateActionPointsDisplay(): 更新行动点显示并控制按钮状态
 * - updateAllDisplays(): 一次性更新所有显示内容
 * - updateStatsDisplay(): 更新角色属性面板（天赋、数值、战斗属性等）
 * - updateRelationshipsDisplay(): 更新人际关系界面
 * - updateStoryText(text): 使用Markdown渲染并更新故事文本
 * - updateStoryDisplay(): 刷新故事区域（分页/展开、页码指示、SLG图层）
 * - doGoToPage(pageNum) / doPrevPage() / doNextPage(): 文本翻页
 * - doToggleStoryExpand(): 展开/收起全文
 * - showModal(text): 显示普通弹窗
 * - showConfirmModal(title, message, onConfirm): 显示确认弹窗
 * - showTooltip(event, text): 显示悬浮提示框
 * - hideTooltip(): 隐藏悬浮提示框
 * - fitModalToViewport(modal) / bindModalAutoFit(modal): 弹窗适配当前视口
 * - closeAllSpecialModals(): 一键关闭背包/装备/难度/金手指/交易等弹窗
 * - updateEquipmentSlot(slotId, itemName): 刷新装备槽UI
 * - showItemDetail(itemName) / getItemEffectText(item) / closeItemDetailModal(): 道具详情
 * - updateSLGReturnButton(): 根据模式切换显示“返回天山派/跳过一周”
 * 
 * 依赖关系：
 * - 依赖 game-state.js 中的状态变量
 * - 依赖 game-config.js 中的配置数据
 * - 依赖 game-utils.js 中的计算函数
 * - 依赖外部库 markdown-it 进行文本渲染
 */

// 在文件开头添加翻页相关的状态变量
let storyPages = [];  // 存储分页后的文本
var storySpeechPages = []; // Source text aligned with the existing HTML pages; reading/audio never parse innerHTML.
let currentPage = 0;  // 当前页码
let isStoryExpanded = false;  // 是否展开显示全文
let storyHistoryOffset = 0;  // 展开态历史回看偏移：0=最新回合（直播源 storyPages），≥1=uiConversation 倒数第 offset+1 条 assistant 原文
let slgModeData = [];  // 新增：存储SLG模式的数据

// ==== GAL_PARSER_BEGIN ====
// GAL 解析层：把 MAIN_TEXT 按行解析为演出帧 frames[]，新旧两种段尾格式同一入口。
//   旧五元组：正文|NPC|场景|表情|CG                 → legacy=true, time=null, cast≤1
//   新格式：  正文|场景|HH:MM|NPC:表情;NPC:表情|NSFW → legacy=false, cast≤2（首个为焦点）
// 第 3 段为时刻，或第 4 段具有明确角色标记时按新格式解析。匹配规则由 ctx 注入，
// 便于在 node 沙箱按 GAL_PARSER_BEGIN/END 切片单测（见 tests/gal/）。
const GalParser = (() => {
    const cleanToken = (str) => (str || '').replace(/[^\u4e00-\u9fff\u3400-\u4dbfa-zA-Z0-9]/g, '').trim();
    const normalizeNone = (str) => {
        const cleaned = cleanToken(str);
        if (!cleaned) return 'none';
        if (cleaned === '无') return 'none';
        if (cleaned.toLowerCase && cleaned.toLowerCase() === 'none') return 'none';
        return cleaned;
    };
    const TIME_RE = /^(\d{1,2})[:：](\d{2})$/;
    // 第 3 段形如 HH:MM 即视为新格式；越界（25:00）仍算新格式但 time=null
    const parseTime = (raw) => {
        const m = TIME_RE.exec((raw || '').trim());
        if (!m) return undefined;
        const h = +m[1], mi = +m[2];
        if (h > 23 || mi > 59) return null;
        return String(h).padStart(2, '0') + ':' + m[2];
    };
    const normalizeEmotion = (emo, ctx) => {
        if (emo === 'none') return 'none';
        if (/^特殊CG\d+$/.test(emo)) return emo;
        return ctx.matchEmotion ? ctx.matchEmotion(emo) : emo;
    };
    const normalizeCG = (cg, ctx) => (cg === 'none' ? 'none' : (ctx.matchCG ? ctx.matchCG(cg) : cg));

    // GameMode 0 严格白名单：精确名 / 精确 ID / 全名被 token 包含且长度 ≤ 名字+2（容“雨烛姑娘”“破阵子长老”），不走相似度
    const strictMatchNpc = (token, roster) => {
        if (!token || token === 'none') return 'none';
        for (const n of roster) if (token === n.name || token === n.id) return n.name;
        for (const n of roster) if (token.includes(n.name) && token.length <= n.name.length + 2) return n.name;
        return null;
    };
    // 统一的 NPC 归一 + 准入：返回标准名，或 null 表示该 NPC 不合法（GM0/GM1 均不再按随行列表过滤）
    const resolveNpc = (raw, ctx) => {
        if (raw === 'none') return 'none';
        if (ctx.gameMode === 0) return strictMatchNpc(raw, ctx.roster || []);
        const normalized = ctx.matchNpc ? ctx.matchNpc(raw) : raw;
        return normalized && normalized !== 'none' ? normalized : null;
    };
    // 只从当前回复向前找场景，首帧使用本次解析传入的所在地。
    function resolveScene(field, ctx, previous, line) {
        const raw = normalizeNone(field);
        const scene = ctx.gameMode === 0 ? (ctx.normalizeSectScene?.(raw) ?? raw) : (ctx.matchScene ? ctx.matchScene(raw) : raw);
        if (scene && scene !== 'none' && (!ctx.validScene || ctx.validScene(scene))) {
            if (scene !== raw) ctx.log?.('[GalScene] 场景归一化', { line, field, scene });
            else if (ctx.gameMode === 0 && scene !== (previous || ctx.defaultScene)) {
                ctx.log?.('[GalScene] 模型指定转场', { line, field, from: previous || ctx.defaultScene, scene });
            }
            return scene;
        }
        const fallback = previous || ctx.defaultScene || 'none';
        ctx.log?.('[GalScene] 场景回退', { line, field, reason: raw === 'none' ? '未指定' : '未知场景',
            source: previous ? '本轮前段' : '默认地点', fallback });
        return fallback;
    }
    // 时间缺失或格式错误时，仍可通过角色列表辨识新格式。旧格式的角色名优先于歧义字段。
    function isNewFormat(parts, ctx) {
        if (parseTime(parts[2]) !== undefined || /[:：;；]/.test(parts[3])) return true;
        const second = normalizeNone(parts[1]);
        if (second !== 'none' && strictMatchNpc(second, ctx.roster || [])) return false;
        if (second !== 'none' && ctx.knownScene?.(second)) return true;
        const actor = normalizeNone(parts[3]);
        return /^\s*\d+[:：]/.test(parts[2]) || (actor !== 'none' && !!strictMatchNpc(actor, ctx.roster || []));
    }
    // 新格式第 4 段：NPC:表情;NPC:表情 → cast（去重、最多 2 个、丢弃非法者）
    const parseCast = (raw, ctx, dropped) => {
        const cleaned = cleanToken(raw);
        if (!cleaned || cleaned === '无' || cleaned.toLowerCase() === 'none') return [];
        const items = (raw || '').split(/[;；]/).map(s => s.trim()).filter(Boolean);
        const cast = [];
        const seen = new Set();
        for (const item of items) {
            const [npcTok, emoTok] = item.split(/[:：]/);
            const npcRaw = normalizeNone(npcTok);
            if (npcRaw === 'none') continue;
            const name = resolveNpc(npcRaw, ctx);
            if (!name || name === 'none') { dropped.push(npcRaw); continue; }
            if (seen.has(name)) continue;
            seen.add(name);
            cast.push({ npc: name, emotion: normalizeEmotion(normalizeNone(emoTok), ctx) });
            if (cast.length >= 2) break;
        }
        return cast;
    };

    const makeFrame = (text, display) => ({
        text,
        scene: display.scene,
        time: display.time,
        cast: display.cast.map(c => ({ npc: c.npc, emotion: c.emotion })),
        cg: display.cg,
        legacy: display.legacy,
        npc: display.npc,
        emotion: display.emotion
    });

    /**
     * @param {string} mainText MAIN_TEXT 原文（可为流式未完文本）
     * @param {object} ctx 角色、素材与本次解析的场景/时间默认值；不读上轮演出缓存
     * @returns {Array} frames；末尾无标记残文作为最后一帧（tail=true），沿用上一有效展示配置
     */
    function parseFrames(mainText, ctx) {
        if (!mainText || typeof mainText !== 'string') return [];
        ctx = ctx || {};
        const log = typeof ctx.log === 'function' ? ctx.log : () => {};
        const lines = mainText.trim().split('\n');
        const result = [];
        let currentTextBlock = [];
        let lastValidDisplay = null;

        for (let i = 0; i < lines.length; i++) {
            const rawLine = lines[i];
            if (!rawLine || !rawLine.trim()) continue;
            const parts = rawLine.split('|');
            // 分隔符数量不符时无法可靠判断字段边界，保留整行，不能截断正文。
            if (parts.length !== 5) {
                if (parts.length > 1 && i < lines.length - 1) log('[GalScene] 字段数量异常，合并正文', { line: i + 1, fields: parts.length });
                currentTextBlock.push(rawLine.trim());
                continue;
            }
            const textPart = parts[0].trim();
            let display;
            if (!isNewFormat(parts, ctx)) {
                // 旧五元组：正文|NPC|场景|表情|CG
                const npcRaw = normalizeNone(parts[1]);
                const sceneRaw = parts[2];
                const emotionRaw = normalizeNone(parts[3]);
                const cgRaw = normalizeNone(parts[4]);
                const npc = resolveNpc(npcRaw, ctx);
                const scene = resolveScene(sceneRaw, ctx, lastValidDisplay?.scene, i + 1);
                const emotion = normalizeEmotion(emotionRaw, ctx);
                const cg = normalizeCG(cgRaw, ctx);
                const npcOk = npc !== null;
                if (!npcOk && ctx.gameMode === 0) log(`[GalParser] 丢弃非花名册 NPC: "${npcRaw}"`);
                const finalNpc = npcOk ? npc : 'none';
                display = {
                    scene, time: null, cg, legacy: true,
                    cast: finalNpc !== 'none' ? [{ npc: finalNpc, emotion }] : [],
                    npc: finalNpc, emotion
                };
            } else {
                const time = parseTime(parts[2]) || null;
                // 新格式：正文|场景|HH:MM|NPC:表情;NPC:表情|NSFW
                const sceneRaw = parts[1];
                const cgRaw = normalizeNone(parts[4]);
                const scene = resolveScene(sceneRaw, ctx, lastValidDisplay?.scene, i + 1);
                const cg = normalizeCG(cgRaw, ctx);
                const dropped = [];
                const cast = parseCast(parts[3], ctx, dropped);
                if (dropped.length) log(`[GalParser] 丢弃不合法 NPC: ${dropped.map(d => `"${d}"`).join(', ')}`);
                const focus = cast[0];
                display = {
                    scene, time, cg, legacy: false, cast,
                    npc: focus ? focus.npc : 'none',
                    emotion: focus ? focus.emotion : 'none'
                };
            }
            // 只继承时间和地点，不从前一帧复制角色、表情或 CG。
            display.time ||= lastValidDisplay?.time || ctx.fallbackTime || null;
            let mergedText = textPart;
            if (currentTextBlock.length > 0) {
                mergedText = currentTextBlock.join('\n\n') + (textPart ? '\n\n' + textPart : '');
                currentTextBlock = [];
            }
            result.push(makeFrame(mergedText, display));
            lastValidDisplay = display;
        }

        // 末尾残留：用上一次有效展示配置兜底，否则全 none
        if (currentTextBlock.length > 0) {
            const tailText = currentTextBlock.join('\n\n');
            const frame = makeFrame(tailText, lastValidDisplay || { scene: 'none', time: null, cast: [], cg: 'none', legacy: true, npc: 'none', emotion: 'none' });
            frame.tail = true;
            result.push(frame);
        }
        return result;
    }

    /** 末帧有效时间 → 逆序前序帧 → null（时间源迁移用，见 game-events.js resolveTurnTime） */
    function lastTime(frames) {
        for (let i = (frames || []).length - 1; i >= 0; i--) {
            if (frames[i] && frames[i].time) return frames[i].time;
        }
        return null;
    }

    return Object.freeze({ parseFrames, lastTime, strictMatchNpc, parseTime });
})();

// 两种模式共用完整 NPC 花名册，不以随行名单限制出场。
function buildGalParseContext(mode) {
    const gameMode = (typeof mode === 'number') ? mode : ((typeof GameMode !== 'undefined' && GameMode === 1) ? 1 : 0);
    const table = (typeof npcs !== 'undefined' && npcs) ? npcs : {};
    const roster = Object.keys(table).map(id => ({ id, name: table[id] && table[id].name })).filter(n => n.name);
    const locations = typeof locationNames === 'undefined' ? {} : locationNames;
    const world = { mode: gameMode, locationNames: locations,
        userLocation: typeof userLocation === 'string' ? userLocation : '',
        mapLocation: typeof mapLocation === 'string' ? mapLocation : '' };
    const resources = typeof galSceneResources !== 'undefined' && galSceneResources;
    const normalizeSectScene = name => gameMode === 0 && resources ? resources.normalizeSectScene(name, locations) : name;
    const sect = name => resources ? resources.isValidSectScene(name, locations) : Object.values(locations).includes(name);
    return {
        gameMode,
        roster,
        defaultScene: resources ? resources.defaultScene(world) : 'none',
        validScene: gameMode === 0 && resources ? sect : null,
        normalizeSectScene,
        knownScene: name => sect(normalizeSectScene(name)) || (typeof slgSceneOptions !== 'undefined' && slgSceneOptions.includes(name)),
        matchNpc: (name) => (typeof matchNPC === 'function') ? matchNPC(name) : name,
        matchScene: (scene) => (typeof matchScene === 'function') ? matchScene(scene) : scene,
        matchEmotion: (emo) => (typeof matchEmotion === 'function') ? matchEmotion(emo) : emo,
        matchCG: (cg) => (typeof matchCG === 'function') ? matchCG(cg) : (((typeof slgCGOptions !== 'undefined') && slgCGOptions.includes(cg)) ? cg : 'none'),
        log: (...args) => console.log(...args)
    };
}

// 将 MAIN_TEXT 解析为 slgModeData（新旧格式、两种 GameMode 通用；支持流式未完文本）
function parseSlgMainText(mainText, mode, fallbackTime) {
    const context = buildGalParseContext(mode);
    // 结算解析不注入默认值，避免把显示用的当前时间误当成本轮 AI 给出的时间。
    context.fallbackTime = GalParser.parseTime(fallbackTime) || null;
    return GalParser.parseFrames(mainText, context);
}
// ==== GAL_PARSER_END ====

// ==== GAL_PRESENTATION_BEGIN ====
// GAL 演出控制器：渲染 .slg-layer-container（场景/立绘/CG）+ .slg-interaction-mask，并管理 GameMode 0 的进出状态机。
// - GameMode 1：gotoSlg 按同一换帧判定与翻页队列更新图层，保留原有遮罩与业务副作用，不走进出状态机。
// - GameMode 0：enter/goto/exit/onCommit 按 SKILL G0-G13；演出层是业务层（.scene / #sect-3d-root）之上的纯覆盖，
//   不读业务状态、不触发 enamor、不写 __lastValid*，唯一副作用是 body.gal-presenting 与 GameSceneBridge.setBusy('gal')。
// 块内只引用参数、document/window 与 typeof 守卫过的全局，保证可在最小沙箱加载。
const galPresentation = (() => {
    const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    function cnNumber(n) {
        n = Math.max(1, Math.floor(Number(n) || 1));
        if (n < 10) return CN[n];
        if (n < 20) return '十' + (n % 10 ? CN[n % 10] : '');
        if (n < 100) return CN[Math.floor(n / 10)] + '十' + (n % 10 ? CN[n % 10] : '');
        return String(n);
    }
    const has = v => typeof v !== 'undefined' && v !== null;
    const doc = () => (typeof document !== 'undefined') ? document : null;
    const bridge = () => (typeof window !== 'undefined' && window.GameSceneBridge) ? window.GameSceneBridge : null;
    // 演出素材风格（场景图 + 立绘 + 像素形体）：与「启用3D场景」解耦的独立设置，演出与横屏阅卷共用。
    // 设置模块缺失（沙箱/旧入口）时回落 normal，不再跟随 3D 是否启用或可见。
    function skinFor(mode) {
        if (typeof galPortraitStyle !== 'undefined' && galPortraitStyle) return galPortraitStyle.resolve(mode);
        return 'normal';
    }
    const frames = () => (typeof slgModeData !== 'undefined' && Array.isArray(slgModeData)) ? slgModeData : [];
    function frameForDisplay(i) {
        return (typeof portraitFrameForPage === 'function' && portraitFrameForPage(i)) || frames()[i];
    }
    const viewportEl = () => { const d = doc(); return d ? d.getElementById('main-viewport') : null; };
    const assetUrl = p => (typeof _assetUrl === 'function') ? _assetUrl(p) : p;

    let state = 'idle';
    let gen = 0;
    let index = 0;
    let enteredCommitId = null;
    // 双人站位记忆（最近一次双人帧的左→右 NPC 序）：相邻双人帧还是同两人（仅主次互换）时沿用旧站位，
    // 避免 AB/BA 左右来回对调；渲染任一双人帧即刷新；enter/exit 清空，GM1 直接 renderLayers 时靠集合比对自校正
    let lastPairOrder = null;
    let displayedFrame = null; // 原游标不变时，合页重排/CG 开关也可能要求重绘。
    let pendingGoto = 0;
    let chain = Promise.resolve();
    let slgSession = null; // GM1 当前已显示帧与排队换帧的所有权；新文本/清层/reset 后旧任务失效
    const layerStates = new WeakMap();
    let gm0Visual = null;

    function settleLayers(layer) { if (layer) galPortraitEffects.settle(layer); }
    function pauseLayers(layer, paused) { if (layer) galPortraitEffects.pause(layer, paused); }
    function disposeLayers(layer) {
        if (!layer) return;
        galPortraitEffects.dispose(layer);
        const owned = layerStates.get(layer);
        if (owned?.mask) owned.mask.remove();
        layerStates.delete(layer);
    }

    // 只清直系子层：横屏阅卷把同一套图层挂在 #main-viewport 内更深一层的自有舞台上，
    // 原演出清层不得穿透进去（反之阅卷清自己的舞台也不碰视窗直系层）。
    function removeLayers(viewport) {
        if (!viewport) return;
        Array.from(viewport.children || []).forEach(el => {
            if (el.classList?.contains('slg-layer-container')) { disposeLayers(el); el.remove(); }
            else if (el.classList?.contains('slg-interaction-mask')) el.remove();
        });
    }
    function clearLayers(viewport) {
        if (slgSession && slgSession.viewport === viewport) slgSession = null;
        removeLayers(viewport);
    }

    // 舞台世界上下文：素材规则（场景图/立绘/CG/地点匾、昼夜、季节、像素皮肤）全部收口在 galSceneResources，
    // 这里只负责把"从哪取世界状态"说清楚——原演出从实时全局取（像素皮肤取自独立的演出立绘风格设置），
    // 横屏阅卷传入冻结的 presentationPlan.world（阅卷中执行行动后画面不随当前地点漂移）。
    function liveContext(mode, frame) {
        const list = frames();
        return {
            mode,
            userLocation: typeof userLocation === 'string' ? userLocation : '',
            skin: skinFor(mode),
            seasonStatus: (typeof seasonStatus !== 'undefined') ? seasonStatus : '',
            dayNightStatus: (typeof dayNightStatus !== 'undefined') ? dayNightStatus : 'daytime',
            mapLocation: (typeof mapLocation !== 'undefined' && mapLocation) || '',
            cgEnabled: (typeof cgContentEnabled !== 'undefined') && !!cgContentEnabled,
            cgVariant: (typeof randIdx !== 'undefined') ? randIdx : undefined,
            frames: list, frameIndex: Number.isInteger(frame?.portraitFrameIndex) ? frame.portraitFrameIndex : (frame ? list.indexOf(frame) : -1),
        };
    }
    function contextFor(mode, frame, frozen) {
        const base = frozen ? Object.assign({ mode }, frozen) : liveContext(mode, frame);
        return Object.assign(base, {
            assetUrl,
            locationNames: (typeof locationNames !== 'undefined' && locationNames) ? locationNames : {},
            slgSceneOptions: typeof slgSceneOptions !== 'undefined' ? slgSceneOptions : undefined,
            legacySceneOptions: (typeof legacySceneOptions !== 'undefined' && Array.isArray(legacySceneOptions)) ? legacySceneOptions : [],
        });
    }
    // 场景图URL（GM1 无场景帧为 null）：对外签名不变，供 G19 翻页纸判定与单测使用。
    function sceneUrlFor(frame, mode) {
        return galSceneResources.sceneFor(frame || {}, contextFor(mode, frame)).background || null;
    }

    // 帧的立绘成员：优先 cast（≤2），兼容只有 npc/emotion 的旧消费者；过滤掉花名册外的名字。
    // 冻结帧（阅卷）自带 anchor（30/70/50 站位百分比），原演出帧没有。
    function castOf(frame) {
        const nameToId = (typeof npcNameToId !== 'undefined' && npcNameToId) ? npcNameToId : {};
        let list = Array.isArray(frame.cast) && frame.cast.length ? frame.cast : [];
        if (!list.length && frame.npc && frame.npc !== 'none') list = [{ npc: frame.npc, emotion: frame.emotion }];
        return list.filter(c => c && c.npc && c.npc !== 'none' && nameToId[c.npc]).slice(0, 2)
            .map(c => ({ npc: c.npc, id: nameToId[c.npc], emotion: (c.emotion && c.emotion !== 'none') ? c.emotion : '平静',
                anchor: (typeof c.anchor === 'number') ? c.anchor : null }));
    }

    // 候选链去重并剔除已知缺图（missing 由阅卷持有：同一轮内不重复请求已 404 的素材，避免换段闪裂图）
    function candidatesOf(urls, missing) {
        const out = [];
        urls.forEach(u => { if (u && out.indexOf(u) < 0 && !(missing && missing.has(u))) out.push(u); });
        return out;
    }
    // 一个图层一张 img：按候选链逐个尝试；缺图记入 missing；链耗尽时 removeOnFail 决定整层移除（CG 层、阅卷）还是保留（原演出场景/立绘口径）
    function mountImage(layer, urls, alt, missing, removeOnFail, key) {
        const d = doc();
        const img = d.createElement('img');
        let at = 0;
        img.src = urls[0];
        img.alt = alt;
        if (urls.length > 1 || missing || removeOnFail) {
            img.onerror = function () {
                if (missing) missing.add(urls[at]);
                if (img.isConnected === false) { img.onerror = null; return; }
                if (key === 'scene') console.warn('[GalScene] 背景加载失败', { scene: alt, failed: urls[at], next: urls[at + 1] || null });
                at++;
                if (at < urls.length) img.src = urls[at];
                else { img.onerror = null; if (removeOnFail) layer.remove(); }
            };
        }
        layer.appendChild(img);
        return img;
    }

    /** Create one display root; later pages update its plates and keyed actors in place. */
    function renderLayers(viewport, frame, opts) {
        const d = doc();
        if (!viewport || !frame || !d) return null;
        opts = opts || {};
        const container = d.createElement('div');
        container.className = 'slg-layer-container';
        if (opts.layerClass) container.classList.add(opts.layerClass);
        layerStates.set(container, { viewport, mask: null, onMaskClick: null, plates: new Map() });
        viewport.appendChild(container);
        return updateLayers(container, frame, opts);
    }
    function updateLayers(container, frame, opts) {
        const owned = layerStates.get(container), d = doc();
        if (!owned || !frame || !d) return null;
        opts = opts || {};
        const mode = has(opts.mode) ? opts.mode : ((typeof GameMode !== 'undefined') ? GameMode : 1);
        const ctx = contextFor(mode, frame, opts.context);
        const pixel = ctx.skin === 'pixel';
        const missing = opts.missing || null;
        container.dataset.galMode = String(mode);
        container.classList.toggle('gal-pixel', pixel);
        if (opts.layerClass) container.classList.add(opts.layerClass);
        // Mask ownership stays with this display root, outside the actor diff.
        if (opts.mask && !owned.mask) {
            owned.mask = d.createElement('div');
            owned.mask.className = 'slg-interaction-mask';
            owned.viewport.appendChild(owned.mask);
        } else if (!opts.mask && owned.mask) {
            owned.mask.remove(); owned.mask = null; owned.onMaskClick = null;
        }
        if (owned.mask && owned.onMaskClick !== opts.onMaskClick) {
            if (owned.onMaskClick) owned.mask.removeEventListener('click', owned.onMaskClick);
            owned.onMaskClick = opts.onMaskClick || null;
            if (owned.onMaskClick) owned.mask.addEventListener('click', owned.onMaskClick);
        }
        function plate(key, className, urls, alt, removeOnFail) {
            const before = owned.plates.get(key);
            const signature = JSON.stringify([urls, alt, removeOnFail]);
            if (before?.signature === signature && before.layer.parentNode === container) return before.layer;
            if (before) before.layer.remove();
            owned.plates.delete(key);
            if (!urls.length) return null;
            const layer = d.createElement('div'); layer.className = className;
            mountImage(layer, urls, alt, missing, removeOnFail, key);
            owned.plates.set(key, { signature, layer });
            container.appendChild(layer);
            return layer;
        }
        const scene = galSceneResources.sceneFor(frame, ctx);
        const sceneUrl = scene.background || null;
        const sceneUrls = candidatesOf(galSceneResources.sceneCandidates(frame, ctx), missing);
        if (opts.recordLastValid && sceneUrl) { try { window.__lastValidSceneUrl = sceneUrl; } catch (e) {} }
        plate('scene', 'slg-layer slg-scene-layer', sceneUrls, `${frame.scene || 'none'}`, true);

        // 2) NPC 表情图层：1 人居中；2 人 .slg-cast-left / .slg-cast-right。
        //    竖屏合页使用按页重算的左右序；冻结帧使用 anchor；其他原帧沿用站位记忆。
        //    焦点/CG 始终认 cast[0]，视觉左右独立于焦点。
        const members = castOf(frame);
        let displayMembers = members;
        const anchored = members.length > 0 && members.every(m => m.anchor !== null);
        const portraitOrder = frame.portraitCastOrder;
        const hasPortraitOrder = Array.isArray(portraitOrder) && portraitOrder.length === members.length &&
            members.every(m => portraitOrder.includes(m.npc));
        if (hasPortraitOrder) {
            displayMembers = portraitOrder.map(npc => members.find(m => m.npc === npc));
        } else if (anchored) {
            displayMembers = members.slice().sort((a, b) => a.anchor - b.anchor);
        } else if (members.length === 2) {
            const samePair = lastPairOrder && members.every(m => lastPairOrder.indexOf(m.npc) >= 0);
            if (samePair) displayMembers = lastPairOrder.map(name => members.find(m => m.npc === name));
            lastPairOrder = displayMembers.map(m => m.npc);
        }
        const specs = displayMembers.map((m, i) => {
            const special = /^特殊CG\d+$/.test(m.emotion);
            const className = ['slg-layer', 'slg-emotion-layer', members.length === 2 ? (i === 0 ? 'slg-cast-left' : 'slg-cast-right') : '', special ? 'slg-emotion-special-cg' : ''].filter(Boolean).join(' ');
            if (opts.allowEnamor && m.emotion === '发情' && typeof enamor !== 'undefined' && enamor === 0) enamor = 1;
            const base = (opts.portraitFallback && typeof npcPortraits !== 'undefined' && npcPortraits && npcPortraits[m.id]) ? npcPortraits[m.id] : null;
            const urls = galSceneResources.portraitCandidates(m, { skin: ctx.skin, assetUrl, basePortrait: base });
            if (m === members[0] && opts.recordLastValid) { try { window.__lastValidNpcEmotionUrl = urls[0]; } catch (e) {} }
            return { id: m.id, npc: m.npc, emotion: m.emotion, special, className,
                skin: ctx.skin, portraitUrl: urls[0],
                left: anchored && !hasPortraitOrder ? m.anchor + '%' : '',
                urls: candidatesOf(urls, missing), alt: `${m.npc}-${m.emotion}`, removeOnFail: !!missing };
        });
        const cg = galSceneResources.cgFor(frame, members, ctx);
        const cgShown = !!(cg && !(missing && missing.has(cg.url)));
        galPortraitEffects.update(container, specs, { missing, pixel,
            hidden: cgShown || specs.some(a => a.special),
            sceneKey: JSON.stringify([sceneUrl, cgShown ? cg.key : null, specs.filter(a => a.special).map(a => [a.id, a.emotion])]),
            presentation: opts.presentation || { sourceKey: ctx.frames, frameKey: ctx.frameIndex, positionKey: ctx.frameIndex, reason: 'refresh' }
        });

        // 2.5) 场景标签：右上角地点名匾额（复用 .scene-title 类，古风/扁平主题样式自动生效）+ 其下小字时间（该帧无时间则不渲染）。
        //      与立绘同 z:2、DOM 在其后（压立绘）；CG 层 z:3 在其上——有 CG 的帧标签被盖住。阅卷自带章头，传 sceneTag:false。
        const labelText = opts.sceneTag === false ? '' : scene.sceneLabel;
        const labelKey = JSON.stringify([labelText, frame.time]);
        if (owned.labelKey !== labelKey) {
            owned.tag?.remove(); owned.tag = null; owned.labelKey = labelKey;
            if (labelText) {
                const tag = d.createElement('div'); tag.className = 'slg-scene-tag';
                const nameEl = d.createElement('div'); nameEl.className = 'scene-title'; nameEl.textContent = labelText;
                tag.appendChild(nameEl);
                if (frame.time) {
                    const timeEl = d.createElement('div'); timeEl.className = 'slg-scene-time'; timeEl.textContent = frame.time;
                    tag.appendChild(timeEl);
                }
                owned.tag = tag;
            }
        }
        if (owned.tag) container.appendChild(owned.tag);
        const cgLayer = plate('cg', 'slg-layer slg-cg-layer', cgShown ? [cg.url] : [], cg ? `${cg.npc}-${frame.cg}${cg.variant}` : '', true);
        if (cgLayer) {
            container.appendChild(cgLayer);
            if (opts.recordLastValid) { try { window.__lastValidCgUrl = cg.url; } catch (e) {} }
        }
        return container;
    }

    // ---------- GameMode 0 状态机 ----------
    function isPlaying() { return state === 'playing'; }
    function clamp(i) { const n = frames().length; return Math.max(0, Math.min(Math.floor(Number(i) || 0), Math.max(0, n - 1))); }
    function curtainDetail(frame) {
        return [frame && frame.time, frame && frame.scene && frame.scene !== 'none' ? frame.scene : ''].filter(Boolean).join(' · ');
    }
    function playCurtain(cover, label, detail) {
        const b = bridge();
        if (!b || typeof b.playCurtain !== 'function') { galLog('curtain skipped: no bridge', { cover }); return Promise.resolve({ covered: false }); }
        try { return Promise.resolve(b.playCurtain(cover, label, detail, '话本')); } catch (e) { galLog('curtain threw', e); return Promise.resolve({ covered: false }); }
    }
    function curtainCovered(result) {
        const b = bridge();
        return !!(result?.covered && b?.isCurtainCovered?.(result.ownerToken));
    }
    // 演出诊断日志（统一前缀，便于在控制台按 [GAL] 过滤）
    function galLog(msg, extra) {
        try { console.log('[GAL] ' + msg, extra !== undefined ? extra : ''); } catch (e) {}
    }
    function setPresenting(on) {
        const d = doc();
        try { if (d && d.body) d.body.classList[on ? 'add' : 'remove']('gal-presenting'); } catch (e) {}
        if (!on) { try { if (d && d.body) d.body.classList.remove('gal-over-3d-turn'); } catch (e) {} }
        const b = bridge();
        if (b && typeof b.setBusy === 'function') { try { b.setBusy('gal', on); } catch (e) {} }
    }
    // 纸归 3D 换房所有时（与 G9 跳过演出 curtain 同一判定），把演出层/mask 抬到 3D 翻页纸(z:60)之上，
    // 使 paint 立即可见、mask 可点退出；纸归演出自己时不抬，正常翻页动画的 z 序与逐帧时序不受影响。
    function syncOver3dTurn() {
        const d = doc();
        if (!d || !d.body) return;
        const b = bridge();
        const over = state === 'playing' && !!(b && typeof b.hasPendingApply === 'function' && b.hasPendingApply());
        try { d.body.classList[over ? 'add' : 'remove']('gal-over-3d-turn'); } catch (e) {}
    }
    // 把第 i 帧画到 viewport（恒带 mask，mask 点击 = 退出）
    const onGm0MaskClick = () => { exit({ reason: 'stage-click', curtain: true }); };
    function paint(i, presentation) {
        const list = frames(), vp = viewportEl();
        if (!vp || !list.length) return false;
        if (!gm0Visual || gm0Visual.list !== list) {
            clearLayers(vp);
            gm0Visual = { list };
        }
        index = clamp(i);
        displayedFrame = frameForDisplay(index);
        const options = {
            mask: true, allowEnamor: false, recordLastValid: false, mode: 0, portraitFallback: true,
            onMaskClick: onGm0MaskClick,
            presentation: Object.assign({ sourceKey: list, frameKey: displayedFrame.portraitFrameIndex ?? index,
                positionKey: index, reason: 'refresh' }, presentation)
        };
        const layer = vp.querySelector('.slg-layer-container');
        if (layer && layerStates.has(layer)) updateLayers(layer, displayedFrame, options);
        else renderLayers(vp, displayedFrame, options);
        syncOver3dTurn();
        return true;
    }
    // 设置里换演出立绘风格后原地重画当前帧：不退出演出、不播翻页纸，新素材立即生效。
    function refreshSkin() {
        if (state !== 'playing') return false;
        return paint(index, { reason: 'refresh' });
    }

    /** enter({ source, pageIndex, curtain }) → Promise<boolean>；已在演出中则等价 goto。 */
    function enter(opts) {
        if (typeof presentationAdapter !== 'undefined' && presentationAdapter.blocksOriginal()) return Promise.resolve(false);
        opts = opts || {};
        const list = frames();
        if (!list.length) { galLog('enter ignored: no frames', { source: opts.source }); return Promise.resolve(false); }
        const target = clamp(has(opts.pageIndex) ? opts.pageIndex : 0);
        if (state === 'playing') { galLog('enter → goto (already playing)', { source: opts.source, target }); return Promise.resolve(goto(target)); }
        state = 'playing';
        lastPairOrder = null; // 新演出会话首帧按自身 cast 序站位
        index = target;
        const myGen = ++gen;
        setPresenting(true);
        syncOver3dTurn();
        const frame = frameForDisplay(target);
        const curtain = !!opts.curtain;
        const b = bridge();
        galLog('enter', { source: opts.source, target, frames: list.length, curtain, bridgeTurn: !!(b && typeof b.hasPendingApply === 'function' && b.hasPendingApply()) });
        const run = async () => {
            const coverResult = curtain ? await playCurtain(true, `第${cnNumber(target + 1)}回`, curtainDetail(frame)) : null;
            if (gen !== myGen) {
                // 封面期间被 exit/reset 抢先：纸已盖上就必须揭开，否则纸页会永久盖在视窗上
                if (curtain) await playCurtain(false);
                galLog('enter aborted by newer op', { target });
                return false;
            }
            paint(index, { reason: 'enter', covered: curtainCovered(coverResult) });
            if (curtain) await playCurtain(false);
            return gen === myGen;
        };
        chain = chain.then(run, run);
        return chain;
    }
    // —— 演出内翻页播纸判定（G19）——
    // CG 身份键：色图层的实际内容 = f(cgContentEnabled, frame.cg, 焦点 NPC)，任一缺失即无 CG（null）。
    // randIdx 随机变体不计入——同一标记换页不算 CG 变化；焦点换人即使标记相同也是另一张图。
    function cgKeyOf(frame) {
        const enabled = (typeof cgContentEnabled !== 'undefined') && cgContentEnabled;
        if (!enabled || !frame || !frame.cg || frame.cg === 'none') return null;
        const members = castOf(frame);
        const focus = members.find(m => m.id === frame.cgOwnerId) || members[0];
        return focus ? focus.npc + ':' + frame.cg : null;
    }
    // 场景图键：按实际显示的场景图 URL 比较（与 renderLayers 同源）——GM0 非门派场景统一回退天山派图，
    // 场景名不同但图相同不算变化；GM1 scene=none 无场景图记为 null。
    function sceneKeyOf(frame, mode) {
        if (!frame) return null;
        try { return sceneUrlFor(frame, mode) || null; } catch (e) { return null; }
    }
    // 场景/CG 改变仍播纸；同场景换人交给角色进退场，特殊整幅图也作为画面边界。
    function needsGotoCurtain(fromFrame, toFrame, mode) {
        if (sceneKeyOf(fromFrame, mode) !== sceneKeyOf(toFrame, mode)) return true;
        if (cgKeyOf(fromFrame) !== cgKeyOf(toFrame)) return true;
        const specialKey = frame => castOf(frame || {}).filter(m => /^特殊CG\d+$/.test(m.emotion)).map(m => m.id + ':' + m.emotion).join('|');
        return specialKey(fromFrame) !== specialKey(toFrame);
    }
    /**
     * GM1 段落切换：首帧同步显示；后续复用 GM0 的 G19 判定、话本封面与同一条翻页队列。
     * 盖纸前保留旧图，盖好后再换图；连续点击按顺序执行，同目标重复刷新在执行时合并。
     * 新文本/reset/外部清层/切模式/展开阅读后，旧任务不得重新挂回图层，但已盖的纸仍须揭开。
     */
    function gotoSlg(i, opts) {
        if (typeof presentationAdapter !== 'undefined' && presentationAdapter.blocksOriginal()) return false;
        const list = frames(), vp = viewportEl();
        if (!vp || !list.length) return false;
        opts = opts || {};
        const target = clamp(i);
        const targetFrame = frameForDisplay(target);
        function paintSlg(session, reason = 'refresh', covered = false) {
            session.index = target;
            session.frame = targetFrame;
            const options = Object.assign({}, opts, { presentation: { sourceKey: list,
                positionKey: target, frameKey: targetFrame.portraitFrameIndex ?? target,
                reason, covered } });
            if (session.layer && layerStates.has(session.layer)) updateLayers(session.layer, session.frame, options);
            else session.layer = renderLayers(vp, session.frame, options);
            try { window.__lastValidSlgIndex = target; } catch (e) {}
        }
        if (!slgSession || slgSession.viewport !== vp || slgSession.list !== list ||
            vp.querySelector('.slg-layer-container') !== slgSession.layer) {
            clearLayers(vp);
            slgSession = { viewport: vp, list, index: target, layer: null, pending: 0 };
            paintSlg(slgSession, 'restore');
            return true;
        }
        const session = slgSession;
        if (target === session.index && !session.pending) { paintSlg(session); return true; }
        const valid = () => slgSession === session && frames() === list && frameForDisplay(target) === targetFrame &&
            (typeof GameMode === 'undefined' || GameMode === 1) &&
            !(typeof isStoryExpanded !== 'undefined' && isStoryExpanded) &&
            vp.querySelector('.slg-layer-container') === session.layer;
        session.pending++;
        const run = async () => {
            try {
                if (!valid()) return false;
                // 同页只合并翻页动画，仍重绘以应用揭纸期间变更的 CG 等显示设置。
                if (target === session.index) { paintSlg(session); return true; }
                const frame = frameForDisplay(target);
                const curtain = needsGotoCurtain(session.frame, frame, has(opts.mode) ? opts.mode : 1);
                const reason = target === session.index + 1 ? 'advance' : 'seek';
                const coverResult = curtain ? await playCurtain(true, `第${cnNumber(target + 1)}回`, curtainDetail(frame)) : null;
                if (!valid()) {
                    if (curtain) await playCurtain(false);
                    return false;
                }
                paintSlg(session, reason, curtainCovered(coverResult));
                if (curtain) await playCurtain(false);
                return valid();
            } finally {
                session.pending--;
            }
        };
        chain = chain.then(run, run);
        return chain;
    }
    /**
     * 演出中翻页（G19）：所有换帧经 chain 串行，严格保持点击序（前一次播纸未走完时后一次排队）；
     * 场景图变化、CG 身份变化或无 CG 下阵容变化播翻页纸（封面文案同 enter：第n回），否则只换图层。
     * 合并/幕布判定推迟到串行执行时刻：doGoToPage 一次翻页会同帧连发 enter+goto 两个换帧，
     * 调用时刻 index 还是旧值判不出来；执行时目标已被前序 run 画过则直接合并跳过（幕布不连播）。
     * 同页幂等（同步 true）；非 playing 同步 false；其余返回 Promise<boolean>。
     */
    function goto(i) {
        if (typeof presentationAdapter !== 'undefined' && presentationAdapter.blocksOriginal()) return false;
        if (state !== 'playing') return false;
        const list = frames();
        const target = clamp(i);
        const vp = viewportEl();
        if (!pendingGoto && target === index && displayedFrame === frameForDisplay(target) && vp && vp.querySelector('.slg-layer-container')) return paint(target, { reason: 'refresh' });
        const myGen = gen; // 不递增：不抢占进行中的 enter；exit/reset/新 enter 会 ++gen 使本次翻页让位
        galLog('goto', { from: index, target });
        const run = async () => {
            // 执行时刻再判：目标已被前序 run 画过 → 合并跳过本次（同帧双触发只播一次纸）
            if (gen !== myGen || state !== 'playing') { galLog('goto aborted by newer op', { target }); return false; }
            const frame = frameForDisplay(target);
            if (target === index && displayedFrame === frame && viewportEl()?.querySelector('.slg-layer-container')) {
                galLog('goto merged: already on target', { target });
                return paint(target, { reason: 'refresh' });
            }
            // 比较实际已显示的合页快照；同原游标重排只重绘，不重复播放入场。
            const reason = target === index + 1 ? 'advance' : (target === index ? 'refresh' : 'seek');
            const curtain = target !== index && needsGotoCurtain(displayedFrame || frameForDisplay(index), frame, 0);
            const coverResult = curtain ? await playCurtain(true, `第${cnNumber(target + 1)}回`, curtainDetail(frame)) : null;
            if (gen !== myGen || state !== 'playing') {
                // 封面期间被 exit/reset 抢先：补揭开，避免纸张永久遮蔽视窗（与 enter 同一兜底）
                if (curtain) await playCurtain(false);
                galLog('goto aborted by newer op', { target });
                return false;
            }
            paint(target, { reason, covered: curtainCovered(coverResult) });
            if (curtain) await playCurtain(false);
            return gen === myGen && state === 'playing';
        };
        pendingGoto++;
        chain = chain.then(run, run).finally(() => { pendingGoto--; });
        return chain;
    }
    /** exit({ reason, curtain }) → Promise<boolean>；幂等。curtain:false 时同步清层。 */
    function exit(opts) {
        opts = opts || {};
        if (state !== 'playing') return Promise.resolve(false);
        state = 'idle';
        lastPairOrder = null; // 收卷后站位记忆作废，下次进演出重新按 cast 序
        const myGen = ++gen;
        const b = bridge();
        // G9/G12：3D 正在换房或有待应用的房间切换 → 不播自身翻页纸，由 3D 翻页兼作退场
        const pending3d = !!(b && typeof b.hasPendingApply === 'function' && b.hasPendingApply());
        syncOver3dTurn(); // state 已置 idle → 移除 gal-over-3d-turn，保证 curtain:true 时盖纸能盖住演出层
        const curtain = !!opts.curtain && !pending3d;
        galLog('exit', { reason: opts.reason, curtainRequested: !!opts.curtain, curtain, pending3d });
        if (!curtain) {
            clearLayers(viewportEl());
            setPresenting(false);
            return Promise.resolve(true);
        }
        const run = async () => {
            await playCurtain(true, '收卷', '');
            clearLayers(viewportEl());
            if (gen === myGen) setPresenting(false);
            await playCurtain(false);
            return true;
        };
        chain = chain.then(run, run);
        return chain;
    }
    /** commit 完成后的自动进入判定（G1/G4）：同一 commitId 只进一次。 */
    function onCommit(info) {
        if (typeof presentationAdapter !== 'undefined' && presentationAdapter.blocksOriginal()) return false;
        const id = (info && has(info.commitId)) ? info.commitId : null;
        const mode = (typeof GameMode !== 'undefined') ? GameMode : 1;
        const expanded = (typeof isStoryExpanded !== 'undefined') && !!isStoryExpanded;
        const week = (typeof newWeek !== 'undefined') ? newWeek : 0;
        if (mode !== 0 || expanded || week === 1) { galLog('onCommit: not entering', { mode, expanded, week }); return false; }
        if (!frames().some(f => f && !f.tail)) { galLog('onCommit: no presentable frames'); return false; }
        if (id !== null && id === enteredCommitId) return false;
        enteredCommitId = id;
        enter({ source: 'commit', pageIndex: 0, curtain: true });
        return true;
    }
    /** GameMode 切换 / 存档恢复等硬重置：同步清层、清 commit 记忆。 */
    function reset() {
        slgSession = null;
        exit({ reason: 'reset', curtain: false });
        clearLayers(viewportEl());
        gm0Visual = null;
        enteredCommitId = null;
    }

    return Object.freeze({
        get state() { return state; },
        get index() { return index; },
        enter, goto, gotoSlg, exit, onCommit, reset, isPlaying, refreshSkin,
        renderLayers, updateLayers, settleLayers, pauseLayers, disposeLayers, clearLayers, sceneUrlFor, cgKeyOf, castOf, cnNumber,
        whenSettled: () => chain, // Drain the existing queue before a reading host acquires the shared curtain.
    });
})();
// ==== GAL_PRESENTATION_END ====

// GameMode 1 图层参数：只在非人物/关系页加遮罩（沿用旧 _appendSlgLayers 的判定），允许 enamor 与 __lastValid* 记录。
function _slgLayerOptsGm1() {
    const activeScene = document.querySelector('.scene.active');
    const needsMask = !!(activeScene &&
        activeScene.id !== 'player-stats-scene' &&
        activeScene.id !== 'relationships-scene');
    return { mask: needsMask, allowEnamor: true, recordLastValid: true, mode: 1, portraitFallback: true };
}

// 更新日期显示
function updateDateDisplay() {
    const year = Math.floor((currentWeek - 1) / 48) + 1;
    const remainingWeeks = (currentWeek - 1) % 48;
    const month = Math.floor(remainingWeeks / 4) + 1;
    const week = remainingWeeks % 4 + 1;
    
    document.getElementById('date-display').textContent = `第${year}年第${month}月第${week}周`;
}

// 更新体力显示
function updateMoodDisplay() {
    const container = document.getElementById('mood-display');
    if (!container) return;
    const over = playerMood > 100;
    const base = Math.max(0, Math.min(100, playerMood));
    const overcap = over ? playerMood - 100 : 0;
    const fillWidth = base;
    container.style.setProperty('--energy-opacity', String(0.65 + 0.35 * base / 100));

    container.innerHTML = `
        <span class="mood-text">体力 ${playerMood}</span>
        <div class="mood-bar${over ? ' overcap' : ''}">
            <div class="mood-fill" style="width: ${fillWidth}%;"></div>
        </div>
        ${over ? `<span class="mood-badge">+${overcap}</span>` : ''}
    `;
}

// 更新行动点显示
function updateActionPointsDisplay() {
    document.getElementById('action-points-display').textContent = `行动点: ${actionPoints}`;
    // 不再按行动点禁用场景按钮（与3D场景对齐）：
    // 需要行动点的行动由 performAction 内部检查并弹窗提示"行动点不足"，
    // 不耗行动点的按钮（交易、炼丹、耕种、下山、悬赏等）在0行动点时仍可使用。
}

// 更新所有显示
function updateAllDisplays() {
    updateDateDisplay();
    updateMoodDisplay();
    updateActionPointsDisplay();
    updateStatsDisplay();
    updateSLGReturnButton();  // 确保这个函数被调用
    updateSideQuestStatusBar();  // 支线常驻状态条（无进行中支线时自动隐藏）
    
    // 删除或注释掉这部分
    // if (GameMode === 0) {
    //     const backBtns = document.querySelectorAll('.back-btn.slg-mode-offset');
    //     backBtns.forEach(btn => btn.classList.remove('slg-mode-offset'));
    // }
}

// 更新属性显示
function updateStatsDisplay() {
    const totalTalents = getTotalTalents();
    const totalCombat = getTotalCombatStats();

    // 更新天赋
    document.getElementById('talent-gengu').style.width = Math.min(100, totalTalents.根骨) + '%';
    document.getElementById('talent-gengu-value').textContent = totalTalents.根骨;
    
    document.getElementById('talent-wuxing').style.width = Math.min(100, totalTalents.悟性) + '%';
    document.getElementById('talent-wuxing-value').textContent = totalTalents.悟性;
    
    document.getElementById('talent-xinxing').style.width = Math.min(100, totalTalents.心性) + '%';
    document.getElementById('talent-xinxing-value').textContent = totalTalents.心性;
    
    document.getElementById('talent-meili').style.width = Math.min(100, totalTalents.魅力) + '%';
    document.getElementById('talent-meili-value').textContent = totalTalents.魅力;
    
    // 更新人物数值
    document.getElementById('stat-wuxue-value').textContent = playerStats.武学;
    document.getElementById('stat-xueshi-value').textContent = playerStats.学识;
    document.getElementById('stat-shengwang-value').textContent = playerStats.声望;
    document.getElementById('stat-jinqian-value').textContent = playerStats.金钱;
    
    // 更新战斗数值
    document.getElementById('combat-attack-value').textContent = totalCombat.攻击力;
    document.getElementById('combat-hp-value').textContent = totalCombat.生命值;
    document.getElementById('combat-crit-rate-value').textContent = `${totalCombat.暴击率}%`;
    document.getElementById('combat-crit-damage-value').textContent = `${totalCombat.暴击伤害}%`;
    document.getElementById('combat-block-value').textContent = totalCombat.格挡;
    document.getElementById('combat-armor-pen-value').textContent = totalCombat.穿甲;
    document.getElementById('combat-turnover-value').textContent = Number(totalCombat.回转 || 0).toFixed(2);
    document.getElementById('combat-lifesteal-value').textContent = `${totalCombat.吸血}%`;
    document.getElementById('combat-thorns-value').textContent = `${totalCombat.反伤}%`;
    
    // 更新剩余点数
    const remainingPoints = calculateRemainingPoints();
    document.getElementById('remaining-points-value').textContent = remainingPoints;
    
    // 更新加点按钮状态
    document.getElementById('add-attack-btn').disabled = remainingPoints <= 0;
    document.getElementById('add-hp-btn').disabled = remainingPoints <= 0;
    const extraButtons = [
        'add-crit-rate-btn',
        'add-crit-damage-btn',
        'add-block-btn',
        'add-armor-pen-btn',
        'add-turnover-btn',
        'add-lifesteal-btn',
        'add-thorns-btn'
    ];
    extraButtons.forEach(id => {
        const btn = document.getElementById(id);
        if (btn) {
            btn.disabled = remainingPoints <= 0;
        }
    });
    
    // 更新已学武功列表
    const skillsContainer = document.getElementById('learned-skills');
    skillsContainer.innerHTML = '';
    Object.keys(martialArts).forEach(skill => {
        if (martialArts[skill] === 1) {
            const skillDiv = document.createElement('div');
            skillDiv.className = 'skill-item';
            skillDiv.textContent = '• ' + skill;
            skillsContainer.appendChild(skillDiv);
        }
    });
}

// 更新关系显示
// 显示悬停提示
function showTooltip(event, text) {
    const tooltip = document.getElementById('tooltip');
    const card = event.currentTarget;
    hideTooltip();
    const rect = card.getBoundingClientRect();
    const viewportRect = document.querySelector('.viewport').getBoundingClientRect();
    
    tooltip.innerHTML = `<div class="tooltip-item">${text}</div>`;
    tooltip.classList.add('show');
    
    let left = rect.left - viewportRect.left + rect.width / 2;
    let top = rect.top - viewportRect.top - 10;
    
    tooltip.style.left = left + 'px';
    tooltip.style.top = top + 'px';
    tooltip.style.transform = 'translateX(-50%) translateY(-100%)';
    
    const tooltipRect = tooltip.getBoundingClientRect();
    
    if (tooltipRect.left < viewportRect.left) {
        tooltip.style.transform = 'translateX(0) translateY(-100%)';
        tooltip.style.left = '10px';
    } else if (tooltipRect.right > viewportRect.right) {
        tooltip.style.transform = 'translateX(-100%) translateY(-100%)';
        tooltip.style.left = (viewportRect.width - 10) + 'px';
    }
    
    if (tooltipRect.top < viewportRect.top) {
        tooltip.style.transform = 'translateX(-50%)';
        tooltip.style.top = (rect.bottom - viewportRect.top + 10) + 'px';
    }
}

function hideTooltip() {
    const tooltip = document.getElementById('tooltip');
    if (tooltip) tooltip.classList.remove('show');
}

// 显示"属性查看-角色属性"里 7 项属性（根骨/悟性/心性/魅力/武学/学识/声望）当前数值对应的分档文案
// 取基础值（不含装备加成），与 LLM prompt（040主角属性.txt）看到的数值一致
function showAttrTooltip(event, attrName) {
    let value;
    if (typeof playerTalents !== 'undefined' && playerTalents.hasOwnProperty(attrName)) {
        value = playerTalents[attrName];
    } else if (typeof playerStats !== 'undefined' && playerStats.hasOwnProperty(attrName)) {
        value = playerStats[attrName];
    } else {
        return;
    }
    const text = (typeof getAttributeTierText === 'function') ? getAttributeTierText(attrName, value) : '';
    if (text) showTooltip(event, text);
}

// ==== 展开态历史回看（uiConversation assistant 原文浏览） ====
// 取 uiConversation 中全部 assistant 回合原文（content 非空）
function _getAssistantTurns() {
    try {
        const conv = (typeof storageService !== 'undefined' && storageService && typeof storageService.loadUIConversation === 'function')
            ? storageService.loadUIConversation()
            : ((typeof loadUIConversation === 'function') ? loadUIConversation() : []);
        const turns = (conv || []).filter(m => m && m.role === 'assistant' && typeof m.content === 'string' && m.content.trim());
        // A local weekly report may be live but not appended to the conversation. Keep the newest stored turn browsable.
        if (typeof stageStory !== 'undefined' && stageStory.engaged() && currentStoryText && turns.at(-1)?.content !== currentStoryText) turns.push({content:currentStoryText});
        return turns;
    } catch (e) {
        return [];
    }
}

// 纯文字和流式半行缺少台本结构，保留原文。读取旧档也使用这条规则。
const INLINE_SPEECH_MARKER_RE = /【([A-Z][A-Z0-9_]{0,31})[；;]([^【】；;|<>\x00-\x1f]*)】([ \t]*)$/u;
function inlineSpeechMarker(body) {
    const mark = INLINE_SPEECH_MARKER_RE.exec(body);
    if (!mark || body[mark.index - 1] === '\\') return null;
    const id = mark[1];
    const reserved = ['USER', 'NARRATOR', 'UNKNOWN'].includes(id);
    if (!reserved && !Object.hasOwn(npcs, id)) return null;
    if (!mark[2].trim() && id !== 'NARRATOR') return null;
    return mark;
}

function stripInlineSpeechMarkers(text) {
    if (typeof text !== 'string') return text;
    return text.replace(/[^\r\n]+/g, function (line) {
        const fields = line.split('|');
        if (fields.length !== 5 || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(fields[2].trim())) return line;
        const body = fields[0];
        const mark = inlineSpeechMarker(body);
        if (!mark) return line;
        const spoken = body.slice(0, mark.index);
        // 两个连续的合法末标有歧义，避免提交和回看各删一次。
        if (!spoken.trim() || inlineSpeechMarker(spoken)) return line;
        const dialogue = Object.hasOwn(npcs, mark[1]) && mark[1] !== 'USER'
            ? speechService.projectDialogue(spoken, mark[2].trim(), mark[1])
            : spoken;
        fields[0] = dialogue + mark[3];
        return fields.join('|');
    });
}

// 把一回合 assistant 原文渲染为与当时观看体验一致的分页 HTML（不含事件描述页/图层逻辑）：
// 复刻 updateStoryText 核心：有标记帧按帧分页；否则按自然段保留正文中的竖线。
function _buildHistoryPages(text, record) {
    const rawInput = text;
    text = stripInlineSpeechMarkers(text);
    const rawSource = _resolveStoryRawSource(text, rawInput !== text ? rawInput : null, record);
    const md = window.markdownit({
        html: true,
        breaks: true,
        linkify: true,
        typographer: true
    }).disable('strikethrough');
    const parsed = parseSlgMainText(text);
    const hasFrames = Array.isArray(parsed) && parsed.some(f => !f.tail);
    if (GameMode === 1) {
        if (parsed && parsed.length > 0) {
            const speakers = _extractStoryFrameSpeakers(text, rawSource, parsed);
            return parsed.map((data, i) => _renderStoryBlockHtml(md.render(data.text || ''), speakers[i], false, i));
        }
        let gm1Text = text.replace(/\n+/g, '\n');
        gm1Text = gm1Text.replace(/(\r\n)+/g, '\n');
        gm1Text = gm1Text.replace(/\r+/g, '\n');
        return [md.render(gm1Text)];
    }
    if (hasFrames) {
        const speakers = _extractStoryFrameSpeakers(text, rawSource, parsed);
        return parsed.map((data, i) => _renderStoryBlockHtml(md.render(data.text || ''), speakers[i], true, i));
    }
    let processedText = text.replace(/\n+/g, '\n');
    processedText = processedText.replace(/(\r\n)+/g, '\n');
    processedText = processedText.replace(/\r+/g, '\n');
    const rawParagraphs = processedText.split('\n').filter(part => part.trim());
    const cleanedParagraphs = rawParagraphs.map(part => part.trim()).filter(Boolean);
    if (cleanedParagraphs.length > 0) {
        const speakers = _extractStoryFrameSpeakers(text, rawSource, cleanedParagraphs);
        return cleanedParagraphs.map((p, i) => _renderStoryBlockHtml(md.render(p), speakers[i], true, i));
    }
    const stripped = processedText.trim();
    return [md.render(stripped)];
}

let currentStoryRawSource = null;

function _escapeStoryHtml(str) {
    return String(str || '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[ch]));
}

function _storySpeakerLabel(speakerId) {
    if (!speakerId) return '';
    if (typeof presentationSpeakers !== 'undefined' && typeof presentationSpeakers.speakerLabel === 'function') {
        return presentationSpeakers.speakerLabel(speakerId);
    }
    if (speakerId === 'USER') {
        const name = typeof gameData !== 'undefined' && gameData && typeof gameData.playerName === 'string'
            ? gameData.playerName.trim() : '';
        return name || '主角';
    }
    if (typeof npcs !== 'undefined' && npcs && Object.hasOwn(npcs, speakerId)) {
        return npcs[speakerId]?.name || '';
    }
    return '';
}

function _resolveStoryRawSource(cleanText, explicitRawSource, record) {
    if (typeof explicitRawSource === 'string' && explicitRawSource) return explicitRawSource;
    const fromRecord = record?.roundSpeech?.rawSource || record?.speakerSource?.rawSource;
    if (typeof fromRecord === 'string' && fromRecord) return fromRecord;
    const turns = _getAssistantTurns();
    for (let i = turns.length - 1; i >= 0; i--) {
        const item = turns[i];
        if (item && item.content === cleanText) {
            const candidate = item.roundSpeech?.rawSource || item.speakerSource?.rawSource;
            if (typeof candidate === 'string' && candidate) return candidate;
        }
    }
    return null;
}

function _extractStoryFrameSpeakers(cleanText, rawSource, frames) {
    if (!Array.isArray(frames) || !frames.length) return [];
    if (typeof rawSource === 'string' && rawSource && typeof presentationSpeakers !== 'undefined' &&
        typeof presentationSpeakers.speakersForFrames === 'function') {
        return presentationSpeakers.speakersForFrames(cleanText, rawSource, frames);
    }
    return frames.map(() => null);
}

// img/dialogue-faces.webp 每行四格，最后一格是主角。无对应立绘的角色保留名签。
const storyFaceNames = ['呼延显','唐沐梨','姬姒','安慕','施延年','洛潜幽','洞庭君','玄天青',
    '破阵子','神秘杂役','苓雪妃','萧白瑚','钱塘君','雨烛','鹿椿若'];
function _renderStoryBlockHtml(renderedHtml, speakerId, wrapPlain, frameIndex) {
    const label = _storySpeakerLabel(speakerId);
    if (speakerId === 'UNKNOWN' || (speakerId && label)) {
        const roleClass = speakerId === 'USER' ? 'story-dialogue-user' : 'story-dialogue-npc';
        const face = speakerId === 'USER' ? 15 : storyFaceNames.indexOf(label);
        const avatar = face < 0 ? '' : ` style="--face-x:${(face % 4) * 100 / 3}%;--face-y:${Math.floor(face / 4) * 100 / 3}%"`;
        return `<div class="story-paragraph story-dialogue-row ${roleClass}" data-frame="${frameIndex}" data-speaker="${_escapeStoryHtml(speakerId)}">`
            + `<div class="story-dialogue-bubble">`
            + (label ? `<div class="story-dialogue-header"><div class="story-dialogue-speaker${face < 0 ? '' : ' story-face'}"${avatar} title="${_escapeStoryHtml(label)}">${_escapeStoryHtml(label)}</div></div>` : '')
            + `<div class="story-dialogue-body">${renderedHtml}</div>`
            + `</div></div>`;
    }
    return wrapPlain ? `<div class="story-paragraph">${renderedHtml}</div>` : renderedHtml;
}

// 跳回最新回合原文：runTurn 发起 / 收起 / 再展开时调用（幂等）
function resetStoryHistoryToLatest() {
    storyHistoryOffset = 0;
    if (isStoryExpanded) updateStoryDisplay();
}

// 仅刷新展开态页码标签与翻页按钮置灰态：commit 追加 assistant 后调用（renderMainText 早于
// appendUIConversation，标签上的总页数需要补刷）；不做整屏重渲染，避免正文二次淡入
function refreshStoryHistoryPageLabel() {
    if (!isStoryExpanded) return;
    const turns = _getAssistantTurns();
    const input = document.getElementById('story-history-page-input');
    const prevBtn = document.getElementById('story-prev-btn');
    const nextBtn = document.getElementById('story-next-btn');
    if (input && document.activeElement !== input) {
        input.value = turns.length > 0 ? (turns.length - storyHistoryOffset) + '/' + turns.length : '0/0';
    }
    if (prevBtn) prevBtn.disabled = storyHistoryOffset >= turns.length - 1;
    if (nextBtn) nextBtn.disabled = storyHistoryOffset <= 0;
}

// 页码跳转：输入框回合序号（1..n，n=最新）→ 回看偏移；非法输入仅回显当前页码
function jumpToStoryHistoryPage() {
    const input = document.getElementById('story-history-page-input');
    const turns = _getAssistantTurns();
    if (!input || turns.length === 0) { updateStoryDisplay(); return; }
    // parseInt 遇 “/” 自然截断：未编辑直接跳转时取的是当前页，原地不动
    const n = parseInt(input.value, 10);
    if (!isNaN(n)) {
        const clamped = Math.max(1, Math.min(turns.length, n));
        storyHistoryOffset = turns.length - clamped;
    }
    try { input.blur(); } catch (e) {}
    updateStoryDisplay();
}

// 渲染主要故事文本（供 pipeline / 开场白调用）
function renderMainText(text, options) {
    if (!text) return;
    updateStoryText(text, options);
}

// 更新故事文本（支持分页）
function updateStoryText(text, options) {
    const rawInput = text;
    text = stripInlineSpeechMarkers(text);
    const rawSource = _resolveStoryRawSource(text, options?.rawSource || (rawInput !== text ? rawInput : null), null);
    currentStoryRawSource = rawSource || null;
    if (typeof speechService !== 'undefined' && text !== currentStoryText) speechService.stop();
    if (typeof speechPlaybackUI !== 'undefined' && text !== currentStoryText) speechPlaybackUI.invalidate();
    storySpeechPages = [];
    const storyElement = document.getElementById('story-text');
    // 按请求而不是正文字符串区分新回复：相同回复也从头读，流式追加则不抢回页码。
    const turn = options?.turnReading;
    const firstRender = turn && !turn.previous;
    const restore = options?.restoreReading?.source === text ? options?.restoreReading : null;
    if (firstRender) {
        turn.previous = { source: currentStoryText, page: currentPage, expanded: isStoryExpanded,
            scroll: storyElement?.parentElement?.scrollTop || 0 };
    }
    currentStoryText = text;
    storyHistoryOffset = 0;  // 新文本到达：回看偏移归零，展开态始终落在最新回合

    // 保存当前页码和展开状态
    const previousPage = firstRender ? 0 : currentPage;
    const previousExpanded = isStoryExpanded;
    
    // 两种 GameMode 都先解析为演出帧：GameMode 1 页=帧（同现状）；GameMode 0 有标记行时页=帧一一对应，
    // 无任何标记行（如 newWeek 周报）时回退为原自然段分页
    const parsed = parseSlgMainText(text, GameMode, options?.fallbackTime ??
        (typeof currentGameTime === 'string' ? currentGameTime : null));
    const hasFrames = Array.isArray(parsed) && parsed.some(f => !f.tail);
    const md = window.markdownit({
        html: true,
        breaks: true,
        linkify: true,
        typographer: true
    }).disable('strikethrough');
    if (GameMode === 1) {
        if (parsed && parsed.length > 0) {
            slgModeData = parsed;
            const speakers = _extractStoryFrameSpeakers(text, rawSource, slgModeData);
            storyPages = slgModeData.map((data, i) => {
                const segText = data.text || '';
                const speakerId = speakers[i] || null;
                const isDialogue = speakerId === 'UNKNOWN' || !!(speakerId && _storySpeakerLabel(speakerId));
                const html = _renderStoryBlockHtml(md.render(segText), speakerId, false, i);
                storySpeechPages.push({text: segText, html, wrapped: isDialogue, dialogue: isDialogue, speakerId: isDialogue ? speakerId : null, htmlEnabled: true, event: false});
                return html;
            });
        } else {
            // 解析不到有效页时，回退到普通文本渲染，避免显示空白
            slgModeData = [];
            let processedText = text.replace(/\n+/g, '\n');
            processedText = processedText.replace(/(\r\n)+/g, '\n');
            processedText = processedText.replace(/\r+/g, '\n');
            storyPages = [md.render(processedText)];
            storySpeechPages.push({text:processedText, html:storyPages[0], wrapped:false, dialogue:false, speakerId:null, htmlEnabled:true, event:false});
        }
    } else if (hasFrames) {
        slgModeData = parsed;
        const speakers = _extractStoryFrameSpeakers(text, rawSource, slgModeData);
        storyPages = slgModeData.map((data, i) => {
            const segText = data.text || '';
            const speakerId = speakers[i] || null;
            const isDialogue = speakerId === 'UNKNOWN' || !!(speakerId && _storySpeakerLabel(speakerId));
            const html = _renderStoryBlockHtml(md.render(segText), speakerId, true, i);
            storySpeechPages.push({text: segText, html, wrapped: true, dialogue: isDialogue, speakerId: isDialogue ? speakerId : null, htmlEnabled: true, event: false});
            return html;
        });
    } else {
        // 普通模式：无有效标记时保留每段全文。
        slgModeData = [];
        let processedText = text.replace(/\n+/g, '\n');
        processedText = processedText.replace(/(\r\n)+/g, '\n');
        processedText = processedText.replace(/\r+/g, '\n');
        
        const rawParagraphs = processedText.split('\n').filter(part => part.trim());
        const cleanedParagraphs = rawParagraphs.map(part => part.trim()).filter(Boolean);
        
        if (cleanedParagraphs.length > 0) {
            const speakers = _extractStoryFrameSpeakers(text, rawSource, cleanedParagraphs);
            storyPages = cleanedParagraphs.map((p, i) => {
                const rendered = md.render(p);
                const speakerId = speakers[i] || null;
                const isDialogue = speakerId === 'UNKNOWN' || !!(speakerId && _storySpeakerLabel(speakerId));
                const html = _renderStoryBlockHtml(rendered, speakerId, true, i);
                storySpeechPages.push({text: p, html, wrapped: true, dialogue: isDialogue, speakerId: isDialogue ? speakerId : null, htmlEnabled: true, event: false});
                return html;
            });
        } else {
            const stripped = processedText.trim();
            const rendered = md.render(stripped);
            storyPages = [rendered];
            storySpeechPages.push({text:stripped, html:rendered, wrapped:false, dialogue:false, speakerId:null, htmlEnabled:true, event:false});
        }
    }

    // 智能恢复页码：
    // 1. 如果之前是展开状态，保持展开
    if (previousExpanded) {
        isStoryExpanded = true;
        currentPage = 0;  // 展开模式不需要页码
    } 
    // 2. 如果新的页数能容纳之前的页码，保持原页码
    else if (previousPage < storyPages.length) {
        currentPage = previousPage;
        isStoryExpanded = false;
    } 
    // 3. 默认情况
    else {
        currentPage = 0;
        isStoryExpanded = false;
    }
    
    // 在正文后追加“事件描述页”（若存在随机/战斗事件）
    try {
        const activeEvent = (typeof currentBattleEvent !== 'undefined' && currentBattleEvent) 
            ? currentBattleEvent 
            : ((typeof currentRandomEvent !== 'undefined' && currentRandomEvent) ? currentRandomEvent : null);
        if (activeEvent && activeEvent.事件描述) {
            const mdAppend = window.markdownit({ html: true, breaks: true, linkify: true, typographer: true }).disable('strikethrough');
            const eventHtml = mdAppend.render(activeEvent.事件描述);
            storyPages.push(`<div class="story-paragraph">${eventHtml}</div>`);
            storySpeechPages.push({text:activeEvent.事件描述, html:storyPages[storyPages.length - 1], wrapped:true, htmlEnabled:true, event:true});
        }
    } catch (e) {}

    // 覆盖：当 newWeek===1 时，默认展开全文一次（随后保持用户选择）
    try {
        const ls = (typeof getLocalState === 'function') ? getLocalState() : null;
        if (typeof newWeek === 'number' && newWeek === 1 && ls && !ls.defaultExpandApplied) {
            isStoryExpanded = true;
            currentPage = 0;
            ls.defaultExpandApplied = true;
        } else if (typeof newWeek === 'number' && newWeek !== 1 && ls && ls.defaultExpandApplied
                   && typeof isInRenderEnvironment === 'function' && !isInRenderEnvironment()) {
            // 独立模式 + 非新周：重置展开标记，恢复为翻页模式
            ls.defaultExpandApplied = false;
            isStoryExpanded = false;
            currentPage = 0;
        }
    } catch (e) {}

    // 更新显示
    try {
        const viewport = document.getElementById('main-viewport');
        if (GameMode === 1) {
            try { document.body.classList.add('slg-global'); } catch (e) {}
            if (viewport && !viewport.querySelector('.slg-loading-layer')) {
                const loading = document.createElement('div');
                loading.className = 'slg-loading-layer';
                const spinner = document.createElement('div');
                spinner.className = 'slg-loading-spinner';
                const text = document.createElement('div');
                text.className = 'slg-loading-text';
                text.textContent = '场景加载中';
                loading.appendChild(spinner);
                loading.appendChild(text);
                viewport.insertBefore(loading, viewport.firstChild);
            }
            // GameMode 0→1：GAL 演出硬重置（幂等；清 commit 记忆，演出中则同步清层）
            galPresentation.reset();
            // 新文本到达=新场景数据：旧图层（连容器）与交互遮罩一并作废，
            // 由 updateStoryDisplay 按当前模式重建/补建（修复展开状态下 GameMode 0→1 永远"场景加载中"）
            galPresentation.clearLayers(viewport);
        } else {
            try { document.body.classList.remove('slg-global'); } catch (e) {}
            const old = viewport ? viewport.querySelector('.slg-loading-layer') : null;
            if (old) old.remove();
        }
    } catch (e) {}
    if (restore) {
        isStoryExpanded = restore.expanded;
        currentPage = restore.page < storyPages.length ? restore.page : 0;
    }
    updateStoryDisplay();
    if ((firstRender || restore) && storyElement?.parentElement) {
        storyElement.parentElement.scrollTop = restore?.scroll ?? 0;
    }
}

// 修改 updateStoryDisplay 函数
// 竖屏两种视图共用正文分组与显示快照，原帧及阅读游标保持不变。
let portraitSpread = null;
let displayedPortraitSpread = null; // 仅正文提交更新；取帧器提前测量不能吞掉待显示的重排。
let portraitFontEpoch = 0;
function groupPortraitFrames(rows, heightBudget) {
    const pages = [];
    let usedHeight = 0;
    let pageCast = new Set();
    for (const [index, row] of rows.entries()) {
        const previous = rows[index - 1];
        const cast = (row.cast || []).map(actor => actor.npc);
        const combinedCast = new Set([...pageCast, ...cast]);
        // 事件独占；无 CG 时，一页只能容纳两名不同 NPC 的立绘。
        const startsPage = !previous || row.event || previous.event ||
            row.scene !== previous.scene || row.cg !== previous.cg ||
            (!row.cg && combinedCast.size > 2) || usedHeight + row.height > heightBudget;
        if (startsPage) {
            pages.push({ first: index, last: index });
            usedHeight = row.height;
            pageCast = new Set(cast);
        } else {
            pages[pages.length - 1].last = index;
            usedHeight += row.height;
            pageCast = combinedCast;
        }
    }
    return pages;
}

// 只生成显示快照：表情逐人取末次，昼夜沿用末帧时间与其原始位置的回溯规则。
function buildPortraitPresentations(rows, pages) {
    let previousPair = null;
    return pages.map(page => {
        const span = rows.slice(page.first, page.last + 1);
        const last = span[span.length - 1];
        if (!last?.frame) {
            previousPair = null;
            return null; // 附加事件页仍由演出控制器回退到最后原帧。
        }
        const latest = new Map();
        for (const row of span) {
            for (const actor of row.cast || []) latest.set(actor.npc, actor);
        }
        // 末帧单人/无人时，从最近的出场记录补齐本页另一人。
        const order = [];
        const candidates = last.cg ? [last] : span.slice().reverse();
        for (const row of candidates) {
            for (const actor of row.cast || []) {
                if (!order.includes(actor.npc)) order.push(actor.npc);
            }
        }
        const samePair = order.length === 2 && previousPair?.length === 2 &&
            order.every(npc => previousPair.includes(npc));
        const visualOrder = samePair ? previousPair : order;
        const cast = order.map(npc => ({ ...latest.get(npc), anchor: null }));
        previousPair = order.length === 2 ? visualOrder.slice() : null;
        return {
            ...last.frame,
            cg: last.cg ? last.frame.cg : 'none',
            cast,
            portraitCastOrder: visualOrder.slice(),
            npc: cast[0]?.npc || 'none',
            emotion: cast[0]?.emotion || 'none',
            portraitFrameIndex: page.last,
        };
    });
}

function portraitFrameForPage(pageIndex) {
    const element = document.getElementById('story-text');
    if (!element?.parentElement) return null;
    const pages = layoutPortraitSpread(element, element.parentElement);
    if (!pages) return null;
    const at = pages.findIndex(page => page.first <= pageIndex && page.last >= pageIndex);
    return portraitSpread.views[at] || null;
}

// 仅使用当前正文中实际绑定的帧号；同一批录音逐句就绪不改变布局。
let portraitVoicePages = null;
function syncPortraitVoiceFrames(frames) {
    const key = Array.from(frames).join(',');
    if (portraitVoicePages?.source === storyPages && portraitVoicePages.key === key) return;
    portraitVoicePages = { source:storyPages, frames, key };
    window.dispatchEvent(new Event('portrait-voice-layout'));
}
function createPortraitVoiceSlot() {
    const slot = document.createElement('span');
    slot.className = 'speech-bubble-slot';
    slot.setAttribute('aria-hidden', 'true');
    return slot;
}

function layoutPortraitSpread(element, wrapper) {
    if (isStoryExpanded || !document.body.classList.contains('layout-portrait')) return null;
    if (storyPages.length < 2 || storySpeechPages.length !== storyPages.length || !slgModeData.length) return null;

    const style = getComputedStyle(element);
    const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    // 操作栏在滚动区之外。页点的位置由样式预留，只扣纸面的实际内边距。
    const paper = getComputedStyle(wrapper);
    const height = wrapper.clientHeight - parseFloat(paper.paddingTop) - parseFloat(paper.paddingBottom);
    if (!(width > 0 && height > 0)) return null;
    const uiStyleClass = Array.from(document.body.classList).find(c => c.startsWith('ui-style-')) || '';
    const voice = portraitVoicePages?.source === storyPages ? portraitVoicePages : null;
    const voiceKey = voice?.key || '';
    const geometry = [GameMode, cgContentEnabled, portraitFontEpoch, uiStyleClass, _storySpeakerLabel('USER'),
        width, height, style.fontFamily, style.fontSize,
        style.lineHeight, style.letterSpacing, style.fontWeight, style.textIndent].join('|');
    if (portraitSpread?.source === storyPages && portraitSpread.frames === slgModeData &&
        portraitSpread.speech === storySpeechPages && portraitSpread.geometry === geometry &&
        portraitSpread.voiceKey === voiceKey) return portraitSpread.pages;

    // 只测纯文本，避免分页时加载图片或注册游戏控件。
    const probe = document.createElement('div');
    Object.assign(probe.style, {
        position: 'absolute',
        visibility: 'hidden',
        pointerEvents: 'none',
        display: 'flow-root',
        width: width + 'px',
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        textIndent: style.textIndent,
        fontWeight: style.fontWeight,
    });
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.6;
    // 按玩家当前字号尽量排满一页，末尾留半行呼吸空间，不强制固定行数。
    const heightBudget = height - line / 2;
    const rows = [];
    wrapper.append(probe);
    try {
        for (const [index, entry] of storySpeechPages.entries()) {
            const frame = slgModeData[index];
            const plainText = entry.text.replace(/<br\s*\/?\s*>/gi, '\n');
            // 与正文共用气泡和名签（含印章、头像），只注入已转义的文本。
            if (entry.dialogue && entry.speakerId) {
                const body = _escapeStoryHtml(plainText).replace(/\n/g, '<br>');
                probe.innerHTML = _renderStoryBlockHtml(`<p>${body}</p>`, entry.speakerId, true, index);
                if (voice?.frames.has(index)) {
                    probe.querySelector('.story-dialogue-header')?.appendChild(createPortraitVoiceSlot());
                }
            } else {
                probe.textContent = plainText;
            }
            rows.push({
                height: probe.getBoundingClientRect().height,
                event: entry.event,
                scene: frame?.scene,
                cg: galPresentation.cgKeyOf(frame),
                cast: frame ? galPresentation.castOf(frame) : [],
                frame,
            });
        }
    } finally {
        probe.remove();
    }
    const pages = groupPortraitFrames(rows, heightBudget);
    // 重测若未改变分组，不替换已挂载的播放控件或打断手动播放。
    if (displayedPortraitSpread?.geometry === geometry && displayedPortraitSpread.source === storyPages &&
        displayedPortraitSpread.frames === slgModeData &&
        displayedPortraitSpread.speech === storySpeechPages && displayedPortraitSpread.pages.length === pages.length &&
        pages.every((page, i) => page.last === displayedPortraitSpread.pages[i].last)) {
        displayedPortraitSpread.voiceKey = voiceKey;
        portraitSpread = displayedPortraitSpread;
        return portraitSpread.pages;
    }
    portraitSpread = {
        source: storyPages, frames: slgModeData, speech: storySpeechPages, geometry, voiceKey, pages,
        views: buildPortraitPresentations(rows, pages),
    };
    return pages;
}

// 旋屏、窗口和字号变化后，正文与合页演出一并重算；几何未变时不触发重绘。
function observePortraitLayout() {
    const element = document.getElementById('story-text');
    const wrapper = element?.parentElement;
    if (!wrapper || typeof requestAnimationFrame !== 'function') return;
    let pending = false;
    const schedule = () => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => {
            pending = false;
            if (isStoryExpanded || !document.body.classList.contains('layout-portrait')) return;
            if (typeof presentationAdapter !== 'undefined' && presentationAdapter.blocksOriginal()) return;
            if (layoutPortraitSpread(element, wrapper) && portraitSpread !== displayedPortraitSpread) updateStoryDisplay();
        });
    };
    window.addEventListener('resize', schedule);
    window.addEventListener('portrait-voice-layout', schedule);
    if (typeof ResizeObserver === 'function') {
        const observer = new ResizeObserver(schedule);
        observer.observe(wrapper);
        observer.observe(element);
    }
    if (typeof MutationObserver === 'function') {
        const observer = new MutationObserver(schedule);
        observer.observe(element, { attributes: true, attributeFilter: ['style', 'class'] });
        observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    if (document.fonts?.addEventListener) document.fonts.addEventListener('loadingdone', () => {
        portraitFontEpoch++; // font-display:swap 可只改变字形宽度，计算样式和容器尺寸不变。
        schedule();
    });
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observePortraitLayout, { once: true });
    else observePortraitLayout();
}

function updateStoryDisplay() {
    if (typeof stageStory !== 'undefined' && stageStory.beforeDisplay()) return;
    const storyElement = document.getElementById('story-text');
    const pageIndicator = document.getElementById('page-indicator');
    const prevBtn = document.getElementById('story-prev-btn');
    const nextBtn = document.getElementById('story-next-btn');
    const expandBtn = document.getElementById('story-expand-btn');
    const viewport = document.getElementById('main-viewport');
    // 正文翻页点击区挂在整块故事滚动区上（横屏下文本区较高，正文只占顶部一截，光点正文下半区会点不到）
    const storyWrapper = storyElement ? storyElement.parentElement : null;
    
    // GameMode 0 演出中：图层由 galPresentation 维护，这里不清、只同步页码；goto 内部按 G19 判定是否播翻页纸
    const stageReading = typeof stageStory !== 'undefined' && stageStory.reading();
    const readingLease = typeof presentationAdapter !== 'undefined' && presentationAdapter.blocksOriginal();
    const spreads = layoutPortraitSpread(storyElement, storyWrapper);
    displayedPortraitSpread = spreads ? portraitSpread : null;
    const pageIndex = spreads ? spreads.findIndex(p => p.first <= currentPage && p.last >= currentPage) : currentPage;
    const spread = spreads?.[pageIndex];
    const pageCount = spreads?.length ?? storyPages.length;
    const galPlaying = GameMode === 0 && galPresentation.isPlaying();
    if (!readingLease && galPlaying) {
        galPresentation.goto(currentPage);
    } else if (!readingLease && (GameMode !== 1 || !Array.isArray(slgModeData) || !slgModeData.length)) {
        // GM1 换段由 gotoSlg 在纸页盖好后清层；这里提前清会丢失上一帧并让视窗闪回操作层。
        galPresentation.clearLayers(viewport);
        // 退出SLG相关全局标记
        try { if (GameMode !== 1) document.body.classList.remove('slg-global'); } catch (e) {}
    }
    
    storyElement.onclick = null;
    if (storyWrapper) storyWrapper.onclick = null;
    
    if (isStoryExpanded) {
        // 展开模式：storyHistoryOffset=0 → 最新回合（直播源 storyPages）；
        // ≥1 → uiConversation 倒数第 offset+1 条 assistant 原文（快照源，渲染规则与当时一致）
        const historyTurns = _getAssistantTurns();
        const maxHistoryOffset = historyTurns.length - 1;
        // 读档/清空历史后偏移越界兜底
        if (storyHistoryOffset > maxHistoryOffset) storyHistoryOffset = Math.max(0, maxHistoryOffset);
        if (storyHistoryOffset > 0 && maxHistoryOffset >= 0) {
            const turnIndex = historyTurns.length - 1 - storyHistoryOffset;
            storyElement.innerHTML = _buildHistoryPages(historyTurns[turnIndex].content, historyTurns[turnIndex]).join('');
        } else {
            storyElement.innerHTML = (stageReading ? storyPages.filter((_,i) => !storySpeechPages[i]?.event) : storyPages).join('');
        }
        // SLG模式展开：无现存图层容器时按当前页（展开时通常为第0页）补建图层——
        // 修复展开状态下 GameMode 0→1 切换、或展开中收到新回复时永远"场景加载中"；
        // 有现存图层（toggle 切入展开）则不重建，保持"展开保持当前页图"的原设计
        if (!readingLease && GameMode === 1 && slgModeData && slgModeData.length > 0
            && viewport && !viewport.querySelector('.slg-layer-container')) {
            const expandIndex = Math.min(currentPage, slgModeData.length - 1);
            galPresentation.gotoSlg(expandIndex, _slgLayerOptsGm1());
        }
        storyElement.classList.add('expanded');
        if (expandBtn) expandBtn.innerHTML = '▲ 收起';
        if (pageIndicator) pageIndicator.style.display = 'none';
        // 展开态保留翻页箭头：左=上一回合原文，右=下一回合原文，到达边界置灰
        if (prevBtn) {
            prevBtn.style.display = 'block';
            prevBtn.disabled = storyHistoryOffset >= maxHistoryOffset;
        }
        if (nextBtn) {
            nextBtn.style.display = 'block';
            nextBtn.disabled = storyHistoryOffset <= 0;
        }
        // 页码输入框/跳转按钮：显示“当前页/总页”（最新=n/n）；输入框聚焦时不覆盖用户键入
        const historyInput = document.getElementById('story-history-page-input');
        const historyJumpBtn = document.getElementById('story-history-jump-btn');
        if (historyInput) {
            historyInput.style.display = '';
            const pageLabel = historyTurns.length > 0
                ? (historyTurns.length - storyHistoryOffset) + '/' + historyTurns.length
                : '0/0';
            if (document.activeElement !== historyInput) historyInput.value = pageLabel;
        }
        if (historyJumpBtn) historyJumpBtn.style.display = '';
        // 展开态正文左右 1/3 点击翻历史：左=上一回合，右=下一回合（中间 1/3 不响应，与分页态手感一致）
        storyElement.style.cursor = 'pointer';
        if (storyWrapper) {
            storyWrapper.style.cursor = 'pointer';
            storyWrapper.onclick = function(e) {
                // 点翻页箭头/页码点/流式按钮时交给自己处理，不再走正文翻页
                if (e.target && e.target.closest && e.target.closest('.story-nav-btn, .page-indicator, #stream-controls')) return;
                const rect = storyWrapper.getBoundingClientRect();
                const clickX = e.clientX - rect.left;
                if (clickX < rect.width / 3) doPrevPage();
                else if (clickX > rect.width * 2 / 3) doNextPage();
            };
        }
    } else {
        // 分页模式
        storyElement.innerHTML = spread ? storyPages.slice(spread.first, spread.last + 1).join('') : storyPages[currentPage] || '';
        storyElement.classList.remove('expanded');
        if (expandBtn) expandBtn.innerHTML = '▼ 展开全文';
        // 分页态隐藏历史页码输入框/跳转按钮
        const historyInput = document.getElementById('story-history-page-input');
        const historyJumpBtn = document.getElementById('story-history-jump-btn');
        if (historyInput) historyInput.style.display = 'none';
        if (historyJumpBtn) historyJumpBtn.style.display = 'none';

        // 如果是SLG模式，显示对应的图片（事件页使用“最后验证有效”的图层）
        if (!readingLease && GameMode === 1 && slgModeData && slgModeData.length > 0) {
            const effectiveIndex = Math.min(currentPage, slgModeData.length - 1);
            galPresentation.gotoSlg(effectiveIndex, _slgLayerOptsGm1());
        }
        
        // GameMode 0 且本轮有演出帧：正文中间 1/3 点击 = 进入 GAL 演出（G2），单页时也要挂点击
        const galEnterable = GameMode === 0 && Array.isArray(slgModeData) && slgModeData.length > 0;
        const multiPage = pageCount > 1;
        // 翻页控件逻辑
        if (multiPage || galEnterable) {
            if (storyWrapper) storyWrapper.style.cursor = 'pointer';
            storyElement.style.cursor = 'pointer';
            if (storyWrapper) storyWrapper.onclick = function(e) {
                // 点翻页箭头/页码点/流式按钮时交给自己处理，不再走正文翻页
                if (e.target && e.target.closest && e.target.closest('.story-nav-btn, .page-indicator, #stream-controls')) return;
                const rect = storyWrapper.getBoundingClientRect();
                const clickX = e.clientX - rect.left;
                const width = rect.width;
                const zone = clickX < width / 3 ? 'left' : (clickX > width * 2 / 3 ? 'right' : 'middle');
                try { console.log('[GAL] story click', { zone, GameMode, multiPage, galEnterable, currentPage, playing: galPresentation.isPlaying() }); } catch (_) {}
                
                if (zone === 'left') {
                    if (multiPage) doPrevPage();
                } else if (zone === 'right') {
                    if (multiPage) doNextPage();

                } else if (galEnterable && !_turnBusy()) {
                    // 演出中再点 = goto 当前页（幂等）；事件页越界由控制器 clamp 到末帧
                    galPresentation.enter({ source: 'page', pageIndex: Math.min(currentPage, slgModeData.length - 1), curtain: true });
                }
            };
        }
        if (multiPage) {
            if (pageIndicator) {
                pageIndicator.style.display = 'flex';
                pageIndicator.innerHTML = '';
                for (let i = 0; i < pageCount; i++) {
                    const dot = document.createElement('span');
                    dot.className = 'page-dot' + (i === pageIndex ? ' active' : '');
                    dot.onclick = (e) => {
                        e.stopPropagation();
                        doGoToPage(spreads ? spreads[i].first : i);
                    };
                    pageIndicator.appendChild(dot);
                }
            }
            
            if (prevBtn) {
                prevBtn.style.display = 'block';
                prevBtn.disabled = pageIndex === 0;
            }
            if (nextBtn) {
                nextBtn.style.display = 'block';
                nextBtn.disabled = pageIndex === pageCount - 1;
            }
        } else {
            if (!galEnterable) {
                storyElement.style.cursor = 'default';
                if (storyWrapper) storyWrapper.style.cursor = 'default';
                if (storyWrapper) storyWrapper.onclick = null;
            }
            
            if (pageIndicator) pageIndicator.style.display = 'none';
            if (prevBtn) prevBtn.style.display = 'none';
            if (nextBtn) nextBtn.style.display = 'none';
        }
    }

    // 确保事件容器位于 main-viewport 下，并按模式控制显示
    try {
        const viewportEl = stageReading ? document.getElementById('stage-event-tail') : viewport;
        const randomContainer = document.getElementById('random-event-container');
        const battleContainer = document.getElementById('battle-event-container');
        const sidequestContainer = document.getElementById('sidequest-interaction-container');

        if (viewportEl && randomContainer && randomContainer.parentElement !== viewportEl) {
            viewportEl.appendChild(randomContainer);
        }
        if (viewportEl && battleContainer && battleContainer.parentElement !== viewportEl) {
            viewportEl.appendChild(battleContainer);
        }
        if (viewportEl && sidequestContainer && sidequestContainer.parentElement !== viewportEl) {
            viewportEl.appendChild(sidequestContainer);
        }

        const hasBattle = (typeof currentBattleEvent !== 'undefined') && !!currentBattleEvent;
        const hasRandom = !hasBattle && (typeof currentRandomEvent !== 'undefined') && !!currentRandomEvent;

        // 支线抉择：显隐以 active.pendingInteraction（持久化状态）为准而非内存变量，
        // regenerate 回滚到 buildup 后自动隐藏；awaiting 且内容缺失时补渲染（读档恢复兜底）
        let hasSqChoice = false;
        let sqChoiceNode = null;
        if (typeof sideQuestService !== 'undefined' && sideQuestService.getActive) {
            try {
                const sqActive = sideQuestService.getActive();
                if (sqActive && sqActive.pendingInteraction
                    && sqActive.pendingInteraction.kind === 'choice'
                    && sqActive.pendingInteraction.state === 'awaiting') {
                    sqChoiceNode = sqActive.nodes ? sqActive.nodes[sqActive.pendingInteraction.nodeId] : null;
                    hasSqChoice = !!sqChoiceNode;
                }
            } catch (e) {}
        }
        if (hasSqChoice && !_sideQuestChoiceNode && sqChoiceNode) {
            displaySideQuestChoice(sqChoiceNode, { silent: true });
        }

        // 横屏卡片内容跟随本轮，逐句翻页时由 stageStory.sync 控制整个容器的显隐。
        const shouldShowByMode = stageReading ? storyHistoryOffset === 0 : isStoryExpanded
            ? (hasBattle || hasRandom || hasSqChoice)
            : ((storyPages && storyPages.length > 0) && (spread?.last ?? currentPage) === storyPages.length - 1 && (hasBattle || hasRandom || hasSqChoice));

        if (randomContainer) {
            randomContainer.classList.toggle('show', shouldShowByMode && hasRandom);
        }
        if (battleContainer) {
            battleContainer.classList.toggle('show', shouldShowByMode && hasBattle);
        }
        if (sidequestContainer) {
            if (!hasSqChoice && typeof _sideQuestChoiceNode !== 'undefined' && _sideQuestChoiceNode) {
                hideSideQuestChoice();
            }
            sidequestContainer.classList.toggle('show', shouldShowByMode && hasSqChoice);
        }
        // 支线抉择与随机/战斗事件同屏共存：三者共用 bottom 锚定 + 同 z-1500，同时 show 会原位堆叠，
        // 后插入的支线容器把事件容器整个盖住。这里上下分区：事件容器限高 40% 留在底部，
        // 支线容器抬到其上方、高度下限 120px（竖屏视窗偏矮时两容器各自滚动兜底），
        // 保证两套选项同屏可见可操作、互不遮挡。
        if (sidequestContainer) {
            const otherContainer = (battleContainer && battleContainer.classList.contains('show')) ? battleContainer
                : ((randomContainer && randomContainer.classList.contains('show')) ? randomContainer : null);
            if (!stageReading && otherContainer && sidequestContainer.classList.contains('show')) {
                otherContainer.style.maxHeight = '40%';
                const lift = (otherContainer.offsetHeight || 0) + 8;  // 设完限高再读，强制重排拿到新高度
                sidequestContainer.style.bottom = `calc(clamp(10px, 3vw, 16px) + ${lift}px)`;
                sidequestContainer.style.maxHeight = `max(120px, calc(100% - clamp(80px, 12vw, 120px) - ${lift}px))`;
            } else {
                sidequestContainer.style.bottom = '';
                sidequestContainer.style.maxHeight = '';
                if (randomContainer) randomContainer.style.maxHeight = '';
                if (battleContainer) battleContainer.style.maxHeight = '';
            }
        }
    } catch (e) {}
    
    if (typeof speechPlaybackUI !== 'undefined') speechPlaybackUI.render(storyElement, {
        source:currentStoryText, pages:storySpeechPages, pageIndex:currentPage, spread, expanded:isStoryExpanded, historyOffset:storyHistoryOffset
    });
    if (typeof stageStory !== 'undefined') stageStory.sync();
    if (!readingLease) galPresentation.pauseLayers(viewport?.querySelector('.slg-layer-container'), isStoryExpanded || (typeof inputEnable !== 'undefined' && inputEnable === 0));
    storyElement.style.opacity = '0';
    setTimeout(() => {
        storyElement.style.transition = 'opacity 0.5s ease';
        storyElement.style.opacity = '1';
    }, 100);
}

// =========================================================================
// 支线交互（SideQuestInteraction）：呈现由 sideQuestRunner._presentInteraction 调用，
// 显隐由 updateStoryDisplay 按 active.pendingInteraction 持久化状态统一控制
// =========================================================================

// 当前呈现的抉择节点（仅作渲染内容缓存；显隐判断不依赖它，以 pendingInteraction 为准）
let _sideQuestChoiceNode = null;

/**
 * 渲染支线抉择按钮组（复用 .event-option-btn 样式，与随机事件分区共存）
 * @param {object} node - choice 节点（options: [{id, label, narrative, next}]）
 * @param {object} [opts] - silent: 仅渲染内容不主动 show（updateStoryDisplay 补渲染路径用）
 */
function displaySideQuestChoice(node, opts) {
    const container = document.getElementById('sidequest-interaction-container');
    const description = document.getElementById('sidequest-choice-description');
    const options = document.getElementById('sidequest-choice-options');
    if (!container || !options || !node || !Array.isArray(node.options)) return;

    _sideQuestChoiceNode = node;

    // 处境描述用节点标题（guideHint 是给主 LLM 的隐藏铺垫建议，玩家不可见）
    if (description) description.textContent = node.title || '';
    options.innerHTML = '';

    node.options.forEach((opt) => {
        if (!opt) return;
        const btn = document.createElement('button');
        btn.className = 'event-option-btn';
        // 结构与随机事件按钮一致（主文案 + 小字），视觉自动复用
        const labelDiv = document.createElement('div');
        labelDiv.className = 'option-desc';
        labelDiv.textContent = opt.label || '';
        btn.appendChild(labelDiv);
        if (opt.narrative) {
            const narrativeDiv = document.createElement('div');
            narrativeDiv.className = 'option-reward';
            narrativeDiv.textContent = opt.narrative;
            btn.appendChild(narrativeDiv);
        }
        btn.onclick = () => handleSideQuestChoice(opt.id);
        options.appendChild(btn);
    });

    // afterCommit 异步呈现时 updateStoryDisplay 本轮不会再跑，须手动 show；
    // silent 模式（updateStoryDisplay 补渲染）交由其 toggle 统一控制
    if (!opts || !opts.silent) {
        if (typeof stageStory !== 'undefined' && stageStory.engaged()) updateStoryDisplay();
        else container.classList.add('show');
    }
}

function hideSideQuestChoice() {
    _sideQuestChoiceNode = null;
    const container = document.getElementById('sidequest-interaction-container');
    if (container) container.classList.remove('show');
}

/**
 * 玩家点选抉择选项：applyChoice 确定性推进 → 构造抉择消息走正常 LLM 轮
 * （下一轮 msg4 注入新节点指导；若直达终点/失败，本轮渲染完后弹结算）
 */
async function handleSideQuestChoice(optionId) {
    if (typeof pipeline !== 'undefined' && pipeline.isBusy && pipeline.isBusy()) return;
    if (typeof sideQuestService === 'undefined') return;
    const result = sideQuestService.applyChoice(optionId);
    if (!result || !result.option) return;
    hideSideQuestChoice();

    const sqActive = sideQuestService.getActive();
    const questTitle = sqActive ? sqActive.title : '';
    const _actorName = (typeof isInRenderEnvironment === 'function' && isInRenderEnvironment()) ? '{{user}}' : (gameData.playerName || '主角');
    const _cqYear = Math.floor((currentWeek - 1) / 48) + 1;
    const _cqRemaining = (currentWeek - 1) % 48;
    const _cqMonth = Math.floor(_cqRemaining / 4) + 1;
    const _cqWeek = _cqRemaining % 4 + 1;
    const choiceMessage =
        `时间：第${_cqYear}年第${_cqMonth}月第${_cqWeek}周<br>` +
        `季节：${seasonNameMap[seasonStatus] || '冬天'}<br>` +
        `地点：${mapLocation || '天山派'}<br>` +
        `【支线·${questTitle}】${_actorName}下定决心：${result.option.label}`;

    await handleMessageOutput(choiceMessage);

    const outcome = result.outcome;
    if (outcome && (outcome.action === 'ending' || outcome.action === 'fail')
        && typeof sideQuestRunner !== 'undefined' && typeof sideQuestRunner.notifyOutcome === 'function') {
        sideQuestRunner.notifyOutcome(outcome);
    }
}

/**
 * 支线战斗呈现（sideQuestRunner._presentInteraction 调用）：预标记 + 复用战斗遭遇面板
 * afterCommit 异步触发，updateStoryDisplay 本轮不会再跑，须手动 show
 */
function presentSideQuestBattle(node) {
    if (!node || !node.battle) return;
    currentBattleType = 'sidequest';  // 预标记，battle-exit 结算分支判断用（仿 worldmap-exit bounty）
    const battleEvt = {
        事件类型: '战斗事件',
        事件描述: node.battle.introText || '',
        敌方信息: {
            名称: node.battle.enemyName || '神秘人',
            类别: (typeof sideQuestService !== 'undefined' && sideQuestService.resolveBattleCategory)
                ? sideQuestService.resolveBattleCategory(node.battle)
                : (node.battle.enemyCategory || '游侠'),
            外观: node.battle.enemyAppearance || '',
            属性: { 攻击力: '中', 生命力: '中', 武学: node.battle.level },
            战斗报酬: { 类型: '金钱', 数值: node.battle.rewardGold || 0 }
        }
    };
    inputEnable = 0;
    if (typeof updateFreeActionInputState === 'function') updateFreeActionInputState();
    if (typeof displayBattleEvent === 'function') displayBattleEvent(battleEvt);
    const container = document.getElementById('battle-event-container');
    if (typeof stageStory !== 'undefined' && stageStory.engaged()) updateStoryDisplay();
    else if (container) container.classList.add('show');
}

// sideQuestRunner._presentInteraction 的 UI 钩子（未注册时 runner 仅做状态翻转，安全空操作）
window.SideQuestInteraction = {
    presentChoice: function(node) { displaySideQuestChoice(node); },
    presentBattle: function(node) { presentSideQuestBattle(node); }
};

/* ============ 轻提示 toast（支线进展/抉择/遭遇，非阻塞） ============ */
const TOAST_MAX = 3;
function _ensureToastStack() {
    let stack = document.getElementById('toast-stack');
    if (stack) return stack;
    const host = document.getElementById('main-viewport') || document.body;
    if (!host) return null;
    stack = document.createElement('div');
    stack.id = 'toast-stack';
    stack.setAttribute('aria-live', 'polite');
    host.appendChild(stack);
    return stack;
}
// showToast(text, { type, duration })：type 如 'sidequest'（琥珀金），duration 默认 2600ms
function showToast(text, opts) {
    const stack = _ensureToastStack();
    if (!stack) return;
    opts = opts || {};
    const duration = Number(opts.duration) > 0 ? Number(opts.duration) : 2600;
    const item = document.createElement('div');
    item.className = 'toast-item' + (opts.type ? ' toast-' + opts.type : '');
    item.textContent = String(text == null ? '' : text);
    stack.appendChild(item);
    // 队列上限：超出时丢弃最旧一条
    while (stack.children.length > TOAST_MAX) stack.removeChild(stack.firstChild);
    requestAnimationFrame(() => item.classList.add('show'));
    setTimeout(() => {
        item.classList.remove('show');
        item.classList.add('hide');
        setTimeout(() => { if (item.parentNode) item.parentNode.removeChild(item); }, 320);
    }, duration);
}

/* ============ 支线常驻状态条（#map-scene .status-display 后，点击开面板） ============ */
function updateSideQuestStatusBar() {
    const bar = document.getElementById('sidequest-status-bar');
    if (!bar) return;
    // 同步入口按钮可用态（有进行中支线时「打探传闻」禁用）
    if (typeof updateSideQuestEntryButtons === 'function') updateSideQuestEntryButtons();
    if (typeof updateTaskInfoButton === 'function') updateTaskInfoButton();
    const svc = (typeof sideQuestService !== 'undefined') ? sideQuestService : null;
    const active = (svc && svc.isAvailable && svc.isAvailable()) ? svc.getActive() : null;
    if (!active) {
        bar.style.display = 'none';
        bar.classList.remove('is-judging');
        return;
    }
    // 第 N 阶 = 已揭示 stage 节点数 + 1（当前节点），分母为 stage 节点总数
    let stageTotal = 0;
    Object.keys(active.nodes || {}).forEach(id => {
        if (active.nodes[id] && active.nodes[id].type === 'stage') stageTotal++;
    });
    const seen = {};
    let revealed = 0;
    (active.log || []).forEach(entry => {
        if (entry && entry.revealedTitle && entry.nodeId && !seen[entry.nodeId]) {
            seen[entry.nodeId] = true;
            revealed++;
        }
    });
    stageTotal = Math.max(stageTotal, 1);
    const stageNow = Math.min(revealed + 1, stageTotal);
    let text = '支线·' + (active.title || '') + ' · 第' + stageNow + '/' + stageTotal + '阶';
    if (active.deadlineWeek > 0 && typeof currentWeek !== 'undefined') {
        text += ' · 余' + Math.max(0, active.deadlineWeek - currentWeek) + '周';
    }
    const judging = (typeof sideQuestRunner !== 'undefined' && sideQuestRunner &&
        typeof sideQuestRunner.isRunning === 'function' && sideQuestRunner.isRunning());
    bar.classList.toggle('is-judging', !!judging);
    bar.textContent = judging ? (text + ' · 推敲中…') : text;
    bar.style.display = '';
    bar.onclick = () => { if (typeof showSideQuestPanel === 'function') showSideQuestPanel('active'); };
}

// 翻页函数（注意函数名改为doXXX避免冲突）
function doGoToPage(pageNum) {
    if (pageNum >= 0 && pageNum < storyPages.length) {
        if (pageNum !== currentPage) _stopVoicePlayback();
        currentPage = pageNum;
        // GameMode 0 且本轮有演出帧：翻页（正文左右 1/3 / 箭头 / 页码点）即进入演出；已在演出中则 enter 退化为 goto，
        // 展开态不响应。事件描述页越界由控制器 clamp 到末帧。生成中只翻正文、不进演出。
        if (GameMode === 0 && !isStoryExpanded && Array.isArray(slgModeData) && slgModeData.length > 0 && !_turnBusy()) {
            galPresentation.enter({ source: 'page', pageIndex: Math.min(currentPage, slgModeData.length - 1), curtain: true });
        }
        updateStoryDisplay();
    }
}

function stepStoryPage(direction) {
    const el = document.getElementById('story-text');
    const pages = layoutPortraitSpread(el, el.parentElement);
    if (!pages) return doGoToPage(currentPage + direction);
    const at = pages.findIndex(p => p.first <= currentPage && p.last >= currentPage);
    const next = pages[at + direction];
    if (next) doGoToPage(next.first);
}

function doPrevPage() {
    _stopVoicePlayback();
    // 展开态：左翻=上一回合原文（更旧），回看偏移+1
    if (isStoryExpanded) {
        const turns = _getAssistantTurns();
        if (storyHistoryOffset < turns.length - 1) {
            storyHistoryOffset++;
            updateStoryDisplay();
        }
        return;
    }
    stepStoryPage(-1);
}

function doNextPage() {
    _stopVoicePlayback();
    // 展开态：右翻=下一回合原文（更新），回看偏移-1
    if (isStoryExpanded) {
        if (storyHistoryOffset > 0) {
            storyHistoryOffset--;
            updateStoryDisplay();
        }
        return;
    }
    stepStoryPage(1);
}

// 切换展开/收起
function doToggleStoryExpand() {
    _stopVoicePlayback();
    isStoryExpanded = !isStoryExpanded;
    // 收起/再展开都回到最新回合原文（回看偏移归零）
    storyHistoryOffset = 0;
    // 展开全文 = 阅读模式：GameMode 0 演出播翻页纸退场；收起不自动进入（G3）
    if (isStoryExpanded && GameMode === 0 && galPresentation.isPlaying()) {
        try { galPresentation.exit({ reason: 'expand', curtain: true }); } catch (e) {}
    }
    updateStoryDisplay();
}

// 回合生成/提交中（流式遮罩显示期间）：只允许翻正文，不进 GAL 演出（帧还在流式增长，且新回合已退出演出）
// 配音合成期正文已生成完：翻页照常触发立绘演出，只剩输入、存档与场景操作保持锁定。
function _turnBusy() {
    if (typeof pipeline === 'undefined' || !pipeline) return false;
    if (typeof pipeline.isReadingLocked === 'function') return pipeline.isReadingLocked();
    return typeof pipeline.isBusy === 'function' && pipeline.isBusy();
}

// 阅读操作（翻页/展开）只停播放：配音合成期不得中止正在进行的整轮合成。
function _stopVoicePlayback() {
    if (typeof speechService === 'undefined') return;
    if (typeof speechService.stopPlayback === 'function') speechService.stopPlayback();
    else speechService.stop();
}

// 显示弹窗
function showModal(text) {
    const modal = document.getElementById('modal');
    const modalText = document.getElementById('modal-text');
    const modalButtons = document.getElementById('modal-buttons');
    
    modalText.innerHTML = text;
    modalButtons.innerHTML = '<button class="modal-btn" onclick="closeModal()">确定</button>';
    modal.style.display = 'block';
}

// 显示确认弹窗
function showConfirmModal(title, message, onConfirm) {
    const modal = document.getElementById('modal');
    const modalText = document.getElementById('modal-text');
    const modalButtons = document.getElementById('modal-buttons');
    
    modalText.innerHTML = `<div style="font-size: clamp(1.2rem, 3vw, 1.5rem); margin-bottom: 10px;">${title}</div>${message}`;
    modalButtons.innerHTML = `
        <button class="modal-btn" onclick="confirmAction()">确定</button>
        <button class="modal-btn cancel" onclick="closeModal()">取消</button>
    `;
    
    window.confirmAction = () => {
        closeModal();
        onConfirm();
    };
    
    modal.style.display = 'block';
}

// 更新SLG返回按钮的显示状态
function updateSLGReturnButton() {
    // 按钮外层包了 .dock-btn-wrap（与下拉按钮同构，保证等宽），显隐需切到 wrapper 上，
    // 否则隐藏按钮后空 wrapper 仍占一份 flex 空间
    const slgReturnWrap = document.getElementById('slg-return-wrap');
    const skipWeekWrap = document.getElementById('skip-week-wrap');
    const slgReturnBtn = document.getElementById('slg-return-btn');
    const skipWeekBtn = document.getElementById('skip-week-btn');
    
    if (slgReturnWrap && skipWeekWrap) {
        if (GameMode === 1) {
            // SLG模式：显示返回按钮，隐藏跳过按钮
            slgReturnWrap.style.display = '';
            skipWeekWrap.style.display = 'none';
        } else {
            // 普通模式：隐藏返回按钮，显示跳过按钮
            slgReturnWrap.style.display = 'none';
            skipWeekWrap.style.display = '';
        }
    } else if (slgReturnBtn && skipWeekBtn) {
        // 回退：wrapper 不存在时退回旧版按钮级显隐
        if (GameMode === 1) {
            slgReturnBtn.style.display = 'block';
            skipWeekBtn.style.display = 'none';
        } else {
            slgReturnBtn.style.display = 'none';
            skipWeekBtn.style.display = 'block';
        }
    }
}

function fitModalToViewport(modal) {
    const vp = document.getElementById('main-viewport');
    if (!vp) return;

    const vpRect = vp.getBoundingClientRect();

    // 缺省：对齐到 #main-viewport，大小=1×viewport
    let targetLeft = vpRect.left;
    let targetTop = vpRect.top;
    let targetWidth = vpRect.width;
    let targetHeight = vpRect.height;
    let allowScroll = false;

    // 长内容弹窗：高度改为“container底边 - viewport顶边”，并允许在遮罩内滚动
    const tallModalIds = ['history-summary-modal', 'skill-library-modal', 'skill-equipment-modal', 'pipeline-log-modal', 'game-settings-modal', 'cheat-modal', 'load-modal', 'api-config-modal', 'prompt-editor-modal', 'wb-editor-modal', 'bounty-modal'];
    // 横屏（左视窗/右文本）下，文本区在视窗右侧，长弹窗改为“横向突破视窗”——
    // 从视窗左缘一直铺到 container 右缘，高度仍等于视窗高度。
    const landscape = !!(document.body && document.body.classList && document.body.classList.contains('layout-landscape'));
    if (tallModalIds.includes(modal.id)) {
        const container = document.querySelector('.container') || document.body;
        const containerRect = container.getBoundingClientRect();

        if (landscape) {
            // 横向突破：宽度覆盖“视窗左缘 → container 右缘”，高度不超出视窗
            targetWidth = Math.max(vpRect.width, containerRect.right - vpRect.left);
            targetHeight = vpRect.height;
        } else {
            // 从 #main-viewport 顶边开始，覆盖到整页 container 底边
            const desiredHeight = Math.max(
                vpRect.height,                            // 至少不小于viewport
                containerRect.bottom - vpRect.top        // 覆盖到container底边
            );

            targetHeight = Math.max(0, Math.floor(desiredHeight));
        }
        allowScroll = true;

        // 固定定位的长弹窗必须落在实际可见视口内；页面container可能比屏幕更高。
        // visualViewport也覆盖缩放/软键盘后的可见区域，内部内容仍通过overflow滚动。
        const visual = window.visualViewport;
        const visibleLeft = visual ? visual.offsetLeft : 0;
        const visibleTop = visual ? visual.offsetTop : 0;
        const visibleWidth = Math.max(1, visual ? visual.width : window.innerWidth);
        const visibleHeight = Math.max(1, visual ? visual.height : window.innerHeight);
        targetWidth = Math.min(Math.max(1, targetWidth), visibleWidth);
        targetLeft = Math.max(visibleLeft, Math.min(targetLeft, visibleLeft + visibleWidth - targetWidth));
        targetTop = Math.max(visibleTop, Math.min(targetTop, visibleTop + visibleHeight - 1));
        targetHeight = Math.max(1, Math.min(targetHeight, visibleTop + visibleHeight - targetTop));
    }

    // 统一定位（固定定位，锚到#main-viewport在视口中的位置）
    Object.assign(modal.style, {
        position: 'fixed',
        left: targetLeft + 'px',
        top: targetTop + 'px',
        width: targetWidth + 'px',
        height: targetHeight + 'px',
        margin: '0',
        transform: 'none',
        overflow: allowScroll ? 'auto' : 'hidden',
        zIndex: modal.style.zIndex || 2500
    });

    const content = modal.querySelector('.modal-content');
    if (content) {
        Object.assign(content.style, {
            width: '100%',
            height: '100%',
            maxWidth: 'none',
            maxHeight: 'none',
            left: '0',
            top: '0',
            transform: 'none',
            overflow: 'auto' // 内容区域可滚动
        });
    }
}

/* 供窗口大小变化时实时刷新位置 */
function bindModalAutoFit(modal) {
    let rafId = null;
    
    const refresh = () => {
        // 使用requestAnimationFrame避免过度更新
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
            fitModalToViewport(modal);
        });
    };
    
    // 监听窗口大小变化
    window.addEventListener('resize', refresh);
    
    // 监听滚动事件
    window.addEventListener('scroll', refresh, { passive: true });
    document.addEventListener('scroll', refresh, { passive: true });
    const visual = window.visualViewport;
    if (visual) {
        visual.addEventListener('resize', refresh, { passive: true });
        visual.addEventListener('scroll', refresh, { passive: true });
    }
    
    // 清理函数
    modal._unbindFit = () => {
        if (rafId) cancelAnimationFrame(rafId);
        window.removeEventListener('resize', refresh);
        window.removeEventListener('scroll', refresh);
        document.removeEventListener('scroll', refresh);
        if (visual) {
            visual.removeEventListener('resize', refresh);
            visual.removeEventListener('scroll', refresh);
        }
    };
}

// 关闭所有特殊弹窗（背包、装备、难度、金手指）
function closeAllSpecialModals() {
    // 关闭背包
    const inventoryModal = document.getElementById('inventory-modal');
    if (inventoryModal.style.display === 'block') {
        closeInventoryModal();
    }
    
    // 关闭装备
    const equipmentModal = document.getElementById('equipment-modal');
    if (equipmentModal.style.display === 'block') {
        closeEquipmentModal();
    }

    const skillLibraryModal = document.getElementById('skill-library-modal');
    if (skillLibraryModal && skillLibraryModal.style.display === 'block' && typeof closeSkillLibraryModal === 'function') {
        closeSkillLibraryModal();
    }

    const skillEquipmentModal = document.getElementById('skill-equipment-modal');
    if (skillEquipmentModal && skillEquipmentModal.style.display === 'block' && typeof closeSkillEquipmentModal === 'function') {
        closeSkillEquipmentModal();
    }
    
    // 关闭难度设置
    const difficultyModal = document.getElementById('difficulty-modal');
    if (difficultyModal.style.display === 'block') {
        closeDifficultyModal();
    }
    
    // 关闭金手指
    const cheatModal = document.getElementById('cheat-modal');
    if (cheatModal.style.display === 'block') {
        closeCheatModal();
    }
    
    // 关闭物品详情
    const itemDetailModal = document.getElementById('item-detail-modal');
    if (itemDetailModal.style.display === 'block') {
        closeItemDetailModal();
    }

    // 关闭交易
    const tradingModal = document.getElementById('trading-modal');
    if (tradingModal && tradingModal.style.display === 'block') {
        closeTrading();
    }

    // 关闭商品详情
    const shopDetailModal = document.getElementById('shop-detail-modal');
    if (shopDetailModal && shopDetailModal.style.display === 'block') {
        closeShopDetailModal();
    }

    // 关闭支线面板
    const sideQuestModal = document.getElementById('side-quest-modal');
    if (sideQuestModal && sideQuestModal.style.display === 'block' && typeof closeSideQuestPanel === 'function') {
        closeSideQuestPanel();
    }

    // 关闭任务信息面板
    const taskInfoModal = document.getElementById('task-info-modal');
    if (taskInfoModal && taskInfoModal.style.display === 'block' && typeof closeTaskInfoPanel === 'function') {
        closeTaskInfoPanel();
    }
}

// 更新装备槽显示
function updateEquipmentSlot(slotId, itemName) {
    const slot = document.getElementById(slotId);
    if (itemName) {
        slot.innerHTML = `<div class="equipped-item">${itemName}</div>`;
    } else {
        slot.innerHTML = '<div class="empty-slot">空</div>';
    }
}

// 显示道具详情
function showItemDetail(itemName) {
    const item = item_list[itemName];
    if (!item) return;
    
    // 先关闭可能已经打开的物品详情弹窗
    const existingDetailModal = document.getElementById('item-detail-modal');
    if (existingDetailModal.style.display === 'block') {
        closeItemDetailModal();
    }
    
    document.getElementById('item-name').textContent = itemName;
    document.getElementById('item-description').textContent = item.描述;
    
    let infoHTML = '';
    if (item.可交易) {
        infoHTML += `<div class="item-stat"><span class="item-stat-label">买入价格：</span>${item.买入价格} 金</div>`;
        infoHTML += `<div class="item-stat"><span class="item-stat-label">卖出价格：</span>${item.卖出价格} 金</div>`;
    }
    if (item.可装备) {
        infoHTML += `<div class="item-stat"><span class="item-stat-label">装备类型：</span>${item.装备类型}</div>`;
        infoHTML += `<div class="item-stat"><span class="item-stat-label">装备属性：</span>${getEquipEffectText(item)}</div>`;
    }
    if (item.可使用) {
        infoHTML += `<div class="item-stat"><span class="item-stat-label">使用效果：</span>${getItemEffectText(item)}</div>`;
    }
    document.getElementById('item-info').innerHTML = infoHTML;
    
    const actionsDiv = document.getElementById('item-actions');
    actionsDiv.innerHTML = '';
    
    if (item.可使用) {
        const useBtn = document.createElement('button');
        useBtn.className = 'modal-btn';
        useBtn.textContent = '使用';
        useBtn.onclick = () => useItem(itemName);
        actionsDiv.appendChild(useBtn);
    }
    
    if (item.可装备) {
        const isEquipped = Object.values(equipment).includes(itemName);
        
        if (isEquipped) {
            const unequipBtn = document.createElement('button');
            unequipBtn.className = 'modal-btn unequip-btn';
            unequipBtn.textContent = '卸下';
            unequipBtn.onclick = () => unequipItem(itemName);
            actionsDiv.appendChild(unequipBtn);
        } else {
            const equipBtn = document.createElement('button');
            equipBtn.className = 'modal-btn';
            equipBtn.textContent = '装备';
            equipBtn.onclick = () => equipItem(itemName);
            actionsDiv.appendChild(equipBtn);
        }
    }
    
    const closeBtn = document.createElement('button');
    closeBtn.className = 'modal-btn cancel';
    closeBtn.textContent = '关闭';
    closeBtn.onclick = () => closeItemDetailModal();
    actionsDiv.appendChild(closeBtn);
    
    const modal = document.getElementById('item-detail-modal');
    modal.style.display = 'block';
    
    // 将物品详情弹窗定位在背包弹窗的中心
    const inventoryModal = document.getElementById('inventory-modal');
    const inventoryRect = inventoryModal.getBoundingClientRect();
    const detailContent = modal.querySelector('.modal-content');
    
    // 设置物品详情弹窗的位置
    detailContent.style.position = 'fixed';
    detailContent.style.left = inventoryRect.left + inventoryRect.width / 2 + 'px';
    detailContent.style.top = inventoryRect.top + inventoryRect.height / 2 + 'px';
    detailContent.style.transform = 'translate(-50%, -50%)';
}

// 获取道具效果文本
function formatEffectText(effects) {
    if (!effects || typeof effects !== 'object') return '无';
    const entries = Object.entries(effects).filter(([, value]) => Number(value) !== 0);
    if (entries.length === 0) return '无';
    return entries.map(([attr, value]) => {
        const label = attr === 'playerMood' ? '体力' : attr;
        const sign = Number(value) >= 0 ? '+' : '';
        return `${label} ${sign}${value}`;
    }).join('，');
}

function getItemEffectText(item) {
    return formatEffectText(item.影响属性);
}

function getEquipEffectText(item) {
    return formatEffectText(item.装备属性);
}

function closeItemDetailModal() {
    document.getElementById('item-detail-modal').style.display = 'none';
}