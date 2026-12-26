# ADR-0002: UI 采用 Flutter Web + iframe

- 状态：Accepted
- 日期：2026-12-04

## 背景

DataMarten 需要作为 Harness 的左侧导航项，并在主面板中显示业务界面。现有 UI 是 Flutter 桌面应用，工作流画布与表单资产成熟。Harness 主面板是 React 组件。

考虑过三条路线：

1. React 重写主界面；
2. Flutter Web + iframe；
3. 独立 Flutter 桌面窗口。

## 决策

采用 **Flutter Web + iframe**：

- DataMarten 主界面继续用 Flutter 编写，目标是 Flutter Web。
- Harness 侧只做一个薄客户端插件：注册 `sidebar.panellist` 导航项和 `main` 面板，渲染 iframe。
- Flutter Web 资源优先由 Harness Host 插件在**同源路径**（如 `/datamarten/`）提供，避免跨域、CSP、主题同步问题。
- 独立运行时，Flutter Web 也可直接在浏览器中打开。
- UI 层不得使用 `dart:io`、`ffi`、`win32`、`sqlite3`、`window_manager` 等原生能力；这些能力通过契约调用 Runtime。

## 后果

- 正面：保留现有 Flutter UI 资产与技术栈；React 壳很薄，Harness 升级影响面小。
- 正面：UI 与 Harness 解耦，可独立在浏览器运行。
- 负面：iframe 集成较浅（主题、快捷键、文件对话框、剪贴板需适配）。
- 负面：现有 Flutter 代码需要 Web 安全子集与条件导入。

## 备选方案

- React 重写：集成最深，但工作流画布/表单全部重做，成本过高且与 Node 重写风险叠加。
- 独立 Flutter 窗口：UI 改动最小，但不满足“Harness 主面板视图”的产品定义。
