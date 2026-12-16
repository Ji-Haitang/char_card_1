// 演出立绘风格设置：默认经典立绘、下山时像素切换为全新立绘、写入后通知监听者。
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { read } from './_sandbox.mjs';

const source = await read('module/gal-portrait-style.js');

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)), data };
}
function load(storage) {
  const box = vm.createContext({ console, window: storage ? { localStorage: storage } : undefined });
  vm.runInContext(source, box);
  return box.galPortraitStyle;
}

test('默认正常比例：未设置或写入非法值都回落 normal', () => {
  const style = load(memoryStorage());
  assert.equal(style.read(), 'normal');
  assert.equal(style.resolve(0), 'normal');
  assert.equal(style.write('weird'), 'normal');
  assert.equal(style.read(), 'normal');
});

test('写入像素后 GM0 走像素、GM1 走全新立绘，并落盘与通知监听者', () => {
  const storage = memoryStorage();
  const style = load(storage);
  const seen = [];
  style.onChange(value => seen.push(value));
  assert.equal(style.write('pixel'), 'pixel');
  assert.equal(style.read(), 'pixel');
  assert.equal(style.resolve(0), 'pixel');
  assert.equal(style.resolve(1), 'modern');
  assert.deepEqual(seen, ['pixel']);
  assert.equal(storage.data.get(style.KEY), 'pixel');
  // 另一个会话（同一存储）读到的也是像素
  assert.equal(load(storage).resolve(0), 'pixel');
});

test('localStorage 不可用时退回会话内取值，不抛错', () => {
  const style = load(null);
  assert.equal(style.read(), 'normal');
  assert.equal(style.write('pixel'), 'pixel');
  assert.equal(style.resolve(0), 'pixel');
  assert.equal(style.write('normal'), 'normal');
  assert.equal(style.resolve(0), 'normal');
});

test('经典和全新立绘在两种模式下都保留已保存的风格', () => {
  const storage = memoryStorage();
  for (const value of ['modern', 'normal']) {
    load(storage).write(value);
    const style = load(storage);
    assert.equal(style.resolve(0), value);
    assert.equal(style.resolve(1), value);
  }
});
