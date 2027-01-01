# WorkBuddy 0.5.22 与 Hub 发布功能对照

本表从本仓库 0.5.21（`d8acbe3`）出发，覆盖 WorkBuddy 国内版和国际版。上游截止 [v2.9.6 正式发布](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.9.6)（2026-12-30，[4bdd6e5 源码](https://github.com/niyouqianma/workbuddy2api-hub/tree/4bdd6e57acebb31f967dfebd2f99bdc19b88c131)）。同日 v2.9.5 没有单独的 Release，以 [6cc407e 的更新日志](https://github.com/niyouqianma/workbuddy2api-hub/blob/6cc407e1872e5e51b1e51d2248300aea3b932f9e/docs/CHANGELOG.md) 为准。以下各节链接对应上游记录。源文件默认在 `src/`，测试名 `hub-X` 指 `test/hub-X.test.mjs`。已有、部分和缺失均描述升级前状态。

## [v2.9.6](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.9.6) · 调度与登录

| 功能 | 基线 | 0.5.22 行为与边界 | 源码和合成验证 |
| --- | --- | --- | --- |
| 慢速模式 | 缺失 | 国内与国际独立锁定账号，单号并发 1–100，默认 1。繁忙按序等待，每站最多 32 个等待项，另有限制总大小。等待不占路由锁。超时移除，取消写入或交付终态释放。临期优先只影响首次或重新选号。 | 34-scheduler.js、35-forward.js、37-relay.js，hub-routing |
| 调度中心 | 部分 | 对齐上游 wb_routing_order.py 的模型与站点顺序。支持全局及经认证的本机 Key 覆盖，同一密钥的别名不构成多个独立 Key。手选、续轮、显式站点和额度约束优先。 | 34-routing.js、39-access.js，hub-routing、hub-integration |
| 试算与 24 小时统计 | 缺失 | 面板消息替代 Hub 管理端 HTTP 接口。试算与实发共享候选，试算不联网、不消耗轮询序号、不计费。实发再次核验最新授权与价格，可能拒绝原候选。 | 35-preflight.js、34-scheduler.js、70-panel.js，hub-panel-integration 重启后核对两种顺序 |
| OAuth 并发、12153 | 部分 | 登录状态换取授权去重，过期回包不能覆盖新登录。明确撤销停用，普通拒绝按来源处理。无桌面在线头、跨账号凭据或目录借用。 | 20-auth.js、21-renewal.js，hub-oauth、hub-integration |
| 设置布局及计数 | 部分 | Kettu 中英文、明暗主题和窄屏页签，账号、模型及路由状态动态显示。未引入 Hub 传统版和 Next 两套控制台。 | sh.kettu/ui/panel.js、hub-panel |

## v2.9.5 · 积分、任务与协议

| 功能 | 基线 | 0.5.22 行为与边界 | 源码和合成验证 |
| --- | --- | --- | --- |
| 账务单位、多包 | 部分 | 对照 wb_accounts.py，详细和回退数据按 AccountId 去重，区分积分、资源点和每日切片，排除异常数量与非积分到期日。完整周期汇总优先，余额差仍是估算。 | 40-credits.js、40-api.js，hub-credits |
| 续期与签到 | 部分 | 合并同号刷新，非撤销失败退避，优先处理被拒及临期账号。任务安全拒绝跨重启保留到北京时间次日，独立于聊天。企业归属可从已签发授权识别。手动停用路由仍允许任务。 | 20-auth.js、21-renewal.js、42-task-batch.js、65-jobs.js，hub-oauth、hub-task-batch、hub-credits |
| 工具、推理和终态 | 部分 | 支持本地 schema、声明过的工具、受限 DSML、参数分片、空名称续片、推理标签隔离和流尾用量去重。Chat、Messages、Responses 均检查异常终止。11128 脱敏，11153 仅记忆同号同模型后续修正，不自动重发。裸 500 不记限流。 | 35-content.js、35-forward.js、36-messages.js、36-responses.js、37-relay.js，hub-protocol |
| 数据库与外部客户端 | 缺失 | Kettu 使用宿主存储，没有 Hub SQLite 连接或桌面进程 UID 清单，不能设置其锁等待或判断第三方客户端在线状态。 | 10-store.js、40-native.js，hub-oauth 的写入失败及重启场景 |

## [v2.9.4](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.9.4) 至 [v2.9.3](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.9.3)

| 版本与功能 | 基线 | 0.5.22 行为与边界 | 源码和合成验证 |
| --- | --- | --- | --- |
| 2.9.4 筛选 | 部分 | 多选档位、标签、调用、状态、任务、活动、渠道。渠道表示国内或国际，无法按代理出口筛选。 | sh.kettu/ui/panel.js，hub-panel |
| 2.9.4 刷新轮换、工具空名 | 部分 | 持久化在途意图，区分未发送与结果未知，重启不重复使用可能已轮换的凭据。空名称不清除已声明函数。 | 21-renewal.js、35-content.js，hub-oauth、hub-protocol |
| 2.9.3 聊天目录与未列模型 | 部分 | 每个登录独立解析 /v3/config，空 agent 列表可取同响应的可用模型元数据。允许未列名直调的前提是没有白名单或明确拒绝等限制，不在目录中虚增模型。旧勾选、未勾选、目录为空分别提示。 | 40-catalog.js、60-provider.js、35-preflight.js，hub-catalog、hub-integration |
| 2.9.3 限额、拒绝与回退 | 部分 | 保留 20 积分和模型窗口 5% 预留，识别 14018、403/11140 及站点集中拒绝。6004 影响后续选择，不能触发原请求重放。仅对配置且有免费授权的备选放行。 | 34-routing.js、35-preflight.js，hub-integration、test/model-quota.test.mjs |
| 2.9.3 接口与余额 | 部分 | 本机密钥别名统一核验，提供 /v1/balance-summary 和本地用量账本。无 Hub 多租户密钥管理、反向代理 IP 黑名单或其他产品的统一账务后台。 | 35-forward.js、39-access.js、34-live.js，hub-routing、test/live-usage.test.mjs |

## 更早版本及相关边界

| 来源与功能 | 基线 | 0.5.22 行为与边界 | 源码和合成验证 |
| --- | --- | --- | --- |
| [v2.9.2](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.9.2) 会话、移动布局、11128 | 部分 | 识别明确吊销和渠道拒绝，适配紧凑模型页。没有桌面心跳、会话上报或独立更新器。 | 20-auth.js、35-forward.js，hub-protocol、hub-panel |
| [v2.9.1](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.9.1) 与 2.9.0 设备证明，2.9.2–4 供给器和平台身份 | 部分 | 仅接受本账号官方授权返回的有效证明，长度上限 128 KiB。无文件热读、跨机推送、SDK 供给、Linux 身份切换、硬件指纹或 UA 编辑。安装检测不能提供授权。 | 00-core.js、33-identity.js、40-native.js，test/parity.test.mjs |
| [v2.9.0](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.9.0) 登录预热、移动端与异常结束 | 部分 | 支持登录预热及提前解除，首次登录只读取任务状态。小屏沿用 Kettu 布局；异常 finish_reason 和半截工具参数不算成功。 | 20-auth.js、70-panel.js，hub-panel、hub-protocol |
| [v2.8.9](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.8.9) 任务中心与活动进度 | 部分 | 原有签到、成长、旅行、开盒与奖励调度继续运行。新增分站快捷补签、失败重签、达标补领及串行逐号进度。未达标、回执不明或要求付费的操作跳过。 | 42-tasks.js、42-task-batch.js、43-task-rewards.js，hub-task-batch、hub-panel-integration |
| 2.8.9 日志、趋势与重试 | 部分 | 保留脱敏实时记录及用量筛选，未复刻 Hub 日志聚合和小样本曲线控件。请求发出后不跨号重试。 | 34-live.js、35-forward.js，test/live-usage.test.mjs、hub-protocol |
| [v2.8.8](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.8.8) 撤销与冷却 | 已有 | 区分撤销、临时失败和手动停用，补齐流内拒绝先落状态再释放等待者。 | 34-routing.js、37-relay.js，test/routing-revoked.test.mjs、hub-integration |

## 代理兼容性

[Kettu 网络 API](https://www.kettu.sh/docs/api/network.md) 的 FetchInit 和 OpenInit 未提供请求级代理、拨号器或连接池选择。41-lan.js 和 native/cmd/kettu-workbuddy 处理本机入站，LAN 仅支持健康检查。以下三项在基线和本版都缺失。

| 上游功能 | 具体限制 |
| --- | --- |
| v2.9.6 wb_proxy_health.py 代理槽探活、恢复与转移 | 没有可绑定的出站槽，不能判断某个代理是否恢复。本机健康响应与账号冷却均不能证明出口健康。 |
| v2.9.5 wb_proxy_api.py 动态代理 | 无正式出站代理接口，不提取代理、不修改宿主代理、不向第三方转交授权。v2.9.0 的代理槽绑定上限与粘滞模板也不适用。 |
| v2.9.4 accountTransportPool | 无法按 UID 创建或回收上游 TCP/TLS 池。账号授权、请求和队列隔离不保证物理连接隔离。 |

## 插件专有功能与复核

- 基线缺少登录网址定向显示与发起时的一次复制。22-login-link.js 按请求面板回复，失败可手动重试。hub-login-link 与 hub-panel-integration 覆盖两个面板、恢复与失效。
- 基线缺少当前加密格式。12-backup.js 和原生 backup_windows.go 用 Windows 用户 DPAPI 保护资料，限原电脑同一用户。90 秒内选文件，v1 只还原资料，新增账号需重新登录，已有账号不变。80-main.js 统一分发 ui.message，70-panel.js 异步派发备份，不依赖多监听器次序。见 test/account-backup.test.mjs、hub-panel-integration 及原生 backup_windows_test.go。
- 构建后运行 `npm run preview -- --fixture`，打开回环地址的 `/?fixture=1&tab=routing`。保存配置后用 `/?fixture=1&tab=routing&lang=en&theme=dark` 重载。test/panel-fixture.mjs 只保留进程内合成数据，模拟剪贴板、授权、文件和网络。真实服务资格、宿主生命周期和系统文件对话框不在离线验收范围。
- [v2.9.7](https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.9.7) 晚于本次指定截止版本，未纳入对齐。CodeArts、小浣熊、CLI、外部管理服务和 Hub 各平台发行包均不属于本插件。
