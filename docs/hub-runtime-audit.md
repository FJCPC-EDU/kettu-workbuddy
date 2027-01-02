# Hub 执行路径与 WorkBuddy 0.5.32 聊天兼容性

2027-01-02 核对。**原 Codex 多工具请求的 HTTP 400 / 11128 仍未通过实测。** 本版解决了指定函数和 DeepSeek 历史字段两处独立的协议差异。[原始对照记录](http400-reference.md)保留了当时的模型、请求规模和终态。

## 原链路与适用条件

`src/60-provider.js` 的 `wbSyncProviders` 把国内供应商注册为 `chat`。Codex 发出 `/responses` 后，[Kettu 协议桥 0.1.2](https://github.com/KettuAI/Kettu/blob/e7581846de48f4ff2115d0a0b046841d55588bbf/native/bridge/server.go#L249-L272) 先用 [CLIProxyAPI v8.1.32](https://github.com/router-for-me/CLIProxyAPI/blob/bdfbde680ea9ab11d8d8565cf4dc451234caea05/internal/translator/openai/openai/responses/openai_openai-responses_request.go#L528-L555) 转换。原请求进入插件 `/v1/cn/chat/completions`。只有直接访问插件的 Responses 接口才走 `src/36-responses.js` 的 `wbResponsesToChat`。两路在 `wbForwardChat` 汇合。

| 现象 | 触发条件与证据 | 判断 |
| --- | --- | --- |
| 400 / 11128 | 原 CN-2、`deepseek-v4-flash` 的 14 消息/386 工具、4 消息/378 工具均在响应头阶段失败。同账号同模型且工具集固定的两次合成对照只改变首条 system，普通诊断完整结束，公开 Codex 开场被拒。 | 该开场足以触发这组拒绝。不能推断全部 11128 的成因或官方授权政策。没有发现保留原身份、指令和工具的其他受支持路径，未重复探测。 |
| 参数解析 11101 | Hub 的 `_test_tool_choice_none.py` 和 `normalize_tool_choice` 指出 WorkBuddy 接受字符串。Kettu 桥在点名函数时会发 Chat 对象，`auto` 仍为字符串。 | 原合成对照未传 `tool_choice`。原两次请求的完整字段未留存，不能反推点名工具。 |
| 历史一致性 11155 | Hub 的 `_test_reasoning_backfill.py` 覆盖 DeepSeek 思考开启或已有历史推理的情况。协议桥可以在交换工具结果时传入 `reasoning_content`。 | 原合成对照只有 system、developer 和两条 user，无 assistant 历史，补齐逻辑不会触发。11101 与 11155 均来自参考实现，未在原失败记录中观察到。 |

## Hub 默认路径与可选分支

Hub 默认分支 `main` 和最新标签 [v2.9.8](https://github.com/niyouqianma/workbuddy2api-hub/tree/117e50f10bae5a0fc027c4a8312ca3015e1f3778) 均指向 `117e50f`，MIT，Copyright (c) 2026。复用 [v2.9.7 / 680b703](https://github.com/niyouqianma/workbuddy2api-hub/tree/680b7031442a3c7b1e5cca764486390d1fd4bf1a)，逐文件核对 [dc41ec8](https://github.com/niyouqianma/workbuddy2api-hub/commit/dc41ec887bf155f58c30079b247e14c520bb26ab) 与 [117e50f](https://github.com/niyouqianma/workbuddy2api-hub/commit/117e50f10bae5a0fc027c4a8312ca3015e1f3778) 两次增量。

- `wb_gateway_supervisor.resolve_engine` 按命令行、环境变量、设置决定，缺省为 Python。`resolve_native_routes` 和 `wb_gateway_manager.mode` 另判 Go 路由。显式启动 Go 可默认启用全部路由，旧配置空清单仍走 Python。Go 侧核对 `deep_protocol.go` 的 `deepProtocolPolicy`、`protocolTools`、`protocolHistory`，以及 `diskIdentity` 和 `prepareDeepWire`。
- `wb_settings.default_login_products` 和 `wb_identity.normalize_product` 缺省为 `workbuddy`。`desktop_chat_compat`、`inference_direct`、`auto_switch_product` 均非默认。直连开关控制拨号，不能说明调用契约改变。
- 新版 `legacy_279` 是可选的国内桌面及 CLI 身份配置。`device_token_strict` 为可选的本地 503 保护（[#306](https://github.com/niyouqianma/workbuddy2api-hub/issues/306)）。账号校验、价格字段和慢速模式分散会话也未新增本场景的聊天端点。近期 [#298](https://github.com/niyouqianma/workbuddy2api-hub/issues/298) 是 Go 对 Hermes 的 `token_count` 校验，插件 0.5.31 已覆盖。[#301](https://github.com/niyouqianma/workbuddy2api-hub/issues/301) 涉及登录吊销，不能用于解释此处的 400。

| 阶段 | Hub 的实际调用与数据 | 插件对应位置与取舍 |
| --- | --- | --- |
| 入口 | `wb_http_dispatch.py` → `wb_classic_chat._dispatch_chat_post`。Chat 调 `build_upstream_body`，Responses 经 `_handle_responses` → `responses_to_chat` 再组装。`wb_realm_fallback.open_cross_upstream` 进入 `wb_classic_upstream._open_upstream`。 | `src/35-forward.js` 的 `wbForwardRequest` → `wbChatRequest` → `wbForwardChat` → `wbForwardChatAttempt`。`src/37-relay.js` 的原生 Messages 独走 `/v1/messages`，其他国内 Messages 经 `wbMessagesToChat`。 |
| 地址、账号与请求头 | `Account.chat_base_url` → `wb_identity.endpoint_for` 加 `wb_classic_media.CHAT_PATH`。国内桌面与 CLI 缺省均为 `https://copilot.tencent.com/v2/chat/completions`。`www.workbuddy.cn` 见 VSCode 分支或显式 `WB_CN_CHAT_UPSTREAM` 覆盖。`Account.headers`、`build_identity_headers` 依产品构造域和身份、会话头及企业字段。CLI 等分支另有 gzip、缓存提示，桌面兼容模式可注入会话字段。 | `src/00-core.js` 的 `WB_SITES` 使用相同国内地址。`src/20-auth.js` 的 `wbEnsureFresh`、`wbDomainOf`、`wbSignedHeaders` 配合 `src/33-identity.js` 的 `wbModelHeaders` 使用浏览器授权域和企业归属。`wbChatIds`、`wbForwardChatHeaders` 已发会话、轮次、消息 ID。只带插件版本和本次授权实际提供的有效设备证明，不借用产品身份或注入客户端私有元数据。 |
| 指令与角色 | [`build_upstream_body`](https://github.com/niyouqianma/workbuddy2api-hub/blob/117e50f10bae5a0fc027c4a8312ca3015e1f3778/backend/wb_classic_prompt.py#L424-L536) 先 `normalize_roles`、`apply_prompt_mode`。默认 `passthrough`，`custom` 和 `append` 另选。`wb_workers.prepare` 仍调用 `sanitize_messages`，缺少首条 system 时补入默认提示。`WB_PRESERVE_REQUEST_CONTRACT` 只影响部分字段。 | `wbSystemOn` 已将 developer 转 system、保留原有指令顺序和正文，缺少首条 system 时才补默认指令。`wbResponsesToChat` 将 instructions 放在首位。跳过身份文本改写、系统角色降级和拒绝后的 `wb_rescue.apply_rescue_stage`。 |
| 工具与返回 | [`normalize_tool_choice`](https://github.com/niyouqianma/workbuddy2api-hub/blob/117e50f10bae5a0fc027c4a8312ca3015e1f3778/backend/wb_classic_tools.py#L112-L152) 将点名对象转成函数名。`normalize_tools` 规范化声明，可能过滤无效名称。`inline_tool_schemas` 处理引用。`wb_workers.prepare` 合并相邻调用、整理结果、清理孤立调用。 | `wbChatContent` 核验声明、参数和调用 ID，拒绝缺失或冲突的结果。`wbFitTools` 沿用可逆别名和 schema 适配。0.5.32 只在序列化时发送映射后的函数名，保留全部声明和历史，处理名称与 `auto/none/required` 冲突。`wbReplyTools` 仍按原选择检查返回。 |
| DeepSeek 续轮 | [`backfill_reasoning_content`](https://github.com/niyouqianma/workbuddy2api-hub/blob/117e50f10bae5a0fc027c4a8312ca3015e1f3778/backend/wb_classic_content.py#L1153-L1205) 和 Go `protocolHistory` 保留助手的两个推理字段，按思考配置及历史决定补齐。 | 原 `wbAsReasoning` 删除 `reasoning_content`，两个字段同时有值时可能丢失其中之一。现在按最终模型与有效档位处理。已有值分别保留，缺项从另一字段补齐，两者均无时用空字符串和单个空格作协议占位。明确关闭且无痕迹则不补。`wbWithDefaultEffort` 尊重关闭选项。转换后超过 4 MiB 时在提交前返回 413。 |
| Responses、图片与流 | `_responses_input_to_messages` 合并助手内容和调用，结果按 `call_id` 对应，`responses_to_chat` 提取推理档位。Hub 还处理命名空间、额外工具和可选本地执行。`wb_image_format.normalize_payload` 依策略处理图片。回程见 `_chat_stream_response` 和 `stream_responses_events`。 | 直连 `wbResponsesToChat` 保留助手及调用项附带的 `reasoning_content`，提取 `reasoning.effort`。`wbInlineImage`、`wbNormalizeParts` 校验并保留内联图片。`wbForwardSse`、`wbCompleteToolCalls` 核对参数、结束原因与 `[DONE]`，`wbResponsesOutput` 输出 Responses 事件。工具由调用端执行，不增加外部转图、服务端执行或失败重放。 |

## 其余四仓交叉对照

四仓默认分支均为 `main`。标签与默认分支提交分开核对，表内代码以提交为准。

| 仓库、提交、最新标签与许可 | 相关实现与取舍 |
| --- | --- |
| [Gateway 5aaa4d2](https://github.com/CangShui/workbuddy-gateway/tree/5aaa4d2b5979009a4510d1e3a889d867f5f08e87) · v1.14.51 · 根目录未见明确源码许可 | `outboundcompat.go` 的 `prepareUpstreamChatRequest` 调 `repairReasoningHistory`。`responses.go` 的 `convertResponsesToolChoiceWithMap` 用 `required` 并裁剪工具。仅作行为对照，不裁剪、不复制源码。 |
| [Panel 2a12af1](https://github.com/misakano7545/workbuddy2api-panel/tree/2a12af1aa147707a18e68c68a4b0d804cb07f50b) · v2026.12.28.2309 · MIT | `internal/upstream/payload.go` 的 `normalizeToolChoice` 与 `thinking.go` 的 `backfillReasoningContent` 印证点名字符串与双字段。`client.go` 的国内路径仍为 `/v2/chat/completions`。不采用删除声明的 `none` 处理。 |
| [WorkBuddy Plus 0b2479d](https://github.com/sabercomo/magpie-workbuddy-plus/tree/0b2479d176f153906fe51b4a22cf61550e132a6d) · v0.8.64 · MIT | `client.mjs` 的 `request`、`headers`、`isRestricted` 涉及授权和限制分类，没有该 Codex 请求的替代转换路径。插件仍按本次请求隔离 11128。 |
| [社区 WorkBuddy 0.2.105](https://github.com/magpie-community/plugins/tree/01937e82c5508516a252ece6056ec474a0f6c683/packages/workbuddy) · 仓库 f165732，包提交 01937e8 · 未列出 tag · MIT | 在原 0.2.104 快照上核对 `index.mjs` 的新增 `heldConversation` 逻辑，处理连续吊销。`prepared` 仍在 `fitTools` 后调用 `toolChoiceOn`，`asReasoning` 删除一侧推理字段。采用名称映射顺序，DeepSeek 历史遵循 Hub。 |

## 验收范围

`test/hub-protocol.test.mjs` 保留 4/378 与 14/386 的拒绝回归。新增合成用例核对指定函数、错选拒绝、历史双字段、两次工具调用、逆序结果、内联图片和流式终态。`test/forward-lifecycle.test.mjs` 覆盖历史展开后的大小限制。

另用本机 Kettu 协议桥 0.1.2 的独立进程连接假宿主，输入合成 `/responses` 请求，比较 0.5.31 与候选脚本。4/378 用自动选择，14/386 用指定函数。两种规模均完成两次调用、两份合成结果及续轮 `response.completed`。旧脚本丢失桥传入的历史字段，新版保留。两组模拟 400/11128 均只提交一次，最终记录为失败。没有真实账号请求、真实工具执行或原会话内容。

真实验收仍缺保持原身份与授权且能通过首轮的调用契约。找到新证据后，仍须在原账号、模型、宿主入口和等价工具规模下确认多工具调用、结果续轮、流式终态与最终用量记录。
