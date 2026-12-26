/**
 * Dry-run and post-run checks.
 *
 * Editing dry-run validates a command batch without writing. Run check starts
 * a real workflow run, waits for a terminal/paused state, and turns node/run
 * failures into structured issues for the repair loop or a human reviewer.
 */

import type {
  EditIssue,
  RunRecord,
  RunStatus,
} from '@datamarten/core'
import type { WorkflowService } from '@datamarten/service'
import type { PlanCommandBatch } from './plan_commands.ts'

export interface PreviewBatchOptions {
  service: WorkflowService
  taskId: string
  workflowId: string
  batch: PlanCommandBatch
}

/** Validate the batch against the current workflow without writing. */
export async function previewCommandBatch(
  options: PreviewBatchOptions,
): Promise<EditIssue[]> {
  if (options.batch.issues.length > 0) return [...options.batch.issues]
  return options.service.validateWorkflow(
    options.taskId,
    options.workflowId,
    options.batch.commands,
  )
}

export interface RunCheckIssue {
  code: 'run-status' | 'node-failed' | 'node-output' | 'run-error'
  message: string
  nodeId?: string
}

export interface RunCheckResult {
  ok: boolean
  run: RunRecord
  issues: RunCheckIssue[]
}

export interface RunCheckOptions {
  service: WorkflowService
  taskId: string
  workflowId: string
  variables?: Record<string, unknown>
  /** Total wait budget; defaults to 30s and is capped at 120s. */
  waitMs?: number
}

/** Start the workflow, wait for a terminal/paused state, and inspect it. */
export async function runWorkflowCheck(
  options: RunCheckOptions,
): Promise<RunCheckResult> {
  const started = await options.service.startRun(
    options.taskId,
    options.workflowId,
    options.variables !== undefined
      ? { variables: options.variables }
      : {},
  )
  const run = await waitForRun(
    options.service,
    started.runId,
    Math.min(options.waitMs ?? 30_000, 120_000),
  )
  return checkRunRecord(run)
}

/** Inspect an existing run record. */
export function checkRunRecord(run: RunRecord): RunCheckResult {
  const issues: RunCheckIssue[] = []
  if (run.status !== 'completed') {
    issues.push({
      code: 'run-status',
      message: `run ended as ${run.status}`,
    })
  }
  for (const state of Object.values(run.nodeStates)) {
    if (state.status === 'failed') {
      issues.push({
        code: 'node-failed',
        nodeId: state.nodeId,
        message: state.error ?? `node ${state.nodeId} failed`,
      })
      continue
    }
    const output = state.output
    if (
      output != null &&
      typeof output === 'object' &&
      !Array.isArray(output) &&
      (output as Record<string, unknown>)['ok'] === false
    ) {
      const record = output as Record<string, unknown>
      const detail = [record['stderr'], record['error']]
        .filter((value): value is string => typeof value === 'string')
        .join('\n')
        .trim()
      const exitCode = record['exitCode']
      const message =
        detail.length > 0
          ? detail.slice(0, 1_000)
          : `node ${state.nodeId} reported ok=false` +
            (typeof exitCode === 'number' ? ` (exit ${exitCode})` : '')
      issues.push({
        code: 'node-output',
        nodeId: state.nodeId,
        message,
      })
    }
  }
  if (run.error !== undefined) {
    issues.push({ code: 'run-error', message: run.error })
  }
  return { ok: issues.length === 0, run, issues }
}

async function waitForRun(
  service: WorkflowService,
  runId: string,
  timeoutMs: number,
): Promise<RunRecord> {
  const deadline = Date.now() + timeoutMs
  let run = await service.getRun(runId)
  while (run.status === 'running' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    run = await service.getRun(runId)
  }
  return run
}

/** Run statuses that a check considers settled. */
export const SETTLED_RUN_STATUSES: readonly RunStatus[] = [
  'completed',
  'failed',
  'stopped',
  'paused',
]
