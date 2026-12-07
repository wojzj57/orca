# 03 · 原生 Tasks 的工蜂 Issue 和 MR

负责人为 Tasks 开发会话。基于 01 的 listGongfengItems 契约开发，运行依赖 01 的 repo selector 及 RPC。

- 主责 `src/shared/work-items/task-providers.ts` 和 Tasks 模型、来源/筛选、`components/task-page/`、`components/settings/tasks/` 的工蜂 provider 行和原生列表；不修改全局 Integrations 或右栏。需要共享来源类型变化时优先在工作项域处理，避免假定 GitHub；给现有消费者保留默认行为。
- 原生提供商选择/筛选，支持选仓、Issue/MR、状态与分页，使用真实数组。区分项目内展示号与全局访问 ID，网页链接按确认的规则构造/验证。私有仓/配对的项目由所属 runtime 读取；多仓文件夹选具体项目，切换时忽略旧回答。无项目、无条目、无权限、CLI 未连接和请求失败可分辨，提供合适重试或全局设置入口。
- 证明本机已注册工蜂仓可选择，至少对照真实 Issue/MR 的空态，另以可复现样本验证分页/显示号逻辑。保留 GitHub/GitLab/Jira/Linear 现有选择；报告直接运行证明和有待根协调者实测的非空 MR。工蜂没有独立侧栏。

仅在当前 gongfeng-cli 工作区本地操作；同一工作树另有开发者，保留他人的改动。阅读 ../design.md、../cnb-baseline.md 及根 AGENTS.md。禁止远端写入、推送、外部发布、创建 Issue/MR、操作 .tmp/gongfeng-acceptance-* 和旧 CNB 树。可以在本机演示自己的新代码；真实平台仅限 light-peak 的只读操作，输出契约及脱敏统计。按责任修改代码，不提交，局部验证后报告真实文件及缺口。公共文件的冲突、契约变化交给 Epic 协调者。
