# DataMarten for Harness Desktop

DataMarten 1.0 的 Harness Desktop 插件包。包含：

- DataMarten Host adapter（工作流引擎、任务/分区存储、本地 API、MCP 服务）
- AI 流程编排 skills / prompts
- Harness 侧边栏与主面板客户端插件
- 内置 Flutter Web 编辑器

## 安装

在 Harness Desktop 中直接发送对话：

```text
请安装本地插件：D:\path\to\datamarten-harness-desktop-1.0.0.tgz
```

也可以打开 **Plugins → Add plugin**，输入压缩包对应的本地目录路径。

安装完成后按提示重启 Harness Desktop，侧边栏会出现 DataMarten。

## 数据目录

首次使用会自动创建统一数据根目录：

```text
~/.datamarten/
  tasks/
  components/
  pwprofiles/
```

不需要手动创建或迁移数据。

## 要求

- Harness Desktop `0.2.3-alpha.3` 及以上（`<0.3.0`）
- Playwright 首次运行会使用本机 Chrome/Edge，或自动安装 Chromium
