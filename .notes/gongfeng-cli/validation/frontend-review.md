# 工蜂桌面前端独立审查

冻结候选有 **3 项 P1、6 项 P2、2 项 P3**。其中两项 P1 会使显式提交的 MR 发往用户没有在表单里确认的地方，另一项会在新身份尚未确认时显示旧 MR 的标题和链接。建议暂缓此候选验收。

**基线与方法。** 2026-12-05 04:21:51 +08:00 冻结，基线 `003379d77493`。本次独立运行 Epic 指纹脚本，复核 171 个路径、SHA-256 `33b00c840b620de31d8dc508426b31396625d8f2030a03c1031ffce5d66fae7d`。下述路径和行号指向 Epic 随后封存的 Git tree `a2ba572a4dbf549f23f70112d53b01454bf9b9df`。本次从 tree 加载 TypeScript，在内存中调用实际的 store、选择器、投影或 provider，以合成仓库、身份和收件记录代替 IPC、Git 或工蜂服务。可用 `git show a2ba572a4dbf549f23f70112d53b01454bf9b9df:<路径>` 对照。实机和渲染证据出自既有验收记录，本次没有发起远端操作。

以下源码引用中，`Checks/` 表示 `src/renderer/src/components/right-sidebar/checks-panel/`，`Folder/` 表示 `src/renderer/src/components/right-sidebar/hosted-review/folder-checks/`，`SC/` 表示 `src/renderer/src/components/right-sidebar/source-control/`，`Store/` 表示 `src/renderer/src/store/slices/hosted-review/`。

## P1

### 1. 普通 Checks 可在配对宿主预检，却在本机创建 MR

普通工作区查询创建资格时传仓库所有者，提交却只传 repoId 和路径。store 在没有所有者时按路径取首个匹配项。两台宿主可合法登记相同 repoId 和路径。若本机登记项在前，当前选中配对端，且本机同名 checkout 也有合格分支和创建权限，输入的标题、正文会送给本机账号所对应的项目。否则用户会收到与所选宿主无关的错误。

证据为 `Checks/refresh/use-checks-panel-git-status-effects.tsx:319`、`Checks/review-actions/use-checks-panel-create-review.tsx:172`、`Store/hosted-review-creation.ts:120`、`Store/hosted-review-cache-state.ts:117`。按上述顺序构造两个同名登记项，实际 store 将资格请求交给配对 RPC，将创建交给本机 IPC。Source Control 的有作用域包装另行传入 owner，可与 `SC/listing/use-store-actions.ts:81` 对照。复验应交换登记顺序，两次创建都只抵达表单所属宿主；该宿主在提交前消失时应停止。

### 2. 同一宿主内，表单确认的项目或远端源分支可以在提交前被替换

表单显示项目和推送映射后的源分支。两个桌面提交入口却只传仓库选择器、本地分支、目标分支及正文。主进程重新读取当前 checkout 的项目和推送映射，内部两次检查可以一致地指向新项目。若表单打开后 origin 从项目 A 改到 B、或推送映射被修改，本地分支名不变，且新目标也符合创建条件，就可能把 MR 或其正文发到错误位置。

证据为 `SC/review/use-hosted-review-creation.ts:154`、`Checks/review-actions/use-checks-panel-create-review.tsx:172`、`src/main/source-control/hosted-review-creation.ts:59`、`src/main/source-control/gongfeng-forge-provider.ts:67`、同文件第 115、123 行。内存探针先取得 A 的资格，保留原表单请求，改用 B 和新的远端源分支，再调用冻结的 createReview。模拟创建端收到 B 与新源分支，并返回成功。复验应以表单确认的项目 ID 和远端源分支为准，任何变化都需要重新确认，旧表单的创建调用次数必须为零。

### 3. 宿主失联或同 ID 重新配对后，Checks 仍可展示旧 MR 的标题和链接

前置条件是先成功读过 MR、工作区仍在界面中，而且宿主、repoId、分支组成的缓存键被沿用。普通 Checks 先渲染缓存中的标题、源/目标分支和可打开的链接，再渲染会检查配对身份的检查区。Folder 行也直接投影旧标题和链接。旧身份可见的项目资料因而能出现在断线页，或新配对尚未证实可读的页面。这里的风险是 MR 元数据；已有组件会清理旧检查条目。

证据为 `Store/hosted-review-cache-identity.ts:29`、`Store/hosted-review.ts:118`、`Store/hosted-review-cache-state.ts:62`（普通缓存有效期 60 秒）、`Checks/review-state/use-checks-panel-context-state.tsx:203`、同文件第 209、240 行、`Checks/presentation/active-content.tsx:122`、第 130、142 行、`Folder/parent-pr-checks-rows.ts:203`、第 215 行、`Folder/FolderWorkspacePrChecksRow.tsx:91`。合成旧缓存送入实际普通选择器和 Folder 投影，前者继续返回原 MR，后者即便 checkout HEAD 已变仍投影旧标题和链接。已有换配对 fixture 位于 `Checks/presentation/gongfeng-checks.fixture.tsx:125`，只挂载检查子树；其身份保护见 `Checks/review-data/gongfeng-review-checks.tsx:36`。复验应在两个完整面板保留同一工作区，切换至断线或新配对，在新的 MR 读取完成前断言旧私有标题、分支和链接全部消失。仅源分支不可读但同一身份仍能读取 MR 时，应保留合法的 MR 信息。

## P2

### 4. 持久关联只存项目内编号，更换 origin 后会打开另一条 MR

`SC/review/source-control-created-review-link.ts:33` 和 `SC/review/use-hosted-review-created.ts:75` 只写入 `linkedGongfengMR`。重新读取时，`src/main/source-control/gongfeng-review-lookup.ts:157`、第 169 行在**当前**项目按该 iid 查找，显式关联分支跳过源分支匹配。用两个均有 `!7`、全局 ID 不同的合成项目，保存 A 的关联，将同一登记项指向 B 后，新读取解析为 B 的 `!7`。用户即使强制刷新也会看到另一条 MR。复验应让关联跨重启保留原目标项目身份，并在不同项目上失效；旧的仅 iid 记录不能在身份未确认时自动改绑。

### 5. 创建响应晚到，会把旧分支的 MR 关联到用户刚切换的新分支

同一 worktree 发出 A 分支的创建后，在回执到达前 checkout 到 B。提交回调已知道面板上下文过期，但关联函数仍按 worktreeId 写入元数据，前台判断也接受相同 worktreeId。证据为 `Checks/review-actions/use-checks-panel-create-review.tsx:190`、`Checks/review-actions/use-checks-panel-created-review.tsx:64`、第 69、71 行，以及 `src/renderer/src/components/right-sidebar/hosted-review/creation/created-review-foreground.ts:8`。调用实际成功回调，传入上下文已变且保留相同 worktreeId，探针记录到 B 被写入 A 的 iid，还触发了前台导航。复验应保留提交结果供用户查看，B 的关联与前台位置应维持原状。

### 6. 本地与远端源分支不同名时，普通 Checks 会拒绝合法目标

本地分支 `topic` 推送到远端 `published`，同仓另有目标分支 `topic`。表单显示 `published → topic` 并允许提交，点击后普通 Checks 却拿目标与本地 `topic` 比较，直接报源目标相同。见 `Checks/presentation/empty-content.tsx:287`、`src/renderer/src/components/right-sidebar/hosted-review/creation/CreateHostedReviewComposer.tsx:156`、`Checks/review-actions/use-checks-panel-create-review.tsx:136`。在冻结的比较函数中前一对分支不同、后一对相同。Source Control 的对应入口在 `SC/review/use-hosted-review-creation.ts:132` 使用资格结果的远端源分支。复验应让两处入口对相同映射给出相同提交结果。

### 7. Folder 的失败检查可见，但摘要仍分到“草稿或无检查”

前置条件是打开的工蜂 MR 已有非空失败或执行中检查，用户展开过该行。子组件取得检查明细后仅更新自身状态；父级对打开的工蜂 MR 固定返回 neutral，继而分到 draftOrNoChecks。用户收起后看不到需要处理的失败，失败计数也可为零。见 `Folder/parent-pr-checks-row-status.ts:65`、第 100 行、`Folder/parent-pr-checks-rows.ts:81`、第 162 行和 `Checks/review-data/gongfeng-review-checks.tsx:108`。把失败样本交给实际分类和行投影，摘要仍归草稿或无检查。复验应以已取得的失败、运行中明细分别检查分组和计数，未读取行可继续显示未知。

### 8. Folder 把成功查到“无 MR”的子仓记为不可用

对有权限、无显式关联、当前分支确实没有 MR 的子仓刷新。读取成功返回空时，`Folder/parent-pr-checks-refresh.ts:142` 仍生成 unavailable；`Folder/parent-pr-checks-row-status.ts:40` 和 `Folder/FolderWorkspacePrChecksRow.tsx:148` 将它作为资料未取得处理。实际限流刷新函数接收稳定成功的空查询后，行状态为 unavailable；用户无法据此区分正常空态和读取失败。复验应同时提交一个成功空结果和一个 forbidden，前者归“无 MR”，后者保留权限提示。

### 9. Tasks 的登录恢复会把用户带到另一个宿主的账号卡片

在全局宿主仍选本机时，于 Tasks 独立选择配对仓库。如果配对端未登录、本机已登录，点击“打开集成”只打开工蜂设置项，没有传递失败项目的宿主。卡片首次挂载按全局设置选本机，因而显示本机已连接，用户还要自行辨识并切换宿主。证据为 `src/renderer/src/components/task-page/gongfeng/GongfengTasks.tsx:46`、第 200 行、`src/renderer/src/components/integrations/source-control/gongfeng-account-scope.ts:19`、第 23 行。静态追踪可由上述本机／配对组合复验，打开后第一次账号探测应直接发给出错的配对端，同时维持唯一账号入口。

## P3

### 10. 同一工蜂 MR 在不同原生入口使用两种编号前缀

`SC/review/hosted-review-header-chrome.tsx:51` 固定拼接 `MR #n`，`Checks/review-actions/use-checks-panel-create-review.tsx:214` 的重复提示也使用井号。普通 Checks 的 `Checks/presentation/review-header.tsx:75` 与 Tasks 的 `src/renderer/src/components/task-page/gongfeng/GongfengTaskResults.tsx:98` 使用 `!n`。这会使复制可见编号或按工蜂惯例辨认 Issue/MR 的用户误判。复验应以同一合成 iid 经过这四处显示，MR 均以叹号标识。

### 11. 中文 Checks 直接显示英文状态枚举

`Checks/presentation/review-header.tsx:84` 输出原始 `review.state`，`Checks/presentation/gongfeng-checks-list.tsx:134` 输出原始 `check.status`。中文界面在有 MR 或检查时会混入英文状态。直接在中文 fixture 中查看打开、失败或进行中样本即可复验；应翻译状态标签并保留来源提供的检查名称与说明。

## 覆盖面和实机缺口

| 范围               | 已核实的行为和证据边界                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 设置与 Tasks       | 原生 Integrations → Review providers 是唯一工蜂账号管理入口，无项目也能复查；Tasks 通过项目读取和跳转设置提供恢复。普通 SSH 不会回落到本机账号探测。Tasks 的读取键覆盖项目和分页，淘汰已失效请求，异常映射为固定错误类型。见 `src/renderer/src/components/task-page/gongfeng/use-gongfeng-task-read.ts:26`、第 50、61 行和 `src/renderer/src/runtime/repository-gongfeng/gongfeng-client.ts:49`、第 53、65 行。                                                                                 |
| 可见操作与创建资格 | Tasks 设置分别记录来源可见性和按项目读取的连接结果（`src/renderer/src/components/settings/tasks/use-task-source-provider-readiness.ts:84`）。普通 Checks 对工蜂仅在查询无错误且 canCreate 时挂载表单，并排除通用推送、同步和 AI 生成入口（`Checks/presentation/empty-content.tsx:169`、第 249、274、307 行）。第 1、2、6 项分别破坏已显示表单的宿主、目标或可提交语义。                                                                                                                         |
| 只读 Checks 与日志 | 已识别工蜂的普通面板在 `Checks/presentation/active-content.tsx:118` 进入专用只读分支；通用写操作在 `src/renderer/src/components/right-sidebar/hosted-review/provider-actions/HostedReviewActions.tsx:55` 排除工蜂。已有普通和 Folder 渲染轨迹中，查看、展开或刷新没有触发 merge、close、reopen 或 GitHub 登录。合成 HTTPS 详情可打开，包含 userinfo 或文件协议的链接被过滤，无链接时保留检查说明并明确缺少日志。真实非空日志尚无样本。                                                          |
| 既有 provider      | 冻结函数探针对 GitHub、GitLab、Bitbucket、Azure DevOps、Gitea 的创建回执得到原有五种关联字段；独立 GitHub/GitLab 正样本仍被右栏选中。既有 Tasks 来源顺序与默认来源可保留。此处覆盖字段、选择器和读取分流，其他 provider 的真实登录、写操作及每种面板交互没有在本次重跑。                                                                                                                                                                                                                        |
| 已有真实验证       | [现场记录](live-acceptance.md) 和 [账号验证](integrations/report.md) 覆盖 Windows 工蜂 CLI 0.5.0、1365 × 900 隐藏窗口、无项目账号页、Ubuntu 来宾 CLI 缺失、light-peak 的真实 Tasks 空态、测试 MR 的 iid、分支发现、显式关联、源分支 SHA 和真实零条 Checks。现场记录还覆盖同机回环的真实配对 RPC，客户端与空配置的服务端呈现不同登录态。测试 MR 创建、关闭和临时分支清理属于根协调者现场记录。                                                                                                   |
| 受控界面与空白     | [Tasks 记录](tasks.md) 的完整 TaskPage 使用 1280 × 800 无头 Edge 和模拟 RPC，覆盖 25＋1 分页、切项目、过期响应与权限／网络错误。[MR 记录](reviews.md) 的推送映射和创建参数来自真实本地 Git 与模拟工蜂进程。[Checks 记录](checks.md) 及 [调用轨迹](checks/controlled-trace.json) 使用隐藏 Electron，窗口 1365 × 900、内容 1365 × 862，覆盖四条非空样本、详情和缺失日志。独立物理配对机、已登录的 WSL/Linux/macOS、真实非空检查与日志、异宿主同路径及切项目／分支竞态、移动真机均缺本次实机证据。 |

## 指纹漂移

Epic 的首次排版变更涉及 `src/renderer/src/components/right-sidebar/checks-panel/review-actions/use-checks-panel-composer-state.tsx`、`src/renderer/src/components/right-sidebar/checks-panel/review-state/use-checks-panel-review-state.tsx` 及 `src/renderer/src/i18n/locales/zh-Hant.json`。本次实测中间指纹为 171 路径、`82846ffe2c2ce51d98ec3734552c6867bb0c8df314e6b31b7a2f61fd8aedab44`。Epic 反馈三处的编译输出或解析 JSON 内容等价。

2026-12-05 04:34:46 +08:00 再次实测工作树为 176 路径、`b9380cc841918ed77c920dc562012d0b0eca1a05d432f37b2176e01b756bb95f`。以封存 tree 比对工作树文件内容并忽略 CRLF 差异，以下文件当时另有变动。本报告评定的是上述封存源码，后续门禁修订仍需按新指纹复验。

- `config/react-compiler-bailout-baseline.txt`
- `mobile/src/i18n/locales/en.json`
- `mobile/src/i18n/locales/zh.json`
- `mobile/src/source-control/review/creation/mobile-create-pr-action.ts`
- `src/main/gongfeng/gongfeng-response.test.ts`
- `src/main/gongfeng/gongfeng-response.ts`
- `src/main/ipc/source-control/hosted-review.ts`
- `src/main/runtime/rpc/methods/source-control/reviews/hosted-review.ts`
- `src/renderer/src/components/integrations/source-control/gongfeng-connection.ts`
- `src/renderer/src/components/integrations/source-control/gongfeng-integration-card.fixture.tsx`
- `src/renderer/src/components/integrations/source-control/gongfeng-integration-card.tsx`
- `src/renderer/src/components/integrations/source-control/gongfeng-integration-status.ts`
- `src/renderer/src/components/integrations/source-control/gongfeng-login-command.tsx`
- `src/renderer/src/components/right-sidebar/checks-panel/presentation/gongfeng-checks-list.tsx`
- `src/renderer/src/components/right-sidebar/checks-panel/presentation/gongfeng-checks.fixture.tsx`
- `src/renderer/src/components/right-sidebar/checks-panel/review-data/gongfeng-review-checks.tsx`
- `src/renderer/src/components/right-sidebar/checks-panel/review-data/gongfeng-review-error.ts`
- `src/renderer/src/components/settings/integrations/integrations-search.ts`
- `src/renderer/src/components/task-page/gongfeng/GongfengTaskResults.tsx`
- `src/renderer/src/components/task-page/gongfeng/use-gongfeng-task-read.ts`
- `src/renderer/src/i18n/en-runtime-required.json`
- `src/renderer/src/i18n/locales/en.json`
- `src/renderer/src/i18n/locales/zh.json`
- `src/renderer/src/runtime/repository-gongfeng/gongfeng-client.ts`
- `src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts`
- `src/shared/git/remotes/public-forge-host.ts`
- `src/shared/gongfeng/gongfeng-contracts.ts`
- `src/shared/source-control/hosted-review/hosted-review-creation-providers.ts`
