import { z } from 'zod'

/** Overall run status. */
export const runStatusSchema = z.enum([
  'idle',
  'running',
  'paused',
  'completed',
  'failed',
  'stopped',
])
export type RunStatus = z.infer<typeof runStatusSchema>

/** Per-node run status. */
export const nodeRunStatusSchema = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
  'skipped',
])
export type NodeRunStatus = z.infer<typeof nodeRunStatusSchema>

/** Persisted state of one node in a run. */
export const nodeRunStateSchema = z.object({
  nodeId: z.string().min(1),
  status: nodeRunStatusSchema,
  startedAt: z.iso.datetime().optional(),
  finishedAt: z.iso.datetime().optional(),
  error: z.string().optional(),
  output: z.unknown().optional(),
})
export type NodeRunState = z.infer<typeof nodeRunStateSchema>

/**
 * Runtime context for one workflow run. Node outputs live here, keyed by node
 * id, so the workflow document itself stays free of runtime values.
 */
export const runContextSchema = z.object({
  runId: z.string().min(1),
  taskId: z.string().min(1),
  workflowId: z.string().min(1),
  status: runStatusSchema,
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().optional(),
  nodeStates: z.record(z.string(), nodeRunStateSchema),
  variables: z.record(z.string(), z.unknown()),
  /** Agent session identity reported by nodes that create one, keyed by node id. */
  nodeSessionIds: z.record(z.string(), z.string()).optional(),
})
export type RunContext = z.infer<typeof runContextSchema>

/** The last node whose state changed in one workflow run context. */
export const lastNodeSnapshotSchema = z.object({
  workflowId: z.string().min(1),
  workflowName: z.string(),
  nodeId: z.string().min(1),
  nodeName: z.string(),
  /** Full display path including nested parent workflows and nodes. */
  path: z.array(z.string()),
  status: nodeRunStatusSchema,
  startedAt: z.iso.datetime().optional(),
  finishedAt: z.iso.datetime().optional(),
  error: z.string().optional(),
  updatedAt: z.iso.datetime(),
})
export type LastNodeSnapshot = z.infer<typeof lastNodeSnapshotSchema>

/** Resumable execution cursor for a paused workflow run. */
export const runCheckpointSchema = z.object({
  index: z.number().int().nonnegative(),
  /** Execution order captured while paused, keeping resume stable across edits. */
  order: z.array(z.string().min(1)).optional(),
  nextNodeId: z.string().min(1).optional(),
  failedNodeId: z.string().min(1).optional(),
  executionSlots: z
    .record(z.string(), z.array(z.string()))
    .optional(),
  executionIndex: z.record(z.string(), z.number().int()).optional(),
  visitIndex: z.record(z.string(), z.number().int()).optional(),
})
export type RunCheckpoint = z.infer<typeof runCheckpointSchema>

/** Persisted run record: the current context plus pause/failure details. */
export const runRecordSchema = runContextSchema.extend({
  error: z.string().optional(),
  /** Current workflow run context schema version. */
  contextVersion: z.number().int().optional(),
  /** Display path prefix of ancestor workflows and nodes for nested runs. */
  workflowPath: z.array(z.string()).optional(),
  /** Top-level run that owns this context (root Ctx in the run hierarchy). */
  rootRunId: z.string().min(1).optional(),
  /** Last node transition recorded in this context. */
  lastNode: lastNodeSnapshotSchema.optional(),
  /** Execution cursor persisted while the context is paused. */
  checkpoint: runCheckpointSchema.optional(),
  /** Legacy independent-run marker retained for compatibility. */
  runKind: z.enum(['workflow', 'node']).optional(),
  /** Node focused by an independent single-node run. */
  focusedNodeId: z.string().min(1).optional(),
  /** Nodes independently run in this workflow, cumulatively. */
  manualNodeIds: z.array(z.string()).optional(),
  /** Node at which the run paused (next node, or the failed node). */
  pausedNodeId: z.string().min(1).optional(),
  /** Node that failed and caused the pause. */
  failedNodeId: z.string().min(1).optional(),
  /** Parent run that invoked this workflow through workflow.run. */
  parentRunId: z.string().min(1).optional(),
  /** Parent workflow.run node. */
  parentNodeId: z.string().min(1).optional(),
})
export type RunRecord = z.infer<typeof runRecordSchema>

/** Metadata for one workflow context inside the task-level run state. */
export const taskRunContextRefSchema = z.object({
  workflowId: z.string().min(1),
  runId: z.string().min(1),
  status: runStatusSchema,
  startedAt: z.iso.datetime().optional(),
  parentRunId: z.string().min(1).optional(),
  lastNode: lastNodeSnapshotSchema.optional(),
  updatedAt: z.iso.datetime(),
})
export type TaskRunContextRef = z.infer<typeof taskRunContextRefSchema>

/** The single live execution currently owned by one process for a task. */
export const activeTaskExecutionSchema = z.object({
  executionId: z.string().min(1),
  rootRunId: z.string().min(1),
  workflowId: z.string().min(1),
  kind: z.enum(['workflow', 'node']),
  nodeId: z.string().min(1).optional(),
  trigger: z.string().min(1).optional(),
  ownerId: z.string().min(1),
  startedAt: z.iso.datetime(),
  leaseExpiresAt: z.iso.datetime(),
})
export type ActiveTaskExecution = z.infer<typeof activeTaskExecutionSchema>

/** Global persisted run state for one task, synchronized across processes. */
export const taskRunStateSchema = z.object({
  taskId: z.string().min(1),
  revision: z.number().int().nonnegative(),
  status: runStatusSchema,
  updatedAt: z.iso.datetime(),
  execution: activeTaskExecutionSchema.optional(),
  contexts: z.record(z.string(), taskRunContextRefSchema).optional(),
  lastNode: lastNodeSnapshotSchema.optional(),
  lastRunId: z.string().min(1).optional(),
  lastRunAt: z.iso.datetime().optional(),
})
export type TaskRunState = z.infer<typeof taskRunStateSchema>
