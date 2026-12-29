# kettu-workbuddy 0.5.8

把腾讯 WorkBuddy 国内版和 WorkBuddy AI 国际版接入 Kettu。插件是社区实现，不代表腾讯或 WorkBuddy 官方。此仓库的公开版本从 0.4.8 直接更新到 0.5.8；发布包包含 Windows x64 原生伴随程序，仓库源码可按下方步骤自行构建。0.5.8 在设置里显示设备令牌是否生效及修复指引，并适配 Kettu 安装的 CodeBuddy 2.192.0（vendor/turing SDK）自动生成 X-Device-Token。


## 0.5.8 变化

- 回环地址设置改为可见且预填；首次安装点一次「保存」即注入，覆盖同一安装升级保留地址和账号，不再需要手动输入。
- 新安装发现账号为空时，从本机上一个 kettu-workbuddy 安装只读恢复账号，避免每次安装都要重新登录。
- 登录预热默认关闭（0 分钟），只影响路由优先级，不再阻止签到。
- 国内版可从本机官方 WorkBuddy 客户端的 Turing SDK 生成真实 X-Device-Token（约每 4 分钟按需刷新）；未安装客户端时安全跳过。

## 从源码构建和安装

需要 Node.js 22+、Go 1.22+ 和支持原生程序的 Kettu（清单最低 0.1.98）。当前本地安装清单声明的原生平台为 Windows x64。Go 应在 `PATH` 中，也可将 `GO` 指向 Go 可执行文件。

在干净检出的仓库根目录，按顺序执行：

```sh
npm run build:native
npm run build
npm test
npm run validate
```

PowerShell 如果阻止 `npm.ps1`，请把 `npm` 换成 `npm.cmd`。项目没有 npm 第三方依赖。`sh.kettu/bin/` 和 `sh.kettu/main.js` 均为本地生成物，不提交 Git。原生测试需在完成上述构建之后执行：

```sh
cd native
go test -count=1 ./...
go vet ./...
gofmt -l .
```

`gofmt -l` 应无输出。最后，从 Kettu 的「Marketplace → 已安装 → 插件」选择本地构建的仓库目录。原生程序以当前用户权限执行，Kettu 会要求确认。仅验证了本次离线构建和测试流程，没有对 GitHub 直接安装、Marketplace 可用性或宿主升级行为作出承诺。

## 使用

- **账号**：添加国内或国际版账号，按提示在浏览器完成官方登录。支持多个个人或企业账号和 API Key 账号；浏览器账号可续期。提供「一键导入」自动扫描本机 WorkBuddy 桌面/CLI 凭据目录及 Downloads 导出文件，找不到时回退手动选文件/粘贴；「一键导出」把全部账号凭据备份为 `%USERPROFILE%\Downloads\workbuddy-accounts-YYYYMMDD-HHmmss.json`。不要分享账号导出文件。禁用会话路由不影响普通账号的状态刷新、续期和签到；API Key 账号不会执行个人签到或积分刷新。
- **模型**：从账号实际可见的目录选择聊天模型，注册为 Kettu 模型供应商。目录失败不使用内置聊天模型表；只保留上次成功读取的目录并标记过时。安装后自动占用固定端口 `http://127.0.0.1:57675` 并注册 WorkBuddy 模型供应商，无需在插件设置页手工填写地址；仅当 57675 被其他程序长期占用时才需开启设置页的高级开关「自定义本机转发地址」。
- **签到**：保留 WorkBuddy 独立的官方每日签到接口。仅在官方状态显示可签到且当天未完成时领取；支持单账号、批量和可关闭的定时签到（北京时间）。状态读取不会提交签到。转发不生成或提交活动遥测；此源码快照不包含成长或运营活动的自动化，也不自动设置地区或领取国际版试用包。
- **用量和实时**：展示实际返回的 tokens、缓存读量和积分；没有上游积分明细时，满足归因条件的余额差标为估算。每日用量和模型额度窗口独立于实时列表的保留条数；清空列表不清空用量账本。模型额度估算不是上游账单或保证。可在账号页选择「固定到输入框下方」（Pin under composer），通过 `statusbar.item` 的 `credits-summary` 条目查看余额与今日用量。
- **账号路由**：不跨已选版本，也不会在已收到输出后重发。优先避开不可用账号、明确的额度阻塞及已知低于 20 积分的余额。尚未知余额不视为零；各请求的实际成本由上游决定，20 分预留不是最终余额保证。默认桌面身份，选用国内独立 CLI 时须注意上游限制；失败时不会自动切换身份。
- **国内账号风控与会话保护**：
  - **身份头与域名一致**：国内版桌面端和 CLI 的对话、`/v3/config`、成长中心等请求统一走 `https://copilot.tencent.com`，`X-Domain` 取实际端点主机，不再把已保存的控制台域名或桌面 Windows 头带到 `www.workbuddy.cn`；VSCode 国内身份保持 `www.workbuddy.cn`。国内 CLI 身份使用 Linux CLI 头契约（`X-Client-Platform: linux`、`X-Client-Product: CodeBuddy`、`x-stainless-os: Linux`、`X-Codebuddy-Request` 等），Linux 构建不发送 `X-Device-Token`。
  - **X-Device-Token 来源与上限**：按优先级读取按号推送（插件存储 `device-tokens.accounts[uid]`）、登录保存的 `deviceToken`、导入凭据的 `device_token`、全局推送（`device-tokens.global`）、全局静态（`device-token`）。仅接受单行可见 ASCII，最长 128 KiB；超限或含换行/控制字符的值会被忽略。共享的全局层只发送给国内版，国际版只发送账号自身令牌，避免多号被同一设备令牌关联。真实令牌由用户自行提供，插件不会伪造；未配置时省略请求头（VSCode 国内个人账号按官方失败态发 `X-Device-Token-Error: sdk_not_initialized`）。令牌只留在本机插件存储，不进入快照、日志、通知或工具输出。
  - **401/12153 明确识别与账号级暂停**：只有续期明确返回 `invalid_grant`、刷新令牌已吊销或 `externalRevocation` 时才把该账号标记为过期并停用路由；裸 401 或 12153（未含吊销措辞）只暂停该账号 5 分钟：路由冷却、控制请求快速失败、批量签到/刷新跳过，不把其他账号一起标过期，也不反复打上游。重新登录会清除暂停。国内账号暂停提示中会提醒确认 `X-Device-Token` 后重新登录。
  - **续期单飞与重登保护**：同一账号并发收到 401 `invalid_token` 时共享同一次续期，并各自在原账号重试一次；迟到的旧续期成功或失败都不会覆盖或误禁用新写入的登录凭据，也不会重复消耗轮换的刷新令牌。
  - **登录预热与错峰**：新登录账号进入 30 分钟预热窗口（跳过立即签到、首次会话心跳延后到预热结束），控制类请求最多 3 个并发；批量签到/刷新任务继续使用账号间的随机间隔。本插件沿用宿主网络，不管理代理出口，因此不提供“一 IP 一账号”的代理绑定；同轮/会话的账号粘滞仍由账号路由保持。
  - **可选的桌面端会话上报与心跳**：默认关闭；在插件存储写入 `session-heartbeat`（如 `{"enabled":true,"minInterval":30,"cnOnly":true}`）后，按账号指纹调用一次 `/v2/plugin/auth/sessions/report`，再按服务端返回的 `next_heartbeat_seconds`（限制在 10–3600 秒）发送 `/v2/plugin/auth/sessions/heartbeat`；`404`/`501` 退避 30 分钟，`401` 或 `12153` 自动停机并暂停该账号直至重新登录。

面板位于左侧栏的 **WorkBuddy**、会话右侧栏的 **Plugins → WorkBuddy**，或可用的原生概览；有账号、用量、签到、模型、设置、记录和实时页。下图只含本地合成演示数据：

| 账号 | 实时 |
| --- | --- |
| ![账号面板](.kettu/screenshots/accounts.png) | ![实时面板](.kettu/screenshots/live.png) |

## 本机转发和 LAN

在设置页复制实际客户端地址。自用优先使用回环地址。LAN 默认关闭；启用时，原生伴随程序可在选定的本机 LAN IPv4 上提供固定的 `/workbuddy` 路径。客户端 Base URL 形如 `http://<LAN-IP>:<port>/workbuddy/v1`，每次请求带 `Authorization: Bearer <access-key>`（也支持 `X-API-Key`）。只在可信局域网使用；HTTP 不提供传输加密，不要把监听暴露给互联网。更换访问密钥会使旧密钥失效。

同一监听提供以下接口（部分功能取决于版本、模型及账号授权）：

| 接口 | 用途 |
| --- | --- |
| `GET /v1/models`、`GET /health` | 模型目录及健康检查 |
| `POST /v1/chat/completions`、`POST /v1/responses` | OpenAI Chat 和 Responses 桥接 |
| `POST /v1/messages` | 国内版 Claude Messages；默认返回 JSON，仅 `stream: true` 返回 SSE |
| `GET /v1/media/models` | 媒体模型与服务目录 |
| `POST /v1/images/generations`、`POST /v1/images/edits` | 图片生成和编辑 |
| `POST /v1/videos`、`GET /v1/videos/{id}`、`POST /v1/videos/{id}/cancel` | 异步视频提交、查询和取消 |
| `POST /v1/audio/speech`、`POST /v1/audio/transcriptions`、`POST /v1/embeddings` | 语音合成、转写和嵌入 |
| `POST /mcp` | WorkBuddy 媒体工具，Kettu 内可自动注册为 MCP 扩展 |

Responses 支持完整的 function call / output 历史与文本、函数参数的 SSE 输出。调用方可原样回传同轮助手输出（包括函数调用后的文本），并提供每个 `call_id` 的结果后再开始新轮。转发器不执行函数，不支持内置工具或服务器端续接。`tool_choice` 可用 `auto`、`none`、`required`；指定某个函数会在发送前返回 400，不会改成 `auto`。

Messages 的 JSON 与 SSE 回复都以每个累计用量字段的最新值记账，不重复相加。未缓存输入、缓存创建和缓存读取计入本地输入用量，缓存读取另行列出；这不改变上游计费。

图片生成、编辑和视频按同一规则选版本后再查目录：无前缀时优先启用的国内账号，其次是启用的国际账号；可用 `workbuddy:` 或 `workbuddy-ai:` 固定版本。MCP 若显式提供 `site`，以它为准，即使模型带了不同前缀；语音合成、转写及嵌入的默认模型也不会回退到另一个版本。请求将图片 URL 转为 base64 时，读取失败或结果超出 1 MiB 编码预算会保留原 URL。

媒体请求可能消耗额度。视频提交账号暂时过期或读取账号失败时暂停查询，恢复后可继续查询同一任务。取消只停止本地追踪，不撤销已受理的上游任务或计费；本地取消状态保存后才确认成功。保存失败返回可重试的 `video_cancel_not_saved`，追踪不会停止。同一版本的相同视频请求若仍在提交或排队会共享结果；恢复记录无法保存时不发送请求，续期失败等明确未提交的请求可以恢复后重试。结果不明的记录不会被新任务挤掉；60 条记录均不可安全淘汰时，拒绝新提交。已受理但追踪记录保存失败会返回 `video_tracking_not_saved` 和本地任务 ID；若响应头已提前发送，错误仍在 JSON 正文中。请用该 ID 查询，不要重新提交。若持久化恢复前重载，追踪仍可能丢失，但防重记录会保留。视频回报的积分按首次观察到完成的北京时间日期记入本地用量，写回失败后可按任务 ID 重试而不重复入账；这不改变上游计费。

聊天请求使用 UTF-8 4 MiB 限制、25 秒响应头期限和两种响应模式。已收到 HTTP 200 不代表正文完整，调用方仍须检查流内或 JSON 错误。HTTP 语音合成的 `response_format` 与 MCP 的 `format` 都只支持 `wav`（默认）和 `pcm`（24 kHz）；HTTP 请求指定其他格式会在调用上游前返回 400。延迟响应在发送正文前声明类型：嵌入和默认转写返回 JSON，语音声明实际音频类型。转写指定 `response_format: text` 时，先等到识别结果再决定 HTTP 状态；20 秒内未完成则返回 JSON 格式的 504 错误，不发送迟到的结果。超时后不再启动上传；若上传尚未提交或插件仍在读取上游正文，则关闭相应的本地句柄。这不能撤销上游已受理的请求或产生的费用。快速媒体回复若连同 JSON 转义和响应头超过宿主约 1 MiB 的内联预算，也会保留原状态和响应头，改用分块发送。若响应头已发出，写入失败不能更改 HTTP 状态，但实时记录会标为失败且不计入本地成功用量，MCP 分块返回也遵循同一规则；调用方应检查正文是否完整。这不改变已发生的上游计费。LAN 代理遇到上游正文中断会中止下游连接，不会补写正常的流结束。

## 权限和隐私

- WorkBuddy 域名用于登录、目录、额度、签到与用户主动发起的转发。`network:*` 还用于宿主接受 VSCode 请求头中的下划线，以及经检查的上游媒体地址；它在宿主层允许公网请求，不是域名白名单。
- `network.listen` / `network.custom` 用于本机监听和已保存的回环供应商地址；`background` 用于登录轮询、续期、目录及额度刷新、每日签到、已提交视频查询和监听维护。
- `providers.register` / `extensions.register` 用于模型供应商和媒体 MCP；`tools` 提供 `accounts`、`checkin`、`status`。浏览器、通知和剪贴板分别用于由用户触发的登录、状态通知和复制。
- `native` 用于本机 LAN 地址、转发及读取用户明确选中的导入文件。访问令牌、API Key 与 LAN 访问密钥保留在本机插件存储；面板的授权复制操作除外，一般快照不返回完整凭据。实时记录只保存受限且脱敏的元数据，不保存对话正文、工具内容或原始上游响应。

## 开发与验证

`src/*.js` 按文件名顺序拼接为 Kettu 沙箱脚本；不要手改生成物。`native/` 为 Go 伴随程序及离线测试。`npm run preview` 启动只绑定回环的合成预览，`npm run screenshots` 用临时浏览器配置渲染截图。更多见 [维护说明](AGENTS.md) 和 [更新日志](CHANGELOG.md)。

本快照的测试使用合成夹具和本地回环服务，不对真实账号、真实 WorkBuddy 请求、真实 Kettu 安装或 Marketplace 发布作验证。

[MIT 许可](LICENSE) · [第三方许可和商标声明](THIRD_PARTY_NOTICES.md)
