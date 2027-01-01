# 0.5.31 五仓库调研与升级说明

调研日期：2027-01-02（北京时间）。通过 GitHub 默认分支提交与对应源码核对；Hub 是主参考。近期指上次 0.5.26 调研以来的变化，并补查 Hub v2.9.7 尚未覆盖的兼容项。

| 仓库与固定快照 | 最近更新 | 本轮处理 |
| --- | --- | --- |
| [Hub v2.9.7 · 680b703](https://github.com/niyouqianma/workbuddy2api-hub/tree/680b7031442a3c7b1e5cca764486390d1fd4bf1a) | 2026-12-31：密钥能力范围、推理直连、目录鉴权、容量字段、Hermes token_count、调度统计及慢速队列 | 密钥范围、目录、队列及统计已有。新增容量别名与 Hermes 本地提示校验。保留插件自己的授权、路由和单次发送边界 |
| [CangShui · 5aaa4d2](https://github.com/CangShui/workbuddy-gateway/commit/5aaa4d2b5979009a4510d1e3a889d867f5f08e87) | 2027-01-01：README；近期功能提交为提前手动签到及防重复点击 | 账号卡签到、串行任务锁与 Codex 目录已有，纳入回归。未复制其源码 |
| [Panel · 2a12af1](https://github.com/misakano7545/workbuddy2api-panel/commit/2a12af1aa147707a18e68c68a4b0d804cb07f50b) | 2027-01-01：可持久化拖拽列宽、媒体限制保护、同码同到期但不同发放批次的余额归并 | 当前账号用卡片展示，不增加表格列宽。现有套餐按 AccountId 去重、不按 PackageCode 合并；补充同码多批回归。语音明确限制接入现有账号保护 |
| [WorkBuddy Plus · 0b2479d](https://github.com/sabercomo/magpie-workbuddy-plus/commit/0b2479d176f153906fe51b4a22cf61550e132a6d) | 2027-01-01：紧邻时间戳的 UTC/GMT 偏移校验、非法日期拒绝、未知重置处理 | 修复时区绑定及日历合法性；继续沿用本插件现有未知时间的本地窗口策略，没有照搬其无限期暂停方式 |
| [官方社区 WorkBuddy · 1a99142](https://github.com/magpie-community/plugins/commit/1a991424702d17003d7cf44b544a5bc82a1d2602) | 2026-12-31：无原因 401 不续期、国际版免费窗口开关、国际语音 WebSocket 与 WAV 扩容保护 | 无原因 401 不花续期凭据、国内外窗口计数已有。新增国际语音 WebSocket，并在转换前限制格式、时长和分配大小 |

## 新能力

国际语音使用现有 `/v1/audio/transcriptions` 和媒体 MCP 工具，显式指定 `workbuddy-ai:workbuddy-transcribe` 选择国际站。JSON 提供 `audio` Base64、`response_format: json` 或 `text`；也可发送原始 `audio/wav`。输入为 16 位 PCM WAV，单/双声道，4–192 kHz，最多 1 MB、60 秒。本地转换为 16 kHz 单声道，通过 `wss://www.workbuddy.ai/v2/audio/asr?model=cloud-asr-3` 发出开始、音频帧和结束。每帧最多 200 毫秒音频，按约十倍语速发送。

插件沿用当前账号的浏览器授权和企业归属，以 WorkBuddy 和插件自己的版本标明身份。最多四个并发转写，整体最多 50 秒。收到完整的 `asr.done` 且下游成功交付才算成功。开流失败、发送失败、提前结束、截断和取消均停止，不通过其他账号或 REST 接口重放。国内版继续走原接口。上游拒绝仍按其明确类别处理。

模型目录容量别名来自已授权、已选择模型的真实目录。未知值省略，保留原 snake_case 字段。Hermes 的 `token_count` 为本地提示，非负有限数字才接受，之后移除；不改变计费、额度、上下文估算或会话归属。

额度重置必须绑定紧邻日期的 UTC/GMT 时区，可含分钟偏移。月份、天数、时分秒和偏移都需有效；不把四月三十一日自动换成五月一日。缺失或无效时区不冒充上游明确的重置时间。

## 保留的边界

- Hub 的出站直连、代理槽和 TCP/TLS 池需要宿主拨号接口，当前 Kettu 网络 API 没有对应配置。
- 不添加桌面身份切换、设备证明供给器、会话遥测、自动试用、主动聊天探测或失败重放。
- 原生清单继续指向本地构建的 Windows x64 程序。市场包使用实际公开构建结果及来源证明，生成脚本和二进制不提交 Git。
- 本地 token 估算、国内外免费窗口、目录 401 分类、签到锁、额度预留及三个聊天协议已存在；本轮复用并回归。

## 验证范围

所有功能回归仅使用假 Kettu、合成账号、WAV 与离线响应。覆盖 WAV 边界、时区与闰年、目录范围、Hermes 参数、WebSocket 早到事件、并发、失败、取消与迟到结果，并执行维护指南要求的完整构建、JavaScript、Go 测试和静态检查。真实账号、真实上游语音和客户端兼容性未以用户账号验收。发布结果另见本次交付 artifact。

本地验收结果：原生构建、脚本构建、1020 项 JavaScript 测试、包校验、两个 Go 包测试、go vet 与 gofmt 均通过。已重新生成九张合成展示图。代码和文档在同一 0.5.31 版本下核对，Git 不包含生成脚本、原生程序、测试日志或个人账号数据。
