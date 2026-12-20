/* 演员临时运行态；普通 script，素材与目标站位由宿主提供。 */
var galPortraitEffects = (function () {
    'use strict';
    var runtimes = new WeakMap();
    var IMAGE_WAIT = 8000, ACTION_WAIT = 1000;
    var actions = { '惊讶': 'recoil', '兴奋': 'hop', '大笑': 'hop', '生气': 'lunge', '紧张': 'tremble', '害怕': 'tremble', '哭泣': 'sink', '悲伤': 'sink' };
    var neutral = 'brightness(1) saturate(1)';
    // 演出动效三档（设置项「演出动效」）：off 不播任何立绘动效；normal/strong 只差幅度与时长。
    // 走位口径（是否换位）、呼吸关闭、像素模式只平移等既有行为一律不变。
    var LEVEL_SCALE = { off: 0, normal: 1, strong: 1.55 };
    function levelOf() {
        if (typeof galPortraitMotion !== 'undefined' && galPortraitMotion) return galPortraitMotion.read();
        return 'normal';
    }
    function subduedFor(runtime) { return runtime.level === 'strong' ? 'brightness(.72) saturate(.86)' : 'brightness(.8) saturate(.9)'; }

    function normalize(specs) {
        var ids = new Set();
        return (Array.isArray(specs) ? specs : []).filter(function (spec) {
            if (!spec || spec.id === null || spec.id === undefined || ids.size >= 2) return false;
            var id = String(spec.id);
            if (ids.has(id)) return false;
            ids.add(id);
            return true;
        }).map(function (spec) {
            return { id: String(spec.id), npc: spec.npc || '', emotion: spec.emotion || '',
                skin: spec.skin, portraitUrl: spec.portraitUrl,
                className: spec.className || 'slg-layer slg-emotion-layer', left: spec.left || '',
                urls: Array.isArray(spec.urls) ? spec.urls.slice() : [], alt: spec.alt || '',
                removeOnFail: !!spec.removeOnFail, special: !!spec.special };
        });
    }
    function signature(specs) {
        return JSON.stringify(specs.map(function (s) { return [s.id, s.emotion, s.className, s.left, s.urls, s.removeOnFail, s.special]; }));
    }
    function rect(node) { return node && typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null; }
    function computed(runtime, node, property, fallback) {
        var getStyle = runtime.view && runtime.view.getComputedStyle;
        return typeof getStyle === 'function' ? (getStyle.call(runtime.view, node)[property] || fallback) : fallback;
    }
    function makeRuntime(root) {
        var document = root.ownerDocument || (typeof window !== 'undefined' && window.document) || (typeof globalThis !== 'undefined' && globalThis.document);
        if (!document) return null;
        var view = document.defaultView || (typeof window !== 'undefined' ? window : globalThis);
        var runtime = { root: root, document: document, view: view, actors: new Map(), leaving: new Map(),
            animations: new Set(), tasks: new Set(),
            disposed: false, initialized: false, paused: false, hidden: false, pixel: false, reduced: false, level: 'normal',
            documentHidden: !!document.hidden || document.visibilityState === 'hidden',
            presentation: {}, pageVersion: 0, target: '', sceneKey: undefined, updating: false };
        runtime.visibilityChange = function () {
            runtime.documentHidden = !!document.hidden || document.visibilityState === 'hidden';
            if (runtime.documentHidden) settleRuntime(runtime);
            syncAllBreathing(runtime);
        };
        if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', runtime.visibilityChange);
        if (typeof view.matchMedia === 'function') {
            runtime.media = view.matchMedia('(prefers-reduced-motion: reduce)');
            runtime.reduced = !!runtime.media.matches;
            runtime.motionChange = function (event) {
                runtime.reduced = !!event.matches;
                if (runtime.reduced) settleRuntime(runtime);
                syncAllBreathing(runtime);
            };
            if (typeof runtime.media.addEventListener === 'function') runtime.media.addEventListener('change', runtime.motionChange);
            else if (typeof runtime.media.addListener === 'function') runtime.media.addListener(runtime.motionChange);
        }
        runtimes.set(root, runtime);
        return runtime;
    }
    function stopped(runtime) {
        return runtime.disposed || runtime.paused || runtime.occluded || runtime.reduced || runtime.documentHidden || runtime.level === 'off' || runtime.root.dataset && runtime.root.dataset.presentationStatic === 'true';
    }
    function createActor(runtime, spec) {
        var actor = { id: spec.id, node: runtime.document.createElement('div'), spec: null,
            image: null, loadedUrl: null, ready: false, imageKey: null, imageVersion: 0,
            task: null, failed: false, animations: new Map(), pendingAction: null, pendingEntry: null, focus: neutral };
        configureActor(runtime, actor, spec);
        runtime.root.appendChild(actor.node);
        return actor;
    }
    function configureActor(runtime, actor, spec) {
        if (!actor.spec || actor.spec.special !== spec.special) {
            cancelActorAnimations(runtime, actor);
            actor.pendingAction = actor.pendingEntry = null;
            var oldImage = actor.image;
            if (oldImage && oldImage.parentNode) oldImage.parentNode.removeChild(oldImage);
            while (actor.node.firstChild) actor.node.removeChild(actor.node.firstChild);
            actor.motion = actor.reaction = actor.breathe = null;
            if (!spec.special) {
                actor.motion = runtime.document.createElement('div');
                actor.reaction = runtime.document.createElement('div');
                actor.breathe = runtime.document.createElement('div');
                actor.motion.className = 'gal-motion'; actor.reaction.className = 'gal-reaction'; actor.breathe.className = 'gal-breathe';
                actor.node.appendChild(actor.motion); actor.motion.appendChild(actor.reaction); actor.reaction.appendChild(actor.breathe);
            }
            if (oldImage) imageParent(actor).appendChild(oldImage);
        }
        actor.node.className = spec.className + ' gal-portrait-actor' + (runtime.pixel && !spec.special ? ' gal-portrait-pixel' : '');
        actor.node.dataset.npcId = spec.id; actor.node.style.left = spec.left;
        if (actor.image) actor.image.alt = spec.alt;
        actor.spec = spec;
    }
    function imageParent(actor) { return actor.breathe || actor.node; }
    function syncBreathing(runtime, actor) {
        if (!actor.breathe) return;
        // 呼吸效果已关闭；保留静态 wrapper，避免改变进退场／走位／情绪反应的变换层级。
        actor.breathe.classList.remove('gal-breathing');
        actor.breathe.style.animation = 'none';
        actor.breathe.style.animationPlayState = 'paused';
    }
    function syncAllBreathing(runtime) {
        runtime.actors.forEach(function (actor) { syncBreathing(runtime, actor); });
        runtime.leaving.forEach(function (actor) { syncBreathing(runtime, actor); });
    }
    function measureOrigin(actor) {
        if (!actor.image || !actor.breathe || !actor.ready) return null;
        var image = rect(actor.image), layer = rect(actor.node);
        return image && layer ? ((image.left + image.right) / 2 - layer.left) + 'px ' + (image.bottom - layer.top) + 'px' : null;
    }
    function setOrigin(actor, origin) {
        if (origin) { actor.breathe.style.transformOrigin = origin; actor.reaction.style.transformOrigin = origin; }
    }

    // 先撤销所有权再取消动画；finished 的取消拒绝统一在这里处理。
    function cancelAnimation(runtime, record) {
        if (!record || !record.active) return;
        record.active = false; runtime.animations.delete(record);
        if (record.actor.animations.get(record.kind) === record) record.actor.animations.delete(record.kind);
        record.animation.cancel();
        if (record.cleanup) record.cleanup();
    }
    function cancelKind(runtime, actor, kind) { cancelAnimation(runtime, actor.animations.get(kind)); }
    function cancelActorAnimations(runtime, actor) {
        Array.from(actor.animations.values()).forEach(function (record) { cancelAnimation(runtime, record); });
    }
    function play(runtime, actor, kind, node, frames, duration, done, easing, cleanup) {
        cancelKind(runtime, actor, kind);
        if (stopped(runtime) || !node || typeof node.animate !== 'function') { if (cleanup) cleanup(); if (done) done(); return; }
        var animation;
        try { animation = node.animate(frames, { duration: duration, easing: easing || 'ease-out', fill: 'none' }); }
        catch (error) { if (cleanup) cleanup(); if (done) done(); return; }
        var record = { active: true, animation: animation, actor: actor, kind: kind, cleanup: cleanup };
        runtime.animations.add(record); actor.animations.set(kind, record);
        function complete() {
            if (!record.active || runtime.disposed) return;
            cancelAnimation(runtime, record);
            if (done) done();
        }
        if (animation.finished && typeof animation.finished.then === 'function') {
            animation.finished.then(complete, complete);
        } else {
            animation.onfinish = complete;
            animation.oncancel = function () { if (record.active) cancelAnimation(runtime, record); };
        }
    }
    // 幅度基准：视口短边 × 2%（原 1.2%），再乘档位系数。手机横屏 844×390 → 7.8px；桌面 1600×900 → 18px。
    function amount(runtime) {
        var box = runtime.box, scale = LEVEL_SCALE[runtime.level];
        return Math.max(2, Math.min(box && box.width || 900, box && box.height || 600) * .02) * (scale === undefined ? 1 : scale);
    }
    function translation(x, y) { return 'translate(' + x + 'px,' + y + 'px)'; }
    function actionFrames(runtime, action) {
        var unit = amount(runtime), pixel = runtime.pixel;
        function y(value) { return translation(0, pixel ? Math.round(value * unit) : value * unit); }
        // 像素立绘只平移（缩放/旋转会破坏像素网格），正常比例立绘才带形变。
        function mix(value, extra) { return pixel ? y(value) : y(value) + extra; }
        if (action === 'sway' || action === 'tilt') {
            var angles = action === 'sway' ? [0, -1, .85, -.55, .25, 0] : [0, -1.2, -.85, 0];
            return { duration: 720, easing: 'ease-in-out', frames: angles.map(function (angle) {
                return { transform: 'rotate(' + angle * LEVEL_SCALE[runtime.level] + 'deg)' };
            }) };
        }
        if (action === 'hop') return { duration: 560, easing: 'cubic-bezier(.3,.1,.3,1)', frames: [{ transform: 'none' }, { transform: y(-1.4), offset: .3 }, { transform: 'none', offset: .58 }, { transform: y(-.5), offset: .76 }, { transform: 'none' }] };
        if (action === 'recoil') return { duration: 420, easing: 'cubic-bezier(.2,.8,.3,1)', frames: [{ transform: 'none' }, { transform: mix(-.6, ' scale(.985) rotate(-.8deg)'), offset: .32 }, { transform: mix(.12, ' scale(1.004)'), offset: .68 }, { transform: 'none' }] };
        if (action === 'lunge') return { duration: 400, easing: 'cubic-bezier(.2,.8,.3,1)', frames: [{ transform: 'none' }, { transform: mix(-.5, ' scale(1.03)'), offset: .3 }, { transform: mix(-.1, ' scale(1.008)'), offset: .7 }, { transform: 'none' }] };
        if (action === 'sink') return { duration: 620, easing: 'cubic-bezier(.4,0,.2,1)', frames: [{ transform: 'none' }, { transform: y(1), offset: .42 }, { transform: y(.15), offset: .78 }, { transform: 'none' }] };
        return { duration: 520, easing: 'linear', frames: [0, -.45, .45, -.38, .38, -.24, .24, -.1, .1, 0].map(function (x) { return { transform: translation(pixel ? Math.round(x * unit) : x * unit, 0) }; }) };
    }
    function direction(actor) { return /(?:^|\s)slg-cast-right(?:\s|$)/.test(actor.spec.className) || parseFloat(actor.spec.left) > 50 ? 1 : -1; }
    function runPending(runtime, actor) {
        if (runtime.updating || !actor.ready || actor.task) return;
        var entry = actor.pendingEntry, action = actor.pendingAction, mark = actor.pendingMark;
        actor.pendingMark = null;
        actor.pendingEntry = actor.pendingAction = null;
        if (stopped(runtime) || actor.spec.special || !runtime.actors.has(actor.id)) return;
        var now = Date.now();
        if (mark && mark.page === runtime.pageVersion && mark.expires >= now && actor.breathe &&
            actor.loadedUrl === actor.spec.portraitUrl && typeof galPortraitMarks !== 'undefined') {
            var glyph = galPortraitMarks.create(actor.image, actor.spec, runtime.level === 'strong');
            if (glyph) {
                actor.breathe.appendChild(glyph.node);
                play(runtime, actor, 'mark', glyph.node, glyph.frames, glyph.duration, null, 'linear', glyph.remove);
            }
        }
        if (entry && entry.page === runtime.pageVersion && entry.expires >= now) {
            var shift = direction(actor) * amount(runtime) * 2.2;
            play(runtime, actor, 'motion', actor.motion, [{ transform: translation(shift, 0) + (runtime.pixel ? '' : ' scale(.94)'), opacity: 0 }, { transform: 'none', opacity: 1 }], 420, null, 'cubic-bezier(.2,.8,.3,1)');
        } else if (action && action.page === runtime.pageVersion && action.expires >= now && !actor.task) {
            var effect = actionFrames(runtime, action.action);
            play(runtime, actor, 'reaction', actor.reaction, effect.frames, effect.duration, null, effect.easing);
        } else if (action && actor.task && action.page === runtime.pageVersion && action.expires >= now) actor.pendingAction = action;
    }

    function clearImageAttempt(task) {
        if (task.timer !== null) { task.runtime.view.clearTimeout(task.timer); task.timer = null; }
        task.image.onload = task.image.onerror = null;
    }
    function isImageCurrent(task, attempt) {
        return task.active && !task.runtime.disposed && task.actor.task === task && task.actor.imageVersion === task.version && (attempt === undefined || task.attempt === attempt);
    }
    function finishImageTask(task) {
        clearImageAttempt(task); task.active = false; task.runtime.tasks.delete(task);
        if (task.actor.task === task) task.actor.task = null;
    }
    function cancelImage(actor) {
        var task = actor.task;
        if (!task) return;
        finishImageTask(task);
        if (task.image !== actor.image) {
            if (task.image.parentNode) task.image.parentNode.removeChild(task.image);
            task.image.removeAttribute('src');
        }
    }
    function acceptImage(task, attempt) {
        if (!isImageCurrent(task, attempt)) return;
        var actor = task.actor, runtime = task.runtime, image = task.image, url = task.urls[task.index];
        finishImageTask(task);
        if (actor.image && actor.image !== image && actor.image.parentNode) actor.image.parentNode.removeChild(actor.image);
        actor.image = image; actor.loadedUrl = url; actor.ready = true; actor.failed = false;
        image.style.visibility = ''; image.alt = actor.spec.alt;
        if (image.parentNode !== imageParent(actor)) imageParent(actor).appendChild(image);
        if (actor.node.parentNode !== runtime.root) runtime.root.appendChild(actor.node);
        if (!runtime.updating) setOrigin(actor, measureOrigin(actor));
        syncBreathing(runtime, actor); runPending(runtime, actor);
    }
    function exhaustImage(task) {
        if (!isImageCurrent(task)) return;
        var actor = task.actor;
        finishImageTask(task); actor.failed = true; actor.pendingAction = actor.pendingEntry = null;
        if (task.image !== actor.image && task.image.parentNode) task.image.parentNode.removeChild(task.image);
        // 等待期间保留旧图避免闪烁；链耗尽后不可把上一表情继续当作当前页。
        if (actor.image) actor.image.style.visibility = 'hidden';
        actor.ready = false;
        if (actor.spec.removeOnFail && actor.node.parentNode) actor.node.parentNode.removeChild(actor.node);
        syncBreathing(task.runtime, actor);
    }
    function failImage(task, attempt, missing) {
        if (!isImageCurrent(task, attempt)) return;
        clearImageAttempt(task);
        if (missing && task.missing) task.missing.add(task.urls[task.index]);
        task.index++;
        if (task.index >= task.urls.length) exhaustImage(task); else startCandidate(task);
    }
    function decodeImage(task, attempt) {
        if (!isImageCurrent(task, attempt) || task.decoding) return;
        task.decoding = true;
        if (typeof task.image.decode !== 'function') { acceptImage(task, attempt, true); return; }
        var decoded;
        try { decoded = task.image.decode(); } catch (error) { failImage(task, attempt, true); return; }
        Promise.resolve(decoded).then(function () { acceptImage(task, attempt, true); }, function () { failImage(task, attempt, true); });
    }
    function startCandidate(task) {
        var actor = task.actor, runtime = task.runtime, image = task.image, attempt = ++task.attempt;
        task.decoding = false;
        image.onload = function () { decodeImage(task, attempt); };
        image.onerror = function () { failImage(task, attempt, true); };
        image.src = task.urls[task.index];
        if (!task.async) {
            if (actor.image && actor.image !== image && actor.image.parentNode) actor.image.parentNode.removeChild(actor.image);
            actor.image = image; actor.loadedUrl = null; actor.ready = true; image.style.visibility = '';
            if (image.parentNode !== imageParent(actor)) imageParent(actor).appendChild(image);
        } else if (!actor.image && image.parentNode !== imageParent(actor)) {
            image.style.visibility = 'hidden'; imageParent(actor).appendChild(image);
        }
        task.timer = runtime.view.setTimeout(function () { failImage(task, attempt, false); }, IMAGE_WAIT);
        if (task.timer && typeof task.timer.unref === 'function') task.timer.unref();
        if (task.async && (typeof image.decode === 'function' || image.complete && image.naturalWidth > 0)) decodeImage(task, attempt);
    }
    function updateImage(runtime, actor, missing) {
        var spec = actor.spec, key = JSON.stringify(spec.urls);
        if (actor.imageKey === key) {
            if (actor.image) actor.image.alt = spec.alt;
            if (actor.task || actor.failed || actor.loadedUrl || actor.ready) return;
        }
        cancelImage(actor); actor.imageKey = key; actor.imageVersion++; actor.failed = false;
        if (actor.loadedUrl && spec.urls[0] === actor.loadedUrl) {
            actor.ready = true;
            actor.image.style.visibility = '';
            actor.image.alt = spec.alt;
            if (actor.node.parentNode !== runtime.root) runtime.root.appendChild(actor.node);
            return;
        }
        var image = runtime.document.createElement('img'); image.alt = spec.alt;
        var task = { active: true, runtime: runtime, actor: actor, image: image, urls: spec.urls, missing: missing,
            version: actor.imageVersion, index: 0, attempt: 0, timer: null, decoding: false,
            async: typeof runtime.view.Image === 'function' || typeof image.decode === 'function' };
        actor.task = task; runtime.tasks.add(task);
        if (!spec.urls.length) exhaustImage(task); else startCandidate(task);
    }
    function removeActor(runtime, actor) {
        cancelImage(actor); cancelActorAnimations(runtime, actor); actor.pendingAction = actor.pendingEntry = null;
        if (actor.node.parentNode) actor.node.parentNode.removeChild(actor.node);
        if (runtime.leaving.get(actor.id) === actor) runtime.leaving.delete(actor.id);
    }
    function settleRuntime(runtime) {
        runtime.pageVersion++;
        runtime.actors.forEach(function (actor) { actor.pendingAction = actor.pendingEntry = null; cancelActorAnimations(runtime, actor); });
        Array.from(runtime.leaving.values()).forEach(function (actor) { removeActor(runtime, actor); });
    }
    function update(root, specs, options) {
        if (!root) return root;
        options = options || {};
        var runtime = runtimes.get(root) || makeRuntime(root);
        if (!runtime) return root;
        var next = normalize(specs), presentation = options.presentation || {}, oldPresentation = runtime.presentation;
        var target = signature(next), sourceChanged = runtime.initialized && oldPresentation.sourceKey !== presentation.sourceKey;
        var pageChanged = sourceChanged || oldPresentation.positionKey !== presentation.positionKey || oldPresentation.frameKey !== presentation.frameKey;
        var targetChanged = target !== runtime.target, pixelChanged = runtime.pixel !== !!options.pixel;
        var nextSpecial = next.some(function (spec) { return spec.special; });
        var oldSpecial = Array.from(runtime.actors.values()).some(function (actor) { return actor.spec.special; });
        var boundary = !runtime.initialized || sourceChanged || runtime.sceneKey !== options.sceneKey || runtime.hidden !== !!options.hidden || oldSpecial !== nextSpecial || pixelChanged;
        // 倒翻（seek）同样是一次真实翻页：入场/走位/退场/情绪反应照常播放；只有 refresh/restore 落定。
        var moving = presentation.reason === 'advance' || presentation.reason === 'enter' || presentation.reason === 'seek';
        var staticUpdate = !moving && (presentation.reason !== 'refresh' || targetChanged || pixelChanged);
        var allowed = moving && !boundary && !presentation.covered;
        var previous = new Map(runtime.actors), snapshots = new Map();
        runtime.updating = true; runtime.box = rect(root);
        previous.forEach(function (actor, id) { if (actor.motion) snapshots.set(id, rect(actor.motion)); });
        runtime.leaving.forEach(function (actor, id) { if (actor.motion) snapshots.set(id, rect(actor.motion)); });
        if (boundary || staticUpdate || presentation.covered) settleRuntime(runtime);
        else if (pageChanged) {
            runtime.pageVersion++;
            runtime.actors.forEach(function (actor) { actor.pendingAction = actor.pendingEntry = null; cancelKind(runtime, actor, 'reaction'); });
        }
        // 同目标刷新保留短退场；下一个目标回收更早的退场，数量不随翻页累积。
        if (targetChanged) runtime.leaving.forEach(function (actor, id) {
            if (!next.some(function (spec) { return spec.id === id; })) removeActor(runtime, actor);
        });
        runtime.pixel = !!options.pixel; runtime.hidden = !!options.hidden; runtime.occluded = runtime.hidden || nextSpecial;
        runtime.level = levelOf();
        runtime.presentation = Object.assign({}, presentation); runtime.sceneKey = options.sceneKey;
        var desired = new Map(), moves = [], leaving = [];
        var expires = Date.now() + ACTION_WAIT;
        next.forEach(function (spec) {
            var actor = previous.get(spec.id), returned = false;
            if (!actor && runtime.leaving.has(spec.id)) {
                actor = runtime.leaving.get(spec.id); runtime.leaving.delete(spec.id); cancelKind(runtime, actor, 'motion'); returned = true;
            }
            var added = !actor, before = actor && actor.spec;
            var layoutChanged = !!before && (before.left !== spec.left || before.className !== spec.className || before.special !== spec.special);
            if (!actor) actor = createActor(runtime, spec); else configureActor(runtime, actor, spec);
            desired.set(spec.id, actor);
            if (returned && actor.node.parentNode !== root && !actor.failed) root.appendChild(actor.node);
            if (layoutChanged || returned) {
                cancelKind(runtime, actor, 'motion'); cancelKind(runtime, actor, 'reaction');
                if (allowed && !spec.special) moves.push(actor);
            }
            // 情绪变化才播反应；同一帧的后句与同情绪的相邻帧不补播，避免逐句抖动。
            var action = actions[spec.emotion];
            var changed = added || returned || before.emotion !== spec.emotion || before.skin !== spec.skin;
            if (changed || stopped(runtime) || runtime.pixel) {
                actor.pendingMark = null;
                cancelKind(runtime, actor, 'mark');
            }
            if (moving && !runtime.pixel && !stopped(runtime) && (changed || boundary) && spec.portraitUrl) {
                actor.pendingMark = { page: runtime.pageVersion, expires: Date.now() + IMAGE_WAIT };
            }
            if (!runtime.pixel && spec.emotion === '害羞') action = 'sway';
            if (!runtime.pixel && ['为难','不满','得意','尴尬'].includes(spec.emotion)) action = 'tilt';
            if (allowed && !stopped(runtime) && !spec.special) {
                if (added) actor.pendingEntry = { page: runtime.pageVersion, expires: expires };
                else if (!returned && !layoutChanged && before.emotion !== spec.emotion && action) actor.pendingAction = { page: runtime.pageVersion, expires: expires, action: action };
            }
            updateImage(runtime, actor, options.missing || null);
        });
        previous.forEach(function (actor, id) {
            if (desired.has(id)) return;
            cancelImage(actor); actor.pendingAction = actor.pendingEntry = actor.pendingMark = null; cancelActorAnimations(runtime, actor);
            if (allowed && !stopped(runtime) && !actor.spec.special && actor.ready && actor.node.parentNode === root) {
                runtime.leaving.set(id, actor); leaving.push(actor);
            } else removeActor(runtime, actor);
        });
        runtime.actors = desired;
        // DOM 顺序跟随 specs：同两人换左右时只改 class 不搬节点会留下旧顺序，宿主的标签/CG 随后再 append 保持压层。
        var ordered = next.map(function (spec) { return desired.get(spec.id); }).filter(function (actor) {
            return actor && actor.node.parentNode === root;
        });
        var current = Array.from(root.children || []).filter(function (node) {
            return ordered.some(function (actor) { return actor.node === node; });
        });
        if (current.length !== ordered.length || ordered.some(function (actor, index) { return current[index] !== actor.node; })) {
            ordered.forEach(function (actor) { root.appendChild(actor.node); });
        }
        // 先批量读取终态几何，再写原点与 FLIP；不写 outer 或 img 的 transform。
        var origins = new Map(), destinations = new Map();
        desired.forEach(function (actor) { origins.set(actor.id, measureOrigin(actor)); });
        moves.concat(leaving).forEach(function (actor) { destinations.set(actor.id, rect(actor.motion)); });
        desired.forEach(function (actor) { setOrigin(actor, origins.get(actor.id)); });
        moves.forEach(function (actor) {
            var from = snapshots.get(actor.id), to = destinations.get(actor.id);
            if (!from || !to) return;
            var dx = from.left - to.left, dy = from.top - to.top;
            if (runtime.pixel) { dx = Math.round(dx); dy = Math.round(dy); }
            if (Math.abs(dx) + Math.abs(dy) > .5) play(runtime, actor, 'motion', actor.motion, [{ transform: translation(dx, dy) }, { transform: 'none' }], 520, null, 'cubic-bezier(.22,1,.36,1)');
        });
        leaving.forEach(function (actor) {
            var from = snapshots.get(actor.id), to = destinations.get(actor.id);
            var dx = from && to ? from.left - to.left : 0, dy = from && to ? from.top - to.top : 0;
            play(runtime, actor, 'motion', actor.motion, [{ transform: translation(dx, dy), opacity: 1 }, { transform: translation(dx + direction(actor) * amount(runtime) * 1.4, dy), opacity: 0 }], 300, function () {
                if (runtime.leaving.get(actor.id) === actor) removeActor(runtime, actor);
            }, 'cubic-bezier(.4,0,.6,1)');
        });
        var speaker = presentation.speakerId === null || presentation.speakerId === undefined ? null : String(presentation.speakerId);
        var focused = speaker !== null && desired.has(speaker) && !desired.get(speaker).spec.special && !runtime.occluded;
        desired.forEach(function (actor) {
            if (!actor.motion) return;
            var filter = focused && actor.id !== speaker ? subduedFor(runtime) : neutral;
            if (actor.focus !== filter) {
                var from = computed(runtime, actor.motion, 'filter', actor.focus);
                cancelKind(runtime, actor, 'focus'); actor.motion.style.filter = filter; actor.focus = filter;
                if (!boundary && !staticUpdate && !presentation.covered) play(runtime, actor, 'focus', actor.motion, [{ filter: from }, { filter: filter }], 320);
            } else actor.motion.style.filter = filter;
        });
        runtime.target = target; runtime.initialized = true; runtime.updating = false;
        syncAllBreathing(runtime);
        desired.forEach(function (actor) { runPending(runtime, actor); });
        return root;
    }
    function settle(root) { var runtime = runtimes.get(root); if (runtime) settleRuntime(runtime); return root; }
    function pause(root, paused) {
        var runtime = runtimes.get(root);
        if (runtime) { runtime.paused = !!paused; if (runtime.paused) settleRuntime(runtime); syncAllBreathing(runtime); }
        return root;
    }
    function dispose(root) {
        var runtime = runtimes.get(root);
        if (!runtime) return;
        runtime.disposed = true;
        runtime.actors.forEach(function (actor) { removeActor(runtime, actor); });
        Array.from(runtime.leaving.values()).forEach(function (actor) { removeActor(runtime, actor); });
        if (typeof runtime.document.removeEventListener === 'function') runtime.document.removeEventListener('visibilitychange', runtime.visibilityChange);
        if (runtime.media) {
            if (typeof runtime.media.removeEventListener === 'function') runtime.media.removeEventListener('change', runtime.motionChange);
            else if (typeof runtime.media.removeListener === 'function') runtime.media.removeListener(runtime.motionChange);
        }
        runtime.actors.clear(); runtimes.delete(root);
    }
    function freezeClone(root) {
        if (!root || typeof root.cloneNode !== 'function') return null;
        settle(root);
        var clone = root.cloneNode(true); clone.dataset.presentationStatic = 'true';
        Array.from(clone.querySelectorAll('.gal-breathe')).forEach(function (node) {
            node.classList.remove('gal-breathing'); node.style.animation = 'none'; node.style.animationPlayState = 'paused';
        });
        return clone;
    }
    return { update: update, settle: settle, dispose: dispose, pause: pause, freezeClone: freezeClone };
}());
