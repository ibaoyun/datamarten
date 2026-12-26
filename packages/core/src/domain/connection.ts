import { z } from 'zod'

/** A directed edge between two node slots. */
export const connectionSchema = z
  .object({
    id: z.string().min(1),
    sourceId: z.string().min(1),
    sourceSlotId: z.string().min(1),
    targetId: z.string().min(1),
    targetSlotId: z.string().min(1),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((connection, context) => {
    if (connection.sourceId === connection.targetId) {
      context.addIssue({
        code: 'custom',
        message: 'a connection cannot target its own source node',
        path: ['targetId'],
      })
    }
    if (connection.sourceSlotId === connection.targetSlotId) {
      context.addIssue({
        code: 'custom',
        message: 'source and target slots must differ',
        path: ['targetSlotId'],
      })
    }
  })

export type Connection = z.infer<typeof connectionSchema>
