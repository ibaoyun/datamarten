# DataMarten 2.0（Loom）

Loom 是 **DataMarten** 的 2.0 升级周期。架构采用 **kernel-first**：任务与工作流是独立内核，DeepSeek Harness 是第一个可替换的 AgentRuntime 适配器；UI 使用 Flutter Web，通过 iframe 放入 Harness 主面板，也可独立运行。

## 基本信息

| 项目 | 值 |
|---|---|
| 产品名 | **DataMarten** |
| 代号 | Loom（织机：自然语言是线，流程是布） |
| 版本基线 | `1.0.0` |
| 起点 | `master` @ `439fcf1`，tag `v2026.12.04_141` |
| 架构 | Kernel-first：core 不依赖 Harness；Harness 是第一个 AgentRuntime 适配器 |
| UI | Flutter Web + iframe（Harness 薄插件） |
| Node 底座 | [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) @ `841f76d`（`dsh-v0.2.3-alpha.3`，MIT） |
| npm scope | `@datamarten/*` |

## 文档索引

- [plan.md](plan.md) — 小粒度开发计划（Phase 0–7，WP 清单）
- [architecture.md](architecture.md) — 内核、端口、适配器、运行形态
- [migration-map.md](migration-map.md) — Flutter 模块到 Node 包的迁移对照
- [adr/](adr/) — 架构决策记录（kernel-first、UI、AI 契约、部署、节点模型）

## 原则

1. **内核优先**：`@datamarten/core` 不依赖 `@deepseek-ai/*`，可独立运行。
2. **Harness 可替换**：Harness 是第一个 AgentRuntime 适配器，不是地基。
3. **Flutter Web**：编辑器源码位于 `flutter/`，可独立构建和部署。
4. **独立仓库**：DataMarten 包、Flutter 编辑器、契约与工具链都在本仓库内。
5. **契约通信**：UI、内核、适配器之间只通过契约交互，不共享实现。
6. **小粒度交付**：每个 WP 独立验收、独立提交，不做大爆炸式重写。
