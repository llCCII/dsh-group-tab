![工作群：给 AI 团队一间像素办公室，查看开发、测试、文档和复核工位](docs/pixel-office.png)

# Workgroup · DSH Desktop 工作群

[![CI](https://github.com/llCCII/dsh-group-tab/actions/workflows/ci.yml/badge.svg)](https://github.com/llCCII/dsh-group-tab/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-69dfbd)](LICENSE) [安装指南](#安装与卸载) · [反馈问题](https://github.com/llCCII/dsh-group-tab/issues)

**A pixel office for your AI agents.** See who’s working, trace decisions back to messages, and review handoffs in one sidebar.

在 DSH Desktop 侧栏查看谁在工作、交付了什么、哪里需要接手。从会议室摘要可以回到原消息，从群头可以直接打开复盘。

## 一次修复，四个人怎么接力？

测试发现清空搜索框后列表仍为空。开发提交修复，复核成员重跑三个用例，主控核对后交付。**提交和交付分开显示**，你能看出下一步该找谁。

![协作动图：发现问题、提交修复、独立复核、验收交付](docs/handoff.gif)

*封面和动图使用虚构任务演示协作过程，并非实时录屏。* [查看静态图](docs/handoff.png)

## 工作群设置与协作（rc.64 源码）

**设置 → AI 接入管理 → DSH 内部模型**。默认跟随宿主允许的全部子代理模型，可搜索、逐项勾选、整组选择或全部取消，立即保存。手动选择过的组只使用所选路线；旧版的单选与停用保留。恢复默认全选会清除各组限制。全部取消后新增供应商也不自动加入，直至重新选择。外接模型与应用单独授权。

此偏好在同一 Profile 的工作群共享，限制带工作项标识的创建、工作群唤醒和投递，不中断运行中的任务，不替代 DSH 授权、登录、费用或同源限制，也不限制普通会话。外部成员管理显示筛选后的原生路由。遇到修订冲突请重新检测。

单人有实际步骤时会议室显示阶段简报，不冒充成员发言。内置后台支持 `start` 传 `dependsOn`（本群旧票号列表）及 `evidenceType`（code/paper/presentation/research/other）；指定类别后 `submit` 需补 `evidenceDetails` 的 `artifact/check/result`，不能替代独立测试。前置返工会撤销下游验收。主管可 `requestHelp` 或 `handoff` 向主控提出申请，不自动转权。独立后台优先时，请以其工具契约为准。

## 应用接入

设置页新增 AI 接入管理、动态岗位、技能副本授权和交付校验。豆包已在隔离环境验证文件收发。TRAE CN、DuMate 和 WorkBuddy 的后台接入仍为实验功能，尚未通过完整问答验收。检测到程序或握手成功不等于可派单，实际使用还需登录和宿主授权。

自动列出全部宿主允许的子代理路由，新供应商无须改工作群。TRAE CN 和 TRAE 分开，MiniMax 支持直连或 OFM 的 `minimax/…` 模型，WorkBuddy 可展开查看各条路由。GPT Dot 的登录状态看下方外部成员，跨账号另需本会话授权。原生与外部是同一账号的不同入口，不能重复派发。未开放的应用仅提示配置，不代表实际安装或可用。

工作群 → 成员 → 外部成员管理，或调用 `workgroup_staff` 的 `harness`。`native.apps` 是原生子代理，`members` 是外部成员，两者不可混用。

- WorkBuddy、TRAE：复用 DSH 已允许的 `provider` 和 `model`，不控制桌面窗口。主控核实费用和权限，按 `workPlan` → 显式创建对应路由就绪子代理 → `workBind` → `delegate`（指定 `nativeApp` 为 `WorkBuddy` 或 `TRAE`）执行。定向派单要求已绑定的在线实例，路由不符返回 `EAPP_ROUTE`，不会改投。只装桌面软件不会自动开放模型。
- 豆包：设置 `WORKGROUP_DOUBAO_EXE` 和 `WORKGROUP_DOUBAO_STATUS`，后者为可信检测程序写出的 JSON（`ok` 为 true，`at` 为最近 26 小时内的 ISO 时间）。CLI 需支持本项目使用的模型和 JSON 回执。
- DuMate：通过环境变量提供 `DUMATE_API_KEY`、`DUMATE_USER_ID`、`DUMATE_ROUTE` 和 `DUMATE_DEVICE_ID`。不从桌面客户端提取登录态。发送任务会将正文交给相应平台，可能消耗额度。外部派单须由调度插件提供 `workgroup/external-slot` 授权，未加载时拒绝派遣。
- 可选本地配置：在 `DSH_PROFILE_DIR` 下新建 `workgroup-apps.json`，或用 `WORKGROUP_APPS` 指定绝对路径。示例 `{"providers":{"my-ide":"我的助手","studio-cn":"TRAE"}}`，键为 DSH 供应商 ID；只能映射已授权路由。`tools` 可指定本地工具根目录（对应 `WORKGROUP_TOOLS`）。不要把本机配置或密钥放进仓库。

## 六个视图

| 页面 | 用途 |
| --- | --- |
| 工位 | 查看成员状态和待接手的交接卡。 |
| 会议室 | 看本群简报、结果、卡点和下一步，按需展开依据。 |
| 成员 | 按状态筛选，查看职责和本轮活动。 |
| 成果 | 检索当前可见的成果，回看提交与版本。 |
| 流程 | 查看任务白板，从流程回到对应记录。 |
| 设置 | 查看群跟随与固定选项，以及本机可用的工作群设置。 |

群头的「本群复盘」用于回看本群；提交、验收和交付是不同状态。盲审和缺失授权时，界面不会补造证据。固定群失联时不会自动换到另一个可操作群。

<details>
<summary>展开查看：本群简报示意图</summary>

![合成演示图：本群简报页面结构，不是实机截图](docs/example-review.svg)

</details>

如果工作群帮你少翻了几次聊天记录，欢迎给仓库点一颗 **Star**。也欢迎在 Issues 分享你的多智能体协作场景。

## 安装与卸载

1. 准备支持插件的 DSH Desktop 和下文列出的宿主服务。升级前保留原安装包。
2. 从 [rc.63 发布页](https://github.com/llCCII/dsh-group-tab/releases/tag/v3.0.0-rc.63) 下载 **dsh-workgroup-room3-3.0.0-rc.63.tgz**，不要选 Source code。用 **DSH 插件管理器**在实际使用的 Profile 中安装或替换旧版本，无需编译。源码用户也可自行构建后运行 `npm pack --ignore-scripts`。
3. 通过插件管理器确认版本并启用。在空闲时按管理器提示重新加载，打开侧栏「工作群」。先在测试群核对，不要用正式任务试派发。
4. 卸载时，在插件管理器停用并移除此包，按提示重载。如需回退，安装已备份的兼容版本。不手动删除会话、工作群数据或旧插件配置。

## 宿主依赖与能力限制

侧栏需要 `betterSidebar`；宿主还需 `webServer`、`subagents`、`tools`、会话和 agent 服务。rc.45 已内置通用协作后台（群聊、工单、复审、验收），无需另装 `dsh-group-tab`。如已有独立后台，请先加载它，再启用工作群。两种后台的存储独立，不自动合并历史。内置后台按 Profile 保存群消息、工单和技能索引；暂停群会限制该群工具执行。专业教研与建模操作仍需相应扩展。

**旧版侧栏（如 0.19.1）**：没有 `hostRouteUrl` 时只支持本机 HTTP 同源 Web 页面，例如 `http://127.0.0.1:端口/`，请用 DSH 实际端口。若提示缺少路由，请打开本机 Web 页面或一起升级宿主和侧栏，不要单独强装不兼容的依赖。安装后刷新，在新主会话发一句“只查看工作群状态，不派工”，再打开工位。授权失败时检查是否为主会话、是否启用了正确 Profile 下的插件。

派工使用宿主授权的子代理及模型，不附带账号或额度。宿主列出的候选不代表已测通或免费。复审需要可核验的不同供应商和独立测试回执。没有合适模型时不能完成异源复审。自动测试覆盖模拟新旧侧栏和本地 HTTP 服务，不代表特定 Desktop 版本实机验收。

外部成员和本地翻译是可选能力，默认不分发凭据、模型或可执行文件。可按需显式设置 `WORKGROUP_TOOLS`、`WORKGROUP_DOUBAO_EXE`、`WORKGROUP_DOUBAO_STATUS`、`WORKGROUP_DOT_REGISTRY`；杜绝把账号、台账或令牌写进仓库。可配置不等于当前群已授权。未配置本地翻译时保留原文。

## 构建和测试

已用 Node v24.21.0、Bun 1.4.4 验证。没有 npm 运行时依赖。修改 `client/` 下的源文件后重建，不直接改生成的 `client.js`。

```sh
node build-client.mjs
node --check client.js
node --test "test/*.test.mjs"
npm pack --dry-run --ignore-scripts
```

## 已知限制

- 成果检索覆盖当前加载的条目，不代表会话历史全文检索；同路径提交记录也不是可恢复的历史副本。
- 旧记录可能缺少结构化凭证。以本次真实核验为准；不确定的回执应先核对，不重复发单。
- 合成配图与自动化测试不是 Desktop 主机验收。请在实际宿主连通并确认群身份后复测。

## 许可与来源

本项目采用 [MIT 许可](LICENSE)。`client/dumate-scene` 是为本项目制作的像素场景，人物和布景由代码绘制；`client/ds-core` 实现事件投影和群聊组件。两部分分别由 DuMate 和豆包 DS 辅助开发。上方示意图使用虚构数据。
