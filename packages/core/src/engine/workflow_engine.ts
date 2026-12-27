import type { NodeInstance, NodeResumeAction } from '../domain/node.ts'
import type {
  NodeRunState,
  RunCheckpoint,
  RunContext,
} from '../domain/run.ts'
import type { Workflow } from '../domain/workflow.ts'
import {
  formatNodeParamResolutionError,
  paramResolutionOptionsForNode,
  resolveParamTree,
  runContextParamSource,
} from '../domain/param_resolve.ts'
import { RunContextState, type RunStateStore } from './run_state.ts'

/** A node executor supplied by an adapter or the built-in executors. */
export interface NodeExecutor {
  execute(context: NodeExecutorContext): Promise<unknown>
}

/** Everything an executor needs for one node. */
export interface NodeExecutorContext {
  node: NodeInstance
  /** Resolved input parameter tree. */
  input: unknown
  /** Resolved static properties. */
  properties: unknown
  /** Aborted when the run is cancelled. */
  signal: AbortSignal
  /** Mutable run context; node outputs from earlier nodes are available. */
  runContext: RunContext
  /** Report an agent session created by this node for run traceability. */
  recordSession?: (sessionId: string) => void
}

/** Resolve an executor for a node (by `typeKey` in practice). */
export type NodeExecutorResolver = (node: NodeInstance) => NodeExecutor | undefined

/** Options for one workflow run. */
export interface RunWorkflowOptions {
  taskId: string
  runId?: string
  variables?: Record<string, unknown>
  /**
   * Existing workflow run context supplied by a caller. Prefer `state` when
   * the coordinator has a richer context aggregate.
   */
  context?: RunContext
  /** State port used for all context mutations by this execution session. */
  state?: RunStateStore
  /** Persisted cursor used when resuming a paused run in a new session. */
  checkpoint?: RunCheckpoint
  resolveExecutor: NodeExecutorResolver
  signal?: AbortSignal
  now?: () => Date
  onNodeStateChanged?: (state: NodeRunState) => void
  /**
   * Maximum visits per node when the graph contains a cycle. Defaults to the
   * flow.start property `maxLoopIterations`, then 10000. Use 0 to reject cycles.
   */
  maxLoopIterations?: number
}

/** Final run status (v0.2 with pause). */
export type RunWorkflowStatus =
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'paused'

/** Result of one run or one pause/resume segment. */
export interface RunWorkflowResult {
  status: RunWorkflowStatus
  context: RunContext
  error?: string
  /** Node at which the run paused. */
  pausedNodeId?: string
  /** Node that failed and caused the pause. */
  failedNodeId?: string
}

/**
 * Resumable workflow run.
 *
 * Executes nodes in deterministic topological order. A user pause stops at the
 * next node boundary. A failed node with `errorAction: 'pause'` pauses on that
 * node; `resume()` applies `resumeAction` (rerunCurrent / runNext / jumpToNode).
 * `errorAction: 'jump'` continues at `errorJumpNodeId`.
 *
 * v0.2 still ignores output-slot branching.
 */
export class WorkflowRunSession {
  private readonly workflow: Workflow
  private readonly options: RunWorkflowOptions
  private order: string[]
  private readonly now: () => Date
  private readonly controller = new AbortController()
  private readonly signal: AbortSignal
  private readonly state: RunStateStore
  private readonly initialError: string | undefined
  private index = 0
  private pauseRequested = false
  private failedNodeId: string | undefined
  /** Last execution output slots for each node, used for per-visit gating. */
  private readonly lastExecutionSlots = new Map<string, Set<string> | undefined>()
  private readonly lastExecutionIndex = new Map<string, number>()
  private readonly lastVisitIndex = new Map<string, number>()
  private readonly gatedByStart: boolean
  private readonly startNodeId: string | undefined

  constructor(workflow: Workflow, options: RunWorkflowOptions) {
    this.workflow = workflow
    this.options = options
    this.now = options.now ?? (() => new Date())
    this.signal = options.signal ?? this.controller.signal

    const orderResult = topologicalOrder(workflow)
    const loopLimit = options.maxLoopIterations ?? 10000
    if (
      orderResult.error === 'workflow contains a cycle' &&
      loopLimit !== 0
    ) {
      const cyclic = cyclicExecutionOrder(workflow, loopLimit)
      this.order = cyclic.order ?? []
      this.initialError = cyclic.error
    } else {
      this.order = orderResult.order ?? []
      this.initialError = orderResult.error
    }
    if (options.state !== undefined) {
      this.state = options.state
    } else if (options.context !== undefined) {
      this.state = new RunContextState(options.context)
    } else {
      this.state = new RunContextState({
        runId:
          options.runId ??
          `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        taskId: options.taskId,
        workflowId: workflow.id,
        status: 'running',
        startedAt: this.now().toISOString(),
        nodeStates: Object.fromEntries(
          Object.keys(workflow.nodes).map((id) => [
            id,
            { nodeId: id, status: 'pending' } satisfies NodeRunState,
          ]),
        ),
        variables: { ...(options.variables ?? {}) },
        nodeSessionIds: {},
      })
    }
    if (this.initialError != null) {
      this.state.setRunStatus('failed', {
        finishedAt: this.now().toISOString(),
        error: this.initialError,
      })
    }
    const start = Object.values(workflow.nodes).find(
      (node) => node.typeKey === 'flow.start',
    )
    this.gatedByStart = start !== undefined
    this.startNodeId = start?.id
    if (options.checkpoint !== undefined) {
      this.restoreCheckpoint(options.checkpoint)
    }
  }

  /** Current run context. */
  get runContext(): RunContext {
    return this.state.runContext
  }

  /** Request a pause at the next node boundary. */
  requestPause(): void {
    this.pauseRequested = true
  }

  /**
   * Refresh node definitions from a newer workflow document before resuming.
   * Execution order, connections and run state stay anchored to this session;
   * only definitions for existing node ids are replaced.
   */
  syncWorkflow(workflow: Workflow): void {
    for (const [nodeId, next] of Object.entries(workflow.nodes)) {
      if (this.workflow.nodes[nodeId] === undefined) continue
      this.workflow.nodes[nodeId] = structuredClone(next)
    }
  }

  /** Cancel the run. A paused session is finalised by the service. */
  cancel(): void {
    this.controller.abort()
  }

  /** Start or continue executing from the current index. */
  async run(): Promise<RunWorkflowResult> {
    if (this.initialError != null) {
      return {
        status: 'failed',
        context: this.state.runContext,
        error: this.initialError,
      }
    }

    while (this.index < this.order.length) {
      if (this.signal.aborted) return this.stop('cancelled')

      if (this.pauseRequested) {
        this.pauseRequested = false
        const pausedNodeId = this.order[this.index]!
        this.state.setRunStatus('paused', { pausedNodeId })
        this.state.setCheckpoint(
          this.captureCheckpoint({ nextNodeId: pausedNodeId }),
        )
        return {
          status: 'paused',
          context: this.state.runContext,
          pausedNodeId,
        }
      }

      const nodeId = this.order[this.index]!
      const node = this.workflow.nodes[nodeId]!
      if (this.gatedByStart && !this.isNodeActive(nodeId, this.index)) {
        this.lastExecutionSlots.set(nodeId, new Set())
        this.lastExecutionIndex.set(nodeId, this.index)
        this.lastVisitIndex.set(nodeId, this.index)
        if (this.state.runContext.nodeStates[nodeId]?.status === 'pending') {
          this.updateState(nodeId, { nodeId, status: 'skipped' })
        }
        this.index += 1
        continue
      }
      const startedAt = this.now().toISOString()
      this.updateState(nodeId, {
        nodeId,
        status: 'running',
        startedAt,
      })

      try {
        const source = runContextParamSource(this.state.runContext)
        const input = resolveParamTree(
          node.input,
          source,
          paramResolutionOptionsForNode(node),
        )
        const properties = resolveParamTree(node.properties, source)
        const executor = this.options.resolveExecutor(node)
        if (executor == null) {
          throw new Error(`no executor for node type "${node.typeKey}"`)
        }

        const output = await executor.execute({
          node,
          input,
          properties,
          signal: this.signal,
          runContext: this.state.runContext,
          recordSession: (sessionId) => {
            this.state.setNodeSessionId(nodeId, sessionId)
          },
        })

        if (this.signal.aborted) return this.stop('cancelled')

        this.updateState(nodeId, {
          nodeId,
          status: 'completed',
          startedAt,
          finishedAt: this.now().toISOString(),
          output,
        })
        this.recordExecution(node, output)
        this.index += 1
      } catch (error) {
        if (this.signal.aborted) return this.stop('cancelled')

        const message = formatNodeParamResolutionError(error, node)
        this.updateState(nodeId, {
          nodeId,
          status: 'failed',
          startedAt,
          finishedAt: this.now().toISOString(),
          error: message,
        })

        if (node.errorAction === 'ignore') {
          this.index += 1
          continue
        }

        if (node.errorAction === 'jump') {
          const target = node.errorJumpNodeId
          const targetIndex =
            target != null ? this.order.indexOf(target) : -1
          if (targetIndex < 0) {
            return this.failRun(
              `${message}; jump target "${target ?? ''}" does not exist`,
            )
          }
          this.index = targetIndex
          continue
        }

        this.state.setRunStatus('paused', {
          pausedNodeId: nodeId,
          failedNodeId: nodeId,
          error: message,
        })
        this.state.setCheckpoint(
          this.captureCheckpoint({
            nextNodeId: this.order[this.index],
            failedNodeId: nodeId,
          }),
        )
        this.failedNodeId = nodeId
        return {
          status: 'paused',
          context: this.state.runContext,
          error: message,
          pausedNodeId: nodeId,
          failedNodeId: nodeId,
        }
      }
    }

    this.state.setRunStatus('completed', {
      finishedAt: this.now().toISOString(),
    })
    return { status: 'completed', context: this.state.runContext }
  }

  /**
   * Resume a paused run.
   * @param action override; defaults to the failed node's `resumeAction`
   *   (or `runNext` after a user pause).
   */
  async resume(action?: NodeResumeAction): Promise<RunWorkflowResult> {
    if (this.state.runContext.status !== 'paused') {
      throw new Error('run is not paused')
    }

    const failedId = this.failedNodeId
    if (failedId != null) {
      const node = this.workflow.nodes[failedId]!
      const chosen = action ?? node.resumeAction
      switch (chosen) {
        case 'rerunCurrent':
          this.index = this.order.indexOf(failedId)
          break
        case 'runNext':
          this.index = this.order.indexOf(failedId) + 1
          break
        case 'jumpToNode': {
          const target = node.resumeJumpNodeId
          const targetIndex =
            target != null ? this.order.indexOf(target) : -1
          if (targetIndex < 0) {
            throw new Error(
              `resume jump target "${target ?? ''}" does not exist`,
            )
          }
          this.index = targetIndex
          break
        }
      }
      this.failedNodeId = undefined
    }

    this.state.setRunStatus('running')
    this.pauseRequested = false
    return this.run()
  }

  private isNodeActive(nodeId: string, index: number): boolean {
    if (nodeId === this.startNodeId) return true
    const incoming = Object.values(this.workflow.connections).filter(
      (connection) => connection.targetId === nodeId,
    )
    if (incoming.length === 0) return false
    const lastVisit = this.lastVisitIndex.get(nodeId) ?? -1
    return incoming.some((connection) => {
      const sourceIndex = this.lastExecutionIndex.get(connection.sourceId)
      if (sourceIndex === undefined || sourceIndex <= lastVisit) return false
      if (sourceIndex >= index) return false
      const slots = this.lastExecutionSlots.get(connection.sourceId)
      if (slots === undefined) return true
      return slots.has(connection.sourceSlotId ?? '')
    })
  }

  private captureCheckpoint(details: {
    nextNodeId?: string | undefined
    failedNodeId?: string | undefined
  }): RunCheckpoint {
    const executionSlots: Record<string, string[]> = {}
    for (const [nodeId, slots] of this.lastExecutionSlots) {
      if (slots !== undefined) executionSlots[nodeId] = [...slots]
    }
    const executionIndex = Object.fromEntries(this.lastExecutionIndex)
    const visitIndex = Object.fromEntries(this.lastVisitIndex)
    return {
      index: Math.min(this.index, this.order.length),
      order: [...this.order],
      ...(details.nextNodeId !== undefined
        ? { nextNodeId: details.nextNodeId }
        : {}),
      ...(details.failedNodeId !== undefined
        ? { failedNodeId: details.failedNodeId }
        : {}),
      ...(Object.keys(executionSlots).length > 0
        ? { executionSlots }
        : {}),
      ...(Object.keys(executionIndex).length > 0
        ? { executionIndex }
        : {}),
      ...(Object.keys(visitIndex).length > 0 ? { visitIndex } : {}),
    }
  }

  private restoreCheckpoint(checkpoint: RunCheckpoint): void {
    if (checkpoint.order !== undefined && checkpoint.order.length > 0) {
      const restored = checkpoint.order.filter(
        (nodeId) => this.workflow.nodes[nodeId] !== undefined,
      )
      if (restored.length > 0) this.order = restored
    }
    const failedNodeId =
      checkpoint.failedNodeId !== undefined &&
      this.workflow.nodes[checkpoint.failedNodeId] !== undefined
        ? checkpoint.failedNodeId
        : undefined
    this.failedNodeId = failedNodeId
    const targetNodeId = failedNodeId ?? checkpoint.nextNodeId
    const restoredIndex =
      targetNodeId !== undefined ? this.order.indexOf(targetNodeId) : -1
    const fallbackIndex = Math.min(
      Math.max(0, checkpoint.index),
      this.order.length,
    )
    this.index = restoredIndex >= 0 ? restoredIndex : fallbackIndex
    for (const [nodeId, slots] of Object.entries(
      checkpoint.executionSlots ?? {},
    )) {
      if (this.workflow.nodes[nodeId] === undefined) continue
      this.lastExecutionSlots.set(nodeId, new Set(slots))
    }
    for (const [nodeId, index] of Object.entries(
      checkpoint.executionIndex ?? {},
    )) {
      if (this.workflow.nodes[nodeId] !== undefined) {
        this.lastExecutionIndex.set(nodeId, index)
      }
    }
    for (const [nodeId, index] of Object.entries(
      checkpoint.visitIndex ?? {},
    )) {
      if (this.workflow.nodes[nodeId] !== undefined) {
        this.lastVisitIndex.set(nodeId, index)
      }
    }
  }

  private recordExecution(node: NodeInstance, output: unknown): void {
    this.lastExecutionIndex.set(node.id, this.index)
    this.lastVisitIndex.set(node.id, this.index)
    if (node.typeKey !== 'flow.if') {
      this.lastExecutionSlots.set(node.id, undefined)
      return
    }
    const value =
      output != null && typeof output === 'object'
        ? (output as Record<string, unknown>)
        : {}
    this.lastExecutionSlots.set(
      node.id,
      new Set([value['result'] === true ? 'true' : 'false']),
    )
  }

  private updateState(_nodeId: string, state: NodeRunState): void {
    this.state.setNodeState(state)
    this.options.onNodeStateChanged?.({ ...state })
  }

  private stop(error: string): RunWorkflowResult {
    this.state.setRunStatus('stopped', {
      finishedAt: this.now().toISOString(),
      error,
    })
    return { status: 'stopped', context: this.state.runContext, error }
  }

  private failRun(error: string): RunWorkflowResult {
    this.state.setRunStatus('failed', {
      finishedAt: this.now().toISOString(),
      error,
    })
    return { status: 'failed', context: this.state.runContext, error }
  }
}

/** Convenience wrapper: run a workflow to completion/pause/stop. */
export async function runWorkflow(
  workflow: Workflow,
  options: RunWorkflowOptions,
): Promise<RunWorkflowResult> {
  return new WorkflowRunSession(workflow, options).run()
}

/** Expand a cyclic graph into at most `maxLoopIterations` visits per node. */
function cyclicExecutionOrder(
  workflow: Workflow,
  maxLoopIterations: number,
): { order?: string[]; error?: string } {
  const starts = Object.values(workflow.nodes)
    .filter((node) => node.typeKey === 'flow.start')
    .map((node) => node.id)
  if (starts.length !== 1) {
    return {
      error:
        starts.length > 1
          ? 'workflow contains more than one flow.start node'
          : 'workflow contains a cycle but has no flow.start node',
    }
  }
  const outgoing = new Map<string, string[]>()
  for (const id of Object.keys(workflow.nodes)) outgoing.set(id, [])
  for (const connection of Object.values(workflow.connections)) {
    if (
      !outgoing.has(connection.sourceId) ||
      !outgoing.has(connection.targetId)
    ) {
      return {
        error: `connection "${connection.id}" references a missing node`,
      }
    }
    outgoing.get(connection.sourceId)!.push(connection.targetId)
  }
  for (const targets of outgoing.values()) targets.sort()

  const visits = new Map<string, number>()
  const order: string[] = []
  const limit = Math.max(1, Math.trunc(maxLoopIterations))
  const maxSteps = Math.max(limit * Object.keys(workflow.nodes).length, 1000)
  const stack = [starts[0]!]
  while (stack.length > 0 && order.length < maxSteps) {
    const id = stack.pop()!
    const count = visits.get(id) ?? 0
    if (count >= limit) continue
    visits.set(id, count + 1)
    order.push(id)
    const targets = outgoing.get(id) ?? []
    for (let index = targets.length - 1; index >= 0; index -= 1) {
      stack.push(targets[index]!)
    }
  }
  return { order }
}

function topologicalOrder(workflow: Workflow): {
  order?: string[]
  error?: string
} {
  const indegree = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const id of Object.keys(workflow.nodes)) {
    indegree.set(id, 0)
    outgoing.set(id, [])
  }
  for (const connection of Object.values(workflow.connections)) {
    if (!indegree.has(connection.sourceId) || !indegree.has(connection.targetId)) {
      return {
        error: `connection "${connection.id}" references a missing node`,
      }
    }
    indegree.set(connection.targetId, (indegree.get(connection.targetId) ?? 0) + 1)
    outgoing.get(connection.sourceId)!.push(connection.targetId)
  }

  const starts = Object.values(workflow.nodes)
    .filter((node) => node.typeKey === 'flow.start')
    .map((node) => node.id)
  if (starts.length > 1) {
    return { error: 'workflow contains more than one flow.start node' }
  }
  const reachable = new Set<string>()
  if (starts.length === 1) {
    const pending = [starts[0]!]
    while (pending.length > 0) {
      const current = pending.pop()!
      if (reachable.has(current)) continue
      reachable.add(current)
      pending.push(...(outgoing.get(current) ?? []))
    }
  }

  const queue = [...indegree.entries()]
    .filter(([, count]) => count === 0)
    .map(([id]) => id)
    .sort()
  const order: string[] = []
  while (queue.length > 0) {
    const current = queue.shift()!
    order.push(current)
    for (const next of outgoing.get(current) ?? []) {
      const remaining = (indegree.get(next) ?? 0) - 1
      indegree.set(next, remaining)
      if (remaining === 0) {
        queue.push(next)
        queue.sort()
      }
    }
  }

  if (order.length !== indegree.size) {
    return { error: 'workflow contains a cycle' }
  }
  if (reachable.size > 0) {
    return { order: order.filter((id) => reachable.has(id)) }
  }
  return { order }
}
