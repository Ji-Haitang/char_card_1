/** Read-only speaker ranges from verifiable published round text. No playback, storage or cast inference. */
var presentationSpeakers = (() => {
    'use strict';
    async function project(record, plan, roster) {
        const saved = record?.roundSpeech;
        if (saved?.version !== 'round-v1' || typeof saved.rawSource !== 'string' || !saved.rawSource ||
            typeof saved.sourceHash !== 'string' || !saved.sourceHash || typeof record.content !== 'string' || !plan) return [];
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
            const speakerId = unit.kind === 'speech' && ids.has(unit.speakerId) ? unit.speakerId : null;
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
    return Object.freeze({project, speakerFor});
})();
