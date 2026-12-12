/* Corner controls track the HUD action buttons so the circles shrink/grow with the
   属性查看 / 跳过一周 row instead of holding a fixed px size. The whole right-hand column
   (gear, task info, camera reset, sightseeing, and the operation-layer input entry) shares
   one diameter: --dock-gear-size follows --dock-gear-ratio (1) so every button is level with
   the menu buttons the gear opens. --viewport-corner-size is kept only as the CSS fallback
   before this script runs. The probe must never be sized from either variable, or the two
   feed each other down to 12px. */
(function () {
    'use strict';
    let viewport = null, viewportObserver = null, probeObserver = null, probe = null;

    function apply() {
        if (!viewport || !probe) return;
        const height = probe.getBoundingClientRect().height;
        if (height > 0) {
            const ratio = parseFloat(getComputedStyle(viewport).getPropertyValue('--dock-gear-ratio')) || 0.8;
            const px = value => Math.round(Math.max(12, Math.min(64, value)) * 10) / 10 + 'px';
            viewport.style.setProperty('--viewport-corner-size', px(0.8 * height));
            viewport.style.setProperty('--dock-gear-size', px(ratio * height));
        }
    }
    // Defer two frames so a transition/font-settle that resized the probe has fully landed.
    function settle() {
        requestAnimationFrame(() => requestAnimationFrame(apply));
    }

    function bindProbe() {
        const next = viewport ? viewport.querySelector('#viewport-dock-menu .control-btn') : null;
        if (next === probe) return;
        if (probeObserver) { probeObserver.disconnect(); probeObserver = null; }
        probe = next;
        if (probe && typeof ResizeObserver !== 'undefined') {
            probeObserver = new ResizeObserver(() => settle());
            probeObserver.observe(probe);
        }
    }

    function start() {
        viewport = document.getElementById('main-viewport');
        if (!viewport) return;
        if (typeof ResizeObserver !== 'undefined') {
            viewportObserver = new ResizeObserver(() => settle());
            viewportObserver.observe(viewport);
        }
        bindProbe();
        settle();
        window.addEventListener('resize', settle);
        window.addEventListener('load', settle);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
}());
