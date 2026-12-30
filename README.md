![工作群：给 AI 团队一间像素办公室，查看开发、测试、文档和复核工位](docs/pixel-office.png)

# Workgroup · DSH Desktop 工作群

[![CI](https://github.com/llCCII/dsh-group-tab/actions/workflows/ci.yml/badge.svg)](https://github.com/llCCII/dsh-group-tab/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-69dfbd)](LICENSE) [安装指南](#安装与卸载) · [反馈问题](https://github.com/llCCII/dsh-group-tab/issues)

**A pixel office for your AI agents.** See who’s working, trace decisions back to messages, and review handoffs in one sidebar.

在 DSH Desktop 侧栏查看谁在工作、交付了什么、哪里需要接手。从会议室摘要可以回到原消息，从群头可以直接打开复盘。

## 一次修复，四个人怎么接力？

测试发现清空搜索框后列表仍为空。开发提交修复，复核成员重跑三个用例，主控核对后交付。**提交和交付分开显示**，你能看出下一步该找谁。

![协作动图：发现问题、提交修复、独立复核、验收交付](docs/handoff.gif)

*封面和动图使用虚构任务演示协作过程，并非实时录屏。* [查看静态图](docs/handoff.png)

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
2. 从 [rc.45 发布页](https://github.com/llCCII/dsh-group-tab/releases/tag/v3.0.0-rc.45) 下载 **dsh-workgroup-room3-3.0.0-rc.45.tgz**，不要选 Source code。用 **DSH 插件管理器**在实际使用的 Profile 中安装或替换旧版本，无需编译。源码用户也可自行构建后运行 `npm pack --ignore-scripts`。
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
