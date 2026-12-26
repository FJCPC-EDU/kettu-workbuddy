# AGENTS.md — kettu-workbuddy 维护指南

本仓库是 Kettu 的 Tier 2 插件（`plugin.json` + `sh.kettu/main.js` + `sh.kettu/ui/`）。改代码前先读本文件与 `README.md`。Kettu 插件 API 文档：<https://www.kettu.sh/docs/plugins/llms-full.txt>。

## 1. 构建与测试

- **只改 `src/*.js` 与 `sh.kettu/ui/*`，不要手改 `sh.kettu/main.js`**：它由 `node scripts/build.mjs` 按文件名顺序拼接生成（单个脚本文件、无 `import/export`、共享一个顶层作用域）。
- 新增源文件时注意：文件名决定拼接顺序（依赖在运行时解析即可，但顶层的 `const`/`let` 不要重名）。
- 命令：
  - `npm run build` — 生成 `sh.kettu/main.js`
  - `npm test` — 先 build 再跑 `node --test test/*.test.mjs`（全部离线，含 `parity.test.mjs` 官方请求对齐与 `listing.test.mjs` 上架信息校验）
  - `npm run validate` — 打包规则校验（manifest 字段、设置键命名、权限白名单、图标、大小）
  - `npm run icon` — `assets/icon.svg`（WorkBuddy 鲸鱼 logo）→ `assets/icon.png` 512×512（用本机 Edge/Chrome 无头渲染）
  - `npm run screenshots` — 起预览服务并用无头浏览器通过 DevTools 协议渲染 `.kettu/screenshots/*.png`
  - `npm run preview` — 用演示数据 + 假 `kettu` 页面 API 预览面板（`http://127.0.0.1:4183`，支持 `?tab=provider&theme=dark&lang=en&confirm=0`）
  - `npm run build:native` — 构建 Go 伴随程序（Go 1.22+，`go test ./...` 在 `native/` 下运行；`--target win32-x64|linux-x64|darwin-arm64|darwin-x64`）
  - `marketplace_check`（Kettu 工具，传项目路径）— 上架前检查；当前应为 `ready: true` 且 `problems: []`。上架信息在 `.kettu/listing.json`，名称/一行简介宽度（中文/全角算 2）须 ≤ 60，示例须 ≤ 120。
- 测试夹具在 `test/helpers.mjs`：把 `sh.kettu/main.js` 放进 `new Function(...)`，注入假 `kettu`（storage / settings / network.fetch / network.listen / network.open / providers.* / ui.postMessage…），`Date` 可控制，定时器被压缩。新增功能先补测试；不要削弱既有断言。
- 实机验证：在 Kettu 里用 `install_extension`（from folder）安装本目录，`check_plugin` 检查视图与动作，确认面板在左侧栏和右侧边栏都能显示。

## 2. 沙箱约束（QuickJS 单文件脚本）

脚本里**没有** `require` / `import` / `fetch` / `URL` / `TextEncoder` / `Buffer` / `crypto` / `fs` / `setInterval`；只有 `kettu`、`console`、`setTimeout`、`clearTimeout`、`module`、`exports`（以及标准 ECMAScript 内置）。

- 网络：`kettu.call('network.fetch', url, init)`，仅限 manifest 声明的 5 个 WorkBuddy 域名；响应/请求体 ≤ 256 KB；`timeoutMs` 1–60 s；HTTP ≥ 400 是返回值而不是异常。
- 转发：大请求用 `network.start/write/finish`，不得在 `network.open` 抛错后用 `network.fetch` 重发聊天。请求按 UTF-8 字节统一限制 4 MB；分块写入不拆代理对。`network.request` 需要在 30 秒内返回；上游响应头等待设置 25 秒总期限，迟到句柄必须关闭。两种模式均通过 `more:true` 开始响应并后台读取；`network.write` 会等待处理器返回，不要在处理器中等待后台泵结束。不存在 `network.disconnect` 事件，用心跳写入失败检测断开并关闭上游。错误与空/截断 SSE 不计成功，先结束调用方响应，再做活跃上报。
- 随机 / 编码：`random.bytes(n)`（返回 hex 字符串）、`crypto.sha256`、`encoding.base64Decode/Encode`。
- 存储：`storage.get/set/delete`，键 ≤ 128 字符、值 ≤ 1 MB JSON。账号对象按 `account:<id>` 分开存，索引在 `account-index`。
- 监听：`kettu.on(...)` 必须在顶层同步注册；脚本加载时顶层的网络调用只能“发射后不管”。
- 权限只能声明 manifest 里已有的：`network:copilot.tencent.com`、`network:www.workbuddy.ai`、`network:www.workbuddy.cn`、`network:www.codebuddy.cn`、`network:open.workbuddy.cn`、`network.listen`、`network.custom`、`background`、`providers.register`、`system.open`、`system.notify`、`tools`。加新域名前先确认必要性并同步 `scripts/validate.mjs` 白名单与 README。
- **设置分两处**：所有日常偏好（自动签到 / 任务时段 / 技能分享 / 盲盒 / 通知 / 是否注入供应商 / 模型选择）存在插件存储 `prefs` 里，由面板「设置」「模型」页通过 `prefs.save` / `models.save` 修改，`wbReadSettings()` 读取；manifest 的 `settings` 只保留 `relay_origin`（url，默认 `http://127.0.0.1:57675`），因为 Kettu 的 `network.custom` 只信任用户保存的 url 设置，且 url 设置不能被脚本或助手代写——不要试图删掉它。转发监听固定用 `WB_RELAY_DEFAULT_PORT`（57675）打开，端口被占用时才退回随机端口并在面板提示实际地址。
- 供应商注入：安装（监听启动）即注册，无可用账号时用占位模型 `workbuddy-login`；登录后只写入从 `/v3/config` 真实读取的目录，**没有任何内置静态模型表兜底**。`/v3/config` 读取失败且从未成功读到目录时使用占位模型 `workbuddy-catalog-error`（不写假模型），面板显示错误与重试；已有上次成功读取的真实目录时继续显示该目录并在面板标记 `catalogStale` 与错误，下次刷新窗口重试。`prefs.models[site]` 为 `null` 表示全部、数组表示只选这些、空数组或所选模型从目录消失后无剩余模型时用占位 `workbuddy-no-model`（Kettu 要求至少 1 个模型）。`providers.register` 失败时把错误记入 `lastError`，`needsRelayOrigin` 标记 url 尚未确认的情况供面板提示。目录按 `WB_CATALOG_TTL_MS = 60 * 60 * 1000` 刷新：从上一次尝试时间 `catalogAttemptAt` 起算（成功或失败都重新计时），在后台每分钟 `wbTick` → `wbEnsureProviders(false)` 中到期自动重读；失败不会每分钟打上游。登录后立即读一次。设置键（如需新增 manifest 设置）只能用 `^[a-z][a-z0-9_]*$`（snake_case），`secret` 不能有 `default`。
- 模型目录行（`wbCatalogRow`）：`id / name / title / sub / dev / rate / contextWindow / maxOutputTokens / reasoning / desc / isNew / promos`，由 `wbCatalogFromConfig(cfg, { lang })` 解析 `/v3/config`（`isNew` 只取配置里的 `tags: badge:new`，没有模型 id 硬编码）；面板快照经 `wbModelOption(row, now)` 按当前时间计算 `tags`（`new` / `promo`）、`free`、`promoNote`。写入 Kettu `providers.register/update` 的模型必须经过 `wbProviderModelOf(row)` 保持精简结构。面板模型选择是**点选胶囊**（`sh.kettu/ui/panel.js` 的 `renderModelPicker` / `renderModelGroups`），按 `dev` 分组、按 `DEV_ORDER` 排序，搜索/查找只重绘 `.mp-list`，不要在模型选择里恢复复选框；测试数据在 `scripts/demo-models.json`（由真实 `/v3/config` 生成，供 `preview.mjs`  / 截图演示使用，不是运行时兜底）。转发里的模型显示名（`wbWithGrowth` / `wbReportEvents` / `/v1/models`）只取实时 `/v3/config` 目录，拿不到时用 `step.model`（模型 id），不得引用静态表。

- Tier 3（0.5.0）：`plugin.json` 声明 `native` 权限与 `native.programs`（win32-x64 的 Go 伴随程序 `sh.kettu/bin/kettu-workbuddy-win32-x64.exe`，源码 `native/`，`npm run build:native`）。脚本只通过 `kettu.call('native.start' | 'native.send')` 与 `native.message` / `native.exited` 事件通信（`src/40-native.js`），协议为 stdin/stdout JSON 行。伴随程序不接触账号令牌或用户密钥；监听器密钥只用于 `41-lan.js` 的固定地址反代。`native` 不可用 / 启动失败 / 缺程序（构建脚本写入 `WB_NATIVE_BUNDLED=false`）时所有功能自动降级为 Tier 2 行为，不得抛错或循环重试。`probe` 与 `importRead` 仅处理脚本给出的输入；`importRead` 只读用户选择的常规文件（≤2 MB）。

## 3. 模块边界

| 文件 | 职责 | 不得做 |
| --- | --- | --- |
| `00-core.js` | 站点常量（版本号、端点、占位模型 id）、北京时间、脱敏、错误 | 不做 IO |
| `10-store.js` | 账号 / 登录 / 状态 / job / 日志存储与 `wbPublicAccount` | 不发请求；不把令牌放进公开对象 |
| `20-auth.js` | 登录流程、令牌续期（单飞 + 过期标记）、`wbRequest`（429 重试、401 `invalid_token` 续期一次）、`wbMeter` / `wbBillingRequest` | 不写业务任务逻辑 |
| `30-events.js` | 任务码 → 事件形状、`desktop/web/mp` 客户端通道与 stamps、技能分享 | 不持有运行态 |
| `40-api.js` | 签到（`wbCheckin`）、积分、连登、`/v3/config` 目录解析（倍率 / 开发商 / 促销 / 新模型标记）、`wbReport` | 不写任务编排；不写死模型 id 列表 |
| `50-tasks.js` | 任务引擎（`wbPerformAction`、`wbActionSummary`） | 不直接读写 Kettu 事件或 UI |
| `60-provider.js` | 偏好 `prefs`（`wbLoadPrefs` / `wbSavePrefs` / `wbReadSettings`）与模型供应商注入：安装占位 → 登录后目录（只读 `/v3/config`，无静态兜底）→ 按点选过滤；目录每 60 分钟重读（按 `catalogAttemptAt`）与失败状态 | 不在 `view.data` 里强制同步网络；不依赖已移除的 API Key 设置 |
| `65-jobs.js` | 后台任务（一次一个）、调度 `wbTick`、通知、状态行 | 不直接拼面板消息（除进度广播） |
| `40-native.js` | Tier 3 伴随程序通道：启动单飞、hello 握手、请求 id 关联与超时、`native.exited` 退避重启、网卡缓存、降级 | 不放业务规则；不把密钥/令牌发给程序 |
| `41-lan.js` | 固定地址反代（局域网 IPv4 固定端口，仅局域网访问开启时）、来源还原、每分钟原生状态检查 | 不写日志里的密钥；不绕过用户密钥校验 |
| `70-panel.js` | 快照 `wbBuildSnapshot` 与 `ui.message` 协议（含 `access.detect`、`account.importPath`） | 快照不得含令牌 / 原始上游响应 / 监听器密钥 |
| `80-main.js` | 视图、动作、事件接线、`exports.*` 工具、启动 | 不放业务规则 |

## 4. 安全与行为红线

- **令牌不出界**：`access` / `refresh` 只存在于账号存储对象。`wbPublicAccount`、日志（`wbLog` 调 `wbScrubText`）、job 结果、通知、工具输出、快照都不得包含令牌或完整 JWT。改错误信息时保持 `wbScrubText`。
- **同意图才打开浏览器**：`system.open` 只在处理来自面板点击的 `login.start` / `login.open` 消息时调用。
- **默认保守**：会消耗积分 / 成长能量的操作（`skill_share`、`buddy_auto`、`buddy` 动作、App 对话）默认关闭或只在手动触发时执行。
- **定时用北京时间**：`wbDay` / `wbClock` / `wbHour` / `wbDueSlot` 都按 UTC+8；`runstate.slots` 按 `{kind: {day, slots, tries}}` 去重并最多自动重试 3 次。
- **任务幂等**：`state.daily` 标记当天已完成的活跃；`state.reports` 记录每个任务当天已上报次数；`state.shares` 复用当天分享渠道；`state.restricted` 风控后当天跳过自动任务（手动仍可执行）。
- **页面安全**：`sh.kettu/ui/panel.js` 不得把任何动态文本写入 `innerHTML`（`icon()` 只写静态 SVG）；页面没有网络与存储，所有数据通过 `postMessage`；不能使用 `alert/confirm/prompt`（确认类操作用按钮二次确认）。界面中面向用户的查找入口统一叫「查找」（如「清除查找」「可搜索和查找」），不使用「筛选」。
- **上游协议变更需真号实测**：修改 `30-events.js` 的事件形状、`40-api.js` 的路径或 `50-tasks.js` 的流程时，在 README 的「已知限制与待真号实测」里注明未实测。

## 5. 实时记录与鉴权维护

- 33-identity.js 只负责转发身份的站点、版本、请求头和 ID：desktop 保持原默认行为，vscode/cli 整套构造。wbIdentityOf 在 00-core.js，账号存储 identity 在 10-store.js 规范化；严禁在 429 或其它失败时自动切换身份。
- account.identity 仅接受 desktop/vscode/cli；旧账号/新登录默认 desktop，同账号重新登录保留。快照暴露 identity/identityRisk/identityWarning；CN+cli 在面板与 accounts 工具显式提示风险。
- 身份仅用于转发相关 config/chat/report，CN vscode 用 www.workbuddy.cn；业务签到/积分/任务不得读取 identity。每条转发锁定身份，面板切换从下一条生效。非桌面模式不能混入默认 WorkBuddy IDE/SDK 头，400 重试必须同步更新国际版 growthEvent 的 conversation ID。
- 参考 hub 的 build_identity_headers / vscode_trace_headers / trace_headers 语义，不照搬头顺序、环境覆盖或 gzip/body 改动；维持 JSON、4 MB/25 秒和现有正文包装边界，文档注明与真实客户端差异。新增身份测试在 test/identity.test.mjs。

- 34-live.js 管理 forward-live 存储：最近 200 条、字段白名单、字符串限长、有限数值；不得存正文、请求头、凭据或原始响应。记录队列独立于转发，IO 失败不能使聊天失败。清空后不得复活进行中记录。行字段含阶段时间戳 `tPreparedMs / tOpenMs / tFirstByteMs / tEndMs`（相对 startedAt 的 ms）与上下文组成 `context`（`system / tools / toolResults / conversation / total / estimated / messageCount / toolCount`，只存数字，`wbContextStats` 计算，估算口径 CJK 1.5 字符/token、其余 4 字符/token）；旧记录缺字段须仍可渲染。`wbLiveSafe(row, accounts)`/`wbLiveSafeRows(rows, accounts)` 用一次读取的账号列表脱敏，禁止每行再读账号。中间阶段写盘合并节流（开始与结束立即写）。`credit-daily`（`{ day, total, estimated, count, byAccount }`）按北京时间自然日累计成功转发的积分（含 balance-delta 并标 estimated），跨天重置，`live.clear` 不清；旧数据首次启动从当日 live 行填充一次。
- 70-panel.js 的 `wbBuildSnapshot` 并行读取独立 storage，`hello` 快照只带 `WB_LIVE_SNAPSHOT_LIMIT`（50）条实时记录与 `creditUsage`，`live.poll` 返回完整 200 条；`wbUpdateStatus` 仅在状态文字变化时调用 `status.set`。面板页加载即渲染顶栏/页签与加载占位，不硬编码版本号。实时页顶部路由决策视图（请求路由、KPI、耗时拆解、上下文组成）随 `state.liveSelected` 切换，全部用原生 DOM/内联 SVG 构建，禁止 innerHTML 写动态文本。
- 35-forward.js 负责 CLI 聊天包装、路由、上传、响应泵与上报；wbForwardStats 保持兼容。记录保留 HTTP 状态与最终结果两个维度，流内失败不能按 HTTP 200 计成功。
- wbMarkExpired 按账号单飞，expiredNotifiedAt 持久去重；failExpired 与 wbNoteAccountError 统一经此入口。登录/成功续期后清除标记，移除账号随对象删除；通知尊重 prefs.notify，临时网络错误不能误标过期。
- config 为 sign + Accept，不带成长中心网页头；report 保留官方上报集合；billing 普通 WorkBuddy/<app>，签到为 Electron UA。不要给所有端点盲目添加聊天专用头，改动后核对 parity.test.mjs。
- 积分余额差必须有新的余额时间戳且标为估算；无数据时不伪造 0。hello/live.poll 返回已脱敏 live，live.clear 不取消请求；脚本不新增周期轮询，只有打开的页面定时补齐。

## 6. 文档

- 用户可见行为、设置项、权限、限制变化时同步更新 `README.md`（与 `plugin.json` 的 `description` / `locales.about` 保持信息等价）。
- 发布：用户要求时再走 `marketplace_check` → `marketplace_publish`；日常修改不自动发布。
