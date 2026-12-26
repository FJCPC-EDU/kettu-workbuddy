<p align="center">
  <a href="https://github.com/FJCPC-EDU/kettu-workbuddy"><img src="./assets/icon.svg" width="96" height="96" alt="kettu-workbuddy 图标"></a>
</p>

<h1 align="center">kettu-workbuddy</h1>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.5.1-1f6feb" alt="版本 0.5.1">
  <img src="https://img.shields.io/badge/license-MIT-3da639" alt="MIT 许可">
  <img src="https://img.shields.io/badge/Kettu-plugin-ff7a1a" alt="Kettu 插件">
  <img src="https://img.shields.io/badge/Kettu-%E2%89%A50.1.98-555555" alt="要求 Kettu 0.1.98 及以上">
</p>

<p align="center">把 <b>WorkBuddy</b>（腾讯 WorkBuddy 国内版，<code>copilot.tencent.com</code>）与 <b>WorkBuddy AI</b>（国际版，<code>www.workbuddy.ai</code>）接入 Kettu 的插件。</p>

<p align="center">版本 0.5.1 · <a href="./CHANGELOG.md">更新日志</a> · <a href="https://github.com/FJCPC-EDU/kettu-workbuddy">仓库</a> · <a href="https://github.com/FJCPC-EDU/kettu-workbuddy/issues/new">反馈问题</a></p>

- **多账号登录、启停与自动续签**：在面板里选择国内版 / 国际版添加账号，浏览器完成官方登录页后自动收取令牌；支持同时登录多个账号（个人、团队 / 企业、双版本），令牌临期自动静默续签。每个账号可随时切换「启用 / 未启用」状态：未启用路由的账号绝不接收会话转发，但照常执行每日签到、成长任务与临期自动续签。
- **每日签到**：读取签到活动状态，未签到且活动开启时领取每日积分；支持单个账号签到、一键全部签到和每天定时自动签到。
- **成长任务、活动任务与福利**（做任务逻辑参考 [sabercomo/magpie-workbuddy-plus](https://github.com/sabercomo/magpie-workbuddy-plus) 与 [workbuddy2api-hub](https://github.com/workbuddy2api-hub)）：成长任务（接取 → 上报事件 → 核对进度 → 领奖，含国内版小程序顺序任务、`first_buddy` 领养链）、**运营活动任务**（对话 / 专家 / 技能 / 灵感 / App 对话，达标自动领奖；邀请好友保持手动）、补领、连登活跃、夜猫子任务（23:00–08:00）、猫猫旅行、连登福利（补签卡、档位兑换、成长抽奖、新手礼包、官方补偿）、Buddy 盲盒与技能分享（后三者默认关闭）。
- **模型注入与转发**：插件安装即在本机开一个 OpenAI 兼容监听（`network.listen`，固定端口 57675），把 WorkBuddy 注册为 Kettu 模型供应商（未登录时是占位模型）；登录后自动写入真实的模型目录并每 60 分钟重新读取一次（没有内置模型列表），可在面板里点选要暴露给 Kettu 的模型。用户向该模型发消息时，插件用已登录账号的令牌把请求按 Magpie 官方 WorkBuddy 插件的格式包装后再发到 WorkBuddy，并原样转发回答（细节见下文「模型注入与转发」）。
- **自己的面板**：左侧栏有 **WorkBuddy** 完整页面（`sidebar.page` 槽位，使用 WorkBuddy 鲸鱼 logo，含「账号 / 用量 / 任务 / 模型 / 设置 / 记录 / 实时」七个页签）；会话右侧边栏的「Plugins → WorkBuddy 实时用量」是**独立设计**的窄栏面板（`live-usage` 视图 `pane: true`），只展示今日已用积分（含按小时柱状图）、调用 / Tokens / 账号 KPI 卡、按模型 / 账号的用量分布（环形图 + 占比条）与带状态查找、自动跟随的最近请求流，不是完整面板的裁窄版本。两处页面共用统一的现代仪表盘设计系统（暖黑分层画布、细边框、10–14px 圆角、蓝色主强调色、等宽数字），浅色 / 深色主题随宿主切换。无法显示自定义页面的客户端会看到原生列表「WorkBuddy 概览」「WorkBuddy 实时用量概览」。插件自己的「设置 → 状态」页自 0.4.15 起改为 **Kettu 原生详情视图**（`status`，`page: true`）：按界面语言显示运行状态徽标、账号 / 可用 / 今日签到 / 积分合计 / 已启用路由账号、模型供应商注入状态（国内版 / 国际版各已注入模型数或未注入 / 待确认）、路由冷却摘要与插件版本；卡片内不再有任何按钮（自 0.4.18 起去掉「打开 WorkBuddy 面板」「刷新状态」），由 Kettu 在卡片下方画顶层的「打开 WorkBuddy 面板」动作、每 30 秒通过 `refreshSeconds` 自动刷新；只读已有快照缓存，不做慢请求。
- **输入框下方积分条**：WorkBuddy 在 Kettu 输入框下方提供一个状态条条目（`statusbar.item` 槽位 id `credits-summary`，无需额外权限）：显示所有账号的**总剩余积分**与**今日已用积分**（北京时间自然日，与面板「积分合计」「今日已用积分（合计）」同一口径；只读内存 / 缓存数据，不发网络请求，不含百分比或进度条；每 60 秒重问一次）。`text` 放剩余积分（中文 `剩余 11521.68`、英文 `left 11521.68`，不带 WorkBuddy 前缀，未知积分 `—`，按宽字符 2 的单位截断到 ≤18 以适配 Kettu 130px 标签宽度），`value` 放今日已用（中文 `今日已用 365.38`、英文 `used today 365.38`，超长先退 `今用` / `used` 再截断数字，始终 ≤24 字符），`tone: 'success'` 让 Kettu 把 `value` 染绿（图标同色是宿主行为，剩余在 `text` 中保持白色），不使用任何 emoji / 圆点；该条没有重置或充值时间，因此不返回 `detail`，悬停只保留 Kettu 自带的文字与插件名。读取失败兜底为 `text: 读取失败` / `Unavailable`、`value: —`、`tone: 'danger'`。账号页工具栏「添加 API Key」后有一个与同排按钮等大、同圆角同字号的「固定到输入框下方」/ "Pin under composer" 开关（`btn ghost` + 状态圆点，默认开启，保存在插件存储 `prefs`；关闭后 `slot.item` 返回 `null` 并立即用 `ui.setItem` 清空已显示的条目；重新开启时恢复并立即刷新一次条目）。没有登录账号时不占位；点击打开 WorkBuddy 面板。

登录与签到流程参考 [magpie-community/plugins · packages/workbuddy](https://github.com/magpie-community/plugins/tree/main/packages/workbuddy)。

---

## 架构与数据流

```mermaid
flowchart LR
  subgraph K["Kettu 宿主"]
    UI["WorkBuddy 面板<br/>账号 / 任务 / 模型 / 设置 / 记录 / 实时"]
    AG["智能体<br/>accounts · checkin · run_tasks · status"]
    PV["模型设置 → 模型供应商<br/>WorkBuddy (国内版) / WorkBuddy AI"]
  end

  subgraph P["kettu-workbuddy 插件（QuickJS 沙箱）"]
    STORE["插件存储<br/>账号令牌 · prefs · 任务记录 · forward-live"]
    AUTH["登录与令牌续期<br/>20-auth / 33-identity"]
    TASKQ["任务引擎与定时<br/>30-events / 32-campaign / 50-tasks / 65-jobs"]
    RELAY["本机转发监听<br/>127.0.0.1:57675<br/>35-forward"]
  end

  subgraph W["WorkBuddy 官方 API（仅这些域名）"]
    CN["国内版<br/>copilot.tencent.com<br/>www.workbuddy.cn / www.codebuddy.cn<br/>open.workbuddy.cn"]
    INTL["国际版<br/>www.workbuddy.ai"]
  end

  UI -- "ui.message / prefs" --> STORE
  UI -- "打开登录页" --> AUTH
  UI -- "手动任务 / 签到" --> TASKQ
  AG --> AUTH
  AG --> TASKQ
  PV -- "OpenAI 兼容请求<br/>/v1/chat/completions" --> RELAY
  RELAY -- "取令牌" --> STORE
  RELAY -- "按官方格式包装后转发" --> CN
  RELAY --> INTL
  AUTH <--> CN
  AUTH <--> INTL
  TASKQ <--> CN
  TASKQ <--> INTL
  RELAY -- "寄存器 / 事件（脱敏）" --> STORE
```

插件运行在 Kettu 的 QuickJS 沙箱中：所有网络请求经 `kettu.call('network.fetch', …)` 发出，只允许访问上面列出的 WorkBuddy 官方域名；浏览器登录由 `system.open` 打开。模型请求永远不会离开本机直达上游——它先进入插件在本机开的 OpenAI 兼容监听（`127.0.0.1:57675`），由插件换成已登录账号的 OAuth 令牌并补齐官方客户端的请求头与包装后再转发。

## 界面截图

> 以下截图由 `npm run screenshots` 用演示数据渲染（浅色 / 深色 / 手机宽度），账号、模型、积分与记录全部为虚构数据。

| 实时（Live） | 账号 |
| :---: | :---: |
| ![实时页：最近 200 条转发记录、统计与查找](.kettu/screenshots/live.png) | ![账号页：多账号、积分、签到与转发身份](.kettu/screenshots/accounts.png) |
| **实时页** —— 路由决策视图（请求路由、KPI、24 小时请求柱状图、模型分布环形图、耗时拆解、上下文组成）与紧凑请求列表，不存对话正文。 | **账号页** —— 国内版 / 国际版多账号、积分余额、今日已用积分（含小时柱状图）、每日签到、过期状态与每账号转发身份。 |
| **模型** | **任务** |
| ![模型页：按开发商分组的点选胶囊与查找](.kettu/screenshots/models.png) | ![任务页：执行全部、成长任务、猫猫旅行与连登福利](.kettu/screenshots/tasks.png) |
| **模型页** —— 按开发商分组、搜索与查找（全部 / 仅所选 / 每系最新 / 仅免费），点选胶囊决定 Kettu 能看到哪些模型。 | **任务页** —— 执行全部 / 成长任务 / 补领 / 猫猫旅行 / 连登福利 / 夜猫子 / 单任务，带进度条与结果记录。 |
| **设置** | **深色主题** |
| ![设置页：系统通知开关](.kettu/screenshots/settings.png) | ![深色主题下的 WorkBuddy 面板](.kettu/screenshots/dark.png) |
| **设置页** —— 系统通知；自动签到与任务选项在任务页，供应商注入与路由在模型页。 | **深色主题** —— 所有页签沿用同一套深色分层调色板（近黑画布 / 分层卡片 / 蓝色强调色），随宿主浅色 / 深色外观切换。 |

<p align="center">
  <img src=".kettu/screenshots/mobile.png" width="240" alt="手机宽度下的 WorkBuddy 面板">
  <img src=".kettu/screenshots/live-mobile.png" width="240" alt="手机宽度下的实时页">
</p>

<p align="center"><sub>手机 / 窄栏宽度：完整面板适配宽（左侧栏页面）与窄宽度，表格自动折行并收起次要列；会话右侧边栏使用独立的「实时用量」面板（见下）。</sub></p>

### 0.5.1 实时记录写盘限容与失败退避（修复 `forward-live` 写盘刷屏）

- **根因**：Kettu 宿主把一次 `kettu.call` 的参数编码为一个 JSON 数组，超过 1 MiB（`PLUGIN_MESSAGE_LIMIT_CHARS = 1048576` 字符）即抛 `The arguments are too large`。`storage.set 'forward-live'` 把整个实时数组塞进这一次调用，0.4.24 起「保留条数」可设到 2000，而一行实际约 1.3 KB（其中路由 trace 的 `skips`/`attempts` 约占 500 B），实测本机 791 行已到 1,048,397 字符、只剩 179 字符余量，再追加一行就超限。写入失败后没有任何退避：每次请求的 route / open / response / 完成都再次全量写盘并失败，日志里每分钟数十到上百条 `storage.set forward-live failed: The arguments are too large`（0.5.0 重载后 15 分钟 1029 条）。
- **写前限容**（`src/34-live.js`）：写 `forward-live` 前先按 `liveLimit` 截行，再按 UTF-8 字节从最旧行丢弃直到整个值 ≤ 900,000 字节（含 `["forward-live",…]` 包装；保守低于宿主 1 MiB）；单行超过 8,000 字节时依次压缩（路由 `skips`/`attempts` 各保留首/尾 5 条 → 截断长文本字段 → 只留路由摘要 → 去掉 `routing`/`context` 细节对象），正常小行原样落盘。页面推送（`ui.postMessage`，宿主同样限 1 MiB）也用同一预算：`live` 广播 / `live.poll` / `live.limit` ≤ 900 KB，快照里的 `live` ≤ 500 KB，侧栏用量 `rows` ≤ 600 KB；`liveLimit` 设置照常生效（内存与页面条数不变，落盘按预算裁剪）。
- **失败退避**（`src/10-store.js`、`src/34-live.js`）：`storage.set 'forward-live'` 失败后进入指数退避（5 s → 10 s → 20 s → 40 s → 80 s → 160 s，上限 5 分钟）：退避期间各阶段写盘一律跳过且只排一次到期重试，不随每个阶段重复失败/刷日志；写入成功即清零。`live.clear` 与 `live.limit` 的显式写入不受退避阻挡（`force`）。
- **兼容**：Tier 3（原生伴随程序、自动局域网 IP、固定地址 `/workbuddy`、本地文件导入）、`quota-usage`、任务执行与实时页字段全部不变；原 2000 行/缓冲/页面行数逻辑与既有测试保持。新增 `test/live-051.test.mjs`（模拟宿主 1,000,000 字符上限：2000 行超限值写前裁剪到 ≤900 KB、旧行丢弃、最近行保留、单行过大被压缩、正常小数据不变、`liveLimit` 生效、失败退避 5/10/20 s 与成功后重置、`live.clear` 不被退避阻挡）。
- 版本号升到 0.5.1（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、`native/cmd/kettu-workbuddy/main.go`、`sh.kettu/ui/panel.js`、README / CHANGELOG / 测试）；`plugin.json` 中英文 about 保持 ≤ 4000 字符。

### 0.5.0 Tier 3 原生型升级：自带 Go 伴随程序、自动局域网 IP、固定地址与本地文件导入

- **原生伴随程序（`native` 高权限）**：随包附带 `sh.kettu/bin/kettu-workbuddy-win32-x64.exe`（Go，无 cgo，约 7 MB，源码在 `native/`，MIT；`node scripts/build-native.mjs` 可交叉编译 win32-x64 / linux-x64 / darwin-arm64 / darwin-x64），经 Kettu 原生程序通道（stdin/stdout JSON 行：`hello` 握手、`reply` 按 id 关联、`native.exited` 退出事件）与脚本互通。`plugin.json` 的 `native: { source, start: "demand", headless: true, programs: [...] }` 由 Kettu 在安装/重载时复制程序并列出「自带程序」提示；用户需同意 `native` 权限，之后更新若更换程序会再次等待用户同意。伴随程序**不接触任何账号令牌或用户密钥**：脚本只把监听器源地址与监听器密钥（内存中）交给它用于反代。
- **自动读取本机局域网 IP（补齐 0.4.26 妥协）**：`info` 枚举网卡返回主局域网 IPv4 + 全部私有 / CGNAT / 链路本地 IPv4（网卡名、掩码，物理网卡优先、APIPA 与虚拟网卡靠后）与主机名/OS。设置页不再要求手填 `prefs.access.lanIp`：快照 `access.lanIp` 自动取伴随程序主 IP（`lanIpSource: "native"`），`access.lanIps` 列出可切换的多网卡（点胶囊切换即写入手动覆盖），面板有「重新探测」；手动填写仍保留为覆盖（`lanIpSource: "manual"`，留空或 `access.save { auto: true }` 恢复自动）。检测结果缓存在内存（10 分钟）与插件存储 `native-state`（只存 IP/网卡名，不含密钥），脚本重载后立即显示。伴随程序不可用 / 旧版 Kettu / 启动失败时自动降级回 0.4.x（手填 IP）。
- **固定地址无随机段（补齐 0.4.26 妥协）**：`prefs.access.lan` 开启且已检测到局域网 IP 时，伴随程序在监听器端口上只绑定**真实局域网 IPv4**（`127.0.0.1:<端口>` 仍是 Kettu 监听器，同端口各绑一个地址，Windows 实测可共存），把 `http://<LAN-IP>:57675/workbuddy/v1/...`、`/workbuddy/mcp`、`/health`、`/u/...` 等路径原样转发到 Kettu 监听器，并在内部加上监听器密钥头 `X-WB-Relay-Secret`、真实客户端地址 `X-Real-IP`/`X-Forwarded-For`；支持流式 SSE 逐块刷新、4 MB 请求体上限（超限 413）、仅放行回环/私有网段来源。`/workbuddy/v1/...` 与 `/workbuddy/mcp` 仍由脚本校验用户密钥（Bearer / X-API-Key，缺/错 401）；脚本对带正确密钥头的请求按 `X-Real-IP` 还原真实来源（伪造头无效），所以经反代从局域网访问原始 `/v1/...` 与 `/mcp` 同样必须带用户密钥；回环调用不受影响，Kettu 注入的供应商与自动注册的 MCP 仍走监听器。旧 `/<监听器密钥>/workbuddy/...`、`/u/v1/...` 与 `/health` 全部保持兼容。关闭局域网访问即停止反代、不占用任何端口（宿主的「允许局域网访问」开关只控制 Kettu 监听器本身是否绑定 `0.0.0.0`，不控制伴随程序的反代；脚本读不到该开关，建议两处都打开，仅开本开关时只有伴随程序固定地址对外可用）。
- **本地账号文件导入（`account.importPath`）**：面板「导入账号」优先调用宿主文件对话框（Electron `dialog.showOpenDialog`）拿到路径，交给伴随程序只读读取（仅常规文件、绝对路径、≤ 2 MB，UTF-8 当文本、否则 base64），再由原导入器解析；对话框不可用或伴随程序不可用时回退到页面 `FileReader` 与粘贴。令牌仍只进账号存储，不进日志、消息或工具输出。
- **原生程序协议与安全边界**：消息类型 `info` / `reverse` / `reverseStop` / `importRead` / `probe` / `ping` / `shutdown`（未知类型忽略），回复 `reply`，事件 `reverse`（`listening`/`stopped`/`error`，带代理槽 `key`，不含密钥）与 `log`。脚本侧 `native.start` 单飞 + hello 握手（1.5 s 上限，`native.exited` 立即唤醒），`native.send` 按 id 等待回复，默认 8 s 超时并清理挂起项；`native.exited`：`stopped` 不重启，`ended`/`restarting` 按 2/4/6 s 退避最多重启 3 次（连续崩溃未 hello 时计数），`down` 不再重试；`wbTick` 每分钟做一次有上限的状态检查与反代对齐。没有 `native` 权限入口（旧 Kettu、非 win32-x64 或测试夹具 hook `nativeUnavailable`）时完全不调用 `native.start`。构建脚本按平台写入 `WB_NATIVE_BUNDLED`，缺程序时直接 Tier 2。
- **测试与校验**：`native/` Go 单测（网卡过滤/排序/主 IP、消息解析、反代转发 + 密钥头 + SSE 流式 + 401 透传 + 超大请求 413、`importRead`、真实伴随程序端到端）；`test/native-050.test.mjs`（mock `native.*`：握手/请求/超时/退出重启/降级/静默不循环、LAN IP 自动填充与多网卡切换、固定地址绑定与停止、来源还原与伪造头拒绝、importPath 不泄漏令牌、状态输出）；`scripts/validate.mjs` 校验 `native` 块、权限配套与程序文件；`scripts/build-native.mjs` 构建程序。
- **Windows 实测（2026-12-27，Kettu 0.1.109）**：从文件夹以 `install_extension` 安装本包后，Kettu 记录了 `native` 程序并复制到插件目录 `p-b25aed1101b2/kettu-workbuddy-win32-x64.exe`，`runtimeTier: 3`、权限含 `native`，伴随程序由脚本 `native.start` 启动并写入真实网卡结果 `{"primary":"10.0.0.5","lanIps":[{"ip":"10.0.0.5","mask":"255.255.255.0","ifName":"以太网"}]}` 到 `native-state`；用真实 Kettu 监听器端口与密钥起反代后，经 `http://10.0.0.5:<port>/workbuddy/v1/models` 无密钥 401、带用户密钥 200、旧 `/<secret>/workbuddy/...` 200、`/health` 200。
- 版本号升到 0.5.0（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、README / CHANGELOG / 测试）；`plugin.json` 中英文 about 保持 ≤ 4000 字符并说明 Tier 3、伴随程序与新增能力。

### 0.4.27 运营活动与成长任务真正执行

- **运营活动（campaign）任务执行**（新 `src/32-campaign.js`）：读取 `GET /portal/activity/config?activity_code=…` 判断 `in_period === true`（不处于活动期、HTTP 410、业务码 12331 都按活动结束跳过，不报错、不读任务表）。按任务 kind 上报活动客户端事件并轮询确认：`chat` 逐条 `chat_request_send`（带活动页面 `pageURL` / `pageName`）直到 target；`expert` 四事件组 `expert_summon_click → expert_summoned → expert_actual_use → chat_request_send`（记者节用固定专家 `ex_NaiDbO06Adf3` 媒体工作助理；星巴克没有内置专家时调 `/v2/operation-platform/market/expert/list` 取「16-BackToSchool」分类真实专家，失败回退 `WorkspaceBuilder` 工作台搭建师）；`skill` 上报 `skill_info + chat_request_send`（`skill_2117491159283752960`）；`desktop` 走桌面通道 `playbook_prompt_send`（产品目录 id `cnb-content-calendar` / 名称「内容发布排期表」/ `type: table` / `promptLength: 359`）；`app`（「解锁 App 强大能力」）在 `copilot.tencent.com /v2/as/conversations/` 创建 App 云端会话，`boxUrl` 只接受官方域名（`tencent.com` / `codebuddy.cn` / `workbuddy.cn` / `workbuddy.agentos-worker.net`）的 https 默认端口地址（拒绝 http、端口、用户信息与查询串），用 `network.open` + `network.read` 流式读取 `/acp/bootstrap?includeUserEcho=true` 的 ACP 回合（`initialize` → `session/new` → `session/prompt`，文本「你只需要回复"Hi"」），读到 `"stopReason":"end_turn"` 立即 `network.close`，120 秒 / 512 KB 上限；`invite`（邀请好友）保持手动并说明原因。已达成未领时先 `viewed`（`need_view !== false`）再 `claim` 并回读 `claimed_at`；领奖返回 12304 / 409 视为未达标（待落账，不算失败）；429、账号受限或丢连接中断整轮，由任务层暂停 / 记错。`WB_CAMPAIGN_SPECS` 补齐 `invite` 与页面上下文，新增 `WB_CAMPAIGN_CASES`。
- **活动任务接入实时列表与调度**：任务列表先读 `in_period` 再列活动行（结束的活动不显示）；`chat / expert / skill / desktop` 显示为可执行，`app` 仅在「活动 App 对话」开启时可执行（关闭时提示原因、无按钮），`invite` 与未知 kind 仍为「需手动」。任务页活动行按钮：执行活动任务 / 执行 App 任务 / 领取活动奖励；App 对话会消耗积分，第一次点击按钮变为「再点一次确认执行 App 对话」并显示后果说明，第二次点击才执行（页面不用 `confirm()`）。「执行全部」「成长任务」轮次在成长清单后执行活动任务；新增「活动任务」动作（`action: 'campaign'`，同样二次确认）；补领 `sweep` 同时领取已达成的活动奖励（不触发判据）；单任务 `task` 接受活动任务码（`ai_chat` / `expert` / `app` / `expert_chat` / `skill_use` / `desktop_same`）或 `<campaign>/<task>`。任务完成 / 领奖后清除该账号的实时列表缓存并通知已打开的任务页重读。新增偏好 `campaignApp`（默认关；任务页「选项」里的「活动 App 对话」芯片）。
- **成长任务修复与补齐**：`first_buddy` 改为完整领养链（前置 `chat_request_send` 当日一次 → `/activity/growth/buddy/agreement {agree:true}` → `/activity/growth/buddy/first` → 回读并领奖；领养门槛未过保持未达成）；`expert_5` / `Expert_team_use_3` 每次用不同的真实专家 / 团队 id（池扩为 18 专家 / 8 团队，修正第 4 个专家 id 的尾部拼写 `ex_ZTR062oVBOCW`）；`template_5` 按四事件组上报且每组不同场景 id；`playbook_prompt` 同时上报 `playbook_cta_click + playbook_prompt_send`；`RichMeow_Chat` 的桌面对话链以 `agent_task_completed` 收尾；新增 `Buddy_APP_Click`（buddyapp 五连事件）与 `school_season`。小程序任务只要规格已知（`Sequential_Tasks_*`）不再误标「需手动」，未知任务码仍标手动。
- 版本号升到 0.4.27（`src/00-core.js`、`plugin.json`、`package.json`、`scripts/preview.mjs`、README / CHANGELOG / 测试）；`plugin.json` 中英文 `about` 保持 ≤ 4000 字符并说明任务执行范围；新增 `test/campaign-0427.test.mjs`。

### 0.4.26 局域网固定路径、真实局域网 IP、20 积分预留、模型额度持久化与任务状态

- **局域网访问固定路径 `/workbuddy`**：Kettu 的 `network.listen` 随机密钥路径仍是 URL 第一段（宿主在脚本前强制校验，脚本无法去掉或修改），其后路径固定为 `/workbuddy`：`<监听地址>/workbuddy/v1/...`（chat / models / responses / messages / images / videos / audio / embeddings / media/models 全部端点）与 `/workbuddy/mcp`。固定路径一律校验用户密钥（`Authorization: Bearer <密钥>` 或 `X-API-Key`，缺失 / 错误 401，回环也要）；旧 `/u/v1/...`、`/u/<密钥>/v1/...`、`/u/mcp` 与本机回环原路径兼容保留。设置页「局域网访问」新增「本机局域网 IP」输入（`prefs.access.lanIp`，只接受私有 / CGNAT / 链路本地 IPv4），保存后局域网 Base URL、接口表与复制文本显示真实 IP（如 `http://192.168.1.10:57675/<监听器密钥>/workbuddy/v1/models`），不再出现 `<LAN-IP>` 占位符；未填写时不伪造地址，局域网切换与复制禁用并显示提示（Kettu 插件 API 不向脚本提供网卡 IP）。含监听器密钥的地址仍只在设置页的 `access` 消息里下发，不入日志 / 快照。
- **每个账号预留 20 积分**：非 API Key 账号余额已知且 `0 < 余额 < 20` 时不再作为路由候选（`trace.skips` 理由 `balance-reserve`，状态 / 路由原因标签中英文同步），余额为 0 仍为 `balance-empty`，`>= 20` 正常路由；API Key 账号不受影响。账号卡片与「模型」页路由账号行显示「预留 20 积分 · 已暂停路由」（英文 `Reserved 20 credits · routing paused`）badge 与说明。
- **模型额度「已用」单独持久化**：新增存储 `quota-usage`（`账号 | 窗口模型 | 窗口起 | 窗口止 → { tokens, calls, at }`，最多 48 桶，写入合并节流 1.5 秒），成功的聊天 / 媒体 / MCP 调用结束时累计 tokens 与调用次数；不再依赖会被 200 条上限裁剪的 `forward-live`（旧数据首次启动回填一次），窗口重置（自然日 / 5 小时窗口 / 上游 reset 时刻）时清理旧桶，手动「刷新余额」不清空。上游已提示限额（`model-quota`）而本地累计未达上限时，卡片按满值（= 额度、100%）显示并标注「上游限额」（`upstreamLimited: true`、`used = quota`，`calls` 保留），本地 95% 预留逻辑不变。
- **任务状态与执行**：实时任务列表细分 `claimed`（已领奖）/ `completed`（已完成，待领奖，可领取）/ `claimable`（进度达标待领奖）/ `open`（进行中）/ `not_accepted`（未接取，按钮「接取并执行」，提示上报不计进度）/ `locked`（未解锁），汇总显示「已完成待领」。执行引擎：`accept_status==='completed'` 或进度达标未领的直接领奖（不再因仅需真实操作而跳过）；未接取任务批量接取并回读复核，仍 `not_accepted` 的整批重试一次，之后提示并跳过、不报假进度；上报后轮询进度确认完成再领奖，领奖返回「task not completed」时顺延到下次；活动任务兼容 `progress` / `current` 字段并以 `completed_at` / `claimed_at` 判定完成与已领。
- 版本号升到 0.4.26；`plugin.json` 中英文 `about` 保持 ≤ 4000 字符并补充上述说明。

### 0.4.25 局域网访问与 OpenAI 兼容媒体模型

- **设置页「局域网访问 / LAN access」区块**（默认关闭，偏好存在 `prefs.access.lan`；开关只是偏好提示，局域网设备要真正连上还需在 Kettu 插件页「它自己能做什么 / What it may do on its own」打开「允许局域网访问 / Allow from your local network」，脚本读不到也改不了这个宿主开关，面板有明确说明）。区块列出：
  - **访问密钥**（`prefs.access.key`，首次启动随机生成 `wk-` + 32 位 hex，可手动修改为 8–64 位字母 / 数字 / `. _ -`，也可一键重新生成；修改或重新生成后旧密钥立即返回 401，新密钥立即生效，地址保持不变）。
  - **本机 / 局域网 OpenAI 兼容 Base URL**：`http://127.0.0.1:<端口>/<监听器路径>/u/v1` 与 `http://<LAN-IP>:<端口>/<监听器路径>/u/v1`（把 `<LAN-IP>` 换成这台电脑的局域网 IP；插件不读取网卡 IP、不新增高权限，Kettu 插件页「接收请求 / Receives requests」会显示局域网地址）。
  - **认证请求头** `Authorization: Bearer <密钥>`，以及**同一端口上的全部接口完整地址**：聊天 `/u/v1/chat/completions`、模型 `/u/v1/models`、Responses `/u/v1/responses`、Messages `/u/v1/messages`、图片 `/u/v1/images/generations` 与 `/u/v1/images/edits`、视频 `/u/v1/videos`（提交 / `GET /u/v1/videos/{id}` 查询 / `POST /u/v1/videos/{id}/cancel` 取消，异步）、语音 `/u/v1/audio/speech`、转写 `/u/v1/audio/transcriptions`、嵌入 `/u/v1/embeddings`、媒体列表 `/u/v1/media/models`，以及 MCP 端点 `/u/mcp`（给智能体用，非 OpenAI 协议）。面板可切换「本机 127.0.0.1 / 局域网 <LAN-IP>」并逐个复制（复制由脚本按最新密钥与服务端地址生成，经 `system.clipboard.write` 写入宿主剪贴板；manifest 新增 `system.clipboard` 权限并同步 `scripts/validate.mjs` 白名单）。
  - **鉴权与兼容**：Kettu 的 `network.listen` 随机路径仍是 URL 第一段（Kettu 宿主在脚本收到请求前先校验它；同一 listener 名称跨重启保留端口与路径，所以地址稳定）。外部统一走 `http://<host>:<端口>/<监听器路径>/u/v1/...` + `Authorization: Bearer <密钥>`（面板列出 `<监听器路径>/u/v1/chat/completions` 等完整地址）（也支持 `/u/<密钥>/v1/...` 路径密钥、`X-API-Key: <密钥>` 与 `/u/mcp`），对所有 `/v1` 端点生效；无密钥 / 错密钥 / 旧密钥返回 OpenAI 风格 401（`error.type: "authentication_error"`、`error.code: "invalid_api_key"`、`WWW-Authenticate: Bearer`）。`/health` 免鉴权。本机回环（Kettu 注入的供应商 baseUrl、自动注册的 MCP `<监听器路径>/mcp`、现有本机 `/v1` 客户端）保持原样无需用户密钥；**非回环来源访问原始 `/v1/...` 与 `/mcp` 也一律要用户密钥**，知道监听器路径不能绕过。含密钥的 `/u` 请求在实时记录里以去掉前缀的 `/v1/...` 路径落盘，用量统计与用量页照常入账。完整密钥与地址只在设置页按需请求的 `access` 消息（`access.get` / `access.save` / `access.regenerate`）里下发；快照只带 `access: { running, enabled, hasKey, keyTail, port, loopbackOrigin, lanOrigin, listenerName }`，日志、实时行、状态输出、工具返回与存储（除 `prefs.access.key`）都不含用户密钥或含密钥 URL（`wbScrubText` / `wbMcpScrub` / `wbMaskRelaySecrets` 同步脱敏）。`prefs.access.lan` 与 `prefs.access.key` 保存在插件存储 `prefs`。
- **OpenAI 兼容 `/v1/models` 包含媒体 / 语音 / 嵌入模型**：`prefs.media.models`（面板模型页「在 /v1/models 中列出媒体 / 语音 / 嵌入模型」，默认开）打开时，`GET /v1/models` 返回聊天模型 + `/v3/config` 目录里的图片 / 改图 / 视频模型 + 固定服务模型 `workbuddy-tts`、`workbuddy-transcribe`、`bge-m3`；每项为 `{ id, object: "model", created: 0, owned_by: "workbuddy", display_name, type, capabilities }`，`type` 为 `chat` / `image` / `video` / `tts` / `asr` / `embedding`，`capabilities` 对应 `["chat"]` / `["image"]` / `["video"]` / `["tts"]` / `["asr"]` / `["embedding"]`（`/v1/models` 用 `workbuddy:<id>` / `workbuddy-ai:<id>` 前缀）。关闭开关时只列聊天模型（旧行为）；`GET /v1/media/models` 保持兼容。没有可用账号时列表为空；目录读取失败不编造聊天 / 媒体模型，但已登录账号的固定服务仍会列出。
- **“获取模型”拿到媒体 / 语音 / 嵌入模型**：Kettu 的「获取模型 / 测试连接」会读取注入供应商的 `<baseUrl>/models`。供应商 `baseUrl` 为 OpenAI 兼容的 `<监听器路径>/v1/cn` 或 `/v1/intl`（`protocol: "chat"`），因此新增 `GET /v1/cn/models` 与 `GET /v1/intl/models`：返回该构建的聊天模型 + 媒体模型 + 固定服务模型（开关开启时），使用与 `providers.register` 一致的裸模型 id（`glm-5.3`、`hunyuan-image-alpha`、`kling-video-v3`、`workbuddy-tts`、`workbuddy-transcribe`、`bge-m3`）并带 `type` / `capabilities`；返回项还带 `context_window` / `max_output_tokens` 方便 Kettu 读取上下文。Kettu 自身的 `agentModelsOf` 会按它的非聊天模型规则筛选发现的模型。`providers.register` 仍只写聊天模型（与 0.4.24 设计兼容；Kettu 供应商模型结构无模态字段），媒体模型继续通过同一监听端口的 OpenAI 兼容端点与 MCP 使用；面板模型页的非聊天模型卡片补上 `/v1/models` 中的 `<build>:<id>` 形式、`type` 标签、是否包含在列表中的状态提示，供应商卡片注明获取模型读取的范围。
- 版本号升到 0.4.25；`plugin.json` 中英文 `about` 保持 ≤ 4000 字符并补充局域网访问、可改密钥与 OpenAI 兼容媒体模型说明；`system.clipboard` 为新增权限（仅用于设置页复制密钥 / 地址，不读取剪贴板）。

### 0.4.24 面板与 MCP 更新

- **实时（Live）页「保留条数」设置**：实时页顶部新增设置卡，可选 50–2000 条（默认仍 200），输入校验为整数；保存到插件存储 `prefs.liveLimit`（`live.limit` 或 `prefs.save` scope `live`），立即作用于内存缓冲、写入存储并截断当前已加载记录，`live` 推送与 `live.poll` / `snapshot` 都带 `liveLimit`；会话右侧栏「实时用量」面板也显示同一设置的「保留条数」下拉（100 / 200 / 500 / 1000 / 2000，其他合法值会补入）。内存最多保留 2000 条已保存行，视图按当前上限切片；新记录写入按上限截断。
- **请求路由显示使用的 UA**：请求路由卡片账号节点新增 `UA` 行（真实构造逻辑：`wbIdentityUserAgent` 与聊天头 `wbForwardChatHeaders` / `wbBuildIdentityHeaders` 同源，按账号所选身份与版本给出 desktop / VSCode / CLI 的 User-Agent），悬停看完整值；快照 `accounts[].userAgent` 只含 UA 字符串。模型页路由账号行右侧同样显示该账号的 UA 标签（长值省略、悬停完整）。
- **顶部新增「用量」页签**：按北京时间自然日统计每个账号与每个模型消耗的积分（聊天的各模型 + 图片 / 改图 / 视频 / 语音合成 / 语音转写 / 文本嵌入），以及调用次数、tokens、类型表与 HTTP / MCP 来源占比、最近 14 天柱状图；无数据显示明确空态。数据来自 `credit-daily`（`wbUsageReport` 生成 `snapshot.usage` 与 `live` 消息的 `usage`）：`byAccount` / `byModel` / `byKind` / `bySource` / `estimated`、`calls.{total,byAccount,byKind,byModel,bySource}`、`tokens.{total,byModel,byKind}`、`modelKind`、`days`；未返回积分的调用只计次数、积分保持 0 不编造；旧 `credit-daily` 读取时兼容补全，跨日重置并保留最近 14 天汇总。
- **账号页「导入账号」**：账号页工具栏新增按钮，打开导入卡：选择文件（面板内 `FileReader` 读取，不上传）或粘贴文本，提交 `account.import` 后由脚本解析：单个账号对象、账号数组、`{accounts:[…]}` / `{data:{accounts:[…]}}` 等常见导出包装、`access=… / refresh=…` 文本块或裸令牌均可；提取 `access/refresh/key/uid/name/enterprise/domain/expires/identity` 等字段，并从 JWT claims 推导缺失的 `uid` / 过期时间 / 版本；按账号 schema 补全 `id`、显示名（昵称 → uid → 版本名）、`tokenType`、`createdAt/loginAt/updatedAt`、默认身份 `desktop`、空企业字段、`expired`（访问令牌过期且无可用刷新令牌才标过期）、API Key 账号 `source/kind` 与 `anonymous_<末 8 位>` uid；同一账号（版本 + uid + 企业）合并更新保留 id / createdAt / 本地积分等数据；解析失败返回明确错误且不写入半成品；日志与消息只给数量，不含令牌。
- **任务页精简**：去掉重复的「定时」汇总行与「选项」徽标行；「每日自动签到」与「自动执行成长任务」各自一行：标题 + 说明 + 时间输入 + 开关 + 下次运行时间（北京时间）；「自动分享技能」「旅行后自动开盲盒」改为整项可点击的芯片按钮（`role="switch"`，开启时整块以主题成功色变绿点亮并显示「开启」，关闭为中性），功能说明放在各选项下方（中英文）。
- **模型页路由策略删除「用户配置」**：不再展示或使用按模型自定义价格 / 容量 / 免费到期（见上文路由表说明）；非手动模式不显示顺序 / 权重输入，仅手动模式显示；路由账号行收紧为单行（开关、名称、余额、UA 标签）。
- **模型页两张「图片 / 视频 / 语音 / 嵌入模型」卡片加版本标注**：标题右侧显示徽标「WorkBuddy 国内版」/「WorkBuddy AI 国际版」（英文 WorkBuddy China / WorkBuddy AI International）；两张供应商卡片的「已注入 / 未注入」状态标签旁新增「刷新模型目录」按钮（`provider.refresh`，按版本重新读取真实 `/v3/config` 并重新注入，toast 反馈成功或失败）。
- **媒体 / 语音 / 嵌入模型自动注册为 MCP 服务器（0.4.24）**：插件启动（监听就绪、供应商同步后）与后台唤醒（地址变化时）调用 `extensions.addMcpServer({ name: 'workbuddy-media', type: 'streamable-http', url: '<本机监听地址>/mcp' })` 自动把非聊天模型注册成 Kettu 的 MCP 服务器（权限新增 `extensions.register`；URL 含监听密钥路径，不写日志、快照或存储）。同一个本机监听新增 `POST /mcp`（无状态 Streamable HTTP，JSON-RPC 2.0：`initialize` / `notifications/initialized`（202）/ `ping` / `tools/list` / `tools/call`；GET / DELETE 返回 405；错误按 JSON-RPC error；慢调用以 `more: true` 先应答再写入）；无密钥路径的其他地址仍 404。工具：`workbuddy_generate_image`（文生图，返回 MCP image 内容（base64）与模型 / 积分摘要）、`workbuddy_edit_image`（改图，支持单图 / 多图 data URL 或公网 URL）、`workbuddy_generate_video`（提交即返回 task id）、`workbuddy_get_video`、`workbuddy_cancel_video`、`workbuddy_tts`（返回 MCP audio 内容 WAV / PCM）、`workbuddy_transcribe`、`workbuddy_embed`、`workbuddy_list_media_models`；全部复用现有 relay 处理函数（同一鉴权、路由、模型校验、错误形状与实时 / 用量记录），调用以 `source: 'mcp'` 标注来源。HTTP 端点（`/v1/images/*`、`/v1/videos`、`/v1/audio/*`、`/v1/embeddings`、`/v1/media/*`）继续保留。
- **非聊天模型用量统计**：图片 / 改图（上游 `usage.credit`）、视频（完成时上游 `credit` 一次入账到提交账号 × 模型，提交计 1 次调用、无积分不编造）、TTS / ASR（计调用次数）、embedding（记录 `usage` tokens）都进入 `credit-daily` 的按账号、按模型、按类型与按来源（HTTP / MCP）统计，并在「用量」页展示。

### 会话右侧边栏：实时用量面板（0.4.11，0.4.12 视觉重绘）

右侧边栏的「Plugins → WorkBuddy 实时用量」是独立于完整面板的紧凑视图（`sh.kettu/ui/live-usage.html` / `live-usage.css` / `live-usage.js`，约 300–420px 宽时最舒适）。0.4.12 起与完整面板共用同一套现代仪表盘设计系统：近黑中性灰分层（画布 / 卡片 / 下沉面板，浅色为干净白灰分层）、1px 低对比细边框、10–14px 圆角、系统无衬线 + 等宽数字、蓝色主强调色（`#4c8dff` / `#3b82f6`），数据分类色板（蓝 / 紫 / 青绿 / 橙 / 粉 / 黄）只用于图表与分类标签，成功 / 警告 / 错误保留语义色，品牌橙底鲸鱼标识不变。页面通过 `kettu.theme.mode`（回退 `data-theme`、宿主 `--bg-app` 亮度）自动切换 `data-wb-theme`，深浅主题均随手刷新：

- **顶部**：WorkBuddy 鲸鱼标识 + 标题 + 实时状态圆点（连接 / 账号可用状态）+ 更新时间 + 手动刷新按钮。
- **今日积分主卡**：大号积分数字、成功请求次数、含估算标注、当前进行中请求胶囊；下方为按北京时间的**24 小时积分柱状图**（无积分时依次改为 Tokens / 调用次数，当前小时高亮，悬停显示次数与数值）。
- **KPI 卡片**：今日调用（成功 / 失败分段进度条）、Token 汇总（输入 / 输出占比条 + 缓存胶囊）、账号（可用 `n/N`，可路由 / 受限过期分段条 + 本机转发端口状态）。
- **用量分布**：可在「模型 / 账号」间切换；模型视图为环形图（按今日积分，无积分时依次取 Tokens / 调用次数）+ 前 3 图例 + 全部模型占比条列表（模型、积分 / tokens / 调用、占比）；账号视图为成功 / 失败 / 其他分段条列表。
- **最近请求卡**：状态查找胶囊（全部 / 成功 / 失败 / 进行中 / 限流，带数量）、状态圆点与胶囊标签、模型、HTTP 状态、账号、版本、耗时、积分、tokens、时间与两行以内错误摘要；行悬停高亮，显示最近 24 条并注明总数。空态与查找无结果都有清晰提示。
- **实时更新且不闪烁**：页面每 2.5 秒按需调用只读 RPC `usage.poll`，同时响应后台广播的 `live` / `snapshot` 消息；按区块签名（头部 / 主卡 / KPI / 分布 / 请求流 / 页脚）增量更新，数据未变时只更新时间与状态，不会重建或闪烁未变化的卡片，交互状态（模型 / 账号切换、状态查找）在轮询间保持。所有触发路径（手动刷新、定时器、`live` / `snapshot` 广播、可见性恢复）共用同一可见性闸门：页面隐藏时不发 `usage.poll`、不更新 DOM / 不触发动画，隐藏期间到达的在途回复只静默保存并释放锁（恢复可见时渲染一次并**只补一次刷新**）；可见时突发广播在 120ms 窗口内合并为一次静默刷新，在途期间最多追加一次尾随刷新；只有手动点刷新按钮才会转动刷新图标。
- **真实数据**：所有数值来自 `src/70-panel.js` 的 `wbSidebarUsage()`（复用 `forward-live`、`credit-daily`、账号与 `forward` 状态）；`usage.poll` 新增 `hourly`（今天 24 个北京时间小时的 `calls / ok / credits / tokens`，由真实 live 记录派生）与 `hourlyRows`，不造假数据、不新增存储键或后台定时器。
- 客户端不支持自定义页面时回退到原生列表「WorkBuddy 实时用量概览」（`live-usage-overview`）。

完整面板（`panel.html` / `panel.css` / `panel.js`）同步重绘为同一设计系统：胶囊页签、卡片化 KPI、分段 / 圆角按钮与输入框、胶囊开关、胶囊模型选择器；账号页 KPI 卡带可用 / 可路由 / 签到进度条与今日积分小时柱状图，实时页新增 KPI 进度条、最近 24 小时请求柱状图（成功 / 失败 / 进行中堆叠）与模型分布环形图；所有原有功能、交互与数据来源保持不变。完整面板同样接入可见性 / 突发合并闸门：隐藏时不发 `live.poll` / `login.poll`、不渲染推送的 `live` / `snapshot` / `job` 消息，在途回复不会锁死，恢复可见时应用最新状态并最多补一次 `live.poll`；可见时 80ms 内的连续 `live` 推送只重绘一次实时页，`live.poll` 带在途与最小间隔保护避免请求风暴，正常静默刷新不转动刷新图标。

---

## 安装

- **从 GitHub**：仓库 <https://github.com/FJCPC-EDU/kettu-workbuddy>（Marketplace 上架前可先按仓库地址安装）。
- **从文件夹**：在 Kettu 的 **Marketplace → 已安装 → 插件** 中从文件夹安装本目录（`kettu-workbuddy/`），同意权限卡片即可。

要求 **Kettu ≥ 0.1.98**（`custom` 视图、`providers.register` 等能力；本机在 Kettu 0.1.101 验证）。

安装后在三个地方可以打开它：

| 位置 | 说明 |
| --- | --- |
| 左侧栏 → **WorkBuddy** | 完整面板（`sidebar.page` 槽位，`panel` 视图，WorkBuddy logo 图标，六个页签）。 |
| 会话右侧边栏 → **Plugins → WorkBuddy 实时用量** | 独立的窄栏实时用量面板（`live-usage` 视图 `pane: true`，`live-usage.html`）：今日已用积分主卡与小时柱状图、调用 / Tokens / 账号 KPI 卡、按模型或账号的用量分布（环形图 + 占比条）与可查找的最近请求流；与完整面板共用同一后台数据与实时广播，布局和交互独立。 |
| 插件自己的页面（Marketplace → 已安装 → WorkBuddy → 设置 → 状态） | Kettu 原生状态详情视图（`status` 视图，`page: true`，只读摘要，卡片内无按钮；每 30 秒自动刷新，顶层「打开 WorkBuddy 面板」动作由 Kettu 画在卡片下方）+ 唯一一个插件页设置「本机模型转发地址」。自制 HTML 完整面板仍只在左侧栏（`sidebar.page` 槽位 → `panel` 视图）与实时用量侧栏（`live-usage` 视图）使用。 |

在搜索（Search）里输入 `WorkBuddy` 也有「打开 WorkBuddy 面板」动作。

> 修改 `src/` 或 `sh.kettu/ui/` 后，在插件页点 **Reload** 载入新版本；改 `src/` 后先运行 `npm run build`。

### 上架信息（Marketplace）

- `.kettu/listing.json`：语言、名称、一行简介、分类 `automation`、标签、图标 `assets/icon.png`、8 张截图、中英文示例请求、英文 / 中文名称与简介、主页、MIT 许可。
- `assets/icon.png`（512×512，透明圆角）与 `assets/icon.svg` 由 WorkBuddy 鲸鱼 logo 生成；`sh.kettu/icon.svg` 是侧边栏按钮用的单色版本。`npm run icon` 可重新生成 PNG。
- `.kettu/screenshots/*.png` 由 `npm run screenshots` 从面板预览（`npm run preview`）用 Kettu 主题令牌渲染（浅色 / 深色 / 手机宽度），演示数据全部虚构。
- `CHANGELOG.md` 记录各版本变更；`marketplace_check` 当前结果：`ready: true`，无问题项。

---

## 使用

### 添加账号

1. 打开 WorkBuddy 面板 → 点 **添加国内版账号** 或 **添加国际版账号**。
2. Kettu 会用系统浏览器打开腾讯登录页（也可以在面板的「等待登录」卡片里复制地址或点「在浏览器打开」）。
3. 在浏览器里完成登录（包括选择个人 / 团队账号）；面板每 1.5 秒轮询一次，登录成功后自动添加账号并刷新积分、连登与签到状态。关闭面板也没关系：后台唤醒（每 1 分钟）会继续轮询未完成的登录（有效期 5 分钟）。
4. 同一账号（同版本 + 同 uid + 同企业）再次登录会替换原账号的令牌，不会产生重复条目。

账号令牌保存在插件自己的本机存储里（`storage`），不会出现在面板、日志、通知或工具返回中。后台每分钟唤醒会静默检查临近过期（距离过期 30 分钟以内）且可续期的账号并自动续签（包含未启用路由的账号，单飞防重入）。续期令牌被 WorkBuddy 吊销（`12153 / invalid_grant`）时，账号会被标为「已过期」，不再重试，等你在面板里「重新登录」。

### 账号状态自动刷新（0.4.17）

- **每小时自动刷新**：后台每分钟唤醒（`wbTick`）检查可用账号的上次刷新时间 `account.lastRefreshAt`（旧账号没有该字段时取积分 / 连登 / 签到的最近读取时间）；距上次尝试满 60 分钟则依次刷新积分、签到状态与连登。`lastRefreshAt` 在尝试开始时写入存储，失败不会每分钟重试；同账号单飞，不并发重复刷新；已过期账号与 API Key 账号跳过；有任务正在运行时跳过本轮，下一分钟再试；逐个账号串行刷新，一个失败不影响其他账号。积分读取失败或返回无法解析的套餐数据时保留上次有效余额并记录错误，不写假 0；明确空套餐列表才算真实 0。刷新成功会调用 `wbRouteRecover`，解除已到期的冷却并校正余额恢复 / 未知限制。后台刷新静默执行，不发「刷新完成」通知。
- **打开账号页即刷新**：账号页在就绪、切回「账号」页签、页面从隐藏变为可见时发送 `accounts.autoRefresh`（页面侧按 60 秒节流，隐藏时不发）。脚本先用缓存快照立即回复（页面秒开），再在后台刷新可用账号，完成后向所有已打开面板广播新快照、更新状态行并刷新原生视图；已有任务运行时记为待办，任务结束后补刷一次，不报错。
- **操作后刷新**：签到（单账号 / 自动 / `checkin` 工具）、成长与活动任务、活动领奖、登录成功、切换转发身份、账号启停（启用时先 `wbRouteRecover` 再刷新）、单账号刷新与 `refresh.run` 任务都会刷新对应账号；积分读取失败同样保留旧值。快照、原生状态视图与状态行随之更新；没有任何已知积分时状态行 / 状态视图显示 `—`，不再显示假 0。未知积分在快照中保持为 `null`。

### 账号启用 / 不启用（路由启停）

- 每个账号的路由启用状态统一保存在 `prefs.routing.accounts[id].enabled`（默认 `true`），账号页胶囊开关与模型页路由账号勾选框共享同一数据源、实时同步。
- 设为「未启用」（`routingEnabled: false`）后：
  - **会话转发绝不路由到该账号**（路由记录标为 `disabled` 跳过；未指定版本时优先选择存在未过期且已启用路由账号的版本）。
  - **每日签到、成长任务、余额刷新与临期自动续签照常对该账号执行**，不受停用路由影响。
- `accounts` 工具与原生概览列表也会明确标注「已启用路由」或「未启用路由（仅签到/任务/续签）」。

### 每日签到

- 面板 → 账号 → 「签到」（单账号）或「一键签到」（全部可用账号）。
- 自动签到：在面板「任务」里打开「每日自动签到」（默认开）并设定时间（默认 `09:05`，**北京时间**）。到点后由后台唤醒启动签到任务，每个账号只签一次；失败最多自动重试 3 次。 当天被上游风控 / 受限（`restricted`）的账号不参与定时自动签到与定时任务（0.4.15 起定时签到同样暂停），只能由用户在面板或工具里手动单账号签到 / 手动任务。
- 签到结果按北京时间换日，记录在账号卡片与运行记录里（签到成功 +N 积分 / 今日已签到 / 当前没有签到活动 / 不可签到 / 签到失败）。
- **多账号间隔随机**：批量签到（「一键签到」、定时自动签到与 `checkin` 工具）在账号与账号之间随机等待 1–5 分钟（每次均匀随机取整毫秒 60000–300000），避免连续快速请求；单账号或最后一个账号不等待。等待前先保存任务检查点并广播进度（进度消息提示「等待 N 分钟后继续下一个账号」），等待期间任务保持运行中、不接受并发新任务。
- 其它批量任务（成长任务、刷新等）在账号之间随机等待 1–60 秒（每次均匀随机取整毫秒 1000–60000），同样只在后面还有账号时等待。

### 任务

面板 → 任务：

| 动作 | 说明 |
| --- | --- |
| 执行全部 | 依次执行：连登活跃 → 成长任务（含活动任务）→ 猫猫旅行（仅国内版）→ 连登福利。 |
| 成长任务 | 接取、上报事件、核对进度并领奖；国内版会额外读取小程序任务列表（`Sequential_Tasks_*` 按真人节奏上报，约 45 秒一次），并在成长清单之后执行运营活动任务（`src/32-campaign.js`）。 |
| 活动任务 | 只跑运营活动：先查 `in_period`，按任务 kind 上报并领奖（对话 / 专家 / 技能 / 灵感；App 对话默认关闭，开启或二次确认后才执行；邀请好友保持手动）。 |
| 补领奖励 | 只接取待接受任务、领取已达标奖励（成长 + 已达成的活动奖励），不上报任何行为。 |
| 连登活跃 | 上报一次对话活跃并确认连登天数。 |
| 猫猫旅行 | 猫猫归来领奖，空闲时派出到第一个目的地。 |
| 连登福利 | 补签卡补签昨日、连登档位兑换、成长抽奖、新手礼包、官方补偿。 |
| 官方补偿 | 单独查询并领取限时补偿。 |
| 夜猫子任务 | 仅在 23:00–08:00（北京时间）上报 `black_cat`。 |
| 执行单任务 | 输入任务码（如 `chat_5`、`black_cat`、`skill_share`、活动任务 `ai_chat` / `expert` / `app` / `expert_chat` / `skill_use` / `desktop_same`，或 `<活动>/<任务码>`）只执行该任务。 |

**实时任务列表（0.4.14）**：任务页顶部内嵌「实时任务列表」卡片，打开任务页时每 15 秒向上游只读拉取一次（`tasks.list` 消息，`force:true` 立即刷新，页面隐藏时停止），不发送任何模拟事件。每账号卡片显示更新时间、汇总（可领奖 / 可执行 / 需手动数量、成长能量、连登天数、猫猫状态）与任务行：来源分 **成长 / 小程序 / 活动**（运营活动 `/portal/activity/tasks`，如星巴克协作、记者节福利），进度条 + `当前/目标`、状态徽标（进行中 / 可领奖 / 已领奖 / 未接取 / 未解锁）、**需手动**原因（需本人完成、需在官方客户端、需微信关注公众号、活动需在手机端 App 完成）、奖励积分与每个任务的 **执行 / 领取** 按钮（成长任务走 `tasks.run action=task`，活动已达成任务走 `tasks.run action=campaign_claim`，均只作用于该账号）。读取失败按 `restricted`（账号被上游限制）/ `auth`（登录失效）/ `rate`（限流）/ `network`（网络错误）/ `upstream` 分类显示；临时失败时保留上次任务行并标为过期（`stale`），不显示空列表。卡片内有搜索框（统一叫「查找」）与全部 / 可领奖 / 可执行 / 需手动查找页签、账号下拉。智能体工具 `task_list`（参数 `account`、`fresh`）返回同一份列表的文本版本。API Key 账号没有个人成长任务。

**0.4.27 任务执行**：活动任务行按 `in_period` 列出，`chat / expert / skill / desktop` 可执行（按钮「执行活动任务」），`app` 需开启「活动 App 对话」后才有按钮（按钮「执行 App 任务」，第一次点击变为「再点一次确认执行 App 对话」），`invite` 保持「需手动」；成长任务行按规格判定是否手动（已知规格的小程序任务可执行，未知任务码需手动）。

默认保守，以下操作只有在面板「任务」里打开后才在「执行全部 / 成长任务」中自动进行（单独执行该任务或单任务码仍可手动触发）：

- 「自动分享技能给好友」（`skillShare`）：默认关。会创建真实分享渠道，自动执行时跳过。
- 「旅行后自动开 Buddy 盲盒」（`buddyAuto`）：默认关，会消耗成长能量。
- 「活动 App 对话」（`campaignApp`）：默认关。会创建一次 App 云端会话并发「Hi」，可能消耗积分；开启后「活动任务」「执行全部 / 成长任务」与自动任务轮次会做「解锁 App 强大能力」，关闭时该行无执行按钮并在提示里说明；也可在任务行上连点两次确认后单独执行。

国际版账号只做连登活跃、连登福利（无补签卡/礼包/补偿）与成长任务列表读取；不模拟成长任务上报，也不请求猫猫旅行。企业 / 团队账号跳过个人成长任务（仍可签到、查积分）。

任务执行是**后台任务**：一次只跑一个任务，面板顶部显示进度条，每个账号完成后立即落盘（插件重载会把中断的任务标为「已中断」）。0.4.15 起任务进度 checkpoint 原子落盘：运行状态（`daily` / `reports` / `shares` / `restricted`）与任务记录合并在同一个 storage key `task-checkpoint` 里一次性写入（`checkpoint()` 与每个账号完成后的进度都是单次 set），不会出现状态已写而任务结果未写的半态；插件重载时若发现未完成的 checkpoint，会同时恢复状态与任务记录再标为「已中断」，任务正常结束后清除 checkpoint 并同步写入 `runstate`。结果同时写入「记录」页签，并在完成时发送系统通知（可在面板「设置」里关闭）。

自动任务：在 WorkBuddy 面板「设置」页打开「自动执行成长任务」（默认关）并设定时段（默认 `09:15,21:15`，北京时间，逗号分隔）。到点后为所有可用账号执行「执行全部」；每个时段每天最多自动尝试 3 次。被 WorkBuddy 风控（`11140` 等）的账号当天暂停自动任务，手动执行不受影响。

### 模型注入与转发

**安装即注入**：插件启动就在本机开一个 OpenAI 兼容监听（`network.listen`，固定端口 `57675`，密钥稳定保存在 `listeners.json`），并通过 `providers.register` 把「WorkBuddy (国内版)」和「WorkBuddy AI (国际版)」注入 Kettu 的模型供应商，指向 `http://127.0.0.1:57675/<secret>/v1/cn` 或 `/v1/intl`。还没登录时每个版本先挂一个占位模型 `workbuddy-login`（显示名「请先在 WorkBuddy 面板登录」），Kettu 里已经能看到该供应商。

**登录后写入模型目录**：登录账号（或移除最后一个账号）后自动刷新：读取该版本 `/v3/config` 的模型目录，按面板里的选择写入供应商的实际模型；再次登录 / 切换账号也会重新同步。模型列表只来自真实读取的 `/v3/config` 目录，**没有内置模型列表兜底**。每 **60 分钟**（从上一次尝试读取起算，成功或失败都重新计时）后台唤醒会自动重新读取一次；读取失败时不会写入假模型：尚未读到过目录时，Kettu 里该供应商使用占位模型 `workbuddy-catalog-error`（显示“模型目录读取失败”），面板会显示错误原因与「重试 / 同步模型目录」按钮；已有上次成功读取的目录时继续使用这份真实缓存，同时在面板标记「目录刷新失败」并给出错误，下一次 60 分钟窗口再重试。失败不会在每分钟唤醒时重复请求上游。一个版本没有任何可用账号时回到占位模型 `workbuddy-login`。

**在面板点选模型（模型选择）**：面板 →「模型」页列出每个版本的全部模型，样式对齐 WorkBuddy 的模型选择页——按模型开发商分组（DeepSeek / Qwen / 月之暗面 / 智谱 / MiniMax / 小米 / 阶跃星辰 / 其他），每个模型是一颗胶囊按钮，点击即切换是否写入 Kettu（选中带 ✓），名称旁显示倍率（如 `0.11×`，来自 `/v3/config` 的 `credits`）、上下文（`1M`）以及 `新` / `限时` / `免费` 标记（`限时` 由 `modelPromotions` 的当前时段判断，`免费` 为倍率 0 或限免）。顶部有搜索框（名称 / ID / 说明）、查找页签（全部 / 仅所选 / 每系最新 / 仅免费）、全选 / 全不选，底部可「收起列表」只看已选模型；选择存在插件存储的 `prefs.models` 里，`[]` 时写入占位模型 `workbuddy-no-model`。

**首次启用（还差一步，模型才能注入）**：Kettu 的 host 规则（`provider-additions.ts` → `addedServer(…, customOrigins)`、`plugins-store.ts` 的 `customOrigins()`）规定：插件注册的模型供应商若 `baseUrl` 是本机回环地址，只允许指向**用户在插件设置里保存过的 `url` 类型设置**里的 origin；而 url 设置没有 `change_settings` 行（`PLUGIN_SETTING_ROWS.url = null`），脚本沙箱也没有写设置的调用——所以这一步无法由插件或助手代劳，也做不到"零点击"。插件已把这一步压到最小：唯一保留的插件页设置 **本机模型转发地址**（`relay_origin`，url）**已经帮你填好** `http://127.0.0.1:57675`（与固定端口一致），不用自己输。打开 市场 → WorkBuddy → 设置，在「本机模型转发地址」末尾加个 `/`，再点一下别处（Kettu 的输入框没有「保存」按钮，改动后失焦或回车就会提交），模型就会自动注入到 Kettu，之后不再需要。面板会把这一步显示为「待注入」并提示准确地址；如果 57675 端口被占用，监听改用空闲端口，面板会提示实际地址，把面板里显示的那个地址照同样方法加个 `/` 即可。

**使用方式**：在 Kettu 的 **设置 → 模型供应商** 里为智能体启用「WorkBuddy (国内版)」或「WorkBuddy AI (国际版)」，然后直接对模型说话即可。插件会：

1. 接收 OpenAI 兼容的 `/v1/chat/completions` 请求（支持 `stream: true` 流式与 `stream: false` 聚合两种模式）；
2. 用已登录账号的令牌把请求按 Magpie 官方 WorkBuddy 插件的格式包装（见下）；
3. 转发到 `https://copilot.tencent.com/v2/chat/completions`（国内版）或 `https://www.workbuddy.ai/v2/chat/completions`（国际版）；
4. 把回答原样转发回客户端（流式逐段转发，或聚合成一个 `chat.completion` JSON），并按官方插件的 `reportEvents` 在回答读完后向 `/v2/report` 补发活跃事件（国际版）。

转发生命周期修复（正式重载后最小真实验证通过）：连接异常不自动重发聊天；上游响应头等待超过 25 秒时返回带阶段信息的 504。响应开始后，流式错误通过 SSE 的 `error` 对象返回，非流式错误返回 JSON 的 `error` 对象（此时 HTTP 响应头已经是 200，调用方仍须检查错误对象）。`stream:false` 提前开始 JSON 响应，再在后台聚合 SSE，客户端最终仍收到一个 JSON 对象。客户端断开时关闭上游，回答完成后才发活跃上报。请求最多 4 MB（UTF-8），超限返回 413；较大的工具历史分块上传。诊断与验证边界见 [502 EOF 诊断记录](docs/502-eof-diagnosis.md)。

**请求包装与 Magpie 官方 WorkBuddy 插件对齐**（`src/35-forward.js` 移植自 `magpie-community/plugins/packages/workbuddy/index.mjs`）：
- 请求头：`sign()` + `chatHeaders()` + OpenAI SDK `X-Stainless-*` + 会话 / 轮次 / 消息 ID（`idFor` 由本机稳定盐派生，同一个用户发送的多步工具调用共用 conversation 和 turn）。
- 请求体：`systemOn()`（默认系统提示词、`FLAGGED` 通道词改写、`max_completion_tokens` → `max_tokens`、`developer` → `system`、`reasoning_content` / `reasoning_details` → `reasoning`、内容部件归一化、Kimi K3.1 Pro 空调用补一个空格）、`fitTools()`（`fitSchema` / `fitShape` / `objectRoot` / `typeUnions` / 工具名安全化与历史映射）、`normalizeToolChoice()`、`withDefaultEffort()`（按 `/v3/config` 默认推理档位）、国际版 `extra_vars.growthEvent`（`chat_request_send`）。
- 错误处理：`invalid_token` 401 续期一次并原请求重发；400 通道拒绝先逗号改写、再系统提示词移入用户消息；11159 签名拒绝去除无签名思考块；工具结果后用户消息被拒时补空助手消息。
- 响应处理：安全过滤语句去除、流式块合并、回答结束后 `/v2/report` 活跃上报。

**模型路由**（请求里的 `model`）：
- 注入的模型 id 为纯模型名（如 `glm-5.2`、`glm-5.3`、`gpt-5.5`），注入路径固定国内 / 国际版；无路径与前缀时优先有未过期账号的国内版，否则国际版，确定后不跨版本回退；
- `model: "workbuddy:glm-5.2"` → 强制国内版；`model: "workbuddy-ai:glm-5.3"` → 强制国际版（`GET /v1/models` 列出的就是带前缀的形式）；
- 路径 `/v1/cn/chat/completions` 或 `/v1/intl/chat/completions` 也可以指定版本。

**其它端点（0.4.14 扩展，全部走同一个本机监听）**：

| 端点 | 上游 | 说明 |
| --- | --- | --- |
| `GET /v1/models` | `/v3/config` | OpenAI 兼容模型列表：`object: "list"`、`data[]` 每项带 `id`、`object: "model"`、`owned_by: "workbuddy"`、`display_name`、`type`（`chat` / `image` / `video` / `tts` / `asr` / `embedding`）与 `capabilities`。默认（`prefs.media.models` 开）列聊天模型（`workbuddy:` / `workbuddy-ai:` 前缀）+ 目录里的图片 / 改图 / 视频模型 + 固定服务 `workbuddy-tts`、`workbuddy-transcribe`、`bge-m3`；关闭时只列聊天模型。读取失败不回退内置列表（无假模型）。构建级 `GET /v1/cn/models`、`GET /v1/intl/models`（Kettu「获取模型 / 测试连接」读取）返回同一构建的同类列表，用裸模型 id。 |
| `GET /v1/media/models` | `/v3/config` | 兼容保留：列图片 / 改图 / 视频模型（按 `tags`：`text-to-image` / `image-to-image` / `text-to-video` / `image-to-video`，带 `videoGeneration` 约束）与固定服务模型 `workbuddy-tts`、`workbuddy-transcribe`、`bge-m3`，`object: "media_model"`。 |
| `/workbuddy/v1/...`、`/workbuddy/mcp`（0.4.26 固定路径） | 同上各端点 | 监听器密钥段之后的固定路径：与 `/v1/...` 相同的全部端点 + `/workbuddy/mcp`，每次都校验用户访问密钥（`Authorization: Bearer <密钥>` / `X-API-Key`，缺失 / 错误 401，回环也一样）。`/workbuddy` 下其它路径 404。 |
| `/u/v1/...`（及 `/u/<密钥>/v1/...`） | 同上各端点 | 0.4.25 稳定对外路径（0.4.26 兼容保留）：与 `/v1/...` 相同的全部端点，但必须带用户访问密钥（`Authorization: Bearer <密钥>`、`X-API-Key: <密钥>` 或路径密钥）；无密钥 / 错密钥 / 旧密钥返回 OpenAI 风格 401。`/u/mcp` 为带用户密钥的 MCP 端点。`/health` 免鉴权。 |
| `POST /v1/messages`（`/v1/cn/messages`） | `<endpoint>/v1/messages` | Anthropic Messages 原生直通：仅国内版 `claude-*` 模型（按 Magpie 实测结论）；请求体原样转发（仅去掉历史里无签名的 `thinking` 块；11159 签名拒绝时去掉全部 thinking 重试一次），流式 SSE 透传，`stream:false` 聚合成 Anthropic JSON；非 Claude 或国际版返回 400 并提示改走 `/v1/chat/completions`；`/v1/messages/count_tokens` 返回 404。 |
| `POST /v1/responses` | 聊天管线 | **基础桥接**：`instructions` + `input`（字符串或消息数组，支持 `input_text` / `input_image`）转为 chat messages 走完整聊天管线（路由、包装、账号续期）；非流式返回 `response` JSON（`output[].content[].output_text`、`output_text`、`usage`），`stream:true` 在完成后输出 `response.created` / `response.output_text.delta` / `response.completed` 三个 SSE 事件；不实现工具调用与 `/v1/responses/compact`。 |
| `POST /v1/images/generations` | `<endpoint>/v2/images/generations` | 文生图：`model` 必须是目录里 `text-to-image` 的模型（缺省取第一个）；`size` 默认 `1024x1024`，总像素 ≤ 4 MP（`2048x2048` 限内，`2560x2560` 本地拒绝）；`n` 只能为 1；按模型前缀拼请求体（`hunyuan-*` 带 `n:1`、`gemini-*` 不加、其它带 `response_format: b64_json`）。响应 `{created, model, data:[{url|b64_json}], credit?}`；`response_format: b64_json` 时若上游只给 URL，会用 `network.open` 下载并转 base64（≤1 MiB）。 |
| `POST /v1/images/edits` | `<endpoint>/v2/images/edits` | 改图：`model` 必须是 `image-to-image` 模型；`image` 为 data URL（`data:image/*;base64,…`）或公网 http(s) URL（数组或单个字符串），拒绝本地路径与 `file://`。**不支持 multipart 表单上传**（沙盒无法解析二进制表单），请用 JSON。 |
| `POST /v1/videos`（或 `/v1/videos/generations`） | `<endpoint>/v2/videos/generations` | 异步生视频：`prompt` 必填；`model` 按有无 `image`/`input_reference`/`reference_images` 选择 `text-to-video` 或 `image-to-video` 组；按模型 `videoGeneration` 校验时长区间、分辨率、比例、prompt 长度与参考素材数量（模型没声明的不猜）；`watermark` 固定 false；提交成功返回 **202** `{id, object:"video", status:"queued", …}`；提交阶段上游 4xx 视为未扣费（400、`invalid_request`），不自动重试；并发上限 3、未完成上限 20，超出返回 429（不花钱）。0.4.15 起提交前先在任务表写入 `submitting` 占位并落盘（计入并发与未完成上限；崩溃/重载后读回为 `lost` 并提示可能已扣费），同一参数指纹仍在进行（`submitting` / `queued` / `running`）的重复提交直接返回已有任务（202），不会重复建任务或重复扣费；5xx / 网络失败等结果不确定的提交保留一条 `failed` 任务并提示「提交结果不确定（上游可能已受理并扣费）」，明确 4xx 拒绝则移除占位。 |
| `GET /v1/videos/{id}` | `<endpoint>/v2/videos/tasks` | 查询任务：状态映射 `queued` / `in_progress` / `completed` / `failed`；完成后带 `videos[]` 与 `credit`；轮询固定在提交该任务的账号（不换号、不重提）；两次轮询至少间隔 10 秒；后台每分钟对未完成任务各轮询一次（最多 5 条）。 |
| `POST /v1/videos/{id}/cancel` | 无（本地） | 取消未完成任务：标为 `failed` + `error.code:"cancelled"`；上游无取消接口，已受理的任务仍可能跑完并计费。已结束返回 409。 |
| `GET /v1/media/tasks` | 本地任务表 | 最近 50 条视频任务（插件存储 `media-tasks`，最多 60 条，过期清理未完成之外的任务；只存 prompt 长度不存正文）。 |
| `POST /v1/audio/speech` | `<endpoint>/agenttool/v1/tts` | 文生语音（模型 `workbuddy-tts`）：`input` 按 ≤1000 UTF-8 字节在句末切分逐段发送 `{text}`；解析 SSE `audio` 事件 base64 16 kHz 单声道 PCM16，拼成 WAV（`audio/wav`）；`response_format: "pcm"` 时线性插值重采样到 24 kHz（`audio/pcm`）；`mp3/opus/aac/flac` 也按 WAV 返回并由 Content-Type 标明；`voice`/`speed` 忽略。 |
| `POST /v1/audio/transcriptions` | `<endpoint>/agenttool/v1/asr` | 语音转文字（模型 `workbuddy-transcribe`）：接受 `application/json` `{audio 或 file: base64, filename?, mime?, response_format?: "json"|"text"}`，或 `Content-Type: audio/*` 原始音频（base64 传入）；转发为上游 multipart 字段 `audio`；响应 `{text}` 或纯文本；`verbose_json/srt/vtt` 拒绝，`/v1/audio/translations` 返回 400。**不支持 multipart 表单上传**（沙盒限制），音频 ≤ ~1 MB。 |
| `POST /v1/embeddings` | `<endpoint>/v2/embeddings` | 文本嵌入：模型 `bge-m3`（可带 `workbuddy:` 前缀）；`input` 字符串或字符串数组，最多 256 条、每条 8192 字符，空串拒绝；规范化上游 `{code,msg,model,data,usage}` 为 OpenAI 形状；`code 11351` → 404 `model_not_found`，条数不符 502。 |
| `GET /health` | — | 健康检查。 |

所有非聊天端点与聊天共用：多账号路由（`ignoreCatalog`，媒体/语音/嵌入不查聊天目录）、限流/余额/模型额度避让（账号级 403/风控绝不换号）、`invalid_token` 401 续期一次、统一 OpenAI 错误形状、实时脱敏记录（`kind` = `messages` / `responses` / `image` / `video` / `tts` / `asr` / `embedding`）与当日积分累计。上游较慢的端点（图片 / 视频 / TTS / 嵌入）超过 20 秒仍未完成时先以 HTTP 200 + `more:true` 应答再补写正文，避免超过 `network.request` 30 秒期限。**Kettu 的 `providers.register` 模型结构只有 `id / name / contextWindow / maxOutputTokens / reasoning`，没有模态字段**，因此图片 / 视频 / 语音 / 嵌入模型不写入 Kettu 聊天供应商，只在模型页「图片 / 视频 / 语音 / 嵌入模型」卡片展示（可由「在 /v1/models 中列出媒体 / 语音 / 嵌入模型」开关控制仅影响 `/v1/models` 展示）。**0.4.24 起这些模型自动注册为 MCP 服务器 `workbuddy-media`**（`<本机监听地址>/mcp`，`extensions.addMcpServer`），安装插件后新开的智能体会话即可直接用 `workbuddy_*` 工具生成图片 / 改图 / 生视频 / 语音 / 转写 / 嵌入，无需自己发 HTTP 请求；上述 HTTP 端点仍然保留给手写脚本或其它客户端使用。

**无需 API Key**：Kettu 注入的本机供应商不带密钥（走回环监听器路径），插件用已登录账号的 OAuth 令牌鉴权。外部 / 局域网客户端走 0.4.25 的 `/u/v1/...` + `Authorization: Bearer <用户访问密钥>`，密钥在面板「设置 → 局域网访问」查看、修改与重新生成。

### API Key 账号（0.4.14）

面板 → 账号 → **添加 API Key**：选择国内版 / 国际版并粘贴在对应密钥页（`www.workbuddy.cn/profile/keys` / `www.workbuddy.ai/profile/keys`）创建的 API Key（如 `ck_…` / `pt_…`）。密钥按官方 CLI 口径同时作为 `Authorization: Bearer` 与 `X-API-Key` 发送，`X-User-Id: anonymous_<末 8 位>`，不带 `X-Domain`；不续期、被拒只记错误不标过期；积分未知（不请求积分接口）、不参与签到与个人成长任务；参与聊天与媒体 / 语音 / 嵌入转发（受路由模式约束，`manual` 模式同样可选）。只有 `ck_` / `pt_` 开头的密钥读取 `/v3/config` 目录，其它密钥不会被请求目录。面板只显示 `key …` + 末 4 位，完整密钥只存在账号存储 `account:<id>`（`source:"key"`）里，快照 / 日志 / 实时行全部脱敏。

### 同模型多账号路由（0.4.7）

在「模型」页选择路由模式胶囊并保存，默认 **smart / 智能**；同页可配置每个账号是否参与（紧凑行，右侧显示该账号实际转发使用的 User-Agent 标签，长值省略、悬停看完整 UA），manual 模式下显示手动账号选择与顺序 / 1–1000 权重输入（非手动模式不显示顺序 / 权重，保持默认值）。供应商注入开关也在模型页。自动签到、任务时段、技能分享和盲盒设置移至任务页，通用设置仅保留通知；保存 / 恢复默认只作用于本页字段，后端偏好串行合并，不覆盖其它页草稿或模型选择。

| 模式 | 行为与数据来源 |
| --- | --- |
| smart / 智能 | 有余量账号中，积分最早到期或企业额度最早重置优先，无时间数据按顺序 |
| order / 顺序 | 按用户顺序，明确不可用才换下一个 |
| drain / 用完再换 | 持续用当前账号直到不可用，更靠前账号恢复后不抢回 |
| pace-drain / 均衡用完 | 余额 / 距到期小时数最高者优先，选中后持续使用 |
| rotate / 轮询 | 每个新轮次轮流，同轮工具结果保持同账号 |
| usage / 余量最多 | 已知积分余额最多优先，未知最后 |
| pace / 均衡 | 余额 / 距最近积分到期或额度重置小时数最高优先 |
| weight / 权重 | 平滑加权轮询，不按权重成批连续发送 |
| fast / 最快 | 仅用成功真实流式请求的首字节延迟和每输出 token 耗时，按近期平滑速度加权，定期探索未知账号 |
| cheap / 最便宜 | 目录积分倍率（`/v3/config` 的 `credits`，rate）最低优先，未知最后（0.4.24 起只用官方目录数据） |
| expiring / 免费将到期 | 免费促销（当前生效且免费的 `modelPromotions`）最早到期优先，再付费智能 |
| free-cheap / 免费再低价 | 目录免费优先，再按目录倍率排序 |
| fit / 刚好装下 | 目录上下文窗口（`maxInputTokens`）能装下请求的最小值优先，未知最后；与估算 token + max tokens 比较 |
| free / 免费优先 | 仅取真实目录倍率 0 或当前生效的免费促销 |
| manual / 手动 | 只使用该版本指定账号，不退回其它账号 |

缺少依据时显示「当前账号数据不足」，同模型没有差异时显示「同模型无差异」，再按稳定顺序处理。**0.4.24 起移除了「用户配置」（按模型自定义价格 / 容量 / 免费到期）**：路由与面板只使用官方 `/v3/config` 目录中的真实数据（倍率 `rate`、上下文窗口、免费标记、当前生效的促销）；旧 `prefs.routing.accounts[id].models` 在读取时被忽略并丢弃。不声称从 WorkBuddy 获取免费套餐或精确货币价格。免费属性只影响排序，不覆盖服务返回的额度阻塞。

所有聊天入口使用同一路由器，先排除过期、禁用、已知零余额、冷却、已知模型不可用与已知容量不足的账号；只在已确定的国内或国际版本内使用原模型，路径与模型前缀版本冲突时返回 400。真实目录按账号和身份缓存；未知目录不编造模型表，发送前读 config 再确认，config 失败保留未知语义。

频率 429 读取 Retry-After（秒或 HTTP 日期），未提供时保守冷却 60 秒。**429 / 14017（试用未激活）** 归类为 `trial-not-activated`：仅国际版账号按需调用激活流程（GET 海外注册页 → 缺地区时取白名单地区（优先 SG）提交 → 复查注册页 → POST `/billing/ide/trial` 领一次性试用包，600 秒每 uid 冷却），成功后清除该阻塞并重试同一账号一次，失败或冷却中按 10 分钟软冷却避让并在面板显示「试用未激活」。结构化 **14018** 阻塞账号积分；**6004（模型额度）只阻塞「该账号 × 该模型」**，不封账号，同账号其他模型与其他账号照常路由，阻塞键在同一额度窗口的别名间共享（`-sg`、`/v3/config` `ModelRateLimitCap.lines` 的 freeId/paidId 配对）。6004 的重置时刻优先取响应 JSON（顶层 / error / data / extra 的 `reset_at` / `resetAt`）或正文墙钟（英文 `reset at … UTC±8`、中文 `将在 … UTC+8 重置`，支持 JSON `\uXXXX` 转义）；解析不到或已过期时默认到**北京时间次日零点**（忽略短暂的 Retry-After，不再长期避让或阻塞整号），到期后自动解除并恢复路由。已吊销（401 + 12153/revoked 或 invalid_grant/refresh revoked）的账号会自动持久化关闭会话路由并标注「会话已吊销」，重新登录后自动恢复（手动关闭的账号不会被自动打开）；启动时归一化历史吊销账号。面板账号卡、`status` 输出与 `accounts` 工具汇总当前冷却（到何时、原因）与已暂停路由状态。普通频率 Retry-After 不作为额度恢复时间。14018 只认明确 `reset_at` / `resetAt`、更新的正余额（账号积分）或重新登录；未知模型 / 渠道限制可由账号页刷新成功清除，不清除已知空余额或尚未到时的明确冷却。token 自动续期不解除额度阻塞。阻塞保存在独立 routing-state（含 `capAliases` 与 `quotaResets`），重载后仍生效。

#### 模型额度窗口与 5% 预留（0.4.17）

- **数据源核实（真实账号只读探测，不输出令牌）**：`/billing/meter/get-user-resource`（45 行套餐）、`get-user-resource-summary`、`get-user-resource-free-packages` 只有账号 / 套餐级积分字段，没有逐模型、每日或限额字段；`/v3/config` 的 `productFeaturesConfig.ModelRateLimitCap.lines` 只有 `freeId` / `paidId` 别名配对（实测如 `hy4flash-free`/`hy4flash`、`hy4.1-flash`/`hy4.1-flash-paid`），没有数字额度；`modelTiers` 只是优先级，`tokenUsageThresholds` 只用于上下文压缩；企业端点 `get-enterprise-user-usage` 也只有账号级 `credit` / `limitNum` / `cycleStartTime` / `cycleEndTime`；6004 正文只在拦截时给出重置时刻，没有日额度数字。因此不存在可读取的上游逐模型日额度，本插件按参考仓实测上限本地估算并明确标为估算。
- **估算上限（取自 Magpie 实测窗口）**：国内版 `deepseek-v4.1-flash`（含别名 `deepseek-v4.1-flash-sg`）**2 亿 tokens / 24 小时**；国际版 `deepseek-v4.1-flash`（含 `-sg`）**5000 万 / 24 小时**；国际版 `kimi-k3.2-flash` **2500 万 / 5 小时**。`/v3/config` 的 `ModelRateLimitCap` 别名配对在运行时并入同一窗口。
- **已用统计**：读取本机 `forward-live`（最多 200 条）中 `state=done` 的转发行，按账号（新行 `accountId`；旧行回退 `accountName + uidTail`）与模型窗口（主模型 + 别名）汇总 `prompt_tokens + completion_tokens`（即 `total_tokens`）。WorkBuddy 的 `prompt_tokens` 已包含 `cached_tokens`（真实数据核对：`cached_tokens ≤ prompt_tokens` 且 `total_tokens = prompt_tokens + completion_tokens`），因此等价于 Magpie 的 `in + cache_read + out`，不会再把 `cached_tokens` 加一遍。失败 / 进行中的行不计。
- **窗口**：没有上游重置时按**北京时间自然日**（24h 窗口；kimi 5h 按北京时钟对齐的 5 小时块）统计，到边界自动重置；有 6004 时以其重置时刻作为窗口结束；重置过期后把该重置时刻记为下一窗口起点（持久化在 `routing-state.quotaResets`），避免把重置前的本地用量再次计入。`live.clear` 会清空本机用量统计。
- **95% 软排除（保留最后 5%）**：路由判定（`wbRouteSelect`）先检查每个候选账号在该模型窗口的本地用量；已用 ≥ 95%（`ceil(cap × 0.95)`）即写入持久化的 `model-quota-reserve` 阻塞，`until` 为窗口重置时刻，**只跳过该账号 × 该模型**，同账号其他模型照常路由，窗口重置后自动到期清除并恢复路由。软排除不会覆盖已有的其他模型阻塞（如 `model-offline`）。真实 6004 与软排除一样按账号 × 模型持久化，重启后继续生效，到期自动解除。
- **账号卡片「有限额模型」**：`renderAccountCard` 底部常驻列出该账号有数据的限额模型（无数据不显示、不编造数字）：模型名、估算标记、日额度 / 5 小时额度、本机已用、重置时间（上游重置或窗口重置）以及是否已暂停路由；中英双语，全部用 `el()` 文本节点渲染，只含数字与模型名，不含令牌。原生状态页与输入框下方 `credits-summary` 维持现状，不重复列此列表。

每请求每账号至多一个候选尝试，最多 8 个，共用 25 秒响应头期限。invalid_token 仍正常刷新一次；普通网关 401/5xx 不标记过期，明确撤销才过期。仅对无输出的明确限流、认证不可用或模型不可用切换；403 / 渠道风控停止当前请求且不切换身份。传输超时、断开或流已开始后绝不重放、拼接；流内明确额度错误只影响后续路由。全池不可用返回错误及有依据的 Retry-After，不虚构恢复倒计时。

选择和调度统计串行执行，避免 storage await 令并发 rotate / weight 全选一个账号。同轮粘性从已有 conversation / turn 派生，只保留 hash、账号 id 和时间，30 分钟过期、最多 512 项；新轮次重新调度，账号不可用时安全重选。drain 当前账号和轮询游标在脚本生命周期内保留，重载后重新开始；额度阻塞持久保留。速度指标 24 小时后视为未知。目录 / 速度记录限量，额度阻塞超过 1000 项时合并为保守账号级暂停，可主动刷新或重新登录恢复，不静默丢弃仍生效的限制。

实时记录增加模式、候选数、跳过原因、逐次账号 / HTTP / 耗时 / 冷却及最终选择理由，继续白名单、限长、跨账号令牌脱敏与 200 条上限。hello 首次 50 条，不增加后台轮询。默认跟随真正最新请求，手动点历史才暂停；高亮实时按钮、裁剪或清空恢复跟随，展开 / 折叠状态不被轮询重置。

上下文卡片显示输入缓存 cached / prompt 百分比。只读上游 usage：prompt_tokens_details.cached_tokens → prompt_cache_hit_tokens → cache_read_input_tokens → cached_tokens → input_tokens_details.cached_tokens（兼容 cacheReadInputTokens），仅认有限非负数，同包正数不被别名 0 覆盖。明确 0 与缺失分开，新记录缺失显示「未返回」，旧记录显示「旧记录未保留 / 未知」，不能据此声称上游未发送；completion 缓存不算输入缓存。

---

### 默认桌面身份的 CLI 请求头核对（0.4.1）

依据 [官方 packages/workbuddy/index.mjs](https://github.com/magpie-community/plugins/blob/main/packages/workbuddy/index.mjs) 的 sign、cliAgent、chatHeaders、liveModels、sendReports、meterAsked 与 checkinAgent 核对（2026-12-24）。聊天首次发送、401 续期后重发、400 纠错重试和大请求分块上传均使用构造后的头，不透传调用方原始鉴权或任意请求头。

| 出口 | 请求头策略 |
| --- | --- |
| wbForwardChatHeaders / wbForwardOpen | Bearer、X-User-Id/Domain/Product、X-IDE-Type/Name/Version、X-Requested-With、X-Agent-Intent/Purpose/Type/Runtime/Core、X-Private-Data、企业头、conversation/request/message/root ID、X-Client-Version/Platform/Product、trace/B3 链路头、baggage、完整 X-Stainless-*；桌面与 CLI 聊天体注入 cache_retention: "long"（VSCode 保持原体）；custom 模型按官方同时去掉 X-Private-Data 和 X-Agent-Intent。 |
| wbModelCatalog / 聊天 config / GET /v1/models | wbRequest 按官方 sign + CLI UA + Accept: application/json；去掉成长中心的 Origin/Referer/Content-Type/X-No-Enterprise-Id，不加聊天专用 X-Stainless-* 或 X-Private-Data。 |
| wbReportEvents / wbReportBase / wbSendReports | 国际版上报 body 的 ideVersion/extVersion 与站点一致；CLI UA、Bearer、X-User-Id/Domain/Product、X-Requested-With、X-Request-ID、企业头，Accept: application/json, text/plain, */*；不添加聊天专用头。wbWithGrowth 的 growthEvent 保持官方格式。 |
| wbMeter / wbBillingRequest | 普通积分/账单使用 WorkBuddy/<app>；两条签到接口使用官方 Electron Windows UA（Chrome 138.0.7204.251 / Electron 37.10.3）；summary/paid/free packages 使用 zh/en Accept-Language。成长任务的 desktop/web/mp 通道保持各自客户端协议。 |

国内版 endpoint 为 copilot.tencent.com，app 5.13.2、appName WorkBuddy、CLI 2.185.0；国际版为 www.workbuddy.ai，app 5.13.4、appName workbuddy-ai、CLI 2.185.0。聊天 SDK 头为 7.39.0 / v22.21.1 / Windows / x64 / node / Retry-Count 0 / Timeout 1200 / Lang js。0.4.1 修正目录头和签到 UA 后仅做离线协议验证，未用真实账号重新请求上游（0.4.15 指纹对齐同为本机离线核对）。

### 每账号转发身份（0.4.2）

账号卡片的「转发身份」使用胶囊按钮切换桌面端 / VSCode / CLI，选中项高亮，切换中暂时禁用以避免连点；国内版 CLI 以警示描边标记，选中后在按钮下方显示风险说明。旧账号未设置时和新账号默认都是桌面端。选择持久保存在账号对象 identity 中，续期、积分刷新和同账号重新登录保留，删除账号随对象清理。切换后下一次转发生效，一条已经开始的请求连同重试和上报会固定使用启动时的身份。accounts 工具同时显示 identity 和国内 CLI 风险提示。

这是整套匹配的身份头，不随机更换 UA，也不因 429/其它错误自动切换。只影响聊天（含 400 纠错重试）、转发目录（聊天前 config、模型目录刷新、GET /v1/models）与国际版回答完成后的 /v2/report；签到、积分与成长任务仍使用原来的官方客户端通道。

协议参考 [workbuddy2api-hub backend/wb_identity.py](https://github.com/niyouqianma/workbuddy2api-hub/blob/main/backend/wb_identity.py)。本轮读取用户提供的本机参考副本，没有下载或调用该网关，也没有把该源码副本放入项目。

| 身份 | UA / IDE | 专用头、会话与端点 |
| --- | --- | --- |
| desktop（默认） | 国内 WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0；国际 WorkBuddy/5.13.4 workbuddy-ai/5.13.4 CLI/2.185.0。IDE Type/Name 为 WorkBuddy，Version 为各站点 app。 | 0.4.15 起对齐 hub 桌面兼容档：runtime local-agent、Core agent-cli、SDK 7.39.0、稳定 conversation/turn，X-Root-Request-ID = conversation request ID，X-Request-ID = message ID，X-Private-Data true；X-Client-Version = 站点 app、X-Client-Platform windows、X-Client-Product（国内 WorkBuddy / 国际 workbuddy-ai），B3 四段含父 span 与 traceparent，baggage 带 conversation/turn，聊天体注入 cache_retention: "long"。国内保持 copilot.tencent.com，国际 www.workbuddy.ai。 |
| vscode | VSCode/1.151.1 CodeBuddy/4.12.44272834；IDE Type/Name VSCode，Version 1.151.1。 | X-Product-Version 4.12.44272834、X-Env-ID production、X-Agent-Intent craft / Type main；32hex conversation/request/message，X-Request-ID = conversation request ID；独立 UUIDv4 X-Request-Trace-Id，B3 四段且父 span 同源，无 traceparent/root/Stainless/runtime/core/purpose。聊天附 X-Model-ID 与官方监控时间戳 monitor_promptPrepareStartTime / monitor_httpSendTime，辅助目录/上报不带这些头。X-Private-Data 仅国际版带 true，国内不带。国内端点与 X-Domain 为 www.workbuddy.cn，国际为 www.workbuddy.ai。 |
| cli | CLI/2.191.9 CodeBuddy/2.191.9；IDE Type/Name CLI，Version 2.191.9。 | Intent craft、Purpose conversation、Runtime other、Core agent-cli、Type main；SDK 7.39.0（其余 Stainless 与桌面一致）；稳定派生带连字符 conversation ID、稳定 turn/root ID，X-Root-Request-ID = conversation request ID；X-Request-ID = 每次发送的新 message ID；B3 四段含父 span，并带匹配 traceparent；聊天体注入 cache_retention: "long"。X-Private-Data 企业 true / 个人 false。国内 copilot.tencent.com，国际 www.workbuddy.ai。 |

三者均由账号 Bearer、X-User-Id、X-Domain、X-Product SaaS 与企业头签名。custom/custom-local 模型继续同时去掉 X-Private-Data 和 X-Agent-Intent。目录与上报使用账号的同一身份；默认桌面模式保留这些辅助端点原有精简头集合，VSCode/CLI 使用各自匹配头族。国内 app 保持本项目已核对的 5.13.2，不回退参考文件的 5.13.1。

**国内独立 CLI 风险**：参考 [issue #199](https://github.com/niyouqianma/workbuddy2api-hub/issues/199) 的用户报告，一批国内账号在旧独立 CLI UA 与自动切换、集中刷新等行为叠加后，续期令牌被上游以 12153 / invalid_grant 吊销；不能据此认定某一个头就是原因。本插件默认桌面端，选择国内 CLI 时在选项、账号卡片和工具输出明确提示「国内版使用独立 CLI 身份存在被上游风控/强制重新登录的风险」，没有自动身份兜底。

**已知差异**：VSCode 身份的两个官方监控头 `monitor_promptPrepareStartTime` / `monitor_httpSendTime` 带下划线，Kettu 在域名白名单网络权限下只接受 `^[A-Za-z0-9-]{1,100}$` 的请求头名；为完整保留它们，插件额外声明 `network:*` 权限，使宿主按 `^[A-Za-z0-9!#$%&'*+.^_\`|~-]{1,100}$` 放行下划线头名（`network:*` 只用于放宽头名校验，插件代码实际仍只向 WorkBuddy 官方域名发请求）。这些模式仅构造已核对的头部语义，并不运行真实 VSCode/CLI，也不模拟其 TLS 指纹或设备 SDK。Windows/x64/node v22.21.1 为本机固定协议值；B3 父子 span 是合成关系。沙箱无 gzip，桌面与 CLI 发送原有 JSON（桌面/CLI 聊天体注入 cache_retention: "long"，VSCode 不注入），不增加 Content-Encoding，也不做会话正文标记或额外字段剔除规则。续期请求（/v2/plugin/auth/token/refresh）0.4.15 起带 X-Client-* 三件套、traceparent/三段 b3/X-B3-* 与桌面同源 UA（X-Auth-Refresh-Source 国内 workbuddy / 国际 plugin）；账号对象只有带真实 deviceToken 时才透传 X-Device-Token，不伪造设备令牌。国际版 5.13.4 的 build.commit / releaseDate 未核对，上报元数据沿用此前值。活跃事件 body 保留现有 WorkBuddy 协议，未声称完整复刻其它客户端内部埋点。独立 CLI 国际版使用 www.workbuddy.ai 而非官方产品默认的 www.codebuddy.ai，沿用参考网关的端点差异。新增身份仅离线验证，真实上游接受情况留待父会话重载后核验。

### 实时请求记录

打开「实时 / Live」可看最近 200 条聊天转发（包含准备阶段拒绝的请求），按开始时间倒序显示为紧凑列表。每行按列展示状态点、模型、结果状态、时间、耗时、路由、HTTP/阶段/错误摘要、tokens 和积分；过长内容省略并可悬停查看，点击整行展开完整详情。窄屏自动折行并收起 tokens 列，完整 tokens 和积分来源仍可在详情查看。列表上方是**路由决策视图**（单页纵向，默认跟随真正最新一条）：

- **请求路由**：KETTU / 客户端 → 模型 → 版本（国内版 / 国际版）→ 账号（含 UID 尾号）→ 结果，节点间用内联 SVG 箭头连接；旁边显示该请求摘要（时间 · 耗时 · HTTP 状态 · tokens · 积分）。窄屏自动纵向堆叠。
- **KPI**：请求数、成功、失败、进行中、成功率（成功 /（成功+失败））、平均耗时（不含进行中）、累计积分（当前列表内已返回的积分合计）。
- **时间花在哪里**：按阶段耗时绘制堆叠条与明细列表——准备 / 路由（`tPreparedMs`：开始处理到路由与请求包装完成）、上游连接（`tOpenMs`：路由完成到上游响应头返回）、首字节（`tFirstByteMs`：路由完成到收到首个上游数据）与流式输出（`tFirstByteMs` 到结束）、完成（`tEndMs` 总耗时，等于 `durationMs`）；失败请求高亮停下的阶段；进行中请求按当前已用时间延伸最后阶段；旧记录缺少阶段时间戳时显示占位。
- **上下文窗口**：按请求体 `messages` / `tools` 估算各类 token 占用量——系统提示词（role=system/developer 与 `system`）、工具定义（`tools` 的 JSON）、工具结果（role=tool 与 `tool_result` 内容）、对话内容（其余文本）——以堆叠条 + 图例显示估算 token 与占比；上游返回 `prompt_tokens` 时并列对照。**估算口径**：CJK 字符约 1.5 字符/token，其余约 4 字符/token，向上取整；仅保存各分类 token 数字、消息数、工具数，**绝不保存对话正文**。请求体缺失或旧记录没有统计时显示「暂无上下文统计」。
- 点击列表行会把它设为选中请求（同时展开详情），上方四块随之切换；选中项被清空或移出列表时回退到最新一条。保留全部 / 成功 / 失败 / 进行中查找、清空与 2 秒刷新。

记录包含请求 ID、起止时间、耗时、请求模型 → 解析模型 → 国内/国际版 → 账号名、账号 ID（`accountId`，用于本机按账号统计模型额度）与 UID 尾号、路径、消息/工具数量、stream/max tokens、准备/路由/上游连接/响应/完成或失败阶段、阶段时间戳（`tPreparedMs` / `tOpenMs` / `tFirstByteMs` / `tEndMs`）、上下文组成估算（`context` 数字字段）、HTTP 状态、脱敏错误，以及上游实际返回的 prompt/completion/total tokens。只记录受限元数据，不存消息正文、工具内容、请求头、令牌或原始上游响应。

**今日已用积分（合计）**：账号页顶部统计条显示「今日已用积分（合计）」，按北京时间自然日累计当天 `state=done` 转发的积分（`upstream` 上游返回与 `balance-delta` 余额差估算都计入，并在下方标注含估算值与次数），失败请求不计。累计保存在插件存储 `credit-daily`（`{ day, total, estimated, count, byAccount }`，只含数字、日期与账号名），跨天自动从零开始；清空实时列表（`live.clear`）不会清空当日累计，记录超过 200 条窗口也不影响。旧版本升级后首次启动会从当日实时记录汇总填充一次，之后只按转发完成累加，不重复计算；不为此额外请求上游计费接口。

积分优先取 SSE 顶层或 usage 内明确的数值 credit/credits/credits_used/credits_consumed/credit_cost，标为「上游返回」；没有时仅在请求期间账号存储的积分余额确实更新后，显示前后差并标为「余额差估算」。余额差可能包含同时发生的其他请求或任务，不是精确计费。没有可用数据时显示「积分未返回」，不会用 tokens 或目录倍率编造扣费。插件不会为了记录额外请求计费接口。

脚本通过独立队列把受限字段写入 storage 的 forward-live（按 `liveLimit` 与 900,000 字节预算写前裁剪，单行过大自动压缩；0.5.1 起写入失败按 5/10/20/40/80/160 秒退避、上限 5 分钟），阶段变化时广播 ui.postMessage；无打开页面时 API 返回 0。面板 hello 快照只携带最近 50 条实时记录、账号 / 任务 / 设置 / 供应商等数据并行读取，页面先渲染顶栏、页签与加载占位再等快照到达；打开实时页时 `live.poll` 拉取完整 200 条，此后每 2 秒补齐；脚本不新增周期循环。中间阶段（路由 / 上游连接 / 首字节）的 `forward-live` 写盘合并节流，开始与结束立即写入。进行中记录在插件重新加载后标为已中断。清空不会取消请求，清空时尚在进行中的记录结束后也不会重新出现。存储或推送失败不会导致聊天失败。

HTTP 与最终结果分别展示：响应未完成时的 EOF、SSE 错误或调用方断开可能保留 HTTP 200，但记录仍标为失败，并注明 response 阶段。为消除宿主日志里大量刷屏的 `Host call "network.finish" failed: The handle is unknown, or what it stood for has ended`，转发收尾改为「终止帧缓冲 + 末次写入与 `network.finish` 紧邻发出」：读取循环把终止事件（`finish_reason` / `[DONE]`）及其后字节暂存，收尾时把最后一笔 `network.write` 与 `network.finish` 在同一宿主轮次内背靠背发出，宿主会先写完再结束、赶在调用方读完终止事件关闭句柄之前完成，因此正常聊天不再向已被宿主遗忘的句柄发起 `network.finish`；检测到调用方断开（心跳或正文字节写入失败）时直接跳过 `network.finish` 并关闭上游。响应已经完整投递后，收尾残留的 `network.finish` 句柄已结束错误不会改成失败，成功统计与活跃上报继续执行；而最后一笔写入未能投递时仍计为失败，已有上游错误也不会被收尾错误覆盖。usage 仅显示收到的部分；无上游 usage 时不推算 tokens。沙箱不支持 gzip，仍使用原有 4 MB 请求限制、25 秒响应头期限和分块上传；SDK Timeout 1200 是协议头，不代表宿主允许等待 1200 秒。此收尾修复已离线验证，真实客户端重载与宿主日志验证留待父会话完成。

### 账号过期通知

首次进入过期状态会发送一次「WorkBuddy 账号已过期」系统通知，包含账号名、国内/国际版本、插件版本与脱敏原因。通知按账号持久去重，同一状态不会因每分钟唤醒或重复请求重弹；重新登录成功后重置，移除账号时随账号对象一起删除。关闭「系统通知」时不弹窗，重新开启也不补发这一轮通知。无续期令牌、续期令牌过期/被拒和聊天鉴权被拒会标记过期；临时断网或刷新服务 500 不会被当成账号过期。

## 设置

日常设置全部在 WorkBuddy 面板（左侧栏 → WorkBuddy → 各页签）里修改，保存在插件自己的存储（`prefs`）中，不再出现在插件页：

| 面板位置 | 项 | 默认 | 说明 |
| --- | --- | --- | --- |
| 任务 | 每日自动签到 `autoCheckin` | 开 | 每天在签到时间（北京时间）为每个可用账号签到一次 |
| 任务 | 签到时间 `checkinTime` | `09:05` | `HH:MM`，北京时间 |
| 任务 | 自动执行成长任务 `autoTasks` | 关 | 到任务时段时执行「执行全部」 |
| 任务 | 任务时段 `taskTimes` | `09:15,21:15` | `HH:MM` 逗号分隔，北京时间 |
| 任务 | 自动分享技能给好友 `skillShare` | 关 | 允许自动执行 `skill_share` |
| 任务 | 旅行后自动开 Buddy 盲盒 `buddyAuto` | 关 | 消耗成长能量 |
| 任务 | 活动 App 对话 `campaignApp` | 关 | 允许自动执行活动里的 App 对话任务（会消耗积分，创建云端 App 会话） |
| 设置 | 系统通知 `notify` | 开 | 签到 / 任务完成、需要重新登录时通知 |
| 模型 | 注入 WorkBuddy 模型供应商 `registerProviders` | 开 | 关闭即从 Kettu 移除供应商，重新打开恢复注入 |
| 模型 | 每个版本的模型选择 `models[site]` | 全部（`null`） | 只把点选的模型写入 Kettu；`[]` 表示一个都不选（用占位模型） |
| 模型 | 在 `/v1/models` 中列出媒体 / 语音 / 嵌入模型 `media.models` | 开 | 关闭后 `/v1/models`（与 `/v1/cn/models`、`/v1/intl/models`）只列聊天模型；`/v1/media/models` 与各端点不受影响 |
| 设置 | 局域网访问 `access.lan` | 关 | 偏好开关（提示并显示局域网地址）；还需在插件页打开宿主开关「允许局域网访问 / Allow from your local network」 |
| 设置 | 访问密钥 `access.key` | 首次随机生成 | 8–64 位字母 / 数字 / `. _ -`，可改可重新生成；旧密钥立即 401；外部客户端 `Authorization: Bearer <密钥>` 调用 `/workbuddy/v1/...`（旧 `/u/v1/...` 仍可用） |
| 设置 | 本机局域网 IP `access.lanIp` | 空（自动读取，可覆盖） | 0.5.0 起由原生伴随程序自动读取（`lanIpSource: "native"`，可在面板切换多网卡或点「重新探测」）；手填为覆盖（`manual`，留空恢复自动）。私有 / CGNAT / 链路本地 IPv4；局域网 Base URL、接口表与复制文本显示真实 IP（无 `<LAN-IP>` 占位符） |
| 设置 | 固定地址反代 `native.reverse` | 随局域网开关 | 局域网访问开启时伴随程序在 `http://<LAN-IP>:<端口>` 提供 `/workbuddy/v1/...`（无随机段），停止后不占端口；不需要单独设置 |
| 模型 | 每账号预留 20 积分 `WB_BALANCE_RESERVE` | 20 | 非 API Key 账号已知余额低于 20 不路由（`balance-reserve`）；卡片与路由账号行显示「预留 20 积分 · 已暂停路由」 |
| 模型 | 模型额度已用 `quota-usage` | 空 | 独立持久化的窗口 tokens / 调用次数（不依赖实时记录）；窗口重置清零，手动刷新余额不清空；上游限额时显示满值 100% |

> 0.4.25 的局域网访问设置（开关、可改密钥、地址与接口列表）在面板「设置 → 局域网访问」里，存在插件存储 `prefs`；Kettu 插件页仍需用户手动打开「允许局域网访问 / Allow from your local network」，插件无法读取或修改它。0.5.0 起同一区块另有：原生伴随程序状态、自动读取 / 重新探测 / 网卡切换、固定地址（无随机段）Base URL 与接口表（「固定地址」主机切换）。

插件页只剩一个设置：**本机模型转发地址** `relay_origin`（url，默认已帮你填好 `http://127.0.0.1:57675`）。它供 Kettu 的 `network.custom` 放行本机回环供应商地址；Kettu 要你亲手改一次本机地址才放行（在末尾加个 `/` 再点一下别处，没有保存按钮；脚本与助手无权修改 url 设置），改完模型就会自动注入，端口固定所以地址不会变。

时间解析：`HH:MM` 或 `H:MM`，最多 12 个；保存时格式不对会提示。所有定时都按北京时间（UTC+8）计算。

---

## 权限与隐私

| 权限 | 用途 |
| --- | --- |
| `network:copilot.tencent.com` | 国内版登录 / 续期 / 签到 / 模型目录 / 模型转发 |
| `network:www.workbuddy.ai` | 国际版同上的域名 |
| `network:www.workbuddy.cn` | 国内版任务接口、网页端事件上报 |
| `network:www.codebuddy.cn` | 国内版小程序任务、账单（补偿 / 礼包）、技能市场 |
| `network:open.workbuddy.cn` | 技能分享渠道 |
| `network:*` | 让 Kettu 宿主放行官方 VSCode 身份带下划线的监控请求头（`monitor_promptPrepareStartTime` / `monitor_httpSendTime`）；插件代码实际仍只向上面列出的 WorkBuddy 官方域名发请求 |
| `network.listen` | 本机 OpenAI 兼容模型转发监听（0.4.25 起可通过用户密钥路径 `/u/v1/...`；0.4.26 起固定 `/workbuddy/v1/...` 在局域网访问；需用户在插件页打开 Allow from your local network） |
| `network.custom` | 允许 Kettu 供应商访问本机转发地址（`relay_origin` 设置） |
| `background` | 每分钟唤醒一次：轮询未完成的登录、执行定时签到 / 任务、按 60 分钟周期更新模型目录；同时让脚本在 Kettu 启动时常驻 |
| `providers.register` | 注册 / 更新 / 注销 WorkBuddy 模型供应商 |
| `system.open` | 只在面板点击后打开浏览器登录页 |
| `system.notify` | 任务 / 签到完成与需要重新登录的通知 |
| `system.clipboard` | 0.4.25 起：设置页「局域网访问」的复制按钮把密钥 / 地址写入宿主剪贴板（仅 `system.clipboard.write`，不读取剪贴板） |
| `tools` | 5 个智能体工具：`accounts`、`checkin`、`run_tasks`、`task_list`、`status` |
| `native`（High） | 0.5.0 起：运行随包附带的 Go 伴随程序（`sh.kettu/bin/kettu-workbuddy-win32-x64.exe`）。用途：读取本机局域网 IPv4（自动填 IP）、在局域网 IPv4 上开固定端口反代（无随机段固定地址，仍校验用户密钥）、只读读取用户选择的本地账号导出文件（≤2 MB）、TCP 端口探测。伴随程序以用户权限运行、不接触令牌；安装时 Kettu 显示「自带程序 / Bring its own program」提示并列出程序名与大小，更新若更换程序会再次等待用户同意 |

- **令牌存储**：`access` / `refresh` 令牌只保存在插件自己的 `storage`（账号对象）里；面板快照、运行记录、工具返回和通知都不包含令牌。日志与错误信息写入前会遮盖 JWT、`Bearer ...` 形态文本以及该账号的令牌原值。0.4.25 的用户访问密钥保存在 `prefs.access.key`，只在设置页按需请求的 `access` 消息里下发供展示 / 复制；本机局域网 IP 存在 `prefs.access.lanIp`（只进快照摘要与设置页，不含监听器密钥）；快照只带 `keyTail`，日志、实时行、状态输出与工具返回都不含密钥或含密钥地址（实时行路径去掉 `/u` 前缀）。
- **不发送给第三方**：所有请求只发往上表列出的 WorkBuddy 域名；不使用任何中转或统计服务。
- **不主动读文件、不调用 shell、不读取 Kettu 会话内容**：脚本本身仍受沙箱限制；只有用户在面板「导入账号」里明确选择的本地账号导出文件会经伴随程序只读读取（≤2 MB，仅常规文件），不读取其他路径。
- **账号同步 / 备份说明**：续期令牌是一次性轮换的；不要把插件存储复制到多台机器同时使用，否则会互相把对方挤下线。

---

## 已知限制与待真号实测

- 0.4.7 路由、额度分类、缓存 usage 和设置迁移仅做离线 / 演示预览验证。0.4.17 已用真实账号只读探测账单与 `/v3/config` 字段（确认没有上游逐模型日额度，`ModelRateLimitCap` 只有别名配对），但未真实触发 6004 验证其文案解析；6004 与重置规则取自 workbuddy2api-hub / Magpie 的实测记录，仍待真号撞线核验。业务接口路径和任务流程未改；聊天 config 取消内部 429 重试。fit 使用文本估算，不能保证多模态或服务端 tokenizer 精确 token 数；余额快照可能滞后，不能预留并发真实消耗。已有 400 正文兼容纠错保留，403 与风控不触发切换或正文纠错。

- **0.4.14 新增端点与任务列表均只做离线测试，未用真号核验**：`/v1/messages` 仅按 Magpie README 的实测结论对国内版 `claude-*` 直通；`/v1/responses` 为最小文本桥接；图片 / 改图 / 视频（`/v2/images/*`、`/v2/videos/generations` 与 `/v2/videos/tasks`、`videoGeneration` 字段）、TTS/ASR（`/agenttool/v1/tts` 的 16 kHz PCM SSE、`/agenttool/v1/asr` 的 multipart `audio`）、嵌入（`/v2/embeddings` 的 `bge-m3`）协议取自 workbuddy2api-hub 与 Magpie 插件的记录，未在本插件内真号验证；运营活动任务（`/portal/activity/tasks`）的读取与领奖同样未真号验证，活动埋点类任务只标记「需手动」，不伪造事件。沙盒版不支持 multipart 表单上传（图片 edits、ASR），已用 JSON base64 / 原始音频替代并返回明确 400 说明。
- **未包含**：国际版网页会话（每日活跃奖励，需要 `CODEBUDDY_API_KEY` 与真实对话并可能扣积分）、App 对话活动埋点、多设备账号同步、企业云托管域名（`<企业>.sso.copilot.tencent.com` 等）的路由（沙箱没有 `URL`，且未声明对应主机权限，这类账号会继续请求站点主域名）、reasoning `extra_fields` 签名回传与「仅免费模型」请求拦截（路由已有 `free` / `free-cheap` 模式）。模型 token 窗口自 0.4.17 起改为本地估算，见下一条。
- 请求包装与真号实测：2026-12-24 父会话正式重载后，使用已登录国内版账号完成了修复实例的 `glm-5.3-flash` 流式、非流式及官方 Claude → OpenAI 协议桥接工具历史请求，均成功；源码生成内容、构建与安装脚本 SHA-256 一致。历史 502 EOF 尚未原样复现，具体触发原因仍未确认；较大请求、慢回答、断开路径及国际版仍未进行修复后真实验证，不能据最小探测宣称全部场景已恢复。Kettu 沙箱没有 gzip 编码调用，因此未附带官方客户端的 `Content-Encoding: gzip`（JSON 明文发送）。
- **0.4.17 模型额度与自动刷新验证范围**：真实账号只读探测确认账单接口与 `/v3/config` 没有逐模型日额度字段；`deepseek` 2e8（国内）/ 5e7（国际）与 `kimi-k3.2-flash` 25e6/5h 的上限取自 Magpie 实测，并非上游对本账号的承诺，已用量只统计本机 `forward-live` 最近 200 条（0.4.24 起为 `prefs.liveLimit` 设定的 50–2000 条）成功转发（仅经本插件转发的请求；清空实时记录、用其他客户端 / 机器或超过保留条数后都会低估）。账号卡片与路由都标为估算，未用真号验证 95% 阈值触发与 6004 → 重置 → 自动恢复全链路；若上游 6004 文案改变，重置解析会回退到北京时间次日零点。自动刷新与 95% 预留均为离线测试验证。
- **0.4.15 试用激活（429 / 14017）仅离线验证**：链路按 workbuddy2api-hub `wb_accounts.py` 的 `activate_intl_trial` 移植，地区白名单、`/console/login/account` 属性形状与 `/billing/ide/trial` 14051 幂等码均取自该实现；未用真实国际版新号验证，失败原因记录在插件日志。
- **0.4.15 指纹对齐仅离线验证**：CLI 2.191.9、SDK 7.39.0、国际版桌面 5.13.4、桌面兼容头（X-Agent-Core / X-Client-* / trace-b3 / baggage）与 `cache_retention: "long"` 参考 workbuddy2api-hub v2.8.8 的 wb_identity.py / wb_accounts.py 核对，未用真实账号重新请求上游；请求体 gzip 因沙箱限制未实现；国际版 5.13.4 的 build.commit / releaseDate 仍为旧值。
- 模型目录只以账号真实返回的 `/v3/config` 为准（没有内置静态模型表或“新模型”硬编码）；上游读取失败时，若此前成功读过目录，面板会继续显示上次的真实目录并标记刷新失败，待下一次 60 分钟周期或手动「同步模型目录」重试。转发请求补发国际版 `growthEvent` / `/v2/report` 时，若当时 `/v3/config` 不可用，模型显示名使用请求中的模型 id。
- `skill_share`、Buddy 盲盒、官方补偿、动态专家任务、抽奖实物奖等上游协议来自 `magpie-workbuddy-plus` 的实测记录，本插件未用真实账号验证；鉴权失败、风控码与限额逻辑同样只经过离线测试。
- **0.4.27 活动任务与成长任务新流程仅离线测试（未真号实测）**：活动任务判据事件（starbucks 对话 / 专家、记者节专家 / 技能 / 灵感）、`viewed → claim → claimed_at` 回读、App 云端会话 `/v2/as/conversations/` 与 ACP `/acp/bootstrap` 的 `end_turn` 流（通过 `network.open` + `network.read` 读取），以及 `first_buddy` 的 `agreement + buddy/first` 链、`template_5` 四事件组、`playbook_prompt` 两事件、`Buddy_APP_Click`、专家 / 团队 id 池都按 `magpie-workbuddy-plus` 与 `workbuddy2api-hub` / `workbuddy2api-panel` 的实测记录重写，并用模拟上游做了端到端测试；真实账号效果需真号核验。邀请好友（`invite`）、公益捐赠（`Expert_Philanthropy`）、公众号关注（`wb_wechat_oa_subscribe_task`）仍为手动。
- **0.5.0 Tier 3 原生伴随程序**：当前随包仅提供 `win32-x64` 程序（`scripts/build-native.mjs --target linux-x64|darwin-arm64|darwin-x64` 可在对应系统/交叉编译后加入 `native.programs` 与发版文件）；其他平台或旧版 Kettu 自动降级为 0.4.x（手填 IP、仅监听器随机路径）。原生程序为 `path` 本地构建方式（Kettu 说明：带 `path` 的包不随 Marketplace/GitHub 分发，上架发版需改为 GitHub Release `url` + `sha256` + `size` 并附构建证明）；副作用：跨机器分发需重建。固定地址反代只绑定真实局域网 IPv4（`127.0.0.1:<端口>` 仍是 Kettu 监听器），只放行回环与私有网段来源，仍强制用户密钥；宿主「允许局域网访问」开关控制 Kettu 监听器自身绑定（脚本读不到），与反代互不依赖，建议两处都打开。Windows 上无 `native` 的旧版 Kettu 走降级路径。`probe` 目前仅作为协议能力提供，面板暂未使用。
- 定时与「今天」统一使用北京时间（未提供自定义时区）。
- Kettu 自定义页面无法用 `confirm()`，移除账号采用按钮二次确认；完整面板适配宽（左侧栏页面）与窄宽度，会话右侧边栏改用独立设计的「实时用量」面板（`live-usage.html`）。右侧实时用量面板只做展示，不提供账号、任务、模型等管理操作（这些仍在左侧完整面板里）。

---

## 开发

```sh
npm run build        # src/*.js → sh.kettu/main.js（单文件脚本）
npm run build:native # 构建 Go 伴随程序到 sh.kettu/bin/（需要 Go 1.22+；可 --target win32-x64|linux-x64|darwin-arm64|darwin-x64）
npm test             # build + node --test test/*.test.mjs（离线测试，含生命周期、官方插件对齐、60 分钟目录刷新与上架信息校验）
npm run validate     # 校验 manifest、权限、视图、图标、大小等打包规则
npm run icon         # assets/icon.svg → assets/icon.png（需要 Edge 或 Chrome）
npm run screenshots  # 用预览面板渲染 .kettu/screenshots/*.png（需要 Edge 或 Chrome）
npm run preview      # 用演示数据在 http://127.0.0.1:4183 预览面板（?tab=provider&theme=dark&lang=en）
```

目录结构：

```text
plugin.json            Kettu 插件清单（权限、设置、视图、槽位、工具）
LICENSE                MIT 许可（本项目）
THIRD_PARTY_NOTICES.md 第三方许可声明（参考 / 移植项目的版权行、对应模块与 MIT 许可证全文）
.kettu/listing.json    Marketplace 上架信息（名称、一行简介、分类、标签、截图、示例、多语言）
.kettu/screenshots/    上架截图（浅色 / 深色 / 手机宽度，演示数据虚构）
assets/icon.svg|png    WorkBuddy 鲸鱼 logo 图标
CHANGELOG.md           更新日志
src/*.js               脚本源码（按文件名排序拼接为 sh.kettu/main.js，无 import/export）
 00-core.js            站点/版本常量、时间 / 脱敏 / 错误等工具
 10-store.js           账号、待登录、状态、任务记录、日志的存储封装
 20-auth.js            浏览器登录、令牌续期、带重试与 401 续期的请求层、账单 meter
 30-events.js          任务事件形状、客户端通道（desktop / web / mp）、技能分享、运营活动任务规格
 31-tasks-live.js      实时任务列表（成长 / 小程序 / 活动任务只读拉取、15 秒缓存、失败分类）
 32-campaign.js        运营活动任务引擎（in_period 判定、viewed/claim 回读、chat/expert/skill/desktop/app 事件、App ACP 会话）
 33-identity.js        每账号转发身份（desktop / vscode / cli）的站点、版本、请求头与会话 ID
 34-live.js            「实时」页转发记录存储（forward-live，最近 200 条脱敏元数据，按 kind 与用量）
 34-routing.js         同模型账号路由、串行调度、额度阻塞与近期速度元数据
 35-forward.js         模型转发：请求包装、流式转发、400 重试、/v2/report 上报
 36-media.js           图片 / 视频 / 语音 / 嵌入协议纯函数（媒体目录、请求体、响应解析、WAV/PCM、bge-m3）
 37-relay.js           非聊天端点：/v1/messages、/v1/responses、图片、异步视频任务表、TTS/ASR、embeddings
 40-api.js             签到、积分、连登、模型目录（含媒体模型、推理档位、企业 custom: 模型）
 50-tasks.js           任务引擎（成长任务含 first_buddy 领养链、活动任务调用、补领、旅行、福利等）
 60-provider.js        偏好 prefs 与模型供应商注入（安装占位 → 登录后目录 → 点选过滤）
 65-jobs.js            后台任务与每分钟调度（含视频任务轮询、提前续期）
 70-panel.js           面板快照与 ui.message 协议（含 tasks.list、key.add、media.tasks）
 40-native.js          Tier 3 原生伴随程序协议（native.start/send/message/exited、握手、超时、退避重启、降级、网卡缓存）
 41-lan.js             固定地址反代（局域网 IPv4 固定端口、开启/停止、来源还原）与每分钟原生状态检查
 80-main.js            视图 / 动作 / 事件接线（含输入框下方 statusbar.item 积分条）与 5 个智能体工具
native/                Go 伴随程序源码（cmd/kettu-workbuddy + protocol：网卡枚举/排序、固定端口反代、importRead、probe）
sh.kettu/bin/          构建出的原生程序（kettu-workbuddy-win32-x64.exe）
sh.kettu/ui/            自定义面板页面（panel.html / panel.css / panel.js 与右侧边栏 live-usage.html / live-usage.css / live-usage.js）
sh.kettu/icon.svg       侧边栏按钮用的单色 WorkBuddy logo
scripts/                build / validate / make-icon / screenshots / preview / theme-tokens
test/                   node:test 测试与模拟 Kettu 测试夹具
docs/upgrade-plan.md    0.4.14 功能差距分析与升级计划
```

维护规则、模块边界与安全红线见 [AGENTS.md](AGENTS.md)。

## 参考与致谢（开源协议引用）

本项目以 **MIT** 许可发布，是社区独立实现，**不代表 WorkBuddy / 腾讯官方**。以下是开发过程中参考（或移植、对齐）的开源项目与文档；各项目的著作权归原作者所有，此处按其许可证致谢。

| 参考项目 | 许可证 | 本项目中参考的内容 |
| --- | --- | --- |
| [magpie-community/plugins · `packages/workbuddy`](https://github.com/magpie-community/plugins/tree/main/packages/workbuddy) | MIT | 浏览器登录与令牌续期、每日签到、请求头（`sign` / `chatHeaders` / `cliAgent` / `checkinAgent` / `liveModels` / `sendReports`）、请求包装（`systemOn` / `fitTools` / `withDefaultEffort`）与 `/v3/config` 模型目录解析；`src/20-auth.js`、`src/35-forward.js`（移植自 `packages/workbuddy/index.mjs`）与 `src/40-api.js` 的注释中标注了来源。 |
| [sabercomo/magpie-workbuddy-plus](https://github.com/sabercomo/magpie-workbuddy-plus) | MIT | 成长任务与福利的动作流程、任务事件形状（`events.mjs`）、`desktop / web / mp` 客户端通道与技能分享（`skills.mjs`）；对应 `src/30-events.js` 与 `src/50-tasks.js`。 |
| ↳ workbuddy2api-hub、workbuddy2api-panel、WorkBuddy-Daily | — | 上述 `magpie-workbuddy-plus` 在 README / 源码中致谢并参考的上游项目；本项目沿用其任务事件形状与客户端通道约定，未直接复制其代码。 |
| [niyouqianma/workbuddy2api-hub](https://github.com/niyouqianma/workbuddy2api-hub)（`backend/wb_identity.py` 及 [issue #199](https://github.com/niyouqianma/workbuddy2api-hub/issues/199)） | MIT（Copyright (c) 2026） | 每账号转发身份（VSCode 扩展 / 独立 CLI）的 UA、IDE、专用头、B3 链路与会话 ID 语义，见 `src/33-identity.js`；国内独立 CLI 的风控风险提示也参考其 issue #199。仅作协议参考，未把其源码放入本项目。 |
| [yetone/magpie](https://github.com/yetone/magpie) 与 [usemagpie.ai 文档](https://usemagpie.ai/docs/zh/start) | MIT | Magpie 官方 WorkBuddy 插件的请求格式与架构参考（与 `magpie-community/plugins` 的 WorkBuddy 插件对应）。 |
| [KettuAI/Kettu](https://github.com/KettuAI/Kettu) | AGPL-3.0（`@kettuai/plugin-api` 为 MIT） | Kettu 插件 API（`packages/plugin-api`）、`network.listen` / `network.fetch`、`providers.register`、自定义页面与槽位规范，以及离线测试沙盒夹具的建模依据；本项目仅以插件形式调用这些 API，不包含 Kettu 宿主源码。另见 [插件 API 文档](https://www.kettu.sh/docs/plugins/llms-full.txt)。 |

补充说明：

- **第三方许可**：各参考 / 移植项目的版权行、对应源码模块与 MIT 许可证全文随插件包分发，见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)；本项目自身的 MIT 许可见 [LICENSE](./LICENSE)。
- **品牌与图标**：WorkBuddy 的名称、鲸鱼 logo 与相关商标归腾讯 / 原厂所有；`assets/icon.svg` / `assets/icon.png` 与 `sh.kettu/icon.svg` 仅用于标识本插件对接的服务，不代表官方认可或合作。
- **演示数据**：`.kettu/screenshots/` 与 `scripts/demo-models.json` 中的账号、模型名、积分与转发记录为虚构或由公开接口整理，不含任何真实账号信息。
- **第三方上游**：模型目录、签到、积分与任务数据均来自 WorkBuddy 官方接口，上游协议可能随时变化；本项目不对上游可用性作任何保证。
