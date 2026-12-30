# DataMarten

**DataMarten 是开源的 DeepSeek Harness 插件，用于在 Harness 中进行任务管理、网页数据采集和流程编排。**

安装后，Harness 侧边栏会出现 DataMarten 工作台。你可以在 Harness 中创建和管理采集任务、用可视化画布编排网页采集与数据处理流程，也可以直接用 AI 对话生成、修改和运行流程。

DataMarten 将网页数据采集和流程编排集成到 DeepSeek Harness 中：用自然语言描述需求即可生成、修改和校验流程，并统一管理任务、数据表、变量、Web API、MCP 和自定义组件。

开发者：**昆明索强科技有限公司**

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

### 网站特征库

- 使用单个 SQLite 文件保存网站页面经验，默认位于 `~/.datamarten/features/features.sqlite`
- AI 可通过 Playwright 浏览器和页面分析工具直接打开 URL，提取列表/详情选择器、字段、翻页、渲染要求和注意事项
- 特征按唯一 `feature_key` 定位，内容为 AI 可读的 JSON 对象，支持合并修正与整页改版重建
- 搭建流程时自动查询匹配特征并注入参考提示，保存入口探测报告时自动积累更新
- 特征库管理界面支持查看、编辑、删除特征，AI 管理对话，以及整个 SQLite 数据库的导入导出分享
- 导入数据库时按 `feature_key` 自动新增或合并，不做整库覆盖；支持 AI 对话中按指令搜索并把结果显示在特征列表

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

**生成任务与采集流程**

> 帮我搭建一个采购公告采集流程：从列表页提取公告标题、采购方式、发布时间和详情链接，写入“预采集”数据表；再逐条打开详情页，用大模型解析正文，把完整的公告信息写入“结果表”，已经采集过的公告不要重复采集。

> 主流程先清理预采集表和结果表，再运行列表采集和详情采集。新建“已采集”数据表，只包含公告 ID 字段，用来判断是否重复采集。

> 详情页用 PDF 展示时，从 iframe 中获取 PDF 真实地址，下载并转成 Markdown 后交给大模型解析；没有 PDF 时按普通 HTML 解析。

**数据表与参数**

> 先建立“预采集”和“结果表”两张数据表，预采集保存列表原始数据，结果表字段根据详情解析结果确定。

> 添加一个任务参数“报表名称”，默认值为“采购公告汇总”，并用它作为导出 PDF 的文件名。

**网站特征库**

> 分析 https://example.com/notices 这个页面的特征并保存到特征库。

> 在特征库中搜索云南白药相关特征。

**Web API 接入**

> 在 Web API 管理中接入“公告服务”，公共请求头加上 `Authorization: Bearer <token>`，并新增获取公告详情的方法；流程调用返回的 `code` 不等于 0 时，用异常节点抛出 `message`。

> 把详情接口地址做成流程参数，用 `{{baseUrl}}?guid={{guid}}` 拼接请求地址；流程中把构造好的公告对象作为 `data` 提交给知识库写入方法。

**MCP 连接**

把 MCP 提供方给出的配置 JSON 发给 AI，让它直接创建 MCP 服务：

> 根据下面的 MCP 配置帮我建立 MCP 服务：
>
> ```json
> {
>   "mcpServers": {
>     "my-mcp": {
>       "url": "https://example.com/mcp/<id>",
>       "headers": {
>         "Authorization": "Bearer <token>"
>       }
>     }
>   }
> }
> ```

**自定义组件**

> 帮我写一个组件，获取指定年月的开始日期和结束日期，精确到毫秒。

## 安装

### 安装到 Harness Desktop（3 步）

DataMarten 以 Harness Desktop 插件形式安装，普通用户**不需要安装 Node.js、Flutter 或数据库**。

> 注意：该插件目前仅支持 **Harness Desktop 桌面版**，不支持 Harness Web 或其他 Harness 入口。

1. 安装 Harness Desktop（兼容 `>=0.3.0 <0.5.0`）。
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
├─ features/       # SQLite 网站特征库（features.sqlite）
├─ components/     # 自定义组件
└─ pwprofiles/     # Playwright 浏览器配置/登录态
```

退出程序后整体复制 `~/.datamarten` 即可备份或迁移。

## 从源码编译 Harness 插件

环境要求：Node.js 24+、pnpm 11（建议先执行 `corepack enable`）、Flutter 3.38+ / Dart 3.8+。

```bash
pnpm install
pnpm run build
pnpm run flutter:get
pnpm run flutter:build
pnpm run datamarten:notices
pnpm run package:datamarten-bundle
```

编译产物为 `dist/datamarten-harness-desktop-*.tgz`，在 Harness Desktop 中按上面的安装步骤安装即可。

## 项目结构

```text
.
├─ apps/           # 独立运行时与 Harness Host 入口
├─ packages/       # 工作流内核、执行器、数据表、AI 编排、MCP 与 Harness 适配
├─ flutter/        # DataMarten UI 界面（Flutter Web 实现）
├─ scripts/        # 打包、发布检查和数据迁移脚本
└─ tooling/        # 依赖边界与构建辅助
```

DataMarten 以 DeepSeek Harness 插件为主要使用形态；内部采用 **kernel-first** 设计，工作流内核保持独立，Harness 作为 AgentRuntime 宿主，其他框架也可通过 MCP 接入。源码包职责见 [packages/README.md](packages/README.md)。

## 许可证

DataMarten 自有代码使用 MIT License，见 [LICENSE](LICENSE)。第三方依赖声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
