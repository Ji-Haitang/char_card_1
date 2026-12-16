/* 漫画符号只使用本地矢量路径。位置取原图坐标，生命周期交给 galPortraitEffects。 */
var galPortraitMarks = (function () {
    'use strict';
    // [中心横坐标、中心纵坐标、边长]，分别按图宽、图高、图宽的百分比计。
    const normal = {
        呼延显:[58.5,26,6.5], 唐沐梨:[40.5,32.5,6.5], 姬姒:[61.3,28,6.5],
        安慕:[61,40,6.5], 施延年:[37.5,37,6], 洛潜幽:[31,38.5,6],
        洞庭君:[39.5,48,6.5], 玄天青:[61.5,24,6], 破阵子:[61.5,14,7],
        神秘杂役:[58.5,17.5,6], 苓雪妃:[39,27,6], 萧白瑚:[39.5,43.5,6.5],
        钱塘君:[61.5,35,6.5], 雨烛:[60.5,43,6.5], 鹿椿若:[60.5,39.5,6.5],
        '呼延显:得意':[60,26,6.5],
        '破阵子:大笑':[59.5,14,7], '破阵子:哭泣':[60,14,7], '破阵子:兴奋':[63,14,7]
    };
    const modern = {
        安慕:[58.8,39.1,6], 呼延显:[56.8,24.4,6.5], 唐沐梨:[39.6,29.9,6],
        姬姒:[63.8,32.3,6], 施延年:[41.2,36.1,6], 洛潜幽:[58.6,33.5,6],
        洞庭君:[39,45.1,5.8], 玄天青:[57.2,19.4,6], 破阵子:[58.2,12,6.5],
        神秘杂役:[58,17.3,5.8], 苓雪妃:[59.3,26.7,6.5], 萧白瑚:[38.5,43.6,6],
        钱塘君:[40.3,31.4,6.5], 雨烛:[61.7,38.7,6], 鹿椿若:[59.5,40.5,6],
        '洞庭君:害怕':[30.3,47.5,5.8], '洞庭君:紧张':[43.2,45.1,5.8], '钱塘君:不满':[32.5,37.5,6.5],
        '姬姒:大笑':[60,32.3,6], '姬姒:害怕':[67.5,33,6], '呼延显:害羞':[53.2,24.4,6.5],
        '呼延显:哭泣':[54.4,24.4,6.5], '呼延显:大笑':[54.4,24.4,6.5], '呼延显:生气':[53.8,24.4,6.5],
        '唐沐梨:紧张':[37.8,29.9,6], '破阵子:哭泣':[60.8,12,6.5], '破阵子:紧张':[56.5,12,6.5],
        '鹿椿若:哭泣':[57.1,40.5,6]
    };
    // 放射线在发缘上方展开。侧别独立配置，头偏离画布中心时也能正确镜像。
    const raysLeft = {
        normal: new Set(['唐沐梨','施延年','洛潜幽','洞庭君','苓雪妃','萧白瑚']),
        modern: new Set(['唐沐梨','施延年','洞庭君','萧白瑚','钱塘君'])
    };
    // [向外、向上]，按原图宽高百分比校准角、长耳与偏头姿势。
    const rayOffsets = {
        normal: { 安慕:[2.6,6], 唐沐梨:[2.2,6], 洞庭君:[2.6,5], 鹿椿若:[3.2,5], 萧白瑚:[2.4,5], '破阵子:惊讶':[0,6] },
        modern: { 鹿椿若:[3.6,5], 洞庭君:[2.4,5], 安慕:[2,6], '呼延显:惊讶':[-.4,6], '破阵子:惊讶':[2.5,6], '姬姒:大笑':[.2,6] }
    };
    const heartActors = new Set(['破阵子','钱塘君','姬姒','呼延显','安慕','唐沐梨','玄天青','苓雪妃']);
    const moods = {
        生气: 'rage', 害羞: 'heart', 发情: 'heart', 害怕: 'dread', 紧张: 'dread', 惊讶: 'burst',
        为难: 'sweat', 尴尬: 'sweat', 哭泣: 'rain', 悲伤: 'rain', 不满: 'tangle',
        得意: 'glint', 兴奋: 'stars', 大笑: 'rays'
    };
    // 浅色包边与深色轮廓让符号在头发和场景交界处仍然清晰。
    function ink(d, fill, edge, weight = 4) {
        return `<path d="${d}" fill="${fill}" stroke="#fff9ec" stroke-width="${weight + 6}"/>` +
            `<path d="${d}" fill="${fill}" stroke="${edge}" stroke-width="${weight}"/>`;
    }
    const drop = ink('M49 8C48 28 25 48 25 64A24 24 0 0 0 73 64C73 45 56 30 49 8Z', '#69dcff', '#254574') +
        '<path d="M36 66Q34 60 41 51" fill="none" stroke="white" stroke-width="6"/>';
    const star = ink('M50 5Q55 43 84 49Q55 55 50 94Q44 55 16 49Q44 43 50 5Z', '#ffda50', '#883f20');
    const heart = ink('M49 87C32 72 4 55 9 32C13 12 37 10 49 30C62 8 88 12 91 33C95 55 65 75 49 87Z', '#ff537a', '#8b2547') +
        '<path d="M20 37Q21 27 32 27" stroke="#ffefec" stroke-width="7" fill="none"/>';
    function piece(shape, x, y, scale, angle = 0) {
        return `<g transform="translate(${x} ${y}) scale(${scale}) rotate(${angle} 50 50)"><g class="gal-mark-piece">${shape}</g></g>`;
    }
    // 三个楔形共用同一虚拟圆心，窄端朝向头部。镜像仅作用于内层图形。
    function fan(color, edge, length) {
        const ray = ink('M-4 -28L-9 -' + length + 'H9L4 -28Z', color, edge, 3.5);
        return [23, 54, 85].map((angle, i) =>
            '<g transform="translate(1 87) rotate(' + angle + ') scale(' + (i === 1 ? 1 : .82) + ')">' + ray + '</g>'
        ).join('');
    }
    const shapes = {
        rage: [0,90,180,270].map(angle => `<g transform="rotate(${angle} 50 50)">${ink('M9 32Q34 35 33 8L45 12Q43 43 12 45Z', '#ff473c', '#851b2a')}</g>`).join(''),
        heart: piece(heart, 1, 26, .71, -14) + piece(heart, 57, 0, .44, 16),
        dread: ink('M13 20L17 67M32 9L35 84M51 14L54 94M70 8L72 74M88 18L89 53', 'none', '#251e3c', 8),
        burst: fan('#ffc536', '#803230', 103),
        sweat: piece(drop, 4, 0, .94, -12),
        rain: ink('M17 45C-1 37 12 17 27 22C34 1 64 2 70 22C94 11 100 44 83 45Z', '#8d98cd', '#37355d') + ink('M28 59L20 79M51 62L40 92M74 59L67 77','none','#46609a',7),
        tangle: ink('M8 70C64 -9 78 1 41 61S6 17 65 23S60 95 33 67S87 5 90 36Q93 55 73 77','none','#4b3053',7),
        glint: piece(star, 4, 4, .91, 12),
        stars: piece(star, -7, 18, .81) + piece(star, 52, -3, .5, 14) + piece(star, 59, 57, .35),
        rays: fan('#ffe36c', '#bd562b', 94)
    };
    function create(image, spec, strong) {
        const kind = moods[spec.emotion];
        if (spec.emotion === '发情' && !heartActors.has(spec.npc)) return null;
        const skin = spec.skin === 'modern' ? 'modern' : 'normal';
        const points = skin === 'modern' ? modern : normal;
        const anchor = points[spec.npc + ':' + spec.emotion] || points[spec.npc];
        if (!kind || !anchor || !image.naturalWidth || !image.naturalHeight) return null;
        const radial = kind === 'rays' || kind === 'burst';
        const left = radial && raysLeft[skin].has(spec.npc);
        const [ax, ay, size] = anchor;
        const offsets = rayOffsets[skin];
        const [out, up] = offsets[spec.npc + ':' + spec.emotion] || offsets[spec.npc] || [1.1, 6.5];
        const x = radial ? ax + (left ? -out : out) : ax;
        const y = radial ? Math.max(6.5, ay - up) : ay;
        const artwork = left ? '<g transform="translate(100 0) scale(-1 1)">' + shapes[kind] + '</g>' : shapes[kind];
        const node = image.ownerDocument.createElement('span');
        node.className = 'gal-mark gal-mark-' + kind;
        node.setAttribute('aria-hidden', 'true');
        node.innerHTML = `<svg viewBox="0 0 100 100" stroke-linecap="round" stroke-linejoin="round">${artwork}</svg>`;
        // contain + bottom center。使用布局尺寸，不计入父层进退场和情绪反应的变换。
        function place() {
            const scale = Math.min(image.clientWidth / image.naturalWidth, image.clientHeight / image.naturalHeight);
            const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
            const side = w * size / 100 * (strong ? 1.16 : 1);
            node.style.width = node.style.height = side + 'px';
            node.style.left = `calc(50% + ${w * (x / 100 - .5) - side / 2}px)`;
            node.style.bottom = (h * (1 - y / 100) - side / 2) + 'px';
        }
        place();
        const Observer = image.ownerDocument.defaultView.ResizeObserver;
        const observer = Observer && new Observer(place);
        if (observer) observer.observe(image);
        const floating = kind === 'heart' || kind === 'stars';
        const falling = ['sweat','dread','rain'].includes(kind);
        const end = floating ? -36 : falling ? 31 : -5;
        const frames = [
            { opacity: 0, transform: 'translateY(0) scale(.24) rotate(-12deg)' },
            { opacity: 1, transform: 'translateY(0) scale(1.14) rotate(5deg)', offset: .14 },
            { opacity: 1, transform: 'translateY(0) scale(1) rotate(0deg)', offset: .25 },
            { opacity: 1, transform: `translateY(${end * .55}%) scale(1.04) rotate(-4deg)`, offset: .74 },
            { opacity: 0, transform: `translateY(${end}%) scale(.91) rotate(2deg)` }
        ];
        return { node, frames, duration: strong ? 1650 : 1350, remove() { if (observer) observer.disconnect(); node.remove(); } };
    }
    return { create };
})();
