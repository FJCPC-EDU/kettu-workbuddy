# AGENTS.md — kettu-workbuddy 维护指南

先读 [README.md](README.md)。涉及 Kettu 宿主接口时查阅 [Kettu 插件 API 文档](https://www.kettu.sh/docs/plugins/llms-full.txt)。本仓库是带 Go 原生伴随程序的 Kettu 插件。只提交源码和经合成数据生成的展示图，不提交 `sh.kettu/main.js`、`sh.kettu/bin/`、个人资料或诊断产物。

## 上游参考约定

所有 WorkBuddy 需求和修复涉及的业务实现，外部参考仅限以下五仓的实际源码和随仓测试。不查官方做法或其他仓库，不把查找官方说明作为开工条件。以第一仓 niyouqianma/workbuddy2api-hub 为主要参考，逐函数核对实际执行路径。另四仓交叉对照，不另设排名。

1. [workbuddy2api-hub](https://github.com/niyouqianma/workbuddy2api-hub)
2. [workbuddy-gateway](https://github.com/CangShui/workbuddy-gateway)
3. [workbuddy2api-panel](https://github.com/misakano7545/workbuddy2api-panel)
4. [magpie-workbuddy-plus](https://github.com/sabercomo/magpie-workbuddy-plus)
5. [magpie-community WorkBuddy](https://github.com/magpie-community/plugins/tree/main/packages/workbuddy)

- 核对五仓相关源码、默认分支、tag、commit 和许可证，区分默认路径与可选配置，记录已有、缺失、可采用及不适用项。依据用户要求、协议证据和本插件架构取舍，不扩张无关功能。
- 兼容转换须保留用户任务、指令语义与权限、安全约束、工具声明和调用结果、历史及图片。客户端生成的固定开场、产品说明和协议包装可按参考源码与用例做最小归一化。限定角色、位置和完整句式，验证误伤和幂等，不批量替换正文。国内 Chat 的 Codex 首句见 `wbNormalizeCodexIntro`。
- 分开核对文本转换和请求授权。保留真实插件标识、账号归属和授权边界，不冒用其他客户端的凭据或设备证明，不降级系统指令、不换号重放、不绕过访问控制。逐项判断参考代码的适用性。
- 优先复用历史证据。实质修正先用离线回归复现，再做最少必要的授权合成验证，不执行模型返回的函数。原接口、模型、多工具调用、结果续轮与流式终态均须验收，目录、最小请求或离线成功不能替代。没有新机制不重复上游探测。调用契约未明时不推断官方授权结论。见 [HTTP 400 证据](docs/http400-reference.md) 和 [Hub 执行路径核对](docs/hub-runtime-audit.md)。仅文档变更不升修复版本。

## 构建与测试

- 依次执行 `npm run build:native`、`npm run build`、`npm test`、`npm run validate`，再在 `native/` 中执行 `go test -count=1 ./...`、`go vet ./...` 和 `gofmt -l .`。Go 源码使用 LF。
- 不手改 `sh.kettu/main.js`。它由 `scripts/build.mjs` 按文件名顺序拼接 `src/*.js`；所有模块共享同一顶层作用域，无 `import` / `export`。
- `test/helpers.mjs` 提供假 Kettu、可控制的时间及离线网络响应。只用合成夹具验证，不访问任何账号、插件存储或上游实际响应。面板由 `npm run preview` 和 `npm run screenshots` 离线渲染。
- 功能变化需同步 README、manifest 中英文说明和现有断言。版本号在 `src/00-core.js`、`plugin.json`、`package.json`、`native/cmd/kettu-workbuddy/main.go`、预览与 CHANGELOG 中保持一致。
- 不自动重载用户实例或发布 Marketplace。`native` 的本地清单指向从源码构建的 Windows x64 程序；不添加未构建的发行 URL 或哈希。

## 运行约束

- Kettu QuickJS 沙箱只有标准 ECMAScript、`kettu`、日志、定时器和 `exports` 等宿主能力。不要引入 Node 内置模块、全局 `fetch` 或 `Buffer`；监听事件在顶层同步注册。
- `20-auth.js` 管登录、续期单飞和授权读取；`33-identity.js` 管转发身份，请求内固定，不因失败切换。业务额度和签到请求不读取转发身份。配置目录和聊天分别使用各自的头，参见 `test/parity.test.mjs`。
- `35-forward.js` / `37-relay.js` 管转发。聊天最多 4 MiB UTF-8；大请求分块不能拆代理对。响应头共用 25 秒期限；传输错误不重放；响应泵在 handler 返回后写出。已完成输出的句柄关闭竞争不覆盖成功；截断 SSE 或发送失败不计成功。
- `34-routing.js` / `34-live.js` 管路由、额度与用量：保持 20 积分预留、明确的限额冷却和同轮粘性；分别保存 HTTP 状态与最终结果。余额差依赖不同的可信余额观测，标为估算且不能重复归因。用量账本不依附实时列表。
- `36-media.js` / `38-mcp.js` 管媒体状态和工具。只有显式用户请求才提交媒体；轮询去重，迟到结果不能覆盖已取消状态或重复计算用量。
- `40-api.js` 只保留真实签到、额度与目录等协议；`65-jobs.js` 负责健康维护、只读刷新和官方签到。不要增加模拟活动、自动领取试用或转发后的遥测。北京时间用于日期及签到时段；保持任务锁和签到检查点。
- `39-access.js` / `40-native.js` / `41-lan.js` 与 `native/` 管回环和可选 LAN 访问。默认不开放 LAN；原生代理只能连到受限回环上游，并验证访问密钥。按用户明确输入的路径导入，不能搜索本机账号文件。
- 令牌只留在本机插件内部。快照、日志、通知与工具输出不含凭据或原始上游响应；实时记录只保存受限元数据。仅在明确的访问密钥复制/查看操作返回必要数据。
- 页面通过 `postMessage` 与宿主沟通；不向 `innerHTML` 写入动态文本。隐藏页面不轮询和重绘；异步回复不要覆盖仍在编辑的草稿。
