# 09 · 原生 MR 摘要与 Checks

工蜂 MR 在右侧原生评审栏应与 GitHub、GitLab 和 CNB 使用一致的摘要、刷新及检查列表结构。工蜂读取依然以项目、MR 和源提交身份校验为准。原生评审开发会话负责本工单，并复验已有的同仓 MR 创建流程。 [前置工单 08 Tasks 入口](08-native-tasks.md)

## 当前依据

- [ForgeProvider 注册表](../../../src/main/source-control/forge-provider.ts)已经包含工蜂和 CNB。[评审读取入口](../../../src/main/source-control/hosted-review.ts)根据仓库识别提供商。[原生创建入口](../../../src/main/source-control/hosted-review-creation.ts)调用对应 ForgeProvider。
- [右栏内容](../../../src/renderer/src/components/right-sidebar/checks-panel/presentation/active-content.tsx)为工蜂单设摘要和 Checks 分支，CNB、GitHub 和 GitLab 使用该组件中的通用摘要路径。[工蜂 Checks 请求](../../../src/renderer/src/components/right-sidebar/checks-panel/review-data/gongfeng-review-checks.tsx)另设身份与提交校验，[检查列表](../../../src/renderer/src/components/right-sidebar/checks-panel/presentation/gongfeng-checks-list.tsx)负责状态和安全外链。
- [工蜂创建适配器](../../../src/main/source-control/gongfeng-forge-provider.ts)仅接受已推送的同仓、非草稿 MR，提交前重核项目、分支和提交，并处理未知完成的回执。CNB 当前的[评审适配器](../../../src/main/source-control/cnb-forge-provider.ts)未启用创建。这些能力差异保留在各提供商的适配器内。
- [集成验收](../validation/issue-06.md)包含原生右栏、文件夹子仓、创建与回连的本地证据，也明确记录真实非空检查及独立物理远端尚无现场数据。

## 交付范围

- 将工蜂 MR 标题、编号、源与目标分支、刷新和检查状态纳入已有右栏呈现结构。复用已有原生操作、状态图标和检查行组件，工蜂数据读取与状态映射留在专属适配器。
- 保留按所选仓库及远端源提交读取 Checks 的身份保护。切换工作区、仓库、分支、源提交、配对主机或账户范围后，不得展示旧 MR 的检查。
- `[]` 表示该提交暂无检查。无权限、缺失源分支或提交、断连及读取失败分别给出准确状态。只显示 CLI 实际返回且通过既有外链校验的详情入口。
- 核实 Source Control、Checks 和文件夹子仓的现有 MR 查看、创建资格、创建确认及成功关联。创建仍沿用 ForgeProvider 与既有防重复、未知完成和身份回执保护。

## 验收

1. 在原生右栏与文件夹子仓看到同一个工蜂 MR 的正确项目、展示编号、标题、源目标分支与检查状态。人工刷新更新当前 MR，旧请求的迟到响应不会覆盖新选择。
2. 空结果显示「暂无检查」。对可复现的非空、失败、有安全详情链接和无链接样本，逐项核对状态、说明及打开动作。共用详情链接的检查在刷新重排后保留各自说明，待执行与运行中的标签可以区分，文件夹子仓摘要与展开列表相符。真实非空检查缺少现场样本时在交付记录中明确标注。
3. 从 Source Control 和 Checks 进入现有同仓 MR 创建表单。用夹具验证提交、回执和未知结果下的防重复行为。已登录、未登录、项目无权限、未推送、同分支、草稿和项目或提交变化时，资格与提示均符合当前能力。
4. 在配对重连、WSL 和多仓文件夹切换时，MR 关联及 Checks 不跨项目或用户范围显示。GitHub、GitLab 与 CNB 评审栏的读取、刷新和可用操作保持正常。
5. 对可复现入口运行开发版验证与局部检查，并在完成时运行仓库要求的 `pnpm check:changed`。

## 边界

本工单优化评审与 Checks 的现有呈现及其接线。继续使用当前 CLI 能力和 Git HTTPS/SSH 传输，保留已有创建保护及平台专属的身份归一化。
