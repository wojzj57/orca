# 工单 08 · 工蜂 Tasks 接入通用页面验收

2026-12-06，在 `integration/gongfeng-cnb` 本地工作树验收，基线 `c83cc518dc`。本工单去掉 `TaskPageFrame` 的工蜂平行分支，经通用 `Frame → TaskPageListChrome/ProviderFilters → TaskPageContent` 接入；标题区沿用 `TaskPageListBands`、`RailPageViews`、`RailPageRefreshButton`，列表沿用 `RailPageScroll` 并改用共用 `PaginationBar`。工蜂专属状态收在 `use-gongfeng-task-state.ts`：项目仍由 `getGongfengTaskProjects` 按仓库所属宿主决定，读取仍由 `useGongfengTaskRead` 负责迟到结果与配对代际隔离，`#iid`/`!iid` 与经校验的工蜂 URL 不变，07 的 `openGongfengIntegration(hostId, scope, source)` 恢复入口保留。选择、筛选和选项改用 CNB `CnbItemList.tsx:83` 的渲染期 scope-key 守卫：scope 变化时连同默认值一起重置，避免旧 key 绕回时复活旧值；两个 state-reset effect 已移除，composer 改为 spread 返回，不触碰旧 `as` 扩展。

## 实际环境与证据

使用 Windows 11（26100）与 Electron 45.4.1，独立构建 Electron 并以 `ORCA_BACKGROUND_LAUNCH=1`、独立 Orca 用户数据目录、Playwright CDP 的 1365 × 900 视口在后台运行；脚本从 Electron 主进程确认测试窗口不可见，用户可见开发版不受影响。工蜂 `gongfeng.project`、`gongfeng.items`、`gongfeng.status` 回复由受控 `runtime:call` 夹具提供，本机 Git 仓库用 `git init` 与工蜂 origin 合成。固定候选的构建、reset 与全量 smoke 日志分别见 [fix-build.log](../../../.tmp/gongfeng-08-manager-smoke/fix-build.log)、[fix-reset.log](../../../.tmp/gongfeng-08-manager-smoke/fix-reset.log)、[fix-smoke.log](../../../.tmp/gongfeng-08-manager-smoke/fix-smoke.log)，三者退出 0，源码哈希与候选一致。界面截图见 `visible-fixture.png`。

| 场景                              | 结果                                                                                                                                                                                                                                                           |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 通用 Tasks 入口与项目 A Issue     | 原生 Tasks slot 显示通用标题区与工蜂项目选择器，`#11` 与 `https://git.woa.com/fixture/project-a/issues/11` 一致，走 `TaskPageContent` 的工蜂列表。                                                                                                             |
| 翻页、状态空态、Issue/MR 切换     | 共用 `PaginationBar` 第 2 页可读；Closed 空结果可辨；MR `!21` 与 `merge_requests/21` 一致，切回 Issue 时页码重置为 1。                                                                                                                                         |
| 迟到结果与切项目                  | 在 A 的 MR 第 2 页挂起迟到回复，切到 B 后释放，B 的 signed-out 视图未被 A 数据替换；B 首次读取仍按 B 的项目身份。                                                                                                                                              |
| 07 恢复契约                       | 从 B 的失败态点「Open Integrations」到达本机 Windows 工蜂集成卡，携带 B 的来源项目身份；卡片「Re-check」产生第二次状态 RPC。                                                                                                                                   |
| A→B→A 与 Gongfeng→GitHub→Gongfeng | 两条往返路径的首个 `gongfeng.items` 均为 `issue/opened/page 1`，旧手动项目选择不再保留，与旧 keyed `GongfengTasks/ProjectTasks` 重新进入时清空选择、回到 Issue/Open/第 1 页的语义一致。修复前 `reset-both-run.log` 复现两条路径仍读 MR 第 2 页并保留手动项目。 |

受控夹具覆盖已登录、signed-out、空结果、非空结果、迟到回复与恢复入口；真实 Windows CLI 账号与登录命令未在本轮读取或执行。GitHub 按钮只用于来源往返，未加载真实 GitHub 列表。

## 检查结果

固定候选的 `pnpm check:changed --base=HEAD` 通过 43 项检查（格式、oxlint、typecheck、changed-code quality、相关单测及各 ratchet，含 `react-compiler-compat-ratchet`）。composer 去掉 10 处属性 mutation 后该文件的 bailout 基线由 10 降为 0，`config/react-compiler-bailout-baseline.txt` 相应剪除一行，未用 lint 注释绕过。按仓库规则，通过后不重复运行门禁；缓存由管理会话对应此快照。

审查后用隐藏 Electron 复验翻页上限。夹具在第 999 和 1000 页都返回 `hasNextPage: true`。第 999 页可进入第 1000 页。第 1000 页的下一页按钮禁用，也没有第 1001 页入口。验收前后相关源码哈希相同。[复验日志](../../../.tmp/gongfeng-09-manager-smoke/review-08-candidate.log)

最终候选 `56ba5cbd43` 的后台桌面复跑退出 0，覆盖原生 Tasks、Issue/MR 链接、翻页、空结果、迟到回复以及从项目 B 到全局工蜂卡片的恢复与重新检查。[恢复复验日志](../../../.tmp/gongfeng-review-08-manager-smoke/reviewed-recovery.log)

## 未覆盖的现场环境

- 物理独立配对主机、真实断连与重新配对、配对主机上的真实 CLI 登录与账号读取；本轮配对相关语义仅由本机受控 RPC 与 07 的既有验收覆盖。
- 真实 WSL 发行版（Ubuntu/Debian）上的 CLI 查询、`wakeWslDistro` 与 UNC 路径守卫；本轮项目归属在本机。
- 多仓文件夹工作区、项目与文件夹归属不同执行环境、origin 未识别或 remote 身份待定的真实目录。
- GitLab、GitHub、Jira、Linear、CNB 的真实列表、筛选与打开详情，以及工蜂与其他来源数据混排；本轮只验证工蜂来源切换不影响来源栏。
- 真实 CLI 缺失、版本不兼容、无权限、网络/超时及请求失败在远端执行环境的呈现；本轮由受控错误码覆盖。
- 原生 macOS、Linux，繁体中文与深色主题的界面复核，以及实际执行工蜂 Token 登录命令。
