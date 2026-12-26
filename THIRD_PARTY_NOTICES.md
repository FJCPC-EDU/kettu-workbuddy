# 第三方许可声明（Third-Party Notices）

本插件 **kettu-workbuddy** 以 MIT 许可发布，版权与许可全文见根目录 [LICENSE](./LICENSE)（Copyright (c) 2026 kettu-workbuddy contributors）。`plugin.json` / `package.json` 的 `license` 字段均为 `MIT`。

本文件随插件包一起分发，列出本项目在开发过程中参考、移植或对齐的开源项目，以及它们的版权行与许可证。各项目的著作权归原作者所有。

## 参考与移植的开源项目

| 项目 | 许可证与版权 | 本项目中的参考 / 移植内容 |
| --- | --- | --- |
| [magpie-community/plugins · `packages/workbuddy`](https://github.com/magpie-community/plugins/tree/main/packages/workbuddy) | MIT，Copyright (c) 2026 magpie-community contributors | 浏览器登录与令牌续期流程（`src/20-auth.js`）、请求包装与聊天转发管线（`src/35-forward.js`，移植自 `packages/workbuddy/index.mjs`）、每日签到与 `/v3/config` 模型目录解析、请求头与上报（`src/40-api.js`）；`src/34-routing.js` 的模型 token 窗口与 `src/65-jobs.js` 的续期退避说明也参考其实现 / README。 |
| [sabercomo/magpie-workbuddy-plus](https://github.com/sabercomo/magpie-workbuddy-plus) | MIT，Copyright (c) 2026 | 任务事件形状、`desktop / web / mp` 客户端通道与技能分享（`src/30-events.js`，参考 `events.mjs` / `skills.mjs`）、任务引擎（`src/50-tasks.js`，改编自 `engine.mjs`）、运营活动任务引擎（`src/32-campaign.js`，参考 `campaign.mjs`：portal `in_period`、`viewed` / `claim` 回读、chat / expert / skill / desktop 事件、App 云会话 `/v2/as/conversations/` + ACP `/acp/bootstrap` 的 `end_turn` 流程、410 / 12331 活动结束判定）与积分读取（`src/40-api.js`，参考 `board.mjs`）。 |
| [niyouqianma/workbuddy2api-hub](https://github.com/niyouqianma/workbuddy2api-hub) | MIT，Copyright (c) 2026 | 每账号转发身份（桌面端 / VSCode / 独立 CLI）的 UA、IDE、专用头、B3 链路与会话 ID 语义（`src/33-identity.js`，参考 `backend/wb_identity.py`，并参考其 issue #199 的风控风险说明）；国际版试用激活链路（`src/40-api.js`，按 `backend/wb_accounts.py` 的 `activate_intl_trial` 移植）；实时任务、活动任务与成长任务协议说明（`src/31-tasks-live.js`、`src/32-campaign.js`、`src/30-events.js`、`src/36-media.js`、`src/37-relay.js` 及 `docs/upgrade-plan.md`，参考 `backend/wb_tasks.py`：`CAMPAIGN_SPECS` / `CAMPAIGN_CASES`、`TASK_SPECS`、`EXPERT_ID_POOL` / `TEAM_ID_POOL`、`_template_events`、`_campaign_pick_expert`、`build_event("playbook")`；`wb_media*.py` / `wb_audio.py` / `wb_embeddings.py`）。仅作协议参考与移植，未把其源码副本放入本项目。 |
| [misakano7545/workbuddy2api-panel](https://github.com/misakano7545/workbuddy2api-panel) | MIT，Copyright (c) 2026 Sliverkiss / linguo2625469 / misakano7545 | `first_buddy` 领养链（`agreement` → `buddy/first`，`internal/panel/autotask.go` `runFirstBuddy`、`internal/upstream/travel.go`）、桌面端 `RichMeow_Chat` 对话事件链（`internal/upstream/desktop.go` `DesktopChatSequence`）与 `scripts/task_*.py` 的一次性任务思路（`src/50-tasks.js`、`src/30-events.js`、`src/32-campaign.js`）。仅作协议参考与重写，未放入其源码副本。 |
| [yetone/magpie](https://github.com/yetone/magpie) | MIT，Copyright (c) 2026 yetone | Magpie 官方 WorkBuddy 插件的请求格式与架构参考（与 `magpie-community/plugins` 的 WorkBuddy 插件对应）。 |

说明：

- `src/30-events.js` 的注释同时提到 `workbuddy2api-hub`、`workbuddy2api-panel` 与 `WorkBuddy-Daily`：它们是 `magpie-workbuddy-plus` 在 README / 源码中致谢并参考的上游项目，本项目只是沿用其任务事件形状与客户端通道约定，未直接复制其代码。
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
