# @datamarten/planner

Turn a natural-language goal plus capability candidates into a validated,
readable step plan. Planning does not mutate a workflow; command generation is
the next stage.

```ts
import { CapabilityCatalog } from '@datamarten/catalog'
import { planWorkflow } from '@datamarten/planner'

const { plan, candidates } = await planWorkflow({
  goal: '打开公告页面抓取正文并写入表格',
  catalog,
  runtime,             // AgentRuntime (Harness or another adapter)
  workflow,            // optional workflow read model
  preset: 'planner',
})
```

- `buildPlanningBrief()` extracts explicit requirements such as named WebAPI
  methods and website-collection Playwright use.
- Task-level user memory (`taskMemories`) is injected into both the blueprint
  and node-planning prompts, scoped to the task plus the current workflow.
- `generateWorkflowBlueprint()` first decomposes complex goals into workflow
  roles, data tables, ordered stages, capability groups, and mandatory bindings.
  Its compact capability directory avoids embedding every node definition.
- `buildPlannerPrompt()` embeds the goal, planning brief, workflow blueprint,
  existing workflow, and only the candidates selected by the blueprint's
  capability groups plus light text search.
- Constraints are checked after node planning: explicit WebAPI methods must use
  `api.method` with the exact method id, website collection must use Playwright,
  and `browser.playwright.request` needs an upstream `browser.playwright.open`
  in the same workflow. Repair receives these violations.
- `planWorkflow()` asks the runtime for the `WORKFLOW_PLAN_JSON_SCHEMA` output,
  parses structured JSON or fenced text, and validates:
  - known step ids / no duplicates
  - typeKey must come from the candidate list
  - `dependsOn` targets must exist and remain acyclic
  - step count limit
- `parseWorkflowPlan()` and `validatePlan()` are exported for use by other
  planners or tests.
- `planToCommandBatch()` turns the plan into `add_node` / `set_param_value` /
  `connect` commands, remaps `#stepId/path` references to generated node ids,
  avoids id collisions, and dry-runs the batch with the current workflow.
- `planWorkflowWithRepair()` plans, validates the batch, and feeds semantic or
  command issues back to the model for up to `maxRounds` (default 3), returning
  the valid plan/batch and every attempt; `PlanRepairError` carries the failed
  attempts.
- `WorkflowAuthoringSession` applies a batch through `WorkflowService`, records
  before/after `WorkflowDiff`, keeps inverse commands, and undoes the last AI
  round. External edits after the round make undo fail with
  `AuthoringConflictError`.
- `AuthoringService` stores plan sessions: `plan()` loads task memory when a
  `taskMemoryStore` is configured, generates the brief and
  blueprint, provisions/extends blueprint tables, creates missing standard
  collection workflows for an empty task, and runs the repair loop per workflow;
  `apply(planId)` consumes one session with the recorded expected revision, and
  `undoLast()` returns the applied round plus the undo diff.
- `previewCommandBatch()` dry-runs an edit batch without writing.
- `runWorkflowCheck()` starts a run, waits for a settled state, and turns failed
  nodes / run errors into structured `RunCheckIssue`s.

Plan shape:

```json
{
  "goal": "...",
  "summary": "...",
  "steps": [
    {
      "id": "open",
      "title": "打开公告页",
      "typeKey": "browser.open",
      "reason": "先加载页面",
      "dependsOn": []
    },
    {
      "id": "analyst",
      "title": "分析公告",
      "typeKey": "agent.run",
      "reason": "开放式总结",
      "preset": "analyst",
      "tools": ["browser.get_content"],
      "input": { "prompt": "总结抓取结果" },
      "dependsOn": ["open"]
    }
  ],
  "notes": []
}
```

`preset`/`tools` are only valid on `agent.run` steps. Tools are checked
against the full capability catalog. Presets may include subagent tools, so a
step can delegate through its preset while direct node calls stay limited to
`tools`.

Literal loops use `repeat`:

```json
{
  "id": "open",
  "typeKey": "browser.open",
  "repeat": { "items": ["https://a", "https://b"] },
  "input": { "url": "{{item}}", "note": "iteration {{index}}" }
}
```

`expandPlanLoops()` unrolls `repeat` into explicit steps (`open-1`, `open-2`),
substitutes `{{item}}`/`{{index}}`, chains iterations when `sequential` is not
false, and fans downstream dependencies in over every copy. Dynamic arrays
should use a script step instead.
