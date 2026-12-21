/** Pure resource selection for a stage world (live GAL globals or a frozen reading snapshot). The single source of
 *  scene/portrait/CG path rules shared by galPresentation.renderLayers and the landscape reader. No storage, random or settlement. */
var galSceneResources = (function () {
    'use strict';
    function asset(path, context) { return context.assetUrl ? context.assetUrl(path) : path; }
    function isSectLocation(name, locations) {
        return !!name && name !== 'none' && name !== '天山派' && Object.keys(locations || {}).some(function (id) {
            return id !== 'none' && id !== 'tianshanpai' && locations[id] === name;
        });
    }
    function isValidSectScene(name, locations) {
        return name === '天山派' || isSectLocation(name, locations);
    }
    // 只剥离门派前缀和方位后缀，剩余内容须完整命中子场景，不能从多地点描述中猜测。
    function normalizeSectScene(raw, locations) {
        var name = typeof raw === 'string' ? raw.trim() : '';
        if (isValidSectScene(name, locations)) return name;
        var local = name.replace(/^天山派[·・:：/\s-]*/, '').replace(/(?:附近|内|里)$/, '').trim();
        return isSectLocation(local, locations) ? local : name;
    }
    // 对齐世界地图预览，按实际目录名修正「沙州」及外堡的「市集」。
    var mapDefaults = Object.freeze({
        天山派外堡: '市集', 博格达峰: '冰川', 伊州: '街道', 哈密绿洲: '村落', 高昌: '街道',
        迪坎儿村: '村落', 大沙海: '沙漠', 博斯坦村: '村落', 沙州: '街道', 瓜州: '军营',
        龟兹: '街道', 崆峒派: '武侠门派', 昆仑派: '武侠门派', 拜火教总坛: '邪教祭坛',
        白驼山: '武侠门派', 月牙泉: '绿洲', 千佛洞: '石窟'
    });
    function mapDirectory(name) {
        if (name === '沙洲') return '沙州';
        return Object.prototype.hasOwnProperty.call(mapDefaults, name) ? name : '天山派外堡';
    }
    function defaultScene(context) {
        if (context.mode !== 0) return mapDefaults[mapDirectory(context.mapLocation)];
        var locations = context.locationNames || {};
        var local = locations[context.userLocation] || context.userLocation;
        return isSectLocation(local, locations) ? local : '天山派';
    }
    function daytimeFor(frame, context) {
        function clock(value) { var m = typeof value === 'string' && /^(\d{1,2})[:：](\d{2})$/.exec(value.trim()); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] : null; }
        var hour = clock(frame.time);
        // Explicit position works on cloned frames too; never use indexOf against the live game's list.
        if (hour === null && Array.isArray(context.frames) && Number.isInteger(context.frameIndex)) {
            for (var i = context.frameIndex - 1; i >= 0 && hour === null; i--) hour = clock(context.frames[i] && context.frames[i].time);
        }
        return hour === null ? context.dayNightStatus !== 'night' : hour >= 6 && hour < 18;
    }
    function sceneFor(frame, context) {
        context = context || {}; frame = frame || {};
        var daytime = daytimeFor(frame, context), time = daytime ? '昼' : '夜', name = frame.scene;
        var season = {spring:'春', summer:'夏', autumn:'秋', winter:'冬'}[context.seasonStatus] || '冬';
        var background = '', label = '';
        if (context.mode === 0) {
            if (!isValidSectScene(name, context.locationNames)) name = defaultScene(context);
            var known = isSectLocation(name, context.locationNames); label = known ? name : '天山派';
            background = context.skin === 'pixel' ? 'img/location/3D.ver/' + label + '-' + season + '-' + time + '.webp'
                : known ? 'img/location/' + name + '_' + time + '.webp' : 'img/location/天山派_' + season + '_' + time + '.webp';
        } else {
            label = context.mapLocation || '';
            if (name && name !== 'none') background = (context.legacySceneOptions || []).includes(name)
                ? 'img/location/' + name + '_' + time + '.webp'
                : 'img/location/scene_webp/' + mapDirectory(context.mapLocation) + '/' + time + '/' + name + '.webp';
        }
        return {background:background ? asset(background, context) : '', sceneLabel:label, daytime:daytime};
    }
    // 只借用本轮更早的场景名；所有候选共用当前帧的昼夜、季节与资源前缀。
    function sceneCandidates(frame, context) {
        var first = sceneFor(frame, context);
        if (!first.background) return []; // GM1 无标记的纯正文不强加场景层
        var urls = new Set([first.background]);
        var sect = context.mode === 0;
        var local = defaultScene(context);
        var primary = sect ? first.sceneLabel : frame.scene;
        var normal = sect && context.skin === 'pixel' ? Object.assign({}, context, {skin:'normal'}) : null;
        function add(name) {
            var current = {scene:name, time:frame.time};
            urls.add(sceneFor(current, context).background);
            if (normal) urls.add(sceneFor(current, normal).background);
        }
        if (normal) urls.add(sceneFor(frame, normal).background);
        var frames = context.frames;
        if (Array.isArray(frames) && Number.isInteger(context.frameIndex) && context.frameIndex < frames.length) {
            for (var i = context.frameIndex - 1; i >= 0; i--) {
                var name = frames[i] && frames[i].scene;
                if (!name || name === 'none' || name === primary) continue;
                if (sect ? !isValidSectScene(name, context.locationNames)
                    : context.slgSceneOptions && !context.slgSceneOptions.includes(name) && !(context.legacySceneOptions || []).includes(name)) continue;
                add(name);
                break;
            }
        }
        add(local);
        add(sect ? '天山派' : (local === '街道' ? '市集' : '山道'));
        return Array.from(urls);
    }
    function portraitCandidates(actor, context) {
        context = context || {};
        var mood = actor.emotion && actor.emotion !== 'none' ? actor.emotion : '平静';
        var root = 'img/表情差分和CG/';
        var classic = root + actor.npc + '/表情差分/';
        var prefix = context.skin === 'pixel' ? root + '像素/' + actor.npc + '/'
            : context.skin === 'modern' ? root + '天山派人设新差分/' + actor.npc + '/' : classic;
        var urls = [];
        if (!context.staticOnly) {
            // 特殊 CG 在全新风格仍用经典目录；缺图时平静图取当前风格。像素首选路径不变。
            var special = context.skin === 'modern' && /^特殊CG\d+$/.test(mood);
            urls.push(asset((special ? classic : prefix) + mood + '.webp', context));
            if (mood !== '平静') urls.push(asset(prefix + '平静.webp', context));
        }
        if (context.skin === 'modern') urls.push(asset('img/NPC/天山派人设新/' + actor.npc + '.webp', context));
        // npcPortraits 中的经典静态图已经过 _assetUrl，不能再叠加一次部署前缀。
        if (context.basePortrait) urls.push(context.basePortrait);
        return Array.from(new Set(urls));
    }
    function cgFor(frame, cast, context) {
        context = context || {};
        var focus = cast.find(function (a) { return a.id === frame.cgOwnerId; }) || cast[0];
        if (!context.cgEnabled || !frame.cg || frame.cg === 'none' || !focus) return null;
        var variant = context.cgVariant === undefined ? 1 : context.cgVariant;
        return {key:focus.id + ':' + frame.cg + ':' + variant, npc:focus.npc, variant:variant, url:asset('img/表情差分和CG/' + focus.npc + '/色图/' + frame.cg + variant + '.webp', context)};
    }
    return Object.freeze({normalizeSectScene:normalizeSectScene, isSectLocation:isSectLocation, isValidSectScene:isValidSectScene, defaultScene:defaultScene, sceneFor:sceneFor, sceneCandidates:sceneCandidates, portraitCandidates:portraitCandidates, cgFor:cgFor});
})();
