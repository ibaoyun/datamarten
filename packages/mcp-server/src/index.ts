/**
 * @datamarten/mcp-server
 *
 * Exposes DataMarten as an MCP server: task/workflow/catalog resources plus
 * read/validate/apply/run/history tools. Runs against the same file-backed
 * kernel as the standalone runtime.
 */

import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server'
import { join } from 'node:path'
import { z } from 'zod'
import {
  createBuiltinNodeUpgrades,
  registerBuiltinNodes,
} from '@datamarten/builtin'
import { CapabilityCatalog } from '@datamarten/catalog'
import { CapabilityRegistry, DATAMARTEN_VERSION, type RunRecord } from '@datamarten/core'
import { AuthoringService } from '@datamarten/planner'
import { createBuiltinExecutorRegistry } from '@datamarten/executors'
import type { AgentRuntime } from '@datamarten/contracts'
import {
  WorkflowService,
  type TaskView,
} from '@datamarten/service'
import { registerTaskTools } from './task_tools.ts'
import {
  FilePartitionStore,
  FilePartitionedRunRecordStore,
  FilePartitionedTaskRunStateStore,
  FileTaskDocumentStore,
  FileTaskMemoryStore,
  resolveDataMartenPaths,
  resolveTaskDirectory,
} from '@datamarten/storage'

export interface DataMartenMcpOptions {
  /** Unified DataMarten root; defaults to `~/.datamarten`. */
  rootDir?: string
  /** Task/data directory; defaults to `<rootDir>/tasks`. */
  dataDir?: string
  /** Pre-built service; when supplied, `dataDir` is ignored. */
  service?: WorkflowService
  /** Optional agent runtime for planner-backed authoring. */
  agentRuntime?: AgentRuntime
  /** Optional planner-backed authoring service. */
  authoringService?: AuthoringService
  /** Server identity shown to MCP clients. */
  name?: string
  version?: string
}

/** Build the kernel service used by the MCP server. */
export function createMcpService(
  options: Pick<
    DataMartenMcpOptions,
    'rootDir' | 'dataDir' | 'agentRuntime' | 'authoringService'
  > = {},
): {
  service: WorkflowService
  dataDir: string
  capabilities: CapabilityRegistry
  authoringService?: AuthoringService
} {
  const paths = resolveDataMartenPaths({
    ...(options.rootDir !== undefined ? { rootDir: options.rootDir } : {}),
    ...(options.dataDir !== undefined ? { dataDir: options.dataDir } : {}),
  })
  const dataDir = paths.dataDir
  const capabilities = new CapabilityRegistry()
  registerBuiltinNodes(capabilities)
  const resolveTaskDir = (taskId: string): Promise<string> =>
    resolveTaskDirectory(dataDir, taskId)
  const executors = createBuiltinExecutorRegistry({ dataDir, resolveTaskDir })
  const taskMemoryStore = new FileTaskMemoryStore(dataDir)
  const service = new WorkflowService({
    store: new FileTaskDocumentStore(dataDir),
    capabilities,
    executors: (node) => executors.resolve(node),
    runs: new FilePartitionedRunRecordStore(dataDir),
    taskRunStates: new FilePartitionedTaskRunStateStore(dataDir),
    partitions: new FilePartitionStore(join(dataDir, 'partitions.json')),
    taskMemories: taskMemoryStore,
    nodeUpgrades: createBuiltinNodeUpgrades(),
    pwProfilesDir: paths.pwProfilesDir,
    dataDir,
  })
  const authoringService =
    options.authoringService ??
    (options.agentRuntime === undefined
      ? undefined
      : new AuthoringService({
          service,
          catalog: new CapabilityCatalog(capabilities),
          nodeTypes: capabilities,
          runtime: options.agentRuntime,
          taskMemoryStore,
        }))
  return {
    service,
    dataDir,
    capabilities,
    ...(authoringService !== undefined ? { authoringService } : {}),
  }
}

/** Create an unconnected MCP server. Call `connect()` with a transport. */
export function createDataMartenMcpServer(
  options: DataMartenMcpOptions = {},
): McpServer {
  const built =
    options.service === undefined
      ? createMcpService({
          ...(options.dataDir !== undefined
            ? { dataDir: options.dataDir }
            : {}),
          ...(options.agentRuntime !== undefined
            ? { agentRuntime: options.agentRuntime }
            : {}),
          ...(options.authoringService !== undefined
            ? { authoringService: options.authoringService }
            : {}),
        })
      : undefined
  const service = options.service ?? built!.service
  const authoringService =
    options.authoringService ?? built?.authoringService

  const server = new McpServer({
    name: options.name ?? 'datamarten',
    version: options.version ?? DATAMARTEN_VERSION,
  })

  registerResources(server, service)
  registerTools(server, service, authoringService)
  registerTaskTools(server, service)
  return server
}

function registerResources(
  server: McpServer,
  service: WorkflowService,
): void {
  server.registerResource(
    'catalog',
    'datamarten://catalog',
    {
      title: 'DataMarten capability catalog',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: json({ capabilities: await service.listCapabilities() }),
        },
      ],
    }),
  )

  server.registerResource(
    'tasks',
    'datamarten://tasks',
    {
      title: 'DataMarten tasks',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: json({ tasks: await service.listTasks() }),
        },
      ],
    }),
  )

  const template = new ResourceTemplate(
    'datamarten://tasks/{taskId}/workflows/{workflowId}',
    {
      list: async () => {
        const resources: {
          uri: string
          name: string
          mimeType: string
        }[] = []
        for (const task of await service.listTasks()) {
          for (const workflow of task.workflows) {
            resources.push({
              uri: `datamarten://tasks/${task.id}/workflows/${workflow.id}`,
              name: `${task.name} / ${workflow.name}`,
              mimeType: 'application/json',
            })
          }
        }
        return { resources }
      },
    },
  )
  server.registerResource(
    'workflow',
    template,
    {
      title: 'DataMarten workflow read model',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const taskId = String(variables.taskId)
      const workflowId = String(variables.workflowId)
      const workflow = await service.getWorkflow(taskId, workflowId)
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: json(workflow),
          },
        ],
      }
    },
  )
}

function registerTools(
  server: McpServer,
  service: WorkflowService,
  authoring?: AuthoringService,
): void {
  if (authoring !== undefined) {
    registerAuthoringTools(server, authoring)
  }
  server.registerTool(
    'datamarten_list_tasks',
    {
      title: 'List DataMarten tasks',
      description: 'List tasks with workflow counts, active workflow and revision.',
      inputSchema: z.object({}),
    },
    async () => ok({ tasks: await service.listTasks() }),
  )

  server.registerTool(
    'datamarten_list_capabilities',
    {
      title: 'Search DataMarten capabilities',
      description:
        'Search the node capability catalog by text, tag, category, subcategory, or type key.',
      inputSchema: z.object({
        text: z.string().optional(),
        tags: z.array(z.string()).optional(),
        category: z.string().optional(),
        subcategory: z.string().optional(),
        includeDeprecated: z.boolean().optional(),
        limit: z.number().int().positive().optional(),
      }),
    },
    async (args) =>
      ok({
        capabilities: await service.listCapabilities({
          ...(args.text !== undefined ? { text: args.text } : {}),
          ...(args.tags !== undefined ? { tags: args.tags } : {}),
          ...(args.category !== undefined
            ? { category: args.category }
            : {}),
          ...(args.subcategory !== undefined
            ? { subcategory: args.subcategory }
            : {}),
          ...(args.includeDeprecated !== undefined
            ? { includeDeprecated: args.includeDeprecated }
            : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        }),
      }),
  )

  server.registerTool(
    'datamarten_list_capability_groups',
    {
      title: 'List DataMarten capability groups',
      description:
        'Return a compact category/subcategory directory with counts. Call this before loading capabilities in a large catalog.',
      inputSchema: z.object({}),
    },
    async () => ok({ groups: await service.listCapabilityGroups() }),
  )

  server.registerTool(
    'datamarten_get_capability',
    {
      title: 'Get a DataMarten capability',
      description:
        'Return one capability definition, including input/output slots and parameter specs.',
      inputSchema: z.object({ typeKey: z.string() }),
    },
    async ({ typeKey }) => ok(await service.getCapability(typeKey)),
  )

  server.registerTool(
    'datamarten_read_workflow',
    {
      title: 'Read a DataMarten workflow',
      description:
        'Read one workflow as the AI-oriented compact graph with revision.',
      inputSchema: z.object({
        taskId: z.string(),
        workflowId: z.string(),
      }),
    },
    async ({ taskId, workflowId }) =>
      ok(await service.getWorkflow(taskId, workflowId)),
  )

  server.registerTool(
    'datamarten_validate_commands',
    {
      title: 'Validate DataMarten edit commands',
      description:
        'Dry-run a command batch; returns issues without changing the workflow.',
      inputSchema: z.object({
        taskId: z.string(),
        workflowId: z.string(),
        commands: z.array(z.unknown()),
      }),
    },
    async ({ taskId, workflowId, commands }) =>
      ok({
        issues: await service.validateWorkflow(
          taskId,
          workflowId,
          commands,
        ),
      }),
  )

  server.registerTool(
    'datamarten_apply_commands',
    {
      title: 'Apply DataMarten edit commands',
      description:
        'Atomically apply a command batch with optimistic revision checking; returns the new read model and inverse commands.',
      inputSchema: z.object({
        taskId: z.string(),
        workflowId: z.string(),
        expectedRevision: z.number().int().nonnegative(),
        commands: z.array(z.unknown()),
      }),
    },
    async ({ taskId, workflowId, expectedRevision, commands }) => {
      const result = await service.applyWorkflow(
        taskId,
        workflowId,
        expectedRevision,
        commands,
      )
      return ok({
        workflow: result.workflow,
        revision: result.revision,
        inverse: result.inverse,
      })
    },
  )

  server.registerTool(
    'datamarten_run_workflow',
    {
      title: 'Run a DataMarten workflow',
      description:
        'Start a workflow run. Optionally wait for a terminal/paused status.',
      inputSchema: z.object({
        taskId: z.string(),
        workflowId: z.string(),
        variables: z.record(z.string(), z.unknown()).optional(),
        wait: z.boolean().optional(),
        waitMs: z.number().int().positive().optional(),
      }),
    },
    async ({ taskId, workflowId, variables, wait, waitMs }) => {
      let run = await service.startRun(taskId, workflowId, {
        trigger: 'cli',
        ...(variables !== undefined ? { variables } : {}),
      })
      if (wait === true) {
        run = await waitForRun(
          service,
          run.runId,
          Math.min(waitMs ?? 30_000, 120_000),
        )
      }
      return ok({ run })
    },
  )

  server.registerTool(
    'datamarten_get_run',
    {
      title: 'Get a DataMarten run',
      description: 'Read one run record, including node states and outputs.',
      inputSchema: z.object({ runId: z.string() }),
    },
    async ({ runId }) => ok({ run: await service.getRun(runId) }),
  )

  server.registerTool(
    'datamarten_list_runs',
    {
      title: 'List DataMarten runs',
      description: 'List run records, newest first, optionally by task/workflow.',
      inputSchema: z.object({
        taskId: z.string().optional(),
        workflowId: z.string().optional(),
      }),
    },
    async (args) =>
      ok({
        runs: await service.listRuns({
          ...(args.taskId !== undefined ? { taskId: args.taskId } : {}),
          ...(args.workflowId !== undefined
            ? { workflowId: args.workflowId }
            : {}),
        }),
      }),
  )

  server.registerTool(
    'datamarten_get_run_sessions',
    {
      title: 'Get run agent sessions',
      description: 'Return the node-id to agent-session-id mapping for one run.',
      inputSchema: z.object({ runId: z.string() }),
    },
    async ({ runId }) => ok({ sessions: await service.getRunSessions(runId) }),
  )
}

function registerAuthoringTools(
  server: McpServer,
  authoring: AuthoringService,
): void {
  server.registerTool(
    'datamarten_plan_workflow',
    {
      title: 'Plan a DataMarten workflow',
      description:
        'Run the planner and repair loop for a natural-language goal. Read-only: returns planId, plan, commands, preview diff and expected revision.',
      inputSchema: z.object({
        taskId: z.string(),
        workflowId: z.string().optional(),
        goal: z.string().min(1),
        preset: z.string().optional(),
        provider: z.string().optional(),
        model: z.string().optional(),
        maxSteps: z.number().int().positive().optional(),
        maxRounds: z.number().int().positive().optional(),
        issues: z.array(z.string()).optional(),
      }),
    },
    async (args) =>
      ok({
        plan: await authoring.plan({
          taskId: args.taskId,
          goal: args.goal,
          ...(args.workflowId !== undefined
            ? { workflowId: args.workflowId }
            : {}),
          ...(args.preset !== undefined ? { preset: args.preset } : {}),
          ...(args.provider !== undefined
            ? { provider: args.provider }
            : {}),
          ...(args.model !== undefined ? { model: args.model } : {}),
          ...(args.maxSteps !== undefined
            ? { maxSteps: args.maxSteps }
            : {}),
          ...(args.maxRounds !== undefined
            ? { maxRounds: args.maxRounds }
            : {}),
          ...(args.issues !== undefined ? { issues: args.issues } : {}),
        }),
      }),
  )

  server.registerTool(
    'datamarten_apply_plan',
    {
      title: 'Apply a DataMarten plan',
      description:
        'Apply a stored plan with its expected revision. Returns the applied diff and new revision.',
      inputSchema: z.object({
        taskId: z.string(),
        planId: z.string(),
        expectedRevision: z.number().int().nonnegative(),
      }),
    },
    async ({ taskId, planId, expectedRevision }) => {
      const stored = await authoring.getPlan(planId)
      if (stored === undefined || stored.taskId !== taskId) {
        throw new Error(`plan "${planId}" does not exist for task "${taskId}"`)
      }
      const result = await authoring.apply(planId, { expectedRevision })
      return ok({
        planId,
        taskId: result.taskId,
        workflowId: result.workflowId,
        revision: result.revision,
        diff: result.round.diff,
        diffText: result.round.diffText,
      })
    },
  )

  server.registerTool(
    'datamarten_undo_authoring',
    {
      title: 'Undo a DataMarten authoring round',
      description:
        'Undo the latest applied authoring round for one workflow and return the undo diff.',
      inputSchema: z.object({
        taskId: z.string(),
        workflowId: z.string().optional(),
      }),
    },
    async ({ taskId, workflowId }) => {
      const result = await authoring.undoLast(taskId, workflowId)
      return ok({
        taskId: result.taskId,
        workflowId: result.workflowId,
        revision: result.revision,
        diff: result.diff,
      })
    },
  )
}

async function waitForRun(
  service: WorkflowService,
  runId: string,
  timeoutMs: number,
): Promise<RunRecord> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const run = await service.getRun(runId)
    if (run.status !== 'running') return run
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return service.getRun(runId)
}

function ok(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: json(value) }],
  }
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

/** Task view export for consumers that only need the resource shape. */
export type { TaskView }

export { createDataMartenMcpHttpHandler } from './http.ts'
export type {
  DataMartenMcpHttpHandler,
  DataMartenMcpHttpOptions,
} from './http.ts'
