import assert from 'node:assert/strict';
import path from 'node:path';
import { launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace } from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const server = await startTestServer({ gameRoot: workspace });
const browser = await launchBrowser();
let session;
try {
    session = await newGameContext(browser, server, {
        payload: await json(path.join(fixturesRoot, 'saves/map.json')),
        channel: 'stage-edit-viewport',
        viewport: { width: 844, height: 390, isMobile: true, hasTouch: true },
    });
    const p = session.page;
    await startGame(session, server);
    await p.evaluate(() => {
        closeModal();
        applyLayoutMode(1);
        renderMainText('公开画面。|山门|10:00|破阵子:平静|none');
        updateStoryDisplay();
        stageStory.open();
    });
    const stageSize = () => p.$eval('#main-viewport', el => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
    });
    const before = await stageSize();
    await p.click('#stage-input');
    await p.type('#free-action-input', 'public draft');
    // 模拟横屏软键盘占据下半屏，只替换可视高度，不修改游戏布局函数。
    await p.evaluate(() => {
        Object.defineProperty(visualViewport, 'height', { configurable: true, value: 150 });
        visualViewport.dispatchEvent(new Event('resize'));
    });
    assert.deepEqual(await stageSize(), before, '键盘只能裁切画面，不能缩小舞台');
    const controls = await p.evaluate(() => {
        return ['free-action-input', 'free-action-send-btn', 'stage-input'].map(id => {
            const el = document.getElementById(id);
            const r = el.getBoundingClientRect();
            return { id, x: r.left, y: r.top, width: r.width, bottom: r.bottom,
                reachable: el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) };
        });
    });
    // 部分宿主还会收缩布局视口，此时 100dvh 同样会变化。
    await p.setViewport({ isMobile: true, hasTouch: true, width: 844, height: 150 });
    assert.deepEqual(await stageSize(), before);
    const bar = await p.$eval('.stage-editing', el => el.getBoundingClientRect().toJSON());
    assert.ok(bar.width >= before.width && bar.y + bar.height <= 151);
    const rootColor = await p.$eval('html', el => getComputedStyle(el).webkitTapHighlightColor);
    assert.equal(rootColor, 'rgba(0, 0, 0, 0)');
    const tapColor = await p.$eval('#free-action-send-btn', el => getComputedStyle(el).webkitTapHighlightColor);
    assert.equal(tapColor, 'rgba(0, 0, 0, 0)');
    console.log({ stage: before, bar, controls });
    assert.ok(controls.every(c => c.y >= 0 && c.bottom <= 151 && c.reachable));
    assert.ok(controls[0].width > 844 / 3, '输入栏应利用两侧空白');
    await p.click('#stage-input');
    await p.evaluate(() => {
        delete visualViewport.height;
    });
    await p.setViewport({ isMobile: true, hasTouch: true, width: 844, height: 390 });
    assert.deepEqual(await stageSize(), before);
    await p.click('#stage-input');
    assert.equal(await p.$eval('#free-action-input', el => el.value), 'public draft');
} finally {
    if (session) await session.close();
    await browser.close();
    await server.close();
}
