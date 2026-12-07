# 05:34:57 局部封存复验

**通过。上一轮唯一剩余的 P2 已在此 tree 闭环。** 候选为 2026-12-05 05:34:57 +08:00 的 `4d833a2a641c6ebddec5d39d11e88c330000260f`，base 为 `003379d77493`。配对桌面仅用 Source Control 资格刷新即可确认旧 MR；关闭它后，下一次合法点击能发出新的创建请求。

沿用 05:21 的操作顺序。探针从封存 tree 在内存中加载真实 `createHostedReviewSlice` 和宿主 `getHostedReviewCreationEligibility`，使用宿主生成的 MR 摘要、项目身份及界面持有的配对身份。Git、工蜂和传输以合成记录驱动，未向平台发送请求。两组均在首次提交后的立即回查中读空并得到 `unknown_completion`；随后仅用资格入口读到打开的 MR，确认创建按钮禁用，再模拟关闭、查询资格并点击。

| 首次创建结果                                 | 全程资格读取 | 自动精确回执读取 | 模拟创建 | 关闭后的结果                                                            |
| -------------------------------------------- | -----------: | ---------------: | -------: | ----------------------------------------------------------------------- |
| 创建已发送，传输丢失响应，桌面没有回执       |            4 |                0 |        2 | 第二次合法点击成功。                                                    |
| 宿主返回未知完成，并带 A 的 global id 和 iid |            3 |                1 |        2 | 首次提交自动按 A 查空；之后仅由资格刷新确认同一 A，第二次合法点击成功。 |

**身份反例。** 换目标分支、换源项目或推送分支、换私有项目 URL、同路径换项目 ID、同项目 ID 换路径或替换配对，均未解锁。已知回执时分别替换 global id、iid，无回执时替换 SHA，下一次点击仍返回未知，每个场景的模拟创建均保持 1 次。发送前发起、发送后才返回的旧资格读取也不能解锁。恢复原配对并在原项目观察到精确 MR 后，两种回执场景均可继续。

资格入口在 `src/renderer/src/store/slices/hosted-review/paired-hosted-review-eligibility.ts:72` 检查读取代次、宿主范围和目标后通知待确认操作；项目和源分支比对在 `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-readback.ts:27`，原请求与观察结果的最终比对及解锁在 `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts:140`、`:158`、`:168`。本次裁决覆盖资格对账。后续最终 tree 的 blob 对照及下游 `worktree.set` 由 Epic 单独核验。

---

# 工蜂后端最终复验

**四项中三项通过，配对桌面仅经 Source Control 资格刷新时仍有一个 P2。** 候选为 2026-12-05 05:21:42 +08:00 的 Git tree `6436f891e7ae9c3fc3db6168329035c0dd405d7b`，base `003379d77493`。以下行号均指该 tree。

## 剩余 P2 · 资格刷新确认 MR 后，新创建仍被旧请求阻塞

沿用上轮夹具，调用同一实例的真实 `createHostedReviewSlice`，使用资格接口返回的宿主身份和宿主实际提供的 MR 摘要。平台与传输由内存替身提供。用户保持原配对、仓库、分支及目标，在 MR 打开期间只有 Source Control 的资格查询获得了有效结果。

| 操作                                             | 实际结果                                                                            |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| 查询资格并提交，模拟宿主已收到创建、桌面丢失回执 | 首次允许创建，随后的立即回查为空，桌面返回 `unknown_completion`。                   |
| 普通资格刷新                                     | 找到预期项目、源分支、global id 和 iid；创建按钮禁用。                              |
| 该 MR 关闭，再次查询资格并点击创建               | 资格恢复，但点击仍返回 `unknown_completion`。全程只读请求 5 次，模拟创建请求 1 次。 |

Source Control 的资格刷新和创建意图均可单独走资格入口。该入口直接返回已有 MR；只有独立的分支查询会通知配对创建状态机。对照回放中，额外调用一次真正读到该 MR 的 `fetchHostedReviewForBranch`，关闭后第二次独立创建成功，两次合法操作合计模拟提交 2 次。见 `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-eligibility.ts:116`、`src/renderer/src/components/right-sidebar/source-control/review/use-create-pr-intent-probes.ts:91`、`src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts:174`、`src/renderer/src/store/slices/hosted-review/hosted-review.ts:203` 和 `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts:122`。此项验收仍需用仅走资格入口的原序列观察到第二次合法提交。

## 已通过的三项

| 原问题                              | 冻结候选的回放结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 已知回执 A 被另一条同分支 MR B 接管 | A 已关闭、B 仍打开时，实际 `createHostedReview` 预检按 A 的 global id 找回 A，直接重试也得到 A，工作区关联保存 A。详情返回错误身份时继续待确认；单次场景的模拟创建始终为 1 次。见 `src/main/source-control/gongfeng-review-lookup.ts:203`、`src/main/source-control/gongfeng-review-submission.ts:130`、`:157`。                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 自动 Checks 唤醒已停止的 WSL        | Windows 盘符 checkout、Git 委托 Windows、工蜂 CLI 属于已停止的 WSL。真实 renderer 客户端、Checks RPC、项目选项和执行器串联后，自动读进入守卫 1 次、启动 0 次；显式刷新在启动边界截获 1 次。仅支持旧协议的配对宿主，自动读发出 0 个 Checks RPC，显式刷新发出 1 个旧格式 RPC。见 `src/renderer/src/components/right-sidebar/checks-panel/review-data/gongfeng-review-checks.tsx:145`、`src/main/runtime/rpc/methods/source-control/gongfeng/gongfeng.ts:59`、`:64`、`src/renderer/src/runtime/repository-gongfeng/gongfeng-client.ts:50`。                                                                                                                                                                                                         |
| 旧宿主安全暂停后缺升级指引          | 与根协调者决定一致。自建 GitLab 的权威 origin 或宿主提供的 `originCanonicalKey` 均可保留普通 provider 的分支读取、资格与创建。缺少这两个证明时，旧 GitHub、gitlab.com 和 Bitbucket 的有效公开提交链接可放行；同一目录身份下不可区分的自建 GitLab 与工蜂均暂停，分支读取、资格与创建均未到达评审业务 RPC。右栏、创建资格及直接创建均可提示升级所选宿主并重连。见 `src/renderer/src/store/slices/hosted-review/hosted-review-origin.ts:17`、`:90`、`src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts:46`、`:141`、`src/renderer/src/components/right-sidebar/checks-panel/review-data/gongfeng-review-error.ts:57`、`src/renderer/src/components/right-sidebar/source-control/review/primary-create-pr-intent-action.ts:86`。 |

## 验证边界

探针通过 `git show` 读取候选源码并在内存中执行。没有访问平台、实际唤醒 WSL、构建 out 或运行总门禁。真实双机断线和已停止的实机 WSL 仍无本轮现场证据。

05:26:32 +08:00 对 228 个候选路径按 Git blob 比对，工作树另有两处变化。`src/main/persistence/tracking-repos/repo-sanitization.ts` 调整了输入判定，17 组新旧目录身份、空值及不完整持久化数据在两版输出一致。`src/renderer/src/store/slices/hosted-review/paired-gongfeng-review.test.ts` 增加了仅经资格入口恢复的用例。该用例预期的第二次合法创建在本冻结 tree 上尚未实现。
