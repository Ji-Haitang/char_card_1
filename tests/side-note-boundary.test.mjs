import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const context = vm.createContext({ console, window: {} });
const source = new URL('../module/response-parser.js', import.meta.url);
vm.runInContext(fs.readFileSync(source, 'utf8'), context);
const parser = context.responseParser;
const example = '{"用户":{"位置变动":"书阁"}}';
const note = `<SIDE_NOTE>${example}</SIDE_NOTE>`;

test('正文里的旁注示例可以阅读，不能结算', () => {
    for (const content of [example, note]) {
        const result = parser.run(`<MAIN_TEXT>${content}</MAIN_TEXT>`);
        assert.equal(result.mainText, content);
        assert.equal(result.sideNote, null);
    }
    assert.equal(parser.run(`<SUMMARY>${note}</SUMMARY>`).sideNote, null);
});

test('旧正文保留引号，独立旁注闭合后才可结算', () => {
    const story = '“走吧。”';
    for (let end = 0; end < note.length; end++) {
        const result = parser.run(story + note.slice(0, end));
        assert.equal(result.mainText, story);
        assert.equal(result.sideNote, null);
    }
    const result = parser.run(story + note);
    assert.equal(result.mainText, story);
    assert.equal(JSON.stringify(result.sideNote), example);
});

test('只有旁注或摘要时，不把幕后字段给玩家当正文', () => {
    for (const raw of [note, `<SUMMARY>幕后记录</SUMMARY>${note}`]) {
        assert.equal(parser.extractMainText(raw), '');
    }
});
