# 工蜂前端冻结候选最终复验

## 2026-12-05 05:48:03 +08:00 冻结候选

**上轮剩余的 P1 和 P2 均通过。** 本轮验证的 Git tree 为 `78bb8dc71697bab5d7d8e549f10317bae941704e`，base 为 `003379d77493`。普通 Checks、Source Control 和 Folder 子仓三个入口共重放 48 组，每组发出一次模拟 MR 创建。36 组归属变化均保留原关联，12 组同宿主、同项目对照均成功保存并读回。

| 用例                                           | 组数 | 配对端 `worktree.set` | 本机 `updateMeta` | 自动打开 MR / 切换面板 / 刷新 |
| ---------------------------------------------- | ---: | --------------------: | ----------------: | ----------------------------: |
| P1 · 旧配对的能力探测尚未返回时重连            |    6 |                     0 |                 0 |                     0 / 0 / 0 |
| P1 · 能力探测成功后、发送元数据前重连          |    6 |                     0 |                 0 |                     0 / 0 / 0 |
| P2 · origin 从 A 改为 B 后，A 的成功回执才返回 |   24 |                     0 |                 0 |                     0 / 0 / 0 |
| 对照 · 从提交至保存，配对和 origin 均稳定      |   12 |                     6 |                 6 |                   12 / 8 / 12 |

- **配对归属。** 三个入口各用两种 store 更新方式重放。在第一种时序中，旧配对的能力探测被拒绝，重试可观察到配对版本从 1 变为 2。在第二种时序中，让同一环境 ID 的配对在真实兼容性探测完成后、最终 `beforeSend` 执行前更换。两种时序均未向新配对发送关联写入。写入所带的运行时 ID、配对版本及发送前检查见 `src/renderer/src/store/slices/worktrees/metadata/worktree-meta-persist.ts:194–207`。
- **项目归属与晚到回执。** 对本机和配对宿主分别改变直接 origin，或保持 upstream 相同、仅改变 origin 的规范标识。工作区、分支、HEAD 和 MR 的 iid 均相同。A 的成功回执返回后，24 组均从序列化再读回的工作区元数据得到 B 原有的全局 MR ID。36 组归属变化各保留一个可手动打开的创建回执，无自动跳转。项目与宿主的判定见 `src/renderer/src/components/right-sidebar/hosted-review/creation/created-review-foreground.ts:44–51`。
- **稳定写入与导航。** 12 组均启用创建后打开，断言在收到唯一一次元数据写入时，打开、切换、刷新计数仍为零。6 次配对写入均绑定原运行时和配对版本 1。12 组保存后均读回原项目、全局 MR ID 和 iid。普通 Checks 已在目标面板，4 组无需切换；Source Control 和 Folder 各切换 4 次。保存与导航的顺序见 `src/renderer/src/components/right-sidebar/hosted-review/creation/link-created-gongfeng-review.ts:44–55`。

**调用边界。** 本轮复用本地受控探针，在内存中加载冻结源码，执行三个入口的实际创建回调、Folder 子仓作用域选择、关联持久化、配对兼容性探测与 RPC 发送前检查。表中记录到达 `window.api.worktrees.updateMeta` 或 `window.api.runtimeEnvironments.call` 的调用。创建回执、IPC/RPC 对端、持久化介质与打开链接动作由探针承接，未向真实平台写入，也未启动外部浏览器。真实桌面宿主重连和磁盘落盘仍属实机验证范围。探针见 [创建入口](checks/exercise-create-review.cjs) 与 [回执持久化](checks/receipt-persistence.cjs)。

## 历史记录 · 05:21:42 冻结候选

**建议暂缓验收。** 上轮报告的四个原始用例均已通过。继续验证“创建 MR 后，把回执关联到当前工作区”这一步时，发现 **1 项 P1 和 1 项 P2**：MR 创建能锁定用户确认的宿主和项目，后续工作区元数据写入仍可能跨配对或跨项目。

复验版本为 **2026-12-05 05:21:42 +08:00** 的 Git tree `6436f891e7ae9c3fc3db6168329035c0dd405d7b`，base 为 `003379d77493`。下文编号对应 [上轮报告](frontend-recheck.md)。行号均指本轮 tree。

## 上轮四项复验

| 原项                                        | 结果           | 本轮独立证据                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · P1 旧表单在同 ID 新配对上创建           | **通过原用例** | 保留宿主与本机的同名仓、相同 repoId 和路径。在普通 Checks、Source Control、Folder 子仓的 Source Control 三个入口，先让配对 1 的资格进入表单，再更换为配对 2。点击旧表单均为 **0 次创建、0 次关联**。使用新资格后先显示“确认宿主”，确认本身不创建，随后提交只向配对 2 创建一次。删除已选配对宿主后本机创建为零。普通与子仓分别通过各自的提交回调，子仓另经实际作用域包装复验。                  |
| 3 · P1 更换 origin 后旧 MR 标题和链接仍可见 | **通过原用例** | 固定宿主、checkout、分支、HEAD 和 iid，只把已登记的 origin 从 A 改为 B。以直接 origin、保留相同 upstream 而仅改变 origin 两种目录记录运行。实际 store 不再返回旧 A；普通 Checks 与 Source Control 使用的可见性筛选拒绝 A，Folder 投影撤下 A 的标题和链接。释放切换前已发出的 A 读取时，结果为 null，未回填缓存。B 的同号 MR 不能满足 A 的显式关联，清除 A 关联并重新读取后可看到 B 的全局 ID。 |
| 7 · P2 排队的显式关联计为失败               | **通过**       | 四个显式关联子仓、并发 3，让前三个读取等待。实际队列与 Folder 投影得到 3 个 loading、1 个 notFetched，失败数为 **0**。给同一行回填已观察到的失败、运行中和空检查，分别得到失败 1、等待 1，以及失败／等待／通过全为 0。                                                                                                                                                                         |
| 11 · P3 繁体状态回退英语                    | **通过**       | 冻结的 `createOrcaI18n` 实际载入内置 `zh-Hant`，调用两个呈现函数。四种 MR 状态为「已開啟、已關閉、草稿、已合併」，七种检查状态为「已通過、失敗、等待中、執行中、已取消、已略過、未知」。                                                                                                                                                                                                       |

表单所有者随资格返回，提交时及发送前会再次核对。普通／Source Control 提交和两处表单均透传同一所有者。见 `src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts:168`、`src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts:124`、第 206 行，以及 `src/renderer/src/components/right-sidebar/hosted-review/creation/use-gongfeng-form-confirmation.ts:10`。

项目缓存的作用域包含可观察到的 origin。store 会重新检查当前目录登记，过滤与项目或显式关联不匹配的答复。三个入口分别在读取缓存或 Folder 投影时执行此检查。见 `src/renderer/src/store/slices/hosted-review/gongfeng-review-scope.ts:133`、`src/renderer/src/store/slices/hosted-review/hosted-review.ts:69`、第 172、177 行、`src/renderer/src/components/right-sidebar/checks-panel/review-state/use-checks-panel-context-state.tsx:214`、`src/renderer/src/components/right-sidebar/source-control/listing/use-worktree-context.ts:203` 及 `src/renderer/src/components/right-sidebar/hosted-review/folder-checks/parent-pr-checks-rows.ts:117`、第 154 行。繁体资源见 `src/renderer/src/i18n/locales/zh-Hant.json:4`。

## P1 · 创建回执后的工作区写入仍可能发往新配对

**影响与前置条件。** MR 已正确创建在配对 1。收到成功回执后，Orca 准备保存关联，同一环境 ID 在工作区元数据能力查询完成前改为配对 2。新配对会收到原项目路径、iid、项目 ID 和全局 ID。若新宿主存在相同工作区选择器并允许写入，该工作区的关联也可被改写。

**实际复现。** 在普通 Checks 成功回调之后运行实际 `updateWorktreeMeta`、持久化代码、能力检查、配对登记和 RPC 封装，只在 preload 边界截获请求。在配对 1 挂起已有的状态探测，让关联保存等候它；随后发布配对 2，并让旧探测以“宿主已退役”失败。能力检查在新配对重新获取状态，最终发出 **1 次 `worktree.set`，预期配对版本为 2，负载却是配对 1 的 MR 绑定**。普通、Source Control 与 Folder 子仓的入口探针均抵达同一持久化路径。没有向配对 2 再次创建 MR。若重配对发生在 MR 成功回执到达之前，原创建流程可以拒绝旧回执，关联写入为零。

**原因与验收条件。** `src/renderer/src/components/right-sidebar/hosted-review/creation/created-review-foreground.ts:15` 的写入条件保存宿主 ID 与 checkout 身份，未保存配对版本。`src/renderer/src/store/slices/worktrees/metadata/update-worktree-meta.ts:206` 把关联交给持久化；`worktree-meta-persist.ts:145` 等待能力查询，第 176、181 行发 `worktree.set` 时只给超时。通用 RPC 在调用当下捕获配对版本（`src/renderer/src/runtime/rpc/calls/runtime-rpc-call.ts:60`）。应将表单确认的宿主身份延续至元数据写入边界；上述场景中配对 2 收到的 `worktree.set` 必须为零，原回执仍可供用户查看。

## P2 · origin 已切至项目 B，项目 A 的迟到回执仍覆盖 B 的工作区关联

**影响与前置条件。** 在项目 A 发出合法创建后、回执抵达前，用户将同一工作区的 origin 改到 B。仓库登记已反映 B，宿主、worktreeId、路径、实例、分支及 HEAD 保持原值。此时 A 的成功回执仍能被写作 B 工作区的选中 MR。后续读取会正确拒绝跨项目匹配，用户留下的是无法在 B 验证的关联；已有 B 关联也可能被覆盖。

**实际复现。** 在保存真实项目身份的普通、Source Control 和 Folder 子仓提交回调中各挂起一次模拟创建，切换目录登记后释放回执。三处均产生 **1 次项目 A 的关联写入**。普通 Checks 的面板键已切换，仍写元数据；Source Control 和 Folder 子仓打开成功后自动跳转选项时还请求打开 A 的链接。本机普通 Checks 的同样操作也把 A 的绑定送至本机元数据 IPC。用实际 `WorktreeSet` 参数校验、附件归一化和载入函数，对预先选择 B 的工作区重放该负载；序列化再读回，所选项目从 B 变成 A，全局 ID 也随之改变。同一组对照中仅切换工作区分支，三个入口均只提供操作回执，写关联和自动打开均为零。

**原因与验收条件。** `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts:214` 接受成功回执时检查当前宿主登记；`src/renderer/src/components/right-sidebar/hosted-review/creation/created-review-foreground.ts:23` 至第 34 行检查路径、实例与分支，缺少原项目身份。`src/renderer/src/components/right-sidebar/checks-panel/review-actions/use-checks-panel-created-review.tsx:57` 和 `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-created.ts:77` 将该判断用于写关联。对照读回见 `src/shared/workspace-attachments/workspace-attachments.ts:188` 和 `src/main/ipc/worktrees/metadata/worktree-linked-work-item-metadata.ts:24`。项目改变时应保留 A 的操作回执，B 的工作区选择与前台页面应保持原状，元数据写入数应为零。

## 证据边界

本轮复用了上轮的本地受控用例，模块按冻结 tree 的 Git blob 核对，不一致时直接读取冻结对象。运行中观察到工作树的 `hosted-review-creation.ts`、`hosted-review.ts`、`paired-gongfeng-review-creation.ts` 等已有后续改动，本文只评价给定 tree。

表单验证调用原生组件使用的回调，Folder 使用实际队列与行投影；持久化和重新加载在内存中运行，未更改用户工作区元数据。没有访问真实工蜂、创建真实 MR 或重建共享 out，也未运行总门禁。独立物理配对宿主、真实迟到回执和真实跨机落盘不在本轮实测范围。
