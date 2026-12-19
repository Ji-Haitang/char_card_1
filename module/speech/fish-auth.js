/* Fish Account MCP: public OAuth client, authorization code + PKCE. */
var fishAuth = (function () {
    'use strict';
    const issuer = 'https://api.fish.audio';
    const resource = issuer + '/mcp';
    const cap = window.Capacitor;
    const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
    const bridge = native && cap.Plugins && cap.Plugins.FishAuth;
    const redirect = native ? 'com.jihaitang.jxz.fish://oauth/callback' : location.origin + location.pathname;
    const key = 'fish.oauth.v1';
    let session = {}, epoch = 0, pending, refreshing, storeError;
    let writes = Promise.resolve();
    function connected() {
        return !!(session.refresh || (session.access && session.until > Date.now()));
    }
    function billingAccepted() { return connected() && session.billingAccepted === true; }
    // Bind the click to this login, not to whichever account is active after the settings write.
    function billingConfirmation() {
        if (!connected()) return null;
        const version = epoch;
        return async function () {
            if (refreshing) await refreshing;
            if (epoch !== version || pending || session.pending || !connected()) throw Error('Fish 授权已变更，请重新确认扣费');
            if (!billingAccepted()) await persist({ ...session, billingAccepted:true }, version);
        };
    }
    function changed() { window.dispatchEvent(new Event('fish-auth-change')); }
    function persist(next, version) {
        const op = writes.then(async function () {
            if (version !== epoch) throw Error('授权已取消');
            const value = JSON.stringify(next);
            if (native) await bridge.save({ value: value === '{}' ? '' : value });
            else if (value === '{}') sessionStorage.removeItem(key);
            else sessionStorage.setItem(key, value);
            if (version !== epoch) throw Error('授权已取消');
            session = next;
        });
        writes = op.catch(function () {});
        return op;
    }
    async function post(path, fields) {
        const json = path === 'register';
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20000);
        try {
            const response = await fetch(issuer + '/oauth/' + path, {
                method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: controller.signal,
                headers: { 'Content-Type': json ? 'application/json' : 'application/x-www-form-urlencoded' },
                body: json ? JSON.stringify(fields) : new URLSearchParams(fields).toString()
            });
            if (path === 'revoke' && response.ok) return;
            const result = await response.json().catch(() => ({}));
            if (!response.ok || result.error) {
                const error = Error('Fish OAuth ' + path + ' 失败 (HTTP ' + response.status + ')');
                error.code = result.error;
                throw error;
            }
            return result;
        } finally { clearTimeout(timeout); }
    }
    function base64url(bytes) {
        return btoa(String.fromCharCode.apply(null, bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    }
    function random() { return base64url(crypto.getRandomValues(new Uint8Array(32))); }
    async function exchange(fields, version, client) {
        const result = await post('token', { client_id: client, resource, ...fields });
        if (typeof result.access_token !== 'string' || !result.access_token || !/^bearer$/i.test(result.token_type)) {
            throw Error('Fish 未返回有效授权');
        }
        await persist({ client, redirect: fields.redirect_uri || session.redirect, access: result.access_token,
            billingAccepted: fields.grant_type === 'refresh_token' && session.billingAccepted === true,
            refresh: result.refresh_token || fields.refresh_token,
            until: Date.now() + (Number(result.expires_in) || 3600) * 1000 }, version);
        if (pending && fields.code) pending.authorized = true;
        changed();
        return result.access_token;
    }
    function finish(error) {
        if (!pending) return;
        const p = pending;
        pending = null;
        clearTimeout(p.timer);
        if (p.channel) p.channel.close();
        if (p.popup) { try { p.popup.close(); } catch (_) {} }
        if (error) p.reject(error); else p.resolve(true);
    }
    async function callback(data) {
        const p = session.pending;
        if (!p || p.expires <= Date.now() || typeof data.url !== 'string' || !data.url.startsWith(redirect + '?')) return;
        const query = new URL(data.url).searchParams;
        if (query.get('state') !== p.state || p.used) return;
        p.used = true;
        const version = epoch;
        const client = p.client;
        try {
            await persist({ ...session, pending: undefined }, version);
            if ((query.has('iss') && query.get('iss') !== issuer) || query.has('error') || !query.get('code')) {
                throw Error('Fish 授权取消或回调无效');
            }
            await exchange({ grant_type: 'authorization_code', code: query.get('code'),
                code_verifier: p.verifier, redirect_uri: redirect }, version, client);
            if (version === epoch) finish();
        } catch (error) { if (version === epoch) finish(error); }
    }
    const ready = (async function () {
        try {
            if (native && !bridge) throw Error('当前安装包缺少 Fish 授权插件');
            if (!native) {
                const query = new URLSearchParams(location.search);
                const state = query.get('state');
                if (/^fish_[\w-]{43}$/.test(state) && (query.has('code') || query.has('error'))) {
                    const url = location.href;
                    history.replaceState(null, '', location.pathname);
                    const channel = new BroadcastChannel(state);
                    channel.postMessage({ url });
                    channel.close();
                    window.close();
                    return;
                }
            }
            const saved = native ? (await bridge.read()).value : sessionStorage.getItem(key);
            session = JSON.parse(saved || '{}') || {};
            if (native) await bridge.addListener('callback', callback);
            changed();
        } catch (error) { storeError = error; }
    })();
    function login() {
        if (pending) return pending.promise;
        if (!window.isSecureContext || (!native && !window.BroadcastChannel)) {
            return Promise.reject(Error('Fish 登录需要 HTTPS 或本机安全环境及现代浏览器'));
        }
        const popup = native ? null : window.open('about:blank', '_blank');
        if (!native && !popup) return Promise.reject(Error('请允许 Fish 登录弹窗'));
        if (popup) popup.opener = null;
        const p = pending = { popup };
        p.promise = new Promise((resolve, reject) => { p.resolve = resolve; p.reject = reject; });
        (async function () {
            await ready;
            if (storeError) throw storeError;
            if (refreshing) await refreshing.catch(() => {});
            if (pending !== p) return;
            const version = ++epoch;
            let client = session.redirect === redirect && session.client;
            if (!client) {
                const result = await post('register', { client_name: 'JXZ Speech', redirect_uris: [redirect],
                    application_type: native ? 'native' : 'web', grant_types: ['authorization_code', 'refresh_token'],
                    response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'mcp' });
                client = result.client_id;
                if (!client) throw Error('Fish 客户端注册失败');
            }
            const state = 'fish_' + random(), verifier = random();
            const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
            const url = new URL('https://fish.audio/oauth/authorize');
            url.search = new URLSearchParams({ client_id: client, redirect_uri: redirect, response_type: 'code',
                resource, scope: 'mcp', state, code_challenge: base64url(new Uint8Array(hash)), code_challenge_method: 'S256' });
            await persist({ ...session, pending: { client, state, verifier, expires: Date.now() + 600000 } }, version);
            p.timer = setTimeout(() => { if (pending === p) finish(Error('Fish 登录超时')); }, 600000);
            if (native) await bridge.open({ url: url.href });
            else {
                p.channel = new BroadcastChannel(state);
                p.channel.onmessage = event => callback(event.data);
                popup.location.replace(url.href);
            }
        })().catch(error => { if (pending === p) finish(error); });
        return p.promise;
    }
    async function logout() {
        await ready;
        const old = session;
        session = {};
        finish(Error('Fish 登录已取消'));
        await persist({}, ++epoch);
        changed();
        if (old.client) await Promise.all([old.refresh, old.access].filter(Boolean).map(token =>
            post('revoke', { client_id: old.client, token }).catch(() => {})));
    }
    async function token(force) {
        await ready;
        if (storeError) throw storeError;
        if ((pending && !pending.authorized) || (session.pending && session.pending.expires > Date.now())) throw Error('请先完成 Fish 授权或退出登录');
        if (!force && session.access && session.until > Date.now() + 30000) return session.access;
        if (refreshing) return refreshing;
        if (!session.refresh) throw Error('请先登录 Fish 账号');
        const version = epoch;
        refreshing = exchange({ grant_type: 'refresh_token', refresh_token: session.refresh }, version, session.client)
            .catch(async error => {
                if (version === epoch && error.code === 'invalid_grant') {
                    await persist({ client: session.client, pending: session.pending }, version);
                    changed();
                }
                throw error;
            }).finally(() => { refreshing = null; });
        return refreshing;
    }
    return Object.freeze({ connected, login, logout, token, ready, billingAccepted, billingConfirmation });
})();
