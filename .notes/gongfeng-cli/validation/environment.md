# 工蜂首版的本机验收环境

2026-12-05，当前 Windows 工作区。现场平台写入由根协调者记入 [真实仓库验收](live-acceptance.md)。这里记录开发与桌面验证的执行环境。

| 执行范围              | 操作                                                                                             | 当前证据                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 已登录的 Windows 用户 | 运行 0.5.0 的 user me、项目详情、Issue、MR、branch show 与 commit-status                         | 账号可用，目标仓路径匹配；起初两类列表与默认 head 的检查均为空。详见 [CLI 记录](../cnb-baseline.md)。                                                        |
| Windows 空 HOME       | 将一个新建空目录设为此子进程的 HOME、USERPROFILE 和 cwd，重试同一站点的 user me                  | 退出 1、认证分类，未返回身份。该环境可复现无项目、已装 CLI 而未登录的界面。                                                                                  |
| 本机 WSL Ubuntu       | 在 Ubuntu 的默认 Linux 用户内实际探测 gongfeng 可执行文件。                                      | 该发行版已登记，命令探测退出 127；适合实际验证 WSL 的「缺少 CLI」状态。Native 的现有认证不能据此标记 Ubuntu 已连接。                                         |
| 隐藏 Electron         | 根协调者确认 AGENTS.md 中指定的 electron 技能在本机缺失，可用仓库原生测试夹具和 Playwright CDP。 | 使用 tests/e2e/desktop/electron-fixtures/orca-app.ts、ORCA_BACKGROUND_LAUNCH=1、隔离 HOME 和固定 1365 × 900。通过截图前额外检查所有 BrowserWindow 均不可见。 |

根协调者另在同一台 Windows 主机启动独立的隐藏 `--serve`。桌面实际配对、发现 `gongfeng.read.v1`，并读到独立配置的 `signed-out`；同时本机 CLI 已登录。详见[真实配对和平台验收](live-acceptance.md)。原生 Linux、macOS、独立物理机、真实非空日志及第三方检查页面仍缺现场样本。

手机端已对实际 buildMobileCreatePrAction 和 buildWorkspaceDetailLinks 执行本地验证。向可创建的宿主结果传入工蜂后，动作不可用且触发时写回调为 0 次。五个原有提供商各触发 1 次；受控工蜂 MR 所得提供商、iid 和网页链接与输入匹配。此项为本地逻辑验证。
