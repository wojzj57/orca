# 工蜂 MR 原生右栏验收

2026 年 12 月 5 日。工蜂 MR 行可打开已确认的 MR、刷新并阅读当前源提交的检查结果。创建入口使用 04 的资格判断和表单。文件夹展开哪个子仓，就向哪个仓库请求检查。

## 真实平台

| 来源                                      | 复核结果                                                                                                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 05 在 Windows 原生 CLI 0.5.0 执行只读命令 | 对 `grimeszhang/light-peak` 执行 `branch show main`，用返回的完整 40 位提交 SHA 执行 `commit-status list`。提交前缀 `f6de7174ad6a`，结果为零条。[命令与脱敏统计](checks/real-head.json)                       |
| 根协调者在实际应用中验证 MR !1            | 隐式分支发现和显式 iid 回连均成功，原生右栏显示 MR 及远端源提交。测试分支的提交前缀为 `ff021d223af2`，检查列表为空。[真实右栏](screenshots/gongfeng-checks-mr-1.png) · [根协调者实测记录](live-acceptance.md) |

没有获得真实非空检查或真实构建日志。CLI 缺少读取构建日志正文的命令。下面的非空状态、失败说明和目标链接均来自本机受控样本。

## 受控样本

本机 Playwright 驱动隐藏 Electron 窗口，加载工作树中的实际 ChecksPanel、文件夹面板和工蜂检查读取器。替身位于 preload／runtime 边界。窗口设为 1365 × 900，记录到的页面视口为 1365 × 862。示例域名均由测试拦截，没有导航到外部页面。[完整操作和断言](checks/exercise-panel.mjs) · [已观察到的调用、身份及链接](checks/controlled-trace.json)

| 场景             | 操作与可观察结果                                                                                                                                                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 有无日志入口     | 4 条样本保留各自的名称、状态与实际返回的说明。Compile 可打开 HTTPS 详情；Integration tests 保留失败说明；Package 的 userinfo 链接与 Lint 的文件协议链接被过滤。后三行显示无可用日志。[非空截图](checks/nonempty.png)                                                                                         |
| 刷新与更换 MR    | 手动刷新后旧失败行立即消失。保留 iid 7，更换全局 ID、源项目、源分支及 SHA，先前发出的成功结果随后返回，界面仍只显示新 SHA 和零条检查。空态没有通过图标。[空态截图](checks/empty.png)                                                                                                                         |
| 源分支和权限     | 分别注入 `not-found`、`forbidden`、`network`。保留已确认 MR 标题和打开入口，分别说明找不到源分支、缺少权限或网络不可达，三次均未发起 checks RPC。                                                                                                                                                            |
| 断线、配对与重开 | 注入 disconnected 后显示主机已断线；关闭、重开右栏后执行新读取。另在实际读取器上注册受控主机，代次 1 的请求进行中时移除配对，窗口立即显示断线。以同一主机名登记代次 2，再放回代次 1 的迟到结果，界面只显示代次 2 的空态。轨迹记录两次 RPC 所绑定的配对版本和 runtime ID。[断线截图](checks/disconnected.png) |
| 文件夹           | 两个子仓的项目内编号都是 !7。折叠时没有工蜂检查请求；展开第一个子仓只读 `id:sample`，切到第二个后只读 `id:sibling`。文件夹刷新后再次请求当前展开子仓，目标项目为 33，全局 ID 为 307。[子仓截图](checks/folder.png)                                                                                           |
| 能力隔离         | 已打开、已关闭、已合并、草稿四种 MR 状态均只保留打开 MR 与刷新按钮。有安全详情的检查行另有详情按钮。操作轨迹只含工蜂读取、原生宿主状态、托管评审发现／资格查询与拦截的链接打开；对 GitHub、GitLab 查询或托管评审写操作的尝试会使脚本失败。                                                                   |

## 源码入口

- [实际展示分支](../../../src/renderer/src/components/right-sidebar/checks-panel/presentation/active-content.tsx) 和 [状态动作组件](../../../src/renderer/src/components/right-sidebar/hosted-review/provider-actions/HostedReviewActions.tsx) 均按工蜂能力裁剪动作。[空态与创建入口](../../../src/renderer/src/components/right-sidebar/checks-panel/presentation/empty-content.tsx) 将已核实项目和实际源分支交给创建表单。
- [工蜂检查读取器](../../../src/renderer/src/components/right-sidebar/checks-panel/review-data/gongfeng-review-checks.tsx) 绑定仓库、MR 身份、执行作用域、连接代次和远端 SHA；[检查行](../../../src/renderer/src/components/right-sidebar/checks-panel/presentation/gongfeng-checks-list.tsx) 在生成链接按钮前复用外链策略。
- [文件夹投影](../../../src/renderer/src/components/right-sidebar/hosted-review/folder-checks/parent-pr-checks-rows.ts) 和 [文件夹检查行](../../../src/renderer/src/components/right-sidebar/hosted-review/folder-checks/FolderWorkspacePrChecksRow.tsx) 从子仓所有者解析身份。受控数据在 [fixture](../../../src/renderer/src/components/right-sidebar/checks-panel/presentation/gongfeng-checks.fixture.tsx)。[冷启动和切换时的请求路由](../../../src/renderer/src/components/right-sidebar/checks-panel/refresh/use-checks-panel-entry-refresh-and-title-actions.tsx) 按 provider 决定读取。

## 复跑与门禁

在工作树根目录运行下面两条本机命令。截图使用本地 fixture 服务器；第二条命令启动并关闭独立隐藏窗口，写出断言通过后的调用轨迹。

```powershell
$env:ORCA_BACKGROUND_LAUNCH='1'
pnpm fixtures:shot right-sidebar/checks-panel/presentation/gongfeng-checks --out .notes/gongfeng-cli/validation/checks
node .notes/gongfeng-cli/validation/checks/exercise-panel.mjs
```

局部 oxlint 和 `git diff --check` 通过，`pnpm tc:web` 检查 17,209 个文件通过。既有的 `checks-panel-read-owner-resets.test.tsx` 通过 11 项。Epic 已格式化两个 ChecksPanel 文件；真实中文右栏见[现场验收](live-acceptance.md)。

兼容旧响应时，受控夹具同时返回有 ID 和无 ID 的检查。四行数据在顺序变化后各自保留原 DOM 节点，一行状态更新，重复键告警为零。见[渲染截图](checks/reordered-rows.png)和[重排结果](checks/reordered-rows.json)。

完整普通面板和文件夹面板也在隐藏 Electron 中复验，内容区为 1365 × 862。原仓库与 MR 缓存在断线和同 ID 重新配对时刻意保留，验证界面立即隐藏旧标题、分支、链接和检查。新身份确认后，即使源提交不可读，仍可显示获准读取的 MR。文件夹收起后保留失败和等待计数；正常无 MR、零检查和无读取权限分别呈现。工蜂原始检查名称沿用平台文本，状态使用当前界面语言。[中文状态](checks/normal-chinese.png) · [配对变化](checks/nonempty-pairing.png) · [文件夹断线](checks/folder-offline.png) · [收起的计数](checks/folder-collapsed.png) · [空态和权限](checks/folder-empty-forbidden.png)

保持同一工作区、分支、HEAD 及 MR 编号，把实际 origin 从 A 改为 B。普通面板和文件夹面板的四组受控场景均清除了 A 的标题、链接及检查。文件夹第四行等候三个在途请求释放时失败计数为零；繁体中文目录可以渲染已開啟、失敗及執行中等状态。[项目切换](checks/folder-origin.png) · [四行队列](checks/four-queued.png) · [繁体状态](checks/zh-Hant.png)

## 桌面手动刷新复验

在 1365 × 900 的隔离隐藏 Electron 中，从 Tasks 选择工蜂项目 `fixtures/repository`，打开「Merge requests」，确认列表指向 !6。回到 `local-topic` 工作区，打开右栏 Checks，确认 MR !6、`published → main`、源提交 SHA 和四条检查。点击 Compile 的详情按钮，验证拦截目标为 `https://ci.example.invalid/jobs/12`。另外三条显示无可用日志。样本沿用上面的四种检查和链接，由本地 CLI 替身返回，命令经过实际主进程。

保留本地和远端提交，再点击右栏 Refresh。让替身在第二次 `commit-status list` 延迟 2.4 秒，随后将 Compile 说明更新为 `Refresh completed.`。检查等待时的文案、卡片是否消失、实际命令及刷新后的说明。

- 首版 `1a397a6e75` 回读了正确的 MR 和源 SHA，但写入的 `gongfengCheckoutHead` 为 `null`。右栏退回「Merge request already exists」，MR 标题、刷新按钮和 Checks 消失。第一次回放在点击后等了 20 秒仍没有第二次 `commit-status list`，第二次回放核实了缓存标记和退回界面。
- 工蜂手动刷新将此次 Git 状态读到的 HEAD 传给 MR 读取，未取得新 HEAD 时沿用此次操作选中的工作区 HEAD。复跑时，已确认的 MR 卡片仍可见，Checks 显示加载，CLI 按相同源 SHA 执行一次 `commit-status list`，并显示更新后的说明。缓存的工作区 HEAD 与实际提交一致。

修复后采样窗口仍记录两次 `mr list`，检查结果在途时刷新按钮已恢复可用。本机回放、前后截图和 CLI 轨迹保存在 `.tmp/gongfeng-acceptance-20261205/checks-refresh-followup/`。真实工蜂的非空检查和日志依然缺少现场样本。同一分支在手动状态读取和 MR 应答之间再次变动 HEAD 的场景也未在隐藏桌面复验。
