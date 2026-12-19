# MCP 换号与积分授权专项｜2026-12-19

**确认一条 P0 潜在未经确认的收费提交，已修复。** 没有真实调用或真实扣款。测试为 Chromium 设置 UI + 真实客户端代码 + 本地模拟 OAuth、MCP 与 CDN；没有访问外部服务、个人账号或手机。A/B 是模拟身份，响应为身份标记而非可播放音频，本项不作音质结论。

## 复现与根因

[独立脚本](../../../tests/tts-account.browser.mjs) 复用公开 map 与隔离浏览器，拦截窗口和传输，实际执行授权回调、令牌存取、工具协商、余额预留、同句去重和设置保存。A 登录后切至 MCP，勾选费用声明并保存；三个并发相同合成只发 1 个 A POST。退出后登录 B，保持原渠道，未勾选，查询余额，直接通过产品 MCP 合成入口提交同文。预期账户 B 不应发收费请求。

- [修前 1/1](../桌面日志/tts-account-before.txt#L1-L12)：B 声明确实未勾选，余额 1000，仍发 B 的 `text_to_speech`，累计 2 个 POST，得到 B 标记，断言失败。不是回放 A 的缓存，也不是已证实重复扣款。
- [修后](../桌面日志/tts-account-after.txt#L1-L12)：累计仍 1，B 新增 0，查询余额正常。刷新页面、未勾选点保存后仍阻止；勾选保存后能得到 B 标记。再次刷新、同一会话刷新令牌后仍能合成。模拟 invalid_grant 后失联、清勾选、无新收费请求；直接重新登录也清勾选；用旧登录捕获的延迟确认会被拒绝。新脚本修后完整运行两次均成功，最后一次增加延迟确认断言。

原先只有设置表单检查勾选，已存渠道仍是 MCP，客户端拿到有效令牌就可合成。修复仅涉及：

1. [fish-auth.js](../../../module/speech/fish-auth.js#L16-L26) 将确认记录绑定当前授权会话及代次；[同会话令牌刷新](../../../module/speech/fish-auth.js#L69-L74)保留，新授权不继承，退出和 invalid_grant 清除。
2. [settings.js](../../../ui/speech/settings.js#L645-L656) 连接变更及[重开表单](../../../ui/speech/settings.js#L755)不再仅凭已存渠道恢复勾选。[保存路径](../../../ui/speech/settings.js#L908-L929)先捕获确认对应的登录，再于配置成功保存后写入。旧会话无标记时需要重新勾选、保存一次。
3. [fish-mcp.js](../../../module/speech/fish-mcp.js#L25-L43) 在合成任务取得令牌后、协商工具前检查会话声明，余额查询不要求扣费确认。保留原来切换账户清理 MCP 内存缓存行为，不修改已落盘游戏录音或剧情。

## 余额、回退与未知收费

模拟套餐仅 1 分、API 余额 999999，不发合成；工具明确支持时实际发送 `allow_api_fallback=false` 和 `allow_api_credits=false`。模拟合成 POST 发出后网络中断，第二次同文未再发 POST。[20/20 单测](../桌面日志/tts-account-units.txt#L158-L161)补充并发预算、原生桥模拟、CDN 下载重试、429、模型参数等。[三个 UI 回归](../桌面日志/tts-account-checks.txt)均退出 0。补丁 `git diff --check` 无错误，仅行尾提示。

```powershell
node tests/tts-account.browser.mjs
node --test tests/fish-mcp.unit.mjs tests/tts-settings.unit.mjs
node tests/fish-web-enable.browser.mjs
node tests/tts-settings.browser.mjs
node tests/ai-speech-settings.browser.mjs
```

**边界**：此次验证到收费工具提交，而不是实际账单，未通过完整 LLM 自动回合产生真实配音。会话标记不是 Fish 用户 ID，不猜测 OAuth 身份；浏览器新会话或重登同一账号也需重新确认。未证明跨标签页、进程重启、登出后同一未知扣费任务仍能去重：pending、uncertain 等是内存态，服务端历史也可能不完整。不支持禁回退参数时不能据此保证服务端不会消耗其他余额；未实测真实 OAuth、真实过期策略和 Android。此次不改变本机存档的历史回放权限。
