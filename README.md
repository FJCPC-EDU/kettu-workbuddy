# CodeBuddy · kettu-workbuddy 0.5.20

在 Kettu 里通过本机官方 CodeBuddy CLI 使用国内个人账号。支持多账号并行、内联图片、函数调用、模型选择、实时记录和用量。社区插件，未获腾讯官方背书。

## 登录与升级

1. 在 Windows x64 上使用 Kettu 安装的官方 CodeBuddy CLI 2.192.0 和系统 Node.js。插件只启动 `%ProgramFiles%\nodejs\node.exe` 和 `%USERPROFILE%\.kettu\harnesses\codebuddy\2.192.0\node_modules\@tencent-ai\codebuddy-code` 的固定入口。无需桌面版。插件不会下载或搜索其他程序。
2. 打开左侧栏的 **CodeBuddy → 账号**。同一安装升级保留原账号 ID、设置、授权和历史用量。0.5.18 和 0.5.19 已关联的登录自动参与选路，每轮都会核验。手动停用仍然有效。旧网页授权过期、401 和 UA 设置不影响 CLI 登录。
3. 首次点 **登录 CodeBuddy** 可使用已登录的默认账号。尚未登录时，在官方页面授权一次。要使用旧账号，点其卡片上的登录按钮，选择与原账号匹配的国内个人账号。用 **添加更多账号** 继续添加。授权失败或取消后可以重试。面板无需 API Key 或第二次确认启用。
4. 首次安装在插件设置保存预填的回环地址。在模型供应商中为所用智能体启用 CodeBuddy。模型页可搜索、查找和勾选本机目录中的模型。图片、工具和推理能力以 CLI 目录与账号实际权限为准。目录可见不保证调用成功。

每个账号同时处理一轮，最多三个 CLI 进程。默认登录由官方 CLI 管理，其他登录使用插件私有目录中的随机标识，CLI 通过官方 `CODEBUDDY_AUTH_FILE_PATH` 参数选择登录。浏览器授权后由新进程再次核对完整 UID。插件不读取、复制或导出登录文件。停用路由可保留授权。确认移除账号时会取消该号本机请求，删除对应账号和插件为其创建的登录目录，保留默认 CLI 登录和历史账本。清理失败会停用该授权并允许重试。无法撤回已受理的请求和费用。

每轮传完整历史和稳定的 `conversation_id`。没有 ID 时使用首条用户消息的加盐摘要，相同开场可能被视作同一会话。已提交的同轮请求和完整交付的续问分别保留最近 512 个归属，30 分钟内可跨重启恢复。账号或授权版本冲突时需开新会话。手选、禁用、已知的近期余额低于 20 积分、模型额度窗口预留 5%、上游限流和上下文限制仍生效。失败不会换号重发。

| 账号 | 实时 |
| --- | --- |
| ![合成账号](.kettu/screenshots/accounts.png) | ![合成实时记录](.kettu/screenshots/live.png) |

## 本机接口

默认回环地址为 `127.0.0.1:57675`。请在 **设置** 复制实际地址，地址包含 Kettu 监听器的随机路径，请勿分享。新安装的监听器名为 `CodeBuddy models`。Kettu 按名称保存端口和随机路径，升级安装沿用旧监听器的内部名称，保留原有本机地址。原插件 ID 和供应商内部 ID `cn`、`ai` 保持兼容。已存在的国际供应商只保留不可用提示。原国内供应商使用 `/v1/cn`。通用地址保留 `workbuddy:` 模型前缀，也接受无前缀的国内模型 ID。无需额外身份头，旧的 `X-WorkBuddy-CLI-Only: 1` 不能选择账号。

本机客户端在监听地址后使用 `/workbuddy/v1` 或 `/u/v1` 时，仍须发送 `Authorization: Bearer <访问密钥>` 或 `X-API-Key`。兼容旧版 `/u/<密钥>/v1`，建议使用请求头以免地址泄漏。CLI 只接受已鉴权的本机回环来源。局域网默认关闭，即使启用旧局域网选项也不能调用 CLI 或读取模型列表。

| 接口 | 可用范围 |
| --- | --- |
| GET /health | 监听器状态和插件版本，不验证模型权限 |
| GET /v1/models | 真实 CLI 目录，列出支持的能力与上下文上限 |
| POST /v1/chat/completions | 完整 messages、tools、tool_choice、tool_calls 和 tool_call_id |
| POST /v1/responses | 文本或完整 input、instructions、function_call 和 function_call_output，保留 call_id |
| POST /v1/messages | system、文本、base64 图片、tool_use 和 tool_result，保留 tool_use_id |

三个聊天接口默认返回 JSON，显式 `stream: true` 启用 SSE。Chat 支持 `stream_options.include_usage`，正常结束带 `[DONE]`。Responses 以 `response.completed` 或 `response.incomplete` 结束，Messages 以 `message_stop` 结束。早期鉴权、权限或额度失败返回对应 HTTP 状态。等待响应头最多 25 秒，已提交的慢请求可先返回 200，之后复用同一次读取。请检查正文或流内错误。截断、发送失败或取消不补成功终态，不计本地成功用量。

- 内联图片接受 PNG、JPEG、GIF、WebP。Chat 使用 data URL 的 `image_url`，Responses 使用 `input_image`，Messages 使用 base64 `image.source`。拒绝远程 URL 和本地文件。图片详情级别仅做格式校验，CLI 接收原图。
- 支持调用方提供的函数及 JSON 对象参数。Chat 和 Responses 支持 auto、none、required、指定函数及 `parallel_tool_calls: false`。Messages 对应 auto、none、any、tool 和 disable_parallel_tool_use。指定函数时只向 CLI 提供该函数。调用方核对权限、执行工具，并将原助手输出和每个调用 ID 对应的结果一起回传。允许乱序回传多个结果。缺失、重复或不匹配的 ID 会被拒绝。
- Chat 支持 max_tokens 或 max_completion_tokens、reasoning_effort 或 reasoning.effort。Responses 支持 max_output_tokens 和 reasoning.effort，Messages 支持 max_tokens。输出上限为 1–100000 的整数。只支持单个文本回答或函数调用。请省略 temperature、top_p、停止序列、内置工具、结构化输出及服务端续接 ID。不支持的参数会返回 400，插件和供应商不注入采样默认值。
- 每轮最多 4096 条消息，请求和回复分别受 4 MiB UTF-8 限制，归一化历史及图片同样受限。官方 CLI 的 stream-json 每轮启动独立进程，以转义 JSON 携带角色、文本和工具历史，图片单独作为 SDK 图像块传入。无法提供原生多角色 API 的权限分层。进程上限 3 分钟。

## 用量和权限

在 **实时** 查看请求归属、耗时、状态与最终结果，在 **用量** 查看按北京时间汇总的本地账本。清空实时记录不清空用量。CLI 未报告消耗时不能据此推断免费。会话侧栏另有实时用量，可选「固定到输入框下方」或「Pin under composer」。原 `statusbar.item` 的 `credits-summary` 显示启用账号数和今日已用积分。

插件不再使用旧网页登录、API Key、设备证明、UA、扫描与导入导出、积分和余额查询、签到奖励、会话保活或专属媒体服务。旧媒体、视频、音频、嵌入和媒体 MCP 接口在鉴权后返回 410。已提交视频不会再被轮询或补账。存量账号、登录、任务记录、历史数据和旧配置留在原处。国际、企业和 API Key 账号仅保留历史。

- `network.listen`、`network.custom` 和 `providers.register` 用于本机接入。`background` 维护监听器、模型目录和用量写入，目录按登录缓存一小时。`system.clipboard` 仅用于主动复制。`tools` 提供只读的 accounts、status。
- `native` 允许 Windows 原生伴随程序以当前用户权限运行。它只启动固定官方 CLI 入口。CLI 负责向服务商发送请求、登录验证、设备信息和续期。每轮使用空目录并关闭用户与项目设置、内置工具、插件、钩子和会话持久化。桥接只在核验后注册进程内函数清单。插件不会执行调用方工具或下载图片。日志、通知和快照不保存对话、工具正文或凭据。

参考 [CodeBuddy Agent SDK](https://www.codebuddy.cn/docs/cli/sdk-typescript)、[CLI 命令说明](https://www.codebuddy.cn/docs/cli/cli-reference) 和 [Kettu 插件 API](https://www.kettu.sh/docs/plugins/llms-full.txt)。

## 从源码构建

使用 Node.js 22+、Go 1.22+ 和支持原生伴随程序的 Kettu。项目没有第三方 npm 依赖。PowerShell 可使用 npm.cmd。

```sh
npm run build:native
npm run build
npm test
npm run validate
cd native
go test -count=1 ./...
go vet ./...
gofmt -l .
```

`sh.kettu/main.js` 由 `src/*.js` 按文件名拼接，和 `sh.kettu/bin/` 一样属于本地生成物。`npm run preview` 启动回环合成预览，`npm run screenshots` 用临时浏览器配置生成展示图。测试使用假宿主、合成账号、回环服务及合成 CLI 管道。真实登录或调用可能消耗额度，需另行验收。

[维护说明](AGENTS.md) · [更新日志](CHANGELOG.md) · [MIT 许可](LICENSE) · [第三方许可和商标声明](THIRD_PARTY_NOTICES.md)
