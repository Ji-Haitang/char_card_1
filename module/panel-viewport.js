/* Shared geometry host for the ancient- and pixel-style panels on compact screens. */
(function () {
    'use strict';

    const SMALL_WIDTH = 600;
    const SMALL_VIEWPORT_HEIGHT = 300;
    const SAFE_MARGIN = 8;
    const instances = new Set();
    const viewports = new Set();
    const inlineGeometry = ['position', 'z-index', 'left', 'top', 'right', 'bottom', 'width', 'height'];
    let bodyObserver = null;
    let viewportObserver = null;
    let visualViewportTarget = null;
    let refreshQueued = false;

    function finite(value, fallback) {
        return Number.isFinite(value) ? value : fallback;
    }

    function rememberInlineStyle(modal) {
        const style = modal.style;
        const result = {};
        inlineGeometry.forEach(function (property) {
            result[property] = {
                value: style.getPropertyValue(property),
                priority: style.getPropertyPriority(property)
            };
        });
        return result;
    }

    function restoreInlineStyle(modal, property, original) {
        const value = original[property];
        if (value.value) styleSet(modal, property, value.value, value.priority);
        else modal.style.removeProperty(property);
    }

    function styleSet(modal, property, value, priority) {
        modal.style.setProperty(property, value, priority || '');
    }

    function isCompactTheme(viewport) {
        const body = document.body;
        if (!body || (!body.classList.contains('ui-style-ancient') && !body.classList.contains('ui-style-pixel') && !body.classList.contains('ui-style-flat'))) return false;
        let visualWidth = 0;
        try {
            visualWidth = window.visualViewport && finite(window.visualViewport.width, 0);
        } catch (_) {}
        const width = visualWidth || finite(window.innerWidth, 0);
        return width <= SMALL_WIDTH || (viewport && viewport.clientHeight < SMALL_VIEWPORT_HEIGHT);
    }

    function visualRect() {
        let vv = null;
        try { vv = window.visualViewport || null; } catch (_) {}
        const width = finite(vv && vv.width, finite(window.innerWidth, 0));
        const height = finite(vv && vv.height, finite(window.innerHeight, 0));
        const offsetLeft = finite(vv && vv.offsetLeft, 0);
        const offsetTop = finite(vv && vv.offsetTop, 0);
        return {
            left: offsetLeft,
            top: offsetTop,
            width: Math.max(0, width),
            height: Math.max(0, height)
        };
    }

    function moveTo(modal, parent) {
        if (modal.parentElement === parent) return;
        const focused = modal.contains(document.activeElement) ? document.activeElement : null;
        parent.appendChild(modal);
        if (focused && focused.isConnected) {
            try { focused.focus({ preventScroll: true }); } catch (_) {}
        }
    }

    function apply(instance) {
        const modal = instance.modal;
        const viewport = instance.viewport;
        if (!modal || !viewport) return;

        const compact = isCompactTheme(viewport);
        if (compact) {
            if (document.body) moveTo(modal, document.body);
            const rect = visualRect();
            const safeLeft = 'max(' + SAFE_MARGIN + 'px, env(safe-area-inset-left, 0px))';
            const safeRight = 'max(' + SAFE_MARGIN + 'px, env(safe-area-inset-right, 0px))';
            const safeTop = 'max(' + SAFE_MARGIN + 'px, env(safe-area-inset-top, 0px))';
            const safeBottom = 'max(' + SAFE_MARGIN + 'px, env(safe-area-inset-bottom, 0px))';
            styleSet(modal, 'position', 'fixed');
            styleSet(modal, 'left', 'calc(' + rect.left + 'px + ' + safeLeft + ')');
            styleSet(modal, 'top', 'calc(' + rect.top + 'px + ' + safeTop + ')');
            styleSet(modal, 'right', 'auto');
            styleSet(modal, 'bottom', 'auto');
            styleSet(modal, 'width', 'max(0px, calc(' + rect.width + 'px - ' + safeLeft + ' - ' + safeRight + '))');
            styleSet(modal, 'height', 'max(0px, calc(' + rect.height + 'px - ' + safeTop + ' - ' + safeBottom + '))');
            styleSet(modal, instance.fontProperty, '14px');
            return;
        }

        moveTo(modal, viewport);
        restoreInlineStyle(modal, 'position', instance.original);
        restoreInlineStyle(modal, 'right', instance.original);
        restoreInlineStyle(modal, 'bottom', instance.original);

        const style = getComputedStyle(viewport);
        const left = parseFloat(style.borderLeftWidth) || 0;
        const top = parseFloat(style.borderTopWidth) || 0;
        const right = parseFloat(style.borderRightWidth) || 0;
        const bottom = parseFloat(style.borderBottomWidth) || 0;
        styleSet(modal, 'left', -left + 'px');
        styleSet(modal, 'top', -top + 'px');
        styleSet(modal, 'width', 'calc(100% + ' + (left + right) + 'px)');
        const vpRect = viewport.getBoundingClientRect();
        const vvRect = visualRect();
        const availH = vvRect.top + vvRect.height - Math.max(vvRect.top, vpRect.top);
        if (availH > 0 && vpRect.height > availH + 1) {
            styleSet(modal, 'height', Math.max(240, Math.floor(availH)) + 'px');
        } else {
            styleSet(modal, 'height', 'calc(100% + ' + (top + bottom) + 'px)');
        }
        const fontSize = Math.max(11, Math.min(22, viewport.clientWidth / 42));
        styleSet(modal, instance.fontProperty, fontSize + 'px');
    }

    function refresh() {
        instances.forEach(apply);
    }

    function queueRefresh() {
        if (refreshQueued) return;
        refreshQueued = true;
        const flush = function () {
            refreshQueued = false;
            refresh();
        };
        if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(flush);
        else window.setTimeout(flush, 0);
    }

    function ensureObservers() {
        if (!window.__panelViewportResizeBound) {
            window.__panelViewportResizeBound = true;
            window.addEventListener('resize', queueRefresh, { passive: true });
        }

        let vv = null;
        try { vv = window.visualViewport || null; } catch (_) {}
        if (vv && vv !== visualViewportTarget) {
            if (visualViewportTarget) {
                visualViewportTarget.removeEventListener('resize', queueRefresh);
                visualViewportTarget.removeEventListener('scroll', queueRefresh);
            }
            visualViewportTarget = vv;
            vv.addEventListener('resize', queueRefresh, { passive: true });
            vv.addEventListener('scroll', queueRefresh, { passive: true });
        }

        if (!bodyObserver && document.body && typeof MutationObserver === 'function') {
            bodyObserver = new MutationObserver(function (mutations) {
                if (mutations.some(function (mutation) { return mutation.attributeName === 'class'; })) queueRefresh();
            });
            bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        }

        if (!viewportObserver && typeof ResizeObserver === 'function') {
            viewportObserver = new ResizeObserver(queueRefresh);
        }
    }

    function mount(modal, options) {
        options = options || {};
        const viewport = document.getElementById('main-viewport');
        if (!modal || !viewport) return null;
        if (modal.__panelViewport) return modal.__panelViewport;

        const instance = {
            modal: modal,
            viewport: viewport,
            fontProperty: options.fontProperty || '--panel-font',
            original: rememberInlineStyle(modal)
        };
        const api = {
            modal: modal,
            viewport: viewport,
            size: function () { apply(instance); },
            isOpen: function () { return modal.style.display === 'block'; },
            open: function (opener) {
                api.opener = opener && opener.isConnected ? opener : null;
                apply(instance);
                modal.style.display = 'block';
            },
            close: function () {
                modal.style.display = 'none';
                if (api.opener && api.opener.isConnected) {
                    try { api.opener.focus({ preventScroll: true }); } catch (_) {}
                }
                api.opener = null;
            },
            opener: null
        };
        instance.api = api;
        instances.add(instance);
        viewports.add(viewport);
        viewport.appendChild(modal);
        ensureObservers();
        if (viewportObserver && viewports.size === 1) viewportObserver.observe(viewport);
        apply(instance);
        modal.__panelViewport = api;
        return api;
    }

    window.PanelViewport = Object.freeze({ mount, refresh: queueRefresh });
})();
