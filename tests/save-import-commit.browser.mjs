import assert from 'node:assert/strict';
import path from 'node:path';
import { fixturesRoot, json, launchBrowser, newGameContext, startGame, workspace } from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const server = await startTestServer({ gameRoot: workspace });
let browser;
let session;
try {
    browser = await launchBrowser();
    const file = path.join(fixturesRoot, 'saves/map.json');
    session = await newGameContext(browser, server, { payload: await json(file), channel: 'import-commit' });
    const page = session.page;
    await startGame(session, server);
    const title = new URL('start-screen-noST.html', page.url()).href;
    await page.goto(title);
    await page.locator('[data-action="load"]').click();
    await page.waitForSelector('#btn-import-save-start');
    await page.evaluate(async () => {
        await storageService.init();
        // 真实写事务暂时占用库，让导入等到它释放。只观察玩家能打开的目录和页面。
        const db = await idbStorage.open();
        const store = db.transaction('keyval', 'readwrite').objectStore('keyval');
        window.holdImport = true;
        function hold() {
            if (window.holdImport) store.get('saveIndex').onsuccess = hold;
        }
        hold();
        const original = storageService.importSavePayload;
        storageService.importSavePayload = function (payload) {
            window.importStarted = true;
            return original(payload);
        };
    });
    const before = await page.evaluate(() => storageService.listSaves().length);
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.click('#btn-import-save-start')]);
    await chooser.accept([file]);
    await page.waitForFunction(() => window.importStarted || !location.pathname.endsWith('start-screen-noST.html'));
    assert.equal(new URL(page.url()).pathname, new URL(title).pathname, '写入未完成，不能离开选档页');
    assert.equal(await page.evaluate(() => storageService.listSaves().length), before, '未提交的目录项不可见');
    await page.evaluate(() => { window.holdImport = false; });
    await page.waitForFunction(() => window.__scene3dTest?.initDone);
    const state = await page.evaluate(() => {
        const rows = storageService.listSaves();
        return { count: rows.length, complete: !!storageService.loadSave(rows.at(-1).id)?.gameData };
    });
    assert.deepEqual(state, { count: before + 1, complete: true });

    const aborted = await page.evaluate(async () => {
        const previous = storageService.listSaves().length;
        const previousKeys = await idbStorage.getAllKeys();
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
            if (key === 'saveIndex') this.transaction.abort();
            return put.call(this, value, key);
        };
        let rejected = false;
        try {
            await storageService.importSavePayload({ gameData: { currentWeek: 87 }, saveName: '公开失败夹具' });
        } catch { rejected = true; }
        finally { IDBObjectStore.prototype.put = put; }
        const afterKeys = await idbStorage.getAllKeys();
        return { rejected, visible: storageService.listSaves().length - previous,
            orphan: afterKeys.filter(k => k.startsWith('save_') && !previousKeys.includes(k)).length };
    });
    assert.deepEqual(aborted, { rejected: true, visible: 0, orphan: 0 });
    const concurrent = await page.evaluate(async () => {
        const imported = await Promise.all([81, 82].map(currentWeek =>
            storageService.importSavePayload({ gameData: { currentWeek }, saveName: '公开并发导入' })
        ));
        const durable = await idbStorage.get('saveIndex');
        return { distinct: new Set(imported).size, bothListed: imported.every(id => durable.some(row => row.id === id)) };
    });
    assert.deepEqual(concurrent, { distinct: 2, bothListed: true });
    console.log('导入等待真实 IDB 提交才跳转；重开命中；目录写中止无假目录或孤立正文，并发导入不覆盖目录。');
} finally {
    await session?.close();
    await browser?.close();
    await server.close();
}
