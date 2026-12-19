# 横竖屏实播核查（2026-12-19）

**001（回翻首句）与 002（等整轮）在实际舞台入口均未复现。** 不调整播放、合成或预览业务逻辑。旧入口对照能重现“页码已变却未播”的观测偏差，不等于玩家已到目标页。

## 复跑与判据

Windows，a8a9049 + 原工作区，Node 22.17.1、项目自带浏览器夹具，Python 环境已有 numpy、soundfile（需 MP3 编码支持）。运行 `node tests/tts-play.browser.mjs`；另跑 `node tests/tts-play.browser.mjs legacy 1` 查看旧入口。脚本：[tts-play.browser.mjs](../../../tests/tts-play.browser.mjs)。每次重建隔离上下文，公开地图档，阻断对外网络，LLM 和 Fish 都是 MOCK。无真实服务、APK、听感或真实收费验证。

- 1280×720，D 萧白瑚 / M 玄天青交替，四路、场景路由关、s3-pro-free。发送后独立等新 assistant、pipeline 非忙、inputEnable=1；不等后台完成。点击舞台左右箭头，核对 currentPage、可见页数与 `.stage-line p`，同记 `#story-text` 和其可见性。第 2 句返回前已在页 1；第 2、3 句先后播完，再等首句迟到，逐页 2→1→0→1，点舞台语音按钮。
- 本地生成 330/440/550/660 Hz、各 400 ms 的 MP3。先用 OfflineAudioContext 完整解码；运行中 validated 是应用 loadedmetadata 校验后进入 putClip 的时刻（[service.js:51–75](../../../module/speech/service.js#L51-L75)），cached 为写入完成。请求、写入 blob、实际播放 URL 对应的 blob 以 SHA-256 串联，前缀依次 a70e48f7 / 5f4cfa17 / 71a29732 / 4d18b554。记录 play Promise 与捕获阶段的 playing、timeupdate、pause、ended、error；浏览器静音，不把页面标签、播放调用或按钮当作播放成功。

## 实跑结果（E2E + MOCK）

[最终逐事件日志](../桌面日志/tts-play-final.jsonl) · [时间表](../桌面日志/tts-play-times.txt)（模式、提交解锁观察、各页到达、请求、响应、缓存、playing、complete、拒播，句号序号@发送起算毫秒，performance.now）。最终回归及独立旧入口对照退出码均为 0。旧入口仅观察，不计入通过数。

|场景|有效轮次|实测|
|---|---:|---|
|10/2/5/1 秒|3|001、002 各 0/3。第 2 句响应至播放 25/59/24 ms；每轮 4 请求，峰值 4|
|3200/700/1600/350 ms|3|001、002 各 0/3。第 2 句响应至播放 101/24/58 ms；每轮 4 请求，峰值 4|
|拒播再进入|1|1203 ms 注入第 2 句 NotAllowedError，回页 0 再进页 1，1328 ms 真播；未重合成|
|竖屏 390×844|1|前两气泡同文「同一句。」、不同角色，按请求 reference_id 分配 1/2 号音，1259、2965 ms 分别播放，早于 3911 ms 全轮完成。其余两气泡 3985、4498 ms 点播，切横再切竖后 5375 ms 重播 1，仍共 4 请求|

原速首轮：534 ms 观察到新消息且输入解锁，638 ms 停页 1，2492 ms 第 2 句响应，2501 ms 缓存，2517 ms 播 2；3070 ms 到页 2，5540 ms 播 3；10492 ms 首句迟到、10501 ms 整轮完成，未抢播；10553→10594 ms 逐页回零，10610 ms 播 1；11134 ms 再进页 1，不自动播，11234 ms 手动播 2。六轮自动均 2→3→1、手动 2。未验证多片同页、连续快速点击、真机系统拒播、真实服务及完整存档生命周期，不据此判定整组通过。

## 旧探针为何失真

[对照日志](../桌面日志/tts-play-control.jsonl)：459 ms `#story-text` 不可见；474 ms 旧 nextPage 已显示 currentPage=1、隐藏正文第 2 句，可见舞台仍第 1 句。1153 ms 第 2 句响应，1168 ms 已入缓存、onClipReady、预览绑定，而可见文本没动。旧函数经 [game-ui.js:1995–2014](../../../module/game-ui.js#L1995-L2014) 更新传统页；实际舞台 [stage-story.js:420–423](../../../module/stage-story.js#L420-L423) 用 book.pages[book.index]，由 [436–467](../../../module/stage-story.js#L436-L467) 的箭头推进并重绘。反过来，点实际箭头不要求隐藏节点跟随。因此只用 `#story-text` 的轮次不能作为舞台复现数。无需为测试调用修改玩家入口。

[background.js:104–109](../../../module/speech/background.js#L104-L109) 注册预览，[service.js:371–390](../../../module/speech/service.js#L371-L390) 校验、缓存后通知，[runtime.js:335–350](../../../module/speech/runtime.js#L335-L350) 按 turn/unit 过滤并更新 ready；[stage-story-media.js:33–73](../../../module/stage-story-media.js#L33-L73) 只选当前页，且 [111–116](../../../module/stage-story-media.js#L111-L116) 在启动成功后才记已听。竖屏 [playback.js:352–403](../../../ui/speech/playback.js#L352-L403) 按 frame、speaker 和 unit 绑定。
