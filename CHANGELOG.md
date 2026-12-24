# 更新日志

## Unreleased

（下个版本）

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
