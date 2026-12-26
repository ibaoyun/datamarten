# @datamarten/adapter-harness

Harness Host adapter and Cordis plugin (the only DataMarten package allowed to
depend on `@deepseek-ai/*`).

## Mount

Add a row to the Harness profile patch:

```yaml
- insert:
    - id: datamarten-adapter
      name: "@datamarten/adapter-harness"
      config:
        rootDir: "C:/Users/me/.datamarten"
```

The plugin mounts `ctx.datamarten`:

```ts
interface DataMartenHost {
  name: 'datamarten'
  version: string
  rootDir: string
  dataDir: string
  componentsDir: string
  pwProfilesDir: string
  kernel: KernelInfo & { harness: true }
  agentRuntime: AgentRuntime
  workflowService: WorkflowService
}
```

The Host composes the same file-backed `WorkflowService` (tasks, revisions,
runs) as standalone, with `agent.run` enabled through the Harness runtime.

`agentRuntime.run({ prompt, preset?, tools?, provider?, model?, outputSchema?, signal?, timeoutMs? })`
creates a fresh Harness Session-backed Agent, mounts the requested preset,
registers requested NodeType capabilities as `dm_*` tools, sends one follow-up,
waits for quiescence, and returns the final assistant text, optional parsed
JSON, session id, usage, and committed assistant/tool events.

Host-scoped workflow tools are always visible to default agents and presets:

- `dm_list_tasks`, `dm_create_task`
- `dm_read_workflow`
- `dm_validate_commands`, `dm_apply_commands`
- `dm_run_workflow`, `dm_get_run`
- `dm_author_plan`, `dm_author_apply`, `dm_author_undo`

They operate on the same `WorkflowService` and report revision conflicts as
structured JSON so the agent can re-read and recompute. `dm_author_plan` is
read-only and returns a preview diff; apply consumes the plan session with its
expected revision; undo reverts the latest applied round.

- `config.enabled: false` keeps the row but skips mounting.
- Storage uses one unified root (`config.rootDir`, `DATAMARTEN_ROOT`, or
  `~/.datamarten`): `tasks/` for task data, tables, runs, WebAPI/MCP configs
  and authoring state; `components/` for custom components; `pwprofiles/` for
  Playwright profiles. `dataDir`, `componentsDir` and `pwProfilesDir` are
  optional overrides derived from the root by default.
- Default-partition files live directly under `tasks/`; named partitions live
  in `tasks/<partitionName>/` with their tables, `runs/` and `task-run-states/`.
  Shared `partitions.json`, `webapi.json`, `mcp.json`, global settings and
  authoring files stay at the `tasks/` root.
- `config.toolApproval` is `allow` (default, bypass approval for the step's
  `dm_*` node tools) or `inherit` (let Host policy decide).
- The loopback core API (and `/mcp` endpoint) always starts. `config.editor`
  optionally adds a loopback static server for the Flutter Web build. Ports default to `0` (random), the bearer
  token is random per launch, and a fixed loopback bootstrap endpoint
  (`bootstrapPort: 8767`) lets the Harness client fetch `editorUrl` / `apiUrl` /
  `token` with an Origin-restricted CORS response. Explicit `apiPort`,
  `webPort`, and `token` remain supported for managed deployments.

## Build

```bash
pnpm run build
```

The host bundle inlines `@datamarten/core` so a profile copy only needs
`package.json` and `lib/`.

## Status

WP3.5: identity/storage facade, AgentRuntime, NodeType tools, agent.run, and
committed agent/tool events in run outputs. Approval and client/runtime wiring
follow in WP3.6–3.8.
