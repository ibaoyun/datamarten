# @datamarten/mcp-server

DataMarten as an MCP server: workflow/catalog resources, workflow/authoring
tools, and DataC-CLI-style task operations over stdio or Streamable HTTP.

## Run

```bash
pnpm --filter @datamarten/mcp-server start -- --data-dir ~/.datamarten/tasks
```

Wire it into an MCP client with a stdio server entry:

```json
{
  "mcpServers": {
    "datamarten": {
      "command": "pnpm",
      "args": [
        "--filter", "@datamarten/mcp-server", "start", "--",
        "--data-dir", "C:/Users/me/.datamarten/tasks"
      ]
    }
  }
}
```

## Resources

| URI | Contents |
|---|---|
| `datamarten://tasks` | Task list with workflows/revisions |
| `datamarten://catalog` | Capability catalog |
| `datamarten://tasks/{taskId}/workflows/{workflowId}` | Workflow read model |

## Tools

| Tool | Purpose |
|---|---|
| `datamarten_list_tasks` | List tasks |
| `datamarten_list_capabilities` | Search capabilities |
| `datamarten_get_capability` | Capability detail + slots + params |
| `datamarten_read_workflow` | Compact workflow read model |
| `datamarten_validate_commands` | Dry-run edit commands |
| `datamarten_apply_commands` | Atomic apply with revision + inverse |
| `datamarten_run_workflow` | Start a run; optional wait for terminal/paused |
| `datamarten_get_run` / `datamarten_list_runs` | Run history/outputs |
| `datamarten_get_run_sessions` | Node → agent session mapping |
| `task_list` | List tasks with optional query/partition filter |
| `task_status` | Task run state, last node path/error, action flags |
| `task_run` | Run the task main workflow with optional run-scoped params |
| `task_stop` | Stop active or paused task execution |
| `task_continue` | Continue a paused task |
| `task_pause` | Pause a running task at the next node boundary |
| `task_result` | Return task output parameter result |
| `partition_list` | List partitions with task counts |

## Streamable HTTP

When hosted by the DataMarten Harness plugin, the same server is mounted at
`/mcp` on the loopback core API (Bearer token required) and registered with
Harness automatically as the `datamarten` MCP server.

## Test

```bash
pnpm exec vitest run packages/mcp-server
```

The tests cover both the SDK's in-memory transport and a real stdio child
process (`StdioClientTransport`): read, apply, and run a script workflow across
the external process boundary.
