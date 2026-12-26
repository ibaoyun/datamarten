# DataMarten packages

DataMarten 核心与适配器源码包，全部位于 pnpm workspace 的 `packages/*` 下。除 Harness 适配包外，包之间通过 `@datamarten/*` 工作区依赖相互引用，禁止依赖 `@deepseek-ai/*`。

| Package | Role |
|---|---|
| `core` | Domain model, workflow engine, run state, capability contracts（无 Harness 依赖） |
| `contracts` | 公共契约类型 |
| `catalog` | 能力目录：元数据、语义检索、AI 编排描述 |
| `executors` | 节点执行器：HTTP、CLI、脚本、浏览器、Office、组件 |
| `dataset` | 数据表存储：表、记录、SQLite 适配 |
| `storage` | 统一数据目录与文件持久化 |
| `service` | 应用服务：任务、流程、版本、编辑、能力目录访问 |
| `builtin` | 内置节点能力与示例流程 |
| `planner` | AI 流程规划、补丁与校验 |
| `bridge` | CLI / IPC 兼容层 |
| `legacy-import` | dataC 旧工程导入 |
| `mcp-server` | MCP tools / resources / stdio 与 HTTP 服务 |
| `adapter-standalone` | 独立运行适配器：本地 API、进程生命周期、无 Harness 执行 |
| `adapter-harness` | Harness AgentRuntime 适配器与 Host 插件 |
| `skills` | Harness 流程编排 skill 与提示词 |
| `harness-client` | Harness 浏览器客户端插件：侧边栏入口与主面板 iframe |
| `harness-desktop` | Harness Desktop 插件包模板（发布 bundle） |

Apps / UI：

| Path | Role |
|---|---|
| `apps/datamarten` | 独立运行时入口（`@datamarten/runtime`） |
| `apps/harness-host` | Harness Host 插件入口（`@datamarten/harness-host`） |
| `flutter/` | 独立 Flutter Web 编辑器工程 |

依赖边界通过 `node tooling/check-deps.mjs` 检查；只有 `adapter-harness`、`skills`、`harness-client`、`harness-host` 可以依赖或导入 `@deepseek-ai/*`。更多架构说明见仓库根目录 [README.md](../README.md) 与 [docs/architecture.md](../docs/architecture.md)。
