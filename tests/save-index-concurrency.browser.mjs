import assert from 'node:assert/strict';
import path from 'node:path';
import { fixturesRoot, json, launchBrowser, newGameContext, startGame, workspace, assertSessionSafe } from '../scene3d/scripts/test-support.mjs';
import { startTestServer } from '../scene3d/scripts/test-server.mjs';

const server = await startTestServer({ gameRoot: workspace });
let browser;
let session;
try {
    browser = await launchBrowser();
    for (const method of ['importSavePayload', 'createSave']) {
        for (const order of ['save-first', 'delete-first']) {
            session = await newGameContext(browser, server, {
                payload: await json(path.join(fixturesRoot, 'saves/map.json')),
                channel: method + '-' + order
            });
            await startGame(session, server);
            const page = session.page;
            const result = await page.evaluate(async ({ method, order }) => {
                const old = storageService.listSaves()[0].id;
                const db = await idbStorage.open();
                const store = db.transaction('keyval', 'readwrite').objectStore('keyval');
                let hold = true;
                const keep = () => { if (hold) store.get('saveIndex').onsuccess = keep; };
                keep();
                const operation = order === 'save-first' ? 'appendIndexedRecord' : 'removeIndexedRecord';
                const original = idbStorage[operation];
                let entered = false;
                idbStorage[operation] = (...args) => { entered = true; return original(...args); };
                const save = () => method === 'createSave'
                    ? storageService.createSave('公开手动保存并发夹具')
                    : storageService.importSavePayload({ saveName: '公开导入并发夹具', gameData: { currentWeek: 87 } });
                let saving;
                let deleting;
                try {
                    if (order === 'save-first') saving = save();
                    else deleting = storageService.deleteSave(old);
                    const deadline = performance.now() + 10000;
                    while (!entered) {
                        if (performance.now() > deadline) throw new Error('存档事务未开始');
                        await new Promise(resolve => setTimeout(resolve, 0));
                    }
                    if (order === 'save-first') deleting = storageService.deleteSave(old);
                    else saving = save();
                } finally {
                    hold = false;
                }
                const [saved] = await Promise.all([saving, deleting]);
                idbStorage[operation] = original;
                const durable = await idbStorage.get('saveIndex');
                return {
                    saved,
                    cacheIds: storageService.listSaves().map(row => row.id),
                    durableIds: durable.map(row => row.id),
                    oldPayloadExists: !!(await idbStorage.get(old)),
                    newPayloadExists: !!(await idbStorage.get(saved)),
                    oldCacheExists: !!storageService.loadSave(old)
                };
            }, { method, order });
            assert.deepEqual(result.cacheIds, [result.saved], method + ' ' + order + ': 缓存目录应只保留新槽');
            assert.deepEqual(result.durableIds, [result.saved], method + ' ' + order + ': 持久化目录应只保留新槽');
            assert.equal(result.oldPayloadExists, false);
            assert.equal(result.oldCacheExists, false);
            assert.equal(result.newPayloadExists, true);
            await page.goto(new URL('start-screen-noST.html', page.url()).href);
            const reopened = await page.evaluate(async () => {
                await storageService.init();
                return storageService.listSaves().map(row => ({ id: row.id, complete: !!storageService.loadSave(row.id)?.gameData }));
            });
            assert.deepEqual(reopened, [{ id: result.saved, complete: true }], '重新打开选档页仍能读到新槽');
            assertSessionSafe(session, server, method + '-' + order);
            console.log(method + ' / ' + order + ': 缓存、正文、目录和重新打开结果一致');
            await session.close();
            session = null;
        }
    }

    for (const method of ['importSavePayload', 'createSave']) {
        const channel = 'cross-tab-' + method;
        session = await newGameContext(browser, server, {
            payload: await json(path.join(fixturesRoot, 'saves/map.json')),
            channel
        });
        await startGame(session, server);
        const page = session.page;
        const peer = await session.context.newPage();
        // 独立页面/模块缓存，共享真实同源 IDB；不重复运行会清空旧数据的游戏夹具引导。
        await peer.setBypassServiceWorker(true);
        await peer.setRequestInterception(true);
        peer.on('request', request => {
            const url = new URL(request.url());
            if (url.origin === server.origin) request.continue().catch(() => {});
            else {
                session.violations.push(request.url().split('?')[0]);
                request.abort('blockedbyclient').catch(() => {});
            }
        });
        peer.on('pageerror', error => session.logs.push({ type: 'pageerror', text: error.message }));
        await peer.goto(server.origin + '/module/idb-storage.js');
        await peer.addScriptTag({ url: server.origin + '/module/idb-storage.js' });
        await peer.addScriptTag({ url: server.origin + '/module/storage-service.js' });
        await peer.evaluate(async () => { await storageService.init(); });
        const old = await page.evaluate(() => storageService.listSaves()[0].id);
        const saved = await page.evaluate(async method => method === 'createSave'
            ? storageService.createSave('公开跨标签页手动档')
            : storageService.importSavePayload({ saveName: '公开跨标签页导入档', gameData: { currentWeek: 87 } }), method);
        assert.deepEqual(await peer.evaluate(() => storageService.listSaves().map(row => row.id)), [old], '第二页保留旧缓存以覆盖实际边界');
        const peerDeleted = await peer.evaluate(async old => {
            await storageService.deleteSave(old);
            return storageService.listSaves().map(row => ({ id: row.id, complete: !!storageService.loadSave(row.id)?.gameData }));
        }, old);
        assert.deepEqual(peerDeleted, [{ id: saved, complete: true }], '第二页删除时必须补齐第一页新增的正文');
        const peerAdded = await peer.evaluate(() => storageService.importSavePayload({ saveName: '公开第二页新增档', gameData: { currentWeek: 88 } }));
        const own = await page.evaluate(async () => {
            const id = await storageService.importSavePayload({ saveName: '公开第一页再次新增', gameData: { currentWeek: 89 } });
            return { id, rows: storageService.listSaves().map(row => ({ id: row.id, complete: !!storageService.loadSave(row.id)?.gameData })) };
        });
        const expected = [saved, peerAdded, own.id];
        assert.deepEqual(own.rows, expected.map(id => ({ id, complete: true })), '第一页新增时也补齐第二页正文并清掉旧目录');
        assert.equal(await page.evaluate(old => storageService.loadSave(old), old), null, '另一标签页已删除的旧正文缓存不能残留');
        await peer.evaluate(async old => { await storageService.deleteSave(old); }, old);
        assert.deepEqual(await peer.evaluate(() => storageService.listSaves().map(row => ({ id: row.id, complete: !!storageService.loadSave(row.id)?.gameData }))), own.rows, '重复删除能取得最新事务视图且不误删其他档');
        await page.goto(new URL('start-screen-noST.html', page.url()).href);
        const reopened = await page.evaluate(async () => {
            await storageService.init();
            return {
                cache: storageService.listSaves().map(row => ({ id: row.id, complete: !!storageService.loadSave(row.id)?.gameData })),
                durable: (await idbStorage.get('saveIndex')).map(row => row.id)
            };
        });
        assert.deepEqual(reopened.cache, own.rows, '跨页交错后重新打开选档页仍有全部正文');
        assert.deepEqual(reopened.durable, expected);
        assertSessionSafe(session, server, channel);
        console.log(method + ' / 双标签页：删除和新增都补齐外部正文，清理已删除缓存，重开目录一致');
        await session.close();
        session = null;
    }

    session = await newGameContext(browser, server, {
        payload: await json(path.join(fixturesRoot, 'saves/map.json')),
        channel: 'delete-rollback'
    });
    await startGame(session, server);
    const rollback = await session.page.evaluate(async () => {
        const old = storageService.listSaves()[0].id;
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
            if (key === 'saveIndex') {
                this.transaction.abort();
                return;
            }
            return put.call(this, value, key);
        };
        let rejected = false;
        try { await storageService.deleteSave(old); }
        catch { rejected = true; }
        finally { IDBObjectStore.prototype.put = put; }
        const retained = {
            rejected,
            listed: storageService.listSaves().some(row => row.id === old),
            cachePayload: !!storageService.loadSave(old),
            durableListed: (await idbStorage.get('saveIndex')).some(row => row.id === old),
            durablePayload: !!(await idbStorage.get(old))
        };
        const added = await storageService.importSavePayload({ saveName: '公开失败后继续保存', gameData: { currentWeek: 88 } });
        const second = await storageService.importSavePayload({ saveName: '公开第二个保存', gameData: { currentWeek: 89 } });
        await Promise.all([storageService.deleteSave(old), storageService.deleteSave(added)]);
        return { retained, remaining: storageService.listSaves().map(row => row.id), durable: (await idbStorage.get('saveIndex')).map(row => row.id), second };
    });
    assert.deepEqual(rollback.retained, { rejected: true, listed: true, cachePayload: true, durableListed: true, durablePayload: true }, '删除事务失败不得隐藏旧档或只删除正文');
    assert.deepEqual(rollback.remaining, [rollback.second], '失败后队列可继续；并发删除各自保留其他槽');
    assert.deepEqual(rollback.durable, [rollback.second]);
    assertSessionSafe(session, server, 'delete-rollback');
    console.log('删除中止原子回滚、缓存不假删除、失败后队列继续、并发删除保留其他槽：通过');
    await session.close();
    session = null;

    session = await newGameContext(browser, server, {
        payload: await json(path.join(fixturesRoot, 'saves/map.json')),
        channel: 'delete-visible-error'
    });
    await startGame(session, server);
    const deletingId = await session.page.evaluate(() => {
        const id = storageService.listSaves()[0].id;
        const put = IDBObjectStore.prototype.put;
        window.__restoreSaveTestPut = () => { IDBObjectStore.prototype.put = put; };
        IDBObjectStore.prototype.put = function (value, key) {
            if (key === 'saveIndex') { this.transaction.abort(); return; }
            return put.call(this, value, key);
        };
        showSaveListModal();
        deleteSaveSlot(id);
        confirmAction();
        return id;
    });
    let visibleError;
    try {
        await session.page.waitForFunction(() => /存档删除失败/.test(document.getElementById('modal-text')?.textContent || ''), { timeout: 10000 });
        visibleError = await session.page.evaluate(id => ({
            message: document.getElementById('modal-text')?.textContent || '',
            visible: document.getElementById('modal')?.style.display !== 'none',
            retained: storageService.listSaves().some(row => row.id === id) && !!storageService.loadSave(id)?.gameData
        }), deletingId);
    } finally {
        await session.page.evaluate(() => { window.__restoreSaveTestPut(); delete window.__restoreSaveTestPut; });
    }
    assert.match(visibleError.message, /存档删除失败/);
    assert.equal(visibleError.visible, true);
    assert.equal(visibleError.retained, true, '用户收到错误提示且原档仍保留');
    assertSessionSafe(session, server, 'delete-visible-error');
    console.log('删除失败时真实界面弹窗提示，原存档仍可读取：通过');
} finally {
    await session?.close();
    await browser?.close();
    await server.close();
}
