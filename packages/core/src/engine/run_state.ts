import type {
  NodeRunState,
  RunCheckpoint,
  RunContext,
  RunStatus,
} from '../domain/run.ts'

/** Lifecycle details attached to a run status transition. */
export interface RunStatusDetails {
  finishedAt?: string
  pausedNodeId?: string
  failedNodeId?: string
  error?: string
}

/**
 * Port through which the workflow execution engine mutates run state.
 *
 * The engine owns scheduling and execution but never edits the context bag
 * directly. A coordinator can provide a richer aggregate (for example one
 * that updates `lastNode` or persists snapshots) while the default in-memory
 * implementation keeps the kernel usable standalone.
 */
export interface RunStateStore {
  readonly runContext: RunContext
  setNodeState(state: NodeRunState): void
  setRunStatus(status: RunStatus, details?: RunStatusDetails): void
  setNodeSessionId(nodeId: string, sessionId: string): void
  setCheckpoint(checkpoint: RunCheckpoint | undefined): void
}

/** Default state store that mutates a plain RunContext in place. */
export class RunContextState implements RunStateStore {
  constructor(private readonly context: RunContext) {}

  get runContext(): RunContext {
    return this.context
  }

  setNodeState(state: NodeRunState): void {
    this.context.nodeStates[state.nodeId] = state
  }

  setRunStatus(status: RunStatus, details: RunStatusDetails = {}): void {
    this.context.status = status
    if (details.finishedAt !== undefined) {
      this.context.finishedAt = details.finishedAt
    } else if (status === 'running') {
      delete this.context.finishedAt
    }
    // Pause/failure metadata is part of RunRecord but optional on plain
    // RunContext; keep it on the runtime object so core consumers can read it
    // without forcing the schema change on every caller.
    const extra = this.context as RunContext & RunStatusDetails
    if (details.pausedNodeId !== undefined) {
      extra.pausedNodeId = details.pausedNodeId
    } else if (status !== 'paused') {
      delete extra.pausedNodeId
    }
    if (details.failedNodeId !== undefined) {
      extra.failedNodeId = details.failedNodeId
    } else if (status !== 'paused') {
      delete extra.failedNodeId
    }
    if (details.error !== undefined) {
      extra.error = details.error
    } else {
      delete extra.error
    }
    if (status !== 'paused') this.setCheckpoint(undefined)
  }

  setNodeSessionId(nodeId: string, sessionId: string): void {
    this.context.nodeSessionIds ??= {}
    this.context.nodeSessionIds[nodeId] = sessionId
  }

  setCheckpoint(checkpoint: RunCheckpoint | undefined): void {
    const extra = this.context as RunContext & {
      checkpoint?: RunCheckpoint
    }
    if (checkpoint === undefined) delete extra.checkpoint
    else extra.checkpoint = checkpoint
  }
}
