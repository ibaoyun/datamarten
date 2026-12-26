# DataMarten 2.0（Loom）重排计划

- 日期：2026-12-05
- 唯一验收标准：**用户在 Harness 中用自然语言描述目标，DataMarten 能完成：计划 → 命令批次 → 校验/修复 → 应用 → 运行 → 失败修复。**
- 说明：本文件重排自旧版计划。旧版 Phase 0–6 的实现仍然有效，但“库完成”不再等同于“目标完成”。本轮只按上面的唯一验收标准排序。

## 1. 现状盘点

### 1.1 真能用（已有端到端路径）

| 能力 | 事实 | 证据 |
|---|---|---|
| 工作流编辑与持久化 | 创建/编辑/保存/重载、revision、undo | [wp1.11-editor-mvp.md](spikes/wp1.11-editor-mvp.md) |
| 执行引擎 | HTTP/脚本/数据集/浏览器/LLM/Agent 节点，运行记录，暂停恢复 | [wp2.5-pause-resume.md](spikes/wp2.5-pause-resume.md)、[wp6.8-llm-node.md](spikes/wp6.8-llm-node.md) |
| Harness 内运行 | `agent.run`、`dm_*` 节点工具、事件桥、审批策略 | [wp3.4-agent-node.md](spikes/wp3.4-agent-node.md)、[wp3.6-tool-approval.md](spikes/wp3.6-tool-approval.md) |
| 外部 MCP 读写 | 外部进程可 read/validate/apply/run | [wp4.3-external-agent.md](spikes/wp4.3-external-agent.md) |
| 旧版任务迁移 | `.tsk`/`.db` 导入、数据表校验、导入报告与修复清单 | [ui-legacy-import.md](spikes/ui-legacy-import.md) |
| 独立壳与桌面包 | standalone shell、Harness Desktop 资源包 | [wp7.1-standalone-shell.md](spikes/wp7.1-standalone-shell.md)、[wp7.2-desktop-pack.md](spikes/wp7.2-desktop-pack.md) |

这些能力可以继续作为底座使用，不是本计划重点。

### 1.2 做完但没接线（本轮主要工作）

| 能力 | 现状 | 缺口 |
|---|---|---|
| Planner / 修复循环 | `planWorkflowWithRepair`、`planToCommandBatch` 有实现和单测 | 没有任何生产调用方；runtime/API/adapter/UI 均未引用 `@datamarten/planner` |
| Authoring session | `WorkflowAuthoringSession` 支持 apply/diff/undo | 只被 planner 自己的测试实例化 |
| 编排 Skill | `@datamarten/skills` 已在 Harness Web profile 加载 | 只注册提示词；Skill 提到的 workflow 编辑工具在 adapter 中不存在 |
| Planner prompt / step preset | prompt 与 PlanStep preset/tools 映射已实现 | 未注入任何 Harness preset，也未映射成工具调用 |
| 干跑 + 运行检查 | `runWorkflowCheck` 库函数存在 | 未接入 UI 或修复循环 |
| MCP 写工具 | MCP 有 read/validate/apply/run | 未挂载到 Harness profile；其中也没有 plan/authoring 工具 |

证据：

- `@datamarten/planner` 只出现在自己的 `package.json`、README 和测试中，没有其他 package 依赖它。
- [adapter-harness/src/agent_runtime.ts](../../datamarten/packages/adapter-harness/src/agent_runtime.ts) 注册的是 `dm_*` 节点能力工具，不是工作流编辑工具。
- [adapter-harness/src/index.ts](../../datamarten/packages/adapter-harness/src/index.ts) 暴露 `workflowService`，但没有 planner/authoring 服务。
- [mcp-server/src/index.ts](../../datamarten/packages/mcp-server/src/index.ts) 的工具列表没有 plan/authoring。
- `lib/web/editor` 中搜索 `planner`、`authoring`、`自然语言`、`生成流程`，零匹配。

### 1.3 压根没做

| 缺口 | 影响 |
|---|---|
| Harness agent 可调用的 workflow read/apply/run 工具 | Skill 无法真正改流程 |
| 统一 AuthoringService（计划会话、apply、undo） | 库无法被 API/UI/工具复用 |
| 自然语言入口与计划/diff 审阅 | 用户看不到、也无法确认 AI 要改什么 |
| 运行失败 → 自动修复闭环 | 验收链路的最后一段不存在 |
| HTTP authoring API | DataMarten UI/独立模式无法调用 |
| 本地安全（WP7.3）与发版硬化 | 不能安全交付 |

## 2. 唯一验收场景

固定场景，后续所有 WP 都为它服务：

> 在 Harness 聊天中说：“请求本地测试接口，把返回的 title 写入 result 表。”

必须满足：

1. agent 调用 planner 工具生成流程计划，并展示节点、连线、参数与预期输出；
2. 计划阶段不写入任务；
3. 校验/修复通过后应用，任务 revision 增加；
4. 打开 DataMarten 面板能看到生成的流程；
5. 运行成功，`result` 表出现预期记录；
6. 用户再说“把超时改成 10 秒”，agent 能生成增量计划、展示 diff、应用；
7. 撤销该轮后，revision 与流程恢复；
8. 人为制造一次节点失败，agent 能根据运行问题修复并重跑成功。

自动化部分用确定性 fake AgentRuntime 覆盖计划和修复；真实模型只做一次 Harness 手工 smoke，避免把模型随机性当回归。

## 3. 计划原则

1. **先接线，再加功能。** 不再新增节点能力，除非验收场景缺它。
2. **每个 WP 独立提交、独立验收。** 验收必须是命令或可复现操作，不是“代码已写”。
3. **集成单独成 WP。** 不再把 API、工具、UI、测试塞进一条长进度。
4. **冻结旧版导入。** 除阻断验收的 bug，不再做筛选、备份、CSV、草稿类打磨。
5. **Harness 是主入口。** DataMarten 独立 UI 的 AI 面板是应做项，不作为唯一验收前提。

## 4. 工作包

### Phase A：Harness 自然语言编排（必需，先做）

| WP | 内容 | 验收 | 依赖 | 估时 |
|---|---|---|---|---|
| A1 | Harness workflow 工具面：注册 `dm_list_tasks`、`dm_create_task`、`dm_read_workflow`、`dm_validate_commands`、`dm_apply_commands`、`dm_run_workflow`、`dm_get_run`；任务/流程解析、无任务时新建、revision 冲突结构化返回；同步修正 SKILL 中的工具名 | Harness testkit 中 agent 能创建/读取任务 → apply 一个节点 → run；工具在默认 agent/preset 中可见 | 3.8 | 1–2 天 |
| A2 | `AuthoringService`：在 planner 包新增计划会话；封装 `planWorkflowWithRepair` + `WorkflowAuthoringSession`；`plan(goal)` 只读，`apply(planId)` 应用一轮，`undoLast()` 回滚；保存 expectedRevision、diff、attempts | 纯库集成测试（fake AgentRuntime）：目标 → 计划 → 修复 → apply → diff → undo；revision 冲突报错且不写入 | A1、5.5、5.6 | 1–2 天 |
| A3 | Harness authoring 工具：`dm_author_plan`、`dm_author_apply`、`dm_author_undo`；工具结果渲染可读计划与 diff；计划阶段不写；apply 必须带 planId/expectedRevision；更新 SKILL 和 planner prompt 的调用顺序 | Harness 工具测试：plan 不写入；apply 后 revision +1；undo 恢复 revision；工具输出含计划、diff、下一步建议 | A2 | 1 天 |
| A4 | 自然语言端到端验收：固定场景跑真实 Harness agent；补 preset/skill 可见性、任务解析、工具结果渲染；录一次完整 trace | 第 2 节场景 1–6 通过；任务、流程、表记录可从 API 复核 | A3、A1 | 2 天 |
| A5 | 运行失败修复：运行问题结构化回灌到 authoring plan/repair；限制修复轮次；失败时返回可读问题而不是静默重试 | 注入失败节点：首轮运行失败 → agent 修复参数/节点 → 重跑成功；超轮次有明确错误 | A4、5.7 | 1–2 天 |
| A6 | 编排稳定性：`dm_author_plan` 继承调用方 agent 的 provider/model；ASCII goal 无精确全词命中时回退到部分命中 | 不显式传 provider/model 的真实 agent 调用可行；英文 goal 能选到 `script.run` | A5 | 0.5–1 天 |

**第一个可演示里程碑：A4。** 到 A4 才算“用户说一句话能建流程并跑一次”。A5 才满足唯一验收标准的“失败修复”。

### Phase B：可审阅入口（应做，不阻塞 Harness 验收）

| WP | 内容 | 验收 | 依赖 | 估时 |
|---|---|---|---|---|
| B1 | HTTP authoring API：`POST /v1/tasks/:id/authoring/plan`、`/apply`、`/undo`；复用 A2 的 AuthoringService；返回计划、diff、revision | curl 完成 plan → apply → undo；plan 阶段无写入 | A2 | 1–1.5 天 |
| B2 | DataMarten AI 编排面板：自然语言输入、计划/diff 预览、应用、撤销；调用 B1 | 面板完成一次建流程和一次增量修改；不手工拖节点 | B1、A4 | 2–3 天 |
| B3 | Harness 工具结果深链：apply 成功后返回任务/流程 URL，聊天中可直接打开 DataMarten 审阅 | 点击链接打开对应任务/流程 | A4 | 0.5 天 |

B1/B2 是“看得见、可审阅”的体验补强。Harness 纯聊天已经能完成 A4 时，它们不能阻塞 A4。

### Phase C：外部可替换性（应做）

| WP | 内容 | 验收 | 依赖 | 估时 |
|---|---|---|---|---|
| C1 | MCP authoring 工具：`datamarten_plan_workflow`、`datamarten_apply_plan`、`datamarten_undo_authoring`，复用 A2 | 外部 MCP client 完成 plan → apply → undo | A2 | 1 天 |
| C2 | Authoring 适配器一致性测试：同一目标在 Harness 工具、HTTP、MCP 上行为一致 | 三个入口的 revision/diff/错误码一致 | A3、B1、C1 | 1 天 |

### Phase D：交付硬化（验收通过后）

| WP | 内容 | 验收 | 依赖 | 估时 |
|---|---|---|---|---|
| D1 | WP7.3 本地安全：127.0.0.1、随机端口、启动令牌 | 端口扫描无法访问；编辑器与 API 正常连接 | A4 | 1 天 |
| D2 | Harness Desktop 自然语言 smoke：打包 skills + adapter + 工具，重跑 A4 场景 | 安装包内完成一次自然语言建流程并运行 | A4、D1 | 1–2 天 |
| D3 | 旧 Phase 7.4–7.8：许可、观测、升级 smoke、性能、发版 | 按原验收逐项通过 | D2 | 每项 1–3 天 |

旧版导入不再新增 WP。现有实现保留，只接受阻断迁移的缺陷修复；筛选、备份、CSV、草稿类需求进入 backlog，不进入当前主线。

## 5. 依赖顺序

```text
A1 工具面
  └─▶ A2 AuthoringService
        └─▶ A3 authoring 工具
              └─▶ A4 自然语言端到端
                    ├─▶ A5 运行失败修复（唯一验收完成）
                    ├─▶ B1 HTTP API ──▶ B2 AI 面板
                    ├─▶ B3 深链
                    └─▶ D1 安全 ──▶ D2 Desktop smoke ──▶ D3 发版
A2 ─▶ C1 MCP authoring ─▶ C2 一致性
```

- A4 之前不准插队做 UI 打磨或导入扩展。
- B1/B2 可以在 A4 后并行，但不能改变 A4 的验收口径。
- C1/C2 不影响 Harness 验收，但影响“可替换性”。

## 6. 第一件事与理由

**第一件事：A1，先把 Harness 的 workflow read/apply/run 工具接上。**

理由：

1. 这是当前 Skill 与实际能力之间最硬的断点。`SKILL.md` 已经告诉 agent 使用工作流编辑工具，但 adapter 只提供 `dm_*` 节点工具。
2. 它是所有后续方案的共同底座。无论走 planner，还是 agent 直接规划，都必须先能读、校验、应用、运行工作流。
3. 它可以在不引入 planner 嵌套调用的前提下独立验收，风险最低，能最快得到“agent 真的能改一条流程”的证据。
4. A1 完成后，A2/A3 只是把“规划质量”和“审阅/撤销”接上，不会推翻工具层。

A1 的验收不是“工具注册成功”，而是：**测试中 agent 调用工具读取一个真实任务，应用一个 `add_node` 命令，再运行该流程并拿到 runId。**

## 7. 明确不做（本轮）

- 不新增浏览器/数据表/LLM 节点能力。
- 不做旧版导入的筛选、备份、CSV、草稿、报告类新功能。
- 不重构 Flutter 画布与 dataC 布局。
- 不为 planner 做多候选、并行采样、自动澄清。
- 不在 A4 前做独立 AI UI。
- 不把“库有测试”当作 WP 完成。

## 8. 旧进度归档

旧版 Phase 0–7.2 的实现与 spike 链接仍有效，详见 git 历史与 `docs/spikes/`。本计划只改变“完成”的定义：

- **库完成**：有实现和单测，但没有用户可触达入口。
- **接线上线**：有 API/工具/UI 入口，并通过本计划第 2 节的端到端验收。
- 旧计划中 Phase 5 的 WP5.3–5.9 属于“库完成”，在新计划中由 A2–A5 补集成。

## 9. 进度

- A1 ✅ Harness workflow 工具面：`dm_list_tasks`、`dm_create_task`、`dm_read_workflow`、`dm_validate_commands`、`dm_apply_commands`、`dm_run_workflow`、`dm_get_run` 已注册为 Host 级工具；默认 agent 可通过工具完成读取、校验、应用 `add_node` 并运行拿到 runId。测试见 `adapter-harness/tests/workflow_tools.spec.ts`，全量 271 测试通过。2026-12-05。
- A2 ✅ AuthoringService：planner 包新增计划会话，`plan()` 只读并保留 attempts/expectedRevision，`apply(planId)` 应用一轮并返回 diff，`undoLast()` 返回撤销 diff；测试覆盖 repair、apply、undo、外部编辑后的 revision 冲突。见 `planner/tests/authoring_service.spec.ts`。2026-12-05。
- A3 ✅ Harness authoring 工具：`dm_author_plan`（只读计划 + previewDiffText）、`dm_author_apply`（planId + expectedRevision，返回 diff）、`dm_author_undo`（返回撤销 diff）；已注册到默认 agent，SKILL 改为 planner 优先。测试覆盖计划不写、应用、撤销、结构化冲突。2026-12-06。
- A4 ✅ 自动化端到端契约 + 真实模型 smoke：默认 Harness agent 调用 `dm_author_plan`（嵌套 planner）→ 只读预览 → apply → run 成功 → undo；直接 `dm_apply_commands` 的增量编辑也会记录为可撤销 round。真实 smoke 创建 `A4 Real`（task `dba63f50...`），run `28a0845a...` 状态 completed，DataMarten 面板可见。证据见 [a4-a5-real-smoke.md](spikes/a4-a5-real-smoke.md)。2026-12-06。
- A5 ✅ 自动化修复回路 + 真实模型 smoke：`script.run` 返回 `ok=false` 时 `checkRunRecord` 产出 `node-output` 问题；`dm_get_run` 返回结构化 issues；失败 round 可撤销，带 issues 重新 plan/apply/run 成功。真实 smoke 创建 `A5 Real`（task `c3f38b80...`），失败 run `b0b4152f...`，修复后 run `df428292...` 状态 completed。2026-12-06。
- A6 ✅ 编排稳定性：`dm_author_plan` 从调用方 `exec.agent.model.current()` 继承 provider/model；catalog 精确 ASCII 全词无结果时回退到部分命中覆盖率。测试覆盖默认模型继承和英文 goal 选中 `script.run`。2026-12-06。
- B1 ✅ HTTP authoring API：`/v1/tasks/:id/authoring/plan|apply|undo`，复用 `AuthoringService`；plan 阶段无写入，apply 校验 planId/taskId/expectedRevision，冲突返回结构化错误；未注入 authoringService 时返回 503 `authoring-not-configured` 并说明缺 AgentRuntime。测试见 `adapter-standalone/tests/authoring_api.spec.ts`。2026-12-06。
- B2 ✅ DataMarten AI 编排面板：目标输入、计划步骤、diff 预览、应用、撤销全部走 B1 路由；Flutter Web smoke 验证 revision 0 → 1 → 2、节点 0 → 1 → 0；缺少 LLM runtime 时显示可操作错误。见 [b2-authoring-panel.md](spikes/b2-authoring-panel.md)。2026-12-06。
- B3 ✅ Harness 工具结果深链：read/apply/run/undo 等成功结果返回 `reviewUrl`/`reviewMarkdown`；Flutter 编辑器支持 `task`/`workflow` 查询参数直接打开任务流程。深链打开 `A4 Real` 画布已验证。见 [b3-c1-authoring-links-mcp.md](spikes/b3-c1-authoring-links-mcp.md)。2026-12-06。
- D1 ✅ 本地安全：standalone API/静态编辑器只允许 127.0.0.1/localhost/::1；API 与编辑器端口默认随机；token 每次启动随机生成；adapter 在固定回环 8767 提供 Origin 限制的 bootstrap，Harness client 动态获取随机 URL/token，不再使用固定 dev-token。测试覆盖非回环拒绝、随机 token、bootstrap 允许/拒绝 Origin；真实 Harness iframe 已用随机端口/令牌加载。见 [d1-local-security.md](spikes/d1-local-security.md)。2026-12-06。
- D2 ✅ Harness Desktop 插件包 smoke：打包 adapter/skills/client/Flutter Web，安装到独立 `d2smoke` profile；修复 fresh profile `[]` patch 拼接；真实模型创建 D2 Pack、plan→apply→run 成功，reviewUrl 使用随机端口/令牌。签名安装包仍属 D3/7.8。见 [d2-pack-smoke.md](spikes/d2-pack-smoke.md)。2026-12-06。
- D3 🟡 发布硬化：7.4 NOTICE 扫描（102 包、0 缺失）并入插件包；7.5 `datamarten doctor` 诊断；7.6 升级后 profile 自检脚本；7.7 `pnpm datamarten:perf` 性能门禁（冷启动/100 节点/读模型/堆增长）；7.8 `datamarten:release-check` 版本一致性与产物哈希 manifest，并已生成未签名 NSIS 安装器（313MB）+ `win-unpacked`，内置 runtime smoke 通过；未签名 Desktop 实机启动后 DataMarten 侧栏与随机端口 iframe 正常。仅剩真实签名、自动更新与发布上传依赖 Harness release pipeline。见 [release_checklist.md](release_checklist.md)。2026-12-06。
- 最终验收 ✅ 主 Harness Web 上真实模型一句话创建 `Final Acceptance`，plan→validate→apply→run 全部成功；run `02682b8d-4605-47f2-b1a1-0df46233c387` completed，API 复核通过。见 [final-acceptance.md](spikes/final-acceptance.md)。2026-12-06。
- C1 ✅ MCP authoring 工具：`datamarten_plan_workflow`、`datamarten_apply_plan`、`datamarten_undo_authoring`；复用 AuthoringService，plan 只读、apply 校验 plan/task。测试覆盖 plan→apply→undo。2026-12-06。
- C2 ✅ Authoring 三入口一致性：HTTP/MCP/Harness 对同一 plan/apply/undo 场景均得到 revision 0→1→2；测试见 `adapter-harness/tests/authoring_conformance.spec.ts`。2026-12-06。
