# Epic · Orca 原生工蜂 CLI

当前工作区为 `D:/Arca/orca/worktrees/orca/gongfeng-cli`，本地分支为 `wojzj57/gongfeng-cli`。产品范围与接口见[工蜂设计](design.md)、[历史与实测依据](cnb-baseline.md)和[运行时契约](runtime-contract.md)。

## 实现与验收记录

| 用户入口                                                 | 证据                                                                                   |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 全局连接、Windows 与 Ubuntu 切换                         | [集成卡验收](validation/integrations/report.md)、[执行环境](validation/environment.md) |
| Tasks 的项目、Issue/MR、状态和翻页                       | [Tasks 验收](validation/tasks.md)                                                      |
| 原生右栏、创建与回连、按源提交读取 Checks                | [创建与回连](validation/reviews.md)、[Checks 与日志入口](validation/checks.md)         |
| 真实创建、查看、关闭 MR 与清理临时分支；独立进程实际配对 | [真实仓库验收及截图](validation/live-acceptance.md)                                    |
| 冻结候选的独立审查和修复验收                             | [06 验收工单](issues/06-acceptance.md)、[集成验收记录](validation/issue-06.md)         |

## 工单和所有权

| 本地工单                                      | 产出 / 依赖                                    | 主责                                |
| --------------------------------------------- | ---------------------------------------------- | ----------------------------------- |
| [01 CLI 和所有者路由](issues/01-runtime.md)   | 运行时、平台注册、共享接口。可立即开始。       | Runtime 开发会话                    |
| [02 全局集成卡片](issues/02-integrations.md)  | 按 01 的接口并行，联调依赖 01。                | Integrations 开发会话               |
| [03 Tasks](issues/03-tasks.md)                | 按 01 的接口并行，联调依赖 01。                | Tasks 开发会话                      |
| [04 当前分支 MR 与创建](issues/04-reviews.md) | 按 01 的接口并行，联调依赖 01。                | Hosted Review 开发会话              |
| [05 Checks 与可用日志](issues/05-checks.md)   | 使用 01 的读取和 04 的身份，原生右栏及文件夹。 | Checks 开发会话                     |
| [06 独立复核与验收](issues/06-acceptance.md)  | 01–05 完成并冻结候选后开始。                   | 独立评审会话、Epic 集成者、根协调者 |

### 交付标准

1. 隐藏桌面 1365 × 900 演示全局连接、两类 Tasks、当前分支 MR、按 head 的 Checks、可用详情/日志入口、同仓创建入口。证明 CLI/项目选择属于所示执行环境，并记录配对/WSL/macOS 实测范围。
2. light-peak 只读基线证明已连接和真实空态。仅由根协调者操作专用分支及测试 MR，回验目标/源、id 与 iid、创建未知状态/重复防护、检查归属，最终关闭 MR、清理临时分支。实库没有非空日志时记录环境限制；受控样本仅证明解析/展示。
3. 检查普通 Git HTTPS/SSH、其他 provider 和文件夹工作区的原路径。界面不摄取或显示 token，CLI 有界运行，错误不流出原始数据。配对断连和目标切换时清理旧私有内容。
4. 独立评审/修复后，Epic 负责仓库门禁。所有会话在当前工作区内协作，不更改旧 CNB 树、协调者的验收 clone 或远端 Orca。代码与工单仅保存在本地；每个实现者报告文件、运行证明和缺口。

开发会话只运行与自身修改相关的验证，不并发运行 check:changed；集成者统一本地化目录冲突、兼容契约和全量变更门禁。参考 `AGENTS.md` 的 timeout 900 前台执行与后台窗口策略。

## 集成对齐工单

这三个本地工单在 `D:/Arca/orca/worktrees/orca/gongfeng-cnb-integration` 的 `integration/gongfeng-cnb` 分支按顺序交给独立开发会话。统一工蜂、CNB、GitHub 和 GitLab 的设置及原生界面模式，保留各提供商的 CLI、身份和数据契约。

| 顺序 | 工单                                                                   | 开始条件           |
| ---- | ---------------------------------------------------------------------- | ------------------ |
| 1    | [07 工蜂集成设置与账户范围](issues/07-integration-account-scope.md)    | 用户已确认，可开始 |
| 2    | [08 工蜂 Tasks 接入通用页面](issues/08-native-tasks.md)                | 07 通过验收并交接  |
| 3    | [09 工蜂 MR 和 Checks 复用原生展示](issues/09-native-review-checks.md) | 08 通过验收并交接  |
