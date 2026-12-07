# 工蜂前端独立复验

**结论：建议暂缓验收。** 2026-12-05 04:55:51 +08:00 冻结的 Git tree 为 `80bd11361f281dcbfb98b231decdf079f37661a0`，base 为 `003379d77493`。原报告的 11 项已逐项复验。仍有两项 P1，分别涉及旧表单向新配对发送创建请求，以及同一工作区更换工蜂项目后继续展示旧项目的 MR。另有一项 P2 涉及 Folder 失败计数，繁体中文有一项显示覆盖缺口。原报告的行号属于上轮，本文行号均对应本轮冻结 tree。

| 原项                         | 冻结候选复验结果                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1 · P1 创建宿主              | 本机与配对同名仓的路由已修复。Source Control 保留旧表单时，同 ID 重配对仍可在新宿主创建。             |
| 2 · P1 创建项目与推送目标    | 通过。更换项目、推送分支或 SHA 都阻止了旧表单的创建请求。                                             |
| 3 · P1 私有 MR 元数据        | 断线、重配对、旧请求晚到均通过。当前宿主与 HEAD 不变、只更换项目时，普通与 Folder 面板仍能显示旧 MR。 |
| 4 · P2 跨项目显式关联        | 通过。持久关联带项目与全局身份，实际重新查询不会绑定到他仓的同号 MR。刷新前的旧缓存展示归第 3 项。    |
| 5 · P2 迟到创建回执          | 通过。相同 worktree 切分支后只显示原操作回执，新分支的关联和前台位置保持原样。                        |
| 6 · P2 远端源分支别名        | 通过。本地分支与目标同名、远端源另有名称时，表单可提交。                                              |
| 7 · P2 Folder 失败计数       | 已读取的失败、运行中和空检查均正确。等待读取的显式关联仍可能被计为失败。                              |
| 8 · P2 Folder 无 MR 与无权限 | 通过。成功查空、未经确认的缓存空值、权限拒绝有不同结果。                                              |
| 9 · P2 Tasks 恢复目标        | 通过。恢复入口携带出错仓库的宿主；已知 WSL 发行版时也将其传给账号卡片。                               |
| 10 · P3 MR 编号              | 通过。四个入口都使用工蜂项目内编号 `!n`。                                                             |
| 11 · P3 中文状态             | 已接入本地化并通过简体中文验证；内置繁体中文仍回退到英文。                                            |

## 仍需处理

### P1 · Source Control 的创建资格未绑定取得资格时的配对版本（原项 1）

**前置条件。** 在配对版本一上打开可提交的 Source Control MR 表单，随后同一环境 ID 发布版本二。工作区和表单仍挂载，两侧能访问同一工蜂项目，checkout、源分支和 SHA 均相同。这是两个不同账号都可能具备写权限的情形。如果更换配对同时销毁该表单，就没有这个旧提交入口。

**独立复现。** 调用冻结的 store 获取资格，在原生 Source Control 提交回调保留该资格，然后更换同 ID 的配对登记，再点击。内存传输记录为资格读取使用版本一，创建使用版本二，本机创建为零。两个版本各自的 RPC 身份校验都能通过；产品会把显式操作归到用户未在该表单确认的新执行者。探针只记录模拟调用。

**证据与复验标准。** `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-eligibility.ts:141` 保存 repoId、worktreeId、branch 和资格结果，第 188 行起的依赖未包含配对登记版本。`src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-creation.ts:165` 提交宿主 ID 及工蜂项目身份。`src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts:133` 在点击后才捕获当前配对。资格绑定应从展示表单时开始。使用相同的两个宿主样本，旧表单在版本二的创建次数应为零，重新读取资格后才可提交。

原项中的普通 Checks 同名仓场景单独通过。交换本机与配对仓的目录登记顺序，两次资格和创建均抵达所选配对端；从目录移除该 owner 后，两端创建数均为零。在没有绑定能力的旧 runtime 上，显式关联读得到 `unsupported-runtime`，创建也没有发送写 RPC。参见 `src/renderer/src/components/right-sidebar/checks-panel/review-actions/use-checks-panel-create-review.tsx:181`、`src/renderer/src/store/slices/hosted-review/hosted-review-cache-state.ts:237`、`src/renderer/src/store/slices/hosted-review/hosted-review-origin.ts:32` 及 `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts:139`。

### P1 · 同一宿主从工蜂项目 A 改到 B 后，MR 缓存仍命中 A（原项 3）

**前置条件。** A 的显式关联已经读取成功。保持同一仓库登记 ID、路径、worktree、分支和 HEAD，将已登记的 origin 从 A 改为 B；使用者留在普通右栏或 Folder 中。两个项目可以恰有同一个 iid。缓存仍在 60 秒有效期内，调用自动读取。

**独立复现。** 将带项目 ID、路径和全局 ID 的 A 关联与 A 的 MR 存入缓存，再给 repo 换上 B 的 origin URL 和 canonicalKey。实际 `fetchHostedReviewForBranch` 发出 **零次 RPC** 并返回 A 的资料；实际 Folder 投影仍使用 A 的标题与可打开的 URL。普通面板的可见性检查也接受同一缓存。强制读取 B 后，实际查找函数会拒绝 A 关联，store 收到拒绝后清空显示。缓存有效期内，用户仍可以看到和打开错误项目的私有 MR。

**证据与复验标准。** `src/renderer/src/store/slices/hosted-review/hosted-review-cache-identity.ts:30` 按宿主、repoId 和分支构造键；`src/renderer/src/store/slices/hosted-review/hosted-review.ts:88`、第 119、128 行与 `src/renderer/src/store/slices/hosted-review/gongfeng-review-scope.ts:70` 使用配对身份和 HEAD 判断缓存可用性。普通入口调用见 `src/renderer/src/components/right-sidebar/checks-panel/review-state/use-checks-panel-context-state.tsx:214`，Folder 入口见 `src/renderer/src/components/right-sidebar/hosted-review/folder-checks/parent-pr-checks-hosted-review-cache.ts:147`。在已能观察到 origin 从 A 变为 B 的首次渲染中，旧标题、分支及可点击 URL 应被撤下；属于 A 的在途答复也不应重新填充 B 的页面。

原项中的断线和同 ID 重配对场景通过。保留同一 checkout 和旧缓存，用实际作用域计算与普通选择器、Folder 投影核对，失联及新登记下都无旧 MR URL；在新配对发布之后释放旧 store 读取，返回 null，缓存写入为零。当前身份已确认该 MR、但其源分支读取返回 forbidden 时，仍能显示合法 MR 和独立的 head 错误。与既有完整面板 fixture 的结果一致。

### P2 · Folder 把尚未轮到读取的显式关联计为失败（原项 7）

**独立复现。** 新配对上保留四个显式关联的子工作树，当前作用域内尚无经确认的 MR 资料，也没有任何检查曾失败。使用实际刷新队列的默认并发数 3，让前三个读取保持进行中，再运行 Folder 的实际投影。前三行是 loading，第四行是 linkedDetailsUnavailable，顶部失败计数为 **1**。如果前三个读取较慢，错误计数会持续到第四行开始读取。

**证据与复验标准。** `src/renderer/src/components/right-sidebar/hosted-review/folder-checks/parent-pr-checks-refresh.ts:117` 只为已取出的候选发布 loading；同目录 `parent-pr-checks-rows.ts:155` 把显式关联视为 fallback，`parent-pr-checks-row-status.ts:37`、第 89 行将其分入 needsAttention；`parent-pr-checks-rows.ts:71` 统计整个分组，`FolderWorkspacePrChecksPanel.tsx:324` 将计数显示为失败。复验时第四行仍在排队的整个时段应保持失败数为零。

已取得检查结果的原始故障已修复。将真实结果归类函数的输出送回行投影，失败和运行中分别增加失败与等待计数，成功返回空数组时失败、等待和通过计数均为零。已有隐藏窗口记录也覆盖展开后收起的保留行为。

### P3 · 繁体中文仍显示英文 MR 和检查状态（原项 11）

调用冻结的 `createOrcaI18n`，分别加载内置 `zh` 和 `zh-Hant` 目录，再对同一组状态调用实际显示函数。简体为“已打开、失败、运行中”，繁体为“Open、Failed、Running”。`src/renderer/src/components/right-sidebar/checks-panel/presentation/review-header.tsx:85` 和同目录 `gongfeng-checks-list.tsx:124` 已调用翻译函数；`gongfeng-status.ts:5`、第 39 行定义用键。内置 `src/renderer/src/i18n/locales/zh-Hant.json` 缺少这些状态键，`src/shared/i18n/orca-i18n-instance.ts:58`、第 61 行配置缺键回退英语。此项是繁体覆盖缺口，简体中文和用户原始的检查名称、说明显示正常。

## 其余逐项证据

| 原项 | 独立验证与源码                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2    | 对冻结的 `gongfengForgeProvider.createReview` 复用同一个已确认表单，分别更换项目 ID／路径、推送分支、远端 SHA。三次都返回 `gongfeng_form_changed`，模拟写入总数为零；保持原身份的正例收到一次创建。`src/main/source-control/gongfeng-forge-provider.ts:86` 比较五项确认字段，第 130 行在最终提交前再次核对 checkout、项目和源分支。两个桌面入口传递预期工蜂身份，见 `src/renderer/src/components/right-sidebar/checks-panel/review-actions/use-checks-panel-create-review.tsx:184` 和 `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-creation.ts:168`。 |
| 4    | 实际回执转换得到 iid、projectPath、projectId、globalId。以项目 A、B 同为 `!7` 调用查找：目标换成 B 后在枚举 MR 前即拒绝；在 A 更换同号 MR 的全局 ID 也拒绝；旧数据仅有数字 7 时同样拒绝。没有源分支权限的合法 A 关联仍成功回读。`src/renderer/src/components/right-sidebar/source-control/review/source-control-created-review-link.ts:39`、`src/main/source-control/gongfeng-review-lookup.ts:108`、第 175、200 行。                                                                                                                                                                       |
| 5    | 在普通 Checks 的实际点击回调挂起模拟创建，改动同一 worktree 的分支和面板上下文，随后交付成功回执。观察到结果通知 1 次、自动打开 0 次、关联写入 0 次、旧分支刷新 0 次。`src/renderer/src/components/right-sidebar/hosted-review/creation/created-review-foreground.ts:15` 核对 checkout 和分支；`src/renderer/src/components/right-sidebar/checks-panel/review-actions/use-checks-panel-created-review.tsx:46`、第 57、61 行在异步关联前后验证。Source Control 同样把 shouldApply 传给持久化更新。                                                                                           |
| 6    | 本地分支 topic 推送到 published，目标分支也叫 topic。实际普通 Checks 回调成功提交，模拟 Forge 写入口收到 published → topic；目标等于远端源仍会被拒绝。两个桌面提交检查分别见 `src/renderer/src/components/right-sidebar/checks-panel/review-actions/use-checks-panel-create-review.tsx:135`、`src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-creation.ts:134`，Forge 最终检查见 `src/main/source-control/gongfeng-forge-provider.ts:113`。                                                                                                               |
| 8    | 给实际 store 提供三类读取结果。provider 明确返回空才设置 providerConfirmedAbsent，缓存层返回空不设置，权限拒绝保留 forbidden。将这些状态投影到无显式关联的 Folder 行，确认空结果归 noReview，forbidden 归不可用且失败计数为零。`src/renderer/src/store/slices/hosted-review/hosted-review.ts:193`、`src/renderer/src/components/right-sidebar/hosted-review/folder-checks/use-folder-gongfeng-checks.ts:78`、同目录 `parent-pr-checks-refresh.ts:156`。                                                                                                                                     |
| 9    | 全局焦点在本机，调用 Tasks 所用的导航与账号卡片作用域函数。配对原生、配对 Ubuntu 均保留原宿主；响应缺少执行范围时卡片要求明确选择，未自动改查本机。三次导航均经过原有 Integrations 卡片。`src/renderer/src/components/task-page/gongfeng/GongfengTasks.tsx:200`、`src/renderer/src/components/settings/integrations/gongfeng-integration-navigation.ts:9`、`src/renderer/src/components/integrations/source-control/gongfeng-account-scope.ts:22`、第 71 行。                                                                                                                               |
| 10   | 用同一 iid 调用成功与已存在的实际回执函数，两条消息均含 `!7`。其余正常入口对应 `src/renderer/src/components/right-sidebar/source-control/review/hosted-review-header-chrome.tsx:61`、`src/renderer/src/components/right-sidebar/checks-panel/presentation/review-header.tsx:76` 和 `src/renderer/src/components/task-page/gongfeng/GongfengTaskResults.tsx:101`；回执统一由 `src/renderer/src/components/right-sidebar/hosted-review/creation/hosted-review-receipt.ts:19` 生成。                                                                                                           |

## 环境与证据边界

本次在当前 Windows 工作区使用 Node 内存探针。每个执行到的仓库模块先按冻结 tree 中的 Git blob 核对，内容不匹配时直接从指定 tree 读取。React 事件探针调用实际表单回调，用内存替身承接 store、界面通知或 RPC；未连接真实工蜂，未另起 Electron，未重建共享 out，未运行总门禁。以上计数为合成数据。

另核对已有 [隐藏窗口修复验证](../../../.tmp/gongfeng-qa/05-frontend-fixes/report.md)、[受控调用轨迹](../../../.tmp/gongfeng-qa/05-frontend-fixes/trace.json) 及 [真实平台验收](live-acceptance.md)。前两项是 1365 × 862 内容视口的完整面板 fixture。真实 light-peak 记录覆盖 Windows、具备现成身份的工蜂 CLI、真实 MR 和零条 Checks。两个独立物理宿主的账号变化、已登录 WSL／Linux／macOS 以及真实非空检查与日志仍缺本轮实机证明。
