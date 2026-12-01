/**
 * game-state.js - 游戏状态管理
 * 
 * 文件概述：
 * 管理游戏的所有运行时状态，包括玩家属性、NPC状态、游戏进度等。
 * 提供状态的读取、保存和同步功能，支持SillyTavern变量存储。
 * 
 * 主要功能：
 * 1. 定义和管理所有游戏状态变量
 * 2. 提供游戏数据的持久化存储（通过SillyTavern变量）
 * 3. 同步游戏数据对象与独立变量
 * 4. 流式版本的本地状态管理
 * 
 * 对外暴露的主要变量：
 * - gameData: 完整的游戏数据对象
 * - userLocation / userLocation_old: 用户当前/上一位置
 * - playerTalents: 玩家天赋属性（根骨、悟性、心性、魅力）
 * - playerStats: 玩家数值（武学、学识、声望、金钱）
 * - combatStats: 战斗数值（攻击力、生命值）
 * - playerMood: 玩家体力值
 * - martialArts: 已学武功列表
 * - npcFavorability: NPC好感度
 * - npcVisibility / npcGiftGiven / npcSparred: NPC可见性/送礼/切磋状态
 * - actionPoints: 当前行动点
 * - currentWeek: 当前周数
 * - dayNightStatus / seasonStatus: 昼夜和季节状态
 * - currentNpcLocations / npcLocationX: NPC当前位置
 * - GameMode: 游戏模式（0=普通，1=SLG）
 * - difficulty: 难度设置
 * - inventory / equipment: 背包和装备
 * - summary_Small / summary_Week / summary_Backup: 剧情总结
 * - newWeek / randomEvent / battleEvent: 事件标记
 * - companionNPC / mapLocation: 下山随行与目的地
 * - cgContentEnabled / compressSummary: 功能开关
 * - alchemyDone: 本周是否已炼丹
 * - triggeredEvents / currentSpecialEvent: 特殊事件触发状态
 * - inputEnable: 自由行动输入框可用状态
 * - localState: 流式版本本地状态
 * 
 * 对外暴露的主要函数：
 * - loadOrInitGameData(): 加载或初始化游戏数据
 * - saveGameData(): 保存游戏数据到SillyTavern变量
 * - syncVariablesFromGameData(): 从gameData同步到独立变量
 * - syncGameDataFromVariables(): 从独立变量同步到gameData
 * - syncGameDatalastUserMessage() / syncGameDatanewWeek(): 局部字段同步
 * - saveLastUserMessage() / saveNewWeek(): 局部快速持久化
 * - mergeWithDefaults(): 存档与默认数据的深度合并（版本兼容）
 * - resetLocalState() / getLocalState(): 流式状态管理
 * 
 * 依赖关系：
 * - 依赖 game-config.js 中的 defaultGameData
 * - 依赖 game-utils.js 中的渲染环境检测函数
 */

window.__initDone            = false;  // 是否已经完成 loadOrInitGameData → sync
window.__pendingTemplateVars = null;   // 在此之前收到的 vars 临时缓存
// 游戏数据
let gameData = structuredClone(defaultGameData);
let currentNpcLocations = {};

// 游戏状态变量
let userLocation = "shanmen";
let userLocation_old = "shanmen";
let playerTalents = { "根骨": 25, "悟性": 25, "心性": 25, "魅力": 25 };
let playerStats = { "武学": 20, "学识": 20, "声望": 20, "金钱": 500 };
let combatStats = { "攻击力": 20, "生命值": 50, "暴击率": 10, "暴击伤害": 150, "格挡": 0, "穿甲": 0, "回转": 0, "吸血": 0, "反伤": 0 };
let equipStats = { "攻击力": 0, "生命值": 0, "暴击率": 0, "暴击伤害": 0, "格挡": 0, "穿甲": 0, "回转": 0, "吸血": 0, "反伤": 0, "根骨": 0, "悟性": 0, "心性": 0, "魅力": 0 };
let userBackground = "A"; // 新增：出身编码
let textFontLevel = 2; // 新增：正文字体档位 1~5
let uiStyle = 0; // 新增：UI风格（0=古风UI，1=扁平化UI）
let layoutMode = 0; // 新增：屏幕方向（0=竖屏，1=横屏：视窗在左、文本区在右）
let dayNightStatus = 'daytime';  // 新增：昼夜状况
let currentGameTime = '';        // 新增：当前剧情内时间，如 "19:15"
let seasonStatus = 'winter';      // 新增：四季状况
let playerMood = 100;
let martialArts = {
    "太白仙迹": 0, "岱宗如何": 0, "掠风窃尘": 0, "流云飞袖": 0,
    "惊鸿照影": 0, "踏雪无痕": 0, "醉卧沙场": 0, "万剑归宗": 0
};
let npcFavorability = { "A": 0,"B": 0,"C": 0,"D": 0,"E": 0,"F": 0,"G": 0,"H":0,"I":0,"J":0,"K":0,"L":0 };
let weekStartFavorability = { "A": 0,"B": 0,"C": 0,"D": 0,"E": 0,"F": 0,"G": 0,"H":0,"I":0,"J":0,"K":0,"L":0 };  // 新增：本周开始时的好感度快照
let actionPoints = 3;
let currentWeek = 1;
let GameMode = 0;  // 新增：游戏模式变量
let difficulty = 'normal';
let cgContentEnabled = false;   // 新增：CG内容开关运行时变量（默认false）
let compressSummary = false;    // 新增：强力总结运行时变量（默认false）
let haveEvent = 1;              // 新增：随机事件开关（1=开，0=关，默认1）
let npcVisibility = { "A": true,"B": true,"C": true,"D": true,"E": true,"F": true,"G": true,"H": true,"I": true,"J": true,"K": true,"L": true,"M": true,"N": true,"O": true};
let npcGiftGiven = { "A": false,"B": false,"C": false,"D": false,"E": false,"F": false,"G": false,"H": false,"I": false,"J": false,"K": false,"L": false};
let npcSparred = { "A": false,"B": false,"C": false,"D": false,"E": false,"F": false,"G": false,"H": false,"I": false,"J": false,"K": false,"L": false};
let alchemyDone = false;  // 新增：本周是否已炼丹
let triggeredEvents = [];  // 新增：已触发的特殊事件ID列表
let currentSpecialEvent = "";  // 新增：当前触发的特殊事件ID
let inputEnable = 1;  // 新增：自由行动输入框可用状态（1=可用，0=不可用）
let dungeonUnlocked = false;            // 地牢地点是否解锁
let dungeonAuthorized = false;          // 地牢处置权是否获得
let dungeonAuthorizedDongting = false;  // 洞庭君特批
let dungeonTrialActive = false;           // 2a 试弟子的临时状态
let lastUserMessage = "";
let summary_Small = "";
let summary_Week = "";
let summary_Backup = "";
let enamor = 0;
// 独立的NPC位置变量
let npcLocationA = "none";
let npcLocationB = "yishiting";
let npcLocationC = "yishiting";
let npcLocationD = "shanmen";
let npcLocationE = "nvdizi";
let npcLocationF = "cangjingge";
let npcLocationG = "yanwuchang";
let npcLocationH = "houshan";
let npcLocationI = "huofang";
let npcLocationJ = "tiejiangpu";
let npcLocationK = "nvdizi";
let npcLocationL = "none";
// let npcLocationZ = "none";  // 占位角色Z - 已注释
let npcLocationM = "danfang";
let npcLocationN = "houshan";
let npcLocationO = "gongtian";

// 临时状态变量
let randIdx = 0;
let currentInteractionNpc = null;
let currentInteractionLocation = null;
let currentRandomEvent = null;
let currentBattleEvent = null;
// let currentBattleType = null;
let currentBattleReward = null;
let currentBattleNpcName = null;
let currentStoryText = "";
let previousScene = 'map';  // 记录进入属性/关系界面前的场景
let wasInSLGMode = false;   // 记录是否从SLG模式进入
let currentBattleNpcId = null;  // 记录当前战斗的NPC ID
// let storyPages = [];  // 存储分页后的文本
// let currentPage = 0;  // 当前页码
// let isStoryExpanded = false;  // 是否展开显示全文
let lastFarmWeek = 1;  // 新增：上次耕种的周数
let farmGrid = [];     // 新增：农场地块状态
let newWeek = 0;
let markWeek = 1;  // 新增：最近一次新周开始时的周数
let randomEvent = 0;
let battleEvent = 0;
let companionNPC = [];
let mapLocation = '天山派';
let activeBounty = null;  // 悬赏任务：{ enemyName, locationName, level, description, reputationReward, goldReward } | null
let lastBountyAcceptWeek = 0;  // 最近接取悬赏任务的周数（0=从未接取；每周限接1次，跨周不补额度）
let currentBattleType = null;  // 当前战斗类型：'npc' | 'event' | 'bounty' | null，随 gameData 存档
let inventory = {
    "肉包子": 5,
    "制式铁剑": 1
};

let equipment = {
    "武器": null,
    "防具": "普通弟子服",  // 开局默认装备
    "饰品1": null,
    "饰品2": null
};
let learnedSkills = {};
let equippedSkills = {};

// 流式版本的本地状态
let localState = {
    turnUpdateApplied: false,
    summarySmallUpdateApplied: false,
    defaultExpandApplied: false
};

// 重置流式状态
function resetLocalState() {
    localState.turnUpdateApplied = false;
    localState.summarySmallUpdateApplied = false;
    localState.defaultExpandApplied = false;
}

// 获取流式状态
function getLocalState() {
    return localState;
}

// 修改 syncVariablesFromGameData 函数
function syncVariablesFromGameData() {
    ({ userLocation,
    playerTalents,
    playerStats,
    combatStats,
    equipStats,
    userBackground,
    textFontLevel,
    playerMood,
    martialArts,
    npcFavorability,
    weekStartFavorability,  // 新增：周开始好感度快照
    actionPoints,
    currentWeek,
    dayNightStatus,
    seasonStatus,
    npcLocations: currentNpcLocations,
    GameMode,
    difficulty,
    npcVisibility,
    npcGiftGiven,
    npcSparred,
    lastFarmWeek,  
    farmGrid,     
    inventory,
    equipment,
    learnedSkills,
    equippedSkills,
    lastUserMessage,
    summary_Small,
    summary_Week,
    summary_Backup,
    enamor,
    newWeek,
    markWeek,
    randomEvent,      // 新增
    battleEvent,      // 新增
    companionNPC,     // 新增
    mapLocation,      // 新增
    activeBounty,     // 新增：悬赏任务
    lastBountyAcceptWeek, // 新增：最近接取悬赏任务的周数
    currentBattleType, // 新增：当前战斗类型
    cgContentEnabled,  // 新增
    compressSummary,
    haveEvent,         // 新增：随机事件开关
    uiStyle,           // 新增：UI风格
    layoutMode,        // 新增：屏幕方向（0=竖屏，1=横屏）
    alchemyDone,       // 新增：本周是否已炼丹
    triggeredEvents,   // 新增：已触发的特殊事件ID列表
    currentSpecialEvent, // 新增：当前触发的特殊事件ID
    inputEnable,       // 新增：自由行动输入框可用状态
    dungeonUnlocked,
    dungeonAuthorized,
    dungeonAuthorizedDongting,
    dungeonTrialActive = false
    } = gameData);

    if (!equipStats || typeof equipStats !== 'object') {
        equipStats = calculateEquipStatsFromEquipment(equipment);
    }

    npcLocationA = currentNpcLocations.A;
    npcLocationB = currentNpcLocations.B;
    npcLocationC = currentNpcLocations.C;
    npcLocationD = currentNpcLocations.D;
    npcLocationE = currentNpcLocations.E;
    npcLocationF = currentNpcLocations.F;
    npcLocationG = currentNpcLocations.G;
    npcLocationH = currentNpcLocations.H;
    npcLocationI = currentNpcLocations.I;
    npcLocationJ = currentNpcLocations.J;
    npcLocationK = currentNpcLocations.K;
    npcLocationL = currentNpcLocations.L;
    // npcLocationZ = currentNpcLocations.Z;  // 占位角色Z - 已注释
    npcLocationM = currentNpcLocations.M;
    npcLocationN = currentNpcLocations.N;
    npcLocationO = currentNpcLocations.O;
    userLocation_old = userLocation;
    randIdx = Math.floor(Math.random() * 4) + 1;
}

// 修改 syncGameDataFromVariables 函数
function syncGameDataFromVariables() {
    gameData.userLocation = userLocation;
    gameData.playerTalents = playerTalents;
    gameData.playerStats = playerStats;
    gameData.combatStats = combatStats;
    gameData.equipStats = equipStats;
    gameData.userBackground = userBackground;
    gameData.playerMood = playerMood;
    gameData.martialArts = martialArts;
    gameData.npcFavorability = npcFavorability;
    gameData.weekStartFavorability = weekStartFavorability;  // 新增：周开始好感度快照
    gameData.actionPoints = actionPoints;
    gameData.currentWeek = currentWeek;
    gameData.npcLocations = currentNpcLocations;
    gameData.GameMode = GameMode;
    gameData.difficulty = difficulty;
    gameData.npcVisibility = npcVisibility;
    gameData.npcGiftGiven = npcGiftGiven;
    gameData.textFontLevel = textFontLevel;
    gameData.npcSparred = npcSparred;
    gameData.lastFarmWeek = lastFarmWeek;
    gameData.farmGrid = farmGrid;
    gameData.inventory = inventory;
    gameData.equipment = equipment;
    gameData.learnedSkills = learnedSkills;
    gameData.equippedSkills = equippedSkills;
    gameData.dayNightStatus = dayNightStatus;
    gameData.seasonStatus = seasonStatus;
    gameData.lastUserMessage = lastUserMessage;
    gameData.summary_Small = summary_Small;
    gameData.summary_Week = summary_Week;
    gameData.summary_Backup = summary_Backup;
    gameData.enamor = enamor;
    gameData.newWeek = newWeek;
    gameData.markWeek = markWeek;
    gameData.randomEvent = randomEvent;
    gameData.battleEvent = battleEvent;
    gameData.companionNPC = companionNPC;
    gameData.mapLocation = mapLocation;
    gameData.activeBounty = activeBounty;  // 新增：悬赏任务
    gameData.lastBountyAcceptWeek = lastBountyAcceptWeek;  // 新增：最近接取悬赏任务的周数
    gameData.currentBattleType = currentBattleType;  // 新增：当前战斗类型
    gameData.cgContentEnabled = cgContentEnabled;  // 新增：写回存档
    gameData.compressSummary = compressSummary;    // 新增：写回存档
    gameData.haveEvent = haveEvent;                // 新增：随机事件开关
    gameData.uiStyle = uiStyle;                    // 新增：UI风格
    gameData.layoutMode = layoutMode;              // 新增：屏幕方向（0=竖屏，1=横屏）
    gameData.alchemyDone = alchemyDone;            // 新增：本周是否已炼丹
    gameData.triggeredEvents = triggeredEvents;    // 新增：已触发的特殊事件ID列表
    gameData.currentSpecialEvent = currentSpecialEvent;  // 新增：当前触发的特殊事件ID
    gameData.inputEnable = inputEnable;            // 新增：自由行动输入框可用状态
    gameData.dungeonUnlocked = dungeonUnlocked;
    gameData.dungeonAuthorized = dungeonAuthorized;
    gameData.dungeonAuthorizedDongting = dungeonAuthorizedDongting;
    gameData.dungeonTrialActive = dungeonTrialActive;
    randIdx = Math.floor(Math.random() * 4) + 1;
}

function syncGameDatalastUserMessage() {
    gameData.lastUserMessage = lastUserMessage;
}

function syncGameDatanewWeek() {
    gameData.newWeek = newWeek;
}

// 深度合并函数
function mergeWithDefaults(loadedData, defaultData) {
    // 如果加载的数据是null或undefined，直接返回默认数据
    if (loadedData === null || loadedData === undefined) {
        return structuredClone(defaultData);
    }
    // 如果默认数据不是对象，直接返回加载的数据
    if (typeof defaultData !== 'object' || defaultData === null || Array.isArray(defaultData)) {
        return loadedData;
    }
    // 如果加载的数据不是对象，返回默认数据
    if (typeof loadedData !== 'object' || Array.isArray(loadedData)) {
        return structuredClone(defaultData);
    }
    // 创建结果对象，先复制加载的数据
    const result = {...loadedData};
    // 遍历默认数据的所有key
    for (const key in defaultData) {
        if (defaultData.hasOwnProperty(key)) {
            if (!(key in result)) {
                // 如果key在加载的数据中不存在，添加默认值
                console.log(`版本更新：添加缺失的字段 "${key}"`);
                result[key] = structuredClone(defaultData[key]);
            } else if (typeof defaultData[key] === 'object' && 
                       defaultData[key] !== null && 
                       !Array.isArray(defaultData[key])) {
                // 如果是嵌套对象，递归合并
                result[key] = mergeWithDefaults(result[key], defaultData[key]);
            }
            // 如果key存在且不是对象，保持原值不变
        }
    }
    // 旧存档的 gameData.promptPreset 迁移到 AI 配置（仅顶层 gameData 合并时执行）
    if (typeof defaultGameData !== 'undefined' && defaultData === defaultGameData &&
        typeof apiService !== 'undefined' && apiService.migrateLegacyPromptPreset) {
        apiService.migrateLegacyPromptPreset(result);
    }
    return result;
}

function migrateLegacyEquipStats(gameData, hadEquipStats) {
    if (!gameData) return gameData;
    const equipTotals = calculateEquipStatsFromEquipment(gameData.equipment);
    gameData.equipStats = equipTotals;

    if (!hadEquipStats && gameData.combatStats) {
        const baseAttack = gameData.combatStats.攻击力 - (equipTotals.攻击力 || 0);
        const baseHP = gameData.combatStats.生命值 - (equipTotals.生命值 || 0);
        gameData.combatStats.攻击力 = baseAttack;
        gameData.combatStats.生命值 = baseHP;
    }

    return gameData;
}
// 修改后的 loadOrInitGameData 函数
async function loadOrInitGameData(options = {}) {
    const { source = 'unknown', allowInit = false } = options || {};
    const canInitInRender = !!allowInit && source === 'start-screen';
    const renderFunc = getRenderFunction();

    async function echoRenderLog(message) {
        try {
            const safeMessage = String(message ?? '')
                .replace(/[\r\n]+/g, ' ')
                .replace(/^\s+/, '')
                .replace(/\s+/g, ' ')
                .trim();
            console.log('[JXZ][gameData] ' + safeMessage);
        } catch (_) {}
    }

    function waitMs(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function isPlainObject(value) {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
    }

    function isLegalGameDataObject(value) {
        if (!isPlainObject(value)) return false;
        if (typeof value.userLocation !== 'string') return false;
        if (typeof value.currentWeek !== 'number') return false;
        if (!isPlainObject(value.playerTalents)) return false;
        if (!isPlainObject(value.playerStats)) return false;
        if (!isPlainObject(value.npcLocations)) return false;
        if (!isPlainObject(value.inventory)) return false;
        return true;
    }

    if (!renderFunc) {
        // 独立模式：从 localStorage 加载
        const loaded = storageService.loadAppState();
        gameData = loaded ? mergeWithDefaults(loaded.gameData, defaultGameData) : structuredClone(defaultGameData);
        hydrateVariableSystemFromGameData(gameData);
        summaryHistory = summaryHistoryService.getAll();
        syncVariablesFromGameData();
        enamor = 0; // 对齐 SR：每次页面加载重置（SR 每轮重建 iframe 等效于此）
        if (typeof updateDungeonUI === 'function') updateDungeonUI();
        return;
    }
    const renderer = getCurrentRenderer();
    const maxAttempts = 3;
    const retryDelays = [100, 140];
    const requiredValidStreak = 2;

    let validStreak = 0;
    let sawMissing = false;
    let sawInvalid = false;
    let sawValid = false;
    let stableLoadedData = null;

    await echoRenderLog(`load start source=${source} allowInit=${allowInit} renderer=${renderer}`);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const probe = await renderFunc('/getvar gameData');
        let state = 'invalid';
        let parsed = null;

        if (probe === null || probe === undefined || probe === '') {
            state = 'missing';
            sawMissing = true;
            validStreak = 0;
        } else if (renderer === 'xiaobaiX') {
            // xiaobaiX 理想情况下应直接返回对象，这里不做 JSON.parse
            if (isLegalGameDataObject(probe)) {
                state = 'valid';
                parsed = probe;
            } else {
                state = 'invalid';
            }
        } else {
            try {
                parsed = typeof probe === 'string' ? JSON.parse(probe) : probe;
            } catch (e) {
                parsed = null;
            }
            if (isLegalGameDataObject(parsed)) {
                state = 'valid';
            } else if (parsed === null || parsed === undefined || parsed === '') {
                state = 'missing';
            } else {
                state = 'invalid';
            }
        }

        if (state === 'valid') {
            sawValid = true;
            validStreak += 1;
            stableLoadedData = parsed;
        } else {
            if (state === 'invalid') sawInvalid = true;
            validStreak = 0;
        }

        await echoRenderLog(`probe attempt=${attempt}/${maxAttempts} state=${state} validStreak=${validStreak}`);

        if (validStreak >= requiredValidStreak) {
            break;
        }

        if (attempt < maxAttempts) {
            await waitMs(retryDelays[attempt - 1]);
        }
    }

    if (validStreak >= requiredValidStreak && stableLoadedData) {
        const hadEquipStats = !!(stableLoadedData && typeof stableLoadedData.equipStats === 'object');
        gameData = mergeWithDefaults(stableLoadedData, defaultGameData);
        gameData = migrateLegacyEquipStats(gameData, hadEquipStats);
        if (JSON.stringify(stableLoadedData) !== JSON.stringify(gameData)) {
            console.log('检测到版本更新，正在保存补充后的游戏数据...');
            await renderFunc('/setvar key=gameData ' + JSON.stringify(gameData));
            await echoRenderLog('merge patch applied and writeback done');
        } else {
            await echoRenderLog('merge done without writeback');
        }
    } else if (canInitInRender && sawMissing && !sawInvalid && !sawValid) {
        await renderFunc('/setvar key=gameData ' + JSON.stringify(defaultGameData) +
                    ' | /echo ✅ 游戏数据初始化完成！');
        gameData = structuredClone(defaultGameData);
        await echoRenderLog('init by missing confirmed after retries');
    } else {
        const reason = sawInvalid ? 'invalid_probe' : (sawValid ? 'unstable_valid_probe' : 'missing_but_not_allowed');
        console.warn(`[gameData] skip load/merge/init reason=${reason} (source=${source}, allowInit=${allowInit})`);
        await echoRenderLog(`skip load reason=${reason}`);
        return;
    }

    syncVariablesFromGameData();
    enamor = 0; // 每次初始化或加载完成后重置
    if (typeof updateDungeonUI === 'function') updateDungeonUI();
}

async function saveGameData() {
    const renderFunc = getRenderFunction();
    if (!renderFunc) return;
    if (!renderFunc) {
        // 独立模式：保存到 localStorage
        syncGameDataFromVariableSystem();
        storageService.saveAppState({ gameData: gameData });
        return;
    }
    syncGameDataFromVariables();
    await renderFunc('/setvar key=gameData ' + JSON.stringify(gameData));
}


async function saveLastUserMessage() {
    const renderFunc = getRenderFunction();
    if (!renderFunc) {
        // 独立模式
        syncGameDatalastUserMessage();
        storageService.saveAppState({ gameData: gameData });
        return;
    }
    syncGameDatalastUserMessage();
    await renderFunc('/setvar key=gameData ' + JSON.stringify(gameData));
}

async function saveNewWeek() {
    const renderFunc = getRenderFunction();
    if (!renderFunc) {
        // 独立模式
        syncGameDatanewWeek();
        storageService.saveAppState({ gameData: gameData });
        return;
    }
    syncGameDatanewWeek();
    await renderFunc('/setvar key=gameData ' + JSON.stringify(gameData));
}