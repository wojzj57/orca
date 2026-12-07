# 工单 02 · 工蜂连接卡片

Settings → Integrations → Review providers 已接入工蜂卡片。进入页面后会检查所选主机的 CLI 账号，也可在卡片内切换主机或 WSL 发行版并复查。成功时显示工蜂用户名、实际系统用户和 CLI 版本。无项目时可以操作。

## 本机实测

使用 1365 × 900 的无头 Chromium 渲染真实 IntegrationsPane，并通过本地测试传输将卡片的状态调用接入 01 的主进程实现。Windows 原生 CLI 0.5.0 的只读账号探测成功，页面显示的账号、系统用户和版本与实际返回一致，系统用户也与 Windows 当前执行用户一致。切换到真实发行版目录中的 Ubuntu 后，页面清除了 Windows 身份，显示来宾 CLI 缺失。本次仅保存字段匹配结果，截图中未记录真实账号。[Ubuntu 来宾缺少 CLI，深色，真实 CLI 返回的组件截图](ubuntu-live-cli-missing-dark.png)

## 受控界面验证

下表中的截图均使用组件 fixture 的模拟账号或状态。截图尺寸均为 1365 × 900。

| 情形            | 已验证行为                                                                                                                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 无项目与搜索    | 仓库数量为零，无活动工作区。中文名、英文名和站点域名均指向工蜂行，连接后可复查。[无项目已连接](no-project-connected.png)                                                                                                   |
| 本机与 WSL 切换 | Windows 复查进行中切到 Ubuntu。旧请求返回后，卡片仍显示来宾账号和系统用户。[WSL 已连接](wsl-connected.png)                                                                                                                 |
| 配对环境        | 所选配对端可探测其自身的 WSL 发行版。配对端断线或相同 ID 重新配对后，未完成的旧请求不能恢复上个账号。纯 SSH 目标显示不可用，未发起本机探测。[配对端 WSL](paired-wsl-connected.png) · [配对端断线](paired-disconnected.png) |
| 登录说明        | PowerShell 7 和 Bash 命令均使用隐藏输入。可用键盘切换发行版、复制登录命令和重新检查。[PowerShell 7](windows-signed-out.png) · [Bash](wsl-signed-out.png)                                                                   |
| 恢复提示        | 已检查 CLI 缺失和版本不兼容、未登录、无权限、网络错误、超时、旧服务以及无效响应的独立展示或恢复提示。[CLI 缺失](cli-missing.png)                                                                                           |

## 复现与文件

在本工作树运行下列 PowerShell 命令可复现组件截图与 1365 × 900 交互验证。第二个命令使用模拟状态，第三个命令需要 Windows 本机已登录 CLI 及缺少该 CLI 的 Ubuntu 来宾。

```powershell
$env:ORCA_BACKGROUND_LAUNCH = '1'
timeout 900 pnpm fixtures:shot 'integrations/source-control/gongfeng-integration-card:noProject' --theme light
timeout 900 node .tmp/gongfeng-integrations/check-card.mjs
timeout 900 pnpm exec tsx .tmp/gongfeng-integrations/check-live.ts
```

本工单的改动均在 `src/renderer/src/` 下。

- `components/settings/integrations/IntegrationsPane.tsx`、`integrations-search.ts` 注册卡片及搜索结果。
- `components/integrations/source-control/` 中的 `gongfeng-account-scope.ts`、`gongfeng-connection.ts` 选择目标、调用共享客户端并隔离请求结果。
- 同目录下的 `gongfeng-integration-card.tsx`、`gongfeng-integration-status.ts`、`gongfeng-login-command.tsx` 渲染状态、恢复操作和终端命令；`gongfeng-integration-card.fixture.tsx` 提供可复现页面。
- `i18n/locales/en.json`、`i18n/locales/zh.json` 增加本工单命名空间 `gongfengIntegration`，代码引用与两份目录的 30 个键已核对。

八个 TS/TSX 文件通过 oxfmt 与 oxlint，`pnpm tc:web` 通过。独立物理配对机、macOS 及真实 WSL 登录成功仍是本工单的环境缺口。完整隐藏 Electron 窗口及真实平台验收由 Epic 单独记录。

### 从 Tasks 回到失败项目的登录环境

在 1365 × 900 的受控界面中点击 Tasks 的登录恢复入口，设置页的首次账号读取分别到达配对主机的 Debian 和原生环境。旧运行时缺少环境信息时，用户选择前没有账号探测；退出恢复入口后，普通全局设置重新使用本机。运行时仅在已确认仓库所有者时返回可选范围。[请求计数](recovery.json) · [配对发行版的卡片](recovery-paired-wsl.png)
