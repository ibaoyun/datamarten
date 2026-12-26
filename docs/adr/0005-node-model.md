# ADR-0005: 节点模型与分层

- 状态：Accepted
- 日期：2026-12-04

## 背景

dataC 的任务/流程/节点/参数模型经过实践验证，扩展性好，但实现上把领域模型、UI 表单、命令生成和持久化混在一起（如 `LftDataNode`、`CommandFragment`、ffmpeg 大节点），不利于 AI 识别与 Node 重写。

## 决策

保留领域概念，重写实现：

- 保留：Task → Workflow → Node → Param；`nodes` + `connections` + slots；参数树与 `valueRef` / `defaultValueRef`；输入/输出/属性三段式；RunContext；errorAction / resumeAction；节点版本与迁移。
- 分层：domain / contracts / executors / engine / adapters / UI 分离；domain 纯 TS，无 UI/IO。
- **Node = 能力定义 + 执行绑定**，不是表单、命令、持久化的混合体。
- UI 信息（widget、options、visible）与领域契约分开；序列化使用 schema + 版本迁移。
- typeKey 使用语义名（`ffmpeg.transcode`、`browser.click`），保留旧 GUID 映射。
- 粒度：预置原子节点优先；复杂确定性步骤用受约束的脚本节点；开放式步骤用 agent 节点；高频脚本沉淀为预置能力。避免 ffmpeg 式万能节点。
- 脚本节点要求：JSON stdin/stdout、明确输出契约、超时、资源限制、权限声明、错误结构化、代码可 diff。

## 后果

- 正面：同一节点模型同时服务人工编辑、AI 生成、CLI/API 调用。
- 正面：能力目录可直接从 NodeType 生成。
- 负面：迁移节点时需要重新定义契约，不能照搬 Flutter 实现。
- 约束：节点交付必须包含能力契约、语义目录、示例和测试。

## 备选方案

- 原样移植现有节点实现：快，但会把 UI/命令耦合带进 Node，AI 仍然难以识别。
- 全部拆成最小函数：粒度过细，工具选择成本上升。
