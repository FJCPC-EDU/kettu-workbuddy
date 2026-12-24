# WorkBuddy 502 EOF 诊断与验证记录

日期：2026-12-24。范围：本机转发诊断、可逆修复、离线回归及最小真实验证。诊断与验证期间暂停发布；父会话确认修复后最小实测通过后，已恢复 0.4.0 发布授权。本记录说明诊断证据与验证边界，具体提交、推送和市场状态以最终发布结果为准。

## 证据与结论

历史那次 502 EOF 的单一触发原因仍未确认。当前能证实的是转发代码存在可复现的异常处理和生命周期缺陷，不能把这些缺陷直接认定为原会话的全部根因。

- 诊断开始时本地 HEAD 为 f5cf7db，位于 main，跟踪的 origin/main 同为该提交；保留接手时未提交的 0.4.0 改动。诊断阶段没有远端写入，也没有为了核对状态而 fetch。
- Marketplace 查询未发现 WorkBuddy listing 或草稿，只有既有的 Magpie listing。
- 已检查当前 plugin-host.log、agent-host.log、agent-claude-code.log 和 main.log。未找到能关联原失败请求的 EOF 错误栈；不能据此推断原失败不存在。
- 只定向读取插件存储的 log 项，未解析账号值。该项在北京时间 15:08:32，以及 15:31:50–15:34:28，记录了针对 deepseek-v4.1-flash 的上游 HTTP 429。日志缺少请求关联信息，因此不能证明这些 429 就是原会话的 502 EOF。
- 官方监听文档说明 network.write 等待处理器返回。因此原来的后台流泵在返回响应头前启动，本身符合约定，不是已确认根因。
- 用本机官方协议桥接程序做了空 SSE 的独立模拟，桥接仍返回 200 并结束消息。因此“空 SSE 必然导致桥接 502 EOF”的推断不成立。
- 在同一个独立桥接进程中，让模拟的本机上游直接断开 TCP，复现了 HTTP 502 和 EOF；让模拟上游返回明确的 SSE 错误对象，则得到 Anthropic error 事件、没有 message_stop，桥接还记录了 upstream 阶段 502。由此确认桥接的 EOF 可由本机上游在响应开始前断连产生，且修复采用的流内错误形式能被实际官方桥接识别；仍无法证明历史请求断连的具体来源。两项均为本机模拟，没有新增真实 WorkBuddy 请求。

## 已复现并修复的代码缺陷

1. network.open 的连接异常会触发第二次 network.fetch 聊天请求。注入 EOF 后旧代码会再次发送，甚至把模拟回退的空结果当成 200。现在只发送一次，并返回经过脱敏的 open 阶段错误；上游明确返回的 400/401 协议纠正与续期流程仍保留。
2. 流读取异常只记日志后 finish，没有向客户端发出明确错误，也没有关闭尚未结束的上游。现在发送 SSE 错误对象，关闭上游，不发送成功的 DONE，不计成功。空/缺少完成标记的响应同样报错。
3. 下游断开时，上游连接可能继续存在。现在写入失败会关闭上游；空闲读取时每 10 秒用 SSE 注释或 JSON 空白探测断开，写入按请求串行，避免心跳与正文同时写入。API 没有 network.disconnect 事件。
4. stream:false 在处理器内读完整个 SSE，慢回答会越过宿主的 30 秒开始响应期限。现在上游成功响应头到达后，先返回 JSON 类型的 more:true，后台聚合并分块写出一个完整 JSON。若响应开始后失败，HTTP 状态已无法更改，JSON/SSE 中包含明确错误对象。
5. 等待目录、续期及上游响应头的工作可能超过监听期限。现在准备阶段设 25 秒期限，显式返回 504；迟到的 network.open 句柄会关闭。未取得句柄之前，插件 API 无法取消正在等待响应头的 open，因此该调用最多仍可等待其原有 58 秒上限；取得句柄后立即关闭，不再向已超时客户端写入。
6. bodyHandle 原先拒绝超过 190 KB 的请求，而 inline 分支不执行相同检查。现在统一按 UTF-8 限制 4 MB，超限返回 413；超过单次调用安全大小时用 network.start/write/finish，每块至多 64K UTF-16 单元且不拆代理对，不把大工具历史交给 network.fetch。
7. 上游解析后的错误消息原先没有再次脱敏，且 429 丢失 Retry-After。现在两者均保留正确行为；400 纠正后的再次失败读取其实际响应，避免丢弃句柄及沿用旧错误。

本次未改变宿主二进制、用户绑定、插件权限或账号配置；未增加通用网络重试，也未实现“登录后自动为所有智能体启用”。

## 回归验证

最先补入的 7 个生命周期用例在旧实现上产生 5 个断言失败和 2 个等待超时。修复后扩展为 12 个生命周期用例，覆盖连接 EOF、不重复发送、读取中断、断开清理、空/截断流、慢速非流式聚合、迟到连接、大请求两种读取路径、分块上传、UTF-8 限制、SSE 跨块工具调用、429 脱敏与心跳取消。

- npm.cmd test：75/75 通过。
- npm.cmd run validate：通过，0.4.0，50 个文件，2318 KB，3 个视图、4 个工具、1 个设置项。
- git diff --check：通过，无空白错误；Git 仅提示工作副本的 LF/CRLF 转换。

Windows PowerShell 的执行策略拦截 npm.ps1 时，使用 npm.cmd；未改变执行策略。

## 真实请求结果与限制

修复前的三次基线请求使用既有本机监听及已登录账号，仅发送固定的无敏感探测内容，不输出回答正文、令牌、监听 secret 或用户原 prompt。测试模型为 glm-5.3-flash，生成上限分别为 32、32、64 tokens。

| 路径 | 修复前运行实例的结果 |
| --- | --- |
| OpenAI stream:true | HTTP 200，3.229 秒，收到 DONE |
| OpenAI stream:false | HTTP 200，3.024 秒，有效 chat.completion |
| Claude /v1/messages → 官方桥接 0.1.1 → 本机 OpenAI 转发 | HTTP 200，2.704 秒，有 message_stop；请求包含工具定义、assistant tool_use 及 tool_result 历史；没有执行外部工具 |

桥接验证使用现有官方可执行文件的独立临时进程及随机端口、临时 lease，没有触碰正在使用的桥接 lease 或真实绑定，结束后关闭进程。

上一轮的正式 check_plugin 与 reload_plugin 被 Bot 工作会话限制拦截，因此上表仅作为修复前基线，不能用来证明修复后运行行为。之后父会话正式执行 reload_plugin，提供返回结果：从项目目录加载 kettu-workbuddy 0.4.0，state ready，warnings 为空，log 仅 Loaded。本轮没有再次调用 reload 或 install。

### 修复后正式重载与真实验证

2026-12-24 北京时间 16:03:46–16:04:57，核对安装目录 v-fd5fd7c8817f：按 scripts/build.mjs 的规则在内存中重组 src/*.js，所得内容与项目 sh.kettu/main.js 完全相同；该构建文件与安装副本的 SHA-256 完全相同。项目 plugin.json 与安装副本也逐字节同哈希，版本为 0.4.0。健康检查返回 HTTP 200、ok true、version 0.4.0。三次请求前后再次比较，脚本哈希未变化。

共同脚本 SHA-256：

    3afb290dc46a8d0480971395d6816d6f52ce5d63d8bb89acb152d5f871f28165

本轮仅比较项目和安装副本的脚本、清单等无敏感内容；没有导出运行进程的内存脚本。运行一致性证据由父会话的正式重载结果、安装脚本哈希、健康版本及新实例的真实响应共同组成。非流式请求的响应头早于正文完成返回，也符合此次修复的延续响应行为。

复用既有安全探测脚本，仍为国内版 glm-5.3-flash，分别限制 32、32、64 个生成 tokens，各执行一次；不读取 OAuth 账号值、不输出正文或监听 secret，不执行外部工具。

| 修复后请求 | 开始时间（北京时间） | 结果 | 响应头 / 总耗时 |
| --- | --- | --- | --- |
| OpenAI stream:true | 16:04:03.721 | HTTP 200，存在 choices、收到 DONE，无 error frame | 2.179 / 2.524 秒 |
| OpenAI stream:false | 16:04:19.486 | HTTP 200，有效 chat.completion，assistant 正文非空，无 error 对象 | 2.806 / 4.061 秒 |
| Claude /v1/messages → 官方桥接 0.1.1 → OpenAI 转发，含工具定义和 tool_use/tool_result 历史 | 16:04:32.514 | HTTP 200，收到 message_start 与 message_stop，无 error 事件、无 EOF | 总耗时 2.559 秒 |

三项探测的结构验证均为 valid true。桥接验证仍使用独立临时进程、随机端口与临时 lease，进程在结束后关闭；不触碰宿主或真实用户绑定。

本轮只更新诊断报告、README、CHANGELOG 和忽略目录内的探测脚本，没有修改插件源码、构建或测试，因此未重复运行已通过的 75 项离线测试。

**修复后最小真实验证已通过，但历史 EOF 的具体触发原因仍未确认。** 较大工具历史、慢回答和断开路径目前只有离线覆盖，国际版未做此次真实验证；不能据三次简短请求宣称全部场景已经恢复。若 EOF 再现，应核对新的阶段错误和时间后继续定位。父会话已确认此验证结果并恢复原授权的 0.4.0 发布，发布文案仍保留上述边界。

## 参考资料

- [官方完整指南](https://www.kettu.sh/docs/plugins/llms-full.txt)
- [API 类型](https://github.com/KettuAI/Kettu/blob/main/packages/plugin-api/index.d.ts)
- [监听详细说明](https://github.com/KettuAI/Kettu/blob/main/docs/plugin-api/listening.md)
- [分块网络说明](https://github.com/KettuAI/Kettu/blob/main/docs/plugin-api/network.md)

已对照本机 Kettu 0.1.101 的只读打包代码：监听 readiness、30 秒期限、网络单次请求体与块大小、句柄自动结束规则。没有修改应用文件。
