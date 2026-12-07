# 工蜂 CLI 与 Forge MR 后端独立审查

审查冻结候选发现 3 项 P1、8 项 P2 和 1 项 P3。优先处理创建时绑定用户所见的项目、持久化显式 MR 身份，以及服务端限制手机创建。light-peak 的已关闭 MR 证实，省略 `--state` 可以读到该记录，显式传 `--state all` 会漏掉它。冻结源码已正确处理这项 CLI 差异。

## P1

### 1. 表单显示的项目和推送源没有绑定到创建请求

表单展示 `gongfengProjectPath` 和已解析的推送分支。点击时只传 Orca 的 repoId、本地分支、base 和表单内容，RPC 契约没有预期的工蜂项目 ID 或推送源。后端在点击后从当前配置重新解析 origin、推送源和 SHA，后续复查比对的也是这次新解析的值。见 `src/renderer/src/components/right-sidebar/hosted-review/creation/CreateHostedReviewComposer.tsx:269`、`src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-creation.ts:154`、`src/shared/source-control/hosted-review/hosted-review-contracts.ts:122`、`src/main/source-control/gongfeng-forge-provider.ts:67` 和 `:104`。

当用户在 A 项目的表单中填写内容，而相同 checkout 的 origin 在表单展示后、主进程预检前切到 B，只要 B 的源分支与本地提交一致、目标存在、用户可创建且没有相同 MR，标题与描述就可能提交到 B。同项目中调整推送 refspec 也会改变实际源分支。可在内存 Forge 夹具的资格检查与创建之间切换两个合成项目，并仅计数写回调。合格结果应要求用户重新确认目标，回调次数为零。

### 2. 重新打开显式关联时，另一个工蜂项目的同号 MR 会接管关联

创建成功后只将 `linkedGongfengMR: number` 写入工作区。回读有显式编号时跳过推送源判定，使用**当前** origin 的项目 ID 和这个 iid 找详情。新项目的列表与详情即使互相吻合，也无法证明它是最初选中的 MR。见 `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-created.ts:75`、`src/renderer/src/components/right-sidebar/source-control/review/source-control-created-review-link.ts:33`、`src/shared/worktree/meta-types.ts:59`、`src/main/source-control/gongfeng-review-lookup.ts:156` 和 `:169`。

保留同一个工作区、分支和登记 ID，仅将 origin 从 A 改为 B；如果 A、B 各有一个相同 iid 的 MR，刷新后可能展示 B 的标题、链接和 Checks。可用两个项目、相同 iid、不同 global id 的合成记录验证。验收应让已保存的链接保持原项目归属；缺少原始身份的旧关联在无法证明归属时应要求重新关联。

### 3. “手机只读”仅在新版手机界面执行，宿主仍接受手机的工蜂创建请求

四个新增 `gongfeng.*` RPC 都未列入手机许可表，但实际创建走已有 `hostedReview.create`，它在手机许可表中。服务端 handler 只检查全平台 provider 支持表，该表已包含工蜂，且 handler 未检查传输层提供的 `clientKind`。见 `src/main/runtime/rpc/server/runtime-rpc-mobile-method-routing.ts:219`、`src/main/runtime/rpc/callers/rpc-caller-scope.ts:30`、`src/main/runtime/rpc/methods/source-control/reviews/hosted-review.ts:66`、`src/shared/source-control/hosted-review/hosted-review-creation-providers.ts:23`。现版手机按钮的守卫位于 `mobile/src/source-control/review/creation/mobile-create-pr-action.ts:108`。

仅有已配对且能使用该工作区 RPC 的手机才涉及此问题。正常新版按钮会阻止操作，但宿主无法保证此类客户端的工蜂写入范围。应以受控分派器与空写回调验证手机身份得到不可用且零写，桌面仍可创建，其他既有手机 provider 保留现有能力。本次仅静态核对，未发送手机创建请求。

## P2

### 4. Windows 确定未启动创建进程，也会锁住该分支对

正文校验允许 32,768 个字符，随后将全文放进命令行。Windows 上用无联网行为的 Node 空程序和这一长度的合成参数做本地探针，启动结果为 `ENAMETOOLONG`，PID 为 0。`runProcess` 会拒绝启动错误，工蜂执行层却将其统一转换为 `unavailable`；此调用又在 `GongfengBeforeCreateError` 的捕获范围之外。另一个同类路径是 `cli.json` 在 `runner.run` 之前检查总期限。见 `src/main/gongfeng/gongfeng-client.ts:260`、`:272`、`:276`，`src/main/gongfeng/gongfeng-execution.ts:39`、`:168`，`src/packages/process-host/src/run-process.ts:35` 和 `src/main/source-control/gongfeng-review-submission.ts:79`。

此时平台没有收到创建，用户缩短正文再试仍得到 `unknown_completion`。内存运行真实提交状态机，同一键两次调用均为未知，提交回调只进一次。并发还有一个独立的提示问题：同一键加入者即使等到首个请求已明确因字段校验失败，也会在查空后报告未知；合成并发结果依次为 `validation`、`unknown_completion`，见 `gongfeng-review-submission.ts:105`。验收应分别检查启动前拒绝、已启动但回执丢失和加入者；只有可能送达的请求需要保留待确认状态。

### 5. 已被用户回查确认的超时 MR，仍能永久占住当前进程内的创建资格

`awaitingConfirmation` 只在 `submitOnce` 的两条查中分支清除。普通刷新没有访问该集合。再次从表单提交时，外层 `prepareHostedReviewBase` 只要找到现有 MR 就提前返回，仍然到不了清除逻辑。确认回调只查 `opened`，集合也没有保留回执标识。见 `src/main/source-control/gongfeng-review-submission.ts:14`、`:68`、`:89`，`src/main/source-control/hosted-review-creation.ts:93`、`:111`，`src/main/source-control/hosted-review-creation-blocking.ts:97` 和 `src/main/source-control/gongfeng-review-lookup.ts:95`。

可用状态序列验证：提交响应丢失、立即回查为空、稍后普通刷新找到该 MR、该 MR 正常关闭、同一源目标再次合法创建。最后一步仍会得到未知，并且运行时重启又会丢掉所有待确认记录。验收应能用同项目的精确身份完成只读对账，保留超时防重发，同时让随后合法的独立操作能继续。重启后发生重复写入没有实库证据。

### 6. 翻页查重只重读第一页，可能把仍存在的 MR 判为不存在

`src/main/source-control/gongfeng-review-identity.ts:19` 和 `:53` 逐页扫描，最后只重读第一页。内存运行真实 `findGongfengReview`，准备 201 条打开记录，每页 100 条，匹配项在第 201 位。读完第二页后模拟其中一条无关 MR 关闭，匹配项前移到已读的第二页末。读取页序为 `1, 2, 3, 1`，无重复 ID、第一页未变，最终返回 `null`，而匹配项一直存在。

右栏因此会误报无关联。如果其他用户在资格预检后建立了同源同目标 MR，且最终提交查重时发生上述翻页移动，`src/main/source-control/gongfeng-review-submission.ts:68` 也会放行创建尝试；服务器是否最终允许重复没有实测。验收应在这一合成变化下返回已有项或“无法确认”，创建回调保持零次。

### 7. 混合远端会让正常的 GitHub/GitLab 结果被当作工蜂身份错误

仓库目录身份优先选择 `upstream`，Forge 的工蜂检测读取 `origin`。renderer 看到目录远端来自工蜂便将任何非工蜂的成功回复改为 `identity-mismatch`，即使回复来自拥有 checkout 的宿主。旧配对宿主还会在正常 provider 查询之前被工蜂能力检查拦下。见 `src/shared/git/remotes/git-remote-identity.ts:109`、`src/main/source-control/gongfeng-forge-provider.ts:26`、`src/renderer/src/store/slices/hosted-review/hosted-review.ts:100`、`:145`、`:173` 和 `src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts:68`。

当前目录解析器实跑合成 `origin=GitHub, upstream=工蜂` 得到 `remoteName=upstream` 且命中工蜂。用非工蜂 origin 且已有合法 GitHub/GitLab 评审的夹具回放，宿主返回的原 provider 评审应继续显示。也应覆盖配对旧宿主以及交换两个远端后的路径，将目录提示与已验证 origin 分开。

### 8. 配对桌面丢失写入响应后，只呈现传输错误，没有进入创建结果待确认流程

配对创建以 60 秒期限直接等待普通 RPC。宿主可以已经成功提交，但连接在响应返回前断开；这一层没有按发送阶段处理异常，表单捕获后直接显示异常文本。只有收到宿主结构化的 `creation_unconfirmed` 时才有专用恢复提示。见 `src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts:51`、`:134`，`src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-creation.ts:245` 及 `src/renderer/src/components/right-sidebar/hosted-review/provider-actions/hosted-review-create-failure-copy.ts:217`、`:293`。

在隔离传输夹具中分别模拟发送前能力拒绝、宿主成功后丢回复。后一种情况应提示到原宿主只读确认，用同一 MR 身份恢复关联，且不自动重发。当前界面不会自动发第二次，本项涉及用户看见的结论与恢复入口。

### 9. Windows Git 承载的 WSL 项目会被后台 MR 读取唤醒

项目选择 WSL 用户但委托给 Windows Git、路径位于 Windows 驱动器时，`getLocalProjectReviewExecOptions` 在 `gongfengScope.distro` 保留 CLI 所属发行版，`wslDistro` 为空。IPC 后台防唤醒守卫只看路径与 `wslDistro`，通过后工蜂 runner 仍会启动该来宾来探测 CLI。见 `src/main/workspaces/execution-host/project-runtime-git-options.ts:46`、`:91`，`src/main/ipc/source-control/hosted-review.ts:143`、`:163`、`:194`，`src/main/wsl/filesystem/wsl-unc-access-gate.ts:55` 和 `src/main/gongfeng/gongfeng-execution.ts:122`。

前置条件为工蜂 origin、登记的上述运行环境、已停止的发行版，并发生卡片轮询或 Source Control 挂载。现有 Ubuntu 缺 CLI 的演示没有覆盖停止状态。可在受控发行版状态中断言后台读取零次启动、用户显式刷新才允许唤醒。

### 10. 全局连接检查可能执行登记 checkout 内的 CLI

仓库调用向 `nativeExecutable` 提供一个排除的 checkout，`getGongfengStatus` 打开 CLI 时则没有传 repoPath。此时 native 只按绝对 PATH 条目、文件类型和可执行权限选择程序，WSL 的 checkout 排除也仅在有 repoPath 时运行。固定 cwd 可以隔离当前目录中的 `.gongfeng.json`，无法阻止从绝对 PATH 选中 checkout 内的程序。见 `src/main/gongfeng/gongfeng-client.ts:36`、`:41`，`src/main/gongfeng/gongfeng-execution.ts:54`、`:72`、`:133`、`:151`。

这需要 Orca 进程或来宾登录环境的 PATH 已包含某个 checkout 的目录，且该处同名可执行文件先于实际安装。打开全局连接检查时即会以该用户运行所选程序。本次未运行仓库提供的可执行文件。可在仅记录选择结果的发现层夹具中验证全局、主仓和关联 worktree 均排除登记 checkout 中的候选。

### 11. 工蜂地址未通过专用解析时，通用 GitLab 仍可能接管

工蜂 Forge 对不支持的传输形式或不符合地址约束的 origin 返回 `null`；注册器继续尝试 GitLab。GitLab 的主机归属表没有 `git.woa.com`，其解析器接受已登记的自建 GitLab 主机。若用户另有 glab 对此主机的配置，GitLab 可选中该项目。见 `src/shared/gongfeng/gongfeng-remote.ts:18`、`src/main/source-control/forge-provider-detection.ts:20`、`src/main/source-control/forge-provider.ts:306`、`src/main/gitlab/projects/project-ref-parser.ts:57`、`:76` 和 `src/main/gitlab/projects/gitlab-project-ref-resolution.ts:151`。

例如使用合法 Git 传输 `git+ssh` 的工蜂 checkout，或使用设计明确要求拒绝的 userinfo 密码形式，用户可能看到 glab 的操作和权限路径，尽管工蜂集成要求由工蜂 CLI 执行。可用合成地址和已知主机列表仅检查 provider 选择；工蜂所属站点或应识别为工蜂，或应明确不可用。独立的普通 GitLab 主机应照常选择 GitLab。

## P3

### 12. 本机创建会将可识别私有项目的 MR URL 额外写入统计文件

桌面 IPC 对所有成功创建调用 `stats.record` 并带完整 MR URL。统计收集器用原 URL 去重后写入用户目录 `orca-stats.json`，配对运行时则已专门排除工蜂。见 `src/main/ipc/source-control/hosted-review.ts:230`、`src/main/stats/collector.ts:16`、`:66`、`:155` 和 `src/main/runtime/integrations/reviews/runtime-hosted-review-commands.ts:267`。

本机成功创建私有项目 MR 后，统计数据额外留下项目命名空间和 iid。证据限于本机持久化，未发现由此上传令牌或 CLI 原始响应。可用合成 URL 和内存统计收集器验证本机与配对执行均只产生设计所需的计数。

## 已核实的路径与现场边界

| 范围                   | 证据与结论                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 真实工蜂只读           | 本轮从中立目录读取 light-peak 第一页。省略状态 1 条、`all` 0 条、`closed` 1 条、`opened` 0 条。使用列表给出的 global id 读取详情，id、iid、源/目标项目及源分支与列表相同。全程只报告计数与比对布尔值。旧有开放时的对照和协调者关闭/清理记录见 `validation/live-acceptance.md`。`src/main/gongfeng/gongfeng-client.ts:104` 的状态参数同时供 Tasks 与 Forge 使用。                                                                                                                                                                                                                            |
| 01 主机和权限          | `gongfeng.status` 使用 `accounts-admin`，项目、列表和 Checks 使用 `workspace`；四个方法仅提供类型化业务参数。服务端先定位登记仓，拒绝文件夹根和非本宿主仓。文件夹行传具体子仓及其宿主。专用 renderer 对配对端验证能力、runtime ID、配对版本，缺能力或中途重配对返回分类。纯 SSH 专用读取返回不可用。依据为 `src/main/runtime/rpc/methods/source-control/gongfeng/gongfeng.ts:21`、`src/renderer/src/runtime/repository-gongfeng/gongfeng-client.ts:36`、`:91` 和 `src/renderer/src/components/right-sidebar/hosted-review/folder-checks/parent-pr-checks-refresh.ts:136`。                  |
| 01 进程、输出与 Checks | 原生选择绝对可执行路径，Windows 明确用 `.exe`，WSL 登记发行版后确定来宾用户与 ELF，业务请求走 argv、固定站点和中立 cwd。子进程超时 12 秒、每输出流限 1 MiB，专用 RPC 规范化回复另限 768 KiB。Checks 验证目标项目、global id、iid、源项目及分支，从源分支取完整 SHA 后查询该 SHA，对有冲突的返回值拒绝；右栏再次比对响应 SHA。见 `src/main/gongfeng/gongfeng-execution.ts:33`、`:104`、`:167`，`src/main/gongfeng/gongfeng-error.ts:14`，`src/main/gongfeng/gongfeng-client.ts:192` 和 `src/renderer/src/components/right-sidebar/checks-panel/review-data/gongfeng-review-checks.tsx:121`。 |
| 04 正常创建            | 精确工蜂 origin 优先于 GitLab；查重验证源项目/分支和目标分支，按全局 ID 取详情，网页使用 iid。创建要求同仓、源已推送、源目标不同且非 draft。已知字段错误、401/403、重复、未知完成有不同结果；已发送但未确认时当前宿主不自动重发。`gongfeng-forge-provider.test.ts:97` 的现有夹具覆盖映射分支、中文多行字段及重复提交，`gongfeng-review-submission.test.ts:5` 覆盖同进程未确认请求；本轮未重跑会在系统临时目录建仓的夹具。                                                                                                                                                                   |
| 普通 provider 与 Git   | 单一普通 GitHub/GitLab origin 不命中专用解析器，继续原 provider 分支。检查了既有 provider 的资格、读取和创建分派；本次未连接真实 GitHub/GitLab，也没有运行 clone、fetch、push。混合远端的回归见第 7 项。                                                                                                                                                                                                                                                                                                                                                                                    |
| 实机空白               | 已登录的 WSL、两台独立配对机、原生 macOS/Linux、停止的 WSL 自动刷新、真实分页竞争、跨账号/跨项目切换、真实非空 Checks/日志及配对写后断线均未实测。既有证据仅覆盖 Windows 登录和 Ubuntu 缺 CLI、受控配对兼容。真实创建、关闭、清理由根协调者完成，本轮未产生远端写入、构建或仓库门禁结果。                                                                                                                                                                                                                                                                                                   |

## 冻结版本与漂移

审查开始实测 HEAD `003379d77493`，171 路径指纹 `33b00c840b620de31d8dc508426b31396625d8f2030a03c1031ffce5d66fae7d`，与 04:21:51 +08:00 冻结值一致。随后复测仍为 171 路径，指纹 `82846ffe2c2ce51d98ec3734552c6867bb0c8df314e6b31b7a2f61fd8aedab44`。Epic 报告下列三文件仅有排版变化，并比对了编译输出与解析 JSON 的摘要；本轮独立验证了指纹和文件名单。报告源码位置以 Epic 提供的冻结 Git tree `a2ba572a4dbf549f23f70112d53b01454bf9b9df` 为准，可用 `git show <tree>:<路径>` 核对。

- `src/renderer/src/components/right-sidebar/checks-panel/review-actions/use-checks-panel-composer-state.tsx`
- `src/renderer/src/components/right-sidebar/checks-panel/review-state/use-checks-panel-review-state.tsx`
- `src/renderer/src/i18n/locales/zh-Hant.json`

后续并行门禁修订属于下一候选。下列附表记录一次独立采样与上述 tree 的文件内容差异，采用 Git blob 比对以包含未跟踪源码。此审查未将修订中的工作树认定为已复验。

2026-12-05 04:31:04 +08:00 采样时，当前工作树有 175 个候选路径，指纹 `004999f0482e1f6a9455835d836c0896712737c260425a93d1162b702e22ca0d`。与冻结 tree 内容不同的 23 个文件为：

- `config/react-compiler-bailout-baseline.txt`
- `mobile/src/i18n/locales/en.json`
- `mobile/src/i18n/locales/zh.json`
- `src/main/gongfeng/gongfeng-response.test.ts`
- `src/main/gongfeng/gongfeng-response.ts`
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
- `src/shared/gongfeng/gongfeng-contracts.ts`
