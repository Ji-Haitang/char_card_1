import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { launchBrowser, newGameContext, startGame, json, fixturesRoot, workspace } from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const outputDir = path.join(workspace, 'tests', 'ui-visual', 'pixel-fixes');
await mkdir(outputDir, { recursive: true });

const server = await startTestServer({ gameRoot: workspace });
const browser = await launchBrowser();
let session;
try {
    session = await newGameContext(browser, server, {
        payload: await json(path.join(fixturesRoot, 'saves/map.json')),
        channel: 'stage-edit-viewport',
        style: 2,
        viewport: { width: 844, height: 390, isMobile: true, hasTouch: true },
    });
    const p = session.page;
    await startGame(session, server);
    await p.evaluate(() => {
        applyUIStyle(2);
        closeModal();
        applyLayoutMode(1);
        renderMainText('公开画面。|山门|10:00|破阵子:平静|none');
        updateStoryDisplay();
        stageStory.open();
    });
    await p.screenshot({ path: path.join(outputDir, 'landscape-before-input-844x390.png') });
    assert.equal(await p.$eval('body', el => el.classList.contains('ui-style-pixel')), true, 'fixture must use pixel theme');
    const dialogue = await p.$eval('.stage-line p', el => ({
        height: el.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(el).lineHeight),
    }));
    assert.ok(dialogue.height >= 2 * dialogue.lineHeight - 1, 'even a single dialogue line reserves two lines');
    const assertInputRows = async () => {
        const sizes = await p.evaluate(() => {
            const input = document.getElementById('free-action-input');
            const style = getComputedStyle(input);
            return {
                contentHeight: input.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
                lineHeight: parseFloat(style.lineHeight),
                clientHeight: input.clientHeight,
                scrollHeight: input.scrollHeight,
                inputHeight: input.getBoundingClientRect().height,
                buttonHeights: ['regenerate-btn', 'free-action-send-btn'].map(id => document.getElementById(id).getBoundingClientRect().height),
            };
        });
        assert.ok(sizes.contentHeight >= 2 * sizes.lineHeight - 1, 'two complete input lines fit inside the themed borders');
        assert.ok(sizes.scrollHeight <= sizes.clientHeight + 1, 'two input lines do not need scrolling');
        assert.ok(sizes.buttonHeights.every(h => h < sizes.inputHeight), 'send and regenerate keep their single-line height');
    };
    const stageSize = () => p.$eval('#main-viewport', el => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
    });
    const before = await stageSize();
    await p.click('#stage-input');
    await p.type('#free-action-input', 'public draft');
    await p.keyboard.down('Shift');
    await p.keyboard.press('Enter');
    await p.keyboard.up('Shift');
    await p.type('#free-action-input', 'second line');
    await assertInputRows();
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
    await assertInputRows();
    const bar = await p.$eval('.stage-editing', el => el.getBoundingClientRect().toJSON());
    assert.ok(bar.width >= before.width && bar.y + bar.height <= 151);
    const scenePeek = await p.evaluate(() => {
        const image = document.querySelector('#main-viewport .stage-story-layers img');
        const clip = document.querySelector('.container').getBoundingClientRect();
        const imageRect = image?.getBoundingClientRect();
        return { exposedHeight: document.querySelector('.stage-editing').getBoundingClientRect().top - clip.top,
            imageLoaded: !!image?.complete && image.naturalWidth > 0,
            imageVisibleAboveDock: !!imageRect && imageRect.bottom > clip.top && imageRect.top < document.querySelector('.stage-editing').getBoundingClientRect().top };
    });
    assert.ok(scenePeek.exposedHeight >= 32, 'short landscape keyboard must leave a visible scene strip above the dock');
    assert.equal(scenePeek.imageLoaded, true, 'scene artwork remains loaded while editing');
    assert.equal(scenePeek.imageVisibleAboveDock, true, 'scene artwork must remain visible above the dock');
    await p.screenshot({ path: path.join(outputDir, 'landscape-input-keyboard-844x150.png') });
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
    assert.equal(await p.$eval('#free-action-input', el => el.value), 'public draft\nsecond line');
} finally {
    if (session) await session.close();
    await browser.close();
    await server.close();
}
