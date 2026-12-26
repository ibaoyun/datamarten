/**
 * Workflow run context aggregate and task run summary models.
 *
 * A context is the current mutable state of one workflow (node states,
 * variables, lifecycle and last node snapshot). Execution sessions mutate it
 * through the `RunStateStore` port instead of owning state themselves.
 */

import type {
  LastNodeSnapshot,
  NodeRunState,
  RunCheckpoint,
  RunContext,
  RunRecord,
  RunStateStore,
  RunStatus,
  RunStatusDetails,
  Workflow,
} from '@datamarten/core'

export interface FreshWorkflowRunContextInput {
  taskId: string
  workflow: Workflow
  runId: string
  variables: Record<string, unknown>
  startedAt?: string
  rootRunId?: string
  parentRunId?: string
  parentNodeId?: string
  workflowPath?: readonly string[]
}

export interface FreshNodeRunContextInput {
  taskId: string
  workflowId: string
  workflow?: Workflow
  runId: string
  variables: Record<string, unknown>
  startedAt?: string
  rootRunId?: string
}

export interface NodeDisplayNames {
  workflowName: string
  nodeName: string
}

/** Position of this workflow context inside the execution tree. */
export interface RunLineage {
  readonly rootRunId: string
  readonly parentRunId: string | undefined
  readonly parentNodeId: string | undefined
  readonly workflowPath: readonly string[]
}

/** Current state of one workflow in a task run. */
export class WorkflowRunContext implements RunStateStore {
  private workflowName: string
  private nodeNames: Map<string, string>

  constructor(
    private readonly record: RunRecord,
    workflow?: Pick<Workflow, 'name' | 'nodes'>,
  ) {
    this.workflowName =
      workflow?.name ?? record.lastNode?.workflowName ?? record.workflowId
    this.nodeNames = new Map(
      workflow !== undefined
        ? Object.values(workflow.nodes).map((node) => [
            node.id,
            node.name ?? node.id,
          ])
        : record.lastNode !== undefined
          ? [[record.lastNode.nodeId, record.lastNode.nodeName]]
          : [],
    )
  }

  static freshWorkflowRun(
    input: FreshWorkflowRunContextInput,
  ): WorkflowRunContext {
    const startedAt = input.startedAt ?? new Date().toISOString()
    return new WorkflowRunContext(
      {
        runId: input.runId,
        taskId: input.taskId,
        workflowId: input.workflow.id,
        status: 'running',
        startedAt,
        nodeStates: Object.fromEntries(
          Object.keys(input.workflow.nodes).map((id) => [
            id,
            { nodeId: id, status: 'pending' } satisfies NodeRunState,
          ]),
        ),
        variables: { ...input.variables },
        nodeSessionIds: {},
        contextVersion: 1,
        workflowPath: [...(input.workflowPath ?? [])],
        rootRunId: input.rootRunId ?? input.runId,
        runKind: 'workflow',
        ...(input.parentRunId !== undefined
          ? { parentRunId: input.parentRunId }
          : {}),
        ...(input.parentNodeId !== undefined
          ? { parentNodeId: input.parentNodeId }
          : {}),
      },
      input.workflow,
    )
  }

  static freshNodeRun(input: FreshNodeRunContextInput): WorkflowRunContext {
    return new WorkflowRunContext(
      {
        runId: input.runId,
        taskId: input.taskId,
        workflowId: input.workflowId,
        status: 'running',
        startedAt: input.startedAt ?? new Date().toISOString(),
        nodeStates: {},
        variables: { ...input.variables },
        nodeSessionIds: {},
        contextVersion: 1,
        workflowPath: [],
        rootRunId: input.rootRunId ?? input.runId,
        runKind: 'node',
      },
      input.workflow,
    )
  }

  static fromRecord(
    record: RunRecord,
    workflow?: Pick<Workflow, 'name' | 'nodes'>,
  ): WorkflowRunContext {
    return new WorkflowRunContext(structuredClone(record), workflow)
  }

  get data(): RunRecord {
    return this.record
  }

  get runContext(): RunContext {
    return this.record
  }

  get runId(): string {
    return this.record.runId
  }

  get lineage(): RunLineage {
    return {
      rootRunId: this.record.rootRunId ?? this.record.runId,
      parentRunId: this.record.parentRunId,
      parentNodeId: this.record.parentNodeId,
      workflowPath: this.record.workflowPath ?? [],
    }
  }

  /** Refresh display names when the workflow document changes. */
  configureWorkflow(workflow: Pick<Workflow, 'name' | 'nodes'>): void {
    this.workflowName = workflow.name
    this.nodeNames = new Map(
      Object.values(workflow.nodes).map((node) => [
        node.id,
        node.name ?? node.id,
      ]),
    )
  }

  /** Clear only one node state while keeping the rest of the context. */
  resetNode(nodeId: string): void {
    delete this.record.nodeStates[nodeId]
  }

  beginNode(
    nodeId: string,
    names?: Partial<NodeDisplayNames>,
    startedAt = new Date().toISOString(),
  ): NodeRunState {
    if (names?.workflowName !== undefined) {
      this.workflowName = names.workflowName
    }
    if (names?.nodeName !== undefined) {
      this.nodeNames.set(nodeId, names.nodeName)
    }
    const state: NodeRunState = {
      nodeId,
      status: 'running',
      startedAt,
    }
    this.setNodeState(state)
    return state
  }

  completeNode(
    nodeId: string,
    output: unknown,
    names?: Partial<NodeDisplayNames>,
    finishedAt = new Date().toISOString(),
  ): NodeRunState {
    if (names?.workflowName !== undefined) {
      this.workflowName = names.workflowName
    }
    if (names?.nodeName !== undefined) {
      this.nodeNames.set(nodeId, names.nodeName)
    }
    const previous = this.record.nodeStates[nodeId]
    const state: NodeRunState = {
      nodeId,
      status: 'completed',
      ...(previous?.startedAt !== undefined
        ? { startedAt: previous.startedAt }
        : {}),
      finishedAt,
      output,
    }
    this.setNodeState(state)
    return state
  }

  failNode(
    nodeId: string,
    error: string,
    names?: Partial<NodeDisplayNames>,
    finishedAt = new Date().toISOString(),
  ): NodeRunState {
    if (names?.workflowName !== undefined) {
      this.workflowName = names.workflowName
    }
    if (names?.nodeName !== undefined) {
      this.nodeNames.set(nodeId, names.nodeName)
    }
    const previous = this.record.nodeStates[nodeId]
    const state: NodeRunState = {
      nodeId,
      status: 'failed',
      ...(previous?.startedAt !== undefined
        ? { startedAt: previous.startedAt }
        : {}),
      finishedAt,
      error,
    }
    this.setNodeState(state)
    return state
  }

  skipNode(
    nodeId: string,
    names?: Partial<NodeDisplayNames>,
    finishedAt = new Date().toISOString(),
  ): NodeRunState {
    if (names?.workflowName !== undefined) {
      this.workflowName = names.workflowName
    }
    if (names?.nodeName !== undefined) {
      this.nodeNames.set(nodeId, names.nodeName)
    }
    const previous = this.record.nodeStates[nodeId]
    const state: NodeRunState = {
      nodeId,
      status: 'skipped',
      ...(previous?.startedAt !== undefined
        ? { startedAt: previous.startedAt }
        : {}),
      finishedAt,
    }
    this.setNodeState(state)
    return state
  }

  // RunStateStore implementation -------------------------------------------

  setNodeState(state: NodeRunState): void {
    this.record.nodeStates[state.nodeId] = state
    this.recordNodeTransition(state)
  }

  setRunStatus(status: RunStatus, details: RunStatusDetails = {}): void {
    this.record.status = status
    if (details.finishedAt !== undefined) {
      this.record.finishedAt = details.finishedAt
    } else if (status === 'running') {
      delete this.record.finishedAt
    }
    if (details.pausedNodeId !== undefined) {
      this.record.pausedNodeId = details.pausedNodeId
    } else if (status !== 'paused') {
      delete this.record.pausedNodeId
    }
    if (details.failedNodeId !== undefined) {
      this.record.failedNodeId = details.failedNodeId
    } else if (status !== 'paused') {
      delete this.record.failedNodeId
    }
    if (details.error !== undefined) {
      this.record.error = details.error
    } else {
      delete this.record.error
    }
    if (status !== 'paused') {
      delete this.record.checkpoint
    }
  }

  setNodeSessionId(nodeId: string, sessionId: string): void {
    this.record.nodeSessionIds ??= {}
    this.record.nodeSessionIds[nodeId] = sessionId
  }

  setCheckpoint(checkpoint: RunCheckpoint | undefined): void {
    if (checkpoint === undefined) delete this.record.checkpoint
    else this.record.checkpoint = checkpoint
  }

  snapshot(): RunRecord {
    return structuredClone(this.record)
  }

  private recordNodeTransition(state: NodeRunState): void {
    const workflowName = this.workflowName
    const nodeName = this.nodeNames.get(state.nodeId) ?? state.nodeId
    const path = [
      ...(this.record.workflowPath ?? []),
      workflowName,
      nodeName,
    ].filter((segment) => segment.length > 0)
    const lastNode: LastNodeSnapshot = {
      workflowId: this.record.workflowId,
      workflowName,
      nodeId: state.nodeId,
      nodeName,
      path,
      status: state.status,
      ...(state.startedAt !== undefined ? { startedAt: state.startedAt } : {}),
      ...(state.finishedAt !== undefined
        ? { finishedAt: state.finishedAt }
        : {}),
      ...(state.error !== undefined ? { error: state.error } : {}),
      updatedAt:
        state.finishedAt ?? state.startedAt ?? new Date().toISOString(),
    }
    this.record.lastNode = lastNode
  }
}

/**
 * Task-level projection derived from the current workflow contexts. The task
 * card always exposes the most recent node transition, even after a workflow
 * completes or when that node lives in a nested workflow.
 */
export class TaskRunSummary {
  readonly runCount: number
  readonly lastRunId?: string
  readonly lastRunAt?: string
  readonly lastRunStatus?: RunStatus
  readonly lastNode?: LastNodeSnapshot

  constructor(runs: readonly RunRecord[]) {
    this.runCount = runs.length
    if (runs.length === 0) return
    const activityAt = (run: RunRecord): string =>
      run.lastNode?.updatedAt ?? run.finishedAt ?? run.startedAt
    const rootRuns = runs.filter((run) => run.parentRunId == null)
    const last = [...(rootRuns.length > 0 ? rootRuns : runs)].sort(
      (left, right) => activityAt(right).localeCompare(activityAt(left)),
    )[0]!
    this.lastRunId = last.runId
    this.lastRunStatus = last.status
    const lastNode = runs
      .map((run) => run.lastNode)
      .filter((node): node is LastNodeSnapshot => node !== undefined)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
    if (lastNode !== undefined) this.lastNode = lastNode
    const lastRunAt = lastNode?.startedAt ?? last.startedAt
    if (lastRunAt !== undefined) this.lastRunAt = lastRunAt
  }
}

/** Cache of the current workflow context per `(taskId, workflowId)`. */
export class WorkflowContextRegistry {
  private readonly contexts = new Map<string, WorkflowRunContext>()

  private key(taskId: string, workflowId: string): string {
    return `${taskId}:${workflowId}`
  }

  get(taskId: string, workflowId: string): WorkflowRunContext | undefined {
    return this.contexts.get(this.key(taskId, workflowId))
  }

  set(
    taskId: string,
    workflowId: string,
    context: WorkflowRunContext,
  ): void {
    this.contexts.set(this.key(taskId, workflowId), context)
  }

  configure(
    taskId: string,
    workflowId: string,
    workflow: Pick<Workflow, 'name' | 'nodes'>,
  ): void {
    this.get(taskId, workflowId)?.configureWorkflow(workflow)
  }

  delete(taskId: string, workflowId: string): boolean {
    return this.contexts.delete(this.key(taskId, workflowId))
  }

  deleteIfRun(
    taskId: string,
    workflowId: string,
    runId: string,
  ): boolean {
    const key = this.key(taskId, workflowId)
    if (this.contexts.get(key)?.runId !== runId) return false
    this.contexts.delete(key)
    return true
  }

  deleteWhere(
    predicate: (context: WorkflowRunContext) => boolean,
  ): void {
    for (const [key, context] of [...this.contexts]) {
      if (predicate(context)) this.contexts.delete(key)
    }
  }
}

