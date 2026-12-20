import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile, stat } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const r = vm.runInNewContext(await read('module/gal-scene-resources.js') + '\ngalSceneResources');
const config = await read('module/game-config.js');
const locationNames = vm.runInNewContext(`(${config.match(/const locationNames = (\{[^}]+\});/)[1]})`);
const sect = {mode:0, locationNames, userLocation:'cangjingge', seasonStatus:'spring'};
const slg = {mode:1, mapLocation:'龟兹', legacySceneOptions:['藏经阁'], slgSceneOptions:['街道','客房','山洞','山道']};
const urls = (frame, ctx) => [...r.sceneCandidates(frame, ctx)];

async function checkFiles(paths) {
    assert.equal(paths.length, new Set(paths).size, '候选不重复');
    for (const path of paths) assert.ok((await stat(new URL(path, root))).size > 0, path);
}

test('GM0 当前地点按 ID 解析；门派全地点四季昼夜背景可用，像素图允许回退同地点普通图', async () => {
    assert.equal(r.isValidSectScene('none', locationNames), false);
    assert.equal(r.isValidSectScene('龟兹', locationNames), false);
    assert.equal(r.defaultScene({...sect,userLocation:'map'}), '天山派');
    for (const [userLocation, scene] of Object.entries(locationNames)) {
        if (userLocation === 'none') continue;
        assert.ok(r.isValidSectScene(scene, locationNames));
        const world = {...sect, userLocation, skin:'pixel'};
        assert.equal(r.defaultScene(world), scene);
        for (const seasonStatus of ['spring','summer','autumn','winter']) {
            for (const time of ['06:00','18:00']) {
                const paths = urls({scene:'未知',time}, {...world, seasonStatus});
                assert.ok(paths[0].includes(`/3D.ver/${scene}-`));
                assert.ok(paths[1].startsWith(`img/location/${scene}_`));
                await checkFiles(paths);
            }
        }
    }
});

test('GM1 覆盖世界地图 17 个地点真实昼夜资源，默认图及备用图都存在', async () => {
    const source = await read('world_map.html');
    const entries = [...source.matchAll(/backgroundImage: 'img\/location\/scene_webp\/([^/]+)\/昼\/([^/]+)\.webp'/g)];
    assert.equal(entries.length, 17);
    for (const [,raw,preview] of entries) {
        const mapLocation = raw === '沙洲' ? '沙州' : raw;
        const scene = preview === '集市' ? '市集' : preview;
        const ctx = {...slg,mapLocation};
        assert.equal(r.defaultScene(ctx),scene);
        for (const [time,period] of [['17:59','昼'],['18:00','夜']]) {
            const paths = urls({scene,time},ctx);
            assert.equal(paths[0], `img/location/scene_webp/${mapLocation}/${period}/${scene}.webp`);
            assert.equal(paths.length, 2);
            await checkFiles(paths);
        }
    }
    assert.equal(r.defaultScene({...slg,mapLocation:'未知'}),'市集');
    assert.deepEqual(urls({scene:'none'},slg),[]);
});

test('GM1 缺图只查本轮之前有效场景，按当前时段重建，保留自定义资源前缀', () => {
    const frames = ['山道','客房','未知','none','山洞','山洞','藏经阁'].map(scene=>({scene,time:'08:00'}));
    const frame = {scene:'山洞',time:'21:00'};
    const ctx = {...slg, frames, frameIndex:5, assetUrl:path=>'prefix/'+path};
    assert.deepEqual(urls(frame,ctx),['山洞','客房','街道','市集'].map(s=>`prefix/img/location/scene_webp/龟兹/夜/${s}.webp`));
    assert.deepEqual(urls(frame,{...ctx, frameIndex:0}),['山洞','街道','市集'].map(s=>`prefix/img/location/scene_webp/龟兹/夜/${s}.webp`));
    assert.equal(urls({scene:'藏经阁'},slg)[0],'img/location/藏经阁_昼.webp');
});

test('GM0 缺图先上一个场景，再所在地，最后天山派；不继承上一帧时段', () => {
    const frames = [{scene:'演武场',time:'09:00'},{scene:'山门',time:'21:00'}];
    assert.deepEqual(urls(frames[1],{...sect,frames,frameIndex:1}),[
        'img/location/山门_夜.webp','img/location/演武场_夜.webp','img/location/藏经阁_夜.webp','img/location/天山派_春_夜.webp'
    ]);
});
