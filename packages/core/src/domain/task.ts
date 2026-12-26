import { z } from 'zod'
import { paramNodeSchema } from './param.ts'
import { workflowSchema } from './workflow.ts'

/** Current task document schema version. */
export const TASK_SCHEMA_VERSION = 4

/**
 * Legacy task-level variable entry.
 * @deprecated Tasks now store `inputParams`; this shape is accepted on load and
 * migrated to parameter nodes.
 */
export const taskVariableSchema = z.object({
  /** Unique variable name within the task. */
  name: z.string().min(1),
  valueType: z
    .enum([
      'string',
      'integer',
      'number',
      'boolean',
      'datetime',
      'object',
      'array',
    ])
    .default('string'),
  value: z.unknown().optional(),
  defaultValue: z.unknown().optional(),
  description: z.string().optional(),
})
export type TaskVariable = z.infer<typeof taskVariableSchema>

/** Task-level Playwright browser defaults shared by all workflows. */
export const taskBrowserSettingsSchema = z.object({
  showBrowserWindow: z.boolean().default(true),
  isolatedBrowser: z.boolean().default(true),
})
export type TaskBrowserSettings = z.infer<typeof taskBrowserSettingsSchema>

/** A legacy node that could not be converted during import. */
export const taskImportIssueSchema = z.object({
  workflowId: z.string().optional(),
  workflowName: z.string(),
  nodeName: z.string(),
  typeKey: z.string(),
  /** Extra legacy information, e.g. script source for a rewrite. */
  details: z.string().optional(),
})
export type TaskImportIssue = z.infer<typeof taskImportIssueSchema>

/** Import summary kept with the task for audit/export. */
export const taskImportReportSchema = z.object({
  importedAt: z.string(),
  sourceName: z.string(),
  workflowCount: z.number().int().nonnegative(),
  nodeCount: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
  skippedNodes: z.array(taskImportIssueSchema),
  tables: z
    .array(
      z.object({
        id: z.string(),
        rows: z.number().int().nonnegative(),
        fields: z.number().int().nonnegative(),
        expectedRows: z.number().int().nonnegative().optional(),
        rowCountMatches: z.boolean().optional(),
        schemaMatch: z.boolean().optional(),
        fieldDiff: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  tableDefinitions: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        fields: z.array(
          z.object({
            name: z.string(),
            dataType: z.string().optional(),
            isPrimaryKey: z.boolean().optional(),
          }),
        ),
      }),
    )
    .optional(),
})
export type TaskImportReport = z.infer<typeof taskImportReportSchema>

/** A task owns one or more workflows and points at the active one. */
export const taskSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    /** Display title. `name` remains the user-defined CLI reference. */
    title: z.string().optional(),
    description: z.string().optional(),
    /** Task partition id; omitted means the default partition. */
    partitionId: z.string().optional(),
    /** Task-level input parameter definitions seeded into each run. */
    inputParams: z.array(paramNodeSchema).optional(),
    /**
     * Legacy task-level variables seeded into each run.
     * @deprecated Migrated to `inputParams` by the task loader.
     */
    variables: z.array(taskVariableSchema).optional(),
    /** Task-wide output parameter definitions assigned by flow.output nodes. */
    outputParams: z.array(paramNodeSchema).optional(),
    /** Task-wide Playwright browser defaults. */
    browserSettings: taskBrowserSettingsSchema.optional(),
    /** Manual sort position in the task list. */
    order: z.number().int().nonnegative().optional(),
    /** Nodes skipped by a legacy import, kept for manual repair. */
    importIssues: z.array(taskImportIssueSchema).optional(),
    /** Summary of the most recent legacy import. */
    importReport: taskImportReportSchema.optional(),
    /** Snapshot of the previous document, used to undo an import update. */
    importBackup: z
      .object({
        createdAt: z.string(),
        reason: z.string(),
        document: z.string(),
      })
      .optional(),
    /** Recent import-update snapshots, oldest first. */
    importBackups: z
      .array(
        z.object({
          createdAt: z.string(),
          reason: z.string(),
          document: z.string(),
        }),
      )
      .max(5)
      .optional(),
    /** Recent import-issue operations, oldest first. */
    issueBackups: z
      .array(
        z.object({
          createdAt: z.string(),
          reason: z.string(),
          document: z.string(),
        }),
      )
      .max(5)
      .optional(),
    schemaVersion: z.number().int().positive(),
    workflows: z.array(workflowSchema),
    activeWorkflowId: z.string().optional(),
  })
  .superRefine((task, context) => {
    const ids = new Set<string>()
    task.workflows.forEach((workflow, index) => {
      if (ids.has(workflow.id)) {
        context.addIssue({
          code: 'custom',
          message: `duplicate workflow id "${workflow.id}"`,
          path: ['workflows', index, 'id'],
        })
      }
      ids.add(workflow.id)
    })

    if (
      task.activeWorkflowId != null &&
      !ids.has(task.activeWorkflowId)
    ) {
      context.addIssue({
        code: 'custom',
        message: `active workflow "${task.activeWorkflowId}" does not exist`,
        path: ['activeWorkflowId'],
      })
    }
  })

export type Task = z.infer<typeof taskSchema>
