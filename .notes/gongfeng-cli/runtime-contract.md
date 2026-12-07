# 工蜂运行时导出约定

类型位于 `src/shared/gongfeng/gongfeng-contracts.ts`。所有展示字段及错误码以这个文件为准。

普通读取的能力为 `gongfeng.read.v1`。配对桌面的显式 MR 关联和创建使用 `gongfeng.bound-review.v1` 承载项目身份，旧端无法核对绑定时会提示升级。绑定类型见 `src/shared/gongfeng/gongfeng-review-binding.ts`。所有者执行的项目和列表读取可附带 `scope`，供 Tasks 将失败恢复到实际运行的主机及发行版，旧端没有此字段时需手动确认范围。

支持 `gongfeng.guarded-read.v1` 的 owner 会在自动读取项目、列表和 Checks 时确认工蜂 CLI 所在 WSL 来宾已运行。Git 在 Windows 上执行、checkout 使用盘符路径时也按 CLI 的来宾核验。停止或无法确认时不会因挂载页面、轮询或重开面板启动来宾；用户显式刷新可以启动所选环境。旧配对端缺这个能力时，显式刷新才会发送相应请求。

集成设置使用 `gongfeng.account-scope.v1` 的 `gongfeng.accountScope`。仓库所属运行时用与 Tasks 相同的规则解析账户范围，并返回该范围的 CLI 登录状态。如果请求携带已登记工作树的 ID，所属端先核对工作树的仓库和宿主，再使用登记路径解析范围。被动探测在配对传输和 CLI 执行两处都禁止唤醒 WSL，来宾已停止时返回 `wsl-stopped`。显式重新检查携带卡片显示的范围，所属端先确认它仍与当前仓库或工作树一致，再允许启动发行版。如果配对端缺少新能力，只有未指定仓库的原生账户能走旧 `gongfeng.status`。

## Renderer

`src/renderer/src/runtime/repository-gongfeng/gongfeng-client.ts` 导出以下异步函数。每个函数都返回 `Promise<GongfengResult<T>>`。失败分支使用 `error` 分类；空列表是成功值。仓库参数采用既有 `ForgeRepoSelector`，调用方必须传入仓库所属 host（本机为 `local`）或 sourceContext.hostId，以及所属 runtime 的 repoId。文件夹内选中具体子仓的登记 ID。页面切换后由页面丢弃迟到结果。

| 消费者 | 方法                                                                               | T                            |
| ------ | ---------------------------------------------------------------------------------- | ---------------------------- |
| 02     | `getGongfengStatus(target: RuntimeClientTarget, scope: GongfengScope)`             | `GongfengStatus`             |
| 03     | `getGongfengProject(selector: ForgeRepoSelector)`                                  | `GongfengProject`            |
| 03     | `listGongfengItems(selector: ForgeRepoSelector, options: GongfengListOptions)`     | `GongfengPage<GongfengItem>` |
| 05     | `getGongfengChecks(selector: ForgeRepoSelector, identity: GongfengChecksIdentity)` | `GongfengChecks`             |

页码从 1 开始，最多 1000 页，每页 1–100 条。Issue 可用 opened、closed、all；MR 另有 merged。满页返回 hasNextPage。Checks 在所属 runtime 复核目标项目、详情 ID/iid 和源身份，读远端源分支 head 后按 SHA 取 statuses。04 把上述 identity 提供给 05。02 可复用 `host.wsl.listDistros` 或既有目标发行版目录。MR 返回可验证时带可选 headSha 与 updatedAt；关闭或合并后缺少历史 head 证据，Checks 返回 identity-mismatch。

## Main / Forge

`src/main/gongfeng/gongfeng-client.ts` 导出以下异步函数，均以既有 `ForgeProviderRepositoryContext` 为第一参数。失败抛出 `GongfengError`，其 `code: GongfengErrorCode`，禁止向 UI 传底层异常。项目路径来自本端校验的 Git remote。针对特殊 push remote，04 可以将所选 URL 传给共享 `parseGongfengRemote(url): string | null`（从 `src/shared/gongfeng/gongfeng-remote.ts` 导入），并传给 getGongfengProject 的可选 projectPath。只有 main 可以指定 projectPath。

| 方法（省略第一参数 context）                                                                                                                    | 成功结果                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `getGongfengProject(context, projectPath?: string)`                                                                                             | `GongfengProject`，默认解析 origin |
| `listGongfengMrs(context, project: GongfengProject, options: {state: GongfengItemState; page: number; perPage: number})`                        | `GongfengPage<GongfengMr>`         |
| `getGongfengMr(context, project: GongfengProject, globalId: number)`                                                                            | `GongfengMr`                       |
| `getGongfengBranchHead(context, projectId: number, branch: string)`                                                                             | 完整 SHA 字符串                    |
| `createGongfengMr(context, project: GongfengProject, input: {sourceBranch: string; targetBranch: string; title: string; description?: string})` | `GongfengMr`                       |

创建仅供既有 hostedReview.create 的主进程提供商使用。创建前的字段检查、CLI 初始化及项目验证失败会抛出 `gongfeng-error.ts` 的 `GongfengBeforeCreateError`，保留分类码。创建命令执行后结果不明须重新读取列表确认。运行时不会重发。三个项目读取使用 workspace 权限。旧状态探测和新的账户范围查询使用 accounts-admin 权限，限可信桌面客户端。

## 01 本地验收

| 环境                                               | 结果                                                                                                                                                                                                                                                                   |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows 原生，真实 CLI 与 `grimeszhang/light-peak` | `--version` 为 0.5.0，`user me` 返回有效账号标识。通过主进程入口读取本地测试仓的 origin，项目路径相符。opened Issue、opened MR 和默认分支 head 的 commit-status 各有 0 条。远端 `branch show` 返回 40 位完整 SHA。                                                     |
| 协调者创建测试 MR 后的同仓只读复查                 | 工蜂 0.5.0 显式传 `--state all` 返回 0 条。省略该参数后，Tasks 和 Forge 的 all 均读到 1 条，按全局 ID 取得的详情与列表的 ID/iid 均一致。对该 MR 的真实 Checks 请求取得源分支 40 位 head 与空检查数组。关闭后 all 的复查交由执行关闭的根协调者。                        |
| Windows 独立空用户配置、同项目不存在的分支         | 前者返回 `signed-out`，后者返回 `not-found`。运行时只交付分类。                                                                                                                                                                                                        |
| 本机 Ubuntu WSL                                    | 从登记目录选择 Ubuntu，来宾缺工蜂 Linux CLI，返回 `cli-missing`。同一时刻桌面用户已连接。WSL 使用发行版默认用户的登录 PATH 查找 Linux ELF，再用 `--exec` 和该用户名执行。                                                                                              |
| 配对边界与权限                                     | 受控传输样本覆盖旧能力、离线、远端缺 CLI、请求期间的配对替换。真实 renderer 客户端分别返回 `unsupported-runtime`、`disconnected`、`cli-missing`、`disconnected`。权限表拒绝手机调用这四个新增 RPC，接受已配对桌面的相应权限。纯 SSH 仓库操作返回 `unsupported-scope`。 |
| 仓库内局部检查                                     | Node 类型检查通过。Web 类型检查曾通过；04:12 最后一次复查只报告 05 正在编辑的 `parent-pr-checks-rows.ts:23` 中有未用导入。远端地址、MR/检查身份、配对账户边界三项回归测试及既有 RPC 注册分区测试全部通过。                                                             |

本工单未在 macOS、原生 Linux、已登录的 WSL 或两台物理配对机上实测。非空检查解析使用受控输入。创建、关闭及界面端到端验收由根协调者记录。

当前工作树的本机复查入口为 `node .tmp/01-gongfeng-runtime-proof/live.cjs`。脚本在该临时目录内生成独立测试仓和空用户配置，并只读访问工蜂。
