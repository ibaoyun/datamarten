# DataMarten

**DataMarten 是开源的 DeepSeek Harness 插件（MIT License），用于在 Harness 中进行任务管理、网页数据采集和流程编排。**

安装后，Harness 侧边栏会出现 DataMarten 工作台。你可以在 Harness 中创建和管理采集任务、用可视化画布编排网页采集与数据处理流程，也可以直接用 AI 对话生成、修改和运行流程。

DataMarten 将网页数据采集和流程编排集成到 DeepSeek Harness 中：用自然语言描述需求即可生成、修改和校验流程，并统一管理任务、数据表、变量、Web API、MCP 和自定义组件。

## 开源

DataMarten 使用 MIT License 开源，完整源代码公开，包括工作流内核、节点执行器、数据表、AI 编排、MCP 服务、Flutter Web 编辑器、Harness 适配器和插件打包脚本。

- 可自由使用、修改、分发和二次开发；
- 可自行审查代码、从源码构建并打包 Harness Desktop 插件；
- 在本地运行，任务数据保存在本机。

## 能力

### 任务管理与网页采集编排

- 在 Harness 的 DataMarten 侧边栏中管理任务：创建、复制、导入导出、删除；
- 任务分区管理，区分不同业务或环境的数据；
- 在可视化画布中拖拽节点、连线编排网页采集和数据处理流程；
- 单节点、单流程和整个任务运行，支持暂停、继续、停止、错误处理和运行历史；
- 在任务卡片直接查看运行状态、节点错误、运行结果和输出参数。

### AI 编排流程

通过自然语言描述目标，AI 会：

- 理解需求并规划流程结构；
- 查询当前可用的节点能力、Web API、MCP 工具和组件；
- 自动创建节点、连线、流程/任务参数、变量和数据表；
- 配置节点参数与引用关系，执行校验后直接落盘；
- 支持继续对话补充修改、失败修复和按轮次撤销；
- 记住任务级的用户纠正、偏好和长期规则。

### Playwright 能力节点化

把浏览器自动化封装成可视化节点，不需要手写 Playwright 代码：

- 页面导航、点击、填表、键盘鼠标、等待和断言；
- 多标签页、iframe 内容提取、多选择器；
- 截图 / PDF、网络请求拦截、Cookie 与 Storage、登录态复用；
- 页面脚本执行、无头/显示浏览器切换、浏览器配置与代理。

### 数据表、变量与参数

- 内置数据表：建表/改表、写入、查询、读取、清理、字段同步和导出；
- 写入时自动识别对象和数组结构；
- 流程输入/输出参数、任务输入参数、变量和节点引用；
- 节点输出可在后续节点中直接引用，也支持多流程/子流程传参。

### Web API 与 MCP 连接

- **Web API 管理**：统一维护服务地址、公共请求头、接口方法和参数结构；流程通过 `WebAPI` 节点调用。
- **MCP 连接**：在 MCP 管理中连接外部 MCP 服务，AI 和流程节点都可以调用其工具；安装到 Harness 后也会自动暴露 DataMarten 自身的 MCP 能力。

### 自定义组件与扩展

- 把重复的数据清洗、转换或业务逻辑封装成自定义组件；
- 组件以节点形式出现在节点面板中，可被流程和 AI 复用；
- 结合脚本节点、终端工具、Excel、FFmpeg、文档转换等能力处理特殊场景。

## AI 指令示例

下面这些都可以直接在任务 AI 对话中尝试：

**生成任务与流程节点**

> 新建一个“公告采集”任务，创建主流程，打开公告列表页并提取每条公告的标题、链接和发布日期，写入“公告”数据表；然后进入每条公告详情页提取正文，更新到对应记录。

> 在现有流程中加上异常处理：单条采集失败时写入“失败记录”表，然后继续下一条；流程结束时输出成功和失败数量。

**API 接入**

> 在 Web API 管理中新建“公告服务”，地址是 `https://example.com/api`，公共请求头加上 `Authorization: Bearer xxx`；新增接口方法 `getNotices`，然后写一个流程调用它，把返回列表写入“公告”表。

> 把当前任务用到的 Web API 方法整理成流程输入参数，方便切换环境地址和 token。

**MCP 连接**

> 接入这个 MCP 服务：`<服务地址或命令>`，查看它提供的工具，然后使用合适的工具检索“年度报告”，把结果保存到“资料”数据表。

> 通过 MCP 工具查询知识库，把查询结果按标题去重后写入汇总表。

**自定义组件**

> 新建一个组件 `clean_notice`，用于清洗公告标题中的多余空格和 HTML 标签，并在当前流程中使用它。

> 把这个日期解析和格式化逻辑封装成可复用组件，替换当前流程里重复的脚本节点。

## 安装

### 安装到 Harness Desktop（3 步）

DataMarten 以 Harness Desktop 插件形式安装，普通用户**不需要安装 Node.js、Flutter 或数据库**。

1. 安装 Harness Desktop（兼容 `>=0.2.3-alpha.3 <0.3.0`）。
2. 从 GitHub Releases 下载 `datamarten-harness-desktop-*.tgz` 插件包。
3. 在 Harness Desktop 对话中发送：

   ```text
   请安装本地插件：<压缩包完整路径>
   ```

   或打开 **Plugins → Add plugin** 选择该压缩包；按提示重启 Harness Desktop。

重启后，在侧边栏点击 **DataMarten** 即可使用。数据和配置会自动保存到 `~/.datamarten`，无需初始化。

> 浏览器自动化首次运行会使用本机 Chrome/Edge，或者自动准备 Chromium。

## 数据目录

```text
~/.datamarten/
├─ tasks/          # 任务、流程、数据表、运行记录、Web API / MCP 配置
│  └─ <分区名>/    # 命名分区，用于区分不同业务或环境
├─ components/     # 自定义组件
├─ pwprofiles/     # Playwright 浏览器配置/登录态
└─ llm.json        # 独立版 AI 模型配置（可选）
```

退出程序后整体复制 `~/.datamarten` 即可备份或迁移。

## 开发者：源码运行与打包

DataMarten 的内核可以脱离 Harness 调试运行；以下内容面向开发者和插件打包维护者。

<details>
<summary>展开查看源码构建、独立版运行和插件打包</summary>

环境要求：Node.js 24+、pnpm 11（建议 `corepack enable`）、Flutter 3.38+ / Dart 3.8+。

```bash
pnpm install
pnpm run build
pnpm run flutter:get
pnpm run flutter:build
```

启动独立版本地 API + Flutter Web 编辑器（不依赖 Harness）：

```bash
pnpm --filter @datamarten/runtime run shell

# 指定数据目录
pnpm --filter @datamarten/runtime run shell --root-dir D:/DataMartenData

# 不自动打开浏览器
pnpm --filter @datamarten/runtime run shell --no-open
```

独立版 AI 使用 OpenAI 兼容接口，可通过环境变量配置：

```bash
DATAMARTEN_LLM_BASE_URL=https://your-openai-compatible-endpoint/v1
DATAMARTEN_LLM_API_KEY=your-api-key
DATAMARTEN_LLM_MODEL=your-model
```

也可以在数据目录创建 `llm.json`，字段为 `baseUrl`、`apiKey`、`model`；也兼容 `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` 等环境变量。

独立运行 MCP 服务：

```bash
pnpm --filter @datamarten/mcp-server start --data-dir ~/.datamarten/tasks
```

构建 Harness Desktop 插件包：

```bash
pnpm run build
pnpm run flutter:build
pnpm run datamarten:notices
pnpm run datamarten:release-check
pnpm run package:datamarten-desktop
pnpm run package:datamarten-bundle
```

产物位于 `dist/`：插件包目录、`datamarten-harness-desktop-*.tgz`、发布清单和第三方许可证清单。

测试与检查：

```bash
pnpm test
pnpm run flutter:test
pnpm run datamarten:perf
node tooling/check-deps.mjs
```

</details>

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

DataMarten 以 DeepSeek Harness 插件为主要使用形态；内部采用 **kernel-first** 设计，工作流内核保持独立，Harness 作为 AgentRuntime 宿主，其他框架也可通过 MCP 接入。详见 [docs/architecture.md](docs/architecture.md)、[packages/README.md](packages/README.md) 和 [docs/adr/](docs/adr/)。

## 许可证

DataMarten 自有代码使用 MIT License，见 [LICENSE](LICENSE)。第三方依赖声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
