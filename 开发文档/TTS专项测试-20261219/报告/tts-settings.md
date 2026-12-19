# TTS 设置与费用边界：离线复现记录

基线 a8a9049 加原工作区未提交变更；仅改业务文件 [settings.js](../../../ui/speech/settings.js)。Node 22.17.1、独立 Chromium、公开 map 存档、Puppeteer 键鼠、拦截外网；服务层用内存夹具和模拟 Fish 工具，不连接真实服务，不涉及 APK。以下时间均为各自进程或 prepare 开始后的毫秒。浏览器夹具时间固定为 2026-01-01，活动价不代表现实报价。

## 003：确认并修复

每例先键入并保存 8，再 Ctrl+A，键盘输入或通过临时文本框复制后 Ctrl+V，点击原生提交按钮，放弃未保存修改并重开。未修改 noValidate、未给并发框脚本赋非法值。[基线 13 例](../回归摘要/tts-settings/baseline.log#L1-L13) 与 [修复后 13 例](../回归摘要/tts-settings/final.log#L1-L13) 每例均有 value、badInput、checkValidity、submit 增量和重开值。

|输入|修复前|修复后|
|---|---|---|
|abc，键入与粘贴各一次|2/2 被清成空，badInput=false，有效、提交 1、重开空|6730/10825 ms 保留 8，有效、提交 1、重开 8|
|1e，双路径|空、badInput=true，提交 0|相同，重开 8|
|0、9、-1、1.5，双路径|保留原数字、badInput=false、无效，提交 0|相同，重开 8；负号与小数点未被过滤|
|Backspace 主动删除|空、有效，提交 1|10166 ms 重开空，恢复自动|

Chromium 先删选区再过滤字母，原逻辑把空保存成自动。[输入前拦截](../../../ui/speech/settings.js#L758-L761) 防止字母替换，不改变原生数值约束。此项无音频请求。

## 新 UI 和渠道授权

- [基线 9197–9661 ms](../回归摘要/tts-settings/baseline.log#L14-L17)：Free 开路由后价格仍仅显示 $0；切 MCP 同时出现“免费”和按积分收费；未登录勾选后直接保存竟写入 mcp（1/1）。[中间探针](../回归摘要/tts-settings/probe.log#L19-L20)：模拟退出再登录仍勾选，且 D3 固定 $50 与夹具活动价 $10 冲突。均为设置行为，未观察到真实扣费。
- 根因：[定价刷新和选项标签](../../../ui/speech/settings.js#L730-L784) 未区分渠道及路由，[直接保存取值](../../../ui/speech/settings.js#L870-L875) 原先少了启用路径的登录检查，[账号刷新](../../../ui/speech/settings.js#L645-L654) 未清除断开前勾选。现按渠道更新全部选项、复用估价、标明 D3 付费条件，未登录阻止保存，断开清除当前表单确认。
- [回归 15430–17393 ms](../回归摘要/tts-settings/final.log#L14-L22)：路由关闭 $0、打开另列 D3；MCP 不再标免费，提示积分及默认模型；未登录保存后仍为 API。模拟已登录拒绝、同意保存重开、渠道往返清除确认、保留 API Key、断开重连清除勾选通过。1280×720 和 390×844 表单横向溢出均为 0。游戏和标题页共享设置原有脚本通过。
- 边界：没有 OAuth 实测；[已保存 MCP 重开](../../../ui/speech/settings.js#L754) 仍按渠道而非账号标识初始化，断开清勾选不等于撤销已启用的后台授权。跨账号持久化隔离未证实，需独立评估。

## 模型和费用：未发现 API 免费失败后静默换付费

[服务层请求日志](../回归摘要/tts-settings/models.log#L158-L211)；直接设置场景快照，走 [选模](../../../module/speech/provider.js#L56-L60) 和真实 prepare，逐请求断言模型头、编码字节及是否零价。两句为 A/B 公开对白、模拟 MP3，无实播身份结论。

|Free 起始配置|毫秒、请求与结果|
|---|---|
|关路由，场景真|18 A 429 → 30 B 200 → 44 A 200，共 3 次全 Free，重排一次|
|关路由，场景假|3 A 500，1 次 Free 后抛错|
|开路由，场景假|1 A、4 B，2 次 Free|
|开路由，场景真|4 A、6 B，2 次 drama-3，均非零价|

MCP 三套模拟工具各调用 Free、同文 Free、同文 D3，均只发 2 次合成，重复 Free 命中录音缓存，换模型未复用。支持时传精确模型；仅支持 D3 时 Free 省略 model；不支持时两者均省略，由服务端决定，实际远端模型不可验证。[参数筛选](../../../module/speech/fish-mcp.js#L182-L193) 在声明支持时均发送 allow_api_fallback=false。无模型参数时也按所选模型分缓存，不能由此证明后端音频不同。未测真实账单、跨档或在途切换。

## 复跑

```powershell
node tests/tts-settings.browser.mjs
node tests/ai-speech-settings.browser.mjs
node --test tests/tts-settings.unit.mjs tests/fish-model-selection.unit.mjs tests/fish-mcp.unit.mjs tests/speech-parallel-prepare.test.mjs
```

[独立浏览器脚本](../../../tests/tts-settings.browser.mjs)（旧工作区复现可设 BASELINE=1）、[独立服务探针](../../../tests/tts-settings.unit.mjs)、[合并回归 33/33](../回归摘要/tts-settings/models.log#L235-L242)。该计数含已有测试，不折算任务书通过率。
