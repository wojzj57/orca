# 工蜂 CLI 与 Forge MR 后端复验

**结论：原 12 项中 8 项通过，4 项仍有缺口。** 冻结候选已修复原 3 项 P1。剩余 3 个 P2 涉及已知回执关联、配对桌面超时后的再次创建，以及后台 Checks 唤醒 WSL。另有 1 个 P3，旧宿主无法证明 origin 时，界面没有给出已确定的升级指引。原第 5、8 项涉及同一次创建的两层状态，以下按实际故障去重。

本报告只评价 2026-12-05 04:55:51 +08:00 的 Git tree `80bd11361f281dcbfb98b231decdf079f37661a0`，base 为 `003379d77493`。行号均指该 tree。探针通过 `git show` 读取冻结 TypeScript，在内存中编译并调用实际函数。Git/平台记录、配对传输、发行版状态、程序选择和统计落盘按各条说明以合成输入或内存回调替代。

## 剩余缺陷

### P2 · 第 5 项：有原始回执，重试仍会把另一个 MR 保存为工作区关联

宿主收到 A 的 global id 和 iid，但写后立即查不到 A，因此向界面返回未知。若 A 随后关闭，同仓、同源、同目标的 B 在下一次创建预检或只读对账时已打开，`reconcilePending` 优先取打开的 B。它发现 B 与回执不符后，仍返回带 B 的 `already_exists`。右栏将回复中的 B 保存为显式关联。下一次打开右栏、检查或跳转都会指向 B。前置条件包括已经拿到 A 的回执、A 与 B 身份不同，以及 B 在重试过程中可见。证据见 `src/main/source-control/gongfeng-review-submission.ts:123`、`:133`，`src/main/source-control/hosted-review-creation.ts:96`、`:121`，`src/main/source-control/hosted-review-creation-blocking.ts:104`，`src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-creation.ts:199` 和 `src/renderer/src/components/right-sidebar/source-control/review/source-control-created-review-link.ts:39`。

**本地复验。** 将合成提交设为返回 A 的回执，第一次读空；使 B 可见后再次调用真实状态机，再把回复送入工作区链接函数。得到 B 的 global id，期间按 A 回执读详情 0 次。随后使 B 不可见，原状态机按同一回执成功确认已关闭的 A。全过程模拟提交 1 次。若界面仅指出 B 阻止创建，可以展示 B；确认上一次操作或自动设置其工作区关联仍需使用 A 的身份。

### P2 · 第 5、8 项：配对桌面的普通刷新已确认 MR，关闭后仍无法创建下一条

配对桌面在收到未知完成或丢失创建响应后，维护独立于宿主的待确认记录。它只在再次调用同一个创建入口且确认成功时删除记录。正常资格刷新可以返回精确的现有 MR，同时令创建按钮不可用；待 MR 正常关闭、资格恢复后，再次点击却只会回查旧请求。只要同一分支对查空，同一个渲染进程就持续返回未知。证据见 `src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts:58`、`:92`、`:158`，`src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts:125`、`:187`、`:195` 和 `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-creation.ts:99`。

**本地复验。** 直接调用同一实例的 `getHostedReviewCreationEligibility` 与 `createHostedReview`。依次观察到允许创建、发送后丢响应且查空、普通刷新找到正确 global id 并禁用创建、MR 关闭且普通刷新重新允许创建、点击仍返回 `unknown_completion`。实际执行了 5 次模拟只读请求，创建只发出 1 次。对照组在 MR 尚打开时直接再次调用创建入口，返回 `already_exists` 并清理待确认记录。普通用户按界面给出的刷新指引无法完成同样的恢复。

### P2 · 第 9 项：自动加载 Checks 仍会启动已停止的 WSL

Windows 盘符仓将 Git 委托给 Windows，工蜂 CLI 属于 WSL。普通 MR 与资格轮询已给工蜂执行范围设置 `wakeWslDistro: false`。但右栏或文件夹行重新挂载已知 MR 的 Checks 时，只要有有效身份、完整 HEAD 且未处于刷新态，组件即自动调用 `gongfeng.checks`。该 RPC 直接使用项目原始选项，其中只有 distro；执行器因此跳过停止状态守卫，在探测 CLI 时启动来宾。用户无需点击刷新。证据见 `src/renderer/src/components/right-sidebar/checks-panel/review-data/gongfeng-review-checks.tsx:67`、`:129`，`src/renderer/src/components/right-sidebar/hosted-review/folder-checks/FolderWorkspacePrChecksRow.tsx:152`，`src/main/runtime/rpc/methods/source-control/gongfeng/gongfeng.ts:40`、`:95`，`src/main/workspaces/execution-host/project-runtime-git-options.ts:97` 和 `src/main/gongfeng/gongfeng-execution.ts:120`。

**本地复验。** 组合真实项目选项、Checks RPC、工蜂客户端与执行器；给定已停止的合成发行版，并截获进入来宾的进程调用。普通 MR 后台选项经过守卫，启动 0 次；同一仓的自动 Checks 跳过守卫，截获启动 1 次。该探针没有启动实机 WSL。

### P3 · 第 7 项：旧宿主无法区分实际 origin 时，界面只建议刷新

按根协调者确认的产品边界，拥有宿主只能提供含 upstream 的目录身份、且旧提交链接不能区分工蜂和自建 GitLab 时，暂停依赖身份的操作是预期行为。实际路由已按此暂停。右栏将 `unsupported-runtime` 归入“刷新重试”，创建资格则只给 `unsupported_provider`；重复刷新不会让旧宿主提供新能力。该用户需要知道应升级拥有仓库的宿主。证据见 `src/renderer/src/store/slices/hosted-review/hosted-review-origin.ts:41`、`src/renderer/src/store/slices/hosted-review/hosted-review.ts:170`、`src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts:66`、`:87`、`src/renderer/src/components/right-sidebar/checks-panel/review-data/gongfeng-review-error.ts:37`、`src/renderer/src/components/right-sidebar/checks-panel/presentation/empty-content.tsx:224` 和 `src/renderer/src/components/right-sidebar/checks-panel/presentation/checks-panel-blocker-copy.ts:76`。

**本地复验。** 阅读了 `.notes/gongfeng-cli/validation/checks/legacy-origin-proof.cjs` 的等价输入，使用内存远端列表调用真实目录身份、旧提交链接与工蜂错误文案函数。实际 origin 分别为自建 GitLab、工蜂而 upstream 相同，两者呈现同一目录身份、提交链接都为空，右栏给出刷新提示。公开 GitHub/GitLab 对照组都有可确认链接。旧 base 的链接构造器与冻结版相同，见 `src/main/git/remotes/hosted-remote-url.ts:25`、`:135`。冻结协议的旧目录只发布所选远端，见 `src/shared/git/remotes/git-remote-identity.ts:132`；此兼容例没有宿主签发的 `originCanonicalKey`。对旧端安全暂停本身不计缺陷。

## 原 12 项逐条结果

| 原项                          | 判定                  | 验证与证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 · 表单项目、推送源及提交    | 通过                  | 正常表单把资格结果的 `expectedGongfeng` 和拥有宿主传入请求，创建预检及实际 Forge 均复核身份。给真实 Forge 分别变换项目 ID、项目路径、源项目 ID、推送分支、SHA，五次均返回 `gongfeng_form_changed`，模拟写 0 次；同一身份产生 1 次模拟写并得到确认。见 `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-creation.ts:165`、`src/main/source-control/hosted-review-creation.ts:106`、`src/main/source-control/gongfeng-forge-provider.ts:86`、`:122`、`:151`。                                                                |
| 2 · 持久化显式关联的归属      | 通过                  | 正常创建和找回回复携带项目、global id 与 iid，工作区从可信 URL 生成绑定。调用真实后端回读：旧纯数字和不同项目的同号绑定均在列举前拒绝，同项目的错误 global id 在读详情前拒绝，正确绑定可映射回原身份。见 `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-created.ts:73`、`src/shared/gongfeng/gongfeng-review-binding.ts:94`、`src/main/source-control/gongfeng-review-lookup.ts:108`、`:173`、`:200`。第 5 项是创建恢复时选错了可持久化的对象。                                                                          |
| 3 · 手机服务端权限            | 通过                  | 真实 RPC handler 接受宿主注入的设备类型和调用者身份。两个手机来源任一成立时，工蜂创建均在调用运行时前拒绝；对照组中桌面工蜂、手机 GitHub、手机 GitLab 各进入模拟处理一次。宿主用认证设备生成上下文，普通创建要求实际 Forge 匹配请求 provider，堆叠入口仅允许 GitHub。见 `src/main/runtime/rpc/server/runtime-rpc-websocket-dispatch.ts:182`、`:249`、`src/main/runtime/rpc/methods/source-control/reviews/hosted-review.ts:69`、`src/main/source-control/hosted-review-creation.ts:289`、`src/main/github/pull-requests/stacks/stacked-pr-creation.ts:109`。 |
| 4 · 发送前失败及并发          | 通过                  | 用 Windows 无业务操作的 Node 进程和合成长参数获取实际 `ENAMETOOLONG` 启动错误，经真实工蜂执行、创建和提交状态机得到字段校验失败。同一键随后可重试。总期限在创建进程运行前已过得到普通校验失败；进程已运行后的超时得到未知，重试没有新增启动。两次同时遇到同一字段错误均返回校验失败。见 `src/main/gongfeng/gongfeng-execution.ts:44`、`:149`、`src/main/gongfeng/gongfeng-client.ts:296`、`src/main/source-control/gongfeng-review-submission.ts:154`、`:188`。                                                                                              |
| 5 · 普通读与已知回执对账      | 部分通过，P2          | 在宿主进程中，发送后无回执、立即读空、普通分支刷新确认精确 MR、MR 关闭、再创建的原序列已通过；未知期间没有重发，随后独立提交成功。已知回执 A 与另一个打开的 B 同时存在时仍选错关联。配对桌面的普通读也尚未清理本地待确认记录，见上文。宿主普通读接入点为 `src/main/source-control/gongfeng-review-lookup.ts:111`、`:133` 和 `src/main/source-control/gongfeng-review-submission.ts:32`。                                                                                                                                                                     |
| 6 · 分页移动与查重            | 通过                  | 201 条打开记录，匹配项始终存在。稳定数据按页号/页长 `1/100、2/99、3/98、1/100` 找到末行；第二次读取后移除中段一个无关项，第三次读取因重叠边界不一致返回 `identity-mismatch`，没有产生“查无”结果。业务先查重再调用写入。见 `src/main/source-control/gongfeng-review-identity.ts:14`、`:39`、`:83` 和 `src/main/source-control/gongfeng-review-submission.ts:144`。                                                                                                                                                                                            |
| 7 · 普通 provider 与旧宿主    | 路由通过，恢复指引 P3 | 单一明确的普通 origin 保留原流程。旧端选中 upstream 时，真实路由配合旧链接生成器仍放行可证明的 GitHub、gitlab.com；工蜂和不可区分的自建 GitLab 都停止。已登记自建 GitLab 仍通过 GitLab 解析器。缺升级提示见上文。                                                                                                                                                                                                                                                                                                                                            |
| 8 · 配对响应丢失              | 部分通过，P2          | 真实配对状态机中，能力不足及发送前被拒绝均无创建；两次并发遇到发送后丢响应只发 1 次，初次只读结果归属错误时两次均得未知。原宿主精确匹配时，直接再次调用创建可只读恢复；配对在回查期间被替换则不接受结果。实际 UI 刷新后关闭、再创建的缺口见上文。见 `src/renderer/src/runtime/rpc/calls/runtime-rpc-call.ts:89`、`src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts:62`、`:76`、`:161`、`:179`。                                                                                                                                |
| 9 · WSL 后台唤醒              | 部分通过，P2          | MR 和资格轮询已把用户是否要求唤醒传入 CLI 范围；右栏自动 Checks 仍能绕过同一停止状态守卫。见上文及 `src/main/ipc/source-control/hosted-review.ts:162`、`:195`、`src/main/runtime/integrations/reviews/runtime-hosted-review-commands.ts:209`、`:244`。                                                                                                                                                                                                                                                                                                       |
| 10 · 全局 CLI 选择            | 通过                  | 全局状态将本宿主仓库目录传至执行器。以虚拟文件系统提供主仓、额外 worktree、有 Git 元数据的未登记 checkout 和外部安装目录；实际原生选择器只选外部程序，移除它即返回 `cli-missing`。另用来宾检查器的合成返回值验证映射到登记 worktree 的候选被跳过。没有执行任何候选程序。见 `src/main/runtime/rpc/methods/source-control/gongfeng/gongfeng.ts:75`、`src/main/gongfeng/gongfeng-client.ts:49`、`src/main/gongfeng/gongfeng-checkout-paths.ts:54`、`:92`、`src/main/gongfeng/gongfeng-executable.ts:47`、`:103`。                                               |
| 11 · 工蜂 origin 与 glab 归属 | 通过                  | 真实解析器接受工蜂 `git+ssh`；对含不支持的用户信息和非标准端口的工蜂地址，专用解析器拒绝，带已知主机清单的 GitLab 解析器也拒绝。普通已登记自建 GitLab 的对照输入成功。见 `src/shared/gongfeng/gongfeng-remote.ts:20`、`src/shared/git/remotes/public-forge-host.ts:7`、`src/main/gitlab/projects/project-ref-parser.ts:76`。                                                                                                                                                                                                                                 |
| 12 · 私有 URL 进入本机统计    | 通过                  | 调用已注册的实际桌面 IPC handler 与配对宿主命令；创建结果和统计收集器均为内存替身。工蜂成功后两处统计回调均为 0，本机 URL 去重查询也为 0；替换为 GitHub 成功结果后两处各记 1 次。见 `src/main/ipc/source-control/hosted-review.ts:238`、`src/main/runtime/integrations/reviews/runtime-hosted-review-commands.ts:272`。                                                                                                                                                                                                                                      |

## 现场和版本边界

- 历史 light-peak 的已关闭 MR 证明，CLI 0.5.0 的显式 `--state all` 会漏项。本次对冻结客户端截获参数：全状态省略 `--state`，打开与关闭各传对应状态。显式 iid 查询走全状态，自动分支查询走打开状态。见 `src/main/gongfeng/gongfeng-client.ts:115`、`src/main/source-control/gongfeng-review-lookup.ts:98`。本轮没有联系工蜂平台。
- 本轮未运行真实两台配对机、已登录或已停止的 WSL、原生 Linux/macOS、真实多用户分页竞争、移动设备请求或真实创建后的断线与重启。WSL 的来宾启动以调用边界计数，宿主与渲染进程的防重状态仅证明同进程行为。没有构建 out 或运行总门禁。
- 05:06:24 +08:00 对 base、冻结 tree 与工作树候选路径并集的 220 个路径按 Git blob 比对，以下 35 个路径发生变化。上述探针读取冻结 tree；并行修改的修复效果需要另用其最终 tree 验证。

```text
config/react-compiler-bailout-baseline.txt
src/main/runtime/rpc/methods/source-control/gongfeng/gongfeng.ts
src/renderer/src/components/right-sidebar/checks-panel/presentation/gongfeng-checks.fixture.tsx
src/renderer/src/components/right-sidebar/checks-panel/review-state/checks-panel-review.ts
src/renderer/src/components/right-sidebar/hosted-review/creation/hosted-review-receipt.ts
src/renderer/src/components/right-sidebar/hosted-review/folder-checks/parent-pr-checks-refresh.ts
src/renderer/src/components/right-sidebar/hosted-review/folder-checks/parent-pr-checks-rows.ts
src/renderer/src/components/right-sidebar/hosted-review/folder-checks/use-folder-gongfeng-checks.ts
src/renderer/src/i18n/en-runtime-required.json
src/renderer/src/i18n/locales/en.json
src/renderer/src/i18n/locales/zh-Hant.json
src/renderer/src/i18n/locales/zh.json
src/renderer/src/runtime/repository-gongfeng/gongfeng-client.ts
src/renderer/src/store/slices/hosted-review/gongfeng-review-scope.ts
src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts
src/renderer/src/store/slices/hosted-review/hosted-review.ts
src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts
src/renderer/src/store/slices/hosted-review/paired-gongfeng-review.test.ts
src/shared/gongfeng/gongfeng-contracts.ts
src/shared/rpc-contract/rpc-params-catalog.generated.ts
src/shared/rpc-contract/source-control/gongfeng-params.ts
src/shared/source-control/hosted-review/hosted-review-contracts.ts
src/shared/source-control/runtime/source-control-runtime-capabilities.ts
src/shared/worktree/types.ts
src/main/persistence/tracking-repos/repo-sanitization.ts
src/main/workspaces/catalog/repo-git-remote-identity-enrichment.ts
src/renderer/src/i18n/locales/de.json
src/renderer/src/i18n/locales/es.json
src/renderer/src/i18n/locales/fr.json
src/renderer/src/i18n/locales/ja.json
src/renderer/src/i18n/locales/ko.json
src/renderer/src/i18n/locales/pt.json
src/renderer/src/i18n/locales/ru.json
src/renderer/src/i18n/locales/tr.json
src/shared/git/remotes/git-remote-identity.ts
```
