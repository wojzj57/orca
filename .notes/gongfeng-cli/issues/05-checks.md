# 05 · 原生右栏 MR Checks 和可用日志

负责人为 Checks 开发会话。依赖 01 的 getGongfengChecks 与 04 提供的 MR 身份；在两者接口确定后联调。

- 主责 `src/renderer/src/components/right-sidebar/checks-panel/`、`components/right-sidebar/hosted-review/folder-checks/` 内工蜂展示与刷新、工蜂专用 checks 数据适配与必要的 store；04 拥有创建操作和关联写入。以原生 MR 行和 ChecksPanel 接入，文件夹工作区按所选子仓取数。
- 以项目归属、MR 的 iid/global id、源项目、远端 SHA、作用域/代次关联检查。手动刷新和切换分支、head、仓库、配对连接时清理旧结果。[] 为暂无检测，权限/网络/缺 head 是不同的状态。保留 MR 信息；无检查绝不能显示绿色通过，不能启动 GitHub/GitLab 的无关请求。
- CLI 无可读取构建日志正文的命令。仅显示实际返回且验证合格的目标链接/说明；无详情时保留检查行，说明无可用日志。示例链接的协议、userinfo 等经既有外链策略验证。禁用工蜂未实现的 GitHub 操作。
- 05 独占 `src/renderer/src/components/right-sidebar/hosted-review/provider-actions/HostedReviewActions.tsx` 及其状态动作呈现，并在 checks-panel/presentation/active-content.tsx 的实际渲染路径阻断不支持的操作，明确工蜂能力和 MR 文案。查看/操作全流程记录原生界面和命令轨迹，工蜂只能读取及转交 04 的创建入口，不渲染 merge/close/reopen/review/gh 登录，不触发对应 GitHub/GitLab 查询和写操作。
- 验收覆盖实际 head 的空检查、离线样本的非空/失败/有或无安全链接、切换后迟到结果、断线及重开。以受控样本报告机制测试，保留真实非空日志的验收边界。独立 reviewer 应能定位每一类结果的来源。

仅在当前 gongfeng-cli 工作区本地操作；同一工作树另有开发者，保留他人的改动。阅读 ../design.md、../cnb-baseline.md 及根 AGENTS.md。禁止远端写入、推送、外部发布、创建 Issue/MR、操作 .tmp/gongfeng-acceptance-* 和旧 CNB 树。可以在本机演示自己的新代码；真实平台仅限 light-peak 的只读操作，输出契约及脱敏统计。按责任修改代码，不提交，局部验证后报告真实文件及缺口。公共文件的冲突、契约变化交给 Epic 协调者。
