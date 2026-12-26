# 更新日志

## 0.5.1 — 2026-12-27（未发布）

**修复 0.5.0 合并重载后 Kettu 日志持续刷屏的 `storage.set forward-live failed: The arguments are too large`**：写入 `forward-live` 前按字节预算裁剪，写入失败改为指数退避；其余功能（Tier 3 原生伴随程序、自动局域网 IP、固定地址 `/workbuddy`、本地文件导入、`quota-usage`、任务执行与实时页）全部保持。

- **根因**：Kettu 宿主把每次 `kettu.call` 的参数 JSON 作为一次宿主调用（`hostCall`），超过 `PLUGIN_MESSAGE_LIMIT_CHARS = 1048576` 字符即抛 `The arguments are too large`。`storage.set 'forward-live'` 把整个实时数组（加上 `["forward-live",…]` 包装）放进这一次调用；0.4.24 起 `liveLimit` 可设到 2000，而真实一行约 1.3 KB（`routing` trace 的 `skips`/`attempts` 约 500 B），本机实测 791 行时参数已达 1,048,397 字符、仅剩 179 字符余量，再追加一行即超限（本机 `prefs.liveLimit` 为 2000，约 2000 行 ≈ 2.65 MB）。写入失败后没有任何退避：开始/路由/上游连接/首字节/结束每个阶段都再次全量写盘并失败，`plugin-host.log` 记录 0.5.0 重载后约 15 分钟新增 1029 条（中位间隔 462 ms）。
- **写前限容（`src/34-live.js`）**：`wbLivePersistPayload()` 先按 `liveLimit` 取可见行，再用 `wbLivePersistRows` 按 UTF-8 字节（`wbForwardBytes`）从最旧行丢弃，直到整个数组（预留 24 字节包装）≤ `WB_LIVE_STORE_MAX_BYTES = 900000`；单行超过 `WB_LIVE_ROW_MAX_BYTES = 8000` 时由 `wbLiveCompactRow` 依次压缩（路由 `skips` 保留前 5、`attempts` 保留后 5 → 截断长文本字段 → 仅留路由摘要 → 去掉 `routing`/`context` 细节），正常行原样写入。页面消息同受宿主 1 MiB 限制：`live` 广播 / `live.poll` / `live.limit` 行数组 ≤ 900 KB，快照 `live` ≤ 500 KB，侧栏用量 `rows` ≤ 600 KB。内存缓冲、`liveLimit` 设置与页面条数逻辑不变。
- **失败退避（`src/10-store.js`、`src/34-live.js`）**：`wbStoreSet` 对 `forward-live` 失败记录次数并按 5 s → 10 s → 20 s → 40 s → 80 s → 160 s（上限 5 分钟 = `WB_STORE_RETRY_MAX_MS`）退避；退避期间 `wbLivePersistWrite` / `wbLivePersistLater` 跳过写盘，只由 `wbLivePersistLater` 在退避到期时排一次重试，不再每 60 ms 或每个转发阶段重复失败刷日志；写入成功即清除退避。`live.clear` 与 `live.limit` 的显式写入带 `{ force: true }` 不受退避阻挡。
- **测试**：新增 `test/live-051.test.mjs`（模拟宿主单次调用 1,000,000 字符上限：2000 个大行写前裁剪到 ≤ 900 KB 且旧行被丢弃、最近行保留、单行过大被压缩、小数据写入内容不变、`liveLimit` 仍生效、失败退避 5/10/20 s 且成功后重置、`live.clear` 不被退避阻挡、宿主上限从未触发）。
- 版本号升到 0.5.1（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、`native/cmd/kettu-workbuddy/main.go`、`sh.kettu/ui/panel.js`、README / CHANGELOG / 测试）；`plugin.json` 中英文 `about` 保持 ≤ 4000 字符。

## 0.5.0 — 2026-12-27（未发布）

**Tier 3 原生型升级（`native` 高权限 + 自带 Go 伴随程序）**：在保持全部既有功能不变的前提下，随包附带一个 Go 单文件原生程序（`sh.kettu/bin/kettu-workbuddy-win32-x64.exe`，源码 `native/`，MIT，无 cgo，约 7 MB），经 Kettu 原生程序通道（stdin/stdout JSON 行，`native.start/send/stop`、`native.message/exited`）与脚本互通。不可用/启动失败/旧版 Kettu 时全部功能自动降级回 0.4.x 行为。

- **`plugin.json`**：新增 `native: { source: "https://github.com/FJCPC-EDU/kettu-workbuddy", start: "demand", headless: true, programs: [{ platform: "win32", arch: "x64", path: "./sh.kettu/bin/kettu-workbuddy-win32-x64.exe" }] }` 与 `native` 权限；版本 0.5.0；中英文 about 更新并保持 ≤ 4000 字符（说明伴随程序、新增能力、安装提示与更新需再次同意）。
- **原生伴随程序（`native/`，Go 1.22+，`go test ./...`）**：
  - `info`：枚举网卡，返回主局域网 IPv4 + 全部私有/CGNAT/链路本地 IPv4 列表（含网卡名、掩码，物理网卡优先、APIPA/虚拟网卡靠后）+ 主机名/OS/架构；网卡解析逻辑以注入的接口列表做单测。
  - `reverse`：本地固定端口反代（Go `net/http`），把 `http://<局域网IP>:57675/workbuddy/v1/...`（无随机段）转发到 Kettu 监听器，由伴随程序在内部加上监听器密钥头 `X-WB-Relay-Secret`，并带真实客户端地址 `X-Real-IP`/`X-Forwarded-For`；支持流式 SSE（逐块刷新）、4 MB 请求体上限、LAN 绑定仅放行回环/私有网段来源。伴随程序**不接触任何账号令牌或用户密钥**。
  - `importRead`：只读读取用户在面板选择的本地账号导出文件（仅常规文件、≤2 MB、绝对路径）。
  - `probe`：TCP 端口连通性探测。
  - 忽略未知/畸形消息；stdin 结束后停止反代并自行退出。
- **脚本接线（`src/40-native.js`、`src/41-lan.js`）**：`native.start` 单飞 + hello 握手；`native.send` 按 id 关联回复 + 超时兜底（默认 8 s）；`native.exited` 清理挂起请求并按有限次退避（2/4/6 s，最多 3 次）重启，`down` 不再重试；`wbTick` 每分钟检查伴随程序状态、按 10 分钟节流刷新网卡信息并让反代与偏好对齐；检测到的 IP 以 `native-state` 存储以便重启后面板立即显示。构建脚本按平台是否带程序写入 `WB_NATIVE_BUNDLED`，缺程序时直接走 Tier 2 降级。
- **补齐 1：局域网 IP 自动获取**：不再要求用户手填 `prefs.access.lanIp`；快照与设置页的 `lanIp` 自动取伴随程序读到的主 IP（`lanIpSource: "native"`），`lanIps` 列出可切换的多网卡，面板提供「重新探测」与网卡胶囊；手填仍保留为覆盖（`manual`，留空或 `access.save {auto:true}` 恢复自动）。快照只带 IP 字符串，不含密钥/监听器随机段。
- **补齐 2：固定地址 `http://<局域网IP>:57675/workbuddy/v1/...`（无随机段）**：局域网访问开启且检测到局域网 IP 时，伴随程序同时监听 `127.0.0.1:<端口>` 与 `<局域网IP>:<端口>`（端口为监听器实际端口，默认 57675），把固定路径转发给 Kettu 监听器；`/workbuddy/v1/...` 与 `/workbuddy/mcp` 仍强制校验用户密钥（Bearer / X-API-Key，缺/错 401），旧 `/<监听器密钥>/workbuddy/...`、`/u/v1/...` 与 `/health` 保持兼容，Kettu 注入的供应商与 MCP 不受影响。宿主插件页「允许局域网访问」开关只控制 Kettu 监听器本身是否绑定 `0.0.0.0`，不控制伴随程序反代（脚本读不到该开关；建议两处都打开）；关闭本插件「局域网访问」偏好即停止反代、不暴露端口。固定地址只绑定真实局域网 IPv4（`127.0.0.1:<端口>` 仍归 Kettu 监听器，Windows 实测可同端口共存），只放行回环与私有网段来源，仍强制用户密钥。脚本对带正确 `X-WB-Relay-Secret` 的请求按 `X-Real-IP`/`X-Forwarded-For` 还原真实来源，非回环来源的 `/v1/...` 与 `/mcp` 也强制用户密钥。
- **补齐 3：本机文件导入（`account.importPath`）**：面板「导入账号」优先尝试宿主文件对话框（Electron `dialog.showOpenDialog`）把路径交给伴随程序只读读取（≤2 MB），读取失败/不可用时回退到页面 `FileReader` 与粘贴；令牌仍只进账号存储，不进日志/消息。
- **评估后不做/仍需用户同意**：仍不读取 Kettu 会话内容；不调用 shell、不写系统托盘/开机自启；原生程序不直接拿令牌；安装与每次更新程序时用户需在 Kettu 同意 `native` 高权限与「自带程序」提示；跨设备访问仍需在插件页打开「允许局域网访问」。
- **测试与校验**：新增 Go 单测（网卡过滤/排序/主 IP、消息解析、反代转发+密钥头+SSE 流式+超大请求 413、`importRead`、伴随程序端到端）；新增 `test/native-050.test.mjs`（mock `native.*`：握手/请求/超时/退出重启/降级、LAN IP 自动填充与多网卡切换、固定地址与旧路径/401/来源还原、importPath、validate 规则）；`scripts/validate.mjs` 校验 `native` 块与程序文件；原先版本号断言更新为 0.5.0。


## 0.4.27 — 2026-12-26（未发布）

- **运营活动（campaign）任务真正执行**（新 `src/32-campaign.js`，协议重写自 `magpie-workbuddy-plus/campaign.mjs` 与 `workbuddy2api-hub` `wb_tasks.py` `run_campaign_tasks`）：先 `GET /portal/activity/config` 判断 `in_period === true`（`in_period` 非真、HTTP 410、业务码 12331 视为活动结束，跳过不报错）；`/portal/activity/tasks` 同时兼容 `progress` / `current`、`completed_at` / `claimed_at` / `need_view`。未达成时按任务 kind 触发：`chat`（逐条上报 `chat_request_send` 直到达标，带 `pageURL` / `pageName`）、`expert`（`expert_summon_click → expert_summoned → expert_actual_use → chat_request_send` 四事件，固定专家或 `/v2/operation-platform/market/expert/list` 选取、回退「工作台搭建师」）、`skill`（`skill_info + chat_request_send`，带 `skillId` / `skillName`）、`desktop`（桌面通道 `playbook_prompt_send`，产品目录 id `cnb-content-calendar` / 内容发布排期表）、`app`（`copilot.tencent.com /v2/as/conversations/` 创建 App 会话 → 校验 `boxUrl` 仅限官方域名 https → 用 `network.open` + `network.read` 流式跑 `/acp/bootstrap` 一回合、读到 `"stopReason":"end_turn"` 立即 `network.close`；120 秒与 512 KB 上限）；`invite`（邀请好友）保持手动并注明原因。已达成未领：`need_view !== false` 先 `/viewed`，再 `/claim` 并回读 `claimed_at`；`12304` 视为未达标留待下轮，不算失败；429 / 受限 / 丢连接中断整轮由上层暂停。`WB_CAMPAIGN_SPECS` 补齐 `invite` 与页面上下文，新增 `WB_CAMPAIGN_CASES`。
- **活动任务接入列表与调度**：实时任务列表先读 `in_period` 再列活动行；`chat / expert / skill / desktop` 变为可执行（`runnable`），`app` 仅在「活动 App 对话」开启时可执行，`invite` 与未知 kind 保持手动；汇总「可执行 / 需手动」按真实可执行性计算。任务页每个活动行可点「执行活动任务 / 执行 App 任务 / 领取活动奖励」：App 对话会消耗积分，第一次点击按钮变成「再点一次确认执行 App 对话」并说明后果，第二次才执行；「执行全部 / 成长任务」轮次在成长清单后执行活动任务；新增「活动任务」动作与 `action: 'campaign'`；补领 `sweep` 同时领取已达成的活动奖励（不触发任何判据）；单任务 `task` 支持活动任务码（`ai_chat` / `expert` / `app` / `expert_chat` / `skill_use` / `desktop_same`）与 `<campaign>/<task>`。任务完成或领奖后清该账号 15 秒实时列表缓存并通知已打开的任务页重读。新增偏好 `campaignApp`（默认关，任务页「选项」芯片「活动 App 对话」）。
- **growth 任务修复与补齐**：
  - `first_buddy` 改为完整领养链：前置 `chat_request_send`（当日一次）→ `POST /activity/growth/buddy/agreement {agree:true}` → `POST /activity/growth/buddy/first` → 回读并领奖；门槛未过（400 含 not completed / not enough / 未满足 等）保持未达成、不报失败。只走该链，不再当普通对话直接 claim。
  - `expert_5` / `Expert_team_use_3` 每次上报不同专家/团队 id（补全为 18 个专家、8 个团队，对应 `workbuddy2api-hub` 的 ID 池），修正第 4 个专家 id 的错误末位（`ex_ZTR062oVBOCZ` → `ex_ZTR062oVBOCW`）；固定专家任务（`WorkBuddy_Valorant`、`expert_use_*`、`workstation_expert`、`Expert_lighthouse`）保持自己的 id。
  - `template_5` 按 `workbuddy2api-hub` 的四事件组上报（`agent_task_created + agent_task_created_with_template + template_used + playbook_prompt_send`），每组不同场景 id；`playbook_prompt` 同时上报 `playbook_cta_click + playbook_prompt_send`（document 类型）；`RichMeow_Chat` 的桌面对话链补上收尾 `agent_task_completed`；新增 `Buddy_APP_Click`（与 `Buddy_App` / `Buddy_App_QQ` 共用 buddyapp 五连事件）与 `school_season`。
  - 手动判定 `wbTaskNeedsManual`：有已知规格的小程序任务（`Sequential_Tasks_*` 等）不再误标「需手动」；未知任务码仍如实标手动。`first_buddy` 行提示写明领养链。
- 新增 `test/campaign-0427.test.mjs`（16 项：活动读取/执行/领奖/关闭/受限、App 链路与 boxUrl 白名单、12304、first_buddy 领养链、修正后的成长事件与手动判定、`campaignApp` 偏好、任务行按钮与二次确认）；调整旧断言适配新的可执行活动行、`campaignApp` 芯片与版本号。
- 版本号升到 0.4.27（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、README / CHANGELOG / 测试）；`plugin.json` 中英文 about 保持 ≤ 4000 字符并说明任务自动执行范围。

## 0.4.26 — 2026-12-26（未发布）

- **局域网访问：固定 `/workbuddy` 路径与真实局域网 IP**：Kettu `network.listen` 的随机密钥路径仍是 URL 第一段（宿主在脚本前强制校验，脚本无法去掉），其后的路径固定为 `/workbuddy`（`/workbuddy/v1/...` 与 `/workbuddy/mcp`，也支持 `/u/<密钥>/v1/...` 与 `X-API-Key`；旧 `/u/v1/...` 兼容保留），固定路径一律校验用户密钥（无/错 401）。设置页新增「本机局域网 IP」输入（`prefs.access.lanIp`，保存后所有局域网地址、接口表与复制文本显示真实 IP，不再出现 `<LAN-IP>` 占位符；未填写时局域网地址与复制不可用并显示提示）。Kettu 插件 API 不向脚本提供网卡 IP（`network.listen` 只返回 url/handle/name/port，LAN 地址只在插件页展示），所以由用户填一次。
- **每个账号预留 20 积分**：`WB_BALANCE_RESERVE = 20`，非 API Key 账号已知余额 0 < 余额 < 20 时不再作为路由候选（跳过理由 `balance-reserve`，状态/路由 trace 中英文标签同步）；余额 ≥ 20 正常路由；API Key 账号不受影响。账号卡片与「模型」页路由账号行显示「预留 20 积分 · 已暂停路由」badge 与说明（中英文）。
- **模型额度「已用」单独持久化**：新增存储 `quota-usage`（按 账号 + 窗口模型 + 窗口起止 分桶，批量节流写盘），在成功的转发 / 媒体 / MCP 调用结束时累计 tokens 与调用次数；不再依赖会被 200 条上限裁剪的 `forward-live`（无新桶时首次从现有 live 行回填一次），窗口重置（自然日 / 5 小时窗口或上游 reset 时刻）时清理旧桶；手动「刷新余额」不清空已用。上游提示限额（`model-quota`）而本地累计未达上限时，卡片按满值（= 额度，100%）显示并标注「上游限额」；本地 95% 预留逻辑不变。
- **任务状态与执行对齐参考实现**：实时任务列表状态细分 `claimed`（已领奖）/ `completed`（已完成待领奖，可领取）/ `claimable`（进度达标待领奖）/ `open`（进行中）/ `not_accepted`（未接取，执行按钮为「接取并执行」并提示上报不计进度）/ `locked`；汇总新增「已完成待领」。执行引擎：`accept_status==='completed'` 或进度达标未领的直接领奖（不再因仅需人工操作而跳过）；未接取任务批量接取并回读复核，仍 `not_accepted` 的整批重试一次，之后提示并跳过不报假进度；上报后轮询进度确认完成再领奖，领奖返回「task not completed」时顺延不记为已领奖；活动任务进度兼容 `progress` / `current` 字段并以 `completed_at` / `claimed_at` 判断。
- 版本号升到 0.4.26（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、README / CHANGELOG / 测试）；`plugin.json` 中英文 about 保持 ≤ 4000 字符。

## 0.4.25 — 2026-12-26（未发布）

- **局域网访问（设置页新区块）**：设置页新增「局域网访问 / LAN access」区块（默认关闭，`prefs.access.lan`），开关是偏好提示；局域网设备还需在 Kettu 插件页「它自己能做什么 / What it may do on its own」打开「允许局域网访问 / Allow from your local network」（脚本读不到也改不了宿主开关，面板明确说明）。把本机回环与局域网两种 Base URL、访问密钥、`Authorization: Bearer <密钥>` 以及同一端口上的全部接口完整列出（聊天 `/v1/chat/completions`、模型 `/v1/models`、Responses、Messages、图片 `/v1/images/generations` 与 `/v1/images/edits`、视频 `/v1/videos` 提交 / 查询 / 取消、语音 `/v1/audio/speech`、转写 `/v1/audio/transcriptions`、嵌入 `/v1/embeddings`、媒体列表 `/v1/media/models`、MCP `/u/mcp`），可切换本机 / 局域网主机并逐个复制（服务端经 `system.clipboard.write` 写宿主剪贴板；manifest 新增 `system.clipboard` 权限并同步 `validate.mjs` 白名单）。局域网 IP 不新增高权限读取：地址用 `<LAN-IP>` 占位并在界面说明换成这台电脑的局域网 IP（Kettu 插件页「接收请求」里显示局域网地址）。
- **可修改 / 重新生成的访问密钥与稳定 `/u` 路径**：新增 `src/39-access.js`。`prefs.access.key` 首次启动随机生成（`wk-` + 32 位 hex），面板可手动修改（8–64 位字母 / 数字 / `. _ -`）或一键重新生成，旧密钥立即 401、新密钥立即生效，地址不变。Kettu 的监听器随机路径仍是第一段（Kettu 宿主在脚本收到前就校验它，地址跨重启稳定），对外路径固定为 `<监听地址>/u/v1/...` + `Authorization: Bearer <密钥>`（也支持 `/u/<密钥>/v1/...`、`X-API-Key` 与 `/u/mcp`），覆盖全部 `/v1` 端点；`/health` 免鉴权。无密钥 / 错密钥返回 OpenAI 风格 401（`type: authentication_error`、`code: invalid_api_key`、`WWW-Authenticate: Bearer`）。本机回环（Kettu 注入的供应商、自动注册的 MCP、现有本机 `/v1` 客户端）保持原样无需用户密钥；非回环来源访问原始 `/v1/...` 与 `/mcp` 也一律需要密钥，堵住「知道监听器路径就绕过」的漏洞。含密钥的 `/u` 请求在实时记录里落盘为不含 key 的 `/v1/...` 路径，用量统计与用量页照常入账。完整密钥与地址只在设置页按需请求的 `access` 消息里下发；快照只带 `{ enabled, hasKey, keyTail, port }`，日志、实时行、工具输出、状态视图与存储（除 `prefs.access.key`）都不含密钥或含密钥 URL（`wbScrubText` / `wbMcpScrub` / `wbMaskRelaySecrets` 同步脱敏）。
- **OpenAI 兼容模型列表包含媒体 / 语音 / 嵌入模型**：`GET /v1/models`（及 Kettu「获取模型 / 测试连接」读取的构建级 `/v1/cn/models`、`/v1/intl/models`，构建级用裸模型 id 与注入的供应商模型对齐）在开关「在 /v1/models 中列出媒体 / 语音 / 嵌入模型」（`prefs.media.models`，默认开启）打开时，返回聊天模型 + `/v3/config` 目录里的图片 / 改图 / 视频模型 + 固定服务模型（`workbuddy-tts`、`workbuddy-transcribe`、`bge-m3`）；每项带 `id / object:'model' / owned_by / display_name` 以及 `type`（`chat` / `image` / `video` / `tts` / `asr` / `embedding`）与 `capabilities`。关闭时只列聊天模型（旧行为）；`/v1/media/models` 保持兼容。Kettu 的 `providers.register` 仍只写聊天模型（0.4.24 设计兼容），但在供应商上点「获取模型 / 测试连接」即可拿到媒体 / 语音 / 嵌入模型；面板模型页的非聊天模型卡片补上 `/v1/models` 中的 `<build>:<id>` 形式与 `type` 标注及开关状态提示，供应商卡片说明获取模型读取的范围。
- **版本与文案**：版本号升到 0.4.25（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、README / CHANGELOG）；`plugin.json` 中英文 `about` 仍 ≤ 4000 字符并补充局域网访问、可改密钥与 OpenAI 兼容媒体模型说明。

## 0.4.24 — 2026-12-26（未发布）

- **实时（Live）页「保留条数」设置**：实时页顶部新增设置卡（50–2000 整数校验，默认仍 200），经 `live.limit`（或 `prefs.save` scope `live`）保存到 `prefs.liveLimit`，立即作用于内存缓冲、写入存储并截断当前记录；`live` 推送与 `live.poll` / `snapshot` 带 `liveLimit`；会话右侧栏「实时用量」面板同样提供「保留条数」下拉。内存最多保留 2000 条已保存行，视图按当前上限切片。
- **请求路由显示实际 UA**：实时页请求路由卡片账号节点新增 `UA` 行，模型页路由账号行右侧也显示该账号的 UA 标签（长值省略、悬停看完整值），来源为 `wbIdentityUserAgent`（与聊天请求头构造同源，按桌面 / VSCode / CLI 身份与国内 / 国际版本给出）；快照新增 `accounts[].userAgent`。
- **顶部新增「用量」页签**：按北京时间自然日统计每个账号与每个模型（聊天各模型 + 图片 / 改图 / 视频 / TTS / 转写 / 嵌入）消耗积分、调用次数、tokens、类型表、HTTP / MCP 来源占比与最近 14 天柱状图，无数据显示空态。`credit-daily` 扩展 `byModel / bySource / estByAccount / estByModel / calls / tokens / modelKind / days`（跨日重置、保留 14 天汇总、兼容旧记录），`wbUsageReport` 输出 `snapshot.usage` 与 `live` 消息 `usage`；未返回积分的调用只计次数、积分保持 0，不编造数字。非聊天模型经 HTTP 或 MCP 调用的积分 / tokens 一并入账（视频在完成时把上游返回的 `credit` 记一次到提交账号 × 模型；embedding 记录 `usage` tokens）。
- **账号页「导入账号」**：新增按钮与导入卡（面板内 `FileReader` 选文件或粘贴文本，提交 `account.import`），宽松解析单个账号对象、账号数组、`{accounts:[…]}` / `{data:{accounts:[…]}}` 等包装、`access=… / refresh=…` 文本块或裸令牌；提取凭证并从 JWT claims 推导缺失的 uid / 过期时间 / 版本，补全 id、显示名、默认身份、时间戳、企业字段、过期状态与 API Key 字段；同账号合并更新保留本地数据；校验失败明确提示且不写入；令牌不进入日志、消息或快照。
- **任务页精简**：去掉重复的「定时」汇总与「选项」徽标行；自动签到 / 自动任务各自合并为一行（标题 + 说明 + 时间输入 + 开关 + 下次运行）；「自动分享技能」「旅行后自动开盲盒」改为整项可点击的芯片（`role="switch"`，开启时以主题成功色变绿点亮），说明放在选项下方（中英文）。
- **模型页路由策略**：删除「用户配置」（按模型自定义价格 / 容量 / 免费到期，后端 `wbRoutePrefs` / `wbRouteSelect` 不再读取旧 `models` 字段）；路由仅用官方 `/v3/config` 真实数据（倍率作为价格、上下文窗口、免费标记与当前免费促销）；顺序 / 权重仅在手动模式显示，非手动模式保持默认；账号行收紧为单行。路由序列选择与 hash 粘性逻辑未改。
- **模型页供应商卡片**：两张「图片 / 视频 / 语音 / 嵌入模型」卡片标题加版本徽标「WorkBuddy 国内版」/「WorkBuddy AI 国际版」（英文 WorkBuddy China / WorkBuddy AI International）；供应商「已注入 / 未注入」状态标签旁新增「刷新模型目录」按钮（`provider.refresh`，按版本重读 `/v3/config` 并重新注入，toast 反馈）。
- **媒体 / 语音 / 嵌入模型自动注册为 MCP 服务器**：新增 `src/38-mcp.js`，插件启动与后台唤醒在监听就绪后调用 `extensions.addMcpServer({ name: 'workbuddy-media', type: 'streamable-http', url: '<listener>/mcp' })`（manifest 权限新增 `extensions.register`，`scripts/validate.mjs` 白名单同步）；同一密钥监听新增 `POST /mcp`（无状态 Streamable HTTP JSON-RPC 2.0：initialize / notifications/initialized / ping / tools/list / tools/call，GET / DELETE 405，慢调用 `more: true` 续写）；工具 `workbuddy_generate_image`、`workbuddy_edit_image`、`workbuddy_generate_video`、`workbuddy_get_video`、`workbuddy_cancel_video`、`workbuddy_tts`、`workbuddy_transcribe`、`workbuddy_embed`、`workbuddy_list_media_models`，全部复用现有 relay 处理函数并以 `source: 'mcp'` 入账；含密钥的 MCP 地址不写日志、快照或存储。
- 测试：新增 `test/mcp.test.mjs`、`test/panel-0424.test.mjs`、`test/panel-ui-0424.test.mjs`；更新 `test/routing.test.mjs`（改用真实目录事实）、`test/panel.test.mjs`、`test/statusbar-slot.test.mjs`、`test/live-usage.test.mjs`、`test/ui-runtime.test.mjs`、`test/ui-dom.mjs`、`test/helpers.mjs`。
- 文档与版本：`README.md`、`plugin.json` 中英文 `about`（均 ≤4000 字符）同步；版本 0.4.23 → 0.4.24（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、重新生成的 `sh.kettu/main.js`）。

## Unreleased

（下个版本）

## 0.4.23 — 2026-12-26（未发布）

- **输入框下方积分条改为「剩余白色 + 今日已用绿色」单行，去掉 emoji 与 `detail`**：`wbStatusSlotItem` 不再使用 🔴 / 🟢 或任何圆点 emoji：`text` 放剩余积分（中文 `剩余 11521.68`、英文 `left 11521.68`，不带 WorkBuddy 前缀，未知积分 `—`，按宽字符 2 的单位截断并补 `…` 控制在 ≤18 单位以适配 Kettu 130px 标签宽度），`value` 放今日已用（中文 `今日已用 365.38`、英文 `used today 365.38`；超长先退 `今用` / `used`，仍超长则截断数字，始终 ≤24 字符），`tone: 'success'`（Kettu 只给 `value` 与图标上色，因此今日已用与图标显示为绿色，剩余在 `text` 保持白色；图标同色为宿主行为）。该条没有重置 / 充值时间，因此成功与读取失败兜底都不返回 `detail`（悬停仅保留 Kettu 自带文字与插件名）。读取失败兜底为 `text: 读取失败` / `Unavailable`、`value: —`、`tone: 'danger'`；`open`、`refreshSeconds: 60` 不变。
- **账号页「固定到输入框下方」开关与同排按钮对齐**：`panel.js` 去掉 `small` 类，仅保留 `btn ghost pin-toggle` 与 `is-on` / `is-off`；`panel.css` 删除 `.btn.pin-toggle` 的 `gap` / `padding` / `font-weight` 覆盖，只保留 6px 状态圆点样式，使高度（32px）、圆角（9px）、字号、内边距、图标间距与「添加 API Key」「刷新余额」等按钮完全一致；仍保留 `role="switch"`、`aria-checked` 语义。
- 测试：`test/statusbar-slot.test.mjs` 断言中英文最终 `text` / `value`、无 `detail`、无任何 emoji / 🔴🟢 圆点、长度与视觉宽度上限、大数值 / 未知积分 / 读取失败分支；`test/ui-runtime.test.mjs` 断言开关与同排按钮基础类一致、无 `small`，且 `panel.css` 不存在 `.btn.pin-toggle` 或改变按钮尺寸的 `.pin-toggle` 规则；`test/auto-refresh.test.mjs` 与 `test/live-usage.test.mjs` 同步。
- 文档与版本：`README.md`、`plugin.json` 中英文 `about`（en 压缩至 3997 字符 ≤4000）同步说明剩余在 `text`（白色）、今日已用在 `value`（`tone: 'success'` 染绿）且无 emoji / 无 `detail`、开关与同排按钮等大；版本 0.4.22 → 0.4.23（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、重新生成的 `sh.kettu/main.js`）。

## 0.4.22 — 2026-12-26（未发布）

- **账号页新增「固定到输入框下方」小开关**：位于账号页工具栏「添加 API Key」按钮之后，是与现有按钮同行的紧凑 ghost 开关（带状态圆点，中英文「固定到输入框下方」/ "Pin under composer"，悬停提示关闭后输入框下方不再显示 WorkBuddy 积分条）。偏好保存在插件存储 `prefs.statusbarPin`（默认开启），快照 `settings.statusbarPin` 同步状态；面板点击即时切换并重渲染，经新消息 `statusbar.pin` 保存并调用 `ui.setItem`：关闭时 `slot.item` 返回 `null`，同时立即 `ui.setItem('credits-summary', null, { refreshSeconds: 60 })` 清空已显示条目；重新开启时恢复条目并立即推送刷新一次；重载插件或重开面板后保持。不新增权限。
- **状态条用彩色圆点区分「剩余」与「今日已用」**：Kettu 一行只有一个 `tone` 且只给 `value` 与图标上色（`text` 始终是主文字色），`wbStatusSlotItem` 改为：中文 `text` = `WorkBuddy 🔴剩余`，`value` = `11521.68 · 🟢今用 365.38`，`detail` = `WorkBuddy 剩余 11521.68 · 今日已用 365.38`；英文 `text` = `WorkBuddy 🔴 left`，`value` = `11521.68 · 🟢used 365.38`，`detail` = `WorkBuddy left 11521.68 · used today 365.38`。`value` 超过 24 字符时改用带绿点的短格式 `L · 🟢U`，仍超长则截断数字两端但保留绿点；未知积分 `—` 与读取失败兜底保持原有语义。`tone`、`open`、`refreshSeconds` 不变。
- 测试：`test/statusbar-slot.test.mjs` 断言中英文 `text` / `value` / `detail` 精确取值、视觉宽度与 `.length` 上限（`value` ≤24、`detail` ≤200、`text` ≤80 且视觉宽 ≤18）、圆点标记与完整 tooltip 句子，并覆盖开关默认开、关闭/重新开启的 `slot.item` 与 `ui.setItem`、偏好持久化与重载恢复；`test/ui-runtime.test.mjs` 新增面板运行时开关渲染、点击发送 `statusbar.pin` 与状态同步测试；`test/helpers.mjs` 支持 `ui.setItem`。
- 文档与版本：`README.md`、`plugin.json` 中英文 `about`（en 压缩后 3938 字符 ≤4000）同步提及开关与着色；版本 0.4.21 → 0.4.22（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、重新生成的 `sh.kettu/main.js`）。

## 0.4.21 — 2026-12-26（未发布）

- **输入框下方积分条不再被省略号截断**：Kettu 宿主把 `statusbar.item` 的 `text` 放在 `.k-slot-line__text`（CSS 写死 `max-width: 130px` + ellipsis），而 `value` 对应 `.k-slot-line__value` 没有宽度上限（仅限值 schema ≤24 字符），悬停 tooltip 显示 `detail ?? text` 加插件名。`wbStatusSlotItem` 改为三字段分工：`text` 只放短标签（中文 `WorkBuddy 剩余`、英文 `WorkBuddy left`，约 85px）；`value` 放数值汇总（中文 `11521.68 · 今日已用 365.38`（22 字符），英文 `11521.68 · used 365.38`（22 字符）；数值过长依次退回短标签 `今用` 与只留两个数字的 `L · U`，始终 ≤24 字符），未知积分显示 `—`；`detail` 放完整句子 tooltip（`WorkBuddy 剩余 11521.68 · 今日已用 365.38` / `WorkBuddy left 11521.68 · used today 365.38`，≤200 字符）。`tone`、`open`、`refreshSeconds` 不变；读取失败兜底保留 `WorkBuddy 积分` / `读取失败` 并补上 `detail`（`WorkBuddy 积分读取失败` / `WorkBuddy credits unavailable`）。`README.md` 同步说明。
- 测试：`test/statusbar-slot.test.mjs` 断言中英文 `text` / `value` / `detail` 具体取值与长度上限（`value` ≤24、`detail` ≤200）、大数值与未知积分分支；`test/auto-refresh.test.mjs` 的状态条断言同步 `text` + `value`。
- 版本 0.4.20 → 0.4.21（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、`README.md`、重新生成的 `sh.kettu/main.js`；`test/live-usage.test.mjs`、`test/statusbar-slot.test.mjs` 的版本断言同步）。

## 0.4.20 — 2026-12-26（未发布）

- **第三方许可合规**：新增随插件包分发的 `THIRD_PARTY_NOTICES.md`，列出参考 / 移植的开源项目（`magpie-community/plugins` 的 `packages/workbuddy`、`sabercomo/magpie-workbuddy-plus`、`niyouqianma/workbuddy2api-hub`、`yetone/magpie`）的版权行、对应源码模块与共用的 MIT 许可证全文；注明本项目自身为 MIT（见 `LICENSE`），Kettu 宿主 AGPL-3.0 仅通过公开插件 API 使用、未包含其源码，WorkBuddy 名称与鲸鱼图标为腾讯 / 原厂商标。`README.md` 致谢表把 `workbuddy2api-hub` 的许可证栏修正为 `MIT（Copyright (c) 2026）` 并链接声明文件；`plugin.json` 中英文 `about` 末尾同步提及声明文件（en 仍 ≤ 4000 字符）。
- 版本 0.4.19 → 0.4.20（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、`README.md`、重新生成的 `sh.kettu/main.js`；`test/live-usage.test.mjs`、`test/statusbar-slot.test.mjs` 的版本断言同步）。

## 0.4.19 — 2026-12-26（未发布）

- **批量任务账号间隔随机化**：`wbStartJob` 账号与账号之间不再固定等待 300ms。签到任务（`kind: 'checkin'`，面板「一键签到」、`checkin.run` 与定时自动签到）每次等待均匀随机的整数毫秒 60000–300000（1–5 分钟）；其它任务（`tasks`、`refresh` 等）每次等待均匀随机的整数毫秒 1000–60000（1–60 秒）。只在后面还有账号时等待（单账号不等待，等待次数为账号数 − 1）；先保存任务检查点并广播进度（进度消息提示「等待 N 分钟/秒后继续下一个账号」），等待期间任务保持 `running`、拒绝并发新任务，结束后照常广播、通知、刷新快照。`checkin` 智能体工具的多账号循环使用同一签到间隔。等待仍由 `wbSleep` 完成（Kettu 插件宿主用 Node 定时器实现 `setTimeout`，上限 2^31−1 ms，1–5 分钟可靠）。
- 测试：`test/helpers.mjs` 新增仅测试使用的 `hooks.accountGap(ms, kind)` 延迟接缝并记录请求的定时器毫秒数；新增 `test/job-gap.test.mjs` 覆盖签到间隔落在 [60000, 300000]、tasks / refresh 间隔落在 [1000, 60000]、等待次数为账号数 − 1、单账号不等待、等待中任务仍为 `running` 且检查点已落盘、`checkin` 工具多账号间隔与未注入接缝时的 `setTimeout` 延迟。
- 版本 0.4.18 → 0.4.19（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、重新生成的 `sh.kettu/main.js`）。

## 0.4.18 — 2026-12-26（未发布）

- **状态页卡片内去掉插件按钮**：`wbBuildStatusView` 返回的原生 `detail` 视图移除 `actions`（不再有「打开 WorkBuddy 面板」「刷新状态」），保留 `refreshSeconds: 30`（Kettu 自带的卡片刷新与定时重读）；`plugin.json` 顶层 `actions` 的 `open`（打开 WorkBuddy 面板）保持不变，由 Kettu 画在卡片下方。不再有调用方的 `view.action`（`refresh`）监听及对应测试一并移除；`test/status-view.test.mjs` 改为断言状态详情无 `actions`、`refreshSeconds: 30` 且顶层 `open` 动作仍可用。
- 文档：`plugin.json` 中文 `about`、`README.md`、`CHANGELOG.md` 同步；版本 0.4.17 → 0.4.18（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、重新生成的 `sh.kettu/main.js`）。

## 0.4.17 — 2026-12-26（未发布）

- **账号页自动刷新与「积分卡在 0」修复**：后台每分钟唤醒时，对距上次刷新满 60 分钟的可用账号依次刷新积分、签到状态与连登（`account.lastRefreshAt` 持久化，旧账号回退积分 / 连登 / 签到读取时间；同账号单飞、串行、跳过已过期与 API Key 账号；任务运行时跳过本轮、下一分钟再试；失败保留上次有效余额并记录错误；成功调用 `wbRouteRecover` 解除已到期冷却 / 未知限制；全程静默无通知）。打开账号页（就绪 / 切回页签 / 页面重新可见，60 秒节流，隐藏不发）发送 `accounts.autoRefresh`：先用缓存快照立即回复，再后台刷新并广播新快照、更新状态行与原生视图，任务运行中记为待办并在结束后补刷。签到（手动 / 自动 / `checkin` 工具）、任务与领奖、登录、切换转发身份、账号启停（启用时先 `wbRouteRecover` 再刷新）、单账号刷新与 `refresh.run` 后都会刷新对应账号；`wbFetchCredits` 遇到无法解析的套餐数据改为报错而非当作 0，明确空套餐列表才保留真实 0；未知积分在状态视图 / 输入框下方状态条显示 `—`。
- **模型额度按「账号 × 模型」隔离并自动恢复**：6004（`model-quota`）只阻塞该账号该模型，不封账号；阻塞键在同一额度窗口的别名间共享（`-sg` 与 `/v3/config` `productFeaturesConfig.ModelRateLimitCap.lines` 的 `freeId`/`paidId` 配对，配对持久化在 `routing-state.capAliases`）。6004 重置时刻优先解析响应 JSON（顶层 / error / data / extra 的 `reset_at` / `resetAt`）与正文墙钟（英文 `reset at … UTC±N`、中文 `将在 … UTC±N 重置`，支持 JSON `\uXXXX` 转义）；解析不到或已过期时使用北京时间次日零点（忽略 Retry-After），不再长期避让或阻塞整号。`wbUpstreamError` 改写错误正文时保留重置时刻。阻塞跨重启生效，到期自动删除并恢复路由，`quotaResets` 记录上游重置起点避免重置前用量被再次计入。
- **模型窗口 5% 预留与本地估算**：真实账号只读探测确认 `/billing/meter/get-user-resource`（及 summary / free-packages）、企业用量端点与 `/v3/config` 均无逐模型日额度数字（`ModelRateLimitCap` 只有别名配对）。按 Magpie 实测上限本地估算并在数据中标为估算：国内 `deepseek-v4.1-flash`（含 `-sg`）2e8 tokens/24h，国际 `deepseek-v4.1-flash` 5e7/24h、`kimi-k3.2-flash` 25e6/5h。路由判定前用本机 `forward-live` 成功行的 `prompt_tokens + completion_tokens`（`prompt_tokens` 已含 `cached_tokens`，不重复计数）按账号 × 模型窗口汇总；无上游重置按北京时间自然日（kimi 按北京 5 小时块），有上游重置以其为界。已用达到窗口额度 95% 时提前写入持久化 `model-quota-reserve` 软排除（只跳过该账号该模型、保留最后 5%，不覆盖其他已有模型阻塞），窗口重置（次日 / 5 小时块 / 上游重置）后自动恢复。`forward-live` 行新增 `accountId` 便于按账号统计（旧行回退 `accountName + uidTail`）。
- **账号卡片「有限额模型」列表**：`renderAccountCard` 底部常驻列出该账号有数据的限额模型（无数据隐藏）：模型名、估算标记、日额度 / 5 小时额度、本机已用、重置时间（上游重置或窗口重置）与暂停状态；中英双语，全部文本节点渲染，只含数字与模型名。原生状态页与输入框下方 `credits-summary` 保持现状。
- 测试与文档：新增 `test/model-quota.test.mjs`（账号 × 模型隔离与别名、6004 重置解析与降级、重启持久化与到期恢复、95% 阈值与窗口重置恢复、重启恢复、AI 窗口、上游重置起点、快照 `modelLimits` 与令牌脱敏、面板卡片中英渲染数据）和 `test/ui-runtime.test.mjs` 卡片列表集成测试；`README.md`、`plugin.json` 中英文 `about`（英文压缩至 ≤ 4000 字符）与 `CHANGELOG.md` 同步。版本 0.4.16 → 0.4.17（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、重新生成的 `sh.kettu/main.js`）。

## 0.4.16 — 2026-12-26（未发布）

- **输入框下方积分条**：新增 `statusbar.item` 槽位条目 `credits-summary`（沿用 `./sh.kettu/icon.svg`，不新增权限）与 `slot.item` 监听：显示所有账号**总剩余积分**（与面板「积分合计」同口径：有限 `credits.total` 求和、缺失按 0、两位取整）与**今日已用积分**（与侧栏用量 / 面板「今日已用积分（合计）」同口径：`credit-daily` 优先，缺失时按 `wbCreditSeed` 从当日 live 行汇总，北京时间自然日），中英双语，只有数值，不含百分比或进度条；`tone: 'neutral'`、`open: { view: 'panel' }`（点击打开 WorkBuddy 面板）、`refreshSeconds: 60`。没有登录账号时返回 `null` 不占位；读取失败被捕获并返回简短兜底（`WorkBuddy 积分` / `读取失败`，`tone: 'danger'`），不会让 `slot.item` 抛错。新增轻量 `wbCreditTodayLight()`（`src/34-live.js`）：只读内存 / 已存 `credit-daily`，必要时才读 `forward-live` 种子，不触发 `wbLiveInit`、不发请求、不写存储；`slot.item` 仅读 `wbListAccounts()` 与 `wbCreditTodayLight()`。
- 文档：`plugin.json` 中英文 `about` 增加「输入框下方」条目说明（英文 about 精简后仍 ≤ 4000 字符），`README.md` 同步。版本 0.4.15 → 0.4.16；同步 `plugin.json`、`package.json`、`src/00-core.js`、`scripts/preview.mjs` 与重新生成的 `sh.kettu/main.js`。新增 `test/statusbar-slot.test.mjs`。

## 0.4.15 — 2026-12-26（未发布）

- **P0 修复 QuickJS 2 秒事件时限崩溃**：长上下文（数 MB）流式聊天在插件宿主里同步超时导致插件被禁用。根因是 QuickJS 解释执行的逐字符循环：`wbEstimateTokens`（每字计数，2.7 MB 约 1.8–3.7 秒）在路由与聊天尝试里各算一次（同一事件内约 2 秒）、`wbForwardBytes`（逐字 UTF-8 字节统计）、`wbUnflag` 逐条正则替换，以及非流式 SSE 合并反复从头扫描增长字符串（O(n²)）。改为 ASCII 快路径 + 正则计数 `wbEstimateTokens`、正则精确 `wbForwardBytes`、单遍合并正则 `wbUnflagged`、有界签名哈希、共享上下文统计（每请求只算一次）、增量 SSE 行切分与增量 OpenAI/Anthropic 合并（`wbSseLines` / `wbJoinState` / `wbAnthropicJoinState` / `wbSseFeed`）以及大请求体大小判断短路；协议行为与既有测试不变。新增 `test/forward-stress.test.mjs`（多 MB 请求体、超长 SSE、巨型单行、bodyHandle、上下文公式、unflag 等价），并用真实 QuickJS 宿主脚本核对单步事件耗时由 >2000 ms 降至约 200–630 ms。
- **路由吊销与冷却展示（hub v2.8.8 对齐）**：401 + 12153/revoked 或 invalid_grant/refresh revoked 后自动把账号持久化为路由关闭并标注「会话已吊销」（`autoDisabled`），启动时归一化历史吊销账号；重新登录成功自动恢复（手动关闭的账号不会被打开），手动打开开关也清除标记。面板账号卡新增「路由冷却」行（冷却至何时 + 原因），概览/状态输出与 `accounts` 工具汇总冷却与暂停路由信息；`status` 原生视图新增路由冷却字段。
- **指纹对齐**：CLI 2.191.3 → 2.191.9（UA / CodeBuddy 同步），非 VSCode 的 X-Stainless-Package-Version 7.2.0 → 7.39.0（= WB_OPENAI_SDK），桌面国际版 5.13.4（build.app 同步）、CLI 2.185.0。桌面聊天头对齐兼容档：X-Agent-Core `agent-cli`、X-Client-Version/Platform/Product、X-Root-Request-ID、B3 四段 + traceparent、baggage；桌面与 CLI 聊天体注入 `cache_retention: "long"`（VSCode 保持原体；沙箱无 gzip 未做压缩）。续期请求补齐 X-Client-* 三件套与 traceparent/三段 b3/X-B3-*，X-Auth-Refresh-Source 国内 `workbuddy` / 国际 `plugin`；仅账号带真实 `deviceToken` 时透传 X-Device-Token，不伪造。
- **429 / 14017 试用未激活**：新增分类 `trial-not-activated`（识别顶层 / error.code / error.data.code / data.code 与 "trial version is not yet activated" 文案，默认 600 秒软冷却）；国际版账号命中时按 hub `activate_intl_trial` 链路按需激活（GET 海外注册页 → 缺地区时取白名单地区优先 SG 提交 → 复查注册页 → POST `/billing/ide/trial` 领一次性试用包，每 uid 600 秒冷却），成功后清除阻塞并重试同一账号一次，国际版聊天与非聊天中转循环均支持；失败原因记录日志。新增 `test/trial.test.mjs`。
- **受限账号定时签到暂停**：`restricted` 账号不再参与定时自动签到（定时任务同样暂停），仍允许面板/工具手动单账号签到与手动任务；新增测试锁住。
- **视频防重复扣费**：提交前在任务表同步占用 `submitting` 占位并落盘（计入并发上限 3 与未完成上限 20；重载读回为 `lost` 并提示可能已扣费）；同一参数指纹仍在进行（submitting / queued / running）的重复提交直接返回已有任务（202）；明确 4xx 拒绝移除占位，5xx / 网络 / 无法解析的 2xx 等结果不确定的提交保留 `failed` 任务并提示「提交结果不确定（上游可能已受理并扣费）」。新增 `test/media-video-dupe.test.mjs`。
- **任务进度原子落盘**：任务进度 checkpoint 将运行状态与任务记录合并写入单个 storage key `task-checkpoint`（一次 `storage.set`），每账号完成进度同样原子写入；任务结束时同步写入 `runstate` 并清除 checkpoint；插件重载时恢复未完成的 state + job 后标为「已中断」，过期的 checkpoint 不会覆盖已完成任务。新增 `test/task-checkpoint.test.mjs`。
- **默认保留免费 / 基础模型**：新增测试断言默认 `prefs.models` 为 `null` 时 /v3/config 的全部可用模型（含 rate 0 免费与低价基础模型）都写入供应商且不丢失。
- **状态页改为 Kettu 原生详情视图**：移除 `page: true` 的自定义 `page` 视图，改为原生 `status`（`kind: "detail"`，`page: true`，icon `sparkles`）；`view.data` 新增 `status`（只读快照：运行状态、实际转发地址、账号总数 / 可用 / 今日签到 / 积分合计 / 启用路由账号数、模型供应商注入状态、路由冷却、插件版本，中英双语，`refreshSeconds: 30`），`view.action` 处理 `refresh`（重新 `wbEnsureProviders(false)` + `wbBuildSnapshot` 并返回 notice）。保留 `panel` 自定义视图（`sidebar.page` 槽位 id `workbuddy`）、`live-usage` 侧栏视图及 `overview` / `live-usage-overview` 回退列表。新增 `test/status-view.test.mjs`。
- **文案口语化**：把「本机模型转发地址」的确认提示改为「待注入 / 还差一步，模型才能注入」，说明 Kettu 输入框没有保存按钮、在末尾加个 `/` 再点一下别处即自动注入（面板中英文、状态行未注入提示、插件设置说明、about、README 同步）。
- 版本 0.4.14 → 0.4.15；同步 `plugin.json`、`package.json`、`src/00-core.js`、`scripts/preview.mjs`、`README.md` 与重新生成的 `sh.kettu/main.js`。

## 0.4.14 — 2026-12-26（未发布）

- **实时任务列表**：新增 `src/31-tasks-live.js` 与面板「任务」页内嵌的实时任务列表卡片——打开任务页时每 15 秒只读拉取成长任务、小程序任务与运营活动任务（`/portal/activity/tasks`，星巴克协作 / 记者节福利），显示进度条、可领奖 / 可执行 / 需手动 / 已领奖状态、奖励与按账号汇总（能量 / 连登 / 猫猫）；失败按 `restricted` / `auth` / `rate` / `network` / `upstream` 分类，临时失败保留上次结果并标 `stale`；支持单任务「执行 / 领取」与活动任务「领取活动奖励」；新增只读智能体工具 `task_list`。
- **多协议中转端点**：新增 `src/36-media.js`（纯协议逻辑）与 `src/37-relay.js`，在同一本机监听上补齐 `/v1/messages`（国内版 Claude 模型 Anthropic 原生直通，去无签名 thinking、11159 去 thinking 重试一次）、`/v1/responses`（基础文本桥接，流式合成 `response.created / output_text.delta / completed`）、`/v1/images/generations`、`/v1/images/edits`、`/v1/videos`（提交 202 + `GET /v1/videos/{id}` + `POST /v1/videos/{id}/cancel` + `GET /v1/media/tasks`，任务表存 `media-tasks`，后台每分钟节流轮询未完成任务）、`/v1/audio/speech`（`/agenttool/v1/tts` SSE PCM → WAV / 24k PCM 重采样）、`/v1/audio/transcriptions`（`/agenttool/v1/asr` multipart `audio`，JSON base64 或原始音频输入）、`/v1/embeddings`（`/v2/embeddings`，`bge-m3`，11351 → 404）与 `GET /v1/media/models`。非聊天端点与聊天共用多账号路由、限流 / 余额 / 模型额度避让、401 续期一次、统一错误形状；账号级风控不换号，媒体 / 视频不自动重试重提；慢端点超过 20 秒先 `more:true` 应答再补写正文，避免超过 `network.request` 30 秒期限。
- **模型目录补齐**：`/v3/config` 解析新增媒体模型（按 `tags`：`text-to-image` / `image-to-image` / `text-to-video` / `image-to-video`，带 `videoGeneration`）、聊天模型推理档位 `efforts` / 默认档位、图片输入 `images`、企业 `custom:` 模型（含 `/console/enterprises/<id>/config/models`）；模型页新增「图片 / 视频 / 语音 / 嵌入模型」卡片（含固定服务模型 `workbuddy-tts`、`workbuddy-transcribe`、`bge-m3`）与聊天胶囊上的「图片 / 推理 N 档 / 企业」标记；Kettu `providers.register` 模型结构没有模态字段，非聊天模型不写入聊天供应商（`/v1/models` 仅列聊天模型，`/v1/media/models` 列全部）；新增设置 `media.models`（模型页开关，默认开；关闭只影响 `/v1/models` 的媒体/服务模型列出，当前 `/v1/models` 仍只列聊天模型，清单统一见 `/v1/media/models`）。聊天默认 effort 在小预算（`max_tokens ≤ 1024`）时不注入；路由识别 `11166` 离线模型码并按模型避让 7 天。
- **API Key 账号与企业模型**：面板「账号」页新增「添加 API Key」（`key.add`），按官方 CLI 口径发送 `Authorization: Bearer` + `X-API-Key` 与 `X-User-Id: anonymous_<末 8 位>`，不续期、不查积分、不参与签到与个人成长任务，只存账号存储；只有 `ck_` / `pt_` 开头的密钥读取 `/v3/config`；面板仅显示末 4 位。
- **鉴权与签到细节**：`12153` 仅在消息含 `revoked` / `invalid_grant` 时判为登录失效（与 Magpie 0.2.89 一致，`wbRouteRefusal` 同步）；长寿命令牌（≥ 20 天）提前续期（剩余 ≤ 10 天或签发满 1 天，失败按 1 / 2 / 4…30 分钟退避）；签到被安全检查拦截记为 `blocked`，当日自动签到跳过（结果仍显示为失败）。
- **实时记录与用量**：live 行新增 `kind`（chat / messages / responses / image / video / tts / asr / embedding）与数值字段 `outputChars` / `images` / `audioBytes` / `videoSeconds` / `embeddingCount`；`credit-daily` 新增 `byKind` 分类型累计；侧栏 `usage.poll` 新增 `byKind`。实时页行首显示请求类型标签。
- 文档：新增 `docs/upgrade-plan.md`（两参考仓库逐项差距分析、取舍、沙盒适配与分批计划）；更新 README、`plugin.json`（描述 / about / 标签 / 新工具 `task_list`）、`.kettu/listing.json`（一行简介与标签）、`scripts/preview.mjs` 演示数据。
- 版本 0.4.13 → 0.4.14；同步 `plugin.json`、`package.json`、`src/00-core.js`、`scripts/preview.mjs`、`README.md` 与重新生成的 `sh.kettu/main.js`。新增 `test/relay.test.mjs`（22 项）。

## 0.4.13 — 2026-12-26（未发布）

- 界面文案统一：WorkBuddy 面板里面向用户的「筛选」改为「查找」——模型页提示改为「可搜索和查找」、重置按钮改为「清除查找」、签到工具无可用账号提示改为「或在查找条件下不存在」；中英文 `plugin.json` 的 `about` 与 README 同步改为「查找」。仅改文案，不改功能。
- 版本 0.4.12 → 0.4.13；同步 `plugin.json`、`package.json`、`src/00-core.js`、`scripts/preview.mjs`、`README.md` 与重新生成的 `sh.kettu/main.js`。

## 0.4.12 — 2026-12-25（未发布）

- 视觉重绘 WorkBuddy 全部自定义 HTML 前端页面，统一为现代仪表盘设计系统：深色采用近黑中性灰分层（画布 `#0e0f12` / 卡片 `#15171a` / 下沉 `#101215` / 悬停 `#22262b` / 细边框 `#252a30`），浅色为对应的干净白灰分层；10–14px 圆角、1px 低对比细边框、系统无衬线与等宽数字、蓝色主强调色（`#4c8dff` / `#3b82f6`），数据分类色板（蓝 / 紫 / 青绿 / 橙 / 粉 / 黄）只用于图表与分类标签，品牌橙底鲸鱼标识保留。页面通过 `kettu.theme.mode`（回退 `data-theme` 与宿主 `--bg-app` 亮度）写入 `data-wb-theme`，深浅主题都好看。
- **会话右侧边栏「WorkBuddy 实时用量」（本次重点）**：重写 `sh.kettu/ui/live-usage.css` 与 `live-usage.js` 的界面。顶部标题 + 实时状态点 + 更新时间；今日积分主卡带大号数字、进行中胶囊与**按北京时间的 24 小时积分柱状图**（无积分时依次回退 Tokens / 调用次数，当前小时高亮）；今日调用（成功 / 失败分段条）、Token 汇总（输入 / 输出占比条 + 缓存胶囊）、账号（可用 `n/N` 分段条 + 转发端口状态）KPI 卡；用量分布改为**环形图 + 前 3 图例 + 占比条列表**（模型 / 账号可切换，保留真实字段）；最近请求流新增**状态筛选胶囊**（全部 / 成功 / 失败 / 进行中 / 限流，带数量），行悬停高亮、状态圆点与胶囊标签、空态 / 筛选无结果 / 错误态与重试均重做。刷新保持现有 2.5 秒 `usage.poll` 轮询与 `live` / `snapshot` 广播，并改为按区块签名增量挂载：数据未变时只更新时间与状态，不重建卡片、不闪烁，交互状态在轮询间保持。
- 只读 RPC `usage.poll`（`src/70-panel.js` 的 `wbSidebarUsage()`）新增由真实 live 记录派生的 `hourly`（今天 24 个北京时间小时的 `calls / ok / credits / tokens`）与 `hourlyRows`；不新增存储键、不新增后台定时器、不造假数据。`scripts/preview.mjs` 的演示桩同步派生该字段并补充早间演示记录。
- **完整面板（`panel.css` / `panel.js`）**：按同一设计系统重绘顶栏、胶囊页签、账号卡片、任务页、模型页（分组成员胶囊、筛选胶囊、路由配置）、设置、记录与实时页。账号页 KPI 卡改为独立卡片并新增可用 / 可路由 / 签到进度条与今日积分小时柱状图；实时页新增 KPI 卡进度条、**最近 24 小时请求堆叠柱状图**（成功 / 失败 / 进行中）与**模型分布环形图 / 图例**，请求路由、耗时拆解、上下文组成与请求列表保持原有功能与选择联动；新增 `panelHourly` / `liveHourly24` / `liveModelMix` 纯函数（来自真实 live 记录）。
- 性能补丁（同一 0.4.12）：`live-usage.js` 与 `panel.js` 的所有刷新触发路径（手动、定时器、`live` / `snapshot` 广播、登录轮询、可见性恢复）统一接入可见性闸门：页面隐藏时不发 `usage.poll` / `live.poll` / `login.poll`，不渲染推送或到达的在途回复、不触发 DOM / 动画，隐藏回复会清掉在途标记并在恢复可见时渲染一次、仅补一次刷新；可见时 `live-usage` 的突发广播在 120ms 内合并为一次静默刷新（在途期间最多一次尾随刷新），`panel.js` 的连续 `live` 推送在 80ms 内合并为一次渲染且 `live.poll` 带 5 秒在途释放与 400ms 最小间隔，正常静默刷新不再转动刷新图标，手动刷新才转动。新增 `test/ui-runtime.test.mjs`（真实脚本 + 伪 DOM / 时钟的隐藏 live/snapshot/在途回复/恢复/突发回归）与 `test/ui-dom.mjs` 测试替身。
- 测试：`test/live-usage.test.mjs` 新增 `usage.poll` 小时聚合（北京时间分桶、失败 / 进行中只计调用、忽略昨天行、空态 24 桶）断言；`test/ui-state.test.mjs` 新增 `panelHourly` 单测；版本断言与演示数据同步至 0.4.12。未改动转发、鉴权、任务或存储语义。
- 版本 0.4.11 → 0.4.12；同步 `plugin.json`、`package.json`、`src/00-core.js`、`scripts/preview.mjs`、`README.md` 与重新生成的 `.kettu/screenshots/*.png`（由 `npm run screenshots` 从新版预览渲染）；`.kettu/listing.json` 与 `locales.*.about` 未改。

## 0.4.11 — 2026-12-25（未发布）

- 会话右侧边栏新增独立的「WorkBuddy 实时用量」面板（`live-usage` 视图，`pane: true`，入口 `sh.kettu/ui/live-usage.html`），不再与左侧栏完整面板共用同一个视图：`panel` 视图去掉 `pane: true`，仍由 `sidebar.page` 槽位打开。新面板专为约 300–420px 宽的窄栏设计，包含顶部状态、今日已用积分主卡、三格读数（今日调用 / Tokens / 可用账号）、按模型或账号切换的用量分布排行条，以及自动跟随最新的最近请求流；中英文、浅深色、空态与错误态齐备，宽窄均不横向溢出。
- 新增只读视图消息 `usage.poll`（`src/70-panel.js` 的 `wbSidebarUsage()`）：复用 `forward-live`、`credit-daily`、账号与转发状态一次汇总出模型 / 账号分布、Tokens 汇总与最近 60 条请求；页面每 2.5 秒按需轮询并响应 `live` 广播，不新增后台定时器。提供原生兜底列表视图 `live-usage-overview`（`view.data`）。
- 完整面板（`panel.css`）整体加大纵向节奏：新增 `--s-v1/--s-v2/--s-v3` 间距变量，调大区块间距、卡片内边距与上下留白、列表行上下 padding、页签高度、表格标题与内容的间距、设置行 padding 等，保持工业风紧凑感与统一节奏。
- 版本 0.4.10 → 0.4.11；同步 `about`（中英文，会话侧栏入口说明改为新的独立实时用量面板）、README、`scripts/preview.mjs`（新增 `/live-usage.html` 预览与 `usage.poll` 演示桩）。未改动转发或业务逻辑。

## 0.4.10 — 2026-12-25（未发布）

- Marketplace 元数据：`homepage` 改为组织地址 `https://github.com/FJCPC-EDU`（`repository` 保持 `https://github.com/FJCPC-EDU/kettu-workbuddy` 以派生来源与「反馈问题」入口），同步 `.kettu/listing.json`。
- 重写 `locales.zh-CN.about` 与 `locales.en.about` 为 Markdown 排版（`##` / `###` 小节、加粗引导、列表、表格、行内 code），中英文内容对应，均低于 4000 字符上限。
- 仅元数据与关于页文本变更，不改功能逻辑；版本号 0.4.9 → 0.4.10。

## 0.4.9 — 2026-12-25（未发布）

- 消除转发日志中大量刷屏的宿主报错 `Host call "network.finish" failed: The handle is unknown, or what it stood for has ended`。根因：`network.listen` 以 `more:true` 响应时宿主用 `request.id` 作为 `network.finish` 句柄，调用方在读完终止事件后关闭连接即触发 `response.on("close")` → `streams.forget(id)`，此后再调用 `network.finish` 必然报「句柄未知」，而宿主对任何失败调用都会无条件记 error 日志。
- 收尾改为「终止帧缓冲 + 末次写入与 `network.finish` 紧邻发出」：读取循环把终止事件（`finish_reason` / `[DONE]`）及其后数据暂存，收尾时把最后一笔 `network.write` 与 `network.finish` 在同一宿主轮次内背靠背发出，使宿主先写完再结束、赶在调用方关闭句柄之前完成，正常聊天不再产生该报错；首帧、逐块转发、SSE/JSON 结束语义、usage/积分统计、活跃上报与实时记录保持不变。
- 已知断连（心跳或正文字节写入失败）时不再向已被宿主遗忘的句柄发出 `network.finish`，改由写入失败判定连接已断并关闭上游；仅「已完成投递后的收尾失败」保持成功不误报失败，而「最后一笔写入未能投递」仍计为失败，避免把未送达的响应当成成功。
- 新增/调整 `test/forward-lifecycle.test.mjs` 与 `test/live.test.mjs` 回归：句柄被遗忘时不再发起失败的 `network.finish`（`finishes` 不含该句柄）、末次写入与 `finish` 背靠背发出、已完成投递遇结束句柄仍计成功、末笔写入失败的响应计失败、持终止帧期间不再写心跳。

## 0.4.8 — 2026-12-25（未发布）

- 修复 Kettu 安装/重载失败：精简 `plugin.json` 的 `locales.zh-CN.about` 与 `locales.en.about`（均远低于宿主 `LISTING_ABOUT_CHARS = 4000` 上限），并同步精简顶层 `description`；在 `scripts/validate.mjs` 与 `test/listing.test.mjs` 增加 `locales.*.about` 与 `description` 长度校验。
- 新增账号「启用 / 不启用」状态切换：以 `prefs.routing.accounts[id].enabled` 为单一事实来源，在快照中挂出 `routingEnabled`，新增 `account.toggle` 消息保留原有 `order` / `weight` / `models` 配置；账号页卡片展示状态徽章与防连点切换开关、顶部统计区区分可用与启用路由数，并与模型页路由列表实时同步；`accounts` 工具与原生概览明确标示状态。
- 保证未启用路由的账号绝不接收会话转发（未指定版本时优先选择存在未过期且已启用路由账号的版本），同时每日签到、任务执行、余额刷新照常生效，并在 `wbTick` 中新增临期（30 分钟内）单飞静默自动续签，覆盖所有未过期账号。
- 更新中英文文案、演示预览数据与截图、离线回归测试及文档；本次未提交、推送、操作真实账号或触碰宿主/Marketplace。

## 0.4.7 — 2026-12-25（未发布）

- 统一同模型多账号路由：smart、order、drain、pace-drain、rotate、usage、pace、weight、fast、cheap、expiring、free-cheap、fit、free、manual。默认 smart；模型页胶囊、顺序 / 权重 / 手动账号及用户价格 / 容量 / 免费到期配置，缺数据明确说明。
- 串行选择与平滑 weight 支持并发，同轮工具调用有界 hash 粘性，新轮次推进；先过滤过期、禁用、空余额、冷却、模型与容量限制，不跨版本或更换身份。
- 频率 429、账号余额 14018 与模型额度 6004 分别持久避让，未知恢复不套短冷却。明确拒绝且无输出时最多尝试 8 个账号；网络不明、流中断和 403 不重放。网关 401 不误标过期，保留正常 invalid_token 刷新一次与明确撤销过期流程。
- 实时显示模式 / 候选 / 跳过 / 尝试 / 冷却，保持 200 条脱敏上限。默认跟随真正最新记录，实时按钮恢复跟随，历史、裁剪、清空和展开行为保持正确。
- 输入缓存从 usage 标准和兼容别名读取，有限非负数、正数不被 0 覆盖；live 上下文卡显示 cached / prompt 比例，区分 0、未返回和旧记录未知，不读 completion 缓存。
- 供应商开关移到模型页，自动签到 / 任务时段 / 技能分享 / 盲盒移到任务页，设置页保留通知；保存 / 重置按字段分区并串行合并。
- 增加离线路由、并发、额度、缓存、偏好与跟随回归，更新中英文文案、演示和截图。本次未提交、发布、安装、重载或操作真实账号。

## 0.4.6 — 2026-12-24

### 实时页：路由决策视图
- 「实时 / Live」页在紧凑请求列表上方新增只读的路由决策视图（单页纵向，不分栏）：请求路由流程（KETTU / 客户端 → 模型 → 版本 → 账号 → 结果）与该请求摘要（时间 · 耗时 · HTTP · tokens · 积分）、7 项 KPI（请求数 / 成功 / 失败 / 进行中 / 成功率 / 平均耗时 / 累计积分）、选中请求的耗时拆解堆叠条与阶段明细（准备·路由 / 上游连接 / 首字节 / 流式输出 / 完成总耗时，失败标出失败阶段）、上下文窗口组成（系统提示词 / 工具定义 / 工具结果 / 对话内容 的估算 token 堆叠条与图例）。
- 点击列表行会切换选中请求（默认选中最新运行中或最新一条）并展开详情，上方四块随之刷新；筛选、清空、2 秒刷新与旧详情字段保留。中英文、浅深色与 390px 窄屏（流程纵向堆叠）同步适配。
- 转发时记录阶段耗时 `tPreparedMs`（路由与包装完成）、`tOpenMs`（上游响应头返回）、`tFirstByteMs`（首个上游数据）、`tEndMs`（总耗时，等于 durationMs）；记录请求上下文组成 `context`（`system / tools / toolResults / conversation / total / estimated / messageCount / toolCount`），只保存估算 token 数字与条数，不保存对话正文。估算口径：CJK 字符约 1.5 字符/token，其余约 4 字符/token；有上游 `prompt_tokens` 时并列对照。旧记录缺字段时显示占位。

### 打开面板更快
- 首屏不再空白：`panel.html` 去掉硬编码 `v0.1.0`，页面加载即渲染顶栏、页签与加载占位，再等 `hello` 快照到达。
- 快照构建并行读取相互独立的 storage（prefs / 账号 / 登录 / 任务 / 供应商 / 日志 / 实时），实时行脱敏复用一次账号读取（`wbLiveSafeRows(rows, accounts)`），取消每行一次的串行读取；`hello` 快照只带最近 50 条实时记录，打开实时页后由 `live.poll` 拉取完整 200 条。
- 转发中间阶段的 `forward-live` 写盘合并节流（开始与结束时立即写），状态栏 `status.set` 仅在文字变化时更新。

### 账号页：今日已用积分（合计）
- 账号页统计条新增「今日已用积分（合计）」，按北京时间自然日累计成功转发返回的积分（`upstream` 上游返回与 `balance-delta` 余额差估算均计入并标注含估算值），失败请求不计；累计保存在独立存储 `credit-daily`，跨天自动重置，清空实时列表或超过 200 条窗口不丢当日累计。旧数据首次启动时从当日实时记录填充一次，不重复计算。

## 0.4.5 — 2026-12-24

- 恢复 VSCode 身份的官方监控时间戳请求头 `monitor_promptPrepareStartTime` 与 `monitor_httpSendTime`（聊天及带模型的转发请求发送毫秒时间戳字符串，辅助目录/上报仍不带）。
- 插件声明新增 `network:*` 权限：Kettu 宿主据此改用 `ANY_HEADER_NAME` 规则放行下划线请求头名；插件实际仍只向 WorkBuddy 官方域名发请求。同步更新 manifest 说明、`scripts/validate.mjs` 权限白名单与 README。
- 身份测试恢复对两个监控头的断言，出站请求头名校验对齐 `network:*` 规则并断言 manifest 声明了 `network:*`。未提交、未安装或重载插件，真实账号验证留待父会话。

## 0.4.4 — 2026-12-24

- 修复 VSCode 身份转发被 Kettu 宿主拒绝：移除域名白名单网络权限下不合法的 `monitor_promptPrepareStartTime` / `monitor_httpSendTime` 下划线请求头，保留 `X-Model-ID` 及其它合规头，不增加 `network:*` 权限。
- 账号卡片的身份/UA 切换改为桌面端 / VSCode / CLI 胶囊按钮，提供选中态、悬停与键盘焦点反馈、切换中禁用和无障碍分组/按下状态；国内 CLI 风险描边与按钮下方提示继续保留，适配窄屏。
- 身份测试覆盖国内/国际、三种身份及个人/企业账号的实际出站头名和字符串值校验；更新版本、README、预览及截图。未安装或重载插件，真实账号验证留待父会话。

## 0.4.3 — 2026-12-24

- 修复调用方正常读完响应并关闭连接后，`network.finish` 因句柄已释放而将成功误报为失败的问题；完整流式与非流式响应继续计入成功并执行后续活跃上报，收尾错误不覆盖原始上游错误。已写完完成事件后的心跳关闭竞争不再取消上游；真正的截断、读写失败和 SSE 错误仍记失败，实时记录在响应泵 finally 中结束。
- 「实时 / Live」改为紧凑列表：按列展示模型、状态、时间、耗时、路由、结果、tokens 与积分，点击整行展开完整详情；保留统计、状态查找、清空与 2 秒刷新。窄屏自动折行，中英文及浅深色主题同步适配。
- 增加收尾句柄异常、原始错误保留、心跳竞争与成功活跃上报的离线回归测试，更新演示数据和实时页截图。未重载宿主或操作真实账号，留待父会话验证。

## 0.4.2 — 2026-12-24

### 每账号转发身份
- 新增持久账号身份 desktop / vscode / cli，默认桌面端；面板账号卡片可切换，快照与 accounts 工具显示身份，下一次转发生效。续期、刷新与同账号重新登录保留选择，移除账号随对象清理。
- 参考 workbuddy2api-hub 的 wb_identity.py，按身份构造整套匹配的 UA、X-IDE-*、专用头、B3 与会话 ID，覆盖聊天、400 纠错重试、目录与国际版上报；VSCode 国内版使用 www.workbuddy.cn。桌面端保留现有 5.13.2（国内）/5.12.5（国际）及其 CLI 版本。
- VSCode 使用 VSCode 1.151.1 / CodeBuddy 4.12.44272834；独立 CLI 使用 2.191.3 / SDK 7.2.0。VSCode 不混入桌面/CLI 的 X-Stainless-*、runtime/core、root 或 traceparent；CLI 使用匹配的 root、privacy 和 B3/traceparent 规则。
- 国内版选 CLI 时显式标注风控/强制重新登录风险；不因 429 或其它失败自动切换身份。签到、积分与成长任务继续使用原有客户端方式。
- 沙箱仍不做 gzip，也不注入 CLI cache_retention 或改写现有聊天正文协议；只实现身份请求头，真实客户端的网络栈与设备 SDK 不在本插件内模拟。未操作真实账号或重载宿主，留待父会话真号验证。

## 0.4.1 — 2026-12-24

### 过期通知、CLI 对齐与实时请求
- 账号首次过期发送按账号去重的系统通知，正文含账号、版本与脱敏原因；遵守 notify 开关，重新登录后重置，删除账号时清理。覆盖无续期令牌、续期过期/被拒、已有过期状态、signInGone 与聊天 401，临时网络错误不误标过期。
- 对照官方 sign/cliAgent/chatHeaders/liveModels/sendReports/meterAsked/checkinAgent 核对双版本头部。修正 config 的 Accept 并移除成长中心网页头；签到 UA 改为官方 Electron UA；聊天首次发送、续期及 400 重试继续构造完整请求头，不透传调用方鉴权。
- 新增「实时 / Live」页签：最近 200 条转发的阶段、路由账号、HTTP/结果、耗时、tokens、积分来源；只保留受限的脱敏元数据，不存对话正文或凭据。支持状态查找、展开、清空、中英文与窄屏。
- live 记录经独立队列持久化和阶段广播，hello/live.poll 恢复页面；重新加载后将残留进行中记录标为中断。余额差仅作估算，无数据时显示「积分未返回」。
- 补充过期通知、双版本请求头与实时生命周期离线测试；更新演示和两张实时页截图（截图总数 8）。此次未操作真实账号或重载宿主，协议改动仍待真号验证。

### 模型目录
- 移除运行时的内置静态模型表（原国内版 / 国际版模型列表）与「新模型」id 硬编码；模型列表只来自已登录账号真实读取的 `/v3/config` 目录（`isNew` 只取配置里的 `badge:new`）。
- 登录后仍立即读取一次目录；此后每 **60 分钟**（`WB_CATALOG_TTL_MS = 60 * 60 * 1000`，从上一次尝试读取起算）由后台每分钟唤醒自动重新读取，到期才会触发刷新，失败不会每分钟重复请求上游。
- 读取失败时不再写入内置假模型：从未成功读到目录时写入占位模型 `workbuddy-catalog-error` 并在面板显示错误与「重试 / 同步模型目录」按钮；已有上次成功读取的真实目录时继续使用该真实缓存，面板标记「目录刷新失败」并显示原因，下一次 60 分钟窗口自动重试。同步失败时面板提示错误而不是成功。
- 面板「模型」页去掉「模型来源 / 内置列表」静态文案，改为显示目录读取时间、下次自动刷新时间与每 60 分钟自动刷新说明；目录移除所选模型且无剩余时沿用 `workbuddy-no-model` 占位语义。
- 转发层不再依赖静态模型表：国际版 `growthEvent` 与 `/v2/report` 的模型显示名取当前 `/v3/config` 目录，取不到时使用模型 id；`GET /v1/models` 读取失败时只返回能读到的目录（不回退内置列表）。
- 更新离线测试：覆盖 60 分钟到点刷新、未到点不刷新、失败后保留真实缓存/标记错误/下个窗口重试、选中模型消失后的占位语义、同步失败提示与转发层无静态兜底。

## 0.4.0 — 2026-12-24

### 转发生命周期修复
- 移除连接异常后改用 `network.fetch` 再发送一次聊天的回退；保留失败阶段，避免重复消费与覆盖 EOF 错误。
- 流读取失败或缺少完成标记时返回明确的流内错误，关闭上游；客户端断开后取消读取，完成响应后才进行活跃上报。
- `stream:false` 使用监听的延续响应返回一个 JSON，避免聚合耗时占满宿主 30 秒处理期限；等待上游响应头超过 25 秒时显式返回 504，关闭迟到连接。
- 请求体统一按 UTF-8 计数，最多 4 MB，超限返回 413；大工具历史通过 `network.start/write/finish` 分块上传。
- 上游 429 保留 `Retry-After`，解析出的错误消息同样脱敏；新增 12 个生命周期回归用例。
- 父会话正式重载后，修复实例的真实流式、非流式与官方 Claude 桥接工具历史请求均通过；源码生成内容、构建文件与安装脚本 SHA-256 一致。历史 502 EOF 的单一触发原因仍未确认，较大请求、慢回答及断开路径仍仅有离线覆盖。详见 `docs/502-eof-diagnosis.md`。

### 面板与设置
- 面板「模型」页的模型选择改成 WorkBuddy 模型选择页的样式：按模型开发商（DeepSeek / Qwen / 月之暗面 / 智谱 / MiniMax / 小米 / 阶跃星辰 / 其他）分组，模型以胶囊按钮展示，**点选**即可切换是否写入 Kettu（不再用复选框）；名称旁显示开发者、倍率（如 `0.11×`）、上下文（`1M`）以及 `新` / `限时` / `免费` 标记，悬停可看说明与优惠详情。
- 新增搜索框（按名称 / ID / 说明即时过滤，不丢焦点）、筛选页签（全部 / 仅所选 / 每系最新 / 仅免费）、全选 / 全不选与底部「收起列表 / 展开列表」。
- 模型目录解析 `/v3/config` 的更多字段：`credits` 倍率、`modelPromotions`（含每日时段与起止日期，按当前北京时间判断是否生效）、`tags` 的 `badge:new` 新模型标记、描述与上下文；写入 Kettu 供应商的模型仍保持精简结构（id / name / contextWindow / maxOutputTokens / reasoning）。
- 升级后首次启动会自动重新读取一次旧版缓存里缺少元数据的模型目录。

## 0.3.0 — 2026-12-24

### 面板与设置
- 所有日常设置（自动签到与时间、自动任务与时段、技能分享、Buddy 盲盒、系统通知、是否注入模型供应商）从插件页移到左侧栏 WorkBuddy 面板的「设置」页，保存在插件存储 `prefs` 中；插件页只保留一个预填好的「本机模型转发地址」（`relay_origin`，见下）。
- 新增面板「模型」页：按版本列出全部模型（模型 id + 名称），可逐项勾选、全部 / 全不选；只把勾选的模型写入 Kettu 供应商（`prefs.models[site]`：`null` = 全部，数组 = 只选这些，`[]` = 用占位模型）。
- 修复面板页签与隐藏提示条仍然显示的问题（`[hidden]` 被 `display:flex` 覆盖）。
- 顶栏与侧边栏按钮改用 WorkBuddy 鲸鱼 logo（`assets/icon.png` / `sh.kettu/icon.svg`），图标底色与顶栏标记使用 Kettu 的狐狸橙主题色（`--attention-dot`，深色模式自动跟随）。

### 模型注入与转发
- 安装即注入：插件启动就在固定端口 `57675` 开启本机 OpenAI 兼容监听（被占用时退回空闲端口），并立即向 Kettu 注册「WorkBuddy (国内版)」与「WorkBuddy AI (国际版)」模型供应商；未登录时使用占位模型 `workbuddy-login`。
- 登录账号后自动读取 `/v3/config` 模型目录（失败回退内置列表）并写入供应商；移除最后一个账号时回到占位模型；再次登录或切换账号自动重新同步。
- 删除两个 API Key 设置（`api_key_cn` / `api_key_ai`）：转发模式不需要 Key，使用已登录账号令牌鉴权。
- 「本机模型转发地址」（`relay_origin`，type url）默认预填 `http://127.0.0.1:57675`。Kettu 的 `network.custom` 只允许**用户保存过**的 url 设置里的本机地址，且 url 设置不能由脚本或助手代写，所以第一次需要用户在插件页保存一次这个预填地址；保存后自动注入，之后端口固定、无需再填。未确认前面板「模型」页显示黄色提示。
- 转发层 `src/35-forward.js` 按 Magpie 官方 WorkBuddy 插件请求格式重写，详见 0.2.x 条目。

## 0.2.0 — 2026-12-24

- 重写转发层为 Magpie 官方 `packages/workbuddy` 请求管线的移植：`sign()` + `chatHeaders()` + `X-Stainless-*`、稳定 `idFor` 会话 / 轮次 ID、`systemOn()`（默认系统提示词、通道敏感词改写、`max_completion_tokens → max_tokens`、`developer → system`、`reasoning_content → reasoning`、内容部件归一化、Kimi K3.1 Pro 空调用占位）、`fitTools()`（`fitSchema` / `fitShape` / `objectRoot` / `typeUnions` / 工具名映射）、`normalizeToolChoice()`、`withDefaultEffort()`、国际版 `extra_vars.growthEvent`、400 重试（逗号改写 / 系统提示词移入用户消息 / 签名块 / 工具结果顺序）、回答清理与国际版 `/v2/report` 活跃上报。
- 本机 OpenAI 兼容监听 `network.listen`：`/v1/chat/completions`（流式与 `stream:false` 聚合）、`/v1/models`、`/health`；`model` 支持 `workbuddy:<id>` / `workbuddy-ai:<id>` 前缀或路径 `/v1/cn/…`、`/v1/intl/…`。
- 新增 0.2.x 对齐测试与转发测试。

## 0.1.0 — 2026-12-24

- 首个版本：WorkBuddy 国内版与 WorkBuddy AI 国际版多账号浏览器登录与自动续期、每日签到（单个 / 一键 / 定时）、成长任务（接取、上报、领奖，含小程序顺序任务）、补领、连登活跃、夜猫子任务、猫猫旅行、连登福利（补签卡 / 档位兑换 / 抽奖 / 新手礼包 / 官方补偿）、Buddy 盲盒与技能分享（默认关闭）。
- 左侧栏 WorkBuddy 页面与会话右侧边栏面板（同一自定义视图，原生列表回退），4 个智能体工具：`accounts`、`checkin`、`run_tasks`、`status`。
- 任务引擎与事件形状参考 magpie-workbuddy-plus，登录、续期与签到参考 magpie-community/plugins 的 WorkBuddy 插件。
