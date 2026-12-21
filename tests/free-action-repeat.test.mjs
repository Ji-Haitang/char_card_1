import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const helpers = readFileSync(new URL('../ui/config-modal.js', import.meta.url), 'utf8');
function fixture() {
    const input = {value:'', style:{}};
    const c = {
        input, document:{getElementById:()=>input, querySelector:()=>({id:'map-scene'})},
        currentWeek:1, GameMode:1, haveEvent:false, companionNPC:['甲'], seasonNameMap:{},
        seasonStatus:0, mapLocation:'旧地', gameData:{}, userLocation:1, userLocation_old:1,
        getNpcsAtLocation:()=>[{name:'乙'}], lastUserMessage:'', sent:[],
        handleMessageOutput(message) { c.sent.push(message); c.lastUserMessage = message; },
        showConfirmModal(title, body, ok) { c.preview = body; c.ok = ok; },
        showModal(body) { c.notice = body; },
    };
    vm.runInNewContext(helpers.match(/function _escapeHtml\(str\)[\s\S]*?\n}/)[0] + '\n' +
        html.slice(html.indexOf('function previousFreeAction('), html.indexOf('function startBattle()')), c);
    return c;
}

test('空输入仅确认原文，跨模式连续重发使用当前地点和人物', async () => {
    const c = fixture();
    const raw = '问"好"\n<练剑>&';
    c.input.value = raw;
    await c.sendFreeAction();
    for (let i=0; i<10; i++) {
        c.GameMode = i % 2;
        c.currentWeek = 2;
        c.mapLocation = '新地';
        await c.sendFreeAction();
        assert.equal(c.sent.length, i+1);
        assert.ok(c.preview.includes('问&quot;好&quot;\n&lt;练剑&gt;&amp;'));
        assert.ok(!c.preview.includes('时间：'));
        c.ok();
        const place = c.GameMode ? '新地<br>随行NPC：甲' : '天山派<br>在场NPC：乙';
        assert.equal(c.lastUserMessage, `时间：第1年第1月第2周<br>季节：冬天<br>地点：${place}<br>主角自由行动："${raw}"`);
    }
});

test('旧存档多重嵌套与事件后缀不带入新行动', async () => {
    const c = fixture();
    c.input.value = '去练剑';
    await c.sendFreeAction();
    const message = c.lastUserMessage;
    c.lastUserMessage = message.replace('去练剑', message+'<br>特殊事件：遭遇随机事件')+'<br>特殊事件：遭遇战斗';
    await c.sendFreeAction();
    c.ok();
    assert.equal(c.lastUserMessage, message);
});

test('非自由行动或被截断的消息不自动复用', async () => {
    const c = fixture();
    for (const msg of ['', '行动选择:新的一周开始了', '时间：第1年第1月第1周<br>季节：冬天<br>地点：旧地<br>随行NPC：甲<br>主角自由行动："缺尾']) {
        c.lastUserMessage = msg;
        c.notice = '';
        await c.sendFreeAction();
        assert.ok(c.notice);
        assert.equal(c.ok, undefined);
        assert.equal(c.sent.length, 0);
    }
});
