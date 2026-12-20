/** 演出层素材风格（演出与横屏阅卷共用）：与「启用3D场景」完全解耦的独立显示偏好。
 *  pixel  = 3D.ver 场景截图 + 像素立绘 + 像素形体（缩小/上移/脚底阴影/左侧镜像）；
 *  normal = 2D 场景图 + 经典立绘；modern = 同场景与动效 + 全新立绘（默认）。
 *  只存本机偏好、不进存档。 */
var galPortraitStyle = (function () {
    'use strict';
    var KEY = 'jxz_gal_portrait_style_v1';
    var listeners = [];
    // localStorage 不可用（沙箱/隐私模式）时的会话内取值，保证写入后同会话内仍能读到。
    var fallback = 'modern';
    function normalize(value) { return value === 'pixel' || value === 'normal' ? value : 'modern'; }
    function read() {
        try {
            return normalize(window.localStorage.getItem(KEY));
        } catch (e) {
            return fallback;
        }
    }
    function write(value) {
        var next = normalize(value);
        fallback = next;
        try { window.localStorage.setItem(KEY, next); } catch (e) {}
        listeners.slice().forEach(function (listener) {
            try { listener(next); } catch (e) { console.warn('[GAL] 演出立绘风格监听失败:', e && e.message); }
        });
        return next;
    }
    // 下山时像素偏好临时使用全新立绘，回山后仍保留像素偏好。
    function resolve(mode) {
        var style = read();
        return Number(mode) === 1 && style === 'pixel' ? 'modern' : style;
    }
    function onChange(listener) { if (typeof listener === 'function') listeners.push(listener); }
    // 好感卡仅取静态图，操作层还取表情；像素只用于演出，两处继续沿用经典画风。
    function menuCandidates(id, name, emotion, staticOnly) {
        return galSceneResources.portraitCandidates({ npc: name, emotion: emotion }, {
            skin: read() === 'modern' ? 'modern' : 'normal',
            assetUrl: typeof _assetUrl === 'function' ? _assetUrl : null,
            basePortrait: npcPortraits[id], staticOnly: staticOnly
        });
    }
    // 已耗尽时隐藏破图；重新切换风格或表情可以恢复。失败回调不得覆盖较新的选图。
    function setMenuPortrait(img, urls, onMissing) {
        var index = 0;
        function load() {
            var src = urls[index];
            img.style.visibility = src ? '' : 'hidden';
            if (src) img.src = src;
            else img.onerror = null;
        }
        img.onerror = function failed() {
            if (img.onerror !== failed) return;
            if (onMissing) onMissing(urls[index]);
            index++;
            load();
        };
        load();
    }
    return Object.freeze({ KEY: KEY, read: read, write: write, resolve: resolve, onChange: onChange,
        menuCandidates: menuCandidates, setMenuPortrait: setMenuPortrait });
})();
