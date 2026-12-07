# 工单 07 · 工蜂集成设置与账户范围验收

2026-12-06，在 `integration/gongfeng-cnb` 的本地工作树验证。开发基线为 `c83cc518dc`。界面复用了 `IntegrationCardShell`、`ProviderHostScopeControl` 和现有远程服务器设置入口。账户范围依次来自 Tasks 恢复来源、活动项目或工作区、设置所选服务器、本机。状态通过 `gongfeng.status` 在对应的执行环境读取。Git 传输继续沿用现有 HTTPS 或 SSH 凭据。

## 实际环境与证据

使用 Windows 11（26100）、Electron 45.4.1 和 Playwright 1.64.1，以当前源码独立构建 Electron。启动时设置 `ORCA_BACKGROUND_LAUNCH=1`，使用单独的 Orca 用户数据目录和 Playwright CDP 的 1365 × 900 视口。脚本通过 Electron 主进程确认测试窗口不可见。已登录的 Windows 验证读取当前系统用户的 CLI 登录。未登录场景使用独立空 HOME。保留了正在运行的开发实例。

| 场景                   | 结果                                                                                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 无项目、本地 Windows   | 真正的 `gongfeng.status` 账号、OS 用户与 CLI 0.5.0 和终端一致。键盘可触发「重新检查」。「打开远程服务器」进入现有设置页。中文浅色截图已遮盖身份行。[Windows 已连接](screenshots/gongfeng-07-native-connected-light.png)                                                  |
| Windows 与 Ubuntu 项目 | 活动项目由受控工作区状态指定，CLI 探测在实际环境运行。Windows 返回已连接。Ubuntu 本机发行版返回 CLI 缺失，显示安装入口并清除 Windows 账号。[Ubuntu 缺少 CLI](screenshots/gongfeng-07-ubuntu-missing-dark.png)                                                            |
| 文件夹工作区           | 注入明确归属本机的文件夹工作区，显示本地 Windows 并读取真实账号。随后传入 Ubuntu 的 Tasks 恢复导航，卡片读取来宾的真实状态。                                                                                                                                             |
| 无项目、设置所选服务器 | 在同一 Windows 机器上使用独立的 Orca `--serve`，经回环地址真实配对。在设置顶部选中该服务器后，卡片显示服务器范围、真实的 CLI 已安装但未登录状态与 PowerShell 7 登录命令。[配对未登录](screenshots/gongfeng-07-paired-signed-out-light.png)                               |
| 配对项目、Tasks 和重连 | 在所属服务器登记临时 Git 项目。活动配对项目优先于设置中选中的本机。让 Tasks 收到缺少执行范围的受控失败，点击真实的「打开集成」，卡片从该任务的来源项目重新解析所属服务器。真实断连后释放迟到的受控账号回复，旧账号没有回到卡片。点击「重新连接」，真实状态恢复为未登录。 |
| 受控 RPC 回复          | 在后台 Electron 拦截工蜂状态回复。切换至 Ubuntu 后释放迟到的 Windows 回复，当前账号保留。无法确认来源时无探测。CLI 版本不兼容显示安装入口，手动重新检查读取更新后的状态。                                                                                                |

## 截图中的「未找到 CLI」

截图中的范围为本地 Windows、主机操作系统。当前 Windows 用户 PATH 的已保存配置包含工蜂目录，终端 `gongfeng --version` 返回 0.5.0。旧实现只读取进程继承的 PATH。独立进程将 PATH 缩减为 `System32` 后，旧实现返回 `cli-missing`，修改后在同一条件下识别 CLI 0.5.0。当前构建冷启动也会通过其他预检补齐 PATH，因此后台 Electron 复验在初始化后将测试主进程的 PATH 缩减为 `System32`，再检查集成卡片。工蜂读取 Windows 已保存的 PATH 合并到本次请求的环境副本，继续通过原有可信路径检查。复验确认主进程 PATH 仍保持缩减状态，同时真实账号与终端吻合。原截图产生时的进程环境没有留档。

## 复现

从目标工作树运行以下 PowerShell 命令。`.tmp/gongfeng-07` 内含本地 Playwright 启动器、日志和独立构建。`local` 使用当前 Windows CLI 的登录，`pair` 在本机开启独立回环服务器，`controlled` 仅控制 CLI 回复。测试不调用登录命令。

```powershell
$env:ORCA_BACKGROUND_LAUNCH = '1'
$env:VITE_EXPOSE_STORE = 'true'
$stage = (Resolve-Path .tmp/gongfeng-07).Path
timeout 900 pnpm build:electron-vite --outDir "$stage/build"
timeout 900 pnpm exec tsx .tmp/gongfeng-07/verify.mts local
timeout 900 pnpm exec tsx .tmp/gongfeng-07/verify.mts pair
timeout 900 pnpm exec tsx .tmp/gongfeng-07/verify.mts controlled
timeout 900 pnpm check:changed --base=HEAD
```

## 检查结果

独立 Electron 构建通过，三组 CDP 验收均退出 0。`timeout 900 pnpm check:changed --base=HEAD` 通过 40 项检查，包括相关单测、类型检查和本地化检查，用时 68.3 秒。日志保存在 `.tmp/gongfeng-07/` 的 `gate-verified.log`、`local-verified.log`、`pair-verified.log` 和 `controlled-verified.log`。

## 审查修复复验

使用实际账户范围 RPC、参数校验和 WSL 保护代码，控制发行版运行状态与来宾进程边界。直接 Ubuntu 范围和配对仓库在 WSL 停止时返回 `wsl-stopped`，来宾进程调用数为零。Ubuntu UNC 仓库保存 Windows 运行偏好时仍解析为 Ubuntu。Ubuntu UNC 与 Debian 偏好冲突时，状态探测被拒绝。对显示中的 Ubuntu 范围重新检查可执行一次显式探测。若配对端项目在点击前改成 Debian，则返回 `identity-mismatch`，也没有来宾进程调用。

冻结候选 `56ba5cbd43` 通过 8 项独立受控验证。Windows 仓库打开位于 Ubuntu 的关联工作树时，所属端依据真实登记工作树解析到 Ubuntu，并拒绝伪造 ID、仓库或宿主不匹配的请求。打开设置的点击也不会让后台传输携带唤醒许可。对同一宿主重连成功后，卡片被动探测一次。切换宿主后，迟到的重连结果没有发出额外请求。最终候选通过仓库门禁的 44 项检查。[门禁日志](../../../.tmp/gongfeng-final-reviewed-gate.log)

同一候选的后台 Electron 构建和两组 1365 × 900 桌面验收均退出 0。本机 Windows 卡片读取到与真实 CLI 一致的账户并支持键盘重新检查。独立配置的同机回环配对显示已安装但未登录，活动配对项目的账号范围优先于设置选择的本机。Tasks 恢复入口也能通过真实配对 RPC 找到来源项目。[本机日志](../../../.tmp/gongfeng-07-review-native/reviewed-native.log) · [配对日志](../../../.tmp/gongfeng-07-review-native/reviewed-pair.log)

## 未覆盖的现场环境

- 原生 macOS、Linux 和独立物理配对主机。
- 真实 Ubuntu 登录成功、不同 Windows 系统用户下的配对登录、重新配对到另一台机器，以及实际执行 Token 登录命令。
- 配对项目范围由所属服务器确认。缺少范围查询方法的旧 Orca 服务端会提示更新。无法确认归属或文件夹与项目的路径指向不同执行环境时，会提示范围不可用。
