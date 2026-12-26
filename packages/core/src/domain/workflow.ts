import { z } from 'zod'
import { connectionSchema } from './connection.ts'
import { nodeInstanceSchema } from './node.ts'
import { paramNodeSchema } from './param.ts'

/** Current workflow document schema version. */
export const WORKFLOW_SCHEMA_VERSION = 1

/**
 * A workflow graph. Nodes and connections are keyed by their own id so a
 * lookup never depends on array order.
 */
export const workflowSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().optional(),
    /** Workflow input contract consumed by workflow.run. */
    inputParams: z.array(paramNodeSchema).optional(),
    /** Declared workflow output fields. */
    outputParams: z.array(paramNodeSchema).optional(),
    schemaVersion: z.number().int().positive(),
    nodes: z.record(z.string(), nodeInstanceSchema),
    connections: z.record(z.string(), connectionSchema),
  })
  .superRefine((workflow, context) => {
    for (const [key, node] of Object.entries(workflow.nodes)) {
      if (node.id !== key) {
        context.addIssue({
          code: 'custom',
          message: `node map key "${key}" must equal node id "${node.id}"`,
          path: ['nodes', key],
        })
      }
    }

    for (const [key, connection] of Object.entries(workflow.connections)) {
      if (connection.id !== key) {
        context.addIssue({
          code: 'custom',
          message: `connection map key "${key}" must equal connection id "${connection.id}"`,
          path: ['connections', key],
        })
      }
      if (!(connection.sourceId in workflow.nodes)) {
        context.addIssue({
          code: 'custom',
          message: `source node "${connection.sourceId}" does not exist`,
          path: ['connections', key, 'sourceId'],
        })
      }
      if (!(connection.targetId in workflow.nodes)) {
        context.addIssue({
          code: 'custom',
          message: `target node "${connection.targetId}" does not exist`,
          path: ['connections', key, 'targetId'],
        })
      }
    }
  })

export type Workflow = z.infer<typeof workflowSchema>
