// Phase 0 基线：把改造前 parseSlgMainText 在 GameMode 1 下对旧五元组的输出钉成快照。
// 首次运行（快照缺失）写入 fixtures/legacy-gm1.expected.json；之后每次运行都与快照深比较。
// 只比较 {text,npc,scene,emotion,cg} 子集：Phase 1 之后帧上会多 cast/time/legacy 等字段，不影响基线。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { loadParser, readFixture, read, pick } from './_sandbox.mjs';

const expectedUrl = new URL('./fixtures/legacy-gm1.expected.json', import.meta.url);
const companions = ['雨烛', '安慕'];

test('legacy GameMode 1 parse output matches frozen snapshot', async () => {
  const box = loadParser({ GameMode: 1, companionNPC: companions });
  const frames = pick(box.parse(await readFixture('legacy-gm1.txt')));
  if (!existsSync(expectedUrl)) {
    await writeFile(expectedUrl, JSON.stringify(frames, null, 2) + '\n', 'utf8');
    console.log('[gal] wrote baseline snapshot', expectedUrl.pathname);
  }
  const expected = JSON.parse(await read('tests/gal/fixtures/legacy-gm1.expected.json'));
  assert.deepEqual(frames, expected);
});

test('GM1 旧格式：非随行 NPC 独立成帧，none 场景继承上帧，残文沿用最后展示', async () => {
  const box = loadParser({ GameMode: 1, companionNPC: companions });
  const frames = box.parse(await readFixture('legacy-gm1.txt'));
  assert.equal(frames.length, 6);
  const [first, visitor, companion, inherited, cave, tail] = frames;
  const display = f => [f.npc, f.scene, f.emotion, f.cg];
  assert.ok(first.text.startsWith('你们一行人踏着晨光'), '开头纯文本并入首帧');
  assert.deepEqual(display(first), ['雨烛', '沙漠', '大笑', 'none']);
  assert.deepEqual(display(visitor), ['施延年', '山道', '平静', 'none']);
  assert.match(visitor.text, /牵驼的老汉/);
  assert.equal(companion.npc, '安慕');
  assert.match(companion.text, /沙王/);
  assert.doesNotMatch(companion.text, /牵驼的老汉/);
  assert.deepEqual(display(inherited), ['雨烛', '沙漠', '平静', 'none']);
  assert.equal(inherited.text, '雨烛耸耸肩：「绕什么，正面走。」');
  assert.match(cave.text, /^夜里.*篝火/);
  assert.deepEqual(display(cave), ['雨烛', '山洞', '发情', '露胸']);
  assert.equal(tail.tail, true);
  assert.equal(tail.text, '天快亮的时候，你被一阵驼铃声惊醒');
  assert.deepEqual(display(tail), display(cave), '残文沿用上一有效展示');
});

test('legacy parse: plain text without markers yields a single all-none frame; empty input yields []', () => {
  const box = loadParser({ GameMode: 1, companionNPC: companions });
  assert.deepEqual(box.parse(''), []);
  assert.deepEqual(box.parse(null), []);
  const frames = box.parse('只有正文，没有任何标记。\n\n第二段。');
  assert.equal(frames.length, 1);
  assert.deepEqual(pick(frames), [{ text: '只有正文，没有任何标记。\n\n第二段。', npc: 'none', scene: 'none', emotion: 'none', cg: 'none' }]);
});
