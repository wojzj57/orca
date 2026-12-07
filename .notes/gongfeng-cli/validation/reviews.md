# 04 工蜂分支 MR 与原生创建验收

## 工作区保存 MR 回执时的宿主与项目归属

对照冻结树 `6436f891`，分别在内存中载入旧版元数据持久化模块、旧版 Checks 创建与回执模块。前者在能力查询期间重新配对，后者在创建期间更改 origin。两个用例重新加载后，项目 B 预选的 `81/!7/808` 均被 A 的 `12/!7/207` 覆盖。三个数字分别为项目 ID、iid、全局 ID。

当前实现将资格中的宿主、runtime ID、登记版本及项目快照传至 `worktree.set`。在保存关联与自动跳转前，会重新核对可观察的仓库登记、checkout 实例和分支。身份失效时，用户仍可从回执显式打开 A 的链接。

运行 `node .notes/gongfeng-cli/validation/checks/exercise-create-review.cjs`。普通 Checks 和 Source Control 各覆盖原有 16 个情形，并各验证一次仅查询资格的未知创建恢复。另在这两个入口及 Folder 子仓的作用域包装上，以简单 set 和事务 set 各运行 7 个元数据情形，共 42 次。

| 用例                                           | 工作区持久化与回读结果                                                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原配对的能力查询被挂起，同 ID 换代，旧探测失败 | 状态读取顺序为版本 1、2。向第二代发出的 `worktree.set` 为 0 次，等待期间和重新载入后都保留 B。自动跳转为 0 次，显式回执指向 A。                     |
| 本地或配对项目在创建期间由 A 改成 B            | 直接修改 origin 以及在同一 upstream 记录中仅修改 `originCanonicalKey` 均为 0 次元数据 IPC/RPC 和 0 次自动跳转。B 的同号 MR 链接及全局 ID 完整保留。 |
| 原宿主、项目和 checkout 都保持有效             | 本地和配对均写入 1 次，回读为 A。配对最后一跳携带创建时的 runtime ID 和配对版本。                                                                   |

回放代码位于 `.notes/gongfeng-cli/validation/checks/receipt-persistence.cjs`。脚本执行实际的 `createUpdateWorktreeMeta`、运行环境能力查询和元数据 RPC 封装，在 preload 截获请求，经过 `WorktreeSet` 参数解析、附件归一化、JSON 往返及主进程关联载入函数检验结果。本次使用内存元数据和受控回执，未向真实宿主或工蜂发起写入。

本轮改动路径如下。定向运行 `paired-gongfeng-review.test.ts`、`worktree-meta-update-application.test.ts` 和 `verify-gongfeng-attachments.test.ts` 共通过 34 项。Web TypeScript、改动文件格式、普通及 type-aware lint 均通过。

| 目录                                                                     | 文件                                                                                               |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `src/renderer/src/components/right-sidebar/hosted-review/creation/`      | `created-review-foreground.ts`、`link-created-gongfeng-review.ts`                                  |
| `src/renderer/src/components/right-sidebar/checks-panel/review-actions/` | `use-checks-panel-create-review.tsx`、`use-checks-panel-created-review.tsx`                        |
| `src/renderer/src/components/right-sidebar/source-control/review/`       | `hosted-review-creation-state.ts`、`use-hosted-review-creation.ts`、`use-hosted-review-created.ts` |
| `src/renderer/src/store/slices/worktrees/metadata/`                      | `worktree-meta-update-options.ts`、`update-worktree-meta.ts`、`worktree-meta-persist.ts`           |

## 配对实例变更后的表单复验

冻结版本 `80bd1136` 可以把第一代配对实例读取的表单提交到同 ID 的第二代实例。修复后，渲染端将读取资格时的仓库宿主、配对登记、连接代次与 runtime ID 随表单保留。创建入口在读取能力和实际发送前都核对原身份；交给宿主的 RPC 保留原 runtime ID 和配对版本。仍挂载的表单收到新实例的资格后，先显示「确认宿主」，确认后才能点击「创建 MR」。

| 本地验证                                                                | 结果                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node .notes/gongfeng-cli/validation/checks/exercise-create-review.cjs` | Source Control 和普通 Checks 各通过原有 14 种创建和回执场景。每个入口另测仅更换配对版本、仅更换 runtime ID。保留项目、分支、SHA 及表单不变，旧表单点击时本地 IPC 和创建 RPC 都为零，收到刷新提示。新资格提交各有一次创建 RPC 指向新的实例。         |
| `pnpm test paired-gongfeng-review.test.ts --maxWorkers=2`               | 同一环境中先后接受的写入为 `runtime-a@17`、`runtime-a@18`、`runtime-b@18`。版本不变时删除再登记，以及等待能力校验期间换代，旧资格均被拒绝。                                                                                                         |
| 用受控 transport 在 happy-dom 中点击真实 React 组件                     | 普通源控、普通 Checks、文件夹子仓各通过一例。点击旧「Create MR」为零写，加载新资格后点击「Confirm host」仍为零写，再点「Create MR」仅向第二代发送一次。文件夹自带的 Checks 汇总是只读入口，子仓创建通过 `SourceControlScopeProvider` 取得所属宿主。 |

表单和发送逻辑分别位于 `src/renderer/src/components/right-sidebar/hosted-review/creation/use-gongfeng-form-confirmation.ts`、`src/renderer/src/store/slices/hosted-review/gongfeng-form-owner.ts`、`hosted-review-creation.ts` 和 `paired-gongfeng-review-creation.ts`。本轮使用本地登记表和可记录调用的传输，未连接真实工蜂，也未构建共享 Electron 产物。

## 后端评审 #1、#2 的复验

资格返回 `gongfengCreateIdentity`。Source Control 与 Checks 的表单将这份快照作为 `expectedGongfeng` 随 `hostedReview.create` 传到仓库宿主。快照包含目标项目 ID 和路径、推送源项目 ID、源分支及远端 SHA。提交前发现身份变化会要求刷新并重新确认。

新工作区关联 `linkedGongfengMR` 包含 `iid`、`projectPath`、`projectId`、`globalId`。手工添加工蜂 MR 链接时，保存前在登记仓所属宿主读取详情。跨项目或全局 ID 不符的显式请求返回 `identity-mismatch`。旧数字关联有唯一匹配且已核实的项目 ID 和全局 ID 时可恢复；缺少这两个 ID，或有多个同号候选时，仅显示编号并提示用原链接重新关联。

| 路径                                                                                                                                   | 隔离复验                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main/source-control/gongfeng-forge-provider.test.ts`                                                                              | A 的资格通过真实 RPC 参数解析。相同本地 checkout 改指向同样可创建的 B，再恢复 A 并改写 push refspec，两次旧表单提交的模拟写次数均为 0。恢复原配置后成功计数 1。正常工作区元数据经过 JSON、WorktreeSet 和关联编辑回读，保留 A 的项目与全局 ID。B 有相同 iid、不同 global id 的开放 MR，普通查询可以读出 B；A 的显式关联与只有 iid 的旧记录均无法读出 B 的标题或链接。 |
| `src/renderer/src/components/sidebar/workspace-card/metadata/verify-gongfeng-attachments.test.ts`                                      | 从用户粘贴的 URL 解析 MR，保存已核实的项目与全局 ID，跨项目回包被拒绝。两个原始项目的同号链接同时存在时，调整列表顺序仍不会为旧记录选择任一项目。                                                                                                                                                                                                                    |
| `src/main/source-control/hosted-review-branch-identity.test.ts`、`src/shared/workspace-attachments/gitlab-work-item-reference.test.ts` | 同一轮复查既有分支身份和 GitLab 引用行为。以上 4 个文件共 25 项通过。                                                                                                                                                                                                                                                                                                |

主要实现入口为 `src/shared/gongfeng/gongfeng-review-binding.ts`、`src/shared/gongfeng/gongfeng-review-binding-schema.ts`、`src/main/source-control/hosted-review-creation.ts`、`src/main/source-control/gongfeng-forge-provider.ts`、`src/main/source-control/gongfeng-review-lookup.ts` 和 `src/shared/workspace-attachments/gongfeng-review-attachment.ts`。原生源控提交与创建后关联分别经 `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-creation.ts` 和 `source-control-created-review-link.ts`，手动选择经 `src/renderer/src/components/sidebar/workspace-card/metadata/verify-gongfeng-attachments.ts`。本轮模拟工蜂传输使用真实 Git 分支配置和本地进程，未触发真实远端写入、提交、推送或全仓门禁。

## 初版验收记录

Windows 本机通过 4 个定向测试文件、24 项测试、Node 和 Web 类型检查、责任范围的 oxlint 及 Git 空白检查。中英文目录均可解析，本工单使用的 6 个翻译键逐一对应。

## 本地复验

在当前工作树的 PowerShell 中运行。夹具自行初始化和清理独立 Git 仓，工蜂进程由内存实现代替。

```powershell
$env:ORCA_BACKGROUND_LAUNCH = '1'
timeout 900 pnpm test src/main/source-control/gongfeng-forge-provider.test.ts src/main/source-control/gongfeng-review-submission.test.ts src/main/source-control/gongfeng-review-identity.test.ts src/main/source-control/hosted-review-branch-identity.test.ts --maxWorkers=2
```

| 场景              | 如何判断                                                                                                                                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 按当前分支读取    | Forge 夹具配置真实 Git 推送映射 `local-topic → published`。再产生一个本地提交，确认两个提交 SHA 不同。原生读取入口仍返回 MR 编号 6 和远端 SHA。没有可关联 MR 时，相同 checkout 的创建资格返回 `needs_push`。                                             |
| 分页与候选身份    | 身份测试在两页中放置同名分支、不同源项目的候选。唯一的正确项目与分支得到匹配。仅有 fork 同名候选、跨页出现重复或下一页读取失败时，结果保持待确认。                                                                                                       |
| 显式关联与 Checks | 目标项目内编号 6 映射到全局 ID 902 后读取详情。模拟源项目拒绝读取分支，关联 MR 仍有原编号、网页链接、全局 ID，并带 `gongfengHeadError: forbidden`，不提供 SHA。隐式查询则返回待确认。以上编号均为夹具数据。                                              |
| 同仓表单          | 资格返回目标项目路径与推送源分支。未登录时返回工蜂认证提示，项目拒绝访问时返回 `forbidden`。提交真实主进程入口会拒绝 draft；标题超过 512 字的请求可更正。允许提交后，夹具只收到一次创建，源为 `published`、目标为 `main`，中文标题和多行正文与表单一致。 |
| 回执与回连        | 成功后从同项目、源分支和目标分支回查，返回网页编号和链接。再次提交得到已有 MR；并发双击和其后重试在模拟超时时共发送一次。发送前的确定性校验失败允许修正后再提交。                                                                                        |

## 真实平台只读核对

在协调者的临时 MR 开放期间，使用 Windows 上已有的工蜂 CLI 会话对 `light-peak` 做了一次只读核对。目标项目和项目路径相符，opened 列表第一页返回 1 条。以列表的全局 ID 读取详情后，项目内编号、源目标项目和源分支与列表一致，详情带更新时间。再用源项目和源分支读取到完整的远端提交 SHA。当前远端状态可能随协调者关闭和清理而改变。

复验顺序为 `project show`、目标项目的 `mr list --state opened --page 1 --per-page 100`、目标项目的 `mr show <global-id>`、源项目的 `branch show <source-branch>`。全程指定 `--base-url https://git.woa.com --json` 及各自的 `--project-id`。查显式编号时使用无状态筛选的项目列表，再以项目内 iid 映射全局 ID。工蜂 CLI 0.5.0 显式传入 `--state all` 会返回空列表。

## 原生界面复验与文件位置

1. 在 Source Control 或文件夹内选中具体子仓，打开右侧创建表单。核对工蜂 MR 文案、同仓项目路径、实际推送源、目标、标题和描述。应仅能选择已推送且符合资格的普通 MR。已有 MR 可以直接打开。
2. 由根协调者使用专用分支完成一次真实提交，在 Checks 中核对返回链接和编号。切换后返回工作区，手动刷新仍应指向同一 MR。04 的本地夹具覆盖提交入口和回读；实际 UI、关闭和清理见协调者的 [现场记录](live-acceptance.md)。
3. Forge 与提交实现位于 `src/main/source-control/gongfeng-forge-provider.ts`、`gongfeng-review-lookup.ts`、`gongfeng-review-identity.ts` 和 `gongfeng-review-submission.ts`。资格与认证位于同目录的 `hosted-review-creation*.ts`。
4. `src/shared/source-control/hosted-review/hosted-review-contracts.ts` 提供 `HostedReviewInfo.gongfeng`，其中 `projectId` 是目标项目，另有 `iid`、`globalId`、`sourceProjectId`、`sourceBranch`。公共字段 `baseRefName` 对应目标分支，`headSha` 对应已校验的远端源提交。已明确关联的 MR 在源头不可读时带 `gongfengHeadError`。
5. 表单位于 `src/renderer/src/components/right-sidebar/hosted-review/creation/CreateHostedReviewComposer.tsx`。成功后经 `source-control/review/source-control-created-review-link.ts` 写入工作区 `linkedGongfengMR`，并从当前项目按 iid 回读。IPC、RPC 和卡片刷新均传入该字段。

查重最多读取 5,000 条不同的 MR，每次最多取 100 条。相邻请求重叠读取已知记录以检测翻页期间的位置漂移。201 条样本在第二页移动时，第三次读取即阻止写入；顺序稳定后返回已有 MR。4,999 条稳定样本共用 58 次只读调用。达到上限仍有下一页或无法证明分页稳定时会阻止创建。

未知完成的防重发记录保存在当前宿主进程内。普通分支刷新和创建资格预检都可以按已证实的 MR 身份完成对账；该 MR 关闭后，同源目标的独立创建可继续。无回执且从未读到匹配 MR 的请求保持待确认。此项及并发加入者共用确定失败结果均经定向状态机验证。本工单未进行已登录 WSL、macOS 或两台物理配对机的现场操作。
