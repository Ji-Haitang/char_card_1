import path from 'node:path';
import { createRequire } from 'node:module';
const root = process.cwd();
const require = createRequire(path.join(root, 'scene3d/package.json'));
const puppeteer = require('puppeteer-core');
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox', '--disable-gpu', '--mute-audio'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const creation = { n: '侠客', d: '普通', t: { 根骨: 20, 悟性: 15, 心性: 35, 魅力: 10 }, bg: 'A' };
try {
    await page.setViewport({ width: 390, height: 844 });
    await page.goto('http://127.0.0.1:8781/index.html?intent=newGame&creation=' + encodeURIComponent(JSON.stringify(creation)), { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => typeof applyUIStyle === 'function' && document.getElementById('gs-ui-style-select'));
    await new Promise(resolve => setTimeout(resolve, 2500));
    const result = await page.evaluate(async () => {
        const link = document.getElementById('theme-css');
        const select = document.getElementById('gs-ui-style-select');
        const viewport = document.getElementById('main-viewport');
        const titleProbe = document.createElement('div');
        titleProbe.className = 'scene-title'; titleProbe.textContent = '后山'; viewport.appendChild(titleProbe);
        const nestedTitleContainer = document.createElement('div');
        nestedTitleContainer.className = 'slg-layer-container';
        nestedTitleContainer.style.cssText = 'position:absolute;top:0;left:0;width:120px;height:120px;z-index:-1';
        const nestedTitleProbe = document.createElement('div');
        nestedTitleProbe.className = 'scene-title'; nestedTitleProbe.textContent = '山门';
        nestedTitleContainer.appendChild(nestedTitleProbe); viewport.appendChild(nestedTitleContainer);
        const locationRing = document.createElement('div');
        locationRing.className = 'location-selection-overlay show'; viewport.appendChild(locationRing);
        const runtimeProbe = document.createElement('div');
        runtimeProbe.className = 'scene3d-runtime';
        const locationProbe = document.createElement('span');
        locationProbe.className = 'scene3d-location-label'; locationProbe.textContent = '后山';
        runtimeProbe.appendChild(locationProbe);
        (document.getElementById('sect-3d-root') || viewport).appendChild(runtimeProbe);
        const snapshot = style => {
            select.value = String(style);
            gsOnUIStyle(select);
            return {
                style,
                classes: document.body.className,
                themeDisabled: !!link.disabled,
                selected: select.value,
                hint: document.getElementById('gs-ui-hint')?.textContent,
                bodyFont: getComputedStyle(document.body).fontFamily,
                bodyBackground: getComputedStyle(document.body).backgroundColor,
                viewportBackground: getComputedStyle(document.querySelector('.viewport')).backgroundColor,
                title: (() => { const s=getComputedStyle(titleProbe); return {font:s.fontFamily,top:s.top,right:s.right,padding:s.padding,writingMode:s.writingMode,before:getComputedStyle(titleProbe,'::before').backgroundImage}; })(),
                nestedTitle: (() => { const s=getComputedStyle(nestedTitleProbe); return {fontSize:s.fontSize,padding:s.padding,borderRadius:s.borderRadius,position:s.position}; })(),
                locationFont: getComputedStyle(locationProbe).fontFamily
            };
        };
        const ancient = snapshot(0);
        const flat = snapshot(1);
        const pixel = snapshot(2);
        const npcMenu = document.createElement('div');
        npcMenu.className = 'npc-selection-overlay scene3d-npc-selection scene3d-menu show';
        npcMenu.innerHTML = '<div class="npc-selection-frame"><div class="npc-selection-name">测试NPC</div><div class="npc-selection-desc">NPC说明文字</div><div class="npc-selection-options"><button class="npc-selection-option">互动</button></div></div>';
        viewport.appendChild(npcMenu);
        const npcMenuStyle = getComputedStyle(npcMenu);
        const npcNameStyle = getComputedStyle(npcMenu.querySelector('.npc-selection-name'));
        const npcOptionStyle = getComputedStyle(npcMenu.querySelector('.npc-selection-option'));
        const npcFrameImage = getComputedStyle(npcMenu.querySelector('.npc-selection-frame'), '::before').backgroundImage;
        const npcDescStyle = getComputedStyle(npcMenu.querySelector('.npc-selection-desc'));
        const pixelNpcOverlay = {
            background: npcMenuStyle.backgroundColor,
            backgroundImage: npcMenuStyle.backgroundImage,
            borderWidth: npcMenuStyle.borderTopWidth,
            boxShadow: npcMenuStyle.boxShadow,
            nameFont: npcNameStyle.fontFamily,
            optionFont: npcOptionStyle.fontFamily,
            optionBackground: npcOptionStyle.backgroundImage,
            optionBorder: npcOptionStyle.borderTopWidth,
            frameImage: npcFrameImage,
            descriptionBackground: npcDescStyle.backgroundColor,
            descriptionImage: npcDescStyle.backgroundImage
        };
        const npc2d = document.createElement('div');
        npc2d.className = 'npc-selection-overlay show';
        npc2d.innerHTML = '<div class="npc-selection-close-area"></div><div class="npc-selection-frame options-left"><div class="npc-selection-name">测试NPC</div><div class="npc-selection-options"><button class="npc-selection-option">互动</button><button class="npc-selection-option disabled" disabled>已送礼</button></div><div class="npc-selection-desc desc-offset-right">NPC说明文字</div></div>';
        viewport.appendChild(npc2d);
        const npc2dFrame = npc2d.querySelector('.npc-selection-frame');
        const npc2dName = npc2d.querySelector('.npc-selection-name');
        const npc2dCloseArea = npc2d.querySelector('.npc-selection-close-area');
        const npc2dOption = npc2d.querySelector('.npc-selection-option');
        const npc2dDisabled = npc2d.querySelector('.npc-selection-option:disabled');
        const npc2dDesc = npc2d.querySelector('.npc-selection-desc');
        const npc2dRect = npc2d.getBoundingClientRect();
        const closeAreaRect = npc2dCloseArea.getBoundingClientRect();
        const pixelNpc2d = {
            display: getComputedStyle(npc2d).display,
            frameImage: getComputedStyle(npc2dFrame,'::before').backgroundImage,
            nameFont: getComputedStyle(npc2dName).fontFamily,
            ringSize: Math.min(npc2dFrame.clientWidth, npc2dFrame.clientHeight),
            nameTop: getComputedStyle(npc2dName).top,
            nameLetterSpacing: getComputedStyle(npc2dName).letterSpacing,
            nameTextShadow: getComputedStyle(npc2dName).textShadow,
            optionFont: getComputedStyle(npc2dOption).fontFamily,
            optionBackground: getComputedStyle(npc2dOption).backgroundImage,
            descImage: getComputedStyle(npc2dDesc).backgroundImage,
            descPosition: getComputedStyle(npc2dDesc).position,
            closeArea: { width: closeAreaRect.width, height: closeAreaRect.height, overlayWidth: npc2dRect.width, overlayHeight: npc2dRect.height, pointerEvents: getComputedStyle(npc2dCloseArea).pointerEvents, zIndex: getComputedStyle(npc2dCloseArea).zIndex },
            disabled: { color: getComputedStyle(npc2dDisabled).color, background: getComputedStyle(npc2dDisabled).backgroundColor, border: getComputedStyle(npc2dDisabled).borderTopWidth, opacity: getComputedStyle(npc2dDisabled).opacity }
        };
        const pixelLocationRing = {
            display: getComputedStyle(locationRing).display,
            width: getComputedStyle(locationRing).width,
            height: getComputedStyle(locationRing).height,
            background: getComputedStyle(locationRing).backgroundImage,
            transform: getComputedStyle(locationRing).transform,
            pointerEvents: getComputedStyle(locationRing).pointerEvents
        };
        const pixelSceneChrome = {
            titleFont: pixel.title.font,
            titleWritingMode: pixel.title.writingMode,
            titleTop: pixel.title.top,
            titleRight: pixel.title.right,
            titlePadding: pixel.title.padding,
            titleImage: pixel.title.before,
            nestedTitle: pixel.nestedTitle,
            locationFont: pixel.locationFont,
            ancientTitleGeometry: Math.abs(parseFloat(ancient.title.top) - parseFloat(pixel.title.top)) < 0.5 && Math.abs(parseFloat(ancient.title.right) - parseFloat(pixel.title.right)) < 0.5 && ancient.title.padding === pixel.title.padding && ancient.title.writingMode === pixel.title.writingMode,
            ancientNestedTitleGeometry: ancient.nestedTitle.fontSize === pixel.nestedTitle.fontSize && ancient.nestedTitle.padding === pixel.nestedTitle.padding && ancient.nestedTitle.borderRadius === pixel.nestedTitle.borderRadius
        };
        npc2d.remove(); titleProbe.remove(); nestedTitleContainer.remove(); locationRing.remove(); runtimeProbe.remove();
        npcMenu.remove();
        select.value = '2';
        gsOnUIStyle(select);
        await new Promise(resolve => setTimeout(resolve, 120));
        const iframe = document.getElementById('blackjack-iframe');
        if (iframe) {
            const loaded = new Promise(resolve => iframe.addEventListener('load', resolve, { once: true }));
            iframe.src = 'blackjack.html';
            await loaded;
            await new Promise(resolve => setTimeout(resolve, 120));
        }
        return {
            ancient,
            flat,
            pixel,
            pixelNpcOverlay,
            pixelNpc2d,
            pixelLocationRing,
            pixelSceneChrome,
            selectedAfterChange: select.value,
            classAfterChange: document.body.className,
            iframeClass: iframe?.contentDocument?.body?.className || null,
            iframeFont: iframe ? getComputedStyle(iframe.contentDocument.body).fontFamily : null,
            iframePixel: iframe?.contentDocument?.body?.classList.contains('ui-style-pixel') || false
        };
    });
    const checks = {
        ancient: result.ancient.classes.includes('ui-style-ancient') && !result.ancient.themeDisabled && result.ancient.selected === '0' && result.ancient.hint === '古风' && result.ancient.bodyBackground === 'rgb(214, 210, 196)',
        flat: result.flat.classes.includes('ui-style-flat') && result.flat.themeDisabled && result.flat.selected === '1' && result.flat.hint === '扁平' && result.flat.bodyBackground === 'rgb(13, 18, 32)',
        pixel: result.pixel.classes.includes('ui-style-pixel') && result.pixel.themeDisabled && result.pixel.selected === '2' && result.pixel.hint === '像素' && result.pixel.bodyFont.includes('Fusion Pixel UI') && result.pixel.bodyBackground === 'rgb(5, 5, 6)',
        pixelNpcOverlay: result.pixelNpcOverlay.background === 'rgba(0, 0, 0, 0)' && result.pixelNpcOverlay.backgroundImage === 'none' && result.pixelNpcOverlay.borderWidth === '0px' && result.pixelNpcOverlay.boxShadow === 'none' && result.pixelNpcOverlay.nameFont.includes('Fusion Pixel UI') && result.pixelNpcOverlay.optionFont.includes('Fusion Pixel UI') && result.pixelNpcOverlay.optionBackground === 'none' && result.pixelNpcOverlay.optionBorder === '0px' && result.pixelNpcOverlay.frameImage.startsWith('url(') && result.pixelNpcOverlay.descriptionBackground === 'rgba(0, 0, 0, 0)' && result.pixelNpcOverlay.descriptionImage.startsWith('url('),
        pixelNpc2d: result.pixelNpc2d.display === 'block' && result.pixelNpc2d.frameImage.startsWith('url(') && result.pixelNpc2d.nameFont.includes('Fusion Pixel UI') && Math.abs(parseFloat(result.pixelNpc2d.nameTop) / result.pixelNpc2d.ringSize + .04) < .001 && Math.abs(parseFloat(result.pixelNpc2d.nameLetterSpacing) / result.pixelNpc2d.ringSize - .006) < .001 && result.pixelNpc2d.nameTextShadow.includes('rgb(0, 0, 0)') && result.pixelNpc2d.optionFont.includes('Fusion Pixel UI') && result.pixelNpc2d.optionBackground === 'none' && result.pixelNpc2d.descImage.startsWith('url(') && result.pixelNpc2d.descPosition === 'absolute',
        pixelNpcDismissalAndDisabled: result.pixelNpc2d.closeArea.pointerEvents === 'auto' && result.pixelNpc2d.closeArea.zIndex === '50' && Math.abs(result.pixelNpc2d.closeArea.width - result.pixelNpc2d.closeArea.overlayWidth) < 1 && Math.abs(result.pixelNpc2d.closeArea.height - result.pixelNpc2d.closeArea.overlayHeight) < 1 && result.pixelNpc2d.disabled.color === 'rgb(153, 153, 153)' && result.pixelNpc2d.disabled.background === 'rgba(0, 0, 0, 0)' && result.pixelNpc2d.disabled.border === '0px',
        pixelLocationRing: result.pixelLocationRing.display === 'block' && Math.abs(parseFloat(result.pixelLocationRing.width) - 390 * .14) < 1 && result.pixelLocationRing.background.startsWith('url(') && result.pixelLocationRing.pointerEvents === 'none',
        pixelSceneChrome: result.pixelSceneChrome.titleFont.includes('Fusion Pixel UI') && result.pixelSceneChrome.titleWritingMode === 'vertical-rl' && result.pixelSceneChrome.titleImage.startsWith('url(') && result.pixelSceneChrome.locationFont.includes('Fusion Pixel UI') && result.pixelSceneChrome.ancientTitleGeometry && result.pixelSceneChrome.ancientNestedTitleGeometry,
        selectSwitch: result.selectedAfterChange === '2' && result.classAfterChange.includes('ui-style-pixel'),
        iframe: result.iframePixel && result.iframeFont?.includes('Fusion Pixel UI')
    };
    console.log(JSON.stringify({ checks, result, errors }, null, 2));
    if (errors.length || Object.values(checks).some(pass => !pass)) process.exitCode = 1;
} finally {
    await browser.close();
}
