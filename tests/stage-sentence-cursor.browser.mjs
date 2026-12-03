import assert from 'node:assert/strict';
import { withPublicRound } from './voice-route-candidate.browser.mjs';
import path from 'node:path';
import { launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace, assertSessionSafe } from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const server = await startTestServer({ gameRoot: workspace });
const browser = await launchBrowser();
let session;
try {
    session = await newGameContext(browser, server, {
        payload: await json(path.join(fixturesRoot, 'saves/map.json')),
        channel: 'public-sentence-cursor',
        viewport: { width: 844, height: 390 }
    });
    const page = session.page;
    await startGame(session, server);
    await page.evaluate(() => {
        closeModal();
        applyLayoutMode(1);
        const source = '甲🐉。乙。丙。|山门|09:00|萧白瑚:平静|none';
        renderMainText(source);
        storageService.replaceUIConversation([{
            id: 'public-history', role: 'assistant', content: '旧回合。'
        }, {
            id: 'public-sentence', role: 'assistant', content: source,
            presentationPlan: presentationPlan.captureCurrent(source, 'committed', '')
        }]);
        stageStory.reset();
        stageStory.open();
    });
    const sentence = () => page.$eval('.stage-line p', el => el.textContent);
    assert.equal(await sentence(), '甲🐉。');
    await page.click('.stage-line button:last-child');
    const saved = await page.evaluate(() => structuredClone(gameData.presentationCursor));
    assert.equal(saved.unitIndex, 0);
    assert.equal(saved.frameOffset, 4);
    await page.click('.stage-line button:last-child');
    assert.equal(await sentence(), '丙。');
    // 丢弃舞台内存并装回序列化游标；两次阅读都停在同一计划段。
    await page.evaluate(cursor => {
        applyLayoutMode(0);
        stageStory.reset();
        gameData.presentationCursor = cursor;
        applyLayoutMode(1);
        stageStory.open();
    }, saved);
    assert.equal(await sentence(), '乙。');
    await page.click('#stage-full');
    await page.click('#story-prev-btn');
    assert.equal(await page.evaluate(() => storyHistoryOffset), 1);
    assert.deepEqual(await page.evaluate(() => gameData.presentationCursor), saved);
    await page.click('#story-next-btn');
    await page.click('#stage-full');
    assert.equal(await sentence(), '乙。');
    await page.evaluate(() => {
        stageStory.reset();
        delete gameData.presentationCursor.frameOffset;
        stageStory.open();
    });
    assert.equal(await sentence(), '甲🐉。');
    assertSessionSafe(session, server, 'public-sentence-cursor');
    console.log('甲🐉。→乙。→丙。；重开乙，旧游标回甲。');
} finally {
    if (session) await session.close();
    await browser.close();
    await server.close();
}

const lines = [
    '甲。乙。丙。【NARRATOR；平叙】|山门|12:00|none|none',
    '「好。」【D；平静】|山门|12:01|萧白瑚:平静|none'
];
async function checkNamedSave(page, send, moveAfterSave) {
    await send();
    await page.click('.stage-line button:last-child');
    await page.click('.stage-line button:last-child');
    assert.equal(await page.$eval('.stage-line p', el => el.textContent), '丙。');
    const slot = await page.evaluate(() => storageService.createSave('公开游标'));
    if (moveAfterSave) {
        // 当前会话退回甲，命名档仍在丙；加载必须以所选存档为准。
        await page.click('.stage-line button:first-child');
        await page.click('.stage-line button:first-child');
    }
    const url = new URL(page.url());
    url.searchParams.set('intent', 'loadSave');
    url.searchParams.set('saveId', slot);
    await page.goto(url.href);
    await page.waitForFunction(() => window.__scene3dTest?.initDone);
    await page.evaluate(() => {
        closeModal();
        applyLayoutMode(1);
    });
    assert.equal(await page.evaluate(() => gameData.presentationCursor?.frameOffset), 4, '重进应从所选命名档取回丙句位置');
    assert.equal(await page.$eval('.stage-line p', el => el.textContent), '丙。');
}

// 每轮重建隔离存储，五次在保存返回后立即导航，再单验同文异游标。
for (let run = 1; run <= 6; run++) {
    await withPublicRound(lines, (page, send) => checkNamedSave(page, send, run === 6));
    console.log(`命名档重开 ${run}/6：丙。`);
}
