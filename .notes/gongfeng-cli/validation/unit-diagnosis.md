# 首轮门禁的 18 个 Windows 单测失败

2026-12-05，工蜂候选与本地干净 `main` 的四份原测试均为 **18 失败、27 通过，退出码 1**。逐项比较首轮 Vitest 记录、候选复跑与基线复跑，失败的运行器、文件和测试名一致。候选与基线日志也指向相同断言。18 项均可归入既有 Windows 基线，工蜂候选无需为这些失败修改公共代码。Windows 门禁仍为失败。

| 原测试文件                                                                                                                                      | 运行器       | 候选失败 / 总数 | 基线失败 / 总数 | 首个可观察差异                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------------: | --------------: | ---------------------------------------------------- |
| [workspace-cleanup-bot-auto-cleanup.test.ts](../../../src/main/workspaces/cleanup/workspace-cleanup-bot-auto-cleanup.test.ts)                   | node-runtime |         12 / 16 |         12 / 16 | 预期删除，实际保留，原因是 `no-rule-matched`         |
| [workspace-cleanup-bot-safety-holds.test.ts](../../../src/main/workspaces/cleanup/workspace-cleanup-bot-safety-holds.test.ts)                   | node-runtime |           2 / 6 |           2 / 6 | 最终保留工作树，但缺少 `merged` 原因                 |
| [workspace-cleanup-pr-backfill.test.ts](../../../src/main/ipc/workspace-cleanup/workspace-cleanup-pr-backfill.test.ts)                          | bun          |           2 / 6 |           2 / 6 | PR 已回填为 `merged`，清理扫描返回 0 个候选          |
| [runtime-local-worktree-removal-identity.test.ts](../../../src/main/runtime/workspaces/removal/runtime-local-worktree-removal-identity.test.ts) | bun          |          2 / 17 |          2 / 17 | 一个用例没收到垃圾目录回调，另一个抛出夹具注入的异常 |

## 原因与恢复证据

**16 个清理用例依赖同一条工作树 ID。** 三份夹具把 `path.join` 的结果直接拼入 ID。此机 Windows 临时目录含 8.3 短名，夹具提供的是反斜杠和短用户名，Git 列出的是正斜杠和展开后的长名。PR 用例的透传记录同时观察到目标 ID、Git 列表、缓存和候选数。缓存内测试 PR 2219 已经是 `merged`，且有 `headSha`，扫描无报错却返回空列表。扫描通过字符串集合匹配 Git 列出的 ID，随后又用摘要 ID 查候选。单独把 ID 的反斜杠改成正斜杠，16 项仍失败。只把夹具 ID 的路径改为同一工作树真实 `git rev-parse --show-toplevel` 返回值，14 项恢复，包含 PR 回填的两项。[清理扫描](../../../src/main/ipc/workspace-cleanup/workspace-cleanup-scan.ts) · [清理证据汇总](../../../src/main/workspaces/cleanup/workspace-cleanup-run-evidence.ts)

**上述 16 项中的两个用例还依赖 Git 子进程 worker。** Bot 资格用例和 Safety #2 在 ID 一致后都已找到工作树，但 Git 状态未知，候选含 `git-status-error`。日志显示源码测试缺少已编译的 `worker-thread-child-process-entry.js`。参照仓库夹具，在隔离副本中仅为该入口打包真实 worker，两份已对齐 ID 的 Bot 测试从 20/22 恢复为 **22/22**。移出该临时产物并显式设 `ORCA_CHILD_PROCESS_WORKER_DISABLED=1` 后，四份原测试仍为 18/45 失败，另跑的两份 ID 对照仍为 2/22 失败。测试初始化已设置该变量。Windows 流式 Git 子进程检查的 `canSpawnOnWorkerThread()` 直接返回 host 的可用性。[测试初始化](../../../config/scripts/test-runtime/environment/vitest-process-worker-setup.ts) · [Git 子进程选择](../../../src/main/git/command-runner/git-stream-child-spawn.ts) · [worker 实现](../../../src/main/worker-thread-child-process/worker-thread-child-process.ts) · [构建夹具](../../../src/main/worker-thread-child-process/worker-thread-child-process-worker.test-fixtures.ts)

**两个删除恢复用例要求进入通用垃圾目录恢复分支。** 本机普通磁盘路径命中 Windows 原生删除，成功时不调用测试监听的 `recordWorktreeTrashPath`。第二个用例在测试第 831 行主动注入 `new Error('Directory not empty')`，原生分支捕获后原样抛出。只在隔离测试副本让 `usesNativeWindowsRemoval` 返回 `false`，保留真实 Git、磁盘操作及原断言，该文件 **17/17 通过**。该对照验证了用例依赖的平台分支，Windows 原生语义仍以上表的原测试结果为准。[删除收尾](../../../src/main/runtime/workspaces/removal/runtime-local-worktree-removal-finish.ts) · [Windows 路由](../../../src/main/git/worktrees/removal/windows-worktree-removal.ts)

## 失败用例

| 文件                     | 测试名或参数                                                                                                                                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| bot-auto-cleanup · 1 项  | `qualifies clean no-change and closed-pushed bot workers while excluding human and handed-over worktrees`                                                                                                             |
| bot-auto-cleanup · 11 项 | 参数化用例 `rechecks bot work before removal with $change` 的 11 个参数见下表                                                                                                                                         |
| bot-safety-holds · 2 项  | `Safety #2: never bypasses fail-closed protections for shared-folder members on SQLITE_CORRUPT`<br>`Safety #4: unfinished bot automations block general merged cleanup even with no live agent row`                   |
| pr-backfill · 2 项       | `matches the merged rule in cleanup preview/runner when branch cache holds a stale null entry`<br>`reads active-workspace and live-agent state after backfill settles so work started during backfill is kept`        |
| removal-identity · 2 项  | `does not purge metadata or emit removed when a replacement checkout is registered after trash rename`<br>`omits preservedBranch while keeping the branch in Git when a replacement checkout appears during recovery` |

| `$change`                                                           | `$change`                                         |
| ------------------------------------------------------------------- | ------------------------------------------------- |
| `active dispatch`                                                   | `item on a newly bound dispatch`                  |
| `pending question`                                                  | `pending question after switching rules`          |
| `pending question with a general rule`                              | `pending question while deletion waits for sleep` |
| `worker attaches to a general candidate while queued`               | `item attaches after the final item snapshot`     |
| `an automation item on a local worktree with a same-ID remote twin` | `cleanup stops while deletion waits for sleep`    |
| `no change`                                                         |                                                   |

## 复跑与门禁状态

Windows 使用 Node 24.22.1、仓库锁定的 pnpm 12.18.0 和 Bun 1.4.4、Git 2.51.0.windows.1。候选保留现场变更。基线是当前树 `.tmp/ud-base` 内的本地克隆，完整提交为 `003379d77493b81f57c1d2beb06921a04ce00b3e`，与候选 HEAD 一致。基线使用同一锁文件和本机已安装的同版 Windows 原生模块。首次准备基线依赖时，共享虚拟存储中的 Bun 入口被替换为占位文件。从本地包存储校验 SHA-512 后恢复，已在两个工作目录实际执行并核实版本 1.4.4。以后重建独立副本可在安装前设置仓库支持的 `ORCA_PNPM_GLOBAL_VIRTUAL_STORE=0`，让安装产物留在副本内。[pnpm 配置](../../../config/pnpmfile.cjs)

在候选或干净基线各自的根目录，用 PowerShell 如下复跑。运行器为每次执行创建临时目录，夹具使用本地临时 Git 仓。原始日志和首轮测试索引保存在候选的 `.tmp/gongfeng-unit-diagnosis/`。后续复跑使用新的日志名，便于与 `candidate.log`、`baseline.log` 逐项比较。

```powershell
$env:ORCA_BACKGROUND_LAUNCH = '1'
$files = @(
  'src/main/workspaces/cleanup/workspace-cleanup-bot-auto-cleanup.test.ts'
  'src/main/workspaces/cleanup/workspace-cleanup-bot-safety-holds.test.ts'
  'src/main/ipc/workspace-cleanup/workspace-cleanup-pr-backfill.test.ts'
  'src/main/runtime/workspaces/removal/runtime-local-worktree-removal-identity.test.ts'
)
timeout 900 pnpm.cmd test @files --maxWorkers=2
```

要为完整候选取得独立门禁结果，可使用仓库 PR 单测指定的 Ubuntu 24.04 ARM 环境、Node 24、固定版 Bun 与 Linux 原生依赖，在 Linux 原生 Git 检出中还原候选的全部改动和新增文件，确认比较基点后运行 `ORCA_BACKGROUND_LAUNCH=1 timeout 900 pnpm check:changed`。此环境是仓库现用的单测配置，本次未运行 Linux 门禁。实查本机 Ubuntu WSL 的 Linux PATH 缺少 Node、pnpm 和 Bun，Linux Git 也无法解析当前工作树 `.git` 中的 Windows 绝对路径。直接从 WSL 进入挂载目录或切换 Windows 临时目录均不能替代上述环境。本次未重跑完整门禁，亦未变更公共源码或原测试。[PR 运行配置](../../../.github/workflows/pr.yml) · [Linux 单测环境](../../../.github/workflows/unit-tests.yml)

## 第二轮 Windows 门禁（冻结树 `80bd1136`）

**8 个 renderer 套件存在候选引入的同一处初始化回归。新增的分支复用超时在两侧各复跑两次都通过。** 按 2026-12-05 04:55:51（UTC+8）筛选运行前留存的 Vitest 索引，62 个文件属于本轮，13 个标记失败。5 个文件列出 19 个失败用例，包含首轮 18 项和新增的 1 次超时。另 8 个 renderer 套件的 `lastRun` 均为 04:56:21.340，耗时为 0，缺少 `failedTests`。门禁日志省略了靠前的 191 行。PR 回填用例还在 `afterEach` 删除临时目录时报告一次 `EBUSY`，与其原有断言对应同一个用例。

在 Windows 临时副本中用 `git write-tree` 核对完整树 `80bd11361f281dcbfb98b231decdf079f37661a0`，再对 8 个 renderer 文件和 1 个分支复用文件做定向复跑，使用仓库 Vitest 入口、`timeout 900`、`--maxWorkers=2` 和 `ORCA_BACKGROUND_LAUNCH=1`。干净基线 `003379d774` 的 9 个文件共 59 项通过、1 项按文件系统能力跳过。冻结候选的 8 个 renderer 套件都在收集阶段报 `createHostedReviewSlice is not a function`，该阶段尚未执行用例。隔离副本首次调用 pnpm 时，其安装前检查触发了共享依赖重装。已恢复锁定版本的 Bun 1.4.4 和仓库的 node-pty 补丁，并重新通过原工作区的原生模块预检。

| Renderer 测试文件                                    | 基线通过数 | 修正单处依赖后的通过数 |
| ---------------------------------------------------- | ---------: | ---------------------: |
| `unread-badge-count-selector.performance.test.ts`    |         22 |                     22 |
| `unread-badge-count.test.ts`                         |          6 |                      6 |
| `diff-notes-send-shortcut.test.ts`                   |          3 |                      3 |
| `visible-item-page-review-host-scope.test.ts`        |          1 |                      1 |
| `worktree-visit-recency.test.ts`                     |          2 |                      2 |
| `fetch-worktrees-coalesce-merge.performance.test.ts` |          1 |                      1 |
| `worktree-catalog-recovery.test.ts`                  |          1 |                      1 |
| `remove-worktree-replacement-outcome.test.ts`        |          1 |                      1 |

**最小修复已在隔离副本验证。** 工蜂 slice 新增的 `readRuntimeStatuses` 导入会加载 `runtime-status-owner.ts`，其首行导入全局 store，全局 store 又在初始化时调用尚未定义的 `createHostedReviewSlice`。仅将该 slice 改用 Zustand `StateCreator` 提供的第三个参数 `store`，通过 `runtimeStatusSubscriptionsFor(store).readStatuses()` 读取所属 store 的状态，8 个套件共 **37/37 通过**。单独延迟加载工蜂 MR 创建模块仍会复现原异常。负责人将修复应用到实际工作树后，通过该工作树的 `pnpm test` 复跑上述 8 个套件，**37/37 通过，退出码 0**，耗时 15.01 秒。此次运行包含创建逻辑与配对 helper 的最新本地化导入。三个相关源文件的 Git blob 前后保持一致，依次为 `hosted-review.ts` 的 `b58df3b7`、`hosted-review-creation.ts` 的 `424825f8` 和 `paired-gongfeng-review-creation.ts` 的 `c29debed`。[Hosted Review slice](../../../src/renderer/src/store/slices/hosted-review/hosted-review.ts) · [全局状态读取入口](../../../src/renderer/src/store/slices/runtime-status/views/runtime-status-owner.ts) · [按 store 读取状态](../../../src/renderer/src/store/slices/runtime-status/views/runtime-status-subscriptions.ts) · [store 初始化](../../../src/renderer/src/store/index.ts)

**分支复用用例** `keeps generated allocation and ordinary collision suffixes` 在门禁触及原 30 秒上限。定向运行九个文件时，候选用时 3.767 秒，基线用时 3.423 秒。单独再跑同一用例，分别为 4.050 秒和 3.419 秒，均保留原超时和断言。原门禁中的时间波动原因尚未证实。脱敏报告之外的缓存快照和完整日志仅留在本机 `.tmp/gongfeng-unit-diagnosis/rc2/`。[分支复用原测试](../../../src/main/runtime/workspaces/creation/runtime-branch-reuse-real-git.test.ts)
