import type { NodeRunState, RunRecord } from '@datamarten/core'
import type { DomainEventBus } from './events.ts'
import type { WorkflowRunContext } from './run_context.ts'

/** Node transition details included in `run.node.changed`. */
export interface NodeChangedDetails {
  nodeId: string
  status: NodeRunState['status']
  startedAt?: string | undefined
  finishedAt?: string | undefined
  error?: string | undefined
}

export interface NodeChangedOptions {
  runKind?: 'workflow' | 'node'
}

/**
 * Single place that shapes run lifecycle events from a context snapshot.
 *
 * Events never own state; they are projections of the aggregate. Centralizing
 * payload construction keeps root/lineage/path/lastNode fields consistent
 * between root, nested and standalone node executions.
 */
export class RunEventPublisher {
  constructor(private readonly events: DomainEventBus) {}

  publishStarted(
    taskId: string,
    record: RunRecord,
    workflowName?: string,
  ): void {
    this.events.publish({
      type: 'run.started',
      taskId,
      workflowId: record.workflowId,
      payload: {
        runId: record.runId,
        rootRunId: record.rootRunId ?? record.runId,
        ...(workflowName !== undefined ? { workflowName } : {}),
        ...(record.startedAt !== undefined
          ? { startedAt: record.startedAt }
          : {}),
      },
    })
  }

  publishNodeChanged(
    taskId: string,
    context: WorkflowRunContext,
    state: NodeChangedDetails,
    options: NodeChangedOptions = {},
  ): void {
    const record = context.data
    const lastNode = record.lastNode
    const lineage = context.lineage
    const workflowName = lastNode?.workflowName ?? record.workflowId
    const nodeName = lastNode?.nodeName ?? state.nodeId
    const path =
      lastNode?.path ??
      [...lineage.workflowPath, workflowName, nodeName].filter(
        (segment) => segment.length > 0,
      )
    this.events.publish({
      type: 'run.node.changed',
      taskId,
      workflowId: record.workflowId,
      payload: {
        runId: record.runId,
        rootRunId: lineage.rootRunId,
        ...(lineage.parentRunId !== undefined
          ? { parentRunId: lineage.parentRunId }
          : {}),
        ...(lineage.parentNodeId !== undefined
          ? { parentNodeId: lineage.parentNodeId }
          : {}),
        runKind: options.runKind ?? record.runKind ?? 'workflow',
        workflowName,
        nodeId: state.nodeId,
        nodeName,
        status: state.status,
        contextStatus: record.status,
        path,
        lastNode,
        ...(state.startedAt !== undefined
          ? { startedAt: state.startedAt }
          : {}),
        ...(state.finishedAt !== undefined
          ? { finishedAt: state.finishedAt }
          : {}),
        ...(state.error !== undefined ? { error: state.error } : {}),
      },
    })
  }

  publishFinished(record: RunRecord): void {
    this.events.publish({
      type: 'run.finished',
      taskId: record.taskId,
      workflowId: record.workflowId,
      payload: {
        runId: record.runId,
        rootRunId: record.rootRunId ?? record.runId,
        status: record.status,
        ...(record.finishedAt !== undefined
          ? { finishedAt: record.finishedAt }
          : {}),
        ...(record.error !== undefined ? { error: record.error } : {}),
        ...(record.pausedNodeId !== undefined
          ? { pausedNodeId: record.pausedNodeId }
          : {}),
        ...(record.failedNodeId !== undefined
          ? { failedNodeId: record.failedNodeId }
          : {}),
        ...(record.lastNode !== undefined ? { lastNode: record.lastNode } : {}),
      },
    })
  }
}
