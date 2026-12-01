/**
 * response-parser.js - 纯解析器层
 * 将现有 parseOutput 拆分为纯解析函数，不写全局变量。
 */

var responseParser = (function() {
    /**
     * 移除明确的思考块，不把 <ANALGuidance> 等引用标签当成思考边界。
     * 只在同名闭合标签处恢复输出；未闭合的块隐藏到当前文本末尾，适用于流式预览。
     * 块内任意 XML/JSON 示例均作为不透明内容，不参与正文、摘要和状态提取。
     */
    function removeThinkingContent(text) {
        if (!text) return '';
        text = String(text);
        var result = [];
        var stack = [];
        var visibleStart = 0;
        // 先识别 JSON 字符串、中文引文和单行 code span，保护其中的标签/注释字面量。
        // 单引号只保护标签引用，避免 Let's / It's 之类缩写跨越真正的思考边界。
        // 只把完整 <!-- ... --> 当注释，未闭合的字面起始符不能吞掉真实闭合标签。
        var tokens = /"(?:\\.|[^"\\\r\n])*"|'\s*<[^<>\r\n]*>\s*'|“[^”\r\n]*”|‘[^’\r\n]*’|「[^」\r\n]*」|『[^』\r\n]*』|`[^`\r\n]*`|<!--[\s\S]*?-->|<\s*(\/?)\s*([^<>]+?)\s*(\/?)>/g;
        var match;
        while ((match = tokens.exec(text)) !== null) {
            if (!match[2]) continue;
            // 容忍大小写、空格、下划线和普通 XML 属性，但不做 ANAL 子串匹配。
            var name = match[2].replace(/\s+[a-z_:][\w:.-]*\s*=[\s\S]*$/i, '')
                .replace(/[\s_-]/g, '').toUpperCase();
            if (name !== 'THINK' && name !== 'THINKING' && name !== 'ANAL' &&
                name !== 'ANALYSIS' && name !== 'ANALFORJXZ') continue;

            if (!stack.length) result.push(text.slice(visibleStart, match.index));
            if (match[1]) {
                var index = stack.lastIndexOf(name);
                // 显式关闭外层块时，也结束其中未闭合的引用/嵌套块。
                if (index !== -1) stack.length = index;
            } else if (!match[3]) {
                stack.push(name);
            }
            if (!stack.length) visibleStart = tokens.lastIndex;
        }
        // 未闭合时不猜测哪个 MAIN_TEXT/SIDE_NOTE 是真输出，避免把思考中的草稿提交。
        if (!stack.length) result.push(text.slice(visibleStart));
        return result.join('').trim();
    }

    function extractMainText(text) {
        text = removeThinkingContent(text);
        if (!text) return '';

        // 优先策略：匹配 <MAIN_TEXT> 标签（容忍大小写、标签内外空格/下划线）
        var openTagRe = /<[\s]*[Mm][Aa][Ii][Nn][\s_]*[Tt][Ee][Xx][Tt][\s]*>/;
        var openMatch = openTagRe.exec(text);
        if (openMatch) {
            var contentStart = openMatch.index + openMatch[0].length;
            // 尝试找闭合标签
            var closeTagRe = /<[\s]*\/[\s]*[Mm][Aa][Ii][Nn][\s_]*[Tt][Ee][Xx][Tt][\s]*>/;
            var closeMatch = closeTagRe.exec(text.substring(contentStart));
            if (closeMatch) {
                return text.substring(contentStart, contentStart + closeMatch.index).trim();
            }
            // 闭合标签缺失：截到下一个结构性标签或字符串末尾
            var structuralRe = /<[\s]*\/?[\s]*(?:[Ss][Uu][Mm][Mm][Aa][Rr][Yy]|[Ss][Ii][Dd][Ee][\s_]*[Nn][Oo][Tt][Ee]|[Ss][Ll][Gg][\s_]*[Mm][Oo][Dd][Ee])[\s]*>/;
            var structMatch = structuralRe.exec(text.substring(contentStart));
            if (structMatch) {
                return text.substring(contentStart, contentStart + structMatch.index).trim();
            }
            return text.substring(contentStart).trim();
        }

        // 旧格式直接写正文，再接摘要与旁注。只读前缀，避免在幕后字段内寻找正文起点。
        var legacyText = text.replace(/^<\s*slg[\s_]*mode\s*>/i, '');
        var tagStart = legacyText.indexOf('<');
        if (tagStart >= 0) {
            legacyText = legacyText.slice(0, tagStart);
        }
        return legacyText.trim();
    }

    /**
     * 提取 SUMMARY 内容（对齐 index.html 内联版）
     * 主方法：正则匹配 <SUMMARY> 标签
     * 鲁棒回退：从首个 { 往前搜索，在 > 和有意义字符之间提取可能的 SUMMARY 文本
     */
    function extractSummaries(text) {
        text = removeThinkingContent(text);
        if (!text) return [];
        var summaries = [];
        var regex = /<[\s_]*[Ss][Uu][Mm][Mm][Aa][Rr][Yy][\s_]*>([\s\S]*?)<[\s_]*\/[\s_]*[Ss][Uu][Mm][Mm][Aa][Rr][Yy][\s_]*>/g;
        var match;
        while ((match = regex.exec(text)) !== null) {
            var content = match[1].trim();
            if (content) summaries.push(content);
        }

        // 鲁棒回退：如果主方法未提取到，尝试从 JSON 前的文本中提取
        if (summaries.length === 0) {
            var jsonStartIndex = text.indexOf('{');
            if (jsonStartIndex > -1) {
                var searchStart = jsonStartIndex - 1;
                while (searchStart >= 0) {
                    var char = text[searchStart];
                    if (/[\u4e00-\u9fff\u3400-\u4dbf\w]/.test(char)) {
                        var summaryStartSearch = searchStart;
                        while (summaryStartSearch >= 0 && text[summaryStartSearch] !== '>') {
                            summaryStartSearch--;
                        }
                        if (summaryStartSearch >= 0) {
                            var potentialSummary = text.substring(summaryStartSearch + 1, searchStart + 1).trim();
                            if (potentialSummary.length > 0 && potentialSummary.indexOf('<MAIN_TEXT>') === -1) {
                                summaries.push(potentialSummary);
                            }
                        }
                        break;
                    }
                    searchStart--;
                }
            }
        }

        return summaries;
    }

    function findClosedSideNote(text) {
        // 正文和摘要可以引用完整旁注示例。整块跳过，结算只读取独立且闭合的旁注。
        var blockTag = /<[\s_]*(\/?)[\s_]*(main[\s_]*text|summary|side[\s_]*note)[\s_]*>/gi;
        var activeBlock = '';
        var contentStart = 0;
        var match;
        while ((match = blockTag.exec(text)) !== null) {
            var name = match[2].replace(/[\s_]/g, '').toUpperCase();
            if (!activeBlock && !match[1]) {
                activeBlock = name;
                contentStart = blockTag.lastIndex;
            } else if (activeBlock === name && match[1]) {
                if (name === 'SIDENOTE') {
                    return text.slice(contentStart, match.index);
                }
                activeBlock = '';
            }
        }
        return '';
    }

    function extractSideNoteJson(text) {
        var sideNote = findClosedSideNote(removeThinkingContent(text));
        var jsonStartIndex = sideNote.indexOf('{');
        if (jsonStartIndex < 0) return null;
        var jsonText = sideNote.slice(jsonStartIndex);
        // 修复 LLM 输出中文弯引号的问题：将中文对话引号替换为单引号，避免破坏 JSON 字符串结构
        // 注意：不能替换为 ASCII 双引号，否则会截断 JSON 字符串中的对话内容
        jsonText = jsonText.replace(/[\u201c\u201d\u2018\u2019]/g, "'");
        try {
            return JSON.parse(jsonText.trim());
        } catch (e) {
            // 第二层容错：修复字符串值内部的裸 ASCII 双引号（LLM 用其表示中文引用）。
            // 仅当引号两侧都是 CJK/中文标点时才视为字符串内引用（结构引号一侧必是 {:,[])} 等非中文字符，不会误伤）
            var INNER = '[一-鿿＀-￯　-〿，。、：；！？…—～]';
            var fixed = jsonText.trim()
                .replace(new RegExp('(' + INNER + ')"(' + INNER + ')', 'g'), '$1」$2');
            try {
                return JSON.parse(fixed);
            } catch (e2) {
                // 第三层兜底：jsonrepair 尽力修复（处理截断/未闭合/全角括号等结构性残缺）
                var repaired = window.safeParseLLMJson ? window.safeParseLLMJson(jsonText.trim(), {
                    lastKey: '剧情基调',
                    onRepaired: function (layer) {
                        console.warn('SIDE_NOTE json repaired (layer ' + layer + '), 但是最后字段校验通过');
                    }
                }) : null;
                if (repaired !== null) return repaired;
                console.error('SIDE_NOTE parse fail:', e2.message);
                console.error('SIDE_NOTE raw jsonText (first 200 chars):', JSON.stringify(jsonText.trim().substring(0, 200)));
                return null;
            }
        }
    }

    /**
     * 鲁棒提取 XML 标签块（容忍大小写、标签内外空格/下划线）
     * @param {string} text 原始文本
     * @param {string} tagName 标签名（如 'SUMMARY' / 'BOUNTY'，大小写不敏感）
     * @returns {{found:boolean, closed:boolean, content:string}}
     *   found: 是否找到开标签；closed: 是否找到闭合标签（false=截断）；content: 闭合时标签内文本
     */
    function extractXmlBlock(text, tagName) {
        text = removeThinkingContent(text);
        if (!text || !tagName) return { found: false, closed: false, content: '' };
        // 把 tagName 拆成逐字符的大小写不敏感字符类，字符间允许空格/下划线
        // 例如 SUMMARY → [Ss][\s_]*[Uu][\s_]*[Mm]...
        var chars = String(tagName).split('').map(function (ch) {
            var lower = ch.toLowerCase(), upper = ch.toUpperCase();
            if (lower === upper) return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // 非字母转义
            return '[' + lower + upper + ']';
        });
        var tagPattern = chars.join('[\\s_]*');
        var openRe = new RegExp('<[\\s_]*' + tagPattern + '[\\s_]*>');
        var closeRe = new RegExp('<[\\s_]*\\/[\\s_]*' + tagPattern + '[\\s_]*>');

        var openMatch = openRe.exec(text);
        if (!openMatch) return { found: false, closed: false, content: '' };

        var contentStart = openMatch.index + openMatch[0].length;
        var closeMatch = closeRe.exec(text.substring(contentStart));
        if (!closeMatch) {
            // 开标签在、闭合缺失 → 截断
            return { found: true, closed: false, content: '' };
        }
        return { found: true, closed: true, content: text.substring(contentStart, contentStart + closeMatch.index).trim() };
    }

    function run(rawText) {
        var cleaned = removeThinkingContent(rawText || '');
        return {
            raw: rawText,
            cleanedText: cleaned,
            mainText: extractMainText(cleaned),
            summaries: extractSummaries(cleaned),
            sideNote: extractSideNoteJson(cleaned)
        };
    }

    return { removeThinkingContent: removeThinkingContent, extractMainText: extractMainText, extractSummaries: extractSummaries, extractSideNoteJson: extractSideNoteJson, extractXmlBlock: extractXmlBlock, run: run };
})();
