# DataMarten

DataMarten 是面向异构数据系统的工作流与自动化平台：通过可视化流程编排、内置数据表、Web API、Playwright 浏览器自动化、脚本/命令行执行、AI 流程编排与 MCP 能力，把采集、转换、存储和导出串成可复用的任务。

本仓库是 DataMarten 1.0 的独立源码仓库，包含：

- **工作流内核**：任务、流程、节点、参数、数据表、运行上下文、暂停/恢复、分区存储。
- **独立运行时**：本地 HTTP API、静态资源服务、CLI（`@datamarten/runtime`）。
- **MCP 服务**：通过 stdio / Streamable HTTP 暴露任务、流程和能力工具。
- **AI 编排内核**：基于能力目录的规划器、事务化流程编辑和校验闭环。
- **Harness 适配器**：作为第三方插件挂载到 DeepSeek Harness，不修改宿主；同时提供薄客户端插件。
- **Flutter Web 编辑器**：任务列表、流程设计、节点属性、数据表、AI 对话与导入导出界面。

## 目录结构

```text
.
├─ apps/
│  ├─ datamarten/          # 独立运行时 CLI + 本地 API + Flutter Web shell
│  └─ harness-host/        # Harness Host 插件入口
├─ packages/
│  ├─ core/                # 领域模型、流程引擎、运行状态、能力契约（无 Harness 依赖）
│  ├─ contracts/           # 公共契约类型
│  ├─ catalog/             # 能力目录、语义检索、AI 描述
│  ├─ builtin/             # 内置节点与示例流程
│  ├─ dataset/             # 数据表与 SQLite 存储
│  ├─ storage/             # 统一数据目录与文档存储
│  ├─ executors/           # HTTP/CLI/脚本/浏览器/Office/组件执行器
│  ├─ service/             # 任务与流程应用服务
│  ├─ planner/             # AI 流程规划与补丁
│  ├─ mcp-server/          # MCP tools/resources/server
│  ├─ adapter-standalone/  # 独立运行适配器
│  ├─ adapter-harness/     # Harness AgentRuntime / Host 适配器
│  ├─ skills/              # Harness 技能与提示词
│  ├─ harness-client/      # Harness 浏览器侧边栏入口
│  ├─ harness-desktop/     # Harness Desktop 插件包模板
│  ├─ bridge/              # CLI / IPC 兼容层
│  └─ legacy-import/       # dataC 旧工程导入
├─ flutter/                # Flutter Web 编辑器（独立 Flutter 工程）
├─ scripts/                # 打包、发布检查、通知生成、数据迁移
├─ tooling/                # 依赖边界检查与构建辅助
└─ docs/                   # 架构、计划、ADR 与发布说明
```

依赖边界由 `node tooling/check-deps.mjs` 守护：除 Harness 适配包（`adapter-harness`、`skills`、`harness-client`、`harness-host`）外，`packages/*` 不得依赖或导入 `@deepseek-ai/*`。

## 环境要求

- Node.js 24+
- pnpm 11（`corepack enable` 后由 `packageManager` 自动选择）
- Flutter 3.38+ / Dart 3.8+（构建 Web 编辑器）
- Windows 为当前主要开发和打包平台

## 快速开始

```bash
# 1. 安装 Node 依赖
pnpm install

# 2. 类型检查 + 构建所有包与入口
pnpm run build

# 3. 运行测试
pnpm test

# 4. 构建 Flutter Web 编辑器
pnpm run flutter:get
pnpm run flutter:test
pnpm run flutter:build
```

构建完成后，`flutter/build/web` 为编辑器产物，`packages/*/lib` 为 Node 包产物。

### 启动独立运行时与编辑器

```bash
# HTTP API（默认读取 ~/.datamarten，可用 DATAMARTEN_ROOT / --root-dir 覆盖）
pnpm --filter @datamarten/runtime start

# 启动 API + 编辑器静态服务并打开浏览器
pnpm --filter @datamarten/runtime cli -- shell

# CLI 示例
pnpm --filter @datamarten/runtime cli -- task list
pnpm --filter @datamarten/runtime cli -- run <task>
```

默认数据根目录为 `~/.datamarten`：

```text
~/.datamarten/
├─ tasks/          # 任务文档、数据表、运行记录、分区、WebAPI/MCP 配置
├─ components/     # 自定义组件脚本
└─ pwprofiles/     # Playwright 浏览器配置
```

### 构建 Harness Desktop 插件包

```bash
pnpm run datamarten:notices
pnpm run datamarten:perf
pnpm run datamarten:release-check
pnpm run package:datamarten-desktop
pnpm run package:datamarten-bundle
```

生成的插件包位于 `dist/datamarten-harness-desktop/`，可安装的压缩包位于 `dist/datamarten-harness-desktop-<version>.tgz`。兼容 Harness `>=0.2.3-alpha.3 <0.3.0`。

## 关键设计

- **Kernel-first**：工作流内核不依赖任何 Agent 宿主；Harness 只是第一个 `AgentRuntime` 适配器，MCP 为其他框架提供统一接入。
- **统一存储**：任务文档、数据表、运行状态、Web API、MCP 配置、全局设置和自定义组件都位于同一个 `~/.datamarten` 根目录，便于整体迁移。
- **分区**：默认分区直接存放于 `tasks/`，命名分区使用 `tasks/<partition>/`。
- **运行上下文**：任务/流程/节点运行状态以服务端为中心管理，支持暂停、恢复、跳转与多进程状态同步。
- **AI 编排契约**：AI 通过语义能力目录、读模型、批量事务命令和校验反馈修改流程，而不是直接操作文件。

更多设计细节见 [docs/architecture.md](docs/architecture.md)、[docs/plan.md](docs/plan.md) 和 [docs/adr/](docs/adr/)。

## 许可证与第三方声明

DataMarten 自有代码使用 MIT License，见 [LICENSE](LICENSE)。运行时和打包产物依赖的第三方包声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
