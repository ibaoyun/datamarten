/**
 * Apply planned batches and undo AI rounds.
 *
 * A round is one apply through WorkflowService. Its inverse commands are kept
 * so the last AI round can be reverted without touching earlier rounds.
 */

import { randomUUID } from 'node:crypto'
import type {
  EditCommand,
  WorkflowReadModel,
} from '@datamarten/core'
import type { WorkflowService } from '@datamarten/service'
import type { PlanCommandBatch } from './plan_commands.ts'
import type { WorkflowPlan } from './schema.ts'
import {
  diffWorkflow,
  renderWorkflowDiff,
  type WorkflowDiff,
} from './diff.ts'
import { PlanValidationError } from './schema.ts'

export interface AuthoringRound {
  roundId: string
  /** Absent for a direct command edit rather than a planner round. */
  plan?: WorkflowPlan
  /** Short human-readable label for this round (plan or patch goal). */
  summary?: string
  batch: PlanCommandBatch
  diff: WorkflowDiff
  diffText: string
  inverse: EditCommand[]
  revisionBefore: number
  revisionAfter: number
  appliedAt: string
}

export interface AuthoringSessionOptions {
  service: WorkflowService
  taskId: string
  workflowId: string
  idFactory?: () => string
}

/** Undo was requested after the workflow changed outside this session. */
export class AuthoringConflictError extends Error {
  constructor(
    readonly expectedRevision: number,
    readonly currentRevision: number,
  ) {
    super(
      `cannot undo: workflow revision is ${currentRevision}, round ended at ${expectedRevision}`,
    )
    this.name = 'AuthoringConflictError'
  }
}

/** One task/workflow's AI-edit history. */
export class WorkflowAuthoringSession {
  private readonly rounds: AuthoringRound[] = []
  private readonly idFactory: () => string

  constructor(private readonly options: AuthoringSessionOptions) {
    this.idFactory = options.idFactory ?? randomUUID
  }

  /** Rounds in apply order. */
  get history(): readonly AuthoringRound[] {
    return this.rounds
  }

  /** Serializable copy of the undo stack for persistence. */
  exportRounds(): AuthoringRound[] {
    return structuredClone(this.rounds)
  }

  /** Restore a persisted undo stack without re-applying commands. */
  restoreRounds(rounds: readonly AuthoringRound[]): void {
    this.rounds.splice(0, this.rounds.length, ...structuredClone(rounds))
  }

  /** Apply one validated plan batch. */
  async applyPlan(
    plan: WorkflowPlan,
    batch: PlanCommandBatch,
    options: { expectedRevision?: number } = {},
  ): Promise<AuthoringRound> {
    if (batch.issues.length > 0) {
      throw new PlanValidationError(
        batch.issues.map(
          (issue) => `${issue.code}: ${issue.message}`,
        ),
      )
    }
    const { service, taskId, workflowId } = this.options
    const before = await service.getWorkflow(taskId, workflowId)
    const expectedRevision = options.expectedRevision ?? before.revision
    const result = await service.applyWorkflow(
      taskId,
      workflowId,
      expectedRevision,
      batch.commands,
    )
    return this.recordRound(before, result, plan, batch, plan.summary)
  }

  /** Apply a direct command batch and record it as an undoable round. */
  async applyCommands(
    commands: readonly unknown[],
    options: { expectedRevision?: number; summary?: string } = {},
  ): Promise<AuthoringRound> {
    const { service, taskId, workflowId } = this.options
    const before = await service.getWorkflow(taskId, workflowId)
    const expectedRevision = options.expectedRevision ?? before.revision
    const result = await service.applyWorkflow(
      taskId,
      workflowId,
      expectedRevision,
      commands,
    )
    return this.recordRound(
      before,
      result,
      undefined,
      {
        commands: commands as EditCommand[],
        nodeIds: {},
        connectionIds: [],
        issues: [],
      },
      options.summary,
    )
  }

  private recordRound(
    before: WorkflowReadModel,
    result: {
      workflow: WorkflowReadModel
      revision: number
      inverse: EditCommand[]
    },
    plan: WorkflowPlan | undefined,
    batch: PlanCommandBatch,
    summary: string | undefined,
  ): AuthoringRound {
    const diff = diffWorkflow(before, result.workflow)
    const round: AuthoringRound = {
      roundId: this.idFactory(),
      ...(plan !== undefined ? { plan } : {}),
      ...(summary !== undefined ? { summary } : {}),
      batch,
      diff,
      diffText: renderWorkflowDiff(diff),
      inverse: result.inverse,
      revisionBefore: before.revision,
      revisionAfter: result.revision,
      appliedAt: new Date().toISOString(),
    }
    this.rounds.push(round)
    return round
  }

  /** Undo the most recent applied round. */
  async undoLastRound(): Promise<{
    round: AuthoringRound
    revision: number
    diff: WorkflowDiff
  }> {
    const round = this.rounds.at(-1)
    if (round === undefined) {
      throw new Error('no AI round to undo')
    }
    const { service, taskId, workflowId } = this.options
    const current = await service.getWorkflow(taskId, workflowId)
    if (current.revision !== round.revisionAfter) {
      throw new AuthoringConflictError(
        round.revisionAfter,
        current.revision,
      )
    }
    const result = await service.applyWorkflow(
      taskId,
      workflowId,
      current.revision,
      round.inverse,
    )
    this.rounds.pop()
    // The undo itself advances the workflow revision. Re-anchor the previous
    // round to that new revision so repeated undos keep working.
    const previous = this.rounds.at(-1)
    if (previous !== undefined) {
      previous.revisionAfter = result.revision
    }
    return {
      round,
      revision: result.revision,
      diff: diffWorkflow(current, result.workflow),
    }
  }
}
