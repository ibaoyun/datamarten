# ADR-0001: Kernel-first 架构

- 状态：Accepted
- 日期：2026-12-04

## 背景

DataMarten 以 DeepSeek Harness 为 Node.js 底座。Harness 处于 alpha，接口可能变化；未来也可能替换或并存其他 agent 框架。任务与工作流是产品的核心资产，不能绑定在单一 agent 框架上。

## 决策

采用 kernel-first（六边形架构）：

- `@datamarten/core` 承载 Task / Workflow / Node / Param / 引擎 / 运行状态 / 能力目录 / 契约 / 持久化。
- core **不得依赖 `@deepseek-ai/*`**，用依赖检查强制。
- Harness 作为第一个 `AgentRuntime` 适配器；未来可替换或新增其他适配器。
- 内核可独立运行（standalone），也可被 Harness 宿主加载。
- 跨框架工具接口使用 MCP；Harness 原生适配使用 Cordis 工具，复杂编辑可用 PTC。

## 后果

- 正面：Harness 升级、替换或不用 Harness，都不需要重写任务与工作流内核。
- 正面：同一内核支持独立运行、Harness 宿主、无头服务、外部 agent 调用。
- 负面：多一层端口抽象；需要维护适配器契约测试。
- 约束：core 不能为了方便直接 import Harness 类型或服务。

## 备选方案

- DataMarten 直接作为 Harness 插件：集成快，但内核与 Harness 生命周期绑死，长期不可替换。
- 完全独立、不接 Harness：失去现成的 agent loop / session / tool / preset，需要自建。
