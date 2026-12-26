import type { WorkflowRunSession } from '@datamarten/core'

/**
 * In-process runtime registry for active executions.
 *
 * Workflow definitions and contexts are durable; this object owns only the
 * ephemeral execution handles (abort controllers, sessions, task promises)
 * used by the coordinator for cancellation, pause/resume and scope resets.
 */
export class RunRuntimeRegistry {
  private readonly activeRuns = new Map<string, AbortController>()
  private readonly activeSessions = new Map<string, WorkflowRunSession>()
  private readonly pausedSessions = new Map<string, WorkflowRunSession>()
  private readonly nestedSessions = new Map<string, WorkflowRunSession>()
  private readonly activeWorkflows = new Map<string, string>()
  private readonly activeNodeRuns = new Map<string, AbortController>()
  private readonly activeNodeKeys = new Map<string, string>()
  private readonly activeNodeTasks = new Map<string, Promise<void>>()
  private readonly runTasks = new Map<string, Promise<void>>()

  // Workflow runs -----------------------------------------------------------

  setActiveRun(runId: string, controller: AbortController): void {
    this.activeRuns.set(runId, controller)
  }

  activeController(runId: string): AbortController | undefined {
    return this.activeRuns.get(runId)
  }

  hasActiveRun(runId: string): boolean {
    return this.activeRuns.has(runId)
  }

  setActiveSession(runId: string, session: WorkflowRunSession): void {
    this.activeSessions.set(runId, session)
  }

  activeSession(runId: string): WorkflowRunSession | undefined {
    return this.activeSessions.get(runId)
  }

  activeEntries(): Array<[string, WorkflowRunSession]> {
    return [...this.activeSessions.entries()]
  }

  hasActiveWorkflow(workflowKey: string): boolean {
    return this.activeWorkflows.has(workflowKey)
  }

  setActiveWorkflow(workflowKey: string, runId: string): void {
    this.activeWorkflows.set(workflowKey, runId)
  }

  trackRunTask(runId: string, task: Promise<void>): void {
    this.runTasks.set(runId, task)
    const release = (): void => {
      if (this.runTasks.get(runId) === task) this.runTasks.delete(runId)
    }
    void task.then(release, release)
  }

  runTask(runId: string): Promise<void> | undefined {
    return this.runTasks.get(runId)
  }

  pausedSession(runId: string): WorkflowRunSession | undefined {
    return this.pausedSessions.get(runId)
  }

  hasPausedSession(runId: string): boolean {
    return this.pausedSessions.has(runId)
  }

  setPausedSession(runId: string, session: WorkflowRunSession): void {
    this.pausedSessions.set(runId, session)
  }

  deletePausedSession(runId: string): void {
    this.pausedSessions.delete(runId)
  }

  pausedEntries(): Array<[string, WorkflowRunSession]> {
    return [...this.pausedSessions.entries()]
  }

  pausedSessionForWorkflow(
    taskId: string,
    workflowId: string,
  ): WorkflowRunSession | undefined {
    return [...this.pausedSessions.values()].find(
      (session) =>
        session.runContext.taskId === taskId &&
        session.runContext.workflowId === workflowId,
    )
  }

  /** All sessions that consume workflow definitions (root and nested). */
  sessions(): WorkflowRunSession[] {
    return [
      ...new Set([
        ...this.activeSessions.values(),
        ...this.pausedSessions.values(),
        ...this.nestedSessions.values(),
      ]),
    ]
  }

  // Nested workflow sessions ------------------------------------------------

  nestedSession(key: string): WorkflowRunSession | undefined {
    return this.nestedSessions.get(key)
  }

  saveNestedSession(key: string, session: WorkflowRunSession): void {
    this.nestedSessions.set(key, session)
  }

  deleteNestedSession(key: string): void {
    this.nestedSessions.delete(key)
  }

  // Independent node runs ---------------------------------------------------

  hasActiveNode(nodeKey: string): boolean {
    return this.activeNodeKeys.has(nodeKey)
  }

  activeNodeRunId(nodeKey: string): string | undefined {
    return this.activeNodeKeys.get(nodeKey)
  }

  nodeController(runId: string): AbortController | undefined {
    return this.activeNodeRuns.get(runId)
  }

  registerNodeRun(
    nodeKey: string,
    runId: string,
    controller: AbortController,
    task: Promise<void>,
  ): void {
    this.activeNodeRuns.set(runId, controller)
    this.activeNodeKeys.set(nodeKey, runId)
    this.activeNodeTasks.set(nodeKey, task)
  }

  finishNodeRun(nodeKey: string, runId: string): void {
    this.activeNodeTasks.delete(nodeKey)
    this.activeNodeRuns.delete(runId)
    this.activeNodeKeys.delete(nodeKey)
  }

  abortNodeRun(nodeKey: string): boolean {
    const runId = this.activeNodeKeys.get(nodeKey)
    if (runId === undefined) return false
    const controller = this.activeNodeRuns.get(runId)
    if (controller === undefined) return false
    controller.abort()
    return true
  }

  nodeRunEntries(): Array<[string, string]> {
    return [...this.activeNodeKeys.entries()]
  }

  nodeTask(nodeKey: string): Promise<void> | undefined {
    return this.activeNodeTasks.get(nodeKey)
  }

  // Queries / cleanup -------------------------------------------------------

  /** True while a workflow run or standalone node run is alive. */
  isRunBusy(runId: string): boolean {
    return (
      this.activeRuns.has(runId) ||
      this.pausedSessions.has(runId) ||
      this.activeNodeRuns.has(runId)
    )
  }

  /** True when this process currently owns a live workflow or node handle. */
  ownsExecution(runId: string): boolean {
    return this.activeRuns.has(runId) || this.activeNodeRuns.has(runId)
  }

  /** Normal completion/pause cleanup for one workflow execution. */
  cleanupRun(runId: string, workflowKey: string): void {
    this.activeRuns.delete(runId)
    this.activeSessions.delete(runId)
    this.pausedSessions.delete(runId)
    this.activeWorkflows.delete(workflowKey)
    for (const key of [...this.nestedSessions.keys()]) {
      if (key.startsWith(`${runId}:`)) this.nestedSessions.delete(key)
    }
    for (const [key, activeRunId] of [...this.activeWorkflows]) {
      if (activeRunId === runId) this.activeWorkflows.delete(key)
    }
  }

  /** Force-forget every runtime handle associated with a removed run. */
  discardRun(runId: string, workflowKey: string): void {
    this.cleanupRun(runId, workflowKey)
    this.activeNodeRuns.delete(runId)
    for (const [nodeKey, activeRunId] of [...this.activeNodeKeys]) {
      if (activeRunId === runId) {
        this.activeNodeTasks.delete(nodeKey)
        this.activeNodeKeys.delete(nodeKey)
      }
    }
  }
}
