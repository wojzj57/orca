# 04 · 当前分支 MR 与原生同仓创建

负责人为 Hosted Review 开发会话。依赖 01 的后端类型化调用，共同发布给 05 的 MR 身份。可先开发源/目标判定和 Forge 适配。

- 主责 `src/main/source-control/forge-provider*.ts`、新增工蜂 Forge、`hosted-review*.ts` 的路由/创建逻辑；`src/shared/source-control/hosted-review/`、需要的 worktree 关联契约、既有 hostedReview IPC/RPC、右侧创建资格/composer/成功后链接。检查面板显示/刷新归 05。与 01 对齐运行环境/项目绑定，通知 05 工蜂 HostedReviewInfo 的确切字段。
- 精确 host 命中优先于通用 GitLab 推断。查分支先解 Git 实际推送源项目/分支，再按目标仓列表分页，以源项目 ID、分支及目标约束唯一识别；显式编号必须在项目内映射到全局 id，保留 iid、global id、source project、target project、head 与目标分支。源仓 branch show 获取远端 SHA；旧提交、同名跨仓、分页失败或竞争时返回待确认。走原生右栏/文件夹上下文，杜绝 Github 类型回退。
- 仅同仓已推送、非 draft 的创建可用。复用现有资格检查、创建表单、成功关联路由，保留 source/target/title/description。查重至可证明结论，双击/超时/返回畸形先按同仓源目标确认，不自动重发，区分 403、已有 MR 和未知完成。禁止用 commit review 模拟跨仓。UI 不提供 CLI 缺失的动作。
- 04 独占 `src/main/source-control/hosted-review-creation-provider.ts` 与 `src/shared/source-control/hosted-review/hosted-review-creation-providers.ts` 的工蜂能力/认证分支。验证工蜂已登录、未登录及无仓库权限时的创建文案和目标，操作不得调用 gh 登录、GitHub/GitLab 写接口或堆叠/草稿模式。可用真实 CLI 空态和具有可观测调用的隔离运行证明。
- 验收优先覆盖纯身份逻辑和未知完成的关键不变量，实际编排禁止远程创建；现场点击、确认、关闭及清理仅由根协调者最终执行。给出读现有分支、候选身份、同仓表单与回连的验证方法。必要的设置文案用本工单唯一键。

仅在当前 gongfeng-cli 工作区本地操作；同一工作树另有开发者，保留他人的改动。阅读 ../design.md、../cnb-baseline.md 及根 AGENTS.md。禁止远端写入、推送、外部发布、创建 Issue/MR、操作 .tmp/gongfeng-acceptance-* 和旧 CNB 树。可以在本机演示自己的新代码；真实平台仅限 light-peak 的只读操作，输出契约及脱敏统计。按责任修改代码，不提交，局部验证后报告真实文件及缺口。公共文件的冲突、契约变化交给 Epic 协调者。
