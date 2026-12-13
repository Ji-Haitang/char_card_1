/** 演出动效强度（GM0 门派演出 / 横屏阅卷 / GM1 下山游历剧情演出共用）：
 *  与「启用3D场景」「演出立绘风格」都无关的独立显示偏好。
 *  off    = 不播任何立绘动效（走位、进退场、情绪反应、焦点明暗过渡全部瞬时到位）；
 *  normal = 标准（默认）：幅度与时长放大到肉眼可辨，仍克制；
 *  strong = 强：幅度再放大一档。
 *  只存本机偏好、不进存档；呼吸微动保持关闭，不受本设置影响。 */
var galPortraitMotion = (function () {
    'use strict';
    var KEY = 'jxz_gal_portrait_motion_v1';
    var VALUES = ['off', 'normal', 'strong'];
    var listeners = [];
    // localStorage 不可用（沙箱/隐私模式）时的会话内取值，保证写入后同会话内仍能读到。
    var fallback = 'normal';
    function normalize(value) { return VALUES.indexOf(value) >= 0 ? value : 'normal'; }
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
            try { listener(next); } catch (e) { console.warn('[GAL] 演出动效监听失败:', e && e.message); }
        });
        return next;
    }
    function onChange(listener) { if (typeof listener === 'function') listeners.push(listener); }
    return Object.freeze({ KEY: KEY, VALUES: VALUES.slice(), read: read, write: write, onChange: onChange });
})();
