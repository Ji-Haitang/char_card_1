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
    // 好感卡和山上 2D 操作层共用静态图；像素只用于演出，不改变这两处原有画风。
    function modernStill(name) {
        return read() === 'modern' ? _assetUrl('img/NPC/天山派人设新/' + name + '.webp') : null;
    }
    return Object.freeze({ KEY: KEY, read: read, write: write, resolve: resolve, onChange: onChange, modernStill: modernStill });
})();
