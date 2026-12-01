import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function boot() {
    const context = vm.createContext({});
    const source = readFileSync(new URL('../module/speech/runtime.js', import.meta.url), 'utf8');
    vm.runInContext(source, context);
    return context.speechTurn;
}

test('关闭配音时不追加发声指导', () => {
    const speechTurn = boot();
    assert.equal(speechTurn.instruction(null), '');
});

test('开配音时让参与者按当前亲密阶段填写可听表现', () => {
    const speechTurn = boot();
    const instruction = speechTurn.instruction({ kind: 'round' });

    assert.match(instruction, /用1至24字中文短句/);
    assert.match(instruction, /日常交谈平实/);
    assert.match(instruction, /按本句时刻选择一个阶段前缀/);
    assert.match(instruction, /前戏中、亲密前戏、欲望升温/);
    assert.match(instruction, /接近高潮/);
    assert.match(instruction, /高潮刚过、高潮后喘息/);
    assert.match(instruction, /只写可直接听到的语速、气息、停顿、颤声、哭腔或呻吟/);
    assert.match(instruction, /旁观、打断或谈论他人时不用/);
    assert.match(instruction, /不根据第五字段判定/);
});
