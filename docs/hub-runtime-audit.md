# Hub 执行路径与 WorkBuddy 0.5.33 聊天兼容性

2027-01-02 核对。0.5.32 已处理指定函数、DeepSeek 思考设置和历史字段、空文本块及客户端提示。该版在 Kettu 协议桥连接已部署插件的合成实测中，原模型的 4 条消息和 378 个工具仍返回 HTTP 400 / 11128。0.5.33 依据下列 26 组隔离对照，补上首次发送前的固定开场转换。参见[原始对照记录](http400-reference.md)。

## 0.5.33 的转换范围

`4bfc9ee` 将保留客户端身份写入维护指南，沿用了要求原样发送开场的测试。`25bcdb9` 又将这项断言用于重复指令。当时把请求授权与固定的开场措辞放在一起判断，排除了已观察到的 Hub 默认转换。这是旧版的实现取舍，没有用户要求或上游协议证据表明固定首句必须逐字保留。

Hub v2.9.8 的 `build_upstream_body` 依次调用 `normalize_roles`、`apply_prompt_mode` 和 `wb_workers.transform`。`prepare` 首先进入 `sanitize_messages`，字符串及 text 块经 `sanitize_content`、`sanitize_message_text` 到 `sanitize_text`，随后才补推理历史和缺省系统消息。[随仓首句测试](https://github.com/niyouqianma/workbuddy2api-hub/blob/117e50f10bae5a0fc027c4a8312ca3015e1f3778/tests/_test_sanitize_fingerprint.py#L408-L444)覆盖两种拼写、已有中性开场和幂等。已复核 `680b703` 至 `117e50f` 的两次提交，相关提示、worker、内容和测试文件未变。四个用例在隔离环境通过。

- 国内 `wbForwardChatAttempt` 在出站副本上调用 `wbSystemOn`，随后执行 `wbNormalizeCodexIntro`。只检查开头连续的 system 消息，包括已转换的 developer。每条只看字符串或首个非空文本块的开头。
- 只接受完整的 `You are a coding agent running in the Codex CLI, a terminal-based coding assistant.` 及 `CLI tool,` 变体。统一为 `You are a helpful AI assistant.`，已有中性首句或连续重复的同一固定开场只保留一份。不同消息和内容块保持分开，后续产品说明、安全要求及其他文字保留。
- [Panel 的 `TestCodexIntroVariantsNeutralized`](https://github.com/misakano7545/workbuddy2api-panel/blob/2a12af1aa147707a18e68c68a4b0d804cb07f50b/internal/upstream/sanitize_test.go#L160-L204)也保留后两句。Hub 的正则可以匹配到下一个句号，且可处理历史和工具描述。插件缩小到上述两句，避免改变自定义指令、示例、历史或工具数据。没有移植 Gateway 的产品名替换或社区插件的跨消息改写。Plus 没有对应组包函数。
- 国际版和原生 Messages 不走此转换。插件授权、请求头、账号选择与设备证明逻辑均未改动。收到明确拒绝即结束，不尝试第二种文案或另一个账号。

## 原链路与适用条件

`src/60-provider.js` 的 `wbSyncProviders` 把国内供应商注册为 `chat`。上轮本机协议桥验证已确认，Codex 发出的 `/responses` 先由宿主转换，原请求进入插件 `/v1/cn/chat/completions`。只有直接访问插件的 Responses 接口才走 `src/36-responses.js` 的 `wbResponsesToChat`。两路在 `wbForwardChat` 汇合。

| 现象 | 触发条件与证据 | 判断 |
| --- | --- | --- |
| 400 / 11128 | 原 CN-2、`deepseek-v4-flash` 的 14 消息/386 工具、4 消息/378 工具均在响应头阶段失败。同账号同模型且工具集固定的两次合成对照只改变首条 system，普通诊断完整结束，公开 Codex 开场被拒。 | 该开场足以触发这组拒绝。不能推断全部 11128 的成因或官方授权政策。 |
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
| 指令与角色 | [`build_upstream_body`](https://github.com/niyouqianma/workbuddy2api-hub/blob/117e50f10bae5a0fc027c4a8312ca3015e1f3778/backend/wb_classic_prompt.py#L424-L536) 先 `normalize_roles`、`apply_prompt_mode`。默认 `passthrough`，`custom` 和 `append` 另选。`wb_workers.prepare` 仍调用 `sanitize_messages`，缺少首条 system 时补入默认提示。`WB_PRESERVE_REQUEST_CONTRACT` 只影响部分字段。 | `wbSystemOn` 将 developer 转 system、保留原有指令顺序，缺少首条 system 时才补默认指令。`wbResponsesToChat` 将 instructions 放在首位。国内 Chat 按上文处理固定开场，不降级系统角色或执行拒绝后的 `wb_rescue.apply_rescue_stage`。 |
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

## 0.5.32 首轮组包的隔离对照

复用上表固定快照及随仓测试。用两次提交的增量还原 Hub v2.9.8 的 Python 后端，核对 Git 文件哈希。所有执行进程都只接收合成输入，没有真实登录、外部网络、磁盘写入或模型调用。Hub 在临时空配置下运行 Python `Handler.do_POST`，用合成账号池和 `X-Realm: cn` 固定国内场景。空配置的全局站点是 `intl`，新账号产品默认为 `workbuddy`。在 `wb_go_outbound.urlopen` 取得编码完毕的请求即停止。插件分别用 `4bfc9ee` 和修正后的脚本，在假宿主 `network.open` 取得请求并返回模拟 400/11128，逐次核对只提交一次和失败终态。

同一批 UTF-8 Chat 输入分别为 4 消息/378 工具、14 消息/386 工具。短样本包含 system、developer 和两条 user。长样本另含助手历史、两条函数调用、逆序结果及内联图。基础参数是 `deepseek-v4-flash`、流式、`max_tokens=512`、`reasoning_effort=high`。每种规模各 13 组，覆盖普通与公开 Codex 开场、两种重复开场、数组与字符串形式、两种客户端提示、两种空文本、关闭思考、缺省档位及复合 schema。工具只用合成声明，无历史私密内容。

| 比较项 | 观察与处理 |
| --- | --- |
| 地址及最终编码 | Hub 国内默认分支与插件均向 `copilot.tencent.com/v2/chat/completions` 组装普通 JSON，流式开启并请求用量。Hub 的桌面兼容开关、提示缓存键开关均关闭。 |
| 指令与角色 | 两边都将 developer 转成 system，保留消息顺序。修正后两种规模的普通开场样本中，整组消息与 Hub 相等。换成公开 Codex 开场，只剩第 1 条消息正文有差异。重复该开场时，差异出现在第 1、2 条。重复普通指令时，两份原文都保留。 |
| 默认与可选 | Hub 处于 `passthrough` 时仍执行 `wb_workers.prepare` 中的 `sanitize_messages`。跟踪函数返回值确认，公开开场在这里已发生改写，未进入拒绝后的补救逻辑。另开 `WB_PRESERVE_REQUEST_CONTRACT` 重跑全部 26 组，消息与默认分支逐组相同。0.5.32 当时保留所有开场及其原有权限。 |
| 工具与上下文 | 两种规模均核对名称、顺序、调用 ID、参数、结果及图片。Hub 和插件保留了全部声明，基础样本的工具对象逐项相等。Gateway、Panel 和社区插件也保留了这些样本的调用、结果和图片。 |
| 同一批次的修正 | `4bfc9ee` 在高档位下缺少 `thinking.type`，透传了客户端的顶层 `store`、`prompt_cache_retention`，且会发出空 text 段。对照 Hub 的 `_test_reasoning_backfill.py`、`_test_payload_compat_additions.py`、`_test_upstream_repairs.py` 和 Panel 的对应测试，按已有有效档位补开关，省略两个提示，给实际数组里的空文本段补单个空格。空段与 11151 有关，没有证据将其归入 11128。 |
| 仍有的差异 | Hub 还补入缓存保留时长、推理摘要和客户端私有元数据。插件不改变保留期限、不额外请求摘要、不伪造元数据。没有有效用户档位或目录默认值时不强制 high。本地 `conversation_id` 仍只用于会话归属。工具返回的 JSON 字符串按用户原文保留。 |

交叉验证中，Gateway 和 Panel 的 Go 组包函数运行于无网络、无预开目录的 WASI 环境。Gateway 按随仓初始配置调用 `prepareUpstreamChatRequest` 和 `encodeModelRequest`，合并前导纯文本系统消息，数量变成 3 和 13。Panel 用服务端默认配置执行 `Client.prepareBody` 与压缩函数，国内默认主机为 `www.workbuddy.cn`。社区插件经 `WorkBuddyAuthPlugin` 的 loader 到模拟 fetch。三者都压缩了这批请求，也都改变了公开开场。域名、压缩或合并消息的差异不能证明原场景获准使用，插件没有切换这些路径。Plus 只核对 `WorkBuddyClient.request` 的通用序列化和 `isRestricted`，它没有等价的 Chat 转换器。

另将两种规模转成 Responses 直连输入验证。Hub 与插件都转回 Chat 并保留工具数。Hub 用换行连接多个纯文本片段，插件沿用直接拼接。该差异不经过原宿主的 Chat 入口，未用于解释或处理 11128。

## 验收范围

`test/hub-protocol.test.mjs` 用 4/378 与 14/386 验证 Chat 和直连 Responses 的出站开场、两个工具调用、逆序结果、内联图片、用量与流式终态。另测拒绝不重试、引用、近似首句、工具参数、重复转换及国际版与原生 Messages 隔离。`test/forward-lifecycle.test.mjs` 覆盖历史展开后的大小限制。

另用本机 Kettu 协议桥 0.1.2 的独立进程连接假宿主，输入合成 `/responses` 请求，比较 0.5.31 与候选脚本。4/378 用自动选择，14/386 用指定函数。两种规模均完成两次调用、两份合成结果及续轮 `response.completed`。旧脚本丢失桥传入的历史字段，新版保留。两组模拟 400/11128 均只提交一次，最终记录为失败。没有真实账号请求、真实工具执行或原会话内容。

真实合成验收须在原账号、模型和等价工具规模下分别核对首轮多工具调用、合成结果续轮、流式终态及最终用量。记录协议桥是否连接已加载的插件，并单列有无完整 Codex 会话。离线通过不代表上游实测通过。
