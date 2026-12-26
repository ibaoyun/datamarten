# @datamarten/adapter-standalone

Standalone runtime adapter: local-only HTTP API, process lifecycle, and no-Harness execution.

- Binds `127.0.0.1` and an ephemeral port unless overridden.
- Requires a per-launch bearer token on every route.
- Exposes `GET /health` and `GET /v1/hello`.

## Editor API (WP1.9)

When a `WorkflowService` is supplied, the following routes are mounted:

| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/tasks` | List tasks |
| POST | `/v1/tasks` | Create a task |
| GET / DELETE | `/v1/tasks/:id` | Read / delete a task |
| POST | `/v1/tasks/:id/duplicate` | Copy a task |
| POST | `/v1/tasks/:id/move` | Move a task to a partition |
| GET / POST | `/v1/partitions` | List / create partitions |
| PATCH / DELETE | `/v1/partitions/:id` | Update / delete a partition |
| GET | `/v1/tasks/:id/tables` | List task dataset tables |
| GET | `/v1/tasks/:id/tables/:tableId/records` | Read records (`limit`/`offset`/`q`/`sort`/`filters`) |
| POST | `/v1/tasks/:id/tables/restore` | Restore table fields/rows from a cleanup backup |
| POST | `/v1/tasks/:id/tables/import-legacy` | Import dataC table schemas and rows (`tables`, `databaseBase64?`, `replace?`) |
| POST | `/v1/tasks/:id/tables/import-legacy/stream` | Same import with NDJSON per-table progress |
| POST | `/v1/tasks/:id/import-issues/:index` | Resolve a skipped legacy node (`action`, `typeKey?`, `script?`) |
| POST | `/v1/tasks/:id/import-issues/placeholder-all` | Create placeholders for all/selected issues (`typeKey?`, `indexes?`) |
| POST | `/v1/tasks/:id/import-issues/clear` | Dismiss all/selected legacy import issues (`indexes?`) |
| POST | `/v1/tasks/:id/import-issues/undo` | Undo latest/specific snapshot or last N steps (`index?`, `count?`) |
| GET / PUT | `/v1/tasks/:id/input-params` | Read / replace task input parameters |
| GET / PUT | `/v1/tasks/:id/variables` | Legacy variable view / replacement (mapped to input parameters) |
| POST | `/v1/tasks/order` | Persist task order (`{ taskIds }`) |
| PATCH | `/v1/tasks/:id` | Update task name / description |
| GET | `/v1/tasks/:id/export` | Export task document JSON |
| POST | `/v1/tasks/import` | Import a task document (`{ document, name?, partitionId? }`) |
| POST | `/v1/tasks/:id/import` | Replace imported content (`workflowIds?`, `nodeSelections?`, `connectionSelections?`) |
| POST | `/v1/tasks/:id/import/preview` | Per-workflow/node diff before replacement |
| POST | `/v1/tasks/:id/import/undo` | Pop the latest backup or restore a specific index |
| POST | `/v1/tasks/:id/import/undo/preview` | Warn about edits made after the backup |
| POST | `/v1/tasks/import/preview` | Preview counts, skipped nodes and warnings |
| POST | `/v1/tasks/:id/workflows` | Add a workflow |
| GET | `/v1/tasks/:id/workflows/:wid` | Read model with revision |
| POST | `/v1/tasks/:id/authoring/plan` | Planner + repair preview; no write (`goal`, `workflowId?`, `provider?`, `model?`, `issues?`) |
| POST | `/v1/tasks/:id/authoring/apply` | Apply a stored plan (`planId`, `expectedRevision`) |
| POST | `/v1/tasks/:id/authoring/undo` | Undo the latest authoring round (`workflowId?`) |
| POST | `.../validate` | Dry-run commands |
| POST | `.../apply` | Apply commands with `expectedRevision` |
| POST | `.../run` | Start a workflow run |
| GET | `.../runs` | List workflow runs |
| GET | `/v1/runs/:runId` | Read a run record |
| GET | `/v1/runs/:runId/sessions` | Node id → agent session id mapping |
| POST | `/v1/runs/:runId/pause` | Request a pause at the next node boundary |
| POST | `/v1/runs/:runId/resume` | Resume a paused run (`action` optional) |
| POST | `/v1/runs/:runId/cancel` | Cancel an active or paused run |
| GET | `/v1/catalog` | Search capabilities |
| GET | `/v1/catalog/:typeKey` | Capability detail |
| POST | `/v1/catalog/:typeKey/instances` | Create a default node instance |

Errors are structured: `revision-conflict`, `edit-rejected` (with issues),
and service codes such as `task-not-found` / `workflow-not-found`.

See `docs/plan.md` at the repository root.
