# 01 · CLI 运行时、项目身份与 RPC

负责人为 Runtime 开发会话。零前置，先交付接口，消费者可以并行。目标是每项工蜂操作都在项目所属执行者的 CLI 登录下运行。

- 主责 `src/shared/gongfeng/`、`src/main/gongfeng/`、工蜂 RPC 参数/方法和注册、renderer 薄客户端 `src/renderer/src/runtime/repository-gongfeng/`；必要的 preload/IPC、RPC method classification、生成类型及能力兼容归本工单。全局 UI、Tasks、Forge、Checks 页面由其他工单负责。
- 首次产出导出约定并告知 Epic。以 `src/shared/gongfeng/gongfeng-contracts.ts`、`src/main/gongfeng/gongfeng-client.ts`、`src/renderer/src/runtime/repository-gongfeng/gongfeng-client.ts` 为入口。提供 `getGongfengStatus`、`listGongfengItems` 和 `getGongfengChecks` 等类型化方法；给 Forge 提供当前分支查询及创建所需的项目、MR 列表/按全局 ID 详情、源分支 head、MR 创建等底层已校验调用。查重/资格等领域逻辑由 04 负责。RPC 使用既有 repo 选择器、明确执行范围和能力检测。与 02/03/04/05 约定具体参数、返回、异常、导入路径，写入本地 `runtime-contract.md` 后尽早通知 Epic。
- 输入固定为 git.woa.com；解析 HTTPS/SSH/SCP 及嵌套组，完整保留项目路径；避免信任来自仓库的可执行文件或 .gongfeng.json。在确切的原生/WSL/配对目标内解析可执行路径及执行用户。调用走真实参数向量、固定站点、--json、分页和容量/超时限制。只返回裁剪后的标识、展示字段、状态或分类错误，不返回原始 CLI 数据。创建只通过既有 hosted review 用户主动路径，不能从任意 renderer 请求拼 argv。
- 实测目标只允许 light-peak。验证 --version、user me、项目元数据、两类列表、分支 commit.id 与状态数组；账号和仓库错误各自分类。权限/路由、路径或解析若有易隐性退化的边界只添加少量真实代码测试。确认来宾、配对缺 CLI / 旧协议 / 断线不能落回桌面。漏测平台明确记录。

仅在当前 gongfeng-cli 工作区本地操作；同一工作树另有开发者，保留他人的改动。阅读 ../design.md、../cnb-baseline.md 及根 AGENTS.md。禁止远端写入、推送、外部发布、创建 Issue/MR、操作 .tmp/gongfeng-acceptance-* 和旧 CNB 树。可以在本机演示自己的新代码；真实平台仅限 light-peak 的只读操作，输出契约及脱敏统计。按责任修改代码，不提交，局部验证后报告真实文件及缺口。公共文件的冲突、契约变化交给 Epic 协调者。
