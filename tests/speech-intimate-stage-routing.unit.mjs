import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({
    TextEncoder,
    TextDecoder,
    Headers,
    Response,
    Blob,
    Uint8Array,
    URL,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
});
vm.runInContext(readFileSync(new URL('../module/speech/provider.js', import.meta.url), 'utf8'), context);
const provider = context.speechDrama3;

const stagePrefixes = [
    '调情，含笑贴近',
    '诱惑，气息渐乱',
    '挑逗，尾句放慢',
    '欲迎还拒，声音发软',
    '前戏中，强忍轻喘',
    '亲密前戏，颤声呻吟',
    '欲望升温，呼吸急促',
    '性爱中，喘息断续',
    '交合中，呼吸起伏',
    '激情性爱，声音发颤',
    '激烈性爱，哭腔发颤',
    '快感强烈，语句断续',
    '接近高潮，难以说话',
    '正在高潮，失控呻吟',
    '达到高潮，压不住叫声',
    '高潮刚过，喘息未平',
    '高潮后喘息，偶有轻吟',
    '性爱后，声音虚软',
    '事后温存，带着余喘',
    '余韵中，疲惫满足',
];

test('保留阶段指导；普通回合开路由仍选 S3 Pro', () => {
    const config = { model: 's3-pro', sceneD3: true };
    for (const direction of stagePrefixes) {
        assert.equal(provider.modelForScene(config, false), 's3-pro', direction);
        assert.ok(provider.intimateStagePrefix(direction), direction);
    }
});

test('普通调侃和愤怒不因亲密路由开关切换模型', () => {
    const config = { model: 's3-pro', sceneD3: true };
    assert.equal(provider.modelForScene(config, false), 's3-pro');
    assert.equal(provider.modelForScene(config, false), 's3-pro');
});

test('关闭场景路由时沿用玩家选定模型，整轮NSFW标识仍固定Drama 3', () => {
    assert.equal(provider.modelForScene({ model: 's3-pro', sceneD3: false }, false), 's3-pro');
    assert.equal(provider.modelForScene({ model: 's3-pro', sceneD3: true }, true), 'drama-3');
    assert.equal(provider.modelForScene({ model: 'drama-3', sceneD3: false }, false), 'drama-3');
});
