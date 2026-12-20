import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../module/gal-portrait-effects.js', import.meta.url), 'utf8');
const marks = await readFile(new URL('../module/gal-portrait-marks.js', import.meta.url), 'utf8');
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

// 验收：晚到结果不能串图或复活，重绘不能重播，退场回场不能误删，隐藏/退出必须释放。
// 失败代价均为阅读画面与目标页错配；不检查幅度、时长或布局美感。
// motion 省略 = 宿主未加载 gal-portrait-motion.js（回落标准档）；传值则注入同形 stub。
function environment({ asyncImages = true, animate = true, motion } = {}) {
  const requests = [], animations = [], timers = new Map(), listeners = new Map(), mediaListeners = new Set();
  let now = 0, nextTimer = 0;
  const media = { matches: false,
    addEventListener: (_, fn) => mediaListeners.add(fn), removeEventListener: (_, fn) => mediaListeners.delete(fn),
  };
  const view = {
    setTimeout: (fn, delay) => { const id = ++nextTimer; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout: id => timers.delete(id), matchMedia: () => media,
    getComputedStyle: node => ({ filter: node.style.filter || 'none', bottom: '0px' }),
  };
  if (asyncImages) view.Image = function Image() {};
  const document = {
    defaultView: view, hidden: false, visibilityState: 'visible',
    createElement: tag => new Element(tag),
    addEventListener: (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener: (name, fn) => listeners.get(name)?.delete(fn),
  };
  class Element {
    constructor(tag) {
      this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.ownerDocument = document;
      this.dataset = {}; this.style = {}; this.classes = new Set(); this.attributes = {};
      this.classList = {
        add: (...values) => values.forEach(v => this.classes.add(v)), remove: (...values) => values.forEach(v => this.classes.delete(v)),
        contains: value => this.classes.has(value), toggle: (value, on) => { (on ?? !this.classes.has(value)) ? this.classes.add(value) : this.classes.delete(value); },
      };
      if (this.tagName === 'IMG' && asyncImages) this.decode = () => this.request.promise;
      if (animate) this.animate = (frames, options) => {
        let resolve, reject;
        const record = { node: this, frames, options, state: 'running',
          finished: new Promise((res, rej) => { resolve = res; reject = rej; }),
          cancel() { if (this.state === 'running') { this.state = 'cancelled'; reject(new Error('cancelled')); } },
          finish() { if (this.state === 'running') { this.state = 'finished'; resolve(); } },
        };
        animations.push(record); return record;
      };
    }
    set className(value) { this.classes = new Set(value.split(/\s+/).filter(Boolean)); }
    get className() { return [...this.classes].join(' '); }
    get firstChild() { return this.children[0] || null; }
    appendChild(node) { node.remove(); node.parentNode = this; this.children.push(node); return node; }
    removeChild(node) { const at = this.children.indexOf(node); if (at >= 0) { this.children.splice(at, 1); node.parentNode = null; } return node; }
    remove() { this.parentNode?.removeChild(this); }
    setAttribute(key, value) { this.attributes[key] = value; }
    removeAttribute(key) { delete this.attributes[key]; if (key === 'src') this._src = ''; }
    get src() { return this._src; }
    set src(value) {
      this._src = value;
      let resolve, reject;
      const request = { url: value, node: this, promise: new Promise((res, rej) => { resolve = res; reject = rej; }), resolve: () => resolve(), reject: () => reject(new Error('decode failed')) };
      // 无 decode 的同步假 DOM 不消费 promise。
      if (!asyncImages) request.promise.catch(() => {});
      this.request = request; requests.push(request);
    }
    querySelectorAll(selector) {
      const out = [], matches = node => selector[0] === '.' ? node.classes.has(selector.slice(1)) : node.tagName === selector.toUpperCase();
      function walk(node) { for (const child of node.children) { if (matches(child)) out.push(child); walk(child); } }
      walk(this); return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    getBoundingClientRect() {
      let actor = this;
      while (actor && !actor.classes.has('slg-emotion-layer')) actor = actor.parentNode;
      const left = actor ? parseFloat(actor.style.left || '50') * 10 : 0;
      return { left, right: left + 1000, top: 0, bottom: 600, width: 1000, height: 600 };
    }
    cloneNode(deep) {
      const node = new Element(this.tagName); node.className = this.className; node.style = { ...this.style }; node.dataset = { ...this.dataset }; node._src = this._src;
      if (deep) this.children.forEach(child => node.appendChild(child.cloneNode(true)));
      return node;
    }
  }
  const root = new Element('div'), host = new Element('main'); host.appendChild(root);
  const globals = { window: view, document, console, Promise, Date: { now: () => now } };
  if (motion) globals.galPortraitMotion = { read: () => motion };
  const context = vm.createContext(globals);
  vm.runInContext(marks, context);
  vm.runInContext(source, context);
  const effects = context.galPortraitEffects;
  return { root, host, effects, requests, animations, timers, listeners, mediaListeners,
    actor: (id, target = root) => target.children.find(node => node.dataset.npcId === id),
    reaction: () => animations.filter(animation => animation.node.classes.has('gal-reaction')),
    pending: url => requests.filter(request => request.url === url).at(-1),
    element: tag => new Element(tag),
    tick: amount => { now += amount; for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn(); } },
    visibility: hidden => { document.hidden = hidden; document.visibilityState = hidden ? 'hidden' : 'visible'; listeners.get('visibilitychange')?.forEach(fn => fn()); },
    reduced: matches => { media.matches = matches; mediaListeners.forEach(fn => fn({ matches })); },
  };
}
function portrait(id, emotion = '平静', extra = {}) {
  return { id, npc: id, emotion, className: 'slg-layer slg-emotion-layer', left: '50%', urls: [id + '.png'], alt: id + '-' + emotion, removeOnFail: true, special: false, ...extra };
}
function options(frame, reason = 'advance', extra = {}) {
  const { presentation, ...rest } = extra;
  return { sceneKey: 'scene', pixel: false, hidden: false, missing: null, ...rest,
    presentation: { sourceKey: 'turn', positionKey: frame, frameKey: frame, reason, covered: false, speakerId: null, ...presentation },
  };
}
async function ready(env, url) { env.pending(url).resolve(); await flush(); }

test('同步假DOM挂普通img，按id复用wrapper并只处理自身演员', () => {
  const env = environment({ asyncImages: false, animate: false });
  const backdrop = env.element('div'); backdrop.className = 'slg-scene-layer'; env.root.appendChild(backdrop);
  const nested = env.element('div'), untouched = env.element('div'); untouched.className = 'slg-emotion-layer'; nested.appendChild(untouched); env.root.appendChild(nested);
  const spec = portrait('A'); env.effects.update(env.root, [spec], options(0, 'enter'));
  const actor = env.actor('A'), image = actor.querySelector('img'), breathe = actor.querySelector('.gal-breathe');
  assert.equal(image.src, 'A.png'); assert.equal(image.parentNode, breathe); assert.equal(breathe.parentNode.className, 'gal-reaction');
  env.effects.update(env.root, [spec], options(0, 'refresh'));
  assert.equal(env.actor('A'), actor); assert.equal(actor.querySelector('img'), image); assert.equal(env.requests.length, 1);
  env.effects.dispose(env.root);
  assert.equal(backdrop.parentNode, env.root); assert.equal(untouched.parentNode, nested); assert.equal(env.timers.size, 0);
});

test('A→B→A保留旧图，重复目标不建新任务，晚decode与dispose不能复活', async () => {
  const env = environment();
  env.effects.update(env.root, [portrait('A', '平静')], options(0, 'enter'));
  const actor = env.actor('A'), first = actor.querySelector('img');
  assert.equal(first.style.visibility, 'hidden');
  await ready(env, 'A.png');
  env.effects.update(env.root, [portrait('A', '惊讶', { urls: ['B.png'] })], options(1));
  const stale = env.pending('B.png');
  assert.equal(actor.querySelector('img'), first); assert.equal(first.src, 'A.png');
  env.effects.update(env.root, [portrait('A', '惊讶', { urls: ['B.png'] })], options(1, 'refresh'));
  assert.equal(env.requests.length, 2);
  env.effects.update(env.root, [portrait('A', '平静')], options(0, 'seek'));
  stale.resolve(); await flush();
  assert.equal(env.actor('A'), actor); assert.equal(actor.querySelector('img'), first); assert.equal(first.src, 'A.png');
  env.effects.update(env.root, [portrait('A', '生气', { urls: ['C.png'] })], options(2));
  const afterDispose = env.pending('C.png'); env.effects.dispose(env.root); afterDispose.resolve(); await flush();
  assert.equal(env.root.children.length, 0); assert.equal(env.timers.size, 0);
  assert.equal(stale.node.onload, null); assert.equal(stale.node.onerror, null);
});

test('候选失败记missing，成功才可复用；耗尽与超时释放回调并按removeOnFail处理', async () => {
  const env = environment(), missing = new Set();
  const spec = portrait('A', '平静', { urls: ['broken.png', 'ok.png'] });
  env.effects.update(env.root, [spec], options(0, 'enter', { missing }));
  env.pending('broken.png').reject(); await flush();
  assert.equal(missing.has('broken.png'), true);
  await ready(env, 'ok.png');
  assert.equal(env.actor('A').querySelector('img').src, 'ok.png');
  await ready(env, 'ok.png');
  env.effects.update(env.root, [portrait('A', '惊讶', { urls: ['none.png'] })], options(2, 'advance', { missing }));
  const failed = env.pending('none.png'); failed.reject(); await flush();
  assert.equal(env.actor('A'), undefined); assert.equal(failed.node.onload, null); assert.equal(failed.node.onerror, null);
  env.effects.update(env.root, [portrait('A', '平静', { urls: ['timeout.png'] })], options(3, 'seek', { missing }));
  env.tick(100000); await flush();
  assert.equal(missing.has('timeout.png'), false); assert.equal(env.timers.size, 0);
  assert.equal(env.actor('A'), undefined);
  env.effects.dispose(env.root);
});

test('传统演出耗尽所有候选后不残留上一表情，回翻恢复已解码图片', async () => {
  const env = environment();
  const stable = portrait('A', '平静', { removeOnFail: false });
  env.effects.update(env.root, [stable], options(0, 'enter'));
  await ready(env, 'A.png');
  const original = env.actor('A').querySelector('img');
  env.effects.update(env.root, [portrait('A', '惊讶', { urls:['missing.png','still.png'], removeOnFail:false })], options(1));
  env.pending('missing.png').reject(); await flush();
  assert.notEqual(original.style.visibility, 'hidden');
  env.pending('still.png').reject(); await flush();
  assert.equal(original.style.visibility, 'hidden');
  env.effects.update(env.root, [stable], options(0, 'seek'));
  assert.equal(env.actor('A').querySelector('img'), original);
  assert.equal(original.style.visibility, '');
  assert.equal(env.requests.length, 3);
  env.effects.dispose(env.root);
});

test('图片失败摘除演员后回看已缓存表情会重新挂载，不重复请求图片', async () => {
  const env = environment();
  env.effects.update(env.root, [portrait('A', '平静')], options(0, 'enter'));
  const actor = env.actor('A'), originalImage = actor.querySelector('img');
  await ready(env, 'A.png');
  env.effects.update(env.root, [portrait('A', '惊讶', { urls: ['broken.png'] })], options(1));
  env.pending('broken.png').reject(); await flush();
  assert.equal(env.actor('A'), undefined, '无可用图时按removeOnFail暂时摘除');
  assert.equal(originalImage.src, 'A.png');
  env.effects.update(env.root, [portrait('A', '平静')], options(0, 'seek'));
  assert.equal(env.actor('A'), actor, '回看缓存成功图时恢复同一个演员节点');
  assert.equal(actor.querySelector('img'), originalImage);
  assert.equal(originalImage.src, 'A.png');
  assert.equal(env.requests.length, 2, '使用已加载的原图，不再次请求');
  env.effects.dispose(env.root);
});

test('情绪变化才重播表情，同目标refresh不打断，restore与同情绪相邻帧不补播', async () => {
  const env = environment();
  const opts = (frame, reason = 'advance', position = frame) => options(frame, reason, { presentation: { positionKey: position } });
  env.effects.update(env.root, [portrait('A')], opts(0, 'enter')); await ready(env, 'A.png');
  env.effects.update(env.root, [portrait('A', '惊讶')], opts(1));
  const reaction = env.reaction().at(-1); assert.ok(reaction); assert.equal(reaction.state, 'running');
  env.effects.update(env.root, [portrait('A', '惊讶')], opts(1, 'refresh'));
  assert.equal(env.reaction().length, 1); assert.equal(reaction.state, 'running');
  env.effects.update(env.root, [portrait('A', '惊讶')], opts(1, 'advance', '1:sentence2'));
  assert.equal(reaction.state, 'cancelled'); assert.equal(env.reaction().length, 1);
  env.effects.update(env.root, [portrait('A', '哭泣')], opts(2, 'restore'));
  env.effects.update(env.root, [portrait('A', '哭泣')], opts(2, 'advance', '2:sentence2'));
  assert.equal(env.reaction().length, 1);
  // 倒翻回已看过的帧，再翻过去：情绪反应照常重播，不再只播第一次。
  env.effects.update(env.root, [portrait('A')], opts(0, 'seek'));
  assert.equal(env.reaction().length, 1);
  env.effects.update(env.root, [portrait('A', '惊讶')], opts(1));
  assert.equal(env.reaction().length, 2);
  env.effects.update(env.root, [portrait('A', '生气')], opts(3));
  assert.equal(env.reaction().length, 3);
  // 换了一帧但情绪相同：不补播，避免逐句抖动。
  env.effects.update(env.root, [portrait('A', '生气')], opts(4));
  assert.equal(env.reaction().length, 3);
  env.effects.update(env.root, [portrait('A', '生气')], opts(5, 'seek'));
  assert.equal(env.reaction().length, 3);
  env.effects.dispose(env.root); await flush();
});

test('阅读更新不等待图片或动作，过期图片只落到当前目标且不补演', async () => {
  const env = environment();
  env.effects.update(env.root, [portrait('A')], options(0, 'enter')); await ready(env, 'A.png');
  const result = env.effects.update(env.root, [portrait('A', '惊讶', { urls: ['B.png'] })], options(1));
  assert.equal(result, env.root);
  env.effects.update(env.root, [portrait('A', '生气', { urls: ['C.png'] })], options(2));
  env.pending('B.png').resolve(); await flush();
  assert.equal(env.actor('A').querySelector('img').src, 'A.png');
  env.tick(2000); await ready(env, 'C.png');
  assert.equal(env.actor('A').querySelector('img').src, 'C.png'); assert.equal(env.reaction().length, 0);
  env.effects.dispose(env.root);
});

test('退场中回场复用演员，旧完成不能误删；连续换人限制过渡节点', async () => {
  const env = environment();
  const cast = (id, left = '50%') => portrait(id, '平静', { urls: ['shared.png'], left });
  env.effects.update(env.root, [cast('A')], options(0, 'enter')); await ready(env, 'shared.png');
  const actor = env.actor('A');
  env.effects.update(env.root, [cast('B')], options(1));
  const leave = env.animations.find(animation => animation.node.parentNode === actor && animation.frames.at(-1).opacity === 0);
  assert.ok(leave);
  env.effects.update(env.root, [cast('A', '30%'), cast('B', '70%')], options(2));
  assert.equal(env.actor('A'), actor); assert.equal(leave.state, 'cancelled');
  leave.finish(); await flush(); assert.equal(env.actor('A'), actor);
  for (let i = 0; i < 8; i++) {
    env.effects.update(env.root, [cast('C' + i), cast('D' + i)], options(3 + i));
    assert.ok(env.root.children.length <= 4);
  }
  env.effects.settle(env.root); assert.equal(env.root.children.length, 2);
  env.effects.dispose(env.root); await flush(); assert.equal(env.root.children.length, 0);
});

test('pause/visibility/reduced-motion落定动作、呼吸始终关闭，克隆静止并释放监听', async () => {
  const env = environment(), second = env.element('div'); env.host.appendChild(second);
  env.effects.update(env.root, [portrait('A')], options(0, 'enter')); await ready(env, 'A.png');
  env.effects.update(second, [portrait('B')], options(0, 'enter')); await ready(env, 'B.png');
  env.effects.update(env.root, [portrait('A', '大笑')], options(1));
  env.effects.update(second, [portrait('B', '惊讶')], options(1));
  const first = env.reaction()[0], other = env.reaction()[1], breathe = env.actor('A').querySelector('.gal-breathe');
  env.effects.pause(env.root, true);
  assert.equal(first.state, 'cancelled'); assert.equal(other.state, 'running'); assert.equal(breathe.style.animationPlayState, 'paused');
  env.effects.pause(env.root, false); assert.equal(breathe.style.animationPlayState, 'paused');
  env.visibility(true); assert.equal(other.state, 'cancelled'); assert.equal(breathe.style.animationPlayState, 'paused');
  env.visibility(false); env.reduced(true); assert.equal(breathe.classList.contains('gal-breathing'), false);
  env.reduced(false); assert.equal(breathe.classList.contains('gal-breathing'), false);
  const clone = env.effects.freezeClone(env.root);
  assert.equal(clone.dataset.presentationStatic, 'true'); assert.equal(clone.querySelector('.gal-breathe').classList.contains('gal-breathing'), false);
  env.effects.dispose(env.root); env.effects.dispose(second); await flush();
  assert.equal(env.listeners.get('visibilitychange').size, 0); assert.equal(env.mediaListeners.size, 0); assert.equal(env.timers.size, 0);
});

test('像素动作只平移；特殊CG不包wrapper；说话人不明与隐藏时恢复中性', async () => {
  const env = environment(), pair = [portrait('A'), portrait('B')];
  env.effects.update(env.root, pair, options(0, 'enter', { pixel: true, presentation: { speakerId: 'A' } }));
  await ready(env, 'A.png'); await ready(env, 'B.png');
  const a = env.actor('A'), b = env.actor('B');
  assert.notEqual(a.querySelector('.gal-motion').style.filter, b.querySelector('.gal-motion').style.filter);
  assert.equal(a.querySelector('.gal-breathe').classList.contains('gal-breathing'), false);
  env.effects.update(env.root, [portrait('A', '惊讶'), portrait('B')], options(1, 'advance', { pixel: true }));
  assert.ok(env.reaction().length > 0);
  assert.ok(env.reaction().every(animation => animation.frames.every(frame => !/scale|rotate/.test(frame.transform || ''))));
  assert.equal(a.querySelector('.gal-motion').style.filter, b.querySelector('.gal-motion').style.filter);
  env.effects.update(env.root, [portrait('A', '特殊CG1', { special: true, className: 'slg-layer slg-emotion-layer slg-emotion-special-cg', urls: ['cg.png'] }), portrait('B')], options(2));
  const special = env.actor('A'); assert.equal(special, a); assert.equal(special.querySelector('.gal-motion'), null);
  assert.equal(b.querySelector('.gal-breathe').style.animationPlayState, 'paused'); assert.equal(b.style.visibility, undefined);
  await ready(env, 'cg.png'); assert.equal(special.firstChild.tagName, 'IMG');
  env.effects.dispose(env.root); await flush();
});

test('演出动效关：入场/情绪反应/退场/焦点全部瞬时到位，不产生任何动画', async () => {
  const env = environment({ motion: 'off' });
  env.effects.update(env.root, [portrait('A'), portrait('B')], options(0, 'enter', { presentation: { speakerId: 'A' } }));
  await ready(env, 'A.png'); await ready(env, 'B.png');
  assert.equal(env.animations.length, 0, '入场不播');
  env.effects.update(env.root, [portrait('A', '惊讶'), portrait('B')], options(1));
  assert.equal(env.reaction().length, 0, '情绪反应不播');
  env.effects.update(env.root, [portrait('A', '惊讶')], options(2));
  assert.equal(env.actor('B'), undefined, '退场直接摘除，不留过渡节点');
  assert.equal(env.animations.length, 0, '焦点明暗不播过渡');
  assert.equal(env.actor('A').querySelector('.gal-breathe').style.animationPlayState, 'paused', '呼吸依旧关闭');
  env.effects.dispose(env.root); await flush();
});

test('演出动效强：反应幅度大于标准档；像素模式仍只平移', async () => {
  const peak = async (motion, pixel = false) => {
    const env = environment({ motion });
    env.effects.update(env.root, [portrait('A')], options(0, 'enter', { pixel })); await ready(env, 'A.png');
    env.effects.update(env.root, [portrait('A', '害怕')], options(1, 'advance', { pixel }));
    const animation = env.reaction().at(-1);
    assert.ok(animation, '情绪变化照常播反应');
    assert.ok(animation.frames.every(frame => !/scale|rotate/.test(frame.transform || '')), '像素立绘只平移');
    const value = animation.frames.reduce((max, frame) => Math.max(max, Math.abs(parseFloat(/translate\((-?[\d.]+)px/.exec(frame.transform)[1]))), 0);
    env.effects.dispose(env.root);
    return value;
  };
  const normal = await peak('normal'), strong = await peak('strong');
  assert.ok(normal > 0, '标准档也有可见位移');
  assert.ok(strong > normal, '强档幅度更大');
  assert.ok(await peak('strong', true) > 0, '像素模式强档同样有位移');
});

function marked(npc, emotion, skin = 'modern') {
  const portraitUrl = [skin, npc, emotion].join('/');
  return portrait(npc, emotion, { skin, portraitUrl, urls: [portraitUrl] });
}
async function loadMarked(env, spec) {
  Object.assign(env.pending(spec.portraitUrl).node, { naturalWidth: 1216, naturalHeight: 832, clientWidth: 608, clientHeight: 500 });
  await ready(env, spec.portraitUrl);
}

test('双人独立定位，重绘不重播，换情绪清理旧符号，CG 遮挡时不残留', async () => {
  const env = environment();
  const a = marked('洞庭君','害怕'), b = marked('姬姒','生气','normal');
  env.effects.update(env.root,[a,b],options(0,'enter'));
  await loadMarked(env,a); await loadMarked(env,b);
  const lines = env.actor(a.id).querySelector('.gal-mark-dread');
  assert.ok(lines && env.actor(b.id).querySelector('.gal-mark-rage'));
  assert.equal(parseFloat(lines.style.bottom).toFixed(2),'200.77');
  env.effects.update(env.root,[a,b],options(0,'refresh'));
  assert.equal(env.actor(a.id).querySelector('.gal-mark'),lines);
  const c = marked(a.id,'害羞');
  env.effects.update(env.root,[c,b],options(1));
  assert.equal(lines.parentNode,null);
  await loadMarked(env,c);
  assert.ok(env.actor(c.id).querySelector('.gal-mark-heart'));
  env.effects.update(env.root,[c,b],options(2,'advance',{hidden:true}));
  assert.equal(env.root.querySelectorAll('.gal-mark').length,0);
});

test('快翻跳过旧图，动画结束释放，同行表情不复播', async () => {
  const env = environment(), a = marked('钱塘君','生气'), b = marked(a.id,'害羞');
  env.effects.update(env.root,[a],options(0,'enter'));
  env.effects.update(env.root,[b],options(1));
  await loadMarked(env,a); await loadMarked(env,b);
  assert.equal(env.root.querySelectorAll('.gal-mark').length,1);
  env.animations.find(x=>x.node.classList.contains('gal-mark-heart')).finish();
  await flush();
  env.effects.update(env.root,[b],options(2));
  assert.equal(env.root.querySelectorAll('.gal-mark').length,0);
});

test('像素、关闭、减少动态和静态恢复不加符号', async () => {
  for (const mode of ['pixel','off','reduced','restore']) {
    const env = environment({motion:mode==='off'?'off':'normal'}), a = marked('钱塘君','生气');
    if (mode==='reduced') env.reduced(true);
    env.effects.update(env.root,[a],options(0,mode==='restore'?'restore':'enter',{pixel:mode==='pixel'}));
    await loadMarked(env,a);
    assert.equal(env.root.querySelector('.gal-mark'),null,mode);
  }
});

test('钱塘君两套立绘的放射线高于普通符号，左右镜像，害羞和发情都显示爱心', async () => {
  for (const skin of ['normal', 'modern']) {
    const env = environment();
    let frame = 0, bottom;
    for (const mood of ['害羞', '发情', '大笑', '惊讶']) {
      const spec = marked('钱塘君', mood, skin);
      env.effects.update(env.root, [spec], options(frame++));
      await loadMarked(env, spec);
      const mark = env.root.querySelector('.gal-mark');
      assert.ok(mark, skin + mood);
      if (mood === '害羞' || mood === '发情') {
        assert.ok(mark.classList.contains('gal-mark-heart'));
        bottom = parseFloat(mark.style.bottom);
      } else {
        assert.ok(parseFloat(mark.style.bottom) > bottom);
        assert.equal(mark.innerHTML.includes('scale(-1 1)'), skin === 'modern');
      }
    }
    env.effects.dispose(env.root);
  }
});
