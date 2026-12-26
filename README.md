# DataMarten

**DataMarten** 是一个面向异构数据系统的可视化工作流与自动化平台：把网页采集、Web API 调用、数据表、文件与文档处理、脚本执行、AI 流程编排和 MCP 能力组织成可复用、可暂停恢复、可迁移的任务。

你可以用它：

- 用**可视化流程画布**搭建采集、清洗、转换、入库、导出流程；
- 用**浏览器自动化、HTTP、脚本、命令行、LLM、数据表**等节点完成各种自动化任务；
- 在**任务级 AI 对话**中直接描述需求，让 AI 根据能力目录规划并修改流程；
- 通过 **CLI、HTTP API、MCP** 把 DataMarten 接入其他程序或 Agent；
- 把 DataMarten 作为**插件安装到 Harness Desktop**，或从源码启动独立本地版。

> 当前版本：1.0.0。主要开发与打包平台为 Windows，核心运行时和编辑器可跨平台使用。

---

## 功能特性

### 流程编排与运行控制

- 任务 → 流程 → 节点分层结构，支持多流程/子流程调用。
- 节点属性面板、输入/输出参数、节点与流程引用、参数校验。
- 单节点运行、流程运行、任务运行；支持暂停、继续、停止和节点错误策略。
- 运行上下文与运行历史，支持从任务卡片查看运行状态、节点错误和结果。
- 运行记录、任务输出参数查看、任务包导入导出和流程自动排版。
- 任务分区：默认分区与命名分区，便于区分不同业务或环境。

### 内置节点能力

| 分类 | 能力 |
|---|---|
| 浏览器自动化 | 基于 Playwright：打开页面、导航、点击、填充、键盘/鼠标、多标签页、截图/PDF、网络请求、Cookie/Storage、多选择器、iframe 内容提取、页面脚本执行等 |
| Web API / HTTP | HTTP 请求、可管理公共请求头与方法的 Web API 服务、`api.method` 调用 |
| 数据表 | 建表/改表、写入（支持自动识别对象和数组）、查询、读取、游标、清理、字段同步 |
| 数据处理 | 对象构造/合并/解构、数组信息、JSON 解析/序列化、字符串/正则、HTML 清洗、类型转换、日期时间、数学运算、URL 编解码、编码转换 |
| 流程控制 | 条件分支、异常抛出、等待、计数器/重置、子流程运行、流程输入/输出/返回、注释 |
| 文件与办公 | 文件读写/删除/存在检查、目录与文件列表、Excel 读写、MarkItDown 文档转换、表格导出 PDF |
| 媒体与系统 | FFmpeg 转码/裁剪/提取音频/GIF、命令行（curl 等）、脚本执行、系统时间、UUID、任务/运行上下文变量、安全签名/JWT |
| 扩展与 AI | LLM 补全、MCP 工具调用、自定义组件、AI 流程规划与编排 |

> 节点目录会随版本持续扩充，实际可用节点以编辑器中的能力目录为准。

### AI 流程编排

- 在任务内通过 AI 对话修改流程，不必手工逐个拖拽节点。
- AI 会先理解需求、检索能力目录，再以事务化编辑命令修改流程并自动校验。
- 直接落盘修改，支持按轮次撤销。
- 每个任务拥有独立记忆区，可记录用户纠正、偏好和长期规则。
- 支持蓝图规划、补充式修改与失败修复；复杂任务可结合任务记忆持续迭代。

### 接口与集成

- **CLI**：任务列表、运行、暂停/继续/停止、运行结果、能力目录查询等。
- **本地 HTTP API**：只绑定 `127.0.0.1`，每次启动生成随机端口和 Bearer Token。
- **MCP**：通过 stdio 或 Streamable HTTP 暴露任务的增删查、运行控制、流程读取与编辑工具。
- **Harness 适配**：作为第三方插件挂载到 DeepSeek Harness，不修改 Harness 宿主行为，自动注册 MCP 服务。

### 本地优先与可迁移存储

- 所有数据默认保存在本地 `~/.datamarten`，不需要域名或 HTTPS。
- 任务、流程、数据表、运行记录、Web API、MCP 配置、全局设置和自定义组件统一放在同一个数据根目录。
- 整体复制该目录即可迁移或备份。

---

## 安装部署

### 方式一：安装到 Harness Desktop（推荐）

适合直接使用图形界面和 Harness AI 能力的用户。

**环境要求**

- Harness Desktop `0.2.3-alpha.3` 及以上（`< 0.3.0`）
- Windows 10/11（Harness Desktop 支持的其他平台也可按相同方式安装）

**安装步骤**

1. 从 GitHub Releases 页面下载 `datamarten-harness-desktop-<version>.tgz` 插件包。
2. 在 Harness Desktop 的对话中输入：

   ```text
   请安装本地插件：<压缩包完整路径>
   ```

   或打开 **Plugins → Add plugin**，选择压缩包或解压后的目录。
3. 按 Harness 提示重启，侧边栏会出现 **DataMarten** 入口。
4. 首次打开会自动创建数据目录 `~/.datamarten`，无需手动初始化。

插件包已经内置：

- DataMarten 工作流引擎、任务/分区存储和本地 API；
- 任务级 AI 编排 skills 与提示词；
- Harness 侧边栏/主面板客户端；
- 构建好的 Flutter Web 编辑器。

浏览器自动化首次运行会使用本机 Chrome/Edge，或自动准备 Chromium。如果浏览器启动失败，可在终端执行一次：

```bash
pnpm --filter @datamarten/executors exec playwright install chromium
```

### 方式二：从源码运行独立版

适合开发者、离线环境或不想安装 Harness Desktop 的场景。独立版不依赖 Harness，自带本地 API、Web 编辑器和 CLI。

**环境要求**

- Node.js 24+
- pnpm 11（建议先执行 `corepack enable`）
- Flutter 3.38+ / Dart 3.8+（构建 Web 编辑器）

**构建**

```bash
pnpm install
pnpm run build
pnpm run flutter:get
pnpm run flutter:build
```

**启动编辑器**

```bash
pnpm --filter @datamarten/runtime cli -- shell
```

该命令会：

1. 启动本地 DataMarten API（默认随机端口，Bearer Token 随机生成）；
2. 启动 Flutter Web 编辑器静态服务；
3. 打开浏览器并自动带上 API 地址和访问 Token。

常用选项：

```bash
# 指定数据根目录
pnpm --filter @datamarten/runtime cli -- shell --root-dir D:/DataMartenData

# 不自动打开浏览器（适合远程或无头环境）
pnpm --filter @datamarten/runtime cli -- shell --no-open

# 只启动本地 API，不启动编辑器
pnpm --filter @datamarten/runtime cli -- serve --port 8766
```

关闭终端中的进程即可停止独立版服务。

**独立版 AI 模型配置**

独立版的 AI 对话使用 OpenAI 兼容接口，可通过环境变量配置：

```bash
DATAMARTEN_LLM_BASE_URL=https://your-openai-compatible-endpoint/v1
DATAMARTEN_LLM_API_KEY=your-api-key
DATAMARTEN_LLM_MODEL=your-model
```

也可以在数据目录创建 `llm.json`：

```json
{
  "baseUrl": "https://your-openai-compatible-endpoint/v1",
  "apiKey": "your-api-key",
  "model": "your-model"
}
```

> 也兼容 `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` 等常见环境变量；密钥只保存在本机环境中，不要提交到仓库。

### 方式三：命令行与 MCP 接入

独立运行时构建完成后可以直接使用 CLI：

```bash
# 查看任务
pnpm --filter @datamarten/runtime cli -- task list

# 查看任务详情
pnpm --filter @datamarten/runtime cli -- task show <task>

# 运行任务（指定流程时可追加 workflow）
pnpm --filter @datamarten/runtime cli -- run <task> [workflow]

# 查看运行记录 / 能力目录 / 环境诊断
pnpm --filter @datamarten/runtime cli -- runs <task>
pnpm --filter @datamarten/runtime cli -- catalog
pnpm --filter @datamarten/runtime cli -- doctor
```

大部分命令支持 `--json` 输出机器可读结果。

作为独立 MCP 服务运行：

```bash
pnpm --filter @datamarten/mcp-server start -- --data-dir ~/.datamarten/tasks
```

在 Harness 中安装 DataMarten 插件后，MCP 服务会自动挂载到本地 API 的 `/mcp` 端点并注册给 Harness。

---

## 快速上手

1. 打开 DataMarten 后创建一个任务。
2. 在流程画布中拖入**开始**节点和业务节点，连线组成流程。
3. 在节点属性面板填写参数；需要引用上游结果时，使用节点引用（`$nodeId/...`）或流程输入参数。
4. 点击节点或流程运行按钮执行，可在任务卡片和运行记录中查看状态、输出和错误。
5. 需要保存数据时，使用**数据表定义 / 数据表写入 / 数据表查询**节点，在数据表管理界面查看记录。
6. 需要 AI 协助时，在任务内打开 AI 对话，直接描述“要采集什么、保存到哪张表、如何转换”，AI 会修改当前流程并校验。

---

## 数据目录与迁移

默认数据根目录为 `~/.datamarten`：

```text
~/.datamarten/
├─ tasks/                  # 任务文档、数据表、运行记录、分区、WebAPI/MCP 配置
│  ├─ partitions.json
│  ├─ 任务相关文件...
│  └─ <分区名>/            # 命名分区：该分区的任务、数据表、runs 等
├─ components/             # 自定义组件脚本
├─ pwprofiles/             # Playwright 浏览器配置/登录态
└─ llm.json                # 可选：独立版 AI 模型配置
```

- 默认分区直接位于 `tasks/` 下；命名分区位于 `tasks/<分区名>/`。
- 迁移：退出程序后整体复制 `~/.datamarten` 到新机器即可。
- 修改根目录：使用 `--root-dir <dir>` 或环境变量 `DATAMARTEN_ROOT`。
- 只修改任务数据目录：使用 `--data-dir <dir>` 或环境变量 `DATAMARTEN_DATA_DIR`。

---

## 从源码打包发布插件

维护者构建 Harness Desktop 插件包：

```bash
pnpm run build
pnpm run flutter:build
pnpm run datamarten:notices
pnpm run datamarten:release-check
pnpm run package:datamarten-desktop
pnpm run package:datamarten-bundle
```

产物：

- `dist/datamarten-harness-desktop/`：解压后的插件包目录；
- `dist/datamarten-harness-desktop-<version>.tgz`：可安装的压缩包；
- `dist/datamarten-release/release-manifest.json`：版本、产物大小和 SHA-256 清单；
- `dist/datamarten-notices/THIRD_PARTY_NOTICES.md`：第三方依赖许可证清单。

开发与验证命令：

```bash
pnpm test                 # TypeScript 单元/集成测试
pnpm run flutter:test     # Flutter 编辑器测试
pnpm run datamarten:perf  # 内核性能门禁
node tooling/check-deps.mjs
```

---

## 项目结构

```text
.
├─ apps/
│  ├─ datamarten/          # 独立运行时：本地 API、CLI、Web 编辑器 shell
│  └─ harness-host/        # Harness Host 插件入口
├─ packages/
│  ├─ core/                # 领域模型、流程引擎、运行状态、能力契约
│  ├─ contracts/           # 公共契约类型
│  ├─ catalog/             # 能力目录、语义检索、AI 描述
│  ├─ builtin/             # 内置节点与示例流程
│  ├─ executors/           # HTTP/CLI/脚本/浏览器/Office/组件执行器
│  ├─ dataset/             # 数据表与 SQLite 存储
│  ├─ storage/             # 统一数据目录与持久化
│  ├─ service/             # 任务/流程/运行应用服务
│  ├─ planner/             # AI 流程规划、补丁与校验
│  ├─ mcp-server/          # MCP 工具、资源和传输
│  ├─ adapter-standalone/  # 独立运行适配器
│  ├─ adapter-harness/     # Harness AgentRuntime/Host 适配器
│  ├─ skills/              # Harness 编排技能与提示词
│  ├─ harness-client/      # Harness 侧边栏和主面板插件
│  ├─ harness-desktop/     # 插件包模板
│  ├─ bridge/              # CLI/IPC 兼容层
│  └─ legacy-import/       # dataC 旧工程导入
├─ flutter/                # Flutter Web 编辑器工程
├─ scripts/                # 打包、发布检查、通知生成、数据迁移
├─ tooling/                # 依赖边界检查与构建辅助
└─ docs/                   # 架构、计划、ADR、发布说明
```

架构上采用 **kernel-first**：工作流内核（`@datamarten/core`）不依赖 DeepSeek Harness；Harness 只是第一个 `AgentRuntime` 适配器，其他 Agent 框架可以通过 MCP 接入。除 Harness 适配包（`adapter-harness`、`skills`、`harness-client`、`harness-host`）外，其他包禁止依赖 `@deepseek-ai/*`。

更详细的设计见：

- [docs/architecture.md](docs/architecture.md) — 内核、适配器、运行形态与通信
- [docs/plan.md](docs/plan.md) — 开发计划与工作包
- [docs/adr/](docs/adr/) — 架构决策记录
- [packages/README.md](packages/README.md) — 各包职责说明
- [flutter/README.md](flutter/README.md) — Flutter Web 编辑器说明

---

## 常见问题

**浏览器自动化无法启动浏览器？**  
首次使用会尝试本机 Chrome/Edge；也可以安装 Playwright Chromium：`pnpm --filter @datamarten/executors exec playwright install chromium`。需要看到浏览器窗口时，关闭节点的 `headless` 选项，或在任务全局设置中开启显示浏览器。

**Harness 中看不到 DataMarten？**  
确认 Harness Desktop 版本在 `>=0.2.3-alpha.3 <0.3.0` 范围内，插件安装后按提示完全重启 Harness Desktop。可运行 `node scripts/datamarten-upgrade-smoke.mjs --profile desktop` 检查 profile 内插件文件是否完整。

**数据存在哪里？如何备份？**  
默认位置是 `~/.datamarten`。退出程序后复制整个目录即可备份或迁移。不要在程序运行时直接复制 SQLite 数据表文件。

**AI 对话没有可用模型？**  
Harness Desktop 使用 Harness 中配置的模型；独立版需要配置 `DATAMARTEN_LLM_BASE_URL`、`DATAMARTEN_LLM_API_KEY`、`DATAMARTEN_LLM_MODEL` 或数据目录下的 `llm.json`。

**服务端口和访问安全？**  
独立版和插件版只监听 `127.0.0.1`，默认使用随机端口和每次启动生成的随机 Token，不对外网开放。需要固定端口时可通过 CLI 参数指定。

---

## 许可证

DataMarten 自有代码使用 MIT License，见 [LICENSE](LICENSE)。第三方依赖声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
