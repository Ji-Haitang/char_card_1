import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { webcrypto } from 'node:crypto';

const source = fs.readFileSync(new URL('../module/storage-service.js', import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

async function setup(storage = new Map([['jxz_saves', JSON.stringify([
    { saveName: '公开旧格式甲', gameData: { currentWeek: 1 } },
    { saveName: '公开旧格式乙', gameData: { currentWeek: 2 } }
])]])) {
    const state = { failWrites: false, storage };
    const context = vm.createContext({
        structuredClone,
        crypto: webcrypto,
        console: { log() {}, warn() {}, error() {} },
        idbStorage: { async open() { throw new Error('Synthetic IDB unavailable'); } },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem(key, value) {
                if (state.failWrites) throw Object.assign(new Error('Synthetic quota failure'), { name: 'QuotaExceededError' });
                storage.set(key, value);
            },
            removeItem: key => storage.delete(key)
        }
    });
    vm.runInContext(source, context, { filename: 'module/storage-service.js' });
    state.api = context.storageService;
    await state.api.init();
    return state;
}

test('localStorage 降级的保存和删除串行提交，旧格式其余槽 id 在刷新后不漂移', async () => {
    const state = await setup();
    const saving = state.api.importSavePayload({ saveName: '公开新增档', gameData: { currentWeek: 3 } });
    const deleting = state.api.deleteSave('save_0');
    const [saved] = await Promise.all([saving, deleting]);
    const expected = ['save_1', saved];
    assert.deepEqual(plain(state.api.listSaves()).map(row => row.id), expected);
    assert.equal(state.api.loadSave('save_0'), null);
    assert.deepEqual(JSON.parse(state.storage.get('jxz_saves')).map(row => row.id), expected);
    const reopened = await setup(state.storage);
    assert.deepEqual(plain(reopened.api.listSaves()).map(row => row.id), expected);
    assert.equal(reopened.api.loadSave('save_1').gameData.currentWeek, 2);
    assert.equal(reopened.api.loadSave(saved).gameData.currentWeek, 3);
});

test('localStorage 删除写入失败不改变缓存和持久化，后续操作仍可提交', async () => {
    const state = await setup();
    const before = state.storage.get('jxz_saves');
    const beforeIds = plain(state.api.listSaves()).map(row => row.id);
    state.failWrites = true;
    await assert.rejects(state.api.deleteSave('save_0'), /存档未删除/);
    assert.equal(state.storage.get('jxz_saves'), before);
    assert.deepEqual(plain(state.api.listSaves()).map(row => row.id), beforeIds);
    assert.equal(state.api.loadSave('save_0').gameData.currentWeek, 1);
    state.failWrites = false;
    await state.api.deleteSave('save_0');
    assert.deepEqual(plain(state.api.listSaves()).map(row => row.id), ['save_1']);
});

test('localStorage 保存失败不留下假目录，队列失败后仍可删除旧档', async () => {
    const state = await setup();
    const before = state.storage.get('jxz_saves');
    state.failWrites = true;
    await assert.rejects(state.api.importSavePayload({ saveName: '公开失败档', gameData: {} }), /存档未写入/);
    assert.equal(state.storage.get('jxz_saves'), before);
    assert.deepEqual(plain(state.api.listSaves()).map(row => row.id), ['save_0', 'save_1']);
    state.failWrites = false;
    await state.api.deleteSave('save_1');
    assert.deepEqual(plain(state.api.listSaves()).map(row => row.id), ['save_0']);
});

test('localStorage 两个实例增删后同时同步最新目录与完整正文，不遗留其他实例删除的缓存', async () => {
    const first = await setup();
    const second = await setup(first.storage);
    const saved = await first.api.importSavePayload({ saveName: '公开第一页新增', gameData: { currentWeek: 3 } });
    await second.api.deleteSave('save_0');
    assert.deepEqual(plain(second.api.listSaves()).map(row => row.id), ['save_1', saved]);
    assert.equal(second.api.loadSave(saved).gameData.currentWeek, 3);
    const added = await second.api.importSavePayload({ saveName: '公开第二页新增', gameData: { currentWeek: 4 } });
    const own = await first.api.importSavePayload({ saveName: '公开第一页再次新增', gameData: { currentWeek: 5 } });
    assert.deepEqual(plain(first.api.listSaves()).map(row => row.id), ['save_1', saved, added, own]);
    assert.equal(first.api.loadSave('save_0'), null);
    assert.equal(first.api.loadSave(added).gameData.currentWeek, 4);
});
