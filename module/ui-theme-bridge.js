/* Shared theme sync for the main page and its five mini-game iframes. */
(function () {
    'use strict';

    const CHANNEL = 'dsh-minigame-theme';
    const THEME_REQUEST = 'dsh-minigame-theme-request';
    const THEME_SET = new Set(['ancient', 'flat', 'pixel']);
    const MANAGED_IFRAMES = Object.freeze([
        'blackjack-iframe',
        'battle-iframe',
        'farm-iframe',
        'alchemy-iframe',
        'worldmap-iframe'
    ]);
    const MINI_GAME_PAGES = new Set(['blackjack', 'battle', 'farm', 'alchemy', 'worldmap']);
    const isEmbedded = window.parent !== window;

    function isTheme(value) {
        return typeof value === 'string' && THEME_SET.has(value);
    }

    function applyTheme(theme) {
        if (!isTheme(theme) || !document.body) return;
        document.body.classList.remove('ui-style-ancient', 'ui-style-flat', 'ui-style-pixel');
        document.body.classList.add('ui-style-' + theme);
    }

    function themeFromUrl() {
        try {
            const params = new URLSearchParams(window.location.search);
            return isTheme(params.get('theme')) ? params.get('theme')
                : (isTheme(params.get('ui-style')) ? params.get('ui-style') : null);
        } catch (_error) {
            return null;
        }
    }

    function pageOriginFromReferrer() {
        if (!document.referrer) return null;
        try {
            return new URL(document.referrer).origin;
        } catch (_error) {
            return null;
        }
    }

    function parentOrigin() {
        const referrerOrigin = pageOriginFromReferrer();
        return !referrerOrigin || referrerOrigin === 'null' ? '*' : referrerOrigin;
    }

    function isAllowedParentMessage(event) {
        if (!isEmbedded || event.source !== window.parent) return false;
        const referrerOrigin = pageOriginFromReferrer();
        return referrerOrigin === null || event.origin === referrerOrigin;
    }

    function sendThemeRequest() {
        if (!isEmbedded) return;
        try {
            window.parent.postMessage({ type: THEME_REQUEST }, parentOrigin());
        } catch (_error) {
            /* A later iframe load/theme broadcast will retry synchronization. */
        }
    }

    function frameUrl(frame) {
        try {
            return new URL(frame.getAttribute('src') || document.baseURI, document.baseURI);
        } catch (_error) {
            return null;
        }
    }

    function frameOriginMatches(event, url) {
        if (!url) return false;
        return url.protocol === 'file:' ? event.origin === 'null' : event.origin === url.origin;
    }

    function findManagedFrame(event) {
        for (const id of MANAGED_IFRAMES) {
            const frame = document.getElementById(id);
            if (!frame || frame.tagName !== 'IFRAME' || frame.contentWindow !== event.source) continue;
            if (frameOriginMatches(event, frameUrl(frame))) return frame;
        }
        return null;
    }

    function parentTheme() {
        const body = document.body;
        return body && body.classList.contains('ui-style-pixel') ? 'pixel'
                : (body && body.classList.contains('ui-style-flat') ? 'flat' : 'ancient');
    }

    function sendTheme(frame, theme) {
        if (!frame || !frame.contentWindow || !isTheme(theme)) return;
        const url = frameUrl(frame);
        if (!url) return;
        const targetOrigin = url.protocol === 'file:' ? '*' : url.origin;
        try {
            frame.contentWindow.postMessage({ type: CHANNEL, theme: theme }, targetOrigin);
        } catch (_error) {
            /* A load event or child request will retry synchronization. */
        }
    }

    function broadcastTheme() {
        const theme = parentTheme();
        MANAGED_IFRAMES.forEach(function (id) {
            sendTheme(document.getElementById(id), theme);
        });
    }

    function onMessage(event) {
        const data = event.data;
        if (!data || typeof data !== 'object') return;

        if (MINI_GAME_PAGES.has(document.body && document.body.dataset.responsivePage)) {
            if (!isAllowedParentMessage(event) || data.type !== CHANNEL || !isTheme(data.theme)) return;
            applyTheme(data.theme);
            return;
        }

        if (data.type !== THEME_REQUEST) return;
        const frame = findManagedFrame(event);
        if (!frame) return;
        sendTheme(frame, parentTheme());
    }

    window.addEventListener('message', onMessage);

    function boot() {
        const body = document.body;
        if (!body) return;

        if (MINI_GAME_PAGES.has(body.dataset.responsivePage)) {
            applyTheme(themeFromUrl() || 'ancient');
            sendThemeRequest();
            return;
        }

        const frames = MANAGED_IFRAMES.map(function (id) {
            return document.getElementById(id);
        }).filter(function (frame) {
            return frame && frame.tagName === 'IFRAME';
        });
        if (!frames.length) return;

        frames.forEach(function (frame) {
            frame.addEventListener('load', broadcastTheme);
        });

        const observer = new MutationObserver(function (mutations) {
            if (mutations.some(function (mutation) { return mutation.attributeName === 'class'; })) {
                broadcastTheme();
            }
        });
        observer.observe(body, { attributes: true, attributeFilter: ['class'] });
        broadcastTheme();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
        boot();
    }
})();
