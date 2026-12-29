---
name: datamarten-workflow-authoring
description: Build and modify DataMarten tasks and workflows from natural language using catalog-driven planning, transactional command edits, validation, runs, and repair.
whenToUse: Use when the user asks to create, change, explain, or repair a DataMarten workflow, task, node connection, or node parameters.
---

# DataMarten workflow authoring

## Core loop

1. **Read** the task and workflow before editing. Keep its `revision`.
2. **Decompose** complex full-task goals before node selection: identify the
   goal type, explicit named integrations/constraints, target URL, workflow
   roles, ordered stages, and data tables. For a full collection from scratch,
   default to main → transition/list collection → landing collection workflows
   and transition + result + collected-marker tables. Confirm the result table
   schema and identify the entry page role before planning (capture a local
   page snapshot, analyze it locally, and save an entry probe report). For a
   landing-page entry, omit the transition workflow/table and run main ->
   landing_collect; for a navigation entry, plan navigation steps without
   business tables. For transition entries: main clears the result table then
   calls the transition workflow; transition writes one batch to the
   transition table, immediately calls landing, then clears the transition
   table; landing loops through the transition table with cursor reads,
   collected-marker existence checks, LLM HTML analysis, merge into result, and
   collected marking. Focused edits keep the existing structure.
3. **Understand** the goal and search only the capability groups the blueprint
   stages need; read `whenToUse`, `whenNotToUse`, input/output slots, examples,
   and side effects.
4. **Plan** the smallest graph that achieves the goal. Prefer existing atomic
   preset nodes; when no existing preset node can satisfy the requirement, use
   `script.run` with an inline script as the fallback; use `agent.run` only for
   open-ended steps. Never create or modify custom components unless the user
   explicitly asks; existing `component.<id>` nodes may be used when they fit.
5. **Propose** edits as one command batch.
6. **Validate** the batch; repair issues before applying. Explicit WebAPI
   requirements must use `api.method` with the exact method id; Playwright HTTP
   requests must follow a Playwright open node.
7. **Apply** with `expectedRevision`. On a revision conflict, re-read and
   recompute the plan instead of forcing the old batch.
8. **Run** when the user asked for an executable result. Inspect node errors,
   outputs, and agent events; repair and re-run if needed.
9. **Report** the change and the final revision. Do not claim success without a
   successful validate/apply or run.

## Editing contract

- Never mutate a workflow through ad-hoc JSON rewrites; use commands:
  `add_node`, `delete_node`, `connect`, `disconnect`, `set_param_value`,
  `set_param_ref`, `clear_param_ref`, `update_node`.
- Send one atomic batch per intent. All commands must succeed together.
- Keep reference paths as `$nodeId/path`; arrays use `[0]` segments.
- Use output slots for branching only when the node capability declares them.
- Prefer deterministic capabilities for repeatable production workflows.

## Node selection

- **Atomic preset node** when the capability directly matches the step.
- **Playwright nodes** (`browser.playwright.*`) are the default for website
  collection and browser-session/API calls; plain `http.request` is only for
  confirmed simple stateless APIs. A `browser.playwright.request` node must be
  preceded by `browser.playwright.open` in the same workflow. Configured WebAPI
  methods are optional resources, not default steps: use **`api.method`** only
  when the user explicitly asks to call a configured WebAPI service/interface
  (or an explicit requirement names that method); never infer a call from
  keyword overlap with a configured method name. When the user explicitly names
  a configured API/service, never substitute a generic HTTP/browser request for
  that requirement. Playwright selector
  inputs (`selector`, drag `source`/`target`, snapshot/screenshot `target`) are
  selector arrays ordered from preferred to fallback; the runtime takes the
  first selector that exists in the page and ignores later ones. Do not join
  multiple selectors into one string.
- Read page or element HTML with `browser.playwright.get_element_html`: leave
  `selector` empty or use `["html"]`/`["body"]` for the whole page
  (`outer: true` for the `<html>` wrapper), or provide element selector arrays.
  Do not use `script.run` or `eval` to fetch or assemble page HTML.
- **Data nodes** (`data.object_make`, `data.json_parse`, `data.type_convert`,
  `data.first_not_null`, `data.operation`, `data.table_*`, etc.) are preferred
  over scripts for ordinary data shaping.
- **`script.run`** is the fallback for complex deterministic parsing/
  transformation/formatting that no preset covers; keep it small and
  JSON-in/JSON-out.
- **Custom components** (`component.<id>`) must not be created or modified
  unless the user explicitly requests a reusable custom component. Existing
  components may be used when they already fit; do not create a component to
  replace a one-off script.run step.
- **`agent.run`** for open-ended reasoning, extraction, or writing; pass a clear
  `prompt`, an optional `preset`, only the `tools` the step needs, and an
  `outputSchema` when downstream nodes need structured data.
- Do not put unrelated operations in one script or one agent step; split into
  visible nodes so the workflow stays reviewable and reusable.

## Loops and tables

- Table traversal uses cursor loops: reset cursor, read one row, end when read
  returns empty/no record, process, then loop back to read the next row. Use
  `flow.if` true/false branch connections for the loop and end condition.
- For structured data, confirm the result table schema before planning a new
  collection flow, create/verify the table schema before writing rows, and
  reference upstream node outputs rather than duplicating data in parameters.
- Result table stores the current run's complete target records and is cleared
  at the start of every run (schema preserved). Transition table is cleared
  after each batch. Collected-marker table is long-lived and existence-based.

## Safety

- Read `sideEffects`, `idempotent`, and `retryable` before choosing a node.
- Do not run destructive or external-side-effect steps unless the user asked for
  execution or the task already does so.
- Never invent capability type keys or parameter names. If the catalog has no
  matching capability, say so and propose the closest supported path.

## Tool surface

Harness exposes these workflow tools to the default agent:

- `dm_list_tasks` / `dm_create_task`
- `dm_read_workflow`
- `dm_author_plan` / `dm_author_apply` / `dm_author_undo`
- `dm_validate_commands`
- `dm_apply_commands`
- `dm_run_workflow` / `dm_get_run`

Prefer the planner path for a natural-language create or change:

1. call `dm_author_plan`; it returns `planId`, `expectedRevision`, the plan, the
   command batch, and `previewDiffText` without writing;
2. show the plan and preview diff to the user;
3. call `dm_author_apply` with `planId` and `expectedRevision`;
   the result includes `reviewUrl`/`reviewMarkdown` when the editor is mounted —
   give that link to the user for visual review;
4. run with `dm_run_workflow`, inspect with `dm_get_run`;
5. call `dm_author_undo` to revert the latest applied round.

If a run fails, do not silently retry:

1. collect node errors and the run error from `dm_get_run`;
2. `dm_author_undo` the failed round;
3. call `dm_author_plan` again with the goal and an `issues` array;
4. apply and run the corrected plan.

Use `dm_read_workflow` + `dm_validate_commands` + `dm_apply_commands` for small
targeted edits the planner cannot express. Capability execution tools remain
`dm_*` node tools; use them only for open-ended agent steps that need a single
capability.

External MCP clients use the equivalent names:
`datamarten_read_workflow`, `datamarten_validate_commands`,
`datamarten_apply_commands`, `datamarten_run_workflow`,
`datamarten_list_capabilities`, `datamarten_get_run`.
