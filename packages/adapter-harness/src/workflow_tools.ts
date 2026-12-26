/**
 * Harness tools for reading and editing DataMarten workflows.
 *
 * These are host-scoped tools, so a default agent or preset can use them
 * without the caller passing an explicit node-tool list.
 */

import {
  EditConflictError,
  EditError,
  type TaskVariable,
} from '@datamarten/core'
import {
  checkRunRecord,
  type AuthoringService,
} from '@datamarten/planner'
import type {
  TaskTableFilter,
  TaskTableInfo,
  WorkflowService,
} from '@datamarten/service'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { inspectUrlFields } from './inspect_url.ts'

function text(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

async function resolveWorkflowId(
  service: WorkflowService,
  taskId: string,
  workflowId?: string,
): Promise<string> {
  if (workflowId !== undefined && workflowId.length > 0) return workflowId
  const task = await service.getTask(taskId)
  const id = task.activeWorkflowId ?? task.workflows[0]?.id
  if (id === undefined) {
    throw new Error(`task "${taskId}" has no workflow`)
  }
  return id
}

async function resolveTable(
  service: WorkflowService,
  taskId: string,
  tableRef: string,
): Promise<TaskTableInfo> {
  const tables = await service.listTaskTables(taskId)
  const table = tables.find(
    (item) => item.id === tableRef || item.name === tableRef,
  )
  if (table == null) {
    throw new Error(`table "${tableRef}" does not exist`)
  }
  return table
}

const taskIdParam = {
  type: 'string',
  required: true,
  description: 'DataMarten task id from dm_list_tasks.',
} as const

const workflowIdParam = {
  type: 'string',
  description: 'Workflow id; defaults to the task active workflow.',
} as const

const commandsParam = {
  type: 'array',
  required: true,
  description:
    'Atomic command batch. Supported ops include add_node, delete_node, connect, disconnect, set_param_value, and set_param_ref.',
  items: {
    type: 'object',
    properties: {},
    additionalProperties: true,
  },
} as const

const tableFieldParam = {
  type: 'object',
  description:
    'One field: { name, valueType, isPrimaryKey?, description? }. valueType is string/integer/number/boolean/datetime/object/array.',
  properties: {
    name: { type: 'string', required: true },
    valueType: { type: 'string', required: true },
    isPrimaryKey: { type: 'boolean' },
    description: { type: 'string' },
  },
  additionalProperties: false,
} as const

export interface WorkflowToolOptions {
  /** Absolute editor URL for a task/workflow review. */
  reviewUrl?: (
    taskId: string,
    workflowId?: string,
  ) => string | undefined
}

function reviewFields(
  options: WorkflowToolOptions,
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

/** Build host-scoped workflow tools for one WorkflowService. */
export function createWorkflowTools(
  service: WorkflowService,
  authoring?: AuthoringService,
  options: WorkflowToolOptions = {},
): ToolDefinition[] {
  return [
    defineTool({
      name: 'dm_list_tasks',
      description:
        'List DataMarten tasks with ids, names, active workflow, and workflow revisions. Use this first when the user names a task but not its id.',
      parameters: {
        query: {
          type: 'string',
          description: 'Optional case-insensitive task name filter.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const query = args.query?.trim().toLowerCase() ?? ''
        const tasks = (await service.listTasks())
          .filter(
            (task) =>
              query.length === 0 ||
              task.name.toLowerCase().includes(query),
          )
          .map((task) => ({
            id: task.id,
            name: task.name,
            description: task.description,
            activeWorkflowId: task.activeWorkflowId,
            workflows: task.workflows,
          }))
        return text({ ok: true, tasks })
      },
    }),

    defineTool({
      name: 'dm_inspect_url_fields',
      description:
        'Inspect a URL and infer candidate fields from a JSON response or HTML table headers. Use before creating a table whose fields must match a target site.',
      parameters: {
        url: { type: 'string', required: true, description: 'Target URL.' },
        headers: {
          type: 'object',
          description: 'Optional request headers.',
          additionalProperties: true,
        },
        timeoutMs: {
          type: 'integer',
          description: 'Request timeout; defaults to 15000.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const inspection = await inspectUrlFields(
          args.url,
          args.headers as Record<string, string> | undefined,
          args.timeoutMs,
        )
        return text({ ok: true, ...inspection })
      },
    }),

    defineTool({
      name: 'dm_list_task_tables',
      description:
        'List a task\'s dataset tables with id, display name, fields and row count. Use the display name when talking to the user; use id or name in table tools.',
      parameters: { taskId: taskIdParam },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const tables = await service.listTaskTables(args.taskId)
        return text({ ok: true, tables })
      },
    }),

    defineTool({
      name: 'dm_create_task_table',
      description:
        'Create a dataset table in a task. Provide a human-readable name and field definitions. Returns the generated stable table id and name.',
      parameters: {
        taskId: taskIdParam,
        name: {
          type: 'string',
          required: true,
          description: 'Human-readable table name, unique within the task.',
        },
        fields: {
          type: 'array',
          required: true,
          description: 'Table field definitions.',
          items: tableFieldParam,
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const table = await service.createTaskTable(
          args.taskId,
          args.name,
          args.fields as TaskTableInfo['fields'],
        )
        return text({ ok: true, table })
      },
    }),

    defineTool({
      name: 'dm_update_task_table_fields',
      description:
        'Replace a dataset table\'s field schema. Use dm_list_task_tables first to get existing fields.',
      parameters: {
        taskId: taskIdParam,
        table: {
          type: 'string',
          required: true,
          description: 'Table id or display name.',
        },
        fields: {
          type: 'array',
          required: true,
          description: 'Complete new field list.',
          items: tableFieldParam,
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const table = await resolveTable(service, args.taskId, args.table)
        const updated = await service.updateTaskTableFields(
          args.taskId,
          table.id,
          args.fields as TaskTableInfo['fields'],
        )
        return text({ ok: true, table: updated })
      },
    }),

    defineTool({
      name: 'dm_rename_task_table',
      description:
        'Rename a dataset table\'s human-readable name. The internal id and node references stay unchanged.',
      parameters: {
        taskId: taskIdParam,
        table: {
          type: 'string',
          required: true,
          description: 'Table id or current display name.',
        },
        name: {
          type: 'string',
          required: true,
          description: 'New display name.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const table = await resolveTable(service, args.taskId, args.table)
        const updated = await service.renameTaskTableName(
          args.taskId,
          table.id,
          args.name,
        )
        return text({ ok: true, table: updated })
      },
    }),

    defineTool({
      name: 'dm_delete_task_table',
      description: 'Delete a dataset table and all of its rows.',
      parameters: {
        taskId: taskIdParam,
        table: {
          type: 'string',
          required: true,
          description: 'Table id or display name.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const table = await resolveTable(service, args.taskId, args.table)
        await service.deleteTaskTable(args.taskId, table.id)
        return text({ ok: true, deleted: table.id, name: table.name })
      },
    }),

    defineTool({
      name: 'dm_query_task_table',
      description:
        'Read rows from a dataset table. Supports pagination, text search and simple field filters.',
      parameters: {
        taskId: taskIdParam,
        table: {
          type: 'string',
          required: true,
          description: 'Table id or display name.',
        },
        limit: { type: 'integer', description: 'Defaults to 100, max 1000.' },
        offset: { type: 'integer', description: 'Defaults to 0.' },
        search: { type: 'string', description: 'Optional full-row text search.' },
        filters: {
          type: 'array',
          description: 'Optional field filters.',
          items: {
            type: 'object',
            properties: {
              field: { type: 'string', required: true },
              value: { type: 'string', required: true },
              operator: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const table = await resolveTable(service, args.taskId, args.table)
        const page = await service.readTaskTableRecords(
          args.taskId,
          table.id,
          {
            ...(args.limit !== undefined ? { limit: args.limit } : {}),
            ...(args.offset !== undefined ? { offset: args.offset } : {}),
            ...(args.search !== undefined ? { search: args.search } : {}),
            ...(args.filters !== undefined
              ? { filters: args.filters as TaskTableFilter[] }
              : {}),
          },
        )
        return text({
          ok: true,
          table: { id: table.id, name: table.name },
          ...page,
        })
      },
    }),

    defineTool({
      name: 'dm_get_task_variables',
      description:
        'Read a task\'s input parameters, including current values, default values and types.',
      parameters: { taskId: taskIdParam },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const task = await service.getTask(args.taskId)
        return text({ ok: true, variables: task.variables ?? [] })
      },
    }),

    defineTool({
      name: 'dm_set_task_variables',
      description:
        'Create or update task input parameters. mode=merge keeps existing parameters and updates by name; mode=replace overwrites the whole list.',
      parameters: {
        taskId: taskIdParam,
        mode: {
          type: 'string',
          description: 'merge (default) or replace.',
        },
        variables: {
          type: 'array',
          required: true,
          description:
            'Input parameters: { name, valueType, value?, defaultValue?, description? }.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', required: true },
              valueType: { type: 'string', required: true },
              value: { type: 'object', additionalProperties: true },
              defaultValue: { type: 'object', additionalProperties: true },
              description: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const task = await service.getTask(args.taskId)
        const existing =
          args.mode === 'replace' ? [] : [...(task.variables ?? [])]
        const incoming = args.variables as TaskVariable[]
        for (const variable of incoming) {
          const index = existing.findIndex(
            (item) => item.name === variable.name,
          )
          if (index >= 0) existing[index] = variable
          else existing.push(variable)
        }
        const updated = await service.setTaskVariables(args.taskId, existing)
        return text({ ok: true, variables: updated.variables ?? [] })
      },
    }),

    defineTool({
      name: 'dm_get_task_context',
      description:
        'Read a task in one call: task info, data tables, input parameters, and workflows. Use before multi-step edits.',
      parameters: { taskId: taskIdParam },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const task = await service.getTask(args.taskId)
        const tables = await service.listTaskTables(args.taskId)
        return text({
          ok: true,
          task: {
            id: task.id,
            name: task.name,
            description: task.description,
            activeWorkflowId: task.activeWorkflowId,
            workflows: task.workflows,
          },
          tables,
          variables: task.variables ?? [],
        })
      },
    }),

    defineTool({
      name: 'dm_create_task',
      description:
        'Create a DataMarten task with one empty active workflow. Returns taskId and workflowId for subsequent read/apply/run calls.',
      parameters: {
        name: {
          type: 'string',
          required: true,
          description: 'User-facing task name.',
        },
        description: {
          type: 'string',
          description: 'Optional task description.',
        },
        id: {
          type: 'string',
          description: 'Optional explicit task id; normally omit.',
        },
        workflowName: {
          type: 'string',
          description: 'Initial workflow name; defaults to 主流程.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const task = await service.createTask({
          name: args.name,
          ...(args.description !== undefined
            ? { description: args.description }
            : {}),
          ...(args.id !== undefined ? { id: args.id } : {}),
          ...(args.workflowName !== undefined
            ? { workflowName: args.workflowName }
            : {}),
        })
        return text({
          ok: true,
          taskId: task.id,
          workflowId: task.activeWorkflowId ?? task.workflows[0]?.id,
          name: task.name,
        })
      },
    }),

    defineTool({
      name: 'dm_read_workflow',
      description:
        'Read one workflow in the compact AI-facing projection, including revision, nodes, connections, and parameter references. Read before every edit.',
      parameters: {
        taskId: taskIdParam,
        workflowId: workflowIdParam,
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const workflowId = await resolveWorkflowId(
          service,
          args.taskId,
          args.workflowId,
        )
        const workflow = await service.getWorkflow(args.taskId, workflowId)
        return text({
          ok: true,
          taskId: args.taskId,
          workflow,
          ...reviewFields(options, args.taskId, workflowId),
        })
      },
    }),

    defineTool({
      name: 'dm_validate_commands',
      description:
        'Dry-run one command batch against the current workflow revision. Does not write. Returns validation issues; repair them before dm_apply_commands.',
      parameters: {
        taskId: taskIdParam,
        workflowId: workflowIdParam,
        commands: commandsParam,
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const workflowId = await resolveWorkflowId(
          service,
          args.taskId,
          args.workflowId,
        )
        const workflow = await service.getWorkflow(args.taskId, workflowId)
        const issues = await service.validateWorkflow(
          args.taskId,
          workflowId,
          args.commands,
        )
        return text({
          ok: issues.length === 0,
          taskId: args.taskId,
          workflowId,
          revision: workflow.revision,
          issues,
        })
      },
    }),

    defineTool({
      name: 'dm_apply_commands',
      description:
        'Apply one atomic command batch using the workflow revision from dm_read_workflow. On revision conflict, re-read and recompute the batch instead of retrying the stale one.',
      parameters: {
        taskId: taskIdParam,
        workflowId: workflowIdParam,
        expectedRevision: {
          type: 'integer',
          description: 'Expected current workflow revision.',
        },
        revision: {
          type: 'integer',
          description: 'Alias for expectedRevision; prefer expectedRevision.',
        },
        commands: commandsParam,
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const expectedRevision = args.expectedRevision ?? args.revision
        if (expectedRevision === undefined) {
          throw new Error('expectedRevision is required')
        }
        const workflowId = await resolveWorkflowId(
          service,
          args.taskId,
          args.workflowId,
        )
        try {
          if (authoring !== undefined) {
            const applied = await authoring.applyCommands(
              args.taskId,
              args.commands,
              {
                workflowId,
                expectedRevision,
              },
            )
            const workflow = await service.getWorkflow(
              args.taskId,
              workflowId,
            )
            return text({
              ok: true,
              taskId: args.taskId,
              workflowId,
              revision: applied.revision,
              workflow,
              inverseCount: applied.round.inverse.length,
              ...reviewFields(options, args.taskId, workflowId),
            })
          }
          const result = await service.applyWorkflow(
            args.taskId,
            workflowId,
            expectedRevision,
            args.commands,
          )
          return text({
            ok: true,
            taskId: args.taskId,
            workflowId,
            revision: result.revision,
            workflow: result.workflow,
            inverseCount: result.inverse.length,
            ...reviewFields(options, args.taskId, workflowId),
          })
        } catch (error) {
          if (error instanceof EditConflictError) {
            return text({
              ok: false,
              error: 'revision-conflict',
              expectedRevision: error.expectedRevision,
              currentRevision: error.currentRevision,
              nextStep: 'Call dm_read_workflow and recompute the batch.',
            })
          }
          if (error instanceof EditError) {
            return text({
              ok: false,
              error: 'invalid-commands',
              issues: error.issues,
              nextStep: 'Repair the command issues and validate again.',
            })
          }
          throw error
        }
      },
    }),

    defineTool({
      name: 'dm_run_workflow',
      description:
        'Start a workflow run and return its runId immediately. Poll dm_get_run to inspect node states and final output.',
      parameters: {
        taskId: taskIdParam,
        workflowId: workflowIdParam,
        variables: {
          type: 'object',
          description: 'Optional run variables overriding task input parameters.',
          properties: {},
          additionalProperties: true,
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const workflowId = await resolveWorkflowId(
          service,
          args.taskId,
          args.workflowId,
        )
        const run = await service.startRun(args.taskId, workflowId, {
          trigger: 'cli',
          ...(args.variables !== undefined
            ? { variables: args.variables }
            : {}),
        })
        return text({
          ok: true,
          taskId: args.taskId,
          workflowId,
          runId: run.runId,
          status: run.status,
          ...reviewFields(options, args.taskId, workflowId),
        })
      },
    }),

    defineTool({
      name: 'dm_get_run',
      description:
        'Read a run record by runId, including status, node states, errors, outputs, and agent events.',
      parameters: {
        runId: {
          type: 'string',
          required: true,
          description: 'Run id returned by dm_run_workflow.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute(args) {
        const run = await service.getRun(args.runId)
        const check = checkRunRecord(run)
        return text({
          ok: check.ok,
          run,
          issues: check.issues,
        })
      },
    }),
  ]
}
