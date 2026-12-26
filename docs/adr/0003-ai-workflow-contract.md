# ADR-0003: AI 编排工作流的契约

- 状态：Accepted
- 日期：2026-12-04

## 背景

AI 需要理解自然语言并修改工作流：改参数、增删节点、连接节点。若把操作拆成大量细粒度 CRUD 工具，调用次数多、中间状态易非法、难以回滚；仅靠 JSON Schema 也无法让模型理解“节点适合做什么”。

## 决策

分为“写路径”和“理解路径”：

### 写路径：事务化

- `workflow.read`（含 revision）
- `catalog.list/get/search`
- `workflow.validate`
- `workflow.apply_commands`（批量、原子、revision 校验）
- `workflow.run/run_node`
- `workflow.history/undo`

服务端校验参数 schema、连线/槽、引用路径；全部成功才提交；返回结构化错误供模型修复。

### 理解路径：语义 + 读模型 + 反馈

- 能力目录包含：title、description、whenToUse/whenNotToUse、inputs/outputs、examples、sideEffects、idempotent/retryable、cost、permissions、tags、version。
- 提供面向编排的精简读模型：语义 type、节点标题、引用关系、revision；不暴露持久化格式或 UI 状态。
- 编排规则与示例放入 skill/prompt：预置节点优先；确定性复杂用脚本节点；开放式用 agent 节点；循环用宏展开；改前 read、改后 validate。
- 反馈闭环：read → plan → propose → validate → repair → apply → run/dry-run → inspect → revise。

### 暴露方式

- Harness 原生：Cordis 工具；复杂编辑可用 PTC（`run_code` + 生成 SDK）。
- 跨框架：MCP resources + tools，提供同一组能力。

## 后果

- 正面：AI 修改安全、可回滚、可修复；同一套契约可用于 Harness 与其他框架。
- 负面：需要维护能力目录的语义质量与示例。
- 约束：节点交付时必须同时提供语义目录与示例，不能只交 schema。

## 备选方案

- 细粒度 CRUD 工具：实现简单，但调用爆炸、部分状态、回滚困难。
- 只做一次性“生成整图”工具：无法支持增量修改与修复。
