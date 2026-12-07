# 02 · Integrations 工蜂连接卡片

负责人为 Integrations 开发会话。01 的 getGongfengStatus 为联调依赖；可先沿原生 Review providers 卡片实现。

- 主责 `components/settings/integrations/IntegrationsPane.tsx`、`integrations-search.ts`、`components/integrations/source-control/gongfeng-*`（相对 src/renderer/src）、工蜂卡片专用的范围选择/状态文案。复用已有组件和账户/主机选择器。共享客户端归 01；任务可见性归 03。公共本地化只添加本工单键，并与同时修改者协调。
- 不依赖打开项目，无项目也可检查当前选择的本机、可用 WSL、配对环境；现有 Scope control 的 Remote Servers 导航不代表已选 WSL。可对照旧树 cnb-account-scope-options.ts 和 cnb-integration-card.tsx；要验证无项目选择可用发行版及对应实际 OS 用户，明确所选范围/实际账号。复查使用 01 客户端，丢弃切换/断线之前返回的结果。显示已连接、CLI 不可用或版本不兼容、未登录/无权、网络或老服务错误及可执行恢复。按 design.md 的终端命令完成 studyzy/gongfeng-cli 登录，Orca 没有 token 输入框。
- 格式遵循 STYLEGUIDE、shadcn、原生 card shell 和可访问操作。有搜索入口，切换状态不能泄漏原账户。以 1365 × 900 的可复现状态验证卡片，并报告无项目、断线/不可用、已连接的覆盖。若需要整体验证，由 Epic 统一启动隐藏 Electron，勿打开可见窗口。

仅在当前 gongfeng-cli 工作区本地操作；同一工作树另有开发者，保留他人的改动。阅读 ../design.md、../cnb-baseline.md 及根 AGENTS.md。禁止远端写入、推送、外部发布、创建 Issue/MR、操作 .tmp/gongfeng-acceptance-* 和旧 CNB 树。可以在本机演示自己的新代码；真实平台仅限 light-peak 的只读操作，输出契约及脱敏统计。按责任修改代码，不提交，局部验证后报告真实文件及缺口。公共文件的冲突、契约变化交给 Epic 协调者。
