# 07 · 对齐工蜂集成设置与账户范围

工蜂集成设置开发会话可直接开始。实施工作树为 `D:/Arca/orca/worktrees/orca/gongfeng-cnb-integration` 的 `integration/gongfeng-cnb` 分支。

## 问题与目标

工蜂卡片用两级下拉选择主机和 WSL 发行版，并在范围行执行「检查连接」。用户希望它和 CNB 一样直接显示账户范围、连接状态及下一步操作。复用 Orca 在 GitHub、GitLab 和 CNB 已使用的 `IntegrationCardShell`、`ProviderHostScopeControl` 和远程服务器设置入口。工蜂 CLI 登录、账户状态探测和 Git 传输沿用各自现有契约。 [工蜂卡片](../../../src/renderer/src/components/integrations/source-control/gongfeng-integration-card.tsx) · [GitHub、GitLab 卡片](../../../src/renderer/src/components/integrations/source-control/cli-source-control-integration-cards.tsx)

## 已确认的行为

- 从 Tasks 的连接恢复入口进入时，检查该任务来源所属的主机和运行环境。普通设置入口有活动项目或工作区时，使用它的执行环境。没有活动项目或工作区时，跟随设置当前选中的服务器，未选则使用本机。文件夹工作区和 WSL 发行版按可解析的实际环境处理。
- 卡片显示只读账户范围，右侧提供「打开远程服务器」。通过已有远程服务器设置查看其他受支持的环境。复用现有卡片和范围组件，移除工蜂卡片内的主机与 WSL 下拉及相关选择状态。
- 已连接时显示工蜂账号，提供「了解更多」和「重新检查」。CLI 缺失或不兼容时提供对应的安装指引。未登录时引导用户在对应环境完成工蜂 CLI 登录。工蜂私有 Token 由 CLI 处理。
- 状态请求使用卡片显示的主机、WSL 发行版和 OS 用户。断线或范围无法确认时显示可恢复的状态，迟到结果不得覆盖当前范围。CLI 未找到和 CLI 未登录分别呈现。
- 设置与 Tasks 对同一仓库解析出相同的 CLI 执行范围。自动探测只访问已运行的 WSL。点击「重新检查」才可启动当前范围的发行版。

## 验收

- [ ] 在没有项目的设置页检查本机和已选配对服务器两种状态。卡片布局与 CNB 一致，账户范围和实际探测目标相符。「打开远程服务器」进入已有设置页面。
- [ ] 分别从本机项目、可用 WSL 项目、配对项目和 Tasks 恢复入口进入。验证标签、实际 CLI 目标和回复归属一致。验证文件夹工作区或无法解析的范围能显示对应状态。当配对断线、重连或切换范围时，旧账号不会闪回。
- [ ] 用同一执行环境核对 CLI 缺失、已安装未登录、已连接和手动重新检查。确认 Windows 终端可运行 `gongfeng --version` 的情况下，Orca 对同一范围给出与实际环境一致的结果。若出现「未找到 CLI」，查清开发进程的 PATH 与目标环境并记录可复现的原因。保留安装与登录指引、错误恢复、键盘访问和浅色/深色样式。
- [ ] 使用后台 Electron 和 Playwright CDP，以固定视口验证渲染和交互。交接报告注明实测环境、夹具覆盖和待验证的环境。按 `AGENTS.md` 跑当前改动相关检查。

## 实施边界与依据

实现集中在集成卡片、账户范围解析、设置导航和相关文案。优先调用现有工作区所有权、运行时作用域和 `gongfeng.status` 入口。仅在确有共用行为时提取共用实现。该工单的交付边界是设置与连接状态。Tasks 页面结构和右栏展示分别由 [08](08-native-tasks.md) 和 [09](09-native-review-checks.md) 负责。Git clone、fetch、pull 和 push 继续使用已配置的 HTTPS/SSH 凭据。

CNB 参考树为 `D:/Arca/orca/worktrees/orca/CNB-支持设计`。它包含未提交改动，以其中当前 `use-cnb-integration-scope.ts`、`cnb-integration-card.tsx` 和 `cnb-account-environments-section.tsx` 的行为为参照。在目标树中，`c83cc518dc` 已实现同类 CNB 卡片与自动选范围。开发会话只读参考树，通过目标树交付。 [CNB 范围解析](../../../src/renderer/src/components/integrations/source-control/use-cnb-integration-scope.ts) · [工蜂设置恢复入口](../../../src/renderer/src/components/settings/integrations/gongfeng-integration-navigation.ts) · [CLI 探测](../../../src/main/gongfeng/gongfeng-executable.ts)
