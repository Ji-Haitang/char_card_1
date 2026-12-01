import assert from 'node:assert/strict';
import path from 'node:path';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';
import { fixturesRoot, json, launchBrowser, newGameContext, startGame, workspace } from '../scene3d/scripts/test-support.mjs';

const bounty = {
    enemyName: '公开悬赏目标',
    locationName: '伊州',
    description: '公开任务',
    level: 1,
    goldReward: 500,
    reputationReward: 3,
};

async function prepareEncounter(page) {
    await page.evaluate(task => {
        closeModal();
        applyLayoutMode(0);
        GameMode = gameData.GameMode = 1;
        currentWeek = lastBountyAcceptWeek = 2;
        playerStats.金钱 = 1000;
        playerStats.声望 = 50;
        newWeek = 0;
        currentRandomEvent = currentSpecialEvent = null;
        activeBounty = task;
        currentBattleType = 'bounty';
        renderMainText('遇见公开目标。|伊州|09:00|none|none');
        parseLLMResponse({}, currentStoryText);
        doGoToPage(storyPages.length - 1);
        window.bountyReports = [];
        // 在叙事交接点记录派发次数，不用真实账号生成下一轮。
        handleMessageOutput = async report => {
            bountyReports.push(report);
            return false;
        };
    }, bounty);
    await page.waitForSelector('#battle-event-container.show .fight', { visible: true });
}

async function openBattle(page) {
    await page.click('#battle-event-container .fight');
    await page.waitForSelector('#battle-modal', { visible: true });
    const iframe = await page.$('#battle-iframe');
    const battle = await iframe.contentFrame();
    await battle.waitForSelector('#escape', { visible: true });
    return battle;
}

async function exerciseOverlay(page, battle) {
    // 战斗页占满容器，用 DOM 事件单验宿主遮罩监听；iframe 按钮另走真实点击。
    page.removeAllListeners('dialog');
    for (const confirmExit of [false, true]) {
        page.once('dialog', async dialog => {
            if (confirmExit) await dialog.accept();
            else await dialog.dismiss();
        });
        await page.$eval('#battle-modal', modal => modal.click());
        if (!confirmExit) {
            assert.equal(await page.$eval('#battle-modal', modal => modal.checkVisibility()), true);
            await battle.click('#escape');
            await battle.click('#exit-battle-overlay .btn-cancel');
            assert.deepEqual(await page.evaluate(() => activeBounty), bounty);
            assert.equal(await page.evaluate(() => bountyReports.length), 0);
        }
    }
}

async function readOutcome(page) {
    // 无新事件的后记须让下一次正常行动继续；悬赏来源泄漏会再次造出同一个敌人。
    return page.evaluate(() => {
        const encounterAtExit = {
            enemy: currentBattleEvent?.敌方信息?.名称 ?? null,
            source: currentBattleType,
        };
        parseLLMResponse({}, currentStoryText);
        return {
            encounterAtExit,
            active: activeBounty,
            usedWeek: lastBountyAcceptWeek,
            money: playerStats.金钱,
            reputation: playerStats.声望,
            enemy: currentBattleEvent?.敌方信息?.名称 ?? null,
            battle: battleEvent,
            input: inputEnable,
            reports: bountyReports.length,
        };
    });
}

async function reopenAfterEncounter(page, expectedOrder) {
    const id = await page.evaluate(() => storageService.createSave('悬赏退出后'));
    const url = new URL(page.url());
    url.searchParams.set('intent', 'loadSave');
    url.searchParams.set('saveId', id);
    await page.goto(url.href, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__scene3dTest?.initDone);
    const restored = await page.evaluate(() => ({
        order: activeBounty,
        source: currentBattleType,
        card: currentBattleEvent,
        input: inputEnable,
        usedWeek: lastBountyAcceptWeek,
    }));
    assert.deepEqual(restored, { order: expectedOrder, source: null, card: null, input: 1, usedWeek: 2 });
}

const server = await startTestServer({ gameRoot: workspace });
let browser;
const failures = [];
try {
    browser = await launchBrowser();
    for (const action of ['avoid', 'overlay', 'quit', 'victory', 'next-event']) {
        const session = await newGameContext(browser, server, {
            payload: await json(path.join(fixturesRoot, 'saves/map.json')),
            channel: 'public-bounty-' + action,
            viewport: { width: 720, height: 900 },
            scene3dPreferences: { schema: 2, enabled: false },
        });
        try {
            const page = session.page;
            page.setDefaultTimeout(6500);
            await startGame(session, server);
            await prepareEncounter(page);
            if (action === 'next-event') {
                await page.evaluate(() => {
                    handleMessageOutput = async report => {
                        bountyReports.push(report);
                        currentBattleType = 'event';
                        currentRandomEvent = { 事件类型: '战斗事件', 事件描述: '桥头切磋', 敌方信息: { 名称: '桥头弟子' } };
                        displayBattleEvent(currentRandomEvent);
                        inputEnable = 0;
                        updateFreeActionInputState();
                        return true;
                    };
                });
            }
            if (action === 'avoid') {
                await page.click('#battle-event-container .flee');
            } else {
                const battle = await openBattle(page);
                if (action === 'overlay') {
                    await exerciseOverlay(page, battle);
                } else if (action === 'quit') {
                    await battle.click('#escape');
                    await battle.click('#exit-battle-overlay .btn-danger');
                } else {
                    // 只替代战斗引擎的胜利结果；从真实子页发两次，主游戏只可结算一次。
                    await battle.evaluate(() => {
                        parent.postMessage({ type: 'battle-exit', result: 'victory' }, '*');
                        parent.postMessage({ type: 'battle-exit', result: 'victory' }, '*');
                    });
                }
                await page.waitForSelector('#battle-modal', { hidden: true });
            }
            if (action === 'next-event') {
                const next = await page.evaluate(() => [currentBattleType, currentBattleEvent?.敌方信息?.名称, inputEnable, bountyReports.length]);
                assert.deepEqual(next, ['event', '桥头弟子', 0, 1]);
                console.log('旧胜利回执不结算下一场，保留新事件的行动锁');
                continue;
            }
            const outcome = await readOutcome(page);
            console.log(action, outcome);
            assert.deepEqual(outcome, {
                encounterAtExit: { enemy: null, source: null },
                active: action === 'avoid' ? bounty : null,
                usedWeek: 2,
                money: action === 'victory' ? 1500 : 1000,
                reputation: action === 'victory' ? 53 : 50,
                enemy: null,
                battle: 0,
                input: 1,
                reports: 1,
            });
            await reopenAfterEncounter(page, outcome.active);
            console.log(action, '重开命名存档：接单与额度正确，无旧战斗卡，行动可用');
        } catch (error) {
            console.error(action, error.message);
            failures.push(error);
        } finally {
            await session.close();
        }
    }
} finally {
    await browser?.close();
    await server.close();
}
if (failures.length) throw new AggregateError(failures, '悬赏退出未满足玩家契约');
