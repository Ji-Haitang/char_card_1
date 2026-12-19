# 新会话任务：瀚海 TTS 复现、定位、修复与回归

请在 `E:\JJBurst\git` 直接开展调试。先完整阅读 @TTS专项测试报告-20261219.md 和 @TTS语音系统专项冒烟测试任务书.md 。本次先复现、记录证据和定位；若本轮用户明确授权修复，再仅对确认缺陷做最小改动，否则先交付定位和补丁建议。不要把旧报告的通过率、三项必现或全部真机通过当作事实。

## 保护现场

先检查 git status、diff 和 HEAD。前次为 a8a9049 加未提交修改：module/speech 下 config、playback、provider，ui/speech 下 settings.js/css，以及两份模型测试。不要重置或覆盖。手机已覆盖安装 1.6.4 (11)，不可清数据、卸载、改账号、切网或擅自重装。使用独立 Chromium 上下文、公开存档、离线模拟服务，禁止外发凭据。上次付费授权仅对应已完成的两次请求，新增真实请求须另行确认，不复用聊天中的 Key。

## 按顺序执行，不要只给计划

1. 先读 tests/voice-route-candidate.browser.mjs、tests/speech-background-rounds.browser.mjs 和 scene3d/scripts/test-support.mjs。复用项目浏览器环境，不依赖根目录 puppeteer。将新探针保存成可重跑的独立脚本。withPublicRound 的 send() 会等后台 complete；不要 await 它再测边播。可直接点击 #stage-input 和 #free-action-send-btn，等待最新 assistant ID 改变，独立测输入可操作。夹具 Date.now 可能冻结，用 performance.now。
2. **001/002**：横屏四句，构造 `「第1句。」【D；平静】|山门|12:00|萧白瑚:平静|none`，按 D/M/D/M 交替并用运行时 npcs 确认名字。并发 4，Free，关闭场景路由。先原速 10/2/5/1 秒，再测 3200/700/1600/350 ms。每次点击断言页码与 #story-text 均正确；若首击只结束打字则继续到目标页，不用固定 sleep 代替断言。第二句返回前必须停在页 1，播后去页 2，第一句迟到不抢播，逐页回零，再到页 1，最后手动重播。预期自动顺序 2→3→1，手动 2，总请求仍为 4。每种至少三轮；条件未达标算脚本无效，不算产品失败。
3. 生成四段可区分的可解码本地 MP3，按内容指纹关联请求、缓存和 blob URL。观察真实 playing、currentTime、pause、ended、error 与 play Promise 拒绝，不吞异常，不以当前页标签代替音频身份。分开记录发出、响应、解码、缓存、onClipReady、预览绑定、播放和整轮完成；查 module/speech/background.js → service.js → runtime.js 的 beginPreview → 演出消费者。补测拒播后再进入、竖屏同文异角、切屏零重复。若两项同源，给共同根因和各自回归断言。
4. **003**：保持原生表单校验，保存 8 后真实键盘/粘贴 abc、1e、0、9、-1、1.5 和主动清空，记录 value、validity.badInput、checkValidity、submit 是否触发、重开值。不要设置 noValidate 或直接赋非法 value。若仅脚本清洗成空，关闭误报，保留留空恢复自动。
5. **新增计费边界**：Free 路由关时检查每个请求头及零价，429/失败不得静默换付费模型；路由开时核对 Drama 3 切换、计费提示与用户选择；切 MCP 检查 Free 字样与积分规则是否误导，验证实际模型、回退、授权和缓存隔离。优先补 64/65 确认连点、32+3 缺片重试、35/15/10 跨轮、A/B 同文切档迟到。单独列未经确认收费或跨档问题，不要合并成 UI 问题。
6. 运行基线：`node --test tests/fish-model-selection.unit.mjs tests/fish-model-cache.unit.mjs tests/speech-drama3.unit.mjs tests/speech-parallel-prepare.test.mjs tests/fish-mcp.unit.mjs`。逐条运行 `node tests/ai-speech-settings.browser.mjs`、`node tests/speech-background-rounds.browser.mjs`、`node tests/speech-opening-and-special-event.browser.mjs`、`node tests/fish-single-model.browser.mjs` 及新增用例。检查退出码。真机另列，不把模拟桥当 DEVICE。

交付中文 Markdown：逐条给确认/排除/阻塞、有效复现次数、步骤、毫秒时间轴、音频身份、请求数、根因文件行号、证据路径、修复建议或已授权补丁和回归结果。附脚本和脱敏日志。未跑项目如实列出，别用单测数折算任务书通过率。
