import type {
  ActiveTaskExecution,
  RunRecord,
  TaskRunContextRef,
  TaskRunState,
} from '@datamarten/core'

/**
 * Aggregate for one task's global run state.
 *
 * Unlike WorkflowRunContext (one workflow inside the task), this object owns
 * the single active execution lease and the synchronized last-node summary.
 */
export class TaskRunStateAggregate {
  constructor(private readonly state: TaskRunState) {}

  static empty(taskId: string, now = new Date().toISOString()): TaskRunStateAggregate {
    return new TaskRunStateAggregate({
      taskId,
      revision: 0,
      status: 'idle',
      updatedAt: now,
    })
  }

  get data(): TaskRunState {
    return structuredClone(this.state)
  }

  get taskId(): string {
    return this.state.taskId
  }

  get revision(): number {
    return this.state.revision
  }

  get execution(): ActiveTaskExecution | undefined {
    return this.state.execution
  }

  get contexts(): Record<string, TaskRunContextRef> {
    return this.state.contexts ?? {}
  }

  hasLiveExecution(now = new Date()): boolean {
    const execution = this.state.execution
    if (execution === undefined) return false
    return Date.parse(execution.leaseExpiresAt) > now.getTime()
  }

  clearExpiredExecution(now = new Date()): boolean {
    const execution = this.state.execution
    if (execution === undefined) return false
    if (Date.parse(execution.leaseExpiresAt) > now.getTime()) return false
    delete this.state.execution
    this.recomputeSummary()
    return true
  }

  setExecution(execution: ActiveTaskExecution): void {
    this.state.execution = execution
    if (execution.kind === 'workflow') this.state.status = 'running'
  }

  clearExecution(executionId?: string, ownerId?: string): boolean {
    const execution = this.state.execution
    if (execution === undefined) return false
    if (executionId !== undefined && execution.executionId !== executionId) {
      return false
    }
    if (ownerId !== undefined && execution.ownerId !== ownerId) return false
    delete this.state.execution
    this.recomputeSummary()
    return true
  }

  renewExecutionLease(
    executionId: string,
    ownerId: string,
    leaseExpiresAt: string,
  ): boolean {
    const execution = this.state.execution
    if (
      execution === undefined ||
      execution.executionId !== executionId ||
      execution.ownerId !== ownerId
    ) {
      return false
    }
    execution.leaseExpiresAt = leaseExpiresAt
    this.state.updatedAt = new Date().toISOString()
    return true
  }

  syncContextFromRecord(
    record: Pick<
      RunRecord,
      | 'workflowId'
      | 'runId'
      | 'status'
      | 'startedAt'
      | 'parentRunId'
      | 'lastNode'
    >,
    now = new Date().toISOString(),
  ): void {
    const ref: TaskRunContextRef = {
      workflowId: record.workflowId,
      runId: record.runId,
      status: record.status,
      ...(record.startedAt !== undefined
        ? { startedAt: record.startedAt }
        : {}),
      ...(record.parentRunId !== undefined
        ? { parentRunId: record.parentRunId }
        : {}),
      ...(record.lastNode !== undefined
        ? { lastNode: structuredClone(record.lastNode) }
        : {}),
      updatedAt: now,
    }
    this.state.contexts = {
      ...(this.state.contexts ?? {}),
      [record.workflowId]: ref,
    }
    this.recomputeSummary(now)
  }

  removeContext(workflowId: string, now = new Date().toISOString()): void {
    if (this.state.contexts?.[workflowId] === undefined) return
    const next = { ...this.state.contexts }
    delete next[workflowId]
    this.state.contexts = next
    this.recomputeSummary(now)
  }

  clearContexts(now = new Date().toISOString()): void {
    this.state.contexts = {}
    this.recomputeSummary(now)
  }

  /**
   * Mark leftover running state as interrupted once no live execution owns
   * the task (for example after a crashed process or an expired lease).
   */
  interruptStaleContexts(now = new Date().toISOString()): boolean {
    let changed = false
    const contexts = this.state.contexts ?? {}
    for (const [workflowId, ref] of Object.entries(contexts)) {
      let next = ref
      if (next.status === 'running') {
        next = { ...next, status: 'stopped', updatedAt: now }
        changed = true
      }
      const lastNode = next.lastNode
      if (lastNode !== undefined && lastNode.status === 'running') {
        next = {
          ...next,
          lastNode: {
            ...lastNode,
            status: 'failed',
            error: lastNode.error ?? 'interrupted',
            finishedAt: lastNode.finishedAt ?? now,
            updatedAt: now,
          },
          updatedAt: now,
        }
        changed = true
      }
      if (next !== ref) contexts[workflowId] = next
    }
    if (this.state.lastNode?.status === 'running') {
      this.state.lastNode = {
        ...this.state.lastNode,
        status: 'failed',
        error: this.state.lastNode.error ?? 'interrupted',
        finishedAt: this.state.lastNode.finishedAt ?? now,
        updatedAt: now,
      }
      changed = true
    }
    if (changed) {
      this.state.contexts = contexts
      this.recomputeSummary(now)
    }
    return changed
  }

  bump(now = new Date().toISOString()): void {
    this.state.revision += 1
    this.state.updatedAt = now
  }

  recomputeSummary(now = new Date().toISOString()): void {
    const contexts = Object.values(this.state.contexts ?? {})
    const lastNode = contexts
      .map((context) => context.lastNode)
      .filter((node): node is NonNullable<typeof node> => node !== undefined)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
    if (lastNode !== undefined) {
      this.state.lastNode = structuredClone(lastNode)
    } else {
      delete this.state.lastNode
    }
    const roots = contexts.filter(
      (context) => context.parentRunId === undefined,
    )
    const latestRoot = [...(roots.length > 0 ? roots : contexts)].sort(
      (left, right) => {
        const leftAt = left.lastNode?.updatedAt ?? left.updatedAt
        const rightAt = right.lastNode?.updatedAt ?? right.updatedAt
        return rightAt.localeCompare(leftAt)
      },
    )[0]
    if (latestRoot !== undefined) {
      this.state.lastRunId = latestRoot.runId
      const lastRunAt = lastNode?.startedAt ?? latestRoot.startedAt
      if (lastRunAt !== undefined) this.state.lastRunAt = lastRunAt
      else delete this.state.lastRunAt
    } else {
      delete this.state.lastRunId
      delete this.state.lastRunAt
    }
    if (this.state.execution !== undefined) {
      this.state.status = 'running'
    } else {
      this.state.status = latestRoot?.status ?? 'idle'
    }
    this.state.updatedAt = now
  }
}
