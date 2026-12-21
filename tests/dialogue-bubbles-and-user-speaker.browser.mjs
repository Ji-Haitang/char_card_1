import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace } from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const portrait = { width: 375, height: 822, isMobile: true, hasTouch: true };
const landscape = { width: 1280, height: 720, isMobile: false, hasTouch: false };
const captureDir = process.env.CAPTURE_DIR ? path.resolve(workspace, process.env.CAPTURE_DIR) : null;

const rawScript = [
    '晨雾漫过青石演武场，竹叶上的露珠顺着风声坠落。【NARRATOR；平叙】|演武场|09:00|萧白瑚:平静;洞庭君:平静|none',
    '「喂！站在这儿发什么呆？今日晨练可还没开始呢！」【D；轻快】|演武场|09:01|萧白瑚:微笑;洞庭君:平静|none',
    '「刚听见山门那边有动静，过来瞧瞧情况。」【USER；平叙】|演武场|09:02|萧白瑚:微笑;洞庭君:平静|none',
    '「让一让，借过！茶水烫着呢！」【UNKNOWN；急促】|演武场|09:03|萧白瑚:平静;洞庭君:平静|none',
    '「无妨，只是外门弟子送晨茶来了，先收收心神。」【B；沉稳】|演武场|09:03|萧白瑚:平静;洞庭君:微笑|none',
    '三人沿着廊下往厅堂走去，远处的钟声刚刚敲过第三响。【NARRATOR；平叙】|演武场|09:04|萧白瑚:平静;洞庭君:平静|none',
    '「那正好，喝完这盏茶我们再去试试新剑招。」【USER；轻快】|演武场|09:05|萧白瑚:微笑;洞庭君:平静|none',
].join('\n');

const themes = [
    { name: 'ancient', id: 0 },
    { name: 'flat', id: 1 },
    { name: 'pixel', id: 2 },
];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function setUiStyle(page, theme) {
    await page.evaluate(id => {
        applyUIStyle(id);
        if (typeof stageStory !== 'undefined' && stageStory.reading()) {
            const line = document.querySelector('.stage-line');
            const storyText = document.getElementById('story-text');
            if (line && storyText) {
                const font = getComputedStyle(storyText);
                line.style.fontFamily = font.fontFamily;
            }
        }
    }, theme.id);
    await sleep(140);
}

const server = await startTestServer({ gameRoot: workspace });
let browser;
let session;
try {
    if (captureDir) await fs.mkdir(captureDir, { recursive: true });
    browser = await launchBrowser();
    session = await newGameContext(browser, server, {
        payload: await json(path.join(fixturesRoot, 'saves/map.json')),
        channel: 'dialogue-bubbles',
        viewport: portrait,
    });
    await startGame(session, server);
    const page = session.page;
    await page.waitForFunction(() => document.body.classList.contains('layout-portrait') || document.body.classList.contains('layout-landscape'));
    await sleep(150);

    // 1. 注入带标记台本（不开启 TTS / 无 roundSpeech），验证竖屏三套主题气泡与布局
    await page.evaluate(script => {
        closeModal();
        gameData.playerName = '云无衣';
        layoutMode = 0;
        applyLayoutMode(0);
        GameMode = 0;
        const clean = stripInlineSpeechMarkers(script);
        const plan = presentationPlan.captureCurrent(clean, 'committed');
        storageService.appendUIConversation({
            id: 'verify-dialogue-turn-1',
            role: 'assistant',
            content: clean,
            week: currentWeek,
            createdAt: Date.now(),
            presentationPlan: plan,
            speakerSource: { version: 'script-v1', rawSource: script, sourceHash: plan.sourceHash },
        });
        renderMainText(clean, { rawSource: script });
        galPresentation.exit({ curtain: false });
        currentPage = 0;
        isStoryExpanded = false;
        updateStoryDisplay();
    }, rawScript);

    for (const theme of themes) {
        const themeName = theme.name;
        await setUiStyle(page, theme);
        // 切到展开态先检查全量元素（含旁白、两位 NPC、主角），再切回分页态检验合页不溢页
        const expandedMetrics = await page.evaluate(() => {
            isStoryExpanded = true;
            updateStoryDisplay();
            const root = document.getElementById('story-text');
            const rootRect = root.getBoundingClientRect();
            const rows = Array.from(root.querySelectorAll('.story-dialogue-row'));
            const plainParagraphs = Array.from(root.children).filter(el => !el.classList.contains('story-dialogue-row'));
            return {
                rootRect: { left: rootRect.left, right: rootRect.right, width: rootRect.width },
                plainCount: plainParagraphs.length,
                rows: rows.map(row => {
                    const bubble = row.querySelector('.story-dialogue-bubble');
                    const speaker = row.querySelector('.story-dialogue-speaker');
                    const body = row.querySelector('.story-dialogue-body');
                    const br = bubble.getBoundingClientRect();
                    const sr = speaker?.getBoundingClientRect() || {};
                    const tr = body.getBoundingClientRect();
                    const bs = getComputedStyle(bubble);
                    const ss = speaker ? getComputedStyle(speaker) : {};
                    const face = speaker && getComputedStyle(speaker, '::before').backgroundImage;
                    return {
                        speakerId: row.dataset.speaker,
                        isUser: row.classList.contains('story-dialogue-user'),
                        isNpc: row.classList.contains('story-dialogue-npc'),
                        speakerText: speaker?.textContent.trim(), face,
                        bodyText: body.textContent.trim(),
                        bubbleRect: { left: br.left, right: br.right, top: br.top, bottom: br.bottom, width: br.width },
                        speakerRect: { left: sr.left, right: sr.right, top: sr.top, bottom: sr.bottom },
                        bodyRect: { left: tr.left, right: tr.right, top: tr.top, bottom: tr.bottom },
                        borderRadius: bs.borderRadius,
                        speakerColor: ss.color,
                        speakerFont: ss.fontFamily,
                    };
                }),
            };
        });

        assert.equal(expandedMetrics.plainCount, 2, `${themeName}: two narration lines remain non-bubble paragraphs`);
        assert.equal(expandedMetrics.rows.length, 5, `${themeName}: five dialogue lines wrapped in bubbles`);

        const npcRow = expandedMetrics.rows[0];
        const userRow = expandedMetrics.rows[1];
        const [, , anon, npc2Row] = expandedMetrics.rows;
        assert.equal(anon.speakerId, 'UNKNOWN');
        assert.equal(anon.speakerText, undefined);
        assert.match(anon.bodyText, /借过/);
        assert.ok(Math.abs(anon.bubbleRect.left - npcRow.bubbleRect.left) < 2);
        assert.equal(npcRow.isNpc, true, `${themeName}: NPC row has npc class`);
        assert.equal(await page.$('#story-text :is(.speech-bubble-play,.speech-bubble-slot)'), null, `${themeName}: unvoiced bubbles have no audio control or spacer`);
        assert.equal(npcRow.speakerText, '萧白瑚', `${themeName}: NPC bubble labeled with NPC name`);
        assert.equal(npc2Row.speakerText, '洞庭君', `${themeName}: second NPC bubble labeled with second NPC name`);
        assert.equal(userRow.isUser, true, `${themeName}: USER row has user class`);
        assert.equal(userRow.speakerText, '云无衣', `${themeName}: USER bubble labeled with playerName`);

        // 验证微信式左右布局：NPC 靠左右边留白，User 靠右左边留白
        const leftGapNpc = npcRow.bubbleRect.left - expandedMetrics.rootRect.left;
        const rightGapNpc = expandedMetrics.rootRect.right - npcRow.bubbleRect.right;
        assert.ok(rightGapNpc > leftGapNpc + 20, `${themeName}: NPC bubble sits left with right margin (left=${leftGapNpc}, right=${rightGapNpc})`);

        const leftGapUser = userRow.bubbleRect.left - expandedMetrics.rootRect.left;
        const rightGapUser = expandedMetrics.rootRect.right - userRow.bubbleRect.right;
        assert.ok(leftGapUser > rightGapUser + 20, `${themeName}: USER bubble sits right with left margin (left=${leftGapUser}, right=${rightGapUser})`);

        // 验证说话人名签在每个气泡框左上
        for (const r of [npcRow, userRow]) {
            assert.ok(r.speakerRect.top >= r.bubbleRect.top - 1, `${themeName}: speaker inside bubble top`);
            assert.ok(r.speakerRect.bottom <= r.bodyRect.top + 2, `${themeName}: speaker sits above body text`);
            assert.ok((r.isUser ? r.bubbleRect.right - r.speakerRect.right : r.speakerRect.left - r.bubbleRect.left) < 24, `${themeName}: speaker aligned to outer edge`);
        }

        if (themeName === 'pixel') {
            for (const row of [userRow, npcRow, npc2Row]) assert.match(row.face, /dialogue-faces/);
            assert.equal(npcRow.borderRadius, '0px', 'pixel NPC bubble uses sharp 0px corners');
            assert.equal(userRow.borderRadius, '0px', 'pixel USER bubble uses sharp 0px corners');
        }

        // 切回竖屏分页态并校验无溢出
        await page.evaluate(() => {
            isStoryExpanded = false;
            currentPage = 0;
            updateStoryDisplay();
        });
        await sleep(120);
        const overflow = await page.evaluate(() => {
            const wrapper = document.querySelector('.story-content-wrapper');
            return { scrollHeight: wrapper.scrollHeight, clientHeight: wrapper.clientHeight };
        });
        assert.ok(overflow.scrollHeight <= overflow.clientHeight + 4,
            `${themeName}: portrait spread fits without overflow (${overflow.scrollHeight} <= ${overflow.clientHeight})`);

        if (captureDir) {
            await page.evaluate(() => document.fonts.ready.then(() => true));
            await sleep(650);
            await page.screenshot({ path: path.join(captureDir, `portrait-${themeName}.png`) });
        }
    }

    // 2. 独立横屏上下文，验证三种主题下主角（USER）左侧名签与 NPC 样式完全一致
    await session.context.close();
    session = await newGameContext(browser, server, {
        payload: await json(path.join(fixturesRoot, 'saves/map.json')),
        channel: 'dialogue-bubbles-landscape',
        viewport: landscape,
    });
    await startGame(session, server);
    const lPage = session.page;
    await lPage.waitForFunction(() => document.body.classList.contains('layout-portrait') || document.body.classList.contains('layout-landscape'));
    await sleep(150);

    await lPage.evaluate(script => {
        closeModal();
        gameData.playerName = '云无衣';
        layoutMode = 1;
        applyLayoutMode(1);
        GameMode = 0;
        const clean = stripInlineSpeechMarkers(script);
        const plan = presentationPlan.captureCurrent(clean, 'committed');
        storageService.appendUIConversation({
            id: 'verify-dialogue-turn-land',
            role: 'assistant',
            content: clean,
            week: currentWeek,
            createdAt: Date.now(),
            presentationPlan: plan,
            speakerSource: { version: 'script-v1', rawSource: script, sourceHash: plan.sourceHash },
        });
        renderMainText(clean, { rawSource: script });
    }, rawScript);
    await sleep(300);

    for (const theme of themes) {
        const themeName = theme.name;
        await setUiStyle(lPage, theme);

        // 回到第 0 句（旁白）
        await lPage.evaluate(() => {
            if (!stageStory.reading()) stageStory.open();
            for (let i = 0; i < 10; i++) stageStory.step(-1);
        });
        await sleep(150);

        const readStageSpeaker = () => lPage.evaluate(() => {
            const line = document.querySelector('.stage-line');
            const sp = line?.querySelector('.stage-speaker');
            const p = line?.querySelector('p');
            const cs = sp ? getComputedStyle(sp) : null;
            return {
                text: p?.textContent?.trim() || '',
                hidden: sp ? sp.hidden : true,
                label: sp?.textContent?.trim() || '',
                datasetSpeaker: sp?.dataset?.speaker || '',
                style: cs ? {
                    fontFamily: cs.fontFamily,
                    fontSize: cs.fontSize,
                    fontWeight: cs.fontWeight,
                    color: cs.color,
                    backgroundColor: cs.backgroundColor,
                    borderTopColor: cs.borderTopColor,
                    borderRadius: cs.borderRadius,
                    letterSpacing: cs.letterSpacing,
                } : null,
            };
        });

        const narrationState = await readStageSpeaker();
        assert.equal(narrationState.hidden, true, `${themeName}: landscape narration hides .stage-speaker`);

        // 前进到萧白瑚台词
        let npcState = null;
        for (let i = 0; i < 6; i++) {
            await lPage.evaluate(() => stageStory.step(1));
            await sleep(120);
            const cur = await readStageSpeaker();
            if (cur.datasetSpeaker === 'D') { npcState = cur; break; }
        }
        assert.ok(npcState && !npcState.hidden, `${themeName}: landscape NPC line shows .stage-speaker`);
        assert.equal(npcState.label, '萧白瑚', `${themeName}: landscape NPC label matches`);

        // 继续前进到主角（USER）台词
        let userState = null;
        for (let i = 0; i < 6; i++) {
            await lPage.evaluate(() => stageStory.step(1));
            await sleep(120);
            const cur = await readStageSpeaker();
            if (cur.datasetSpeaker === 'USER') { userState = cur; break; }
        }
        assert.ok(userState && !userState.hidden, `${themeName}: landscape USER line shows .stage-speaker`);
        assert.equal(userState.label, '云无衣', `${themeName}: landscape USER label shows playerName`);
        assert.deepEqual(userState.style, npcState.style, `${themeName}: landscape USER speaker style aligns identically with NPC`);

        if (captureDir) {
            await lPage.screenshot({ path: path.join(captureDir, `landscape-user-${themeName}.png`) });
        }
        await lPage.evaluate(() => stageStory.step(1));
        await sleep(350);
        const unknown = await readStageSpeaker();
        assert.match(unknown.text, /借过/);
        assert.ok(unknown.hidden, `${themeName}: UNKNOWN has no speaker label`);
        if (captureDir) await lPage.screenshot({path:path.join(captureDir, `landscape-unknown-${themeName}.png`)});
    }

    console.log('PASS dialogue-bubbles-and-user-speaker.browser.mjs');
} finally {
    await session?.context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await server.close();
}
