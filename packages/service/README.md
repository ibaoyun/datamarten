# @datamarten/service

Application services over the DataMarten kernel. Storage is injected through
`TaskDocumentStore`; this package has no Node or Harness dependency.

## WorkflowService (WP1.9)

```ts
import { WorkflowService } from '@datamarten/service'

const service = new WorkflowService({
  store,                       // TaskDocumentStore
  capabilities: registry,      // NodeTypeRegistry or any list/get source
})
```

| Method | Purpose |
|---|---|
| `listTasks()` | Read all task documents |
| `createTask({ name })` | Create a task with one empty workflow |
| `getTask(taskId)` | Task view with workflow revisions |
| `getWorkflow(taskId, workflowId)` | AI/editor read model with revision |
| `createWorkflow(taskId, { name })` | Add an empty workflow |
| `deleteTask(taskId)` | Remove a task document |
| `duplicateTask(taskId, { id?, name? })` | Copy a task with new workflow ids |
| `moveTask(taskId, partitionId?)` | Move a task to a partition or the default |
| `listPartitions()` / `createPartition()` / `updatePartition()` / `deletePartition()` | Manage task partitions |
| `listTaskTables(taskId)` / `readTaskTableRecords(...)` | Read task dataset tables and records |
| `setTaskInputParams(taskId, inputParams)` | Replace task input parameter definitions (seeded into runs) |
| `setTaskVariables(taskId, variables)` | Legacy variable replacement (mapped to input parameters) |
| `reorderTasks(taskIds)` | Persist manual task order |
| `updateTask(taskId, { name, description })` | Rename a task / update its description |
| `exportTask(taskId)` | Export task document as portable JSON |
| `previewImport(document)` | Describe counts, skipped nodes and warnings before import |
| `importTaskTables(taskId, { tables, databaseBase64?, replace? })` | Import dataC tables and return row/schema validation |
| `resolveImportIssue(taskId, index, { action, typeKey?, script? })` | Create a placeholder node (optional custom script) or dismiss an issue |
| `createPlaceholdersForIssues(taskId, { typeKey?, indexes? })` | Create placeholders for all or selected issues; keeps unselected |
| `clearImportIssues(taskId, indexes?)` | Dismiss all or selected legacy import issues |
| `undoImportIssue(taskId, index?, count?)` | Restore the latest/specific snapshot or undo the last N steps |
| `restoreTaskTables(taskId, tables)` | Restore table fields/rows (used by cleanup backup restore) |
| `importTask({ document, name?, id?, partitionId? })` | Import a DataMarten export or best-effort dataC `.tsk` document; legacy imports include `importReport` and `importIssues` |
| `previewReplaceImportedTask(taskId, document)` | Per-workflow/node diff before replacing imported content |
| `replaceImportedTask(taskId, { document, name?, workflowIds?, nodeSelections?, connectionSelections? })` | Replace workflows or merge selected nodes/connections; stores backups |
| `inspectImportedTaskUndo(taskId, index?)` | Detect edits made after the backup (workflow revisions/metadata) |
| `undoImportedTaskUpdate(taskId, index?)` | Pop the latest backup or restore a specific backup index |
| `listCapabilities(query)` / `getCapability(key)` | Capability catalog |
| `createNode(typeKey, id?)` | Default node instance from a capability |
| `validateWorkflow(taskId, workflowId, commands)` | Dry-run edits |
| `applyWorkflow(taskId, workflowId, expectedRevision, commands)` | Atomic edit + persist |
| `startRun(taskId, workflowId, { runId?, variables?, signal? })` | Start a run and return the initial record |
| `getRun(runId)` / `listRuns(filter)` | Read run records |
| `getRunSessions(runId)` | Read the node → agent-session mapping |
| `pauseRun(runId)` | Request a pause at the next node boundary |
| `resumeRun(runId, action?)` | Resume a paused run with `rerunCurrent` / `runNext` / `jumpToNode` |
| `cancelRun(runId)` | Abort an active or paused run |

Revisions are stored per workflow in the task document envelope. `applyWorkflow`
rejects stale `expectedRevision` values and returns inverse commands for undo.
