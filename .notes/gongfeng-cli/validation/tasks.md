# 原生 Tasks 工蜂来源验收

2026-12-05，在当前工作树完成桌面 Tasks 选仓、Issue/MR 切换、状态筛选、分页、网页跳转及 Tasks 设置中的显示开关。旧配置的 GitHub、GitLab、Linear、Jira 默认来源和显式可见列表均保留。旧配置若已保存四个来源，可在 Settings → Tasks 打开工蜂。

## 直接运行结果

| 执行位置                                           | 验证操作                                                                                                    | 结果                                                                                                                                                                                                                           |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 本机 Orca 登记目录                                 | 把 `orca repo list --json` 的实际数组传入界面使用的 `getGongfengTaskProjects`，检查所属宿主、登记 ID 和路径 | 9 条登记记录中识别出 2 个可选的本机工蜂仓库。仅使用目录元数据。                                                                                                                                                                |
| 本机工蜂 CLI 与 01 的 main 客户端                  | 对授权的 light-peak 分别调用 CLI 和 `listGongfengItems`，打开状态、第 1 页、每页 25 条                      | 项目身份匹配。Issue 与 MR 均返回数组，均为 0 条，`hasNextPage` 均为 false。main 客户端验证在此工作树内新建只含 origin 的临时本地 Git 仓库，使用实际用户的 CLI。直接运行 TypeScript 源码时 Git 子进程使用了仓库自带的回退路径。 |
| Playwright 无头 Edge，1280 × 800，中文浅色组件夹具 | 在完整 TaskPage 组件中使用受控 RPC 响应，切换到 MR，再单击下一页                                            | 26 条分页为 25＋1。最后一项全局 ID 为 45026，显示 `!126`，网页地址以 `/merge_requests/126` 结尾，下一页已禁用。                                                                                                                |
| 同一组件夹具                                       | 挂起旧仓请求，换仓后再返回；依次注入权限不足、未登录和网络失败，再恢复                                      | 旧仓行未重新出现。三种错误分别显示，未登录有 Integrations 入口，重试后恢复为正确空态。                                                                                                                                         |

夹具属于本地样本。复现入口为 `pnpm fixtures:shot task-page/gongfeng/GongfengTasks:paged`，交互时在 `sample/app` 选择「合并请求」并翻页。[可复现夹具](../../../src/renderer/src/components/task-page/gongfeng/GongfengTasks.fixture.tsx) · [夹具分页截图](screenshots/gongfeng-tasks-fixture-page-two.png)

## 代码位置

| 位置                                              | 本工单文件                                                                                                                                                                                      |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/work-items/`                          | `task-providers.ts`、`task-provider-identity.ts`、`task-source-context.ts`。来源开关支持工蜂，工作区关联身份沿用原有契约。                                                                      |
| `src/renderer/src/components/task-page/`          | `Frame.tsx`、`ListBands.tsx`、`task-page-list-chrome-visibility.ts`、`task-page-localized-options.tsx`、`use-task-page-source-display.ts`。                                                     |
| `src/renderer/src/components/task-page/gongfeng/` | `GongfengTasks.tsx`、`GongfengTaskResults.tsx`、`gongfeng-task-project.ts`、`use-gongfeng-task-read.ts`、`GongfengTasks.fixture.tsx`。                                                          |
| `src/renderer/src/components/settings/tasks/`     | `TasksPane.tsx`、`TaskSourceProviderCard.tsx`、`TaskSourceCodeHostSetup.tsx`、`task-source-setup-state.ts`、`tasks-search.ts`、`use-task-source-provider-readiness.ts`。                        |
| 桌面兼容与本地化                                  | `src/renderer/src/lib/workspace/creation/work-item/launch-work-item-direct-types.ts`；`src/renderer/src/i18n/locales/` 下的 `en.json`、`zh.json`、`zh-Hant.json`，仅 `gongfengTasks` 归本工单。 |
| `mobile/src/tasks/`                               | `screen-state/task-queries.ts`、`screen-state/use-mobile-tasks-runtime-hydration.tsx`、`task-list/mobile-task-view-options.tsx`，防止桌面工蜂偏好在手机触发其他来源的查询。                     |

受影响的 23 个 TS/TSX 文件通过 oxlint 和 oxfmt 检查。桌面 web 项目的原生编译器类型检查通过。移动端类型检查发现另一条共享契约缺口，`mobile/src/host-screen/workspace-actions/workspace-details-sheet.tsx` 的工作区评审链接标签表缺少工蜂。Epic 已补齐标签并通过移动端类型检查。

真实非空 MR 的创建、网页编号与全局 ID 对照、桌面打包运行及真实配对宿主验证，由根协调者汇总。本工单的真实平台调用仅为只读。
