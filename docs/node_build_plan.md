# DataMarten 节点建设计划

- 日期：2026-12-06
- 目标：按 dataC 节点顺序补齐常用节点，Agent-Browser 与扣子不做
- 原则：不复刻 `LftDataNode` 类体系，按 NodeType + executor + 编辑器实现行为

## 现有节点（复用）

- ffmpeg：transcode / trim / extract_audio / gif / download / run_raw
- http.request
- llm.complete
- script.run
- workflow.run
- agent.run
- data.table_define / write / query
- office.excel_read / write
- pdf.extract_text
- flow.condition

## 废弃

- browser.open / get_content / click / fill / screenshot / wait
- 迁移到 Playwright 节点后删除旧 executor
- 不做 Playwright CLI 包装节点

## 不做

- Agent-Browser 全组
- 扣子全组
- 内置浏览器

## WP

| WP | 内容 | 估时 |
|---|---|---|
| N0 | Playwright 基础：BrowserResolver（Chrome → Chromium → 安装 Chromium）、BrowserSessionManager（browser/context/page 生命周期、并发隔离、关闭）、节点测试模板 | 2–3 天 |
| N1 | curl.run、markitdown.convert | 1–2 天 |
| N2 | Playwright 核心：open、goto、config_print、click、dblclick、fill、type、select、check、uncheck、hover、drag、upload、resize、wait | 3 天 |
| N3 | Playwright 会话/状态：session、storage、storage_data、attach、cookie、network、route | 2–3 天 |
| N4 | Playwright 采集/诊断：snapshot、screenshot、pdf、tracing、dialog、tabs、keyboard、mouse、get_element_html、get_attribute、get_page_info、testing、eval、request | 2–3 天 |
| N5 | 旧 browser.* 标记 deprecated、迁移映射、删除旧 executor | 1–2 天 |
| N6 | wait、output、return、exception、counter、counter_reset | 2–3 天 |
| N7 | object_make/merge/destruct、data_construct、array_info、system_data、var | 2–3 天 |
| N8 | operation、string.concat、string.replace、text.regex、data.json、type_convert | 2–3 天 |
| N9 | datetime.format、datetime.boundary、datetime.operation、first_not_null | 1–2 天 |
| N10 | table_info、table_delete、input、excel_export、table_pdf_export | 2–3 天 |
| N11 | file_path、files、file_read_write、folder_create、file_delete、path_exists、base64、url.encode、url.parse、gbk、html.clean | 2–3 天 |
| N12 | signature、jwt、api_sign、api.plugin | 2–3 天 |
| N13 | comment、extension_component | 1–2 天 |

总计约 25–35 天。

## 浏览器策略

1. 优先用户安装的 Google Chrome（`channel: 'chrome'`）；
2. Chrome 不可用时使用 Playwright Chromium；
3. Chromium 也缺失时才安装；
4. 使用独立 context，不读写用户个人 Chrome profile；
5. 运行结束/取消/异常统一关闭 browser/context/page；
6. 上传、下载、截图、PDF 路径限制在任务数据目录。

## 每个 WP 的完成标准

1. NodeType 输入/输出 schema、分类、示例；
2. executor + 单测；
3. 节点专用属性编辑器；
4. 输出参数可被引用选择器看到；
5. planner 可搜索并选中；
6. 画布可添加、运行、撤销；
7. 测试通过、提交、推送。

## 顺序

N0 → N1 → N2 → N3 → N4 → N5 → N6 → N7 → N8 → N9 → N10 → N11 → N12 → N13。
N2–N4 依赖 N0；N5 在 Playwright 稳定后执行；N6 之后互不阻塞。

## 进度

- N0 ✅ 2026-12-06：BrowserResolver（Chrome → Chromium → 安装 Chromium）、
  BrowserSessionManager（按 run 复用 browser、隔离 context/page、release/closeAll）、
  单测 4 个通过；真实 smoke 使用系统 Chrome 158.0.8127.88 启动成功。
- N1 ✅ 2026-12-06：`curl.run`、`markitdown.convert`；executor 单测 3 个通过；
  真实 smoke curl 抓取 example.com（577 字节），markitdown 把 HTML 转成 Markdown。
- N2 ✅ 2026-12-06：Playwright 核心 15 个动作节点；按 run 复用 BrowserSession；
  单测覆盖 open/click/失败返回；真实 smoke 用系统 Chrome 打开 example.com，
  title=Example Domain，version=158.0.8127.88。
- N3 ✅ 2026-12-06：session/storage/storage_data/attach/cookie/network/route 7 个节点；
  支持多页切换、storageState 保存/加载、CDP 连接、Web Storage、网络记录、路由 Mock；
  真实 smoke：localStorage 读写成功、网络记录 2 条、会话页信息正常。
- N4 ✅ 2026-12-06：snapshot/screenshot/pdf/tracing/dialog/tabs/keyboard/mouse/
  get_element_html/get_attribute/get_page_info/testing/eval/request 14 个节点；
  真实 smoke：eval=2、页面 title 正常、截图落盘、aria snapshot 正常；
  同时修复 catalog 默认 50 条截断，改为 200，避免节点增多后 CLI 漏列。
- N5 ✅ 2026-12-06：直接删除全部 `browser.*` 节点、旧 browser executor 与
  agent-browser/HarnessBrowserExecutor 适配层，不做 deprecated；种子改为
  browser.playwright.open + browser.playwright.get_element_html；已有含 browser.* 的任务按旧数据处理。
- N6 ✅ 2026-12-06：新增 flow.wait/output/return/exception/counter/counter_reset；
  counter 按 run 存内存并支持 increment/set/reset；return 当前仅记录 returned=true，
  不做提前终止（引擎仍按拓扑执行）；exception 主动抛错。
- N7 ✅ 2026-12-06：新增 data.object_make/object_merge/object_destruct/construct/
  array_info/system/var；单测覆盖对象构造合并解构、数组信息、系统值、任务变量读写。
- N8 ✅ 2026-12-06：新增 data.operation、string.concat、string.replace、
  text.regex、data.json、data.type_convert；单测覆盖算术、拼接替换、正则、JSON、类型转换。
- N9 ✅ 2026-12-06：新增 datetime.format/boundary/operation、data.first_not_null；
  单测覆盖格式化、日期加减、边界和首个非空值。
- N10 ✅ 2026-12-06：新增 data.table_info/table_delete、io.input、
  office.excel_export、office.table_pdf_export；表格 PDF 用 Playwright 渲染 HTML 后导出。
- N11 ✅ 2026-12-06：新增 io.file_path/files/file_read_write/folder_create/
  file_delete/path_exists、encode.base64/gbk、url.encode/parse、html.clean。
- N12 ✅ 2026-12-06：新增 security.signature/jwt、api.sign、api.plugin；
  JWT 支持 HS256 签发/校验。
- N13 ✅ 2026-12-06：新增 flow.comment、component.extension。

## 完成情况

N0–N13 全部完成。Agent-Browser 与扣子未建设；`browser.*` 已删除；
Playwright 节点共 36 个（核心 15 + 会话/状态 7 + 采集/诊断 14）。

## 流程编辑能力对齐

- W1 ✅ 2026-12-06：新增 `WorkflowService.runNode` / `stopNodeRun`；
  单节点使用最近运行上下文解析输入，不推进 revision；
  节点卡片运行按钮调用单节点接口，运行中显示停止。
- W2 ✅ 2026-12-06：节点下方结果卡片，状态标题、结果摘要、复制、展开/折叠；
  运行中/失败/成功状态色；结果卡与节点卡片命中区域独立。
- W4 ✅ 2026-12-06：PW open 字段中文说明补齐；channel 按 browserName 显隐；
  saveVideo 子字段按 enabled 显隐；saveVideo 录制需显式 enabled。
- W3 ✅ 2026-12-06：运行/暂停/停止/继续状态机已有；补齐暂停节点橙色高亮；
  运行中禁止编辑与单节点并行运行。
- W5 ✅ 2026-12-06：流程重命名；任务级 Playwright 全局设置
  （显示浏览器窗口、隔离会话），并注入运行变量供 PW 节点使用。
- W6 🟡 2026-12-06：完成节点复制/粘贴（Ctrl+C / Ctrl+V）、自动布局、
  Ctrl/Shift 多选、Shift 拖拽框选和批量删除；连接重连仍待补。
- W7 待执行。

## 数据表与变量对齐

- T0 ✅ 2026-12-07：TableStore 支持重命名/更新字段/按主键删记录；
  service/API 增加建表、改表、删表、改字段、清空、写记录、删记录；
  任务变量增加 defaultValue，运行时缺失时回退默认值。
- T1 ✅ 2026-12-07：工具栏数据表入口、浮动数据表面板、
  表切换/记录浏览/刷新/清空；打开时关闭其他左侧面板。
- T2 ✅ 2026-12-07：数据表管理（新建/删除/改 ID、字段增删排序、
  名称/描述/类型/主键）、记录新增/编辑/删除（需主键）。
- T3 ✅ 2026-12-07：变量表格式编辑、默认值、工具栏变量入口。
- T4 ✅ 2026-12-07：表 ID 变更同步节点 input.table 引用；
  字段描述贯通能力层。
- T5 ✅ 2026-12-07：数据集/服务 48 项测试通过；表 CRUD/重命名
  API 冒烟通过。
- R1 ✅ 2026-12-07：单组 CSV/Excel 导入导出、表结构 JSON 导入导出。
- R2 ✅ 2026-12-07：稳定 rowId，无主键表也可编辑/删除。
- R3 ✅ 2026-12-07：data.table_* 节点使用表下拉，可跳转表管理。
- R4 ✅ 2026-12-07：变量当前值/默认值、唯一性与保留名校验。
- R5 ✅ 2026-12-07：rowId API 冒烟通过；数据集/服务测试通过。
- 明确不做：本地/云端双组、双 Sheet 导出、“本地数据/云端数据”两列表头。
- R2+ ✅ 2026-12-07：记录分页、多选批量删除。
- R2++ ✅ 2026-12-07：导入字段映射与主键冲突预览。
- 数据表与变量单组方案已全部落地。
- D1–D5 ✅ 2026-12-07：表名与隐藏 ID 分离；ID 为
  `tbl_xxxxxxxx` 短随机值；改表名不影响节点引用；
  执行器支持表名或 ID；UI 显示表名。

## Playwright 参数补齐

- P0 ✅ 2026-12-06：`browser.playwright.open` 增加浏览器/上下文/超时配置；
  BrowserSessionManager 支持 browserName、channel、executablePath、args、proxy、
  viewport、locale、userAgent、storageState、permissions、serviceWorkers、默认超时；
  另支持 cdpEndpoint、recordVideo、initScript、outputDir 等高级项；
  `userDataDir` 使用 persistent context 实现会话隔离（优先系统 Chrome，回退 Chromium）。
- P1 ✅ 2026-12-06：新增 go_back、go_forward、reload、close；
  open/goto 支持 waitUntil 与 navigation timeout。
- P2 ✅ 2026-12-06：dblclick 增加 button；fill 增加 submit；wait 增加 selectorType；
  snapshot 增加 target/filename/depth；screenshot/pdf 支持 filename 与 target。
- P3 ✅ 2026-12-06：request 增加 query/contentType/saveDir/fileName；
  network 支持 allowedOrigins/blockedOrigins 过滤。
- P4 ✅ 2026-12-06：嵌套对象参数改为可折叠分区，open 的
  browser/launchOptions/contextOptions/timeouts 分组显示。
