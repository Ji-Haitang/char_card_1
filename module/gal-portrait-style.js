/** 演出层素材风格（GameMode 0 演出与横屏阅卷共用）：与「启用3D场景」完全解耦的独立显示偏好。
 *  pixel  = 3D.ver 场景截图 + 像素立绘 + 像素形体（缩小/上移/脚底阴影/左侧镜像）；
 *  normal = 2D 场景图 + 正常比例立绘（默认）。
 *  只存本机偏好、不进存档；GameMode 1 战斗演出恒 normal。 */
var galPortraitStyle = (function () {
    'use strict';
    var KEY = 'jxz_gal_portrait_style_v1';
    var listeners = [];
    // localStorage 不可用（沙箱/隐私模式）时的会话内取值，保证写入后同会话内仍能读到。
    var fallback = 'normal';
    function normalize(value) { return value === 'pixel' ? 'pixel' : 'normal'; }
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
    // 只有自由行动模式的演出层/阅卷允许像素包；GM1 恒 normal。
    function resolve(mode) { return Number(mode) === 0 && read() === 'pixel' ? 'pixel' : 'normal'; }
    function onChange(listener) { if (typeof listener === 'function') listeners.push(listener); }
    return Object.freeze({ KEY: KEY, read: read, write: write, resolve: resolve, onChange: onChange });
})();
