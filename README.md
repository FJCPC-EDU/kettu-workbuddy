<p align="center"><img src="./assets/icon.svg" width="96" height="96" alt="WorkBuddy"></p>

# kettu-workbuddy

把 **WorkBuddy**（腾讯 WorkBuddy 国内版，`copilot.tencent.com`）与 **WorkBuddy AI**（国际版，`www.workbuddy.ai`）接入 Kettu 的插件。版本 0.4.0 · [更新日志](./CHANGELOG.md) · 仓库 <https://github.com/FJCPC-EDU/kettu-workbuddy>

- **多账号登录与续期**：在面板里选择国内版 / 国际版添加账号，浏览器里完成 Official 登录页后自动收取令牌；可以同时登录多个账号（个人、团队 / 企业、两个版本），令牌到期前自动续期。
- **每日签到**：读取签到活动状态，未签到且活动开启时领取每日积分；支持单个账号签到、一键全部签到和每天定时自动签到。
- **成长任务与福利**（做任务逻辑参考 [sabercomo/magpie-workbuddy-plus](https://github.com/sabercomo/magpie-workbuddy-plus)）：成长任务（接取 → 上报事件 → 核对进度 → 领奖，含国内版小程序顺序任务）、补领、连登活跃、夜猫子任务（23:00–08:00）、猫猫旅行、连登福利（补签卡、档位兑换、成长抽奖、新手礼包、官方补偿）、Buddy 盲盒与技能分享（后两者默认关闭）。
- **模型注入与转发**：插件安装即在本机开一个 OpenAI 兼容监听（`network.listen`，固定端口 57675），把 WorkBuddy 注册为 Kettu 模型供应商（未登录时是占位模型）；登录后自动写入模型目录，可在面板里点选要暴露给 Kettu 的模型。用户向该模型发消息时，插件用已登录账号的令牌把请求按 Magpie 官方 WorkBuddy 插件的格式包装后再发到 WorkBuddy，并原样转发回答（细节见下文「模型注入与转发」）。
- **自己的面板**：左侧栏有 **WorkBuddy** 页面（`sidebar.page`，使用 WorkBuddy 鲸鱼 logo），会话右侧边栏的「Plugins」里有 **WorkBuddy** 面板（`pane: true`）；两者是同一个面板，含「账号 / 任务 / 模型 / 设置 / 记录」五个页签。无法显示自定义页面的客户端会看到原生列表「WorkBuddy 概览」。

登录与签到流程参考 [magpie-community/plugins · packages/workbuddy](https://github.com/magpie-community/plugins/tree/main/packages/workbuddy)。

---

## 安装

- **从 GitHub**：仓库 <https://github.com/FJCPC-EDU/kettu-workbuddy>（Marketplace 上架前可先按仓库地址安装）。
- **从文件夹**：在 Kettu 的 **Marketplace → 已安装 → 插件** 中从文件夹安装本目录（`kettu-workbuddy/`），同意权限卡片即可。

要求 **Kettu ≥ 0.1.98**（`custom` 视图、`providers.register` 等能力；本机在 Kettu 0.1.101 验证）。

安装后在三个地方可以打开它：

| 位置 | 说明 |
| --- | --- |
| 左侧栏 → **WorkBuddy** | 完整面板（`sidebar.page` 槽位，`panel` 视图，WorkBuddy logo 图标）。 |
| 会话右侧边栏 → **Plugins → WorkBuddy** | 同一面板的窄栏版本（`panel` 视图 `pane: true`）。 |
| 插件自己的页面（Marketplace → 已安装 → WorkBuddy） | 同一面板（`page` 视图）+ 唯一一个插件页设置「本机模型转发地址」。 |

在搜索（Search）里输入 `WorkBuddy` 也有「打开 WorkBuddy 面板」动作。

> 修改 `src/` 或 `sh.kettu/ui/` 后，在插件页点 **Reload** 载入新版本；改 `src/` 后先运行 `npm run build`。

### 上架信息（Marketplace）

- `.kettu/listing.json`：语言、名称、一行简介、分类 `automation`、标签、图标 `assets/icon.png`、6 张截图、中英文示例请求、英文 / 中文名称与简介、主页、MIT 许可。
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

账号令牌保存在插件自己的本机存储里（`storage`），不会出现在面板、日志、通知或工具返回中。续期令牌被 WorkBuddy 吊销（`12153 / invalid_grant`）时，账号会被标为「已过期」，不再重试，等你在面板里「重新登录」。

### 每日签到

- 面板 → 账号 → 「签到」（单账号）或「一键签到」（全部可用账号）。
- 自动签到：在面板「设置」里打开「每日自动签到」（默认开）并设定时间（默认 `09:05`，**北京时间**）。到点后由后台唤醒启动签到任务，每个账号只签一次；失败最多自动重试 3 次。
- 签到结果按北京时间换日，记录在账号卡片与运行记录里（签到成功 +N 积分 / 今日已签到 / 当前没有签到活动 / 不可签到 / 签到失败）。

### 任务

面板 → 任务：

| 动作 | 说明 |
| --- | --- |
| 执行全部 | 依次执行：连登活跃 → 成长任务 → 猫猫旅行（仅国内版）→ 连登福利。 |
| 成长任务 | 接取、上报事件、核对进度并领奖；国内版会额外读取小程序任务列表（`Sequential_Tasks_*` 按真人节奏上报，约 45 秒一次）。 |
| 补领奖励 | 只接取待接受任务、领取已达标奖励，不上报任何行为。 |
| 连登活跃 | 上报一次对话活跃并确认连登天数。 |
| 猫猫旅行 | 猫猫归来领奖，空闲时派出到第一个目的地。 |
| 连登福利 | 补签卡补签昨日、连登档位兑换、成长抽奖、新手礼包、官方补偿。 |
| 官方补偿 | 单独查询并领取限时补偿。 |
| 夜猫子任务 | 仅在 23:00–08:00（北京时间）上报 `black_cat`。 |
| 执行单任务 | 输入任务码（如 `chat_5`、`black_cat`、`skill_share`）只执行该任务。 |

默认保守，以下操作只有在面板「设置」里打开后才在「执行全部 / 成长任务」中自动进行（单独执行该任务或单任务码仍可手动触发）：

- 「自动分享技能给好友」（`skillShare`）：默认关。会创建真实分享渠道，自动执行时跳过。
- 「旅行后自动开 Buddy 盲盒」（`buddyAuto`）：默认关，会消耗成长能量。

国际版账号只做连登活跃、连登福利（无补签卡/礼包/补偿）与成长任务列表读取；不模拟成长任务上报，也不请求猫猫旅行。企业 / 团队账号跳过个人成长任务（仍可签到、查积分）。

任务执行是**后台任务**：一次只跑一个任务，面板顶部显示进度条，每个账号完成后立即落盘（插件重载会把中断的任务标为「已中断」）。结果同时写入「记录」页签，并在完成时发送系统通知（可在面板「设置」里关闭）。

自动任务：在 WorkBuddy 面板「设置」页打开「自动执行成长任务」（默认关）并设定时段（默认 `09:15,21:15`，北京时间，逗号分隔）。到点后为所有可用账号执行「执行全部」；每个时段每天最多自动尝试 3 次。被 WorkBuddy 风控（`11140` 等）的账号当天暂停自动任务，手动执行不受影响。

### 模型注入与转发

**安装即注入**：插件启动就在本机开一个 OpenAI 兼容监听（`network.listen`，固定端口 `57675`，密钥稳定保存在 `listeners.json`），并通过 `providers.register` 把「WorkBuddy (国内版)」和「WorkBuddy AI (国际版)」注入 Kettu 的模型供应商，指向 `http://127.0.0.1:57675/<secret>/v1/cn` 或 `/v1/intl`。还没登录时每个版本先挂一个占位模型 `workbuddy-login`（显示名「请先在 WorkBuddy 面板登录」），Kettu 里已经能看到该供应商。

**登录后写入模型目录**：登录账号（或移除最后一个账号）后自动刷新：读取该版本 `/v3/config` 的模型目录（读取失败回退内置列表），按面板里的选择写入供应商的实际模型；再次登录 / 切换账号也会重新同步。一个版本没有任何可用账号时回到占位模型。

**在面板点选模型（模型选择）**：面板 →「模型」页列出每个版本的全部模型，样式对齐 WorkBuddy 的模型选择页——按模型开发商分组（DeepSeek / Qwen / 月之暗面 / 智谱 / MiniMax / 小米 / 阶跃星辰 / 其他），每个模型是一颗胶囊按钮，点击即切换是否写入 Kettu（选中带 ✓），名称旁显示倍率（如 `0.11×`，来自 `/v3/config` 的 `credits`）、上下文（`1M`）以及 `新` / `限时` / `免费` 标记（`限时` 由 `modelPromotions` 的当前时段判断，`免费` 为倍率 0 或限免）。顶部有搜索框（名称 / ID / 说明）、筛选页签（全部 / 仅所选 / 每系最新 / 仅免费）、全选 / 全不选，底部可「收起列表」只看已选模型；选择存在插件存储的 `prefs.models` 里，`[]` 时写入占位模型 `workbuddy-no-model`。

**首次启用（Kettu 要求的一次确认）**：Kettu 的 host 规则（`provider-additions.ts` → `addedServer(…, customOrigins)`、`plugins-store.ts` 的 `customOrigins()`）规定：插件注册的模型供应商若 `baseUrl` 是本机回环地址，只允许指向**用户在插件设置里保存过的 `url` 类型设置**里的 origin；而 url 设置没有 `change_settings` 行（`PLUGIN_SETTING_ROWS.url = null`），脚本沙箱也没有写设置的调用——所以这一步无法由插件或助手代劳，也做不到"零点击"。插件已把这一步压到最小：唯一保留的插件页设置 **本机模型转发地址**（`relay_origin`，url）**已预填** `http://127.0.0.1:57675`（与固定端口一致），不需要输入或复制地址；Kettu 的输入框只有在文本改变时才保存，所以打开插件页（市场 → WorkBuddy）后，在地址末尾加一个 `/`（或任意改一下）再按回车，保存后插件立刻自动注入，之后不再需要。未确认前面板「模型」页会显示黄色提示与准确地址；如果 57675 端口被占用，监听改用空闲端口，面板会提示实际地址，把那个地址填进去即可。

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
- 注入的模型 id 为纯模型名（如 `glm-5.2`、`glm-5.3`、`gpt-5.5`），按第一个有可用账号的已启用版本解析；只有一个账号时用它；
- `model: "workbuddy:glm-5.2"` → 强制国内版；`model: "workbuddy-ai:glm-5.3"` → 强制国际版（`GET /v1/models` 列出的就是带前缀的形式）；
- 路径 `/v1/cn/chat/completions` 或 `/v1/intl/chat/completions` 也可以指定版本。

**其它端点**：
- `GET /v1/models` — 列出已登录版本的模型目录（带 `workbuddy:` / `workbuddy-ai:` 前缀）；
- `GET /health` — 健康检查。

**无需 API Key**：供应商不带密钥，插件用已登录账号的 OAuth 令牌鉴权。

---

## 设置

日常设置全部在 WorkBuddy 面板（左侧栏 → WorkBuddy → 各页签）里修改，保存在插件自己的存储（`prefs`）中，不再出现在插件页：

| 面板位置 | 项 | 默认 | 说明 |
| --- | --- | --- | --- |
| 设置 | 每日自动签到 `autoCheckin` | 开 | 每天在签到时间（北京时间）为每个可用账号签到一次 |
| 设置 | 签到时间 `checkinTime` | `09:05` | `HH:MM`，北京时间 |
| 设置 | 自动执行成长任务 `autoTasks` | 关 | 到任务时段时执行「执行全部」 |
| 设置 | 任务时段 `taskTimes` | `09:15,21:15` | `HH:MM` 逗号分隔，北京时间 |
| 设置 | 自动分享技能给好友 `skillShare` | 关 | 允许自动执行 `skill_share` |
| 设置 | 旅行后自动开 Buddy 盲盒 `buddyAuto` | 关 | 消耗成长能量 |
| 设置 | 系统通知 `notify` | 开 | 签到 / 任务完成、需要重新登录时通知 |
| 设置 | 注入 WorkBuddy 模型供应商 `registerProviders` | 开 | 关闭即从 Kettu 移除供应商，重新打开恢复注入 |
| 模型 | 每个版本的模型选择 `models[site]` | 全部（`null`） | 只把点选的模型写入 Kettu；`[]` 表示一个都不选（用占位模型） |

插件页只剩一个设置：**本机模型转发地址** `relay_origin`（url，默认已预填 `http://127.0.0.1:57675`）。它供 Kettu 的 `network.custom` 放行本机回环供应商地址，由 Kettu 的安全设计要求用户点一次保存（脚本与助手无权修改 url 设置）；端口固定所以地址不变，保存一次即可。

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
| `network.listen` | 本机 OpenAI 兼容模型转发监听 |
| `network.custom` | 允许 Kettu 供应商访问本机转发地址（`relay_origin` 设置） |
| `background` | 每分钟唤醒一次：轮询未完成的登录、执行定时签到 / 任务、更新模型目录；同时让脚本在 Kettu 启动时常驻 |
| `providers.register` | 注册 / 更新 / 注销 WorkBuddy 模型供应商 |
| `system.open` | 只在面板点击后打开浏览器登录页 |
| `system.notify` | 任务 / 签到完成与需要重新登录的通知 |
| `tools` | 4 个智能体工具：`accounts`、`checkin`、`run_tasks`、`status` |

- **令牌存储**：`access` / `refresh` 令牌只保存在插件自己的 `storage`（账号对象）里；面板快照、运行记录、工具返回和通知都不包含令牌。日志与错误信息写入前会遮盖 JWT、`Bearer ...` 形态文本以及该账号的令牌原值。
- **不发送给第三方**：所有请求只发往上表列出的 WorkBuddy 域名；不使用任何中转或统计服务。
- **不主动读文件、不调用 shell、不读取 Kettu 会话内容**。
- **账号同步 / 备份说明**：续期令牌是一次性轮换的；不要把插件存储复制到多台机器同时使用，否则会互相把对方挤下线。

---

## 已知限制与待真号实测

- **未包含**：国际版网页会话（每日活跃奖励，需要 `CODEBUDDY_API_KEY` 与真实对话并可能扣积分）、运营活动任务（`/v2/as/conversations/` App 对话）、多设备账号同步、企业云托管域名（`<企业>.sso.copilot.tencent.com` 等）的路由（沙箱没有 `URL`，且未声明对应主机权限，这类账号会继续请求站点主域名）。
- 请求包装与真号实测：2026-12-24 父会话正式重载后，使用已登录国内版账号完成了修复实例的 `glm-5.3-flash` 流式、非流式及官方 Claude → OpenAI 协议桥接工具历史请求，均成功；源码生成内容、构建与安装脚本 SHA-256 一致。历史 502 EOF 尚未原样复现，具体触发原因仍未确认；较大请求、慢回答、断开路径及国际版仍未进行修复后真实验证，不能据最小探测宣称全部场景已恢复。Kettu 沙箱没有 gzip 编码调用，因此未附带官方客户端的 `Content-Encoding: gzip`（JSON 明文发送）。
- `skill_share`、Buddy 盲盒、官方补偿、动态专家任务、抽奖实物奖等上游协议来自 `magpie-workbuddy-plus` 的实测记录，本插件未用真实账号验证；鉴权失败、风控码与限额逻辑同样只经过离线测试。
- 定时与「今天」统一使用北京时间（未提供自定义时区）。
- Kettu 自定义页面无法用 `confirm()`，移除账号采用按钮二次确认；面板同时适配宽（侧栏页面）与窄（会话侧边栏）两种宽度。

---

## 开发

```sh
npm run build        # src/*.js → sh.kettu/main.js（单文件脚本）
npm test             # build + node --test test/*.test.mjs（75 个离线测试，含生命周期、官方插件对齐与上架信息校验）
npm run validate     # 校验 manifest、权限、视图、图标、大小等打包规则
npm run icon         # assets/icon.svg → assets/icon.png（需要 Edge 或 Chrome）
npm run screenshots  # 用预览面板渲染 .kettu/screenshots/*.png（需要 Edge 或 Chrome）
npm run preview      # 用演示数据在 http://127.0.0.1:4183 预览面板（?tab=provider&theme=dark&lang=en）
```

目录结构：

```text
plugin.json            Kettu 插件清单（权限、设置、视图、槽位、工具）
.kettu/listing.json    Marketplace 上架信息（名称、一行简介、分类、标签、截图、示例、多语言）
.kettu/screenshots/    上架截图（浅色 / 深色 / 手机宽度，演示数据虚构）
assets/icon.svg|png    WorkBuddy 鲸鱼 logo 图标
CHANGELOG.md           更新日志
src/*.js               脚本源码（按文件名排序拼接为 sh.kettu/main.js，无 import/export）
 00-core.js            站点/版本常量、时间 / 脱敏 / 错误等工具
 10-store.js           账号、待登录、状态、任务记录、日志的存储封装
 20-auth.js            浏览器登录、令牌续期、带重试与 401 续期的请求层、账单 meter
 30-events.js          任务事件形状、客户端通道（desktop / web / mp）、技能分享
 35-forward.js         模型转发：请求包装、流式转发、400 重试、/v2/report 上报
 40-api.js             签到、积分、连登、模型目录
 50-tasks.js           任务引擎（成长任务、补领、旅行、福利等）
 60-provider.js        偏好 prefs 与模型供应商注入（安装占位 → 登录后目录 → 点选过滤）
 65-jobs.js            后台任务与每分钟调度
 70-panel.js           面板快照与 ui.message 协议
 80-main.js            视图 / 动作 / 事件接线与 4 个智能体工具
sh.kettu/ui/            自定义面板页面（panel.html / panel.css / panel.js）
sh.kettu/icon.svg       侧边栏按钮用的单色 WorkBuddy logo
scripts/                build / validate / make-icon / screenshots / preview / theme-tokens
test/                   node:test 测试与模拟 Kettu 测试夹具
```

维护规则、模块边界与安全红线见 [AGENTS.md](AGENTS.md)。

## 许可与来源

MIT。登录、续期、签到与请求头细节参考 [magpie-community/plugins `packages/workbuddy`](https://github.com/magpie-community/plugins/tree/main/packages/workbuddy)（MIT）；任务动作、事件形状与客户端通道参考 [sabercomo/magpie-workbuddy-plus](https://github.com/sabercomo/magpie-workbuddy-plus)（MIT）及其致谢的 workbuddy2api-hub、workbuddy2api-panel、WorkBuddy-Daily。本项目是社区实现，不代表 WorkBuddy / 腾讯官方。
