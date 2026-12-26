# DataMarten 架构

## 总览

DataMarten 采用 **kernel-first（六边形）架构**：

```
                 ┌──────────── DataMarten Core（内核）────────────┐
                 │ 领域模型 / 引擎 / 能力目录 / 契约 / 持久化        │
                 │ 运行状态 / 校验 / 撤销                          │
                 │ 禁止依赖 @deepseek-ai/*                        │
                 └───────┬──────────────┬──────────────┬─────────┘
                         │              │              │
                  AgentRuntime     工具暴露端口      本地 API
                         │              │              │
              ┌──────────┴───┐   ┌──────┴──────┐  ┌────┴─────────┐
              │ Harness 适配器 │   │ MCP / 原生   │  │ Flutter Web  │
              │ (第一个)       │   │ 工具         │  │ iframe/独立   │
              ├───────────────┤   └─────────────┘  └──────────────┘
              │ 其他 Harness   │
              └───────────────┘
```

边界：

- **DataMarten Core**：任务、流程、节点、参数、引擎、运行状态、能力目录、契约、持久化。
- **Harness**：agent loop、session、tools、preset、subagent、LLM、sandbox。
- **Flutter Web**：业务界面；通过本地 API 调用内核。
- **MCP**：跨框架的工具接口。

## 运行形态

| 形态 | 外壳 | Agent 能力 |
|---|---|---|
| 独立运行 | 浏览器 / 轻量桌面壳 | 可选适配器 |
| Harness 宿主 | Harness Web/Desktop + 薄插件 | Harness agent loop |
| 无头服务 | 无 UI，API/CLI | 可选 |
| 外部 Harness | 其他 agent 框架 | 通过 MCP 调用 DataMarten |

## 目录结构

```
datamarten/                             # 独立仓库根目录
├─ packages/
│  │  ├─ core/                         # 领域 + 引擎 + 运行状态（无 Harness 依赖）
│  │  ├─ contracts/                    # OpenAPI + JSON Schema
│  │  ├─ catalog/                      # 能力目录（语义、检索、生成）
│  │  ├─ executors/                    # HTTP / CLI / 脚本 / 浏览器 / 组件
│  │  ├─ dataset/                      # SQLite 数据集
│  │  ├─ adapter-harness/              # Host 插件 + AgentRuntime + tool 适配
│  │  ├─ adapter-standalone/           # 独立运行适配器
│  │  └─ bridge/                       # CLI / IPC 兼容
├─ apps/
│  │  ├─ datamarten/                   # 内核进程入口
│  │  └─ harness-host/                 # Harness 宿主入口
├─ flutter/                        # Flutter Web 编辑器
├─ scripts/  tooling/
└─ docs/                           # 本目录
```

> 依赖边界由 `tooling/check-deps.mjs` 检查，只有 Harness 适配包允许依赖 `@deepseek-ai/*`。

Flutter Web 产物由内核或 Harness Host 在本地提供（优先同源路径，如 `/datamarten/`）。

## 进程与通信

- 内核是本地进程，只绑定 `127.0.0.1`，使用随机端口与启动令牌。
- Flutter Web 通过 HTTP/WS + 契约调用内核；Harness 宿主通过 Cordis 插件加载内核。
- 跨框架通过 MCP resources/tools 暴露同一组能力。
- 普通桌面部署不需要域名或 HTTPS。

## 契约

- `datamarten/contracts/openapi.yaml`：本地 API。
- 工作流读模型：语义 type、节点标题、引用、revision。
- 命令协议：`apply_commands` 批量原子提交；`validate` 返回结构化错误。
- 能力目录：schema + 语义（whenToUse、examples、sideEffects、permissions、tags）。

## 工具链

- Node：`^24.22.3 || >=26.13.1`；项目内 `.toolchain/` 提供便携 Node 24.23.0（gitignore）。
- pnpm：`11.28.5`。
- 构建：`powershell -File datamarten\tooling\build.ps1`。

## 打包

- 独立运行外壳与 Harness Desktop 分别打包；Flutter Web 资源随包分发。
- Node 运行时随安装包提供。
- 许可：保留 MIT 声明；MPL 组件（如 libreoffice-kit）按分发方式履行源码可得义务。
