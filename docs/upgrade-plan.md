# kettu-workbuddy 0.4.14 功能差距分析与升级计划

目标：把 kettu-workbuddy 做成覆盖 WorkBuddy（国内版 `copilot.tencent.com` + 国际版 `www.workbuddy.ai`）全能力的大而全插件。只处理 WorkBuddy，不引入 CodeArts / 小浣熊 / 其它出口。所有实现都受 Kettu Tier 2 沙盒（QuickJS 单脚本，无 Node API）约束。

参考仓库（本地只读）：
- Magpie 社区 WorkBuddy 插件：`magpie-community-plugins/packages/workbuddy`（`index.mjs`、`README.md`、`*.test.mjs`，MIT）。
- WorkBuddy2API-Hub：`workbuddy2api-hub/backend/{wb_media,wb_media_client,wb_media_tasks,wb_audio,wb_embeddings,wb_tasks,wb_http_dispatch,wb_classic_media_http,wb_fingerprint,wb_redact,wb_keyquota}.py` 与 `docs/MEDIA-*.md`（MIT）。

## 1. 现状（0.4.13）与差距逐项对比

| 能力 | kettu-workbuddy 0.4.13 | Magpie 插件 | Hub | 结论 / 采用谁 | 风险 |
| --- | --- | --- | --- | --- | --- |
| 浏览器登录 / 刷新 | `/v2/plugin/auth/*` 单飞刷新、401 `invalid_token` 强制续一次、失效通知 | 同协议；更细：长寿命令牌提前 10 天/满 1 天续期、拒绝后 1/2/4/8/16 分钟退避、只有 `invalid_grant`/`revoked` 才判失效、12153 仅作失败码 | 账号池 | 采用 Magpie：收敛 `wbSignInGone`（12153 需消息含 revoked/invalid_grant），长寿命令牌 ahead 续期（剩余 ≤10 天或满 1 天，5 分钟间隔） | 改动影响现有过期判定测试；显式保证既有 `invalid_grant`/`revoked` 仍过期 |
| API Key 账号 | 无 | `ck_`/`pt_` 等 key：`X-API-Key` + `Authorization: Bearer` 同发，`X-User-Id: anonymous_<末8位>`，无 X-Domain，不续期；仅 `ck_`/`pt_` 读 `/v3/config` | 无 | 采用 Magpie：新增“添加 API Key”入口，key 只存账号对象，公开对象仅露末 4 位；积分未知；转发/目录/媒体/语音均可用 | Key 泄露红线：日志/快照/实时行全部脱敏；不放进公开字段 |
| 企业账号 | 识别 `enterpriseId`，企业积分走 `/billing/meter/get-enterprise-user-usage` | 云托管企业 host（`*.sso.copilot.tencent.com` 等）与 `custom:` 企业模型 | 无 | 本期接入 `custom:` 企业模型（`/v3/config` 里 `custom:` 项 + `/console/enterprises/{id}/config/models`，失败不影响主目录）；企业专用云 host 需新域名权限，**不做**（只在计划里说明） | 新路径未真号实测 |
| 签到 | `/v2/billing/meter/*`，429/5xx 重试，1001/1002/1003 分类 | 同；`blocked for security` 当日不再自动重试 | 无 | 采用 Magpie：新增 `blocked` 结果（当日不再自动签到，手动可重试） | 小 |
| 成长任务执行引擎 | `50-tasks.js`：growth + mini program + streak + travel + bonus + compensation + night + 单任务 + sweep | `magpie-workbuddy-plus` 引擎（已移植） | `wb_tasks.py` 另有运营活动任务 `/portal/activity/*`（星巴克协作、记者节）与批量接取复核 | 保留现有；新增**运营活动任务**：读取 `/portal/activity/tasks?activity_code=`、查看/领奖；活动判据埋点（chat/expert/skill/desktop）本期只读取+领奖+标记需人工，不伪造埋点 | 活动接口未真号实测 |
| 任务实时列表 | 无（只有执行与最近 job） | 无（由 plus 面板做） | `fetch_growth_tasks`/`fetch_growth_summary`/`fetch_campaign_tasks` | 采用 Hub 结论：新 `32-tasks-live.js` 拉取成长任务 + 小程序任务 + 活动任务 + 能量/连登/旅行摘要；按账号缓存 15 秒；失败分类 `restricted`/`auth`/`network`/`manual`/`upstream`；面板任务页展示进度、可领奖/可执行/需手动/已领奖，支持单任务执行/领取与手动/自动刷新 | 任务字段形状以上游返回为准，未真号实测 |
| 聊天 `/v1/chat/completions` | 完整：包装、ID、FLAGGED、工具 schema、growthEvent、`/v2/report`、400 四类重试、多账号路由 | 额外：reasoning `extra_fields` 签名回传、默认 effort 小预算保护、离线模型 11166、deepseek `none` | Responses/Messages 桥接 | 本期采用：默认 effort 不超过 1024 token 不注入；11166 离线模型标记并返回 `model_not_found`+替代模型提示；`extra_fields` 签名回传列为后续批次（需持久化/内存 64MB 模型，沙盒成本高） | 低 |
| Anthropic `/v1/messages` | 无 | 原生直通：`<endpoint>/v1/messages`，仅国内版 + `claude-*`；去掉无签名 thinking 块；11159 去掉全部 thinking 重试一次；非 Claude 模型提示改用 chat | 有但默认关闭（转 chat） | 采用 Magpie 原生直通（国内版 Claude 模型，客户端走 `/v1/messages` 或 `/v1/cn/messages`；非 Claude/国际版返回 400 并提示改走 `/v1/chat/completions`；`count_tokens` 返回 404）；流式透传，`stream:false` 聚合成 Anthropic JSON | 未真号实测；沙盒逐块 SSE 转发需校验终止 |
| `/v1/responses` | 无 | 无 | 有（Responses→Chat 桥接） | 本期做**基础桥接**：`input`/`instructions` → chat messages，复用聊天管线，非流式返回 Responses JSON 对象，流式输出 `response.created`/`response.output_text.delta`/`response.completed` 事件；不实现工具/内置工具/compact | 仅覆盖文本对话，未真号实测；标注基础支持 |
| 图片 `/v1/images/generations` `/v1/images/edits` | 无 | 网关层代发 `/v2/images/*` | `wb_media.py` 完整协议：`build_image_body`（hunyuan 带 n、gemini 不加、其它 `response_format:b64_json`）、改图 `image:[dataURL]`、4MP 上限、响应 `{url|b64_json, credit}` | 采用 Hub：JSON 请求；edits 仅接受 `image` 为 data URL/公网 URL（或单 data URL 归一成数组），**不支持 multipart 上传**（QuickJS 沙盒解码上限 1 MiB）；`n` 只能为 1；`b64_json` 原样转交或 `url` 退回 | multipart 不支持需在 README 说明 |
| 视频 `/v1/videos` | 无 | 语义由 magpie 网关代发 `/v2/videos/generations` + `/v2/videos/tasks` | `wb_media.py` + `wb_media_tasks.py`：提交返回 task id，轮询状态五态→OpenAI queued/in_progress/completed/failed，`error.code` 区分 invalid_request/cancelled/task_lost/upstream_error | 采用 Hub 协议、沙盒化任务表：`media-tasks` 存储（最多 50 条、7 天清理、不存 prompt 正文只存长度与前 40 字）；`POST /v1/videos`（亦接受 `/v1/videos/generations`）提交后 202，`GET /v1/videos/{id}` 懒轮询+后台每分钟对未完成任务按 10 秒节流轮询，`POST /v1/videos/{id}/cancel` 本地取消（已提交上游的注明可能已扣费），`GET /v1/media/tasks` 面板/客户端列表；参数校验按模型 `videoGeneration` 能力，未声明不猜 | 视频成本高：不自动重试、不换号重提；并发上限 3，超出排队前先检查上限 |
| 语音 TTS | 无 | `/v1/audio/speech` → `POST <endpoint>/agenttool/v1/tts`，`{text}` 按 ≤1000 UTF-8 字节分句，SSE `audio` 事件 base64 16k PCM16；`pcm` 输出重采样 24k，其它格式回 WAV（Content-Type audio/wav） | `wb_audio.py` → `/v2/audio/speech`（hunyuan-tts-2.5，嵌套 speech，24k PCM，SSE `speech.audio.delta`） | 采用 Magpie（官方 App 同源，两版通用、无模型名）：暴露模型 `workbuddy-tts`；输出 `{base64}` 二进制（WAV/PCM 24k）；`mp3/opus/aac/flac` 按 WAV 返回并标明 Content-Type | 重采样纯 JS 线性插值（O(n)） |
| 语音 ASR | 无 | `/v1/audio/transcriptions` → `POST <endpoint>/agenttool/v1/asr` multipart 字段 `audio`，回 `{code,msg,text}`；只支持 `json`/`text`；拒绝 translations | `wb_audio.py` 校验 3 MiB、15053 为请求错误 | 采用 Magpie 协议 + Hub 错误分类：接受原始音频 body（`audio/*`，含 base64 时为 base64 字符串）或 JSON `{audio|file: base64, filename, mime}`；multipart 表单因沙盒字节解码限制返回明确 400；`workbuddy-transcribe` 模型 | multipart 不支持需在 README 说明 |
| 嵌入 `/v1/embeddings` | 无 | 无 | `wb_embeddings.py`：`POST /v2/embeddings`，`bge-m3`（唯一实测），`code!=0` 仍失败（11351 model_not_found），条数不符 502，空串拒绝 | 采用 Hub：模型 `bge-m3`（别名可带 `workbuddy:` 前缀）；最多 256 条、每条 8192 字符；只读响应不改写；响应可达数 MB，用 `network.open` 流式读取 | 未真号实测（以 Hub 结论为准） |
| 媒体/语音/嵌入模型目录 | 无 | 语音模型由插件固定列出 `workbuddy-tts` / `workbuddy-transcribe` | 媒体模型从 `/v3/config` `models[].tags`（text-to-image/image-to-image/text-to-video/image-to-video）读取并带 `videoGeneration` | 采用：`wbCatalogFromConfig` 同时产出 `media` 行（带 kind/tags/videoGeneration），`wbCatalogModel` 返回 `{chat, media}`；语音/嵌入为固定服务能力（非聊天目录，不写入 Kettu 聊天模型）；面板模型页新增“图片 / 视频 / 语音 / 嵌入”区块并显示能力标签 | 无 |
| Kettu 供应商注入 | `providers.register` 两个聊天供应商；模型字段 `id/name/contextWindow/maxOutputTokens/reasoning` | — | — | 核查 Kettu 宿主 `ProviderRegistration`/`ProviderModelInput`：**只有 id/name/contextWindow/maxOutputTokens/reasoning，没有模态字段**；因此图片/视频/语音/嵌入模型**不**写入 Kettu 聊天供应商（否则智能体会把视频模型当聊天模型调用），只在面板展示与 `/v1/models`、`/v1/media/models` 中按开关列出；聊天目录继续只来自 `/v3/config` CLI 模型 | 与用户预期“勾选注入”有偏差，计划里明确说明；如 Kettu 后续支持模态字段再注入 |
| 多账号路由 | 15 种同模型路由、限流/余额/模型额度避让、最多 8 账号 | 多账号由 magpie 宿主 | 账号池/信用守卫/媒体选号 | 复用现有 `wbRouteSelect`，加 `ignoreCatalog` 选项供媒体/语音/嵌入选号（不走聊天目录模型存在性判断）；媒体遇账号级风控（403）绝不换号（Hub 红线），其余可重试错误才换下一个 | 低 |
| 指纹 / 防风控 | 已有稳定设备/会话 ID、身份三态、429 不换身份 | 身份头、随机间隔 | `wb_fingerprint.py` 派生 machineId/session/requestId | 现有实现已等价，保持不改 | 低 |
| 实时会话记录 | 200 条脱敏行、阶段耗时、上下文组成、路由决策、积分日累计 | — | 用量分析 | 扩展：新增 `kind`（chat/messages/responses/image/video/tts/asr/embedding）、`path` 已有；媒体/语音/嵌入计入同一 live 列表与日积分；`usage` 白名单保持数值（prompt/completion/total/cached）；新增 `audioBytes`/`images`/`videoSeconds` 等只记数值；侧栏用量按 kind 汇总 | 白名单测试需更新 |
| 用量记录 | credit-daily（上游或余额差）、tokens | 积分窗口 | 每 key 累计积分/用量 | 媒体/视频/语音/嵌入完成时把上游 `credit`/`usage` 写入 live 行并并入 credit-daily（按账号、北京时间）；无上游积分不伪造 0 | 低 |
| 任务列表/面板 | 任务页只有执行按钮与最近 job | plus 面板 | 管理面板任务进度 | 任务页新增“实时任务列表”卡片：按账号显示更新时刻、摘要（能量/连登/旅行/可领奖数）、任务行（名称、分类、进度条、状态徽标、可执行/领取按钮、失败原因分类）；打开任务页时 15 秒轮询、隐藏暂停 | UI 需保持无 innerHTML |
| 免费窗口 / 隐藏 DSH | FLAGGED 改写已有；免费模型由促销计算 | 仅免费模型开关、免费窗口估算 | 定价 | 本期不做仅免费开关（路由已有 `free` 模式），文档说明 | — |

## 2. “还有啥”：值得并入的 WorkBuddy 专属能力与取舍

必须做（本批 0.4.14）：
1. 任务实时列表与失败分类（成长/小程序/活动）+ 面板任务列表 + 单任务执行/领取 + 定时自动执行沿用现有 slots。
2. 模型目录补齐：媒体模型（image/image-edit/video/video-i2v）、语音模型（tts/transcribe）、嵌入模型（bge-m3）；面板展示与开关。
3. 中转端点补齐：`/v1/messages`、`/v1/responses`（基础）、`/v1/images/generations`、`/v1/images/edits`、`/v1/videos`(+`/generations`)、`GET /v1/videos/{id}`、`POST /v1/videos/{id}/cancel`、`/v1/media/tasks`、`/v1/media/models`、`/v1/audio/speech`、`/v1/audio/transcriptions`、`/v1/embeddings`。
4. 实时记录与用量：新增路由 kind 与媒体/语音/嵌入用量、积分并入日累计。
5. 鉴权更稳：12153 仅 `revoked`/`invalid_grant` 判失效；长寿命令牌提前续期；签到 `blocked` 当日停自动。
6. API Key 账号（`ck_`/`pt_` 等）；企业 `custom:` 模型。

应该做（本批尽量做，失败可降级）：
- 离线模型 11166 识别 + 路由避让 + 目录过滤。
- 默认 effort 小预算保护（≤1024 不注入）。
- 面板模型页展示 reasoning 档位、图片输入能力；实时页显示路由类型标签。
- 智能体工具 `task_list`（读取实时任务列表）。

可选 / 后续批次：
- reasoning `extra_fields` 签名回传（内存 2048 轮/64MB 模式，沙盒内存需评估）。
- 免费模型窗口（deepseek/kimi 24h/5h 令牌窗估算与避让）。
- 仅免费模型开关（`free` 路由模式已覆盖大部分）。
- 运营活动任务自动埋点执行（chat/expert/skill/desktop 事件组 + 异步轮询）。
- 云托管企业 host（需新增 `network:*.copilot.tencent.com` 动态域名权限，当前权限模型不支持通配子域，且新增域名需同步 validate 白名单）。
- 图片/视频参考素材 data URL 上传（COS 预签名 PUT，沙盒大文件限制）。
- multipart 表单（图片 edits / ASR）——沙盒 `encoding.base64Decode` 上限 1 MiB，无法通用解析；用 JSON base64 / 原始 body 替代并文档说明。
- 桌面客户端登录文件自动导入（沙盒无 fs，无法读取）。
- `kettu` 的 `providers.read` 等其它权限不需要。

不做及原因：
- 引入 CodeArts / 小浣熊 / 其它出口：任务明确只做 WorkBuddy。
- 内置静态聊天模型表：AGENTS 红线，目录只来自 `/v3/config`。
- 把图片/视频/语音/嵌入模型写进 Kettu `providers.register`：Kettu `ProviderModelInput` 无模态字段，写着会被当聊天模型；改为独立端点 + `/v1/models` 按开关列出。
- 自动切换身份：AGENTS 红线，429/风控绝不换身份。
- 账号级 403/风控自动换号：Hub 红线，绝不换号。

## 3. 沙盒适配要点

- 所有网络只走 `kettu.call('network.fetch' | 'network.open' | 'network.start' | 'network.write' | 'network.finish' | 'network.read' | 'network.close')`；大响应（embeddings、图片 b64、WAV）用 `network.open` + `network.read` 分块读并写入 live 计数，不整段 `fetch`（256 KB 上限）。
- 二进制响应（WAV/PCM）由 `network.write`/ListenerAnswer `{ base64 }` 返回，需 `encoding.base64Encode`（≤1 MiB）。
- TTS 上行是 JSON；ASR 上行 multipart 用 `network.start` 写头部文本 + `network.write(handle, b64, {encoding:'base64'})` 或直接拼 base64 字符串（音频 ≤1 MiB 解码限制内）。若音频超出 1 MiB，返回 413。
- 图片 `b64_json` 可能超过 256 KB，用 `network.open` 读，再以 `{base64}` 回给客户端（≤1 MiB）；超过则回 url。
- 视频任务表存 `storage`（`media-tasks`，数组 ≤50），后台 `wbTick` 每分钟对 `queued/in_progress` 任务按 10 秒节流轮询，节省调用。
- 不新增 manifest 权限：所有上游仍在已有 5 个 WorkBuddy 域名内（`/v2/images|videos|embeddings|audio`、`/agenttool/v1/tts|asr`、`/v1/messages`、`/portal/activity/*` 都在 `copilot.tencent.com` / `www.codebuddy.cn` / `www.workbuddy.ai`）。`portal/activity` 用 `www.codebuddy.cn`（已声明 `network:www.codebuddy.cn`）。
- 真实 body 大小：监听已限制 4 MB；视频/图片 JSON 内 data URL 按 4 MB 上限。`network.write` 分块 ≤64 KB 沿用 `wbForwardPart`。

## 4. 分批实施顺序、改动文件、测试与验收

批次 A（计划）：`docs/upgrade-plan.md`。

批次 B（鉴权与目录加固）：
- `src/20-auth.js`：`wbSignInGone` 收敛、`wbApiKeyAccount`/`wbIsKeyAccount`、`wbTaskHeaders` 支持 key、key 账号不续期。
- `src/40-api.js`：`wbCatalogFromConfig` 增加 `efforts/images/kind` 与媒体行解析（委托 `36-media.js`），企业 `custom:` 模型；签到 `blocked`。
- `src/65-jobs.js`：ahead 续期（剩余 ≤10 天或满 1 天，间隔 ≥5 分钟，单账号失败退避）；`mediaTick` 挂 `wbTick`。
- `test/auth.test.mjs`、`test/checkin.test.mjs`、新 `test/media.test.mjs` 纯函数、`test/keyaccount.test.mjs`。

批次 C（任务实时列表）：
- 新 `src/32-tasks-live.js`：`wbFetchTaskList(account, {fresh})`、缓存、失败分类、活动任务读取/领奖、摘要；`wbTaskListPublic`。
- `src/50-tasks.js`：活动任务领奖并入 `sweep`/`campaign` 动作；`wbActionSummary`。
- `src/70-panel.js`：`tasks.list` 消息（带 15 秒缓存与并发单飞）；快照附带缓存列表。
- `src/80-main.js`：工具 `task_list`；`plugin.json` 声明。
- `test/tasklist.test.mjs`。

批次 D（中继端点与媒体服务）：
- 新 `src/36-media.js`（纯逻辑）+ 新 `src/37-relay.js`（路由/账号/HTTP/live/video 任务表）。
- `src/35-forward.js`：路径分派到 `wbRelayExtra`；`wbRouteSelect` 支持 `ignoreCatalog`；live 行增加 `kind`、`outputBytes` 等；`wbForwardModels` 合并可选媒体/语音/嵌入清单；chat 11166/小预算 effort。
- `src/34-live.js`：白名单增加 `kind`、数值字段；`wbSidebarUsage` 增加 `byKind`。
- `test/relay-media.test.mjs`、`test/relay-speech.test.mjs`、`test/relay-embed.test.mjs`、`test/relay-messages.test.mjs`、`test/relay-responses.test.mjs`、`test/videotasks.test.mjs`。

批次 E（面板 UI 与文档版本）：
- `sh.kettu/ui/panel.js` / `panel.css`：任务页实时列表、模型页媒体/语音/嵌入区块与能力标签、实时页 kind 标签；新增 STR 双语键（查找统一叫“查找”）。
- `plugin.json`（0.4.14、description/about 同步）、`package.json`、`src/00-core.js`、`README.md`、`CHANGELOG.md`、`.kettu/listing.json`（如需要）。

验收标准：
- `npm.cmd test` 全绿（既有 199 项不削弱 + 新增覆盖成功/错误/风控/边界）。
- `npm.cmd run validate` 通过；`sh.kettu/main.js` 由 `node scripts/build.mjs` 生成且与 src 一致。
- 无 Node API、无 QuickJS 不支持语法、无 innerHTML 写动态文本、无“筛选”字样（新增文案）。
- 版本号 0.4.14，单次 +0.0.1；只提交 worktree 分支，不 push/发布/重载。
