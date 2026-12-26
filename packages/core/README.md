# @datamarten/core

DataMarten domain model, workflow engine, run state, and capability contracts (no Harness dependency).

## Domain model (WP1.1)

| File | Contents |
|---|---|
| `src/domain/param.ts` | Recursive `ParamNode`, value types, `$nodeId/path` references |
| `src/domain/node.ts` | `NodeInstance`, error/resume actions |
| `src/domain/connection.ts` | Directed slot connection |
| `src/domain/workflow.ts` | Workflow graph and referential checks |
| `src/domain/task.ts` | Task with workflows and active workflow |
| `src/domain/run.ts` | `RunContext`, node run states |

All runtime shapes are zod schemas; TypeScript types are inferred from them.
`ParamNode` is the only hand-written interface because it is recursive.

## Parameter resolution (WP1.2)

`src/domain/param_resolve.ts`:

- `resolveParamValue(param, source)` precedence: `ref` → literal `value` →
  `defaultValueRef` → `defaultValue`; converts to `valueType`; enforces `required`.
- `resolveParamTree(param, source)` builds plain objects/arrays from the tree.
- `ParamSource` accepts any node-output provider; helpers:
  `runContextParamSource(run)` and `recordParamSource(outputs)`.
- Errors use `ParamResolutionError` with codes `invalid-ref`, `unresolved-ref`,
  `type-mismatch`, `required`.
- Empty/whitespace strings count as missing by default; pass
  `{ emptyStringAsMissing: false }` to keep them.

## Node capabilities (WP1.3)

`src/domain/node_type.ts`:

- `NodeType`: semantic `typeKey`, title/description, version, input/output/
  properties `ParamTreeSpec`, plus semantic metadata (`whenToUse`,
  `whenNotToUse`, examples, side effects, idempotent/retryable, permissions,
  tags).
- `buildParamTree(spec, { rootId })`: create an instance parameter tree with
  declared defaults.
- `validateNodeInstance(instance, type)`: structural validation — type key,
  version, root shape, required fields, field types, duplicate/unknown fields.
- `NodeTypeRegistry`: register/replace/get/require/list/unregister capabilities;
  duplicate keys are rejected.

## Slots and instance creation (WP1.8)

- `NodeType.inputSlots` / `outputSlots` declare connection endpoints
  (`{ id, title }`).
- When omitted, `nodeInputSlots()` / `nodeOutputSlots()` resolve to `in` / `out`;
  an explicit empty array means no slot.
- `createNodeInstance(type, { id })` builds `input` / `output` / `properties`
  trees from the capability, applies defaults, and validates the result.
  Parameter ids default to their paths; pass `idFactory` to use UUIDs.
- `applyCommands` validates connection slots when a `nodeTypes` source is
  supplied (`invalid-slot`).

## Persistence (WP1.5)

`src/persistence/document.ts`:

- Envelope: `{ kind, formatVersion, payload }`.
- `serializeTaskDocument(task)` and `parseTaskDocument(input, migrations)`.
- `DocumentMigration` / `migrateDocumentPayload` apply a version chain before
  the task payload is validated.
- `DocumentFormatError` codes: `too-new`, `missing-migration`,
  `invalid-migration`.

Task documents may carry `workflowRevisions` in the envelope;
`parseTaskDocumentRecord` returns them alongside the task. The
`TaskDocumentStore` interface is the storage seam used by the service layer.

Atomic file writes live in the Node-only `@datamarten/storage` package
(`FileStore`): temporary sibling + rename, parent directories created, missing
reads return `undefined`.

## Workflow read model (WP1.6)

`src/read_model/workflow_read_model.ts`:

- `buildWorkflowReadModel(workflow, { revision, includeSensitiveValues })`
  projects nodes/params/connections into a compact, deterministic structure.
- Includes semantic type keys, node titles, literals, references and nested
  values; omits UI state and persistence-only fields.
- Sensitive literals are masked by default; pass
  `includeSensitiveValues: true` when explicitly needed.
- `revision` is required for optimistic concurrency (non-negative integer).
- `renderWorkflowReadModel(model)` renders a prompt-friendly text view.

## Editing commands (WP1.7)

`src/editing/`:

- Commands: `add_node`, `update_node`, `delete_node`, `connect`, `disconnect`,
  `set_param_value`, `clear_param_value`, `set_param_ref`, `clear_param_ref`,
  `set_param_flags`.
- `applyCommands(workflow, commands, { revision, expectedRevision?, nodeTypes? })`
  clones the workflow, applies the whole batch, and validates:
  - revision conflict → `EditConflictError`;
  - duplicate/missing nodes/connections, unknown types, invalid nodes,
    jump targets and final workflow shape → `EditError`;
  - the input workflow is never mutated.
- Returns `{ workflow, revision: revision + 1, inverse }`; applying `inverse`
  in order restores the previous workflow.
- `validateCommands(workflow, commands)` is the dry-run form and returns
  `EditIssue[]` instead of throwing.
- Parameter paths accept `/` or `.` separators, for example
  `input.url`, `input.options.timeout`, `input.rows/[0]/title`.
- `delete_node` also removes attached connections; its inverse re-adds the node
  and reconnects them.

## Engine v0 (WP2.1)

`src/engine/workflow_engine.ts`:

```ts
const result = await runWorkflow(workflow, {
  taskId,
  resolveExecutor: node => executors[node.typeKey],
  signal, // optional AbortSignal
})
```

- Executes nodes in deterministic topological order and creates a `RunContext`
  with node states, outputs, timestamps and variables.
- Resolves each node's input/properties from earlier node outputs using the
  parameter reference resolver.
- Stops on failure; `errorAction: 'ignore'` continues. Cancellation is checked
  before and after each node.
- v0 does **not** implement output-slot branching, pause/resume or jump
  actions; those arrive in later WPs.
- `NodeExecutor` is the adapter seam for HTTP / script / browser / component
  executors.

## Run records (WP2.4)

- `RunRecord` extends `RunContext` with an optional `error`.
- `RunRecordStore` is the persistence seam for run records (the Node file
  implementation lives in `@datamarten/storage`).

```ts
import { taskSchema, type Task } from '@datamarten/core'

const task: Task = taskSchema.parse(json)
```

See `docs/plan.md` at the repository root.
