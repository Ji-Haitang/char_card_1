// 演出动效强度设置：默认标准、只认三个取值、写入后通知监听者、localStorage 不可用时退回会话内取值。
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { read } from './_sandbox.mjs';

const source = await read('module/gal-portrait-motion.js');

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)), data };
}
function load(storage) {
  const box = vm.createContext({ console, window: storage ? { localStorage: storage } : undefined });
  vm.runInContext(source, box);
  return box.galPortraitMotion;
}

test('默认标准：未设置或写入非法值都回落 normal', () => {
  const motion = load(memoryStorage());
  assert.equal(motion.VALUES.join(','), 'off,normal,strong');
  assert.equal(motion.read(), 'normal');
  assert.equal(motion.write('weird'), 'normal');
  assert.equal(motion.read(), 'normal');
});

test('写入强档后读回强档，落盘与通知监听者', () => {
  const storage = memoryStorage();
  const motion = load(storage);
  const seen = [];
  motion.onChange(value => seen.push(value));
  assert.equal(motion.write('strong'), 'strong');
  assert.equal(motion.read(), 'strong');
  assert.equal(motion.write('off'), 'off');
  assert.equal(motion.read(), 'off');
  assert.equal(seen.join(','), 'strong,off');
  assert.equal(storage.data.get(motion.KEY), 'off');
  // 另一个会话（同一存储）读到的也是关
  assert.equal(load(storage).read(), 'off');
});

test('监听者抛错不影响写入与其它监听者', () => {
  const motion = load(memoryStorage());
  const seen = [];
  motion.onChange(() => { throw new Error('boom'); });
  motion.onChange(value => seen.push(value));
  assert.equal(motion.write('strong'), 'strong');
  assert.equal(seen.join(','), 'strong');
  assert.equal(motion.read(), 'strong');
});

test('localStorage 不可用时退回会话内取值，不抛错', () => {
  const motion = load(null);
  assert.equal(motion.read(), 'normal');
  assert.equal(motion.write('strong'), 'strong');
  assert.equal(motion.read(), 'strong');
  assert.equal(motion.write('off'), 'off');
  assert.equal(motion.read(), 'off');
});
