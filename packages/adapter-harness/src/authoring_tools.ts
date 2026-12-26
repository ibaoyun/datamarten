/**
 * Harness tools for planner-backed workflow authoring.
 *
 * A plan is preview-only. Applying consumes the plan session and returns the
 * resulting diff; undo reverts exactly the latest applied round.
 */

import {
  EditConflictError,
  EditError,
} from '@datamarten/core'
import {
  AuthoringConflictError,
  renderWorkflowDiff,
  type AuthoringService,
} from '@datamarten/planner'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'

function text(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

export interface AuthoringToolOptions {
  /** Absolute editor URL for a task/workflow review. */
  reviewUrl?: (
    taskId: string,
    workflowId?: string,
  ) => string | undefined
}

function reviewFields(
  options: AuthoringToolOptions,
  taskId: string,
  workflowId: string,
): Record<string, string> {
  const url = options.reviewUrl?.(taskId, workflowId)
  return url === undefined
    ? {}
    : {
        reviewUrl: url,
        reviewMarkdown: `[打开 DataMarten 审阅](${url})`,
      }
}

/** Build host-scoped planner/authoring tools. */
export function createAuthoringTools(
  authoring: AuthoringService,
  options: AuthoringToolOptions = {},
): ToolDefinition[] {
  return [
    defineTool({
      name: 'dm_author_plan',
      description:
        'Turn a natural-language workflow edit into a validated plan and command batch without writing. Preserve the user scope exactly; do not add unrequested nodes or complete the pipeline. Returns planId, expectedRevision, plan, commands, and a preview diff. Show the plan/diff before dm_author_apply.',
      parameters: {
        taskId: {
          type: 'string',
          required: true,
          description: 'DataMarten task id from dm_list_tasks.',
        },
        workflowId: {
          type: 'string',
          description: 'Workflow id; defaults to the task active workflow.',
        },
        goal: {
          type: 'string',
          required: true,
          description:
            'The user intent in their own terms. Preserve scope; do not include chosen node types or script.run. Never expand it into an unrequested complete pipeline.',
        },
        preset: {
          type: 'string',
          description: 'Optional agent preset for planning.',
        },
        provider: {
          type: 'string',
          description: 'Optional model provider override.',
        },
        model: {
          type: 'string',
          description: 'Optional model override.',
        },
        maxSteps: {
          type: 'integer',
          description: 'Maximum plan steps; defaults to 12.',
        },
        maxRounds: {
          type: 'integer',
          description: 'Maximum plan/repair rounds; defaults to 3.',
        },
        issues: {
          type: 'array',
          description:
            'Optional runtime issues from a failed run (dm_get_run node errors, run error). They are fed into the planner prompt.',
          items: { type: 'string' },
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args, exec) {
        const callerModel = exec.agent?.model.current()
        const provider = args.provider ?? callerModel?.provider
        const model = args.model ?? callerModel?.model
        const plan = await authoring.plan({
          taskId: args.taskId,
          goal: args.goal,
          ...(args.workflowId !== undefined
            ? { workflowId: args.workflowId }
            : {}),
          ...(args.preset !== undefined ? { preset: args.preset } : {}),
          ...(provider !== undefined ? { provider } : {}),
          ...(model !== undefined ? { model } : {}),
          ...(args.maxSteps !== undefined
            ? { maxSteps: args.maxSteps }
            : {}),
          ...(args.maxRounds !== undefined
            ? { maxRounds: args.maxRounds }
            : {}),
          ...(args.issues !== undefined ? { issues: args.issues } : {}),
        })
        return text({
          ok: true,
          planId: plan.planId,
          taskId: plan.taskId,
          workflowId: plan.workflowId,
          expectedRevision: plan.expectedRevision,
          goal: plan.goal,
          plan: plan.plan,
          ...(plan.blueprint !== undefined ? { blueprint: plan.blueprint } : {}),
          ...(plan.subplans !== undefined
            ? {
                workflows: plan.subplans.map((subplan) => ({
                  workflowId: subplan.workflowId,
                  workflowRole: subplan.workflowRole,
                  expectedRevision: subplan.expectedRevision,
                  plan: subplan.plan,
                  previewDiffText: subplan.previewDiffText,
                })),
              }
            : {}),
          batch: {
            commands: plan.batch.commands,
            nodeIds: plan.batch.nodeIds,
            connectionIds: plan.batch.connectionIds,
            issues: plan.batch.issues,
          },
          previewDiff: plan.previewDiff,
          previewDiffText: plan.previewDiffText,
          attempts: plan.attempts,
          nextStep:
            'Review the plan and preview diff, then call dm_author_apply with planId and expectedRevision.',
        })
      },
    }),

    defineTool({
      name: 'dm_author_apply',
      description:
        'Apply one previously planned batch. Requires the planId and the expectedRevision returned by dm_author_plan. Returns the applied diff and new revision; never retry a stale plan after a conflict.',
      parameters: {
        planId: {
          type: 'string',
          required: true,
          description: 'planId from dm_author_plan.',
        },
        expectedRevision: {
          type: 'integer',
          required: true,
          description: 'expectedRevision from dm_author_plan.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        try {
          const result = await authoring.apply(args.planId, {
            expectedRevision: args.expectedRevision,
          })
          return text({
            ok: true,
            planId: result.planId,
            taskId: result.taskId,
            workflowId: result.workflowId,
            revision: result.revision,
            diff: result.round.diff,
            diffText: result.round.diffText,
            ...(result.workflows !== undefined
              ? {
                  workflows: result.workflows.map((workflow) => ({
                    workflowId: workflow.workflowId,
                    workflowRole: workflow.workflowRole,
                    revision: workflow.revision,
                    diffText: workflow.round.diffText,
                  })),
                }
              : {}),
            ...reviewFields(
              options,
              result.taskId,
              result.workflowId,
            ),
            nextStep: 'Review the diff, then run the workflow if requested.',
          })
        } catch (error) {
          if (error instanceof EditConflictError) {
            return text({
              ok: false,
              error: 'revision-conflict',
              expectedRevision: error.expectedRevision,
              currentRevision: error.currentRevision,
              nextStep: 'Call dm_read_workflow and dm_author_plan again.',
            })
          }
          if (error instanceof EditError) {
            return text({
              ok: false,
              error: 'invalid-commands',
              issues: error.issues,
              nextStep: 'Call dm_author_plan again with corrected constraints.',
            })
          }
          throw error
        }
      },
    }),

    defineTool({
      name: 'dm_author_undo',
      description:
        'Undo the latest applied authoring round for a workflow. Returns the undo diff and new revision. Fails if the workflow changed outside the authoring session.',
      parameters: {
        taskId: {
          type: 'string',
          required: true,
          description: 'DataMarten task id.',
        },
        workflowId: {
          type: 'string',
          description: 'Workflow id; defaults to the task active workflow.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        try {
          const result = await authoring.undoLast(
            args.taskId,
            args.workflowId,
          )
          return text({
            ok: true,
            taskId: result.taskId,
            workflowId: result.workflowId,
            revision: result.revision,
            diff: result.diff,
            diffText: renderWorkflowDiff(result.diff),
            ...reviewFields(
              options,
              result.taskId,
              result.workflowId,
            ),
          })
        } catch (error) {
          if (error instanceof AuthoringConflictError) {
            return text({
              ok: false,
              error: 'revision-conflict',
              expectedRevision: error.expectedRevision,
              currentRevision: error.currentRevision,
              nextStep:
                'The workflow changed outside this authoring session; re-read before another edit.',
            })
          }
          throw error
        }
      },
    }),
  ]
}
