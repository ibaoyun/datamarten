import { z } from 'zod'
import { connectionSchema } from '../domain/connection.ts'
import {
  nodeErrorActionSchema,
  nodeInstanceSchema,
  nodeResumeActionSchema,
} from '../domain/node.ts'
import { paramNodeSchema, paramRefSchema } from '../domain/param.ts'

/** Replace a node's metadata/actions; `null` clears an optional field. */
export const updateNodeCommandSchema = z.object({
  op: z.literal('update_node'),
  nodeId: z.string().min(1),
  name: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  errorAction: nodeErrorActionSchema.optional(),
  resumeAction: nodeResumeActionSchema.optional(),
  errorJumpNodeId: z.string().nullable().optional(),
  resumeJumpNodeId: z.string().nullable().optional(),
})

/** One serializable workflow edit. */
export const editCommandSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('add_node'),
    node: nodeInstanceSchema,
  }),
  updateNodeCommandSchema,
  z.object({
    op: z.literal('delete_node'),
    nodeId: z.string().min(1),
  }),
  z.object({
    op: z.literal('connect'),
    connection: connectionSchema,
  }),
  z.object({
    op: z.literal('disconnect'),
    connectionId: z.string().min(1),
  }),
  z.object({
    op: z.literal('set_param_value'),
    nodeId: z.string().min(1),
    path: z.string().min(1),
    value: z.unknown(),
  }),
  z.object({
    op: z.literal('clear_param_value'),
    nodeId: z.string().min(1),
    path: z.string().min(1),
  }),
  z.object({
    op: z.literal('set_param_ref'),
    nodeId: z.string().min(1),
    path: z.string().min(1),
    ref: paramRefSchema,
  }),
  z.object({
    op: z.literal('clear_param_ref'),
    nodeId: z.string().min(1),
    path: z.string().min(1),
  }),
  z.object({
    op: z.literal('set_param_children'),
    nodeId: z.string().min(1),
    path: z.string().min(1),
    children: z.array(paramNodeSchema),
  }),
  z.object({
    op: z.literal('set_param_flags'),
    nodeId: z.string().min(1),
    path: z.string().min(1),
    required: z.boolean().nullable().optional(),
    sensitive: z.boolean().nullable().optional(),
    description: z.string().nullable().optional(),
  }),
  z.object({
    op: z.literal('set_workflow_params'),
    inputParams: z.array(paramNodeSchema).optional(),
    outputParams: z.array(paramNodeSchema).optional(),
  }),
])
export type EditCommand = z.infer<typeof editCommandSchema>

/** One rejected edit. */
export interface EditIssue {
  commandIndex: number
  code: string
  message: string
  path?: string
}

/** Raised when a command batch cannot be applied. */
export class EditError extends Error {
  constructor(readonly issues: EditIssue[]) {
    super(issues.map((issue) => issue.message).join('; '))
    this.name = 'EditError'
  }
}

/** Raised when the caller's expected revision is stale. */
export class EditConflictError extends Error {
  constructor(
    readonly currentRevision: number,
    readonly expectedRevision: number,
  ) {
    super(
      `workflow revision conflict: expected ${expectedRevision}, current ${currentRevision}`,
    )
    this.name = 'EditConflictError'
  }
}
