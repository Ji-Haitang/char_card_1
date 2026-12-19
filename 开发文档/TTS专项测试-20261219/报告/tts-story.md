# TTS 高级剧情专项｜2026-12-19

Windows、Node 22.17.1、Chromium 横屏，`a8a9049` 加现有工作树。使用[独立脚本](../../../tests/tts-story.browser.mjs)和项目公开地图档、隔离 Chromium 会话及本机拦截的 SSE/JSON/Fish；音频为本地测试 MP3，API 选 Free、场景路由关。无真实服务、手机或打包。时间均为各场景独立 `performance.now()` 相对毫秒，真实 `HTMLMediaElement.playing` 代表浏览器开始播放，不代表听感。

## 确认并修复：战斗开始后旧对白迟到抢播（P2）

**复现 2/2**。[修前一](../桌面日志/tts-story-before.log#L1)、[修前二](../桌面日志/tts-story-before.log#L18)。真实点击发送，保持首条 TTS 请求在途，等提交解锁后调用 `showBattleGame` 启动实际战斗 iframe，等待战斗曲 `playing` 再放行旧请求。两轮分别在 697 / 663 ms 启动战斗曲，974 / 814 ms **战斗遮罩仍可见时旧剧情 blob 触发 playing**，turn ID 与旧正文相同。BGM 没被重置，但对白叠到战斗中。每轮仅一请求、一次存档，不涉及额外请求或阻断剧情。

[战斗入口](../../../module/game-helpers.js#L285-L293)将遮罩 `display` 设为 `block`，没有改变 `document.hidden`。舞台[收到就绪通知并尝试播放](../../../module/stage-story-media.js#L67-L73)，只判断页面状态，未识别上方战斗。已按确认在[自动播放入口](../../../module/stage-story-media.js#L95-L103)加一道遮罩判断，保留已有缓存、按钮和未听资格，不改手动播放、音乐和生成链路。

- [手动回放](../桌面日志/tts-story-final.log#L15-L16)：603 ms 普通曲、745 ms 战斗曲、807 ms 旧轮完成，遮罩期间无 TTS playing，1928 ms 原曲恢复、1985 ms 点播成功。合成 1 次。
- [未听回翻](../桌面日志/tts-story-final.log#L17-L18)：601 ms 战斗曲、766 ms 旧轮完成，1878 ms 恢复原曲，实际箭头翻到旁白再返回，1966 ms 自动首播成功。合成 1 次。
- 退出环节模拟收起遮罩并调用 `bgmManager.onBattleEnd()`，没有完成实际战斗胜负流程。覆盖的是进入战斗后才就绪的旧语音；未测试已开始播放或正在加载媒体时恰好进战斗、战后才返回的旧请求。

## 其他浏览器回归（E2E + MOCK）

|场景|证据及判据|
|---|---|
|流式中断 C11|[371 ms 已显示首句，435 ms 点击中断触发 AbortSignal](../桌面日志/tts-story-final.log#L1-L2)，零新 assistant、零存档、零合成，已解锁。|
|截断 C12|[SSE length、非流式 length 断在半句、SSE 缺结尾 EOF](../桌面日志/tts-story-final.log#L3-L8)：均零请求零音频缓存。结构齐全但 finish_reason=length 时保留一条正文和一次自动存档，配音 failed；其他两项未提交。断言仅针对 TTS，未重新定义游戏对截断的提交策略。|
|正常流式 C02|[763 ms 已显示首句而尚未提交或发语音](../桌面日志/tts-story-final.log#L9-L10)，完成后 838 ms 自动存档、935/936 ms 两条 Free 请求，985 ms 完成、1026 ms 实播。|
|重生成 C14|[旧请求在途时点输入、重生成、确认](../桌面日志/tts-story-final.log#L11-L12)，1743 ms 旧任务 stopped；新正文提交后放行旧请求。两次合法生成各一次请求和自动存档，最终仅新正文一条、新轮一片缓存，2025 ms 仅新 ID 播放。按请求台词、缓存与播放 turn ID 验证，未做声音指纹差异验证。|
|支线 C08、奖励一次性|[真实支线服务、解析、判定、自动存档、两轮 UI 发送和重试](../桌面日志/tts-story-final.log#L13-L14)。设置伊州和声望门槛，预置选择待办并走 applyChoice 到自由阶段。首轮判定一次，归档一次，待收束未发奖。下一轮 790 ms 存档时已 +77 金钱，821 ms 才提交配音，860 ms 模拟 403；点击重试并由夹具确认，925 ms 只重发失败句，939 ms complete。最终金钱仍 +77、支线历史一条、active 清空、正文两条、自动存档两次，无重判或重复发奖。非固定剧情事件奖励链路。|

首版支线夹具漏 choice、未设置伊州门槛，均在前置校验失败，不记为产品失败；[基线日志](../桌面日志/tts-story-before.log#L17)中 `FAIL quest stage` 即此情况。随后确认[结局先归档、收束轮才发奖](../../../module/side-quest-service.js#L603-L646)，按真实两轮流程执行，未降低奖励数断言。

## 复跑

```powershell
node tests/tts-story.browser.mjs
node --test tests/partial-stream-retry.test.mjs tests/side-quest-turn-flow.test.mjs tests/side-quest-return.test.mjs tests/side-quest-rules.test.mjs
node --test tests/speech-stage-first-play.test.mjs tests/speech-stop-playback.test.mjs
node tests/stage-progressive-order.browser.mjs
node tests/opening-music.browser.mjs
```

[九组新增场景](../桌面日志/tts-story-final.log) 9/9；[流式和支线原单测](../桌面日志/tts-story-unit.log) 49/49；[首播与停止单测 6/6、原乱序与开场 BGM 浏览器脚本](../桌面日志/tts-story-media.log#L39-L48)通过，均退出 0；`git diff --check -- module/stage-story-media.js` 通过。与主回归有重叠，不重复累加。
