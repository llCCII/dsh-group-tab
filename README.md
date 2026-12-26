# 工作群 3.0.0-rc.10

本仓库主分支现为 `dsh-workgroup-room3`。旧版见 [legacy-v0.3.0](https://github.com/llCCII/dsh-group-tab/tree/legacy-v0.3.0)。新旧包名不同，请勿直接覆盖旧版配置。

下载源码后在根目录执行 `npm pack --ignore-scripts`，通过 DSH 插件管理器安装生成的 `.tgz`。若已有兼容的调度服务，请保留该服务。

DSH Desktop 的 betterSidebar 插件。五栏：群聊、成员、流程、成果、设置。需要宿主提供 sessions、subagents、webServer 和 betterSidebar。完整派工、复审与策略依赖兼容的 group-tab 服务；未接入时可查看线程、编辑本机通用模板，不会模拟派工成功。未附账号、技能库、个人台账或宿主策略。

## 构建和测试

使用 Node 24，在包根目录执行 `node build-client.mjs` 和 `node --test test/*.test.mjs`。无需安装依赖。`node build-client.mjs --generic` 仅构建通用界面（省去建模和教研组件），服务端仍保留项目隔离检查。两个命令都更新客户端入口，发布前选择所需版本。修改 client 目录内的模块后重新构建。模板在流程 → 模板库导入导出，不执行模板中的脚本。

## 数据口径

精简保留定向、异常、完成、交付，其他自动日志折叠可展开；协作仅折叠一般活动；详细展示后端返回的全部消息，不等于完整会话存档。未结工单始终显示，已结每页 40 条。首次通过率分母是已核验原单与打回原单之和，不含返工子单、接管和待复核；文本/文件建议另含接管样本。账号状态来自各适配器，不代表本会话获准派工。上次拒派分类最多保留五分钟，实际派工以宿主当次检查为准。

成果先展示明确最终或已展示的文件；无此类文件时列出全部。版本号为当前文件元数据标识，同路径提交记录不是可恢复的历史副本。复审仅关联明确的任务编号。未结状态未知时先核实远端，避免重复发送。

## 外部能力

可用环境变量 WORKGROUP_TOOLS、WORKGROUP_DOUBAO_EXE、WORKGROUP_DOUBAO_STATUS、WORKGROUP_DOT_REGISTRY 指定本机路径；未设置时兼容旧版。服务端适配器在 lib/providers.mjs 中注册，registerProvider({matches,members,send}) 返回注销函数。自定义 ID 必须另由宿主策略明确支持；登记不是授权。send(ctx,id,text,cwd,signal,receipt,files) 必须给出非空字符串回执再返回正文。文件通道仅豆包。请勿把凭据加入插件。不会自动变更全局策略或向外部派单。
