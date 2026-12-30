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

群头的「本群复盘」显示待处理数量。打开白板后，可按工单号、标题、负责人或下一步搜索，也可以从工位直达指定工单。白板先显示前三项，每次最多追加 20 项。遇到阻塞时，点击「查看卡点原消息」核对原因。

展开成果页的「任务历程」时才加载明细。定位原文只使用当前群的消息引用，文件编号不会被当成消息编号。固定群失联时不会自动换到另一个可操作群。

<details>
<summary>展开查看：本群简报示意图</summary>

![合成演示图：本群简报页面结构，不是实机截图](docs/example-review.svg)

</details>

如果工作群帮你少翻了几次聊天记录，欢迎给仓库点一颗 **Star**。也欢迎在 Issues 分享你的多智能体协作场景。

## 安装与卸载

1. 准备支持插件的 DSH Desktop 和下文列出的宿主服务。升级前保留原安装包。
2. 在仓库根目录执行下方构建和测试，再运行 `npm pack --ignore-scripts`，在 **DSH 插件管理器**选择生成的本地 `.tgz`。
3. 通过插件管理器确认版本并启用。在空闲时按管理器提示重新加载，打开侧栏「工作群」。先在测试群核对，不要用正式任务试派发。
4. 卸载时，在插件管理器停用并移除此包，按提示重载。如需回退，安装已备份的兼容版本。不手动删除会话、工作群数据或旧插件配置。

## 宿主依赖与能力限制

侧栏需要 `betterSidebar`；宿主插件还使用 `webServer`、`subagents`、`tools`、会话和 agent 服务。纯 Node 只能运行构建和测试，不能代替 DSH。完整派工、任务票据和独立复审需要兼容的 `dsh-group-tab` 后台及对应运行时服务；本项目不分发该后台。未接后台时仅能呈现宿主提供的记录与界面，不应把无法核验的记录当成交付，也不提供模拟成功的派单回执。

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

RC.41 公开版使用默认像素角色，不含第三方人物立绘。模型标识源自 [Lobe Icons](https://github.com/lobehub/lobe-icons)，见[许可说明](client/dumate-scene/LOBE-LICENSE.txt)。
