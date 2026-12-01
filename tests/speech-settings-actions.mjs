// 水墨展开动画会暂时裁去控件。等真实命中再按下，避免点到上一层背景。
export async function clickVisibleControl(page, selector) {
    const control = await page.waitForSelector(selector, { visible: true });
    await control.evaluate(node => node.scrollIntoView({ block: 'nearest', behavior: 'instant' }));
    const point = await page.waitForFunction(target => {
        const node = document.querySelector(target);
        if (!node || node.disabled || node.closest('[inert]')) return false;
        const moving = document.getAnimations().some(animation => {
            const running = animation.pending || animation.playState === 'running';
            return running && Number.isFinite(animation.effect?.getComputedTiming().endTime);
        });
        if (moving) return false;
        const rect = node.getBoundingClientRect();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        if (!node.contains(document.elementFromPoint(x, y))) return false;
        return { x, y };
    }, { timeout: 10000 }, selector).catch(error => {
        throw Error(`玩家操作未命中 ${selector}: ${error.message}`);
    });
    const { x, y } = await point.jsonValue();
    await page.mouse.click(x, y);
}

export async function openDock(page) {
    const gear = '#viewport-dock-gear';
    const expanded = await page.$eval(gear, node => node.getAttribute('aria-expanded'));
    if (expanded !== 'true') await clickVisibleControl(page, gear);
    await page.waitForSelector('#viewport-dock.open');
}

export async function openAiConfig(page) {
    await openDock(page);
    if (!await page.$('#system-dropdown.show')) {
        await clickVisibleControl(page, '#viewport-dock-menu .be-seal-system');
    }
    await clickVisibleControl(page, '#system-dropdown [onclick="showConfigModal()"]');
    await page.waitForSelector('#api-config-modal #sr-enabled', { visible: true });
}
