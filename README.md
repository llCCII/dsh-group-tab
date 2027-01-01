# Workgroup · 给 AI 团队一间像素办公室

[![CI](https://github.com/llCCII/dsh-group-tab/actions/workflows/ci.yml/badge.svg)](https://github.com/llCCII/dsh-group-tab/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-69dfbd)](LICENSE) [安装指南](#安装与卸载) · [反馈问题](https://github.com/llCCII/dsh-group-tab/issues)

**谁在写代码？谁在等复核？最后交付的表格在哪？** 打开 DSH Desktop 的工作群侧栏，从工位看进度，从会议室追溯决定，从成果页找到文件。

*A pixel office for AI agents in DSH Desktop. Follow handoffs, filter deliverables and chart CSV data in the sidebar.*

**[下载 RC.63 预发布包](https://github.com/llCCII/dsh-group-tab/releases/tag/v3.0.0-rc.63)**　·　**[体验 RC.64 新功能（源码）](https://github.com/llCCII/dsh-group-tab/tree/workgroup/rc64)**　·　[静态预览](docs/results-preview.png)

![RC.64 演示：从 8 份成果筛出 2 张表，比较 4 个方案的响应时间，再选择工作群可以使用的模型](docs/workgroup-tour.gif)

*11 秒看 RC.64：使用虚构数据和组件输出制作的示意动画，非实机录屏。图中高亮用于讲解，耗时不是产品跑分。*

## RC.64 新增了什么？

| 你想知道 | 在工作群里这样看 |
| --- | --- |
| 哪份是我要的文件？ | 在**成果**点「表格」，再按作者、任务或文件名缩小范围。也能按交付阶段、最近两次提交是否变化筛选。 |
| 四个方案哪个更快？ | 点开 **CSV / TSV 预览**，先看数值条形图，再展开原表核对。示例中的方案 B 为 96 ms，基线为 240 ms。 |
| 哪些模型可以接单？ | **设置 → AI 接入管理**默认勾选宿主允许的内部模型。可以逐项取消、按组恢复；外接应用单独授权。 |
| 还要等多久？ | 单人工作也有步骤简报。同类样本足够时，任务板给出距提交的时间区间；复审时间另算。 |
| 上游改了，下游还能算通过吗？ | 内置后台支持工单依赖。前置任务返工会撤销下游验收；可按任务类型附上产物、检查方法和结果。 |

> **想试动图里的功能？** RC.63 安装包不包含上述更新。切到 [RC.64 分支](https://github.com/llCCII/dsh-group-tab/tree/workgroup/rc64)，按下方[构建步骤](#构建和测试)验证后执行 `npm pack --ignore-scripts`，再用插件管理器安装生成的 `.tgz`。模型选择由同一 Profile 下的工作群共享，不改变宿主权限。

<details>
<summary>复制演示数据，自己试一次图表预览</summary>

将下面内容保存为工作区中的 `响应时间.csv`，让助手在当前群展示这个文件，然后打开「成果 → 表格 → 响应时间.csv → 预览」。

```csv
方案,响应时间 (ms)
基线,240
方案 A,168
方案 B,96
方案 C,144
```

第一列是标签。预览最多画三个数值列、展示前 12 行，每列独立刻度。截断或列数不齐时只显示文本。切换到成果页不会自动读取表格正文。

</details>

## 一次修复，四个人怎么接力？

测试发现清空搜索框后列表仍为空。开发提交修复，复核成员重跑三个用例，主控核对后交付。**提交和交付分开显示**，你能看出下一步该找谁。

![协作动图：发现问题、提交修复、独立复核、验收交付](docs/handoff.gif)

*虚构任务示意，非实时录屏。* [查看交接静态图](docs/handoff.png) · [看看像素办公室](docs/pixel-office.png)

<details>
<summary>进阶配置：应用接入、外部成员与授权范围</summary>

设置页新增 AI 接入管理、动态岗位、技能副本授权和交付校验。豆包已在隔离环境验证文件收发。TRAE CN、DuMate 和 WorkBuddy 的后台接入仍为实验功能，尚未通过完整问答验收。检测到程序或握手成功不等于可派单，实际使用还需登录和宿主授权。

自动列出全部宿主允许的子代理路由，新供应商无须改工作群。TRAE CN 和 TRAE 分开，MiniMax 支持直连或 OFM 的 `minimax/…` 模型，WorkBuddy 可展开查看各条路由。GPT Dot 的登录状态看下方外部成员，跨账号另需本会话授权。原生与外部是同一账号的不同入口，不能重复派发。未开放的应用仅提示配置，不代表实际安装或可用。

工作群 → 成员 → 外部成员管理，或调用 `workgroup_staff` 的 `harness`。`native.apps` 是原生子代理，`members` 是外部成员，两者不可混用。

- WorkBuddy、TRAE：复用 DSH 已允许的 `provider` 和 `model`，不控制桌面窗口。主控核实费用和权限，按 `workPlan` → 显式创建对应路由就绪子代理 → `workBind` → `delegate`（指定 `nativeApp` 为 `WorkBuddy` 或 `TRAE`）执行。定向派单要求已绑定的在线实例，路由不符返回 `EAPP_ROUTE`，不会改投。只装桌面软件不会自动开放模型。
- 豆包：设置 `WORKGROUP_DOUBAO_EXE` 和 `WORKGROUP_DOUBAO_STATUS`，后者为可信检测程序写出的 JSON（`ok` 为 true，`at` 为最近 26 小时内的 ISO 时间）。CLI 需支持本项目使用的模型和 JSON 回执。
- DuMate：通过环境变量提供 `DUMATE_API_KEY`、`DUMATE_USER_ID`、`DUMATE_ROUTE` 和 `DUMATE_DEVICE_ID`。不从桌面客户端提取登录态。发送任务会将正文交给相应平台，可能消耗额度。外部派单须由调度插件提供 `workgroup/external-slot` 授权，未加载时拒绝派遣。
- 可选本地配置：在 `DSH_PROFILE_DIR` 下新建 `workgroup-apps.json`，或用 `WORKGROUP_APPS` 指定绝对路径。示例 `{"providers":{"my-ide":"我的助手","studio-cn":"TRAE"}}`，键为 DSH 供应商 ID；只能映射已授权路由。`tools` 可指定本地工具根目录（对应 `WORKGROUP_TOOLS`）。不要把本机配置或密钥放进仓库。

</details>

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

如果工作群帮你少翻了几次聊天记录，欢迎点一颗 **Star**。还想让成果页看懂哪种文件？[告诉我们你的使用场景](https://github.com/llCCII/dsh-group-tab/issues)，请使用脱敏样例。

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
