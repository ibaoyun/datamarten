import { z } from 'zod'
import { paramNodeSchema } from './param.ts'

/** Behaviour when a node fails. */
export const nodeErrorActionSchema = z.enum(['pause', 'ignore', 'jump'])
export type NodeErrorAction = z.infer<typeof nodeErrorActionSchema>

/** Behaviour when a paused node is resumed. */
export const nodeResumeActionSchema = z.enum([
  'rerunCurrent',
  'runNext',
  'jumpToNode',
])
export type NodeResumeAction = z.infer<typeof nodeResumeActionSchema>

/**
 * One node placed in a workflow.
 *
 * `typeKey` names the capability (for example `browser.open`), `version` is the
 * instance's schema version, and the three parameter trees keep runtime input,
 * declared output and static properties separate.
 */
export const nodeInstanceSchema = z
  .object({
    id: z.string().min(1),
    typeKey: z.string().min(1),
    name: z.string().min(1),
    description: z.string().optional(),
    version: z.number().int().nonnegative(),
    input: paramNodeSchema,
    output: paramNodeSchema,
    properties: paramNodeSchema,
    errorAction: nodeErrorActionSchema,
    errorJumpNodeId: z.string().optional(),
    resumeAction: nodeResumeActionSchema,
    resumeJumpNodeId: z.string().optional(),
  })
  .superRefine((node, context) => {
    if (node.errorAction === 'jump' && node.errorJumpNodeId == null) {
      context.addIssue({
        code: 'custom',
        message: 'errorJumpNodeId is required when errorAction is "jump"',
        path: ['errorJumpNodeId'],
      })
    }
    if (
      node.resumeAction === 'jumpToNode' &&
      node.resumeJumpNodeId == null
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'resumeJumpNodeId is required when resumeAction is "jumpToNode"',
        path: ['resumeJumpNodeId'],
      })
    }
  })

export type NodeInstance = z.infer<typeof nodeInstanceSchema>
