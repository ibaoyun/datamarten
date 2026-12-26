import { z } from 'zod'

/** One declared workflow input/output parameter in a plan. */
export interface PlanWorkflowParamDeclaration {
  name: string
  valueType:
    | 'string'
    | 'integer'
    | 'number'
    | 'boolean'
    | 'datetime'
    | 'object'
    | 'array'
  title?: string | undefined
  description?: string | undefined
  required?: boolean | undefined
  defaultValue?: unknown
  children?: PlanWorkflowParamDeclaration[] | undefined
}

const planWorkflowParamSchema: z.ZodType<PlanWorkflowParamDeclaration> =
  z.lazy(() =>
    z.object({
      name: z.string().min(1),
      valueType: z.enum([
        'string',
        'integer',
        'number',
        'boolean',
        'datetime',
        'object',
        'array',
      ]),
      title: z.string().optional(),
      description: z.string().optional(),
      required: z.boolean().optional(),
      defaultValue: z.unknown().optional(),
      children: z.array(planWorkflowParamSchema).optional(),
    }),
  )

export const planWorkflowParamsSchema = z.object({
  /** Upsert workflow input parameters by name. */
  inputParams: z.array(planWorkflowParamSchema).optional(),
  /** Upsert workflow output parameters by name. */
  outputParams: z.array(planWorkflowParamSchema).optional(),
  removeInputParams: z.array(z.string().min(1)).optional(),
  removeOutputParams: z.array(z.string().min(1)).optional(),
})
export type PlanWorkflowParams = z.infer<typeof planWorkflowParamsSchema>

/** One planned workflow step. */
export const planStepSchema = z.object({
  /** Stable plan-local id referenced by `dependsOn`. */
  id: z.string().min(1),
  title: z.string().min(1),
  /** Capability type key from the supplied candidate catalog. */
  typeKey: z.string().min(1),
  /** Add a new node (default), update an existing one, or delete one. */
  action: z.enum(['add', 'update', 'delete']).optional(),
  /** Existing workflow node id for update/delete. */
  nodeId: z.string().min(1).optional(),
  /** New display name for an update step. */
  nodeName: z.string().min(1).optional(),
  /** New description for an update step; null clears it. */
  nodeDescription: z.string().nullable().optional(),
  /** Static property values to set on the node. */
  properties: z.record(z.string(), z.unknown()).optional(),
  /** Failure/resume policy overrides for an update step. */
  errorAction: z.enum(['pause', 'ignore', 'jump']).optional(),
  resumeAction: z.enum(['rerunCurrent', 'runNext', 'jumpToNode']).optional(),
  errorJumpNodeId: z.string().nullable().optional(),
  resumeJumpNodeId: z.string().nullable().optional(),
  /** Why this capability was chosen. */
  reason: z.string().min(1),
  /** Literal input values or notes for the step. */
  input: z.record(z.string(), z.unknown()).optional(),
  /** Node-level child inputs (currently used for script.run args). */
  inputParams: z.array(z.record(z.string(), z.unknown())).optional(),
  /** Declared output fields so later nodes can reference this node. */
  output: z.array(z.record(z.string(), z.unknown())).optional(),
  /** Agent preset for `agent.run`; presets may include subagent tools. */
  preset: z.string().min(1).optional(),
  /** Node capability typeKeys this agent step may call directly. */
  tools: z.array(z.string()).optional(),
  /**
   * Literal loop expanded before command generation. Dynamic arrays should be
   * handled by a script node; this phase never creates a hidden runtime loop.
   */
  repeat: z
    .object({
      count: z.number().int().positive().max(50).optional(),
      items: z.array(z.unknown()).max(50).optional(),
      /** Each iteration depends on the previous one. Defaults to true. */
      sequential: z.boolean().optional(),
    })
    .optional(),
  /** Plan-local step ids that must run first. */
  dependsOn: z.array(z.string()).optional(),
})
export type PlanStep = z.infer<typeof planStepSchema>

/** Direct connection edit against existing or newly planned nodes. */
export const planConnectionEditSchema = z.object({
  action: z.enum(['connect', 'disconnect']),
  /** Existing connection id, required for disconnect-by-id. */
  connectionId: z.string().min(1).optional(),
  /** Source node id or a plan step id. */
  sourceNodeId: z.string().min(1).optional(),
  /** Target node id or a plan step id. */
  targetNodeId: z.string().min(1).optional(),
  sourceSlotId: z.string().min(1).optional(),
  targetSlotId: z.string().min(1).optional(),
  reason: z.string().min(1),
})
export type PlanConnectionEdit = z.infer<typeof planConnectionEditSchema>

/** Validated, human-readable workflow plan. */
export const workflowPlanSchema = z
  .object({
    goal: z.string().min(1),
    summary: z.string().min(1),
    steps: z.array(planStepSchema).max(50),
    workflowParams: planWorkflowParamsSchema.optional(),
    connections: z.array(planConnectionEditSchema).max(50).optional(),
    notes: z.array(z.string()).optional(),
  })
  .superRefine((plan, context) => {
    if (plan.steps.length === 0 && plan.workflowParams === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['steps'],
        message: 'plan must contain at least one step or workflowParams',
      })
    }
  })
export type WorkflowPlan = z.infer<typeof workflowPlanSchema>

const planWorkflowParamLeafJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'valueType'],
  properties: {
    name: { type: 'string' },
    valueType: {
      type: 'string',
      enum: [
        'string',
        'integer',
        'number',
        'boolean',
        'datetime',
        'object',
        'array',
      ],
    },
    title: { type: 'string' },
    description: { type: 'string' },
    required: { type: 'boolean' },
    defaultValue: {},
  },
} as const

const planWorkflowParamJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'valueType'],
  properties: {
    ...planWorkflowParamLeafJsonSchema.properties,
    children: {
      type: 'array',
      items: planWorkflowParamLeafJsonSchema,
    },
  },
} as const

/** JSON Schema shown to the agent for structured output. */
export const WORKFLOW_PLAN_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['goal', 'summary', 'steps'],
  properties: {
    goal: { type: 'string' },
    summary: { type: 'string' },
    steps: {
      type: 'array',
      minItems: 0,
      maxItems: 50,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'typeKey', 'reason'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          typeKey: { type: 'string' },
          action: {
            type: 'string',
            enum: ['add', 'update', 'delete'],
          },
          nodeId: { type: 'string' },
          nodeName: { type: 'string' },
          nodeDescription: { type: ['string', 'null'] },
          properties: { type: 'object' },
          errorAction: {
            type: 'string',
            enum: ['pause', 'ignore', 'jump'],
          },
          resumeAction: {
            type: 'string',
            enum: ['rerunCurrent', 'runNext', 'jumpToNode'],
          },
          errorJumpNodeId: { type: ['string', 'null'] },
          resumeJumpNodeId: { type: ['string', 'null'] },
          reason: { type: 'string' },
          input: { type: 'object' },
          inputParams: {
            type: 'array',
            items: {
              type: 'object',
              required: ['name', 'valueType'],
              properties: {
                name: { type: 'string' },
                valueType: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                required: { type: 'boolean' },
                defaultValue: {},
                editor: { type: 'string' },
              },
            },
          },
          output: {
            type: 'array',
            items: {
              type: 'object',
              required: ['name', 'valueType'],
              properties: {
                name: { type: 'string' },
                valueType: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                required: { type: 'boolean' },
              },
            },
          },
          preset: { type: 'string' },
          tools: { type: 'array', items: { type: 'string' } },
          repeat: {
            type: 'object',
            additionalProperties: false,
            properties: {
              count: { type: 'integer', minimum: 1, maximum: 50 },
              items: { type: 'array', maxItems: 50 },
              sequential: { type: 'boolean' },
            },
          },
          dependsOn: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    workflowParams: {
      type: 'object',
      additionalProperties: false,
      properties: {
        inputParams: {
          type: 'array',
          items: planWorkflowParamJsonSchema,
        },
        outputParams: {
          type: 'array',
          items: planWorkflowParamJsonSchema,
        },
        removeInputParams: {
          type: 'array',
          items: { type: 'string' },
        },
        removeOutputParams: {
          type: 'array',
          items: { type: 'string' },
        },
      },
    },
    connections: {
      type: 'array',
      maxItems: 50,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'reason'],
        properties: {
          action: { type: 'string', enum: ['connect', 'disconnect'] },
          connectionId: { type: 'string' },
          sourceNodeId: { type: 'string' },
          targetNodeId: { type: 'string' },
          sourceSlotId: { type: 'string' },
          targetSlotId: { type: 'string' },
          reason: { type: 'string' },
        },
      },
    },
    notes: { type: 'array', items: { type: 'string' } },
  },
} as const

/** Structural or semantic plan problem. */
export class PlanValidationError extends Error {
  constructor(
    readonly issues: readonly string[],
    message = `invalid workflow plan: ${issues.join('; ')}`,
  ) {
    super(message)
    this.name = 'PlanValidationError'
  }
}
