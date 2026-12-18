/** One passive progress chip. Only explicit button clicks can authorize a batch. */
(function () {
    'use strict';
    const labels = {
        queued: '配音排队中', running: '配音中', approval: '待确认配音',
        failed: '配音未完成', stopped: '配音已停', complete: '配音完成',
    };
    let root, current, hideTimer, pendingId;
    function mount() {
        const style = document.createElement('style');
        style.textContent = `
            #speech-background { position:fixed;z-index:960;pointer-events:none;
                top:calc(env(safe-area-inset-top,0px) + 6px);left:0;right:0;margin:auto;
                box-sizing:border-box;width:fit-content;max-width:calc(100vw - 20px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));
                padding:3px 6px 3px 12px;border:1px solid #e3d3ac55;border-radius:17px;
                background:#2f271eee;color:#fff4de;font:13px/1.4 system-ui,sans-serif;
                box-shadow:0 2px 8px #18100033; }
            #speech-background [hidden],#speech-background[hidden]{display:none!important}
            #speech-background .sb-bar{display:flex;gap:5px;align-items:center;flex-wrap:wrap;justify-content:center}
            #speech-background button{pointer-events:auto;touch-action:manipulation;cursor:pointer;
                margin:0;padding:3px 8px;min-height:30px;min-width:30px;width:auto;
                border:0;border-radius:13px;background:#faebce;color:#403526;font:inherit;}
            #speech-background button:disabled{opacity:.6;cursor:wait}
            #speech-background button[data-action="dismiss"]{background:transparent;color:inherit;font-size:17px}
            #speech-background .sb-detail{max-width:min(70vw,26rem);margin:2px auto 4px;
                font-size:12px;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;
                -webkit-line-clamp:2;overflow:hidden;color:#ffe0b0}
        `;
        document.head.appendChild(style);
        root = document.createElement('aside');
        root.id = 'speech-background';
        root.setAttribute('aria-label', '后台配音');
        root.innerHTML = '<div class="sb-bar"><span role="status"></span>' +
            '<button type="button" data-action="retry"></button>' +
            '<button type="button" data-action="stop">停止</button>' +
            '<button type="button" data-action="dismiss" aria-label="关闭提示">×</button></div>' +
            '<div class="sb-detail" role="status"></div>';
        root.addEventListener('click', act);
        document.body.appendChild(root);
    }
    function hide() {
        clearTimeout(hideTimer);
        current = null;
        root.hidden = true;
    }
    function render() {
        const { id, phase, done, total, message } = current;
        const final = phase === 'complete' || phase === 'stopped';
        const retry = root.querySelector('[data-action="retry"]');
        const stop = root.querySelector('[data-action="stop"]');
        const detail = root.querySelector('.sb-detail');
        root.hidden = false;
        root.dataset.phase = phase;
        root.querySelector('span').textContent = labels[phase] + (total > 0 ? ` ${done || 0}/${total}` : '');
        retry.hidden = phase !== 'failed' && phase !== 'approval';
        retry.textContent = phase === 'approval' ? '确认费用' : '重试';
        stop.hidden = final || phase === 'failed';
        stop.textContent = phase === 'approval' ? '跳过' : '停止';
        retry.disabled = stop.disabled = pendingId === id;
        root.querySelector('[data-action="dismiss"]').hidden = phase !== 'failed';
        detail.textContent = message || '';
        detail.hidden = !message || (phase !== 'approval' && phase !== 'failed' && !current.actionError);
    }
    async function act(event) {
        const action = event.target.dataset.action;
        if (!current || !action) return;
        event.stopPropagation();
        if (action === 'dismiss') return hide();
        const { id, phase, total, message } = current;
        if (pendingId === id) return;
        if (action === 'retry') {
            const title = phase === 'approval' ? '确认合成此批配音' : '确认重试此批未完成的配音';
            if (!confirm(`${title}${total ? `（本批共 ${total} 片段）` : ''}？\n${message || ''}\n会按 Fish 实际合成量扣费，重试可能再次扣费。确认即同意本批费用。`)) return;
        }
        pendingId = id;
        render();
        try {
            if (action === 'retry') await speechTurn.retryBackground(id);
            else await speechTurn.stopBackground(id);
        } catch (error) {
            if (current?.id === id && current.phase === phase) {
                current.message = error.message || '未能执行配音操作，请稍后再试。';
                current.actionError = true;
            }
        } finally {
            if (pendingId === id) pendingId = null;
            if (current?.id === id) render();
        }
    }
    window.addEventListener('speech-background-change', ({ detail }) => {
        if (!detail?.id || !Object.hasOwn(labels, detail.phase)) return;
        if (!root) mount();
        clearTimeout(hideTimer);
        current = { ...detail };
        render();
        if (detail.phase === 'complete' || detail.phase === 'stopped') hideTimer = setTimeout(hide, 2000);
    });
})();
