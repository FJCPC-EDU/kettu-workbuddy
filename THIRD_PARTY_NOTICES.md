# 第三方许可声明（Third-Party Notices）

本插件 **kettu-workbuddy** 以 MIT 许可发布，版权与许可全文见根目录 [LICENSE](./LICENSE)（Copyright (c) 2026 kettu-workbuddy contributors）。`plugin.json` / `package.json` 的 `license` 字段均为 `MIT`。

本文件随插件包一起分发，列出本项目在开发过程中参考、移植或对齐的开源项目，以及它们的版权行与许可证。各项目的著作权归原作者所有。

## 参考与移植的开源项目

0.5.33 参考 [Hub v2.9.8 的 `sanitize_messages`](https://github.com/niyouqianma/workbuddy2api-hub/blob/117e50f10bae5a0fc027c4a8312ca3015e1f3778/backend/wb_classic_content.py#L715) 与 [`CodexIntroFingerprintTests`](https://github.com/niyouqianma/workbuddy2api-hub/blob/117e50f10bae5a0fc027c4a8312ca3015e1f3778/tests/_test_sanitize_fingerprint.py#L408)（MIT，Copyright (c) 2026），在国内 Chat 适配两种固定的 Codex CLI 首句。许可全文见下。

0.5.32 对照 [Hub v2.9.8](https://github.com/niyouqianma/workbuddy2api-hub/tree/117e50f10bae5a0fc027c4a8312ca3015e1f3778) 的 `build_upstream_body`、`guard_empty_text_parts`、`normalize_tool_choice`、`backfill_reasoning_content` 和 `responses_to_chat`，适配 Chat 组包、指定函数与 DeepSeek 续轮。Hub 使用 MIT 许可，Copyright (c) 2026，许可全文见下。其余四仓和隔离对照结果见 [执行路径核对](docs/hub-runtime-audit.md)。

0.5.31 对照 [Hub v2.9.7](https://github.com/niyouqianma/workbuddy2api-hub/tree/680b7031442a3c7b1e5cca764486390d1fd4bf1a) 的容量字段及 Hermes 提示，参考 [WorkBuddy Plus limits.mjs](https://github.com/sabercomo/magpie-workbuddy-plus/blob/0b2479d176f153906fe51b4a22cf61550e132a6d/limits.mjs) 校验额度时间，按 [magpie-community WorkBuddy 0.2.104](https://github.com/magpie-community/plugins/blob/1a991424702d17003d7cf44b544a5bc82a1d2602/packages/workbuddy/index.mjs) 的语音协议适配 Kettu 托管 WebSocket。相关项目为 MIT，版权行与全文见下。WAV 转换限定为 16 位 PCM；不引入 Node、第三方运行依赖或客户端身份伪装。

0.5.26 参考 [Hub v2.9.7 的密钥范围与 Codex 目录](https://github.com/niyouqianma/workbuddy2api-hub/blob/680b7031442a3c7b1e5cca764486390d1fd4bf1a/backend/wb_http_models.py)（MIT，Copyright (c) 2026），在本机单密钥架构下实现能力限制。其他三个仓库近期变化与采用范围见 [调研文档](docs/upstream-0.5.26.md)。

国内目录请求参考 Hub [v2.9.6](https://github.com/niyouqianma/workbuddy2api-hub/blob/v2.9.6/backend/wb_classic_catalog.py#L623-L660) 和 [v2.9.7](https://github.com/niyouqianma/workbuddy2api-hub/blob/v2.9.7/backend/wb_classic_catalog.py#L643-L680) 的产品配置请求、[站点来源](https://github.com/niyouqianma/workbuddy2api-hub/blob/v2.9.7/backend/wb_accounts.py#L478-L494)和[模型档位规则](https://github.com/niyouqianma/workbuddy2api-hub/blob/v2.9.7/backend/wb_tiers.py#L34-L102)。授权域与客户端名称的组装对照了腾讯发布的 [@tencent-ai/codebuddy-code 2.192.0](https://www.npmjs.com/package/@tencent-ai/codebuddy-code/v/2.192.0) 中的 AuthenticationHttpInterceptor 与 UserAgentHttpInterceptor。插件只发送自身版本。企业控制台清单参考 [Magpie 的企业模型用例](https://github.com/magpie-community/plugins/blob/1a991424702d17003d7cf44b544a5bc82a1d2602/packages/workbuddy/enterprise-models.test.mjs#L121-L153)，仅使用本次授权实际列出的模型。

0.5.22 另参考 [niyouqianma/workbuddy2api-hub v2.9.6](https://github.com/niyouqianma/workbuddy2api-hub/tree/4bdd6e57acebb31f967dfebd2f99bdc19b88c131) 及 [v2.9.5 更新记录](https://github.com/niyouqianma/workbuddy2api-hub/blob/6cc407e1872e5e51b1e51d2248300aea3b932f9e/docs/CHANGELOG.md) 中的慢速模式、路由优先级、授权并发、积分包、任务、筛选及工具流式处理。源码与本地验证对应关系见 [差异清单](docs/hub-0.5.22.md)。上游 [MIT 许可](https://github.com/niyouqianma/workbuddy2api-hub/blob/v2.9.6/LICENSE) 的版权行为 Copyright (c) 2026，许可全文见下文。

| 项目 | 许可证与版权 | 本项目中的参考 / 移植内容 |
| --- | --- | --- |
| [magpie-community/plugins · `packages/workbuddy`](https://github.com/magpie-community/plugins/tree/main/packages/workbuddy) | MIT，Copyright (c) 2026 magpie-community contributors | 浏览器登录与令牌续期流程（`src/20-auth.js`）、请求包装与聊天转发管线（`src/35-forward.js`，移植自 `packages/workbuddy/index.mjs`）、每日签到与 `/v3/config` 模型目录解析、请求头（`src/40-api.js`）；`src/34-routing.js` 的模型 token 窗口与 `src/65-jobs.js` 的续期退避说明也参考其实现 / README。 |
| [sabercomo/magpie-workbuddy-plus](https://github.com/sabercomo/magpie-workbuddy-plus) | MIT，Copyright (c) 2026 | 积分读取（`src/40-api.js`，参考 `board.mjs`）。 |
| [niyouqianma/workbuddy2api-hub](https://github.com/niyouqianma/workbuddy2api-hub) | MIT，Copyright (c) 2026 | 转发身份、请求头及会话 ID（`src/33-identity.js`），媒体、语音及嵌入协议（`src/36-media.js`、`src/37-relay.js`）。 |
| [yetone/magpie](https://github.com/yetone/magpie) | MIT，Copyright (c) 2026 yetone | Magpie 的 WorkBuddy 插件的请求格式与架构参考（与 `magpie-community/plugins` 的 WorkBuddy 插件对应）。 |

### 多账号选型参考

以下实现用于比较设计。登录和路由代码在本项目中独立编写，沿用 WorkBuddy 浏览器授权。

- [niyouqianma/workbuddy2api-hub @2ab25b7](https://github.com/niyouqianma/workbuddy2api-hub/tree/2ab25b7)（MIT）的 `gateway/internal/dispatch/dispatch.go`、`gateway/cmd/wb-gateway/disk_refresh.go` 和 `docs/DEVICE-TOKEN.md` 提供了按 UID 占位与续期、成功后绑定会话、账号和设备证明分开管理的思路。本插件在完整交付后再建立续轮归属。
- [CangShui/workbuddy-gateway @5cd0fc5](https://github.com/CangShui/workbuddy-gateway/tree/5cd0fc5) 的 `accountlogin.go`、`main.go` 和 `concurrent.go` 展示了独立账号、模型资格和单号并发限制。该版本未见明确源码许可，仅参考设计。
- [misakano7545/workbuddy2api-panel @a972061](https://github.com/misakano7545/workbuddy2api-panel/tree/a972061)（MIT）的 `internal/auth/auth.go`、`internal/pool/pick.go` 和 `internal/upstream/client.go` 提供了按域和模型限定候选、排除忙碌账号、隔离同号续期的思路。每个账号单独授权和续期。

说明：

- [KettuAI/Kettu](https://github.com/KettuAI/Kettu) 是运行本插件的宿主，本身为 AGPL-3.0 许可（其 `@kettuai/plugin-api` 为 MIT）。本项目只以插件形式调用 Kettu 的公开插件 API，不包含 Kettu 宿主源码，也不修改宿主代码。
- **商标与图标**：WorkBuddy 的名称、鲸鱼 logo 与相关商标归腾讯 / 原厂所有；`assets/icon.svg` / `assets/icon.png` 与 `sh.kettu/icon.svg` 仅用于标识本插件对接的服务。本项目是社区独立实现，不代表 WorkBuddy / 腾讯官方，也不代表与上述开源项目作者存在官方关联或背书。

## MIT 许可证全文

下列各 MIT 许可项目适用本许可证，版权行分别如下：

- Copyright (c) 2026 magpie-community contributors — `magpie-community/plugins`（`packages/workbuddy`）
- Copyright (c) 2026 — `sabercomo/magpie-workbuddy-plus`
- Copyright (c) 2026 — `niyouqianma/workbuddy2api-hub`
- Copyright (c) 2026 Sliverkiss, linguo2625469, misakano7545 — `workbuddy2api-panel`
- Copyright (c) 2026 yetone — `yetone/magpie`

```text
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
