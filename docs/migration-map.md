# 迁移对照表

状态说明：`未开始` / `进行中` / `已切换` / `保留在 Flutter`。

> 具体先迁移哪些功能待定。本表先建立模块级映射，确定优先级后补充垂直切片。

| Flutter 模块 | 现状 | Node 目标 | 状态 |
|---|---|---|---|
| `lib/task/`、`lib/workflow/domain/` | 任务模型、WorkflowEngine、命令/事件总线 | `datamarten/packages/task-engine`（评估 Harness `packages/workflow`） | 未开始 |
| `lib/workflow/node/` | 各类流程节点 | `datamarten/packages/nodes-*` | 未开始 |
| `lib/workflow/node/cli/agent_browser/` | agent-browser 抓取 | `nodes-browser`（基于 Harness `packages/browser-use`） | 未开始 |
| `lib/workflow/node/llm/` | LLM 节点 | 评估 Harness `packages/llm` | 未开始 |
| `lib/dataset/` | DataRecord / DualSyncTable / SQLite | `datamarten/packages/dataset` | 未开始 |
| `lib/net/` | HTTP 客户端与端点管理 | 评估 Harness `packages/connector` / `api` | 未开始 |
| `lib/utils/`（Excel/PDF/ffmpeg） | 文件处理 | `datamarten/packages/nodes-office` | 未开始 |
| `lib/cli/`、`lib/core/datac_service.dart` | CLI + IPC + 服务门面 | `datamarten/packages/bridge` + `datamarten/apps/datamarten` | 未开始 |
| `lib/forms/`、`lib/widgets/` | UI | 保留在 Flutter（或后续评估 Harness desktop/web UI） | 保留在 Flutter |

## 垂直切片记录

确定优先级后，每完成一条链路在这里追加：入口、涉及包、契约版本、验证方式、提交号。
