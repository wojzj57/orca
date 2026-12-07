# 后端复核 #7、#8

## #7 混合 remote 与旧配对宿主

目录探针从 `git remote -v` 选择项目身份时优先取 `upstream`。Forge 用 `origin` 判断工蜂。原 renderer 把目录记录里的任一工蜂 URL 当作强制条件，随后拒收宿主返回的 GitHub 或 GitLab 评审。反向配置则可能让旧宿主进入 GitHub 查询。

正常读取、创建资格和普通创建均按所属宿主分派。目录选中 `origin` 时使用它的远端身份，选中其他 remote 时使用宿主附带的 `originCanonicalKey`。旧目录缺少这两项证据时，支持工蜂的宿主自行分派。旧宿主通过 `git.remoteCommitUrl` 返回与请求提交匹配的公开 GitHub、GitLab 或 Bitbucket 链接，才能继续旧评审操作。显式工蜂关联还须通过绑定能力验证。

在当前树的 `.tmp/gongfeng-review-routing-proof/origin-wTfnk5/` 创建了三个未联网的本地 Git 仓。实际执行 `git remote -v`、`deriveGitRemoteIdentity` 和旧服务端实现 `getRemoteCommitUrl` 得到如下结果。

| origin      | upstream    | 目录选中的 remote | 旧接口生成的链接主机 |
| ----------- | ----------- | ----------------- | -------------------- |
| github.com  | git.woa.com | upstream          | github.com           |
| gitlab.com  | git.woa.com | upstream          | gitlab.com           |
| git.woa.com | github.com  | upstream          | null                 |

真实 Git 输入使用本地合成的仓库配置。配对宿主的能力和传输响应使用隔离夹具。旧宿主探针可为公共 GitHub、GitLab、Bitbucket 生成链接。旧宿主遇到混合自托管 remote 且目录只有 upstream、旧接口又无法证明 origin 时，返回宿主不支持；升级宿主后由 Forge 判定。已标明 origin 的 Bitbucket、Azure DevOps、Gitea 继续走现有 provider 入口。

### 冻结树 80bd1136 的自托管 GitLab 复验

用 `node .notes/gongfeng-cli/validation/checks/legacy-origin-proof.cjs` 回放引入工蜂前的宿主版本 `003379d77493`。脚本使用该版的远端目录解析器、提交链接构造器和 GitLab 项目标识解析器。旧 Git URL RPC 只有 `git.remoteCommitUrl` 和 `git.remoteFileUrl`。前者只为上述三个公开站点生成链接。后者可选择仓库中的其他 remote。`repo.checkCloneTarget` 读取原始 Git 配置，无法提供宿主改写后的 origin。

旧宿主能识别已认证的 `gitlab.example.test` 项目，但与工蜂 upstream 混用时，它发出的目录行只有 upstream，提交链接为 `null`。保持两个原始 URL 不变，用宿主 Git 的 `insteadOf` 将 origin 改写到工蜂后，同一目录行和同一空链接对应了另一个实际 origin。交换 GitLab 和工蜂两个 remote 再次验证了空链接。两种 origin 无法区分时，读取、创建资格以及普通和 stacked 创建请求都停在原宿主的能力检查，实际发出的评审 RPC 为 0。

同一宿主提供权威的自托管 GitLab origin 身份时，旧版的读、资格和普通创建均可继续。升级、重新连接后，支持工蜂的宿主即使收到旧目录行也能恢复 GitLab 资格。普通 Git 使用系统 Git 直接传输，脚本在仅允许 `file` 协议的本地仓完成 push、fetch 和快进 pull，并核对两边提交一致。

定向 Vitest 使用 `config/vitest.config.ts` 执行 `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review.test.ts`，本轮 26 项通过。另用工作树内的 `.tmp/gongfeng-review-routing-proof/legacy-surface.config.ts` 渲染正常 Checks 空面板并读取创建菜单，分别输入读取拒绝和资格拒绝，中英文 2 项均显示更新 Orca、重新连接的提示。13 个相关文件通过 `oxfmt --check` 和 `oxlint --type-aware --no-ignore`，含旧端回放脚本。定向 `tsc -p .tmp/gongfeng-review-routing-proof/tsconfig-legacy-origin.json --noEmit` 通过。真实配对设备和托管服务未参与本次验证。

## #8 配对创建回包丢失

原路径在发出请求前验证宿主能力，发出后直接抛出传输错误。修复后，工蜂创建需要 `gongfeng.bound-review.v1` 和表单的项目、推送分支及提交身份。提交绑定配对版本和 runtime ID，发送前拒绝可以正常返回。已发送但结果未知时，仅用原宿主的创建资格读取核对项目、源、目标、提交和 MR 身份；尚未确认的重复点击继续走只读确认。明确指定的项目 owner 已移除时，普通和 stacked 创建都停止。旧调用方省略 owner 的本地创建继续生效。

隔离夹具先保存 MR，再让写请求丢失回包。两次并发创建与随后一次手动重试共发出 **1 次创建、2 次只读查询**。第一次查询返回另一项目同号 MR，界面得到 `creation_unconfirmed`；第二次返回原项目、IID 8、全局 ID 401，结果携带完整关联身份。另一组夹具在确认读取过程中替换配对，旧结果保持待确认，重试也没有对替代宿主写入。显式 owner 消失的普通和 stacked 请求均为 0 次创建。

## 冻结树初次复现和结果

- `ORCA_BACKGROUND_LAUNCH=1 pnpm test src/renderer/src/store/slices/hosted-review/paired-gongfeng-review.test.ts --maxWorkers=2` 运行 13 项，全部通过。
- 定向 TypeScript 项目 `.tmp/gongfeng-review-routing-proof/tsconfig.json` 对变更入口及其传递依赖执行 `tsc --noEmit`，退出码为 0。
- 七个相关 TypeScript 文件通过 `oxlint` 和 `oxfmt --check`，两个 locale 的 JSON 与文案键均实际读取通过。

实现与证据路径如下。

- `src/renderer/src/store/slices/hosted-review/hosted-review-origin.ts`
- `src/renderer/src/store/slices/hosted-review/hosted-review.ts`
- `src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts`
- `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts`
- `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review.test.ts`
- `src/renderer/src/components/right-sidebar/source-control/review/use-hosted-review-provider-hint.ts`
- `src/renderer/src/components/right-sidebar/hosted-review/provider-actions/hosted-review-create-failure-copy.ts`
- `src/renderer/src/i18n/locales/en.json`
- `src/renderer/src/i18n/locales/zh.json`

## Windows RC2 本地化复核

原始证据保留在 `.tmp/gongfeng-qa/windows-rc2.log` 第 73–82、104–110 行。日志列出六处直接返回英文的错误和四个失去引用的资源键。

| 创建结果                   | 使用的资源键                                                                     |
| -------------------------- | -------------------------------------------------------------------------------- |
| 仓库宿主不可用             | `sourceControl.gongfengReview04.hostUnavailable`                                 |
| 工蜂仓请求堆叠式评审       | `sourceControl.createReviewFailure.stacked.stackGithubOnly`                      |
| 写入回包丢失，尚待确认     | `sourceControl.gongfengReview04.creationUnconfirmed`                             |
| 在原仓库确认 MR 已存在     | `sourceControl.createReviewFailure.existingReview`，其中评审名称也按当前语言取值 |
| 未能验证待提交的分支和项目 | `sourceControl.gongfengReview04.refreshBeforeCreate`                             |
| 宿主需要升级               | `gongfengIntegration.updateHost`                                                 |

本次给英文及简体中文各增加 `hostUnavailable` 和 `refreshBeforeCreate` 两个键。上述六种结果在返回时取当前 renderer 语言。等待确认期间保存的是 MR 身份，重试时重新生成回执。原有 `code`、`reason` 和已有 MR 的编号与链接继续透传。

共用回执在其他提供商已有编号时使用 `auto.components.right.sidebar.SourceControl.eef5446523`。11 份 locale 均保留了该语言的既有语序。其余三个未引用键 `auto.components.right.sidebar.ChecksPanel.b6ce28da5b`、`cf9e69f3be` 和 `192e686e57` 已从同一批 locale 各删除一次，共删除 33 个条目。逐键搜索未发现对应覆盖项。`pnpm sync:localization-runtime-catalog` 重新生成启动时所需的英文资源。与修改前的本地快照按键值对比，恰好移除上述四条，其余键值相同。复用的第四条由调用点的内联英文提供。

### 修改路径

- `src/renderer/src/store/slices/hosted-review/hosted-review-creation.ts`
- `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review-creation.ts`
- `src/renderer/src/store/slices/hosted-review/gongfeng-creation-receipt.ts`
- `src/renderer/src/store/slices/hosted-review/paired-gongfeng-review.test.ts`
- `src/renderer/src/components/right-sidebar/hosted-review/creation/hosted-review-receipt.ts`
- `src/renderer/src/i18n/en-runtime-required.json`
- `src/renderer/src/i18n/locales/{de,en,es,fr,ja,ko,pt,ru,tr,zh,zh-Hant}.json`

### 定向验证

- `pnpm verify:localization-coverage` 通过，72 个已有豁免。
- `pnpm verify:localization-extraction` 提取 25,122 个键，未在源码任何位置命名的键为 0，内联默认值与英文目录不符的键为 0。
- `pnpm verify:localization-catalogs` 核对了 28,549 处引用及 25,977 个英文条目，其中 3,127 条需随启动包分发。检测到的其他语种覆盖率缺口均按仓库现行规则报告。
- `ORCA_BACKGROUND_LAUNCH=1 pnpm test src/renderer/src/store/slices/hosted-review/paired-gongfeng-review.test.ts --maxWorkers=2` 于本机 05:14 运行，23/23 通过。丢失回包夹具在首次返回后将 renderer 切换为简体中文，重试结果与已加载的简体中文资源相同。两次结果均为 `unknown_completion/creation_unconfirmed`，全程一次创建、一次只读查询。
- `oxfmt --check` 核对 18 个文件，含上述源码、测试、目录和本报告。配对创建模块保留原加载方式。store 初始化和完整候选门禁由 Epic 与 QA 在冻结树另行验收。
