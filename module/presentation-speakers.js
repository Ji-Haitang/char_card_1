/** Read-only speaker ranges from verifiable published round text. No playback, storage or cast inference. */
var presentationSpeakers = (() => {
    'use strict';
    const MARKER_RE = /【([A-Z][A-Z0-9_]{0,31})[；;]([^【】；;|<>\x00-\x1f]*)】([ \t]*)$/u;
    function resolveSource(record, allowScriptSource) {
        const round = record?.roundSpeech;
        if (round?.version === 'round-v1' && typeof round.rawSource === 'string' && round.rawSource &&
            typeof round.sourceHash === 'string' && round.sourceHash) return round;
        if (!allowScriptSource) return null;
        const script = record?.speakerSource;
        if (script?.version === 'script-v1' && typeof script.rawSource === 'string' && script.rawSource &&
            typeof script.sourceHash === 'string' && script.sourceHash) return script;
        return null;
    }
    async function project(record, plan, roster, options) {
        const includeUser = !!options?.includeUser;
        const allowScriptSource = !!options?.allowScriptSource;
        const saved = resolveSource(record, allowScriptSource);
        if (!saved || typeof record.content !== 'string' || !plan) return [];
        const content = record.content, expectedSourceHash = saved.sourceHash, sourceHash = plan.sourceHash;
        const frames = plan.frames.map(({text, event}) => ({text, event}));
        const parsed = await speechPlan.fromMainText(saved.rawSource, roster, {roundProjection:true, expectedSourceHash});
        const cleanSource = parsed.source;
        if (cleanSource !== content || parsed.sourceHash !== expectedSourceHash || parsed.sourceHash !== sourceHash) return [];

        const blocks = speechPlan.documentFor(cleanSource).blocks;
        const body = blocks.map(block => block.text.trim()).join('\n\n');
        if (frames.filter(frame => !frame.event).map(frame => frame.text).join('\n\n') !== body) return [];
        const byLine = new Map();
        let at = 0;
        for (const block of blocks) {
            byLine.set(block.sourceLine, {block, origin:at - (block.text.length - block.text.trimStart().length)});
            at += block.text.trim().length + 2;
        }
        const frameRanges = [];
        at = 0;
        frames.forEach((frame, frameIndex) => {
            if (frame.event) return;
            frameRanges.push({frameIndex, start:at, end:at + frame.text.length});
            at += frame.text.length + 2;
        });
        const ids = new Set(roster.map(character => character.id).filter(id => !['USER','NARRATOR','UNKNOWN'].includes(id)));
        const ranges = [];
        for (const unit of parsed.units) {
            const source = byLine.get(unit.sourceLine);
            if (!source || !Number.isInteger(unit.start) || !Number.isInteger(unit.end) || unit.start < 0 ||
                unit.end <= unit.start || unit.end > source.block.text.length ||
                source.block.text.slice(unit.start, unit.end) !== unit.text) continue;
            const first = source.origin + unit.start, last = source.origin + unit.end;
            const isValidSpeaker = unit.kind === 'speech' && (ids.has(unit.speakerId) || (includeUser && unit.speakerId === 'USER'));
            const speakerId = isValidSpeaker ? unit.speakerId : null;
            for (const frame of frameRanges) {
                const start = Math.max(first, frame.start), end = Math.min(last, frame.end);
                if (start < end) ranges.push({frameIndex:frame.frameIndex, start:start - frame.start, end:end - frame.start, speakerId});
            }
        }
        return ranges;
    }
    function speakerFor(ranges, frame, page) {
        if (!page || frame.event || !Number.isInteger(page.start) || !Number.isInteger(page.end) ||
            page.start < 0 || page.end > frame.text.length || page.end <= page.start) return null;
        const text = frame.text.slice(page.start, page.end);
        const start = page.start + text.length - text.trimStart().length, end = page.start + text.trimEnd().length;
        if (start >= end) return null;
        const hits = ranges.filter(range => range.frameIndex === page.frameIndex && range.start < end && range.end > start);
        return hits.length === 1 && hits[0].start <= start && hits[0].end >= end ? hits[0].speakerId : null;
    }
    function speakerLabel(speakerId) {
        if (!speakerId) return '';
        if (speakerId === 'USER') {
            const name = typeof gameData !== 'undefined' && gameData && typeof gameData.playerName === 'string'
                ? gameData.playerName.trim() : '';
            return name || '主角';
        }
        if (typeof npcs !== 'undefined' && npcs && Object.hasOwn(npcs, speakerId)) {
            return npcs[speakerId]?.name || '';
        }
        return '';
    }
    function parseLinesSync(rawSource, validIds, projectDialogue, fiveFieldOnly) {
        const normalized = String(rawSource || '').replace(/\r\n?/g, '\n');
        const blocks = [];
        const cleanLines = normalized.split('\n').map(line => {
            const fields = line.split('|');
            let body = fields[0];
            let speakerId = null;
            const eligible = fiveFieldOnly
                ? (fields.length === 5 && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(fields[2].trim()))
                : (fields.length === 1 || fields.length === 5);
            if (eligible) {
                const mark = MARKER_RE.exec(body);
                if (mark && !(mark.index > 0 && body[mark.index - 1] === '\\')) {
                    let spoken = body.slice(0, mark.index);
                    const id = mark[1];
                    const emotion = mark[2].trim();
                    const reserved = id === 'USER' || id === 'NARRATOR' || id === 'UNKNOWN';
                    const isNpc = validIds.has(id);
                    const hasNested = /(^|[^\\])【[^【】]*[；;]/.test(spoken);
                    if (!hasNested && spoken.trim() && (emotion || id === 'NARRATOR') && (isNpc || reserved)) {
                        if (isNpc && typeof projectDialogue === 'function') {
                            spoken = projectDialogue(spoken, emotion, id);
                        }
                        if (isNpc || id === 'USER' || id === 'UNKNOWN') speakerId = id;
                        body = spoken + mark[3];
                        fields[0] = body;
                    }
                }
            }
            const trimmed = (fields.length === 5 ? fields[0] : fields.join('|')).trim();
            if (trimmed) blocks.push({ text: trimmed, speakerId });
            return fields.join('|');
        });
        return { cleanSource: cleanLines.join('\n'), blocks };
    }
    function speakersForFrames(cleanText, rawSource, frames, options) {
        if (!Array.isArray(frames) || !frames.length) return [];
        const fallback = frames.map(() => null);
        if (typeof cleanText !== 'string' || typeof rawSource !== 'string' || !rawSource) return fallback;
        const roster = Array.isArray(options?.roster)
            ? options.roster
            : (typeof npcs !== 'undefined' && npcs
                ? Object.keys(npcs).filter(id => id !== 'USER').map(id => ({ id, name: npcs[id]?.name }))
                : []);
        const validIds = new Set(roster.map(c => c.id).filter(id => !['USER', 'NARRATOR', 'UNKNOWN'].includes(id)));
        const projector = typeof speechService !== 'undefined' && typeof speechService?.projectDialogue === 'function'
            ? speechService.projectDialogue
            : (typeof speechPlan !== 'undefined' && typeof speechPlan?.projectDialogue === 'function'
                ? speechPlan.projectDialogue : null);
        const normClean = cleanText.replace(/\r\n?/g, '\n');
        let parsed = null;
        for (const [fiveFieldOnly, fn] of [[true, projector], [false, projector], [true, null], [false, null]]) {
            const candidate = parseLinesSync(rawSource, validIds, fn, fiveFieldOnly);
            if (candidate.cleanSource === normClean) { parsed = candidate; break; }
        }
        if (!parsed) return fallback;
        const blockBody = parsed.blocks.map(b => b.text).join('\n\n');
        const frameTexts = frames.map(f => (typeof f === 'string' ? f : String(f?.text || '')).trim());
        if (frameTexts.join('\n\n') !== blockBody) return fallback;
        const blockRanges = [];
        let at = 0;
        for (const block of parsed.blocks) {
            blockRanges.push({ start: at, end: at + block.text.length, speakerId: block.speakerId });
            at += block.text.length + 2;
        }
        const result = [];
        at = 0;
        for (const text of frameTexts) {
            const start = at, end = at + text.length;
            at = end + 2;
            if (!text) { result.push(null); continue; }
            const hits = blockRanges.filter(r => r.start < end && r.end > start);
            result.push(hits.length === 1 && hits[0].start <= start && hits[0].end >= end ? hits[0].speakerId : null);
        }
        return result;
    }
    return Object.freeze({project, speakerFor, speakerLabel, speakersForFrames});
})();
