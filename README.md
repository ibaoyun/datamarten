# DataMarten

**DataMarten** 是面向异构数据系统的可视化工作流与自动化平台：通过网页采集、Web API、数据表、文件处理、脚本和 AI 编排，把数据采集、转换、存储和导出组织成可复用、可暂停恢复、可迁移的任务。

## 主要功能

- **可视化流程编排**：任务 → 流程 → 节点分层设计，支持节点/流程参数、引用、校验、子流程、自动排版和任务包导入导出。
- **Playwright 浏览器自动化**：内置 Playwright 能力，支持页面导航、点击、表单填写、键盘鼠标、多标签页、等待与断言、截图/PDF、Cookie/Storage、网络请求、iframe 内容、多选择器和页面脚本执行。
- **Web API 与数据表**：HTTP 请求、公共请求头/方法管理、Web API 调用；内置数据表定义、写入、查询、读取、清理和字段同步。
- **数据处理与办公**：对象/数组/JSON/文本/日期/编码处理，脚本执行，终端工具、FFmpeg、Excel、文档转换和 PDF 导出。
- **流程控制**：条件分支、异常抛出、等待、计数器、子流程运行、运行暂停/继续/停止和节点错误处理。
- **AI 流程编排**：在任务内用自然语言描述需求，AI 根据能力目录规划、修改并校验流程，支持按轮次撤销和任务级记忆。
- **集成能力**：本地 HTTP API、MCP（stdio / Streamable HTTP），以及 Harness Desktop 插件适配。
- **本地存储**：所有数据默认保存在 `~/.datamarten`，整体复制即可备份或迁移。

## 安装部署

### 方式一：安装到 Harness Desktop（推荐）

适合直接使用界面和 Harness AI 能力的用户。

- Harness Desktop 要求：`>=0.2.3-alpha.3 <0.3.0`
- 主要开发和打包平台为 Windows

1. 从 GitHub Releases 下载 `datamarten-harness-desktop-*.tgz` 插件包。
2. 在 Harness Desktop 对话中输入：

   ```text
   请安装本地插件：<压缩包完整路径>
   ```

   或打开 **Plugins → Add plugin** 选择压缩包或解压后的目录。
3. 按提示重启 Harness Desktop，侧边栏会出现 **DataMarten**。
4. 首次打开会自动创建 `~/.datamarten`。

插件包已内置工作流引擎、任务/分区存储、本地 API、AI 编排 skills、Harness 客户端和 Flutter Web 编辑器。浏览器自动化首次运行会使用本机 Chrome/Edge 或自动安装 Chromium；如启动失败可执行：

```bash
pnpm --filter @datamarten/executors exec playwright install chromium
```

### 方式二：从源码运行独立版

独立版不依赖 Harness，自带本地 API 和 Flutter Web 编辑器。

环境要求：Node.js 24+、pnpm 11（建议 `corepack enable`）、Flutter 3.38+ / Dart 3.8+。

```bash
pnpm install
pnpm run build
pnpm run flutter:get
pnpm run flutter:build

# 启动本地 API + 编辑器并打开浏览器
pnpm --filter @datamarten/runtime run shell
```

可选参数：

```bash
# 指定数据根目录
pnpm --filter @datamarten/runtime run shell --root-dir D:/DataMartenData

# 不自动打开浏览器
pnpm --filter @datamarten/runtime run shell --no-open

# 只启动本地 API
pnpm --filter @datamarten/runtime start
```

独立版 AI 使用 OpenAI 兼容接口，可通过环境变量配置：

```bash
DATAMARTEN_LLM_BASE_URL=https://your-openai-compatible-endpoint/v1
DATAMARTEN_LLM_API_KEY=your-api-key
DATAMARTEN_LLM_MODEL=your-model
```

也可以在数据目录创建 `llm.json`，字段为 `baseUrl`、`apiKey`、`model`。也兼容 `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` 等常见环境变量。

### 方式三：MCP 接入

DataMarten 通过 MCP 向外部 Agent 暴露任务、流程、能力目录和运行控制能力。

```bash
pnpm --filter @datamarten/mcp-server start --data-dir ~/.datamarten/tasks
```

MCP 客户端配置示例（将路径替换为本机数据目录）：

```json
{
  "mcpServers": {
    "datamarten": {
      "command": "pnpm",
      "args": [
        "--filter", "@datamarten/mcp-server", "start",
        "--data-dir", "C:/Users/me/.datamarten/tasks"
      ]
    }
  }
}
```

安装到 Harness 后，MCP 服务会自动挂载到本地 API 的 `/mcp` 并注册给 Harness。

## 快速上手

1. 创建任务，在流程画布中拖入开始节点和业务节点并连线。
2. 在节点属性面板配置参数，通过引用或流程参数传递上游结果。
3. 运行节点、流程或任务，在任务卡片和运行记录中查看状态、输出和错误。
4. 使用数据表节点保存结果，在数据表管理界面查看记录。
5. 打开任务内 AI 对话，直接描述采集、转换和入库需求，AI 会修改并校验流程。

## 数据目录

```text
~/.datamarten/
├─ tasks/          # 任务、数据表、运行记录、分区、WebAPI/MCP 配置
│  └─ <分区名>/    # 命名分区
├─ components/     # 自定义组件脚本
├─ pwprofiles/     # Playwright 浏览器配置/登录态
└─ llm.json        # 可选：独立版 AI 模型配置
```

- 修改数据根目录：`--root-dir <dir>` 或 `DATAMARTEN_ROOT`
- 只修改任务数据目录：`--data-dir <dir>` 或 `DATAMARTEN_DATA_DIR`
- 迁移/备份：退出程序后整体复制 `~/.datamarten`

## 打包与开发

维护者构建 Harness Desktop 插件包：

```bash
pnpm run build
pnpm run flutter:build
pnpm run datamarten:notices
pnpm run datamarten:release-check
pnpm run package:datamarten-desktop
pnpm run package:datamarten-bundle
```

产物位于 `dist/`：插件包目录、`datamarten-harness-desktop-*.tgz`、`release-manifest.json` 和第三方许可证清单。

开发与验证：

```bash
pnpm test
pnpm run flutter:test
pnpm run datamarten:perf
node tooling/check-deps.mjs
```

## 项目结构

```text
.
├─ apps/           # 独立运行时与 Harness Host 入口
├─ packages/       # 工作流内核、执行器、数据表、AI 编排、MCP 与 Harness 适配
├─ flutter/        # Flutter Web 编辑器
├─ scripts/        # 打包、发布检查和数据迁移脚本
├─ tooling/        # 依赖边界与构建辅助
└─ docs/           # 架构、计划和 ADR
```

架构采用 **kernel-first**：工作流内核不依赖 DeepSeek Harness，Harness 只是第一个 AgentRuntime 适配器，其他框架可通过 MCP 接入。详见 [docs/architecture.md](docs/architecture.md)、[packages/README.md](packages/README.md) 和 [docs/adr/](docs/adr/)。

## 许可证

DataMarten 自有代码使用 MIT License，见 [LICENSE](LICENSE)。第三方依赖声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
