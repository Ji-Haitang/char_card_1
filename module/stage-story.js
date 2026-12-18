/** Display ranges only: never change the saved plan's units, cursor or frame text. */
const stageStory = (() => {
    'use strict';
    const terminal = /^[。！？!?]$/u, closer = /^[』”’）)\]】》〉"']$/u, punct = /^\p{P}$/u;
    const gap = /^(?:\s|<br\s*\/?\s*>)$/iu;
    function pagesFor(frames) {
        const pages = [];
        frames.forEach(({text}, frameIndex) => {
            // Token offsets are UTF-16 slice offsets; a surrogate pair or a <br> is indivisible.
            const tokens = Array.from(text.matchAll(/<br\s*\/?\s*>|[\s\S]/giu));
            let start = 0;
            while (start < tokens.length) {
                let end = start, inQuote = false, quotePunct = false;
                while (end < tokens.length) {
                    const ch = tokens[end++][0], next = tokens[end]?.[0];
                    if (ch === '「') { inQuote = true; quotePunct = false; continue; }
                    if (ch === '」') { const split = inQuote && quotePunct; inQuote = false; if (split) break; continue; }
                    if (inQuote) { if (punct.test(ch)) quotePunct = true; continue; }
                    if (terminal.test(ch) || (ch === '.' && (!next || gap.test(next) || closer.test(next))) ||
                        ((ch === '\n' || /^<br/i.test(ch)) && end > start + 1)) break;
                }
                while (end < tokens.length && (terminal.test(tokens[end][0]) || closer.test(tokens[end][0]))) end++;
                while (end < tokens.length && gap.test(tokens[end][0])) end++;
                pages.push({frameIndex, start:tokens[start].index, end:tokens[end]?.index ?? text.length});
                start = end;
            }
        });
        return pages;
    }

    const id = name => document.getElementById(name);
    const body = () => document.body;
    const area = () => document.querySelector('.story-area');
    const wrapper = () => area().querySelector('.story-content-wrapper');
    const landscape = () => body().classList.contains('layout-landscape');
    const hasFrames = () => parseSlgMainText(currentStoryText, GameMode).some(f => !f.tail);
    const liveEvent = () => currentBattleEvent || currentRandomEvent || mediaContext.pendingChoice();
    const choice = () => liveEvent() || inputEnable === 0;
    const specialScene = () => document.querySelector('#player-stats-scene.active,#relationships-scene.active');
    const inputBlocked = () => choice() && !(id('free-action-send-btn').disabled && !id('regenerate-btn').disabled);
    let book = null, display = null, waiting = null, bookSequence = 0;

    const canReturn = () => GameMode===0 && !choice() && !mediaContext.isBusy();
    // 阅读锁：配音合成期正文已生成完，翻页与演出放开；没有该接口的沙箱退回整轮 busy。
    const readingBusy = () => typeof mediaContext.readingBusy === 'function' ? mediaContext.readingBusy() : mediaContext.isBusy();
    function releaseLayer(layer) {
        if (!layer) return;
        galPresentation.settleLayers(layer);
        galPresentation.disposeLayers(layer);
    }
    function pauseArt() {
        if (!display?.layer) return;
        const sight = body().classList.contains('stage-sight');
        // 配音合成期只等声音：立绘照常活动，不跟着整轮 busy 一起冻住。
        galPresentation.pauseLayers(display.layer, document.hidden || readingBusy() || ((display.editing || isStoryExpanded) && !sight));
    }
    const recordKey = record => JSON.stringify([
        record?.id, record?.createdAt, record?.content,
        record?.roundSpeech?.version, record?.roundSpeech?.rawSource, record?.roundSpeech?.sourceHash,
        record?.speakerSource?.version, record?.speakerSource?.rawSource, record?.speakerSource?.sourceHash,
    ]);
    const currentRecord = () => _getAssistantTurns().at(-1);
    function speakerLabel(speakerId) {
        if (!speakerId) return '';
        if (typeof presentationSpeakers !== 'undefined' && typeof presentationSpeakers.speakerLabel === 'function') {
            return presentationSpeakers.speakerLabel(speakerId);
        }
        if (speakerId === 'USER') {
            const name = typeof gameData !== 'undefined' && gameData && typeof gameData.playerName === 'string'
                ? gameData.playerName.trim() : '';
            return name || '主角';
        }
        return npcs[speakerId]?.name || '';
    }
    function speakerRecordForBook() {
        const record = currentRecord();
        if (record?.content === book.source && (record.roundSpeech?.rawSource || record.speakerSource?.rawSource)) {
            return { record, identity: recordKey(record) };
        }
        if (typeof currentStoryRawSource === 'string' && currentStoryRawSource && book.plan?.sourceHash) {
            const synthetic = {
                id: null,
                createdAt: null,
                content: book.source,
                speakerSource: { version: 'script-v1', rawSource: currentStoryRawSource, sourceHash: book.plan.sourceHash },
            };
            return { record: synthetic, identity: recordKey(synthetic) };
        }
        return null;
    }
    function speakerInfoFor(frame, page) {
        const empty = { labelSpeakerId: null, portraitSpeakerId: null };
        const source = speakerRecordForBook();
        if (!source) return empty;
        const { record, identity } = source;
        if (book.speakers?.identity !== identity) {
            const targetBook = book, projection = {identity, ranges:null};
            book.speakers = projection;
            const roster = Object.entries(npcs).filter(([id]) => id !== 'USER').map(([id, npc]) => ({id, name:npc.name}));
            presentationSpeakers.project(record, book.plan, roster, { includeUser: true, allowScriptSource: true }).then(ranges => {
                if (book !== targetBook || book.speakers !== projection || !mediaContext.isCurrent(book.context) || speakerRecordForBook()?.identity !== identity) return;
                projection.ranges = ranges;
                // Resolve the visible page now; the projection itself never retains a sentence or root.
                if (display && book.pages[book.index]) draw('refresh');
            }, error => {
                projection.ranges = [];
                console.error('[Presentation] 说话人投影失败', error);
            });
        }
        const projection = book.speakers;
        if (!projection.ranges || isStoryExpanded || display.editing || storyHistoryOffset) return empty;
        const speakerId = presentationSpeakers.speakerFor(projection.ranges, frame, page);
        if (!speakerId) return empty;
        if (speakerId === 'USER') return { labelSpeakerId: 'USER', portraitSpeakerId: null };
        return frame.cast?.some(actor => actor.id === speakerId)
            ? { labelSpeakerId: speakerId, portraitSpeakerId: speakerId }
            : empty;
    }
    function draw(reason = 'refresh') {
        const {plan,pages,index} = book, page = pages[index];
        if (!page) return;
        const frame = plan.frames[page.frameIndex];
        const { labelSpeakerId, portraitSpeakerId } = speakerInfoFor(frame, page);
        if (frame.scene === 'none' && !frame.cast?.length && frame.cg === 'none') {
            releaseLayer(display.layer); display.layer?.remove(); display.layer = null;
        } else {
            const opts = {mode:GameMode, missing:display.missing, portraitFallback:true, layerClass:'stage-story-layers',
                context:{...plan.world, frames:plan.frames, frameIndex:page.frameIndex, skin:display.skin, cgEnabled:cgContentEnabled},
                presentation:{sourceKey:book.sourceKey, positionKey:`${page.frameIndex}:${page.start}:${page.end}`, frameKey:String(page.frameIndex),
                    reason, covered:false, speakerId:portraitSpeakerId}};
            if (display.layer && !display.layer.isConnected) {releaseLayer(display.layer); display.layer = null;}
            display.layer = display.layer ? galPresentation.updateLayers(display.layer, frame, opts)
                : galPresentation.renderLayers(id('main-viewport'), frame, opts);
            pauseArt();
        }
        const line = area().querySelector('.stage-line');
        line.querySelector('p').textContent = frame.text.slice(page.start,page.end).replace(/<br\s*\/?\s*>/gi,'\n').trim();
        // 说话人名签显示在场 NPC 与主角（USER）；无归属或旁白时整块隐藏。
        const name = line.querySelector('.stage-speaker');
        if (name) {
            const label = speakerLabel(labelSpeakerId);
            name.textContent = label; name.hidden = !label; name.dataset.speaker = labelSpeakerId || '';
        }
        const last=index===pages.length-1, next=line.lastElementChild;
        const eventLabel = last && liveEvent() ? (currentBattleEvent ? '战斗' : currentRandomEvent ? '事件' : '抉择') : '';
        line.firstElementChild.disabled=index===0; next.disabled=last && !eventLabel && !canReturn();
        next.dataset.forward ??= next.getAttribute('aria-label');
        next.classList.toggle('stage-event-link', !!eventLabel);
        next.textContent = eventLabel || '›';
        next.setAttribute('aria-label',next.title=eventLabel || (last && canReturn() ? id('stage-operation').title : next.dataset.forward));
    }
    function sync(reason = 'refresh') {
        if (!display) {if (book && liveEvent() && !mediaContext.isBusy()) open();return;}
        const pending = !!liveEvent(), locked = !!choice();
        if (locked) {if (inputBlocked()) display.editing=false;body().classList.remove('stage-sight');display.fitInput();}
        const a = area(); a.classList.toggle('stage-full', isStoryExpanded); a.classList.toggle('stage-editing', display.editing);
        id('stage-full').hidden = !book.pages.length; id('stage-full').setAttribute('aria-expanded', String(isStoryExpanded));
        id('stage-event').hidden = !pending || storyHistoryOffset > 0;
        // 复用全文中的事件节点，保留原按钮监听和单次结算保护。末句时移出隐藏的正文滚动区。
        const tail = id('stage-event-tail');
        const floating = pending && !storyHistoryOffset && !isStoryExpanded && !display.editing && book.index === book.pages.length - 1;
        if (floating && !display.restoreTail) {
            display.restoreTail = relocate(tail, a);
            tail.scrollTop = 0;
        } else if (!floating && display.restoreTail) {
            display.restoreTail();
            display.restoreTail = null;
        }
        tail.inert = !floating && (!isStoryExpanded || storyHistoryOffset > 0);
        id('stage-view').disabled = id('stage-operation').disabled = locked;
        id('stage-input').disabled = !!inputBlocked() || storyHistoryOffset > 0; id('stage-input').setAttribute('aria-pressed', String(display.editing));
        for (const [name, on, alternate] of [['stage-full',isStoryExpanded,'收起'],['stage-input',display.editing,'正文']]) {
            const button=id(name); button.dataset.caption ??= button.title;
            button.setAttribute('aria-label',button.title=on ? alternate : button.dataset.caption);
        }
        id('stage-operation').hidden = GameMode !== 0;
        a.querySelector('.stage-count').textContent = display.editing ? '' : isStoryExpanded ? id('story-history-page-input').value : `${book.index+1} / ${book.pages.length}`;
        if (display.history !== storyHistoryOffset) { wrapper().scrollTop = 0; display.history = storyHistoryOffset; }
        wrapper().onclick = null; // full text scrolls/selects; only its original arrows navigate history
        const updateReason = display.reason || reason;
        display.reason = null;
        draw(updateReason);
        if (floating) {
            const line = a.querySelector('.stage-line p').textContent.trim();
            for (const desc of tail.querySelectorAll('.event-description,.battle-event-description')) {
                desc.classList.toggle('matches-stage-line', !!line && desc.textContent.trim() === line);
            }
        }
        display.media?.sync();
    }
    function relocate(node,parent) {
        const marker = document.createComment('stage-home'); node.before(marker); parent.appendChild(node);
        return () => marker.replaceWith(node);
    }
    function unmount() {
        if (!display) return;
        const d = display; display = null;
        d.restoreTail?.();
        for (const node of [...id('stage-event-tail').children]) {node.classList.remove('show');id('main-viewport').appendChild(node);}
        releaseLayer(d.layer);
        toggleViewportDock(false); d.events.abort(); d.layer?.remove(); d.homeTask(); d.homeDock(); d.homeArea();
        for (const node of d.underlay) node.inert = false;
        area().classList.remove('stage-bubble','stage-full','stage-editing');
        body().classList.remove('stage-reading','stage-sight');
        clearInputGeometry();
        presentationAdapter.release(d.lease);
    }
    // Only art and plain prose are frozen. No actions, event cards, drafts, audio or save fields.
    function captureWaitView() {
        if (!landscape()) return null;
        const view=document.createElement('div');view.className='stage-wait-view';
        const page=book?.pages[book.index];
        if (display?.layer) {
            galPresentation.settleLayers(display.layer);
            const art=display.layer.cloneNode(true);
            art.setAttribute('aria-hidden','true'); art.setAttribute('data-presentation-static','true');
            view.append(art);
        }
        const text=document.createElement('p');text.className='stage-wait-prose';
        const full=display ? isStoryExpanded : book?.full;
        const preview = {view,text,prose:text,full:!!full,scroll:full ? (display?.editing ? display.readScroll : wrapper().scrollTop) : 0};
        if (page && !full) {
            preview.speakers=book.pages.map(p=>presentationSpeakers.speakerFor(book.speakers?.ranges || [], book.plan.frames[p.frameIndex], p));
            setWaitPages(preview,book.plan.frames,book.pages,book.index);
        }
        else text.textContent=id('story-text').innerText.trim();
        return preview;
    }
    // Waiting pages never write the saved cursor or claim a voice first visit.
    function styleLine(line) {
        const font = getComputedStyle(id('story-text'));
        line.style.fontFamily = font.fontFamily;
        line.style.setProperty('--story-font-size',id('story-text').style.fontSize || font.fontSize);
    }
    function setWaitPages(preview, frames, pages, index) {
        const {text} = preview;
        if (!preview.turn) {
            const prose = document.createElement('div');
            prose.className = 'stage-wait-pages';
            const row=document.createElement('div'), name=document.createElement('span');
            row.className='stage-line';name.className='stage-speaker';
            styleLine(row);
            const arrow = (delta,label,glyph) => {
                const button = document.createElement('button');
                button.type='button';button.setAttribute('aria-label',label);button.textContent=glyph;
                button.onclick=()=>preview.turn(delta);
                return button;
            };
            const prev=arrow(-1,'上一句','‹'), next=arrow(1,'下一句','›');
            preview.turn = delta => {
                preview.index=Math.max(0,Math.min(preview.pages.length-1,preview.index+delta));
                const p=preview.pages[preview.index];
                const line=preview.frames[p.frameIndex].text.slice(p.start,p.end).replace(/<br\s*\/?\s*>/gi,'\n').trim();
                const speaker=preview.speakers?.[preview.index];
                const label=speakerLabel(speaker==='USER' || preview.frames[p.frameIndex].cast?.some(actor=>actor.id===speaker) ? speaker : null);
                name.hidden=!label;
                if (name.textContent!==label) name.textContent=label;
                if (text.textContent!==line) text.textContent=line;
                if (delta) text.scrollTop=0;
                prev.disabled=preview.index===0;
                next.disabled=preview.index===preview.pages.length-1;
            };
            text.onclick=e=>{if(window.getSelection().isCollapsed){const r=text.getBoundingClientRect();preview.turn(e.clientX<r.left+r.width/2?-1:1);}};
            row.append(prev,name,text,next);
            prose.append(row);
            preview.prose=prose;
        }
        Object.assign(preview,{frames,pages,index});
        preview.turn(0);
    }
    function updateWaitPreview(ticket,source,rawSource) {
        if (!ticket || waiting!==ticket || !landscape() || !source || (ticket.liveSource===source && ticket.liveRaw===rawSource)) return;
        const {frames}=presentationPlan.captureCurrent(source,'initial-state','');
        const pages=pagesFor(frames);
        if (!pages.length) return;
        const preview=ticket.preview ??= captureWaitView();
        // 首段新周正文到达才替换上一轮的逐句预览；等待或取消时保留原阅读位置。
        if (!ticket.liveSource && !preview.full && typeof newWeek !== 'undefined' && newWeek === 1) {
            preview.prose.remove();
            preview.text.onclick=null;
            preview.prose=preview.text;
            preview.full=true;
            preview.index=0;
        }
        if (!ticket.liveSource) preview.text.scrollTop=preview.scroll=0;
        if (preview.full) {
            preview.text.textContent=frames.map(f=>f.text).join('\n').replace(/<br\s*\/?\s*>/gi,'\n');
        } else {
            const speakers=presentationSpeakers.speakersForFrames(source,rawSource,frames);
            preview.speakers=pages.map(p=>speakers[p.frameIndex]);
            setWaitPages(preview,frames,pages,ticket.liveSource ? preview.index : 0);
        }
        ticket.liveSource=source;ticket.liveRaw=rawSource;
        if (ticket.footer && !preview.prose.isConnected) ticket.footer.append(preview.prose);
    }
    function clearWait() {
        if (!waiting) return;
        waiting.preview?.view.remove();waiting.home?.();waiting.footer?.remove();waiting=null;body().classList.remove('stage-turn-wait');
    }
    function beginWait(preview=captureWaitView()) {
        const previous=book, inOperation=!!book && !display; reset();
        waiting={context:mediaContext.capture(),previous,inOperation,preview,home:null};
        fitWait();return waiting;
    }
    function fitWait() {
        if (!waiting) return;
        const on=landscape(), mask=id('stream-mask'), preview=waiting.preview;
        body().classList.toggle('stage-turn-wait',on);
        if (on && !waiting.home) {
            if (preview) mask.prepend(preview.view);
            const footer=document.createElement('div');footer.className='stage-wait-footer';
            mask.append(footer);waiting.footer=footer;
            waiting.home=relocate(id('stream-controls'),footer);
            if (preview?.text.textContent) {footer.append(preview.prose);preview.text.scrollTop=preview.scroll || 0;}
        } else if (!on && waiting.home) {
            preview?.view.remove();waiting.home();waiting.home=null;waiting.footer.remove();waiting.footer=null;
        }
    }
    function endWait(ticket, receipt, options) {
        if (waiting !== ticket) {
            if (receipt && display && book?.source===currentStoryText && currentRecord()?.id===receipt.messageId) {
                const saved=presentationPlan.current();
                if (saved.status==='ready' && saved.messageId===receipt.messageId) {
                    book.saved=saved;
                    book.plan=saved.plan;
                    book.pages=pagesFor(saved.plan.frames);
                    book.index=Math.min(book.index,Math.max(0,book.pages.length-1));
                }
                if (book.pages[book.index]) draw('refresh');
                display.media?.sync();
            }
            return;
        }
        if (ticket.liveSource && (receipt || options?.fromStart)) {
            const {index,full,text}=ticket.preview;
            options={index:index ?? 0,full,scroll:text.scrollTop,preparing:!!options?.fromStart};
        }
        clearWait();
        if (!mediaContext.isCurrent(ticket.context) || !landscape()) return;
        // fromStart：配音合成期正文已生成完，不回上一轮的书，直接从本轮第 1 句开读。
        const fromStart = !!(options && options.fromStart);
        if (!fromStart && !receipt && ticket.previous && ticket.previous.source===currentStoryText && ticket.previous.mode===GameMode) book=ticket.previous;
        if (book && ticket.inOperation) { body().classList.add('stage-operation');return; }
        if (!open(options)) reset();
    }
    function reset() {
        clearWait();
        if (!book) return;
        unmount(); book = null; body().classList.remove('stage-operation');
        storyHistoryOffset = 0;
    }
    function open(options) {
        const fromStart = !!(options && options.fromStart);
        const forced = !fromStart && Number.isInteger(options?.index) ? Math.max(0, options.index) : null;
        if (display || !landscape() || specialScene() || waiting || readingBusy()) return false;
        try {
            let reason = 'restore';
            if (!book) {
                let saved=null, plan = null, pages = [], index = 0;
                if (currentStoryText) {
                    // Text pagination also works without scene/portrait metadata. Keep plain
                    // prose expanded initially, but always leave a route back to sentences.
                    saved = presentationPlan.current();
                    plan = saved.status === 'ready' ? saved.plan : presentationPlan.captureCurrent(currentStoryText,'initial-state');
                    pages = pagesFor(plan.frames);
                    if (forced !== null) index = Math.min(forced, Math.max(0, pages.length - 1));
                    else if (!fromStart) {
                        const unit = plan.units[saved.status==='ready' ? saved.unitIndex : presentationPlan.unitForPage(plan,storySpeechPages,currentPage)];
                        if (unit) {
                            const offset = saved.frameOffset ?? unit.start;
                            index = pages.findIndex(page => page.frameIndex === unit.frameIndex
                                && page.start <= offset
                                && offset < page.end);
                        }
                    }
                    if (index < 0) index = 0;
                }
                const cursor = typeof gameData === 'undefined' ? null : gameData.presentationCursor;
                const restored = !fromStart && forced === null && saved?.status === 'ready' && cursor?.messageId === saved.messageId &&
                    cursor.sourceHash === plan.sourceHash && cursor.planHash === plan.planHash;
                reason = restored || index > 0 ? 'restore' : 'enter';
                const record = currentRecord();
                const sourceKey = JSON.stringify(['stage', ++bookSequence, mediaContext.workspaceId(), saved?.messageId || (record?.content === currentStoryText ? record.id : null), plan?.sourceHash, plan?.planHash]);
                const defaultFull = (typeof newWeek !== 'undefined' && newWeek === 1) || !hasFrames();
                book = {saved: fromStart || options?.preparing ? null : saved, context:mediaContext.capture(), source:currentStoryText, mode:GameMode, plan, pages, index, sourceKey, full:!pages.length || (options?.full ?? defaultFull), history:0, scroll:options?.scroll ?? 0};
            }
            const a = area(), stage = id('main-viewport');
            const skin = presentationAdapter.skinFor(GameMode);
            const lease = presentationAdapter.claim();
            display = {lease,skin,reason,missing:new Set(), editing:false, events:new AbortController(), homeArea:relocate(a,stage),homeDock:relocate(id('viewport-dock-layer'),id('stage-menu-slot')),homeTask:relocate(id('viewport-task-btn'),id('stage-task-slot'))};
            // Scene controls must not receive Tab/Enter behind the bubble; leave dialogs and the original dock live.
            display.underlay = [...stage.querySelectorAll(':scope > .scene:not([inert]), :scope > #sect-3d-root:not([inert])')];
            for (const node of display.underlay) node.inert = true;
            const signal = display.events.signal;
            const tail=id('stage-event-tail');
            tail.addEventListener('click',e=>{if (tail.inert || !e.target.closest('.show') || mediaContext.isBusy()) {e.preventDefault();e.stopImmediatePropagation();}}, {signal,capture:true});
            document.addEventListener('visibilitychange', pauseArt, {signal});
            document.addEventListener('click',e=>{if (e.target.closest('#viewport-dock-layer, #viewport-task-btn, [role=dialog], .modal')) display.media?.stop();},{signal,capture:true});
            body().classList.add('stage-reading'); body().classList.remove('stage-operation'); a.classList.add('stage-bubble');
            const line = a.querySelector('.stage-line');
            styleLine(line);
            line.addEventListener('click', e => {
                if (e.target.closest('button') || !window.getSelection().isCollapsed) return;
                const r = line.getBoundingClientRect(); step(e.clientX < r.left+r.width/2 ? -1 : 1);
            }, {signal});
            function fitInput() {
                const vv = window.visualViewport;
                if (!display.editing) {
                    clearInputGeometry();
                    return;
                }
                if (vv) {
                    body().style.setProperty('--stage-height', `${vv.height}px`);
                    body().style.setProperty('--stage-top', `${vv.offsetTop}px`);
                }
            }
            display.fitInput = fitInput;
            window.visualViewport?.addEventListener('resize', fitInput, { signal });
            window.visualViewport?.addEventListener('scroll', fitInput, { signal });
            display.media=stageStoryMedia.attach({signal,read:()=>{
                const record=_getAssistantTurns().at(-1-storyHistoryOffset);
                return {record,history:storyHistoryOffset,source:storyHistoryOffset?record?.content:book.source,plan:book.plan,page:isStoryExpanded?null:book.pages[book.index],enabled:!display.editing && !readingBusy()};
            }});
            if (book.pages.length) currentPage=book.pages[book.index].frameIndex;
            isStoryExpanded = book.full; storyHistoryOffset = book.history; updateStoryDisplay(); wrapper().scrollTop = book.scroll;
            // A curtain queued by the original renderer before the claim may finish clearing its layers later.
            galPresentation.whenSettled().then(() => { if (!signal.aborted && display.layer && !display.layer.isConnected) draw(); });
            // 进舞台只停播放：配音合成期不得中止正在进行的整轮合成。
            if (typeof speechService !== 'undefined') {
                if (typeof speechService.stopPlayback === 'function') speechService.stopPlayback();
                else speechService.stop();
            }
            return true;
        } catch (error) { reset(); const el=document.createElement('span');el.textContent=error.message;showModal(el.innerHTML);return false; }
    }
    function step(delta) {
        if (!display || display.editing || isStoryExpanded || readingBusy()) return;
        const target = book.index + delta;
        if (!book.pages[target]) {
            if (delta===1 && target===book.pages.length) {
                if (liveEvent()) showEvent();
                else operation();
            }
            return;
        }
        go(target, delta === 1 ? 'advance' : 'seek');
        area().querySelector('.stage-line p').scrollTop=0;
    }
    function go(index, reason = 'seek') {
        const page = book.pages[index];
        book.index = index;
        currentPage = page.frameIndex;
        if (!storyHistoryOffset && book.saved?.status === 'ready') {
            const unitIndex = book.plan.units.findIndex(unit => unit.frameIndex === page.frameIndex
                && unit.end > page.start);
            // 段号继续供旧入口使用；横屏另记帧内 UTF-16 句首，不复制正文。
            presentationPlan.setCursor({
                workspaceId: book.saved.workspaceId,
                messageId: book.saved.messageId,
                context: book.context,
                sourceHash: book.plan.sourceHash,
                planHash: book.plan.planHash,
                unitIndex,
                frameOffset: page.start
            });
        }
        sync(reason);
    }
    function toggleFull() {
        if (!display || !book.pages.length || readingBusy()) return;
        display.editing=false;display.fitInput();doToggleStoryExpand();wrapper().scrollTop=0;
    }
    function showEvent() {
        if (!display || !liveEvent() || storyHistoryOffset || mediaContext.isBusy()) return;
        if (display.editing) {display.editing=false;display.fitInput();sync();}
        if (!isStoryExpanded) toggleFull();
        const card=id('stage-event-tail').querySelector('.show'), scroll=wrapper();
        if (card) scroll.scrollTop+=card.getBoundingClientRect().top-scroll.getBoundingClientRect().top;
    }
    function clearInputGeometry() {
        for (const key of ['--stage-height', '--stage-top', '--stage-layout-height', '--stage-layout-top']) {
            body().style.removeProperty(key);
        }
    }
    function toggleInput() {
        if (!display || storyHistoryOffset || inputBlocked() || mediaContext.isBusy()) return;
        if (!display.editing) {
            display.readScroll = wrapper().scrollTop;
            // 聚焦原输入框之前记录舞台可用高度；键盘只改变裁切区和输入栏的位置。
            const stage = id('main-viewport');
            const height = stage.closest('.container').getBoundingClientRect().height;
            body().style.setProperty('--stage-layout-height', `${height}px`);
            body().style.setProperty('--stage-layout-top', `${stage.getBoundingClientRect().top}px`);
        }
        display.editing = !display.editing;
        sync();
        display.fitInput();
        let target = id('stage-input');
        if (display.editing) {
            target = id('free-action-input').disabled ? id('regenerate-btn') : id('free-action-input');
        }
        target.focus({ preventScroll: true });
    }
    // 操作层的一键入口：先进演出层，再直接展开输入栏，省掉「继续阅读 → 输入」两步。
    function openInput() {
        if (!display && !open()) return false;
        if (!display.editing) toggleInput();
        return true;
    }
    function sightsee() {
        if (!display || choice() || mediaContext.isBusy()) return;
        display.media.stop();toggleViewportDock(false);body().classList.add('stage-sight');pauseArt();id('stage-backdrop').focus({preventScroll:true});
    }
    function background() {
        if (body().classList.contains('stage-sight')) {body().classList.remove('stage-sight');pauseArt();id('stage-view').focus({preventScroll:true});}
        else if (GameMode===0 && !isStoryExpanded && !display?.editing) operation();
    }
    function operation() {
        if (!display || !canReturn()) return;
        park();id('stage-book').focus({preventScroll:true});
    }
    function park() {
        book.full=isStoryExpanded;book.history=storyHistoryOffset;book.scroll=wrapper().scrollTop;
        unmount();body().classList.add('stage-operation');
    }
    // An explicit GM0 exit parks the book; refreshing the same text must not steal the map.
    function beforeDisplay() {
        if (book && (book.mode!==GameMode || book.source!==currentStoryText)) {
            // 配音合成期入库稿与流式预览常有出入：保住句子序号，别在配音完成时把读者弹回第 1 句。
            const keep = book.mode===GameMode && mediaContext.isBusy() && !readingBusy()
                ? {index:book.index,full:isStoryExpanded,scroll:wrapper().scrollTop} : undefined;
            reset();
            return open(keep);
        }
        return !book && open();
    }
    function sceneChanged() {
        if (specialScene() && display) {park();book.resumeAfterPanel=true;}
        else if (!specialScene() && book?.resumeAfterPanel) {delete book.resumeAfterPanel;open();}
    }
    // 设置里换演出立绘风格：缺图记录按风格不同，清空后原地重画当前页（不换页、不播翻页纸）。
    function refreshSkin() {
        if (!display) return false;
        const skin = presentationAdapter.skinFor(GameMode);
        if (skin === display.skin) return false;
        display.skin = skin;
        display.missing.clear();
        if (book && book.pages[book.index]) draw('refresh');
        return true;
    }
    return Object.freeze({pagesFor,open,reset,sync,fitWait,captureWaitView,sceneChanged,beginWait,updateWaitPreview,endWait,isWaiting:()=>!!waiting,beforeDisplay,step,toggleFull,showEvent,toggleInput,openInput,sightsee,background,operation,refreshSkin,sentence:()=>display?book.index:null, reading:()=>!!display, engaged:()=>!!book});
})();
