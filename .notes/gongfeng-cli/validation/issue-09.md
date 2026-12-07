# 工单 09 · 原生 MR 摘要与 Checks 验收

2026-12-06，在 `integration/gongfeng-cnb` 本地工作树实施，基线 `c83cc518dc`，保留 07、08 的现有成果。本工单移除 `checks-panel/presentation/active-content.tsx:119` 的工蜂提前返回，工蜂 MR 现在与 GitHub、GitLab、CNB 共用 `ChecksPanelReviewHeader`、标题、刷新、摘要区及右侧滚动容器；MR 编号、源/目标分支保留。工蜂和 CNB 不具备标题修改、合并或评审命令时，共享 header 与 `HostedReviewActions` 的对应操作均不呈现。工蜂检查读取仍由 `gongfeng-review-checks.tsx` 独占：项目、MR、head SHA、配对代际、刷新身份与已校验详情 URL 的处理未改；成功结果经窄展示输入 `gongfeng-check-presentation.ts` 和共享 `ChecksList` 行、图标与详情入口呈现，`GongfengCheck.description` 含无链接失败说明仍显示，所有 URL 继续使用 `normalizeTrustedReviewUrl`。文件夹子仓复用同一 `GongfengChecksList`，创建资格、回执、未知完成防重复及配对隔离未改。

## 独立验证与管理会话证据

管理会话在 `.tmp/gongfeng-09-manager-smoke/panel.mjs`、[controlled-trace.json](../../../.tmp/gongfeng-09-manager-smoke/controlled-trace.json) 及创建/回执夹具中已取得独立隐藏 CDP 基线：1365 × 900、窗口全部不可见；非空、空态、无权限/网络/缺源分支/断连、旧 head 的迟到结果、文件夹子仓身份、配对重连代际、安全详情链接、创建与未知结果防重复均通过，源码哈希在运行前后相同。管理会话另确认类型、相关单测、代码质量和 React Compiler 门禁通过；`issue-08.md` 的格式提示由管理会话处理。

本会话复用同一入口完成自测，命令为 `ORCA09_FIXTURE_ORIGIN=http://127.0.0.1:5187 node .tmp/gongfeng-09-manager-smoke/panel.mjs`，两次均输出 `Controlled renderer checks passed [ 1365, 900 ] 11`，日志见 [final-renderer.log](../../../.tmp/gongfeng-09-manager-smoke/final-renderer.log)。最终 trace 的 `linkDestinations` 为安全的 `https://ci.example.invalid/jobs/12` 与 MR URL；`descriptionRows` 保留 Compile、Integration tests、两组 Build 的说明；`pairings` 仅接受配对代际 1、2，迟到旧代际的 `Retired host check` 未出现；`calls` 无 `gh.`、`gl.`、`github.`、`gitlab.` 调用。截图见 [nonempty.png](../../../.tmp/gongfeng-09-manager-smoke/nonempty.png)、[empty.png](../../../.tmp/gongfeng-09-manager-smoke/empty.png)、[disconnected.png](../../../.tmp/gongfeng-09-manager-smoke/disconnected.png)、[folder.png](../../../.tmp/gongfeng-09-manager-smoke/folder.png) 与 [duplicate-runs.png](../../../.tmp/gongfeng-09-manager-smoke/duplicate-runs.png)。

| 场景         | 本会话实测结果                                                                                                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 共享摘要结构 | `Gongfeng MR !7`、OPEN 状态、标题 `Check the release build`、`feature → main`、刷新按钮与 Checks 标题同屏；无 More MR actions、无标题编辑铅笔、无合并/评审写操作；折叠按钮仅 1 个。          |
| 成功检查列表 | 共享检查行显示 1 passing / 2 failing / 1 pending；Compile 通过、Integration tests 与 Lint 失败、Package pending，图标与共享行一致；无链接失败说明、description 与「No log available.」保留。 |
| 安全详情入口 | Compile 的唯一「Open check details」按钮打开已归一化 URL；带账号密码与 `file://` 的样本不产生入口；MR 按钮打开已校验 MR URL。                                                                |
| 空态与错误   | `[]` 显示「No checks reported for this commit.」；forbidden、network、missing branch、disconnected 各有准确文案，且状态切换不额外发起读取。                                                  |
| 先旧后新请求 | 手动刷新时挂起旧请求，换 MR 的源项目、源分支与 head SHA 后释放旧回复，界面只显示新 MR 的「暂无检查」，旧 `Delayed result` 与成功图标均不出现。                                               |
| 文件夹子仓   | Sample 与 Sibling 两个 MR 分别读取自己的项目/全局 ID；展开与手动刷新后的请求目标保持当前子仓，不跨项目显示检查状态。                                                                         |
| 配对代际     | 旧配对挂起、断连后以新代际重连，迟到旧代际检查不显示；`gongfeng.checks` 请求按代际 1、2 各一次，且无 GitHub/GitLab 调用。                                                                    |
| 重复检查     | 同名 Build 的 Linux/Windows 结果与两个 Legacy 行均保留，状态图标各自正确。                                                                                                                   |

## 本地化收尾与检查结果

共享列表使用已有的通用「Open check details」入口后，`gongfeng.checks.openDetails` 已无调用。按 localization extraction 与 runtime catalog 门禁，从 `en.json`、`zh.json` 移除该两处旧键；仓库无 `config/scripts/locale-*-overrides.*` 文件，`en-runtime-required.json` 恢复为 tracked 版本。`pnpm run verify:localization-runtime-catalog` 与 `pnpm run verify:localization-catalog` 均通过（3127/26039 条英文条目需随启动包发布）。本会话另通过 `pnpm tc:web`（17,274 文件无类型错误）、`pnpm test src/renderer/src/components/right-sidebar/checks-panel/checks-panel-read-owner-resets.test.tsx --maxWorkers=2`（11/11）、`pnpm exec oxlint` 与 `oxfmt --write`（仅本工单触碰文件）。

清理旧文案键并格式化验收记录后，管理会话在审查快照前执行的 `timeout 900 pnpm check:changed --base=HEAD` 通过 43 项检查，用时 71.8 秒。独立验收见 [渲染日志](../../../.tmp/gongfeng-09-manager-smoke/candidate-exact-renderer.log)和[创建日志](../../../.tmp/gongfeng-09-manager-smoke/candidate-exact-create.log)。渲染覆盖 11 个场景，Source Control 与 Checks 各验证 14 个创建和回执场景。

## 审查修复复验

修复候选 `1d058cb3ce` 通过独立复审和 1365 × 900 隐藏渲染复验。共用同一可信 URL 的检查在刷新重排后保留各自行与说明。辅助标签区分 `Queued` 和 `In progress`。文件夹父行和展开列表对仅跳过、成功加跳过、运行中加取消、失败加取消的汇总一致。收到完整的 100 或 101 条检查时，列表显示全部检查。修改范围内源码在复验前后与候选一致。[复验日志](../../../.tmp/gongfeng-09-manager-smoke/review-09-candidate-final.log) · [原场景复跑](../../../.tmp/gongfeng-09-manager-smoke/review-09-smoke.log)

## 未覆盖的现场环境

- 真实工蜂非空 Checks、日志 URL 与失败说明的现场样本；本轮为空/失败/有安全链接/无链接的受控夹具。
- 独立物理配对主机、真实断连重连、已登录 WSL 与配对主机上的真实 CLI 读取；本轮配对语义由受控 RPC 与 07/08 既有现场证据覆盖。
- 原生 macOS/Linux、真实多仓文件夹远端及 GitHub/GitLab/CNB 的真实评审栏数据；本轮共享结构对 GitHub/GitLab/CNB 仅由既有代码路径与无 `gh.`/`gl.` 调用证明，未采集真实远端列表。
- 繁体中文与浅色主题下的视觉复核；本轮固定视口为 1365 × 900、英文、深色。
