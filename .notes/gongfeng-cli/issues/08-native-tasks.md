# 08 · Tasks 中的工蜂 Issue 和 MR

全局工蜂连接体验完成后，Tasks 中的项目选择、Issue 和 MR 浏览应沿用现有 Tasks 页面结构，让用户在同一个入口完成筛选、翻页和打开详情。Tasks 开发会话负责本工单，以已经可运行的工蜂 Tasks 为起点。 [前置工单 07 全局账户范围](07-integration-account-scope.md)

## 当前依据

- 基线 `c83cc518dc` 中，`Frame.tsx` 为工蜂单设页面分支，`GongfengTasks.tsx` 包含项目选择与筛选。[结果列表](../../../src/renderer/src/components/task-page/gongfeng/GongfengTaskResults.tsx)支持 Issue、MR、状态、翻页及打开网页。
- [CNB 列表](../../../src/renderer/src/components/task-page/cnb/CnbItemList.tsx)走[通用内容入口](../../../src/renderer/src/components/task-page/Content.tsx)。GitHub 和 GitLab 也在该入口选择各自的列表。工蜂项目与其他来源的数据和权限语义不同，需要保留专属读取与解析。
- 既有的[Tasks 验收](../validation/tasks.md)与[集成验收](../validation/issue-06.md)记录了当前能力和验证边界。实现者应先复现当前行为，再决定可复用的页面组件。

## 交付范围

- 将工蜂的页面布局、筛选控件和空态接入现有 Tasks 结构，复用已有的列表与操作组件。只保留工蜂项目选择、CLI 查询和数据映射需要的专属逻辑。
- 保持项目由仓库所属主机决定。项目切换、主机断连、重新配对或筛选翻页后的迟到结果，不得显示在新选择下。
- 保持已登录、未登录、CLI 缺失、无权限、无项目、空结果和请求失败的可辨状态。需要连接时进入全局 Integrations 中对应主机的工蜂设置。
- 保留工蜂 Issue 的 `#iid`、MR 的 `!iid` 及经校验的目标网页链接。平台全局 ID 继续用于需要它的读取调用。

## 验收

1. 在开发版的 Tasks Tab 选择工蜂项目，切换 Issue 与 MR、状态和页码，列表、空态及链接均与所选项目一致。用已有数据或可复现夹具覆盖非空与空结果。第 999 页有后续数据时可以进入第 1000 页，第 1000 页是末页。
2. 在多仓文件夹、配对主机和 WSL 项目之间切换时，项目选择只使用所属仓库的执行范围。断连和重新配对后旧列表不短暂呈现为新主机的数据。
3. 登录状态或 CLI 不可用时，从 Tasks 的恢复入口到达对应主机的全局工蜂连接卡。手动重试可重新读取。
4. GitHub、GitLab、CNB、Jira 和 Linear 的 Tasks 来源、筛选和打开详情保持可用。记录实际运行的界面证据与未能现场覆盖的环境。
5. 运行当前改动所需的局部检查，并在本工单完成时运行仓库要求的 `pnpm check:changed`。

## 边界

本工单负责 Tasks 呈现和必要的页面接线。工蜂 CLI 契约、项目识别、MR 创建、右栏 Checks 和 Git 传输维持既有职责。现有代码中需要保留的提供商专属分支应由实际数据语义决定，避免单纯追求组件数量一致。
