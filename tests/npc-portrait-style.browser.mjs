import assert from 'node:assert/strict';
import {withPublicRound} from './voice-route-candidate.browser.mjs';

await withPublicRound([], async page => {
    const result = await page.evaluate(async () => {
        const select = document.querySelector('#gs-gal-portrait-style');
        const choose = value => {
            select.value = value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const verify = async (img, suffix) => {
            await img.decode();
            if (!img.naturalWidth || !decodeURI(img.currentSrc).endsWith(suffix)) {
                throw Error(`${decodeURI(img.currentSrc)} != ${suffix}`);
            }
        };
        choose('modern');
        updateRelationshipsDisplay();
        const cards = [...document.querySelectorAll('#relationship-grid .folio-npc img')];
        await Promise.all(cards.map(img => verify(img, `/天山派人设新/${npcs[img.dataset.npcId].name}.webp`)));
        const ids = Object.keys(npcs);
        for (let i = 0; i < ids.length; i += 3) {
            const group = ids.slice(i, i + 3);
            for (const id of ids) currentNpcLocations[id] = group.includes(id) ? 'shanmen' : 'none';
            displayNpcs('shanmen');
            for (const id of group) {
                const img = document.querySelector(`#shanmen-npcs [data-npc-id="${id}"] img`);
                await verify(img, `/天山派人设新差分/${npcs[id].name}/平静.webp`);
            }
        }
        const img = document.querySelector('#shanmen-npcs img');
        const name = img.alt;
        updateNpcTurnEmotions([{npc:name, emotion:'微笑'}]);
        refreshNpcEmotionPortraits();
        await verify(img, `/天山派人设新差分/${name}/微笑.webp`);
        for (const style of ['normal', 'pixel']) {
            choose(style);
            await verify(cards[0], '/NPC/破阵子.webp');
            await verify(img, `/${name}/表情差分/微笑.webp`);
        }
        choose('modern');
        await verify(img, `/天山派人设新差分/${name}/微笑.webp`);
        await verify(cards[0], '/天山派人设新/破阵子.webp');
        resetNpcTurnEmotions();
        await verify(img, `/天山派人设新差分/${name}/平静.webp`);
        // 模拟分级缺图，实际解码每个后继文件；已知坏 URL 只影响对应风格。
        const fail = element => element.dispatchEvent(new Event('error'));
        fail(cards[0]);
        await verify(cards[0], '/NPC/破阵子.webp');
        fail(cards[0]);
        if (cards[0].style.visibility !== 'hidden') throw Error('broken card left visible');
        updateNpcTurnEmotions([{npc:name, emotion:'微笑'}]);
        refreshNpcEmotionPortraits();
        await verify(img, `/天山派人设新差分/${name}/微笑.webp`);
        for (const suffix of [`/天山派人设新差分/${name}/平静.webp`, `/NPC/天山派人设新/${name}.webp`, `/NPC/${name}.webp`]) {
            fail(img);
            await verify(img, suffix);
        }
        refreshNpcEmotionPortraits();
        await verify(img, `/NPC/${name}.webp`);
        choose('normal');
        await verify(img, `/${name}/表情差分/微笑.webp`);
        await verify(cards[0], '/NPC/破阵子.webp');
        if (cards[0].style.visibility === 'hidden') throw Error('card did not recover');
        return [cards.length, ids.length, img.isConnected, cards[0].isConnected];
    });
    assert.deepEqual(result, [15, 15, true, true]);
    console.log('PASS 15 relationship cards, 15 operation portraits, live styles, emotion and reset');
});
