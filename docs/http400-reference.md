# HTTP 400 专项对照与验收边界

本文保留 2027-01-02（北京时间）的 0.5.30 实测和当时的五仓固定快照。后续以 Hub 为主、另四仓交叉对照，版本增量与协议适用条件见 [Hub 执行路径核对](hub-runtime-audit.md)。原 Codex 请求仍未通过验收。

## 五仓源码与采用范围

| 固定快照与许可证 | 与本问题相关的实际实现 | 本项目的判断 |
| --- | --- | --- |
| [Hub v2.9.7 / 680b703](https://github.com/niyouqianma/workbuddy2api-hub/tree/680b7031442a3c7b1e5cca764486390d1fd4bf1a)，MIT，Copyright 2026 | [wb_classic_prompt.py](https://github.com/niyouqianma/workbuddy2api-hub/blob/680b7031442a3c7b1e5cca764486390d1fd4bf1a/backend/wb_classic_prompt.py)、[wb_classic_tools.py](https://github.com/niyouqianma/workbuddy2api-hub/blob/680b7031442a3c7b1e5cca764486390d1fd4bf1a/backend/wb_classic_tools.py)、[wb_classic_response_input.py](https://github.com/niyouqianma/workbuddy2api-hub/blob/680b7031442a3c7b1e5cca764486390d1fd4bf1a/backend/wb_classic_response_input.py)、[wb_rescue.py](https://github.com/niyouqianma/workbuddy2api-hub/blob/680b7031442a3c7b1e5cca764486390d1fd4bf1a/backend/wb_rescue.py) | developer→system、首条系统消息、图片/工具历史与 schema 规范化已有。对象 tool_choice 对应的是 11101，不能解释本次 11128。其渠道拒绝后的系统消息迁移、删除、工具描述精简与重试不适用，不移植。 |
| [CangShui / 5aaa4d2](https://github.com/CangShui/workbuddy-gateway/tree/5aaa4d2b5979009a4510d1e3a889d867f5f08e87)，2027-01-01；根目录未见明确源码许可证 | [main.go](https://github.com/CangShui/workbuddy-gateway/blob/5aaa4d2b5979009a4510d1e3a889d867f5f08e87/main.go)、[responses.go](https://github.com/CangShui/workbuddy-gateway/blob/5aaa4d2b5979009a4510d1e3a889d867f5f08e87/responses.go)、[sanitizeprefix_test.go](https://github.com/CangShui/workbuddy-gateway/blob/5aaa4d2b5979009a4510d1e3a889d867f5f08e87/sanitizeprefix_test.go)、[messages.go](https://github.com/CangShui/workbuddy-gateway/blob/5aaa4d2b5979009a4510d1e3a889d867f5f08e87/messages.go) | /v2/chat/completions、Responses 工具调用/结果与消息转换可用于协议比对；现有插件已覆盖对应主路径。它把客户端名称替换成 WorkBuddy，不适用。仅核对设计与证据，不复制无明确许可源码。 |
| [Panel / 2a12af1](https://github.com/misakano7545/workbuddy2api-panel/tree/2a12af1aa147707a18e68c68a4b0d804cb07f50b)，2027-01-01；MIT，Sliverkiss、linguo2625469、misakano7545 | [client.go](https://github.com/misakano7545/workbuddy2api-panel/blob/2a12af1aa147707a18e68c68a4b0d804cb07f50b/internal/upstream/client.go)、[headers.go](https://github.com/misakano7545/workbuddy2api-panel/blob/2a12af1aa147707a18e68c68a4b0d804cb07f50b/internal/upstream/headers.go)、[sanitize_test.go](https://github.com/misakano7545/workbuddy2api-panel/blob/2a12af1aa147707a18e68c68a4b0d804cb07f50b/internal/upstream/sanitize_test.go)、[sanitize_tools_test.go](https://github.com/misakano7545/workbuddy2api-panel/blob/2a12af1aa147707a18e68c68a4b0d804cb07f50b/internal/upstream/sanitize_tools_test.go) | 区分目录、聊天和业务请求头；账号域/企业归属在插件中已有。身份、工具描述及错误码文本改写不采用。其工具描述测试明确未证明这些描述会触发渠道拒绝，不能据此认定 378/386 工具就是根因。 |
| [WorkBuddy Plus / 0b2479d](https://github.com/sabercomo/magpie-workbuddy-plus/tree/0b2479d176f153906fe51b4a22cf61550e132a6d)，2027-01-01；MIT，Copyright 2026 | [client.mjs](https://github.com/sabercomo/magpie-workbuddy-plus/blob/0b2479d176f153906fe51b4a22cf61550e132a6d/client.mjs) 的 request、headers 与 isRestricted | 它是请求/账号维护实现，并未给出原 Codex Responses 大工具请求成功证据。其 11-128 限制分类和桌面/CLI 版本头与本插件的请求隔离、诚实标识不同；不据此屏蔽整个账号或切换身份。 |
| [社区 WorkBuddy 0.2.104 / 3767b9d](https://github.com/magpie-community/plugins/tree/3767b9d87cb58cb4f749078e5b77a3270f7579ff/packages/workbuddy)，仓库最新提交 2027-01-02；MIT，magpie-community contributors | [index.mjs](https://github.com/magpie-community/plugins/blob/3767b9d87cb58cb4f749078e5b77a3270f7579ff/packages/workbuddy/index.mjs) 的 withSystem、FLAGGED、systemAsUser、normalizeToolChoice、fitTools、chatHeaders；[systemasuser.test.mjs](https://github.com/magpie-community/plugins/blob/3767b9d87cb58cb4f749078e5b77a3270f7579ff/packages/workbuddy/systemasuser.test.mjs)、[unflag.test.mjs](https://github.com/magpie-community/plugins/blob/3767b9d87cb58cb4f749078e5b77a3270f7579ff/packages/workbuddy/unflag.test.mjs) | 系统首条、developer 规范化、内容块、schema 与工具名称映射已有。本次重点线索是 Codex 开场的精确文本检查。其插入标点、替换特征文本、系统改 user、失败后重试均不适用。模型目录能力不等于该渠道获得授权。 |

本次没有移植第三方实现，也没有新增网络权限、客户端身份头、设备证明、路由回退或上游发送逻辑。国内端点仍是 `/v2/chat/completions`，使用现有浏览器授权、该账号域与企业归属，并标明插件自身版本。五仓的客户端版本或设备令牌来源不能作为本插件拥有该身份/权限的证据。

## 原问题与本机对照

原记录：0.5.30，CN-2 / deepseek-v4-flash；Codex `/responses` 经 Kettu 转成插件 `/v1/cn/chat/completions`，再提交上游 `/v2/chat/completions`。北京时间 10:48:39 的 14 消息/386 工具、10:49:07 的 4 消息/378 工具，均在上游响应头阶段 400/11128。developer 已转换为 system。此前无工具与一个 noop 工具的 200 不能验收原场景。

北京时间 11:53:23、11:53:25，在当前真实 Kettu 插件监听器进行了两次授权的合成诊断，均由 CN-2 处理，模型、4 条消息、378 个声明、顺序、schema、用户消息、输出预算及推理配置相同，仅首条系统消息不同。普通诊断先发送，随后是保留公开 Codex 开场的独立诊断；没有重放被拒请求。

| 系统消息 | HTTP / 业务码 | 真实插件最终记录 |
| --- | --- | --- |
| 明确标注通过 Kettu WorkBuddy 提交的合成诊断 | 200 / 无错误，完整 `[DONE]` | done / complete；4 消息、378 工具 |
| 公开 Codex CLI 开场，保留原样 | 400 / 11128 | failed / open；4 消息、378 工具 |

工具集由本机已接受的 MCP 声明及三个合成声明组成，保留复杂对象、数组和联合 schema；只在内存中组装，不输出声明正文或账号凭据。两次集合逐字相同，足以控制该对照中的工具变量。它不是历史 378/386 工具的逐字快照，不能据此宣称原会话等价验收成功。消息为合成文本，没有发送私密历史或执行模型返回函数。

这组证据证明公开 Codex 开场本身足以触发当前上游拒绝，不能证明原会话没有其他触发项，也不能把所有 11128 都归为同一原因。工具数量不是这组对照的决定因素；目录列出的工具/图片能力没有给出渠道检查豁免。

原 Codex 场景仍未解决。保持真实身份、完整工具和历史的条件下，本轮未找到五仓提供的可采用兼容修正。需由上游明确允许该调用渠道，或提供不依赖身份改写的受支持协议契约；不能把官方桌面/CLI 的身份头借给本插件。原宿主 `/responses` 的历史本机入口单独探测要求鉴权（401），未向其猜测凭据，也未将直连插件诊断冒充完整 Codex 宿主成功。

## 回归与部署边界

离线用合成数据锁定 4/378、14/386 两种消息和工具规模，在 Chat 与 Responses 入口核对系统身份、全部工具、历史调用 ID、结果和图片得到保留，拒绝不重放、不换号且保存失败终态。该回归防止误搬参考仓的身份改写；不会将假上游响应当作真实修复验收。

注册源路径修复与 400 分开验收：先核对迁移后来源与已加载 manifest、main.js、原生程序的哈希，备份必要的短期回滚资料后使用宿主安装/重载流程；不从旧来源目录中的旧源码重建，不覆盖其未提交内容。没有运行协议修复时不为 HTTP400 另造修复版本或宣称成功。
