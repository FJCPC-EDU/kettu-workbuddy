# WorkBuddy · kettu-workbuddy 0.5.22

在 Kettu 中使用 WorkBuddy 国内版和 WorkBuddy AI。**每个账号在浏览器完成一次 WorkBuddy 官方授权，模型和任务共用该授权。** 插件按账号续期，不需要再绑定其他产品、填写客户端标识或导入登录文件。这是社区插件，未获腾讯官方背书。

## 登录与升级

1. 首次安装在 Kettu 的插件设置保存预填的回环地址。覆盖升级会沿用已保存的地址。升级权限和原生程序变更由 Kettu 提示确认。
2. 从左侧栏打开 **WorkBuddy → 账号**，选择版本，点 **登录 WorkBuddy**。已有待登录卡片可直接点 **重新登录**，在浏览器选择该卡片对应的账号。授权页未自动打开时可再次打开。授权等待最多五分钟，取消后可重试。
3. 在 **模型** 页按站点搜索、查找和选择模型，再在 Kettu 的模型供应商中为智能体启用相应供应商。账号权限、活动资格和设备验证由 WorkBuddy 决定。目录可见不保证调用成功。

**安装检测与登录相互独立。** Windows x64 伴随程序只在系统已知安装目录内核验启动器、应用签名和版本信息，兼容根目录布局和 `versions/<版本>/WorkBuddy-app.exe`。设置页显示检测结果。伴随程序不能直接登录或生成设备证明，`nativeLoginSupported` 和 `deviceTokenSupported` 均为 `false`。它不执行桌面客户端、加载私有 SDK 或读取其他应用的登录数据。仅当 WorkBuddy 通过本次授权返回有效设备证明时，插件才会在该账号的请求中使用它。若服务要求设备验证，请在官方客户端按提示操作。插件无法代办或保证验证后一定获准访问。

- 同一安装保留 `kettu-workbuddy`、供应商内部 ID `cn` / `ai`、账号 ID、手动停用、模型选择、监听端口、访问密钥、任务回执及用量。有效的历史 WorkBuddy 浏览器授权继续可用。旧的转发偏好与其他产品绑定不提供授权。只有旧绑定的账号显示**待登录**。旧数据不用于登录或清理，历史密钥账号不参与转发和任务。
- 重登核对站点、完整 UID 和企业归属。选错账号、取消或登录状态已经变化时，不覆盖现有账号。访问凭据已过期但仍可续期时显示**等待续期**。明确撤销或无法续期时需重新授权。手动停用只影响模型路由，仍可签到、刷新和续期。
- Kettu 根据监听名保存端口和随机路径。新安装使用 `WorkBuddy models`。0.5.20 新装后升级的实例继续用原内部键 `CodeBuddy models`，从更早版本升级的实例沿用 `WorkBuddy models`。请保管好地址，切勿分享带随机路径的链接。

| 账号 | 任务 |
| --- | --- |
| ![合成账号](.kettu/screenshots/accounts.png) | ![合成任务](.kettu/screenshots/checkin.png) |

## 签到和奖励

**任务** 页按北京时间设置每日签到时点，默认 `09:05`，可用逗号分隔两个时间。个人账号先查询签到状态，明确未签到时才提交。国际版仅参加受支持的签到。企业账号不参与个人任务。新授权完成时只读取状态，之后按调度执行。

国内个人账号在签到时段和后台巡检中处理成长及活动奖励。完整巡检间隔约 15 分钟，旅行状态另行检查。任务需实际完成，插件不模拟活动、不激活试用。余额、签到和任务的普通拒绝不暂停聊天。明确撤销登录会停止该账号的使用。

- **成长任务** 按上游可接取、已达成和领取状态执行。福利、补偿与运营活动按明确资格领取，独立活动券只查询。
- **猫猫旅行与开盒** 先确认到站或空闲状态，按可用目的地派出。开盒需要已知费用、能量和次数额度，逐次回查。旅行结果不确定时暂停后续消耗。
- **连签与抽奖** 在有补签卡且昨日缺签时补签，按可兑换档位和剩余机会执行。自动任务可能消耗任务能量、抽奖机会、补签卡和连签券。手动消耗另需确认。费用不明、需要付费或资格变化时跳过。
- 提交前保存回执或待核对状态。断线、重启或结果不明时先回查，不能确认的操作不盲目重放。查看任务记录和失败信息后可刷新状态。

## 本机接口

默认地址为 `127.0.0.1:57675`。在 **设置** 主动查看或复制本机地址和访问密钥。外部本机客户端使用 `/workbuddy/v1` 或 `/u/v1` 时需带 `Authorization: Bearer <访问密钥>` 或 `X-API-Key`，兼容旧路径 `/u/<密钥>/v1`。建议用请求头。Kettu 供应商使用含随机路径的 `/v1/cn` 和 `/v1/intl`。通用入口可用 `workbuddy:` 或 `workbuddy-ai:` 指定站点。无需额外身份头。局域网默认关闭，即使启用也仅提供健康检查。

| 路径 | 支持范围 |
| --- | --- |
| `GET /health` | 监听状态和版本，不表示账号具备调用资格 |
| `GET /v1/models` | 聊天目录和可选的媒体、语音与嵌入模型 |
| `POST /v1/chat/completions` | 完整消息、内联图片、函数声明和调用结果 |
| `POST /v1/responses` | 完整 `input`、`instructions`、`input_image`、`function_call` 与 `function_call_output` |
| `POST /v1/messages` | 国内模型。Claude 使用原生接口，其他国内聊天模型通过聊天接口转换常用的文字、图片和工具块 |
| `/v1/images/*`、`/v1/videos`、`/v1/media/*`、`/v1/audio/*`、`/v1/embeddings`、`/mcp` | 按模型能力和账号权限处理显式媒体请求。视频取消只停止本地跟踪，无法撤回上游费用 |

聊天请求最多 4 MiB UTF-8，默认 JSON，显式 `stream: true` 启用 SSE。提供完整历史和稳定的 `conversation_id`，工具由调用方执行，逐一回传匹配的调用 ID 和结果。图片理解支持内联 PNG、JPEG、GIF、WebP。模型可用性取决于上游真实目录和授权。生成图片要求转为 Base64 时只会从声明的模型服务域下载，其他来源保留结果 URL。

智能路由优先分配空闲账号。已提交的同轮请求和完整交付的续问各保留最近 512 个归属，30 分钟内可跨重启恢复。未传会话 ID 时以首条用户消息的加盐摘要为依据，相同开场可能视为同一会话。原账号不可用或归属冲突时需恢复原账号或新建会话。遵守手动选路、20 积分预留、模型额度窗口 5% 预留和限流冷却。聊天 401 不跨号重试，传输失败不重发。

聊天响应头共用 25 秒期限。流式或延迟交付可能先返回 200，请检查正文、流内错误和最终状态。截断、取消和发送失败不计本地成功用量。**实时** 和 **用量** 分别显示请求详情与独立账本，清空实时记录不清空用量。可信余额差标为估算。会话侧栏选择「固定到输入框下方」或「Pin under composer」，可在 `statusbar.item` 的 `credits-summary` 查看积分。

## 权限与数据

- `network:copilot.tencent.com` 和 `network:www.workbuddy.ai` 分别用于国内版和国际版的授权、模型及业务请求。国内版通过共享账务域 `www.codebuddy.cn` 查询余额、资格及处理活动奖励。旧目录 `/v3/config` 中的 `agents[].name = "cli"` 只用作模型列表的兼容字段，优先读取 WorkBuddy 列表。无通配网络权限。
- `network.listen`、`network.custom` 和 `providers.register` 用于本机接入。`extensions.register` 仅注册本机媒体 MCP 服务。`tools` 提供账号、状态和签到工具。`background` 负责定时、维护与账本保存。
- `system.open` 打开授权页，`system.notify` 用于通知，`system.clipboard` 用于主动复制。`native` 允许 Windows 伴随程序以当前用户权限运行，用于安装检测、网络信息与受限的回环代理。账号凭据留在本机插件内部。实时记录不保存对话、工具参数或图片。

## 源码构建与离线验证

使用 Node.js 22+、Go 1.22+ 和支持原生程序的 Kettu。无第三方 npm 依赖。PowerShell 可用 `npm.cmd`。

```sh
npm run build:native
npm run build
npm test
npm run validate
cd native
go test -count=1 ./...
go vet ./...
gofmt -l .
```

`sh.kettu/main.js` 由 `src/*.js` 拼接生成。它和 `sh.kettu/bin/kettu-workbuddy-win32-x64.exe` 都是本机构建产物，不提交。`npm run preview` 启动回环合成预览。`?renewing=1` 展示等待续期，`?login=pending` 可验证取消，`?tab=tasks&lang=en&theme=dark` 展示英文深色任务页。`npm run screenshots` 用临时浏览器配置生成展示图。离线回归仅验证合成流程，真实授权、设备校验、权限和消耗需单独验收。

[维护说明](AGENTS.md) · [Kettu 插件 API](https://www.kettu.sh/docs/plugins/llms-full.txt) · [更新日志](CHANGELOG.md) · [MIT 许可](LICENSE) · [第三方许可和商标声明](THIRD_PARTY_NOTICES.md)
