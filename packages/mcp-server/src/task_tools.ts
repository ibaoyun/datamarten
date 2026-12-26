/** Task-level MCP tools mirroring the DataC CLI task operations. */

import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { LastNodeSnapshot, RunRecord } from '@datamarten/core'
import type {
  PartitionView,
  TaskView,
  WorkflowService,
} from '@datamarten/service'

type TaskToolInput = {
  task: string
}

function ok(value: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
  }
}

function lastNodeSummary(node: LastNodeSnapshot | undefined) {
  if (node === undefined) return null
  return {
    workflowId: node.workflowId,
    workflowName: node.workflowName,
    nodeId: node.nodeId,
    nodeName: node.nodeName,
    path: node.path,
    displayPath: node.path.join(' / '),
    status: node.status,
    ...(node.startedAt !== undefined ? { startedAt: node.startedAt } : {}),
    ...(node.finishedAt !== undefined ? { finishedAt: node.finishedAt } : {}),
    updatedAt: node.updatedAt,
    ...(node.error !== undefined ? { error: node.error } : {}),
  }
}

function partitionNameOf(
  partitionId: string | undefined,
  partitions: readonly PartitionView[],
): { id: string; name: string } {
  const id = partitionId ?? 'default'
  const partition = partitions.find((item) => item.id === id)
  return { id, name: partition?.name ?? id }
}

function compactTask(task: TaskView, partitions: readonly PartitionView[]) {
  const mainWorkflow = task.workflows[0]
  const activeWorkflow =
    task.workflows.find((workflow) => workflow.id === task.activeWorkflowId) ??
    mainWorkflow
  const status = task.lastRunStatus ?? 'idle'
  const partition = partitionNameOf(task.partitionId, partitions)
  return {
    id: task.id,
    name: task.name,
    ...(task.title !== undefined ? { title: task.title } : {}),
    ...(task.description !== undefined
      ? { description: task.description }
      : {}),
    partitionId: partition.id,
    partitionName: partition.name,
    workflows: task.workflows,
    workflowCount: task.workflows.length,
    ...(mainWorkflow !== undefined
      ? {
          mainWorkflow: {
            id: mainWorkflow.id,
            name: mainWorkflow.name,
            revision: mainWorkflow.revision,
          },
        }
      : {}),
    ...(activeWorkflow !== undefined
      ? {
          activeWorkflow: {
            id: activeWorkflow.id,
            name: activeWorkflow.name,
            revision: activeWorkflow.revision,
          },
        }
      : {}),
    outputParams: (task.outputParams ?? []).map((param) => param.name),
    status,
    runId: task.lastRunId ?? null,
    lastRunAt: task.lastRunAt ?? null,
    runRevision: task.runRevision ?? null,
    lastNode: lastNodeSummary(task.lastNode),
    canRun: status !== 'running' && status !== 'paused',
    canStop: status === 'running' || status === 'paused',
    canContinue: status === 'paused',
  }
}

async function resolveTask(
  service: WorkflowService,
  reference: string,
): Promise<TaskView> {
  const needle = reference.trim()
  if (needle.length === 0) {
    throw new Error('task reference must not be empty')
  }
  const tasks = await service.listTasks()
  const byId = tasks.find((task) => task.id === needle)
  if (byId !== undefined) return byId
  const byName = tasks.filter((task) => task.name === needle)
  if (byName.length === 1) return byName[0]!
  if (byName.length > 1) {
    throw new Error(
      `multiple tasks are named "${needle}"; use a task id: ` +
        byName.map((task) => task.id).join(', '),
    )
  }
  const byTitle = tasks.filter((task) => task.title === needle)
  if (byTitle.length === 1) return byTitle[0]!
  if (byTitle.length > 1) {
    throw new Error(
      `multiple tasks have title "${needle}"; use a task id: ` +
        byTitle.map((task) => task.id).join(', '),
    )
  }
  throw new Error(`task "${needle}" does not exist`)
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
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  return service.getRun(runId)
}

async function waitForRunSettled(
  service: WorkflowService,
  runId: string,
  timeoutMs: number,
): Promise<RunRecord> {
  const deadline = Date.now() + timeoutMs
  let run = await service.getRun(runId)
  while (run.status === 'running' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    run = await service.getRun(runId)
  }
  return run
}

function sortActiveRuns(runs: readonly RunRecord[]): RunRecord[] {
  return [...runs].sort((left, right) => {
    const leftRoot = left.parentRunId == null ? 0 : 1
    const rightRoot = right.parentRunId == null ? 0 : 1
    if (leftRoot !== rightRoot) return leftRoot - rightRoot
    return right.startedAt.localeCompare(left.startedAt)
  })
}

/** Register task-operation tools on one MCP server. */
export function registerTaskTools(
  server: McpServer,
  service: WorkflowService,
): void {
  server.registerTool(
    'task_list',
    {
      title: 'List DataMarten tasks',
      description:
        'List task summaries. Supports optional text query and partition filtering.',
      inputSchema: z.object({
        query: z.string().optional(),
        partition: z.string().optional(),
      }),
    },
    async (args) => {
      const partitions = await service.listPartitions()
      const tasks = await service.listTasks()
      const query = args.query?.trim().toLowerCase()
      const partitionNeedle = args.partition?.trim().toLowerCase()
      const filtered = tasks.filter((task) => {
        if (query !== undefined && query.length > 0) {
          const haystack = [
            task.id,
            task.name,
            task.title ?? '',
            task.description ?? '',
          ]
            .join('\n')
            .toLowerCase()
          if (!haystack.includes(query)) return false
        }
        if (
          partitionNeedle !== undefined &&
          partitionNeedle.length > 0
        ) {
          const partition = partitionNameOf(task.partitionId, partitions)
          if (
            partition.id.toLowerCase() !== partitionNeedle &&
            partition.name.toLowerCase() !== partitionNeedle
          ) {
            return false
          }
        }
        return true
      })
      return ok({
        tasks: filtered.map((task) => compactTask(task, partitions)),
      })
    },
  )

  server.registerTool(
    'task_status',
    {
      title: 'Get DataMarten task status',
      description:
        'Inspect one task by id, name, or title, including run state, last node path/error, and resumable action flags.',
      inputSchema: z.object({ task: z.string() }),
    },
    async (args: TaskToolInput) => {
      const task = await resolveTask(service, args.task)
      const partitions = await service.listPartitions()
      const runState = await service
        .getTaskRunState(task.id)
        .catch(() => undefined)
      let run: RunRecord | undefined
      if (task.lastRunId != null) {
        run = await service.getRun(task.lastRunId).catch(() => undefined)
      }
      return ok({
        task: compactTask(task, partitions),
        ...(run !== undefined
          ? {
              run: {
                runId: run.runId,
                workflowId: run.workflowId,
                status: run.status,
                startedAt: run.startedAt,
                ...(run.finishedAt !== undefined
                  ? { finishedAt: run.finishedAt }
                  : {}),
                ...(run.error !== undefined ? { error: run.error } : {}),
                ...(run.pausedNodeId !== undefined
                  ? { pausedNodeId: run.pausedNodeId }
                  : {}),
                ...(run.failedNodeId !== undefined
                  ? { failedNodeId: run.failedNodeId }
                  : {}),
                ...(run.parentRunId !== undefined
                  ? { parentRunId: run.parentRunId }
                  : {}),
                ...(run.rootRunId !== undefined
                  ? { rootRunId: run.rootRunId }
                  : {}),
              },
            }
          : {}),
        ...(runState?.execution !== undefined
          ? { activeExecution: runState.execution }
          : {}),
      })
    },
  )

  server.registerTool(
    'task_run',
    {
      title: 'Run a DataMarten task',
      description:
        'Start the task main (first) workflow from scratch with optional run-scoped params. Params do not modify saved task input parameters.',
      inputSchema: z.object({
        task: z.string(),
        params: z.record(z.string(), z.unknown()).optional(),
        wait: z.boolean().optional(),
        waitMs: z.number().int().positive().optional(),
      }),
    },
    async (args) => {
      const task = await resolveTask(service, args.task)
      const mainWorkflow = task.workflows[0]
      if (mainWorkflow === undefined) {
        throw new Error(`task "${task.name}" has no workflow`)
      }
      let run = await service.startRun(task.id, mainWorkflow.id, {
        trigger: 'mcp',
        ...(args.params !== undefined ? { variables: args.params } : {}),
      })
      if (args.wait === true) {
        run = await waitForRun(
          service,
          run.runId,
          Math.min(args.waitMs ?? 30_000, 120_000),
        )
      }
      return ok({
        taskId: task.id,
        taskName: task.name,
        runId: run.runId,
        run,
      })
    },
  )

  server.registerTool(
    'task_stop',
    {
      title: 'Stop a DataMarten task',
      description:
        'Stop the task active or paused execution. Returns stopped=false when the task is idle.',
      inputSchema: z.object({ task: z.string() }),
    },
    async (args: TaskToolInput) => {
      const task = await resolveTask(service, args.task)
      const runs = await service.listRuns({ taskId: task.id })
      const active = sortActiveRuns(
        runs.filter(
          (run) => run.status === 'running' || run.status === 'paused',
        ),
      )
      if (active.length === 0) {
        return ok({
          stopped: false,
          status: task.lastRunStatus ?? null,
          runId: task.lastRunId ?? null,
          message: 'task has no active or paused execution',
        })
      }
      const cancelledRunIds: string[] = []
      const errors: string[] = []
      for (const run of active) {
        try {
          const cancelled = await service.cancelRun(run.runId)
          if (cancelled) cancelledRunIds.push(run.runId)
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error))
        }
      }
      if (cancelledRunIds.length === 0 && errors.length > 0) {
        throw new Error(errors.join('; '))
      }
      const rootRun =
        active.find((run) => run.parentRunId == null) ?? active[0]!
      let finalRun = await service.getRun(rootRun.runId).catch(() => rootRun)
      if (finalRun.status === 'running') {
        finalRun = await waitForRunSettled(service, rootRun.runId, 3000)
      }
      const refreshed = await service.getTask(task.id).catch(() => task)
      return ok({
        stopped: cancelledRunIds.length > 0,
        cancelledRunIds,
        ...(errors.length > 0 ? { errors } : {}),
        status: finalRun.status,
        runId: finalRun.runId,
        lastNode: lastNodeSummary(refreshed.lastNode),
      })
    },
  )

  server.registerTool(
    'task_continue',
    {
      title: 'Continue a paused DataMarten task',
      description:
        'Resume a paused task. Uses the failed node resumeAction by default; optional action overrides it.',
      inputSchema: z.object({
        task: z.string(),
        action: z.enum(['rerunCurrent', 'runNext', 'jumpToNode']).optional(),
      }),
    },
    async (args) => {
      const task = await resolveTask(service, args.task)
      const runs = await service.listRuns({ taskId: task.id })
      if (task.lastRunStatus === 'running') {
        const running =
          runs.find(
            (run) => run.runId === task.lastRunId && run.status === 'running',
          ) ??
          sortActiveRuns(
            runs.filter(
              (run) => run.status === 'running' && run.parentRunId == null,
            ),
          )[0]
        return ok({
          continued: false,
          alreadyRunning: true,
          status: 'running',
          runId: running?.runId ?? task.lastRunId ?? null,
        })
      }
      let pausedRun: RunRecord | undefined
      if (task.lastRunId != null) {
        const last = runs.find((run) => run.runId === task.lastRunId)
        if (last?.status === 'paused') pausedRun = last
      }
      if (pausedRun === undefined) {
        pausedRun = sortActiveRuns(
          runs.filter(
            (run) => run.status === 'paused' && run.parentRunId == null,
          ),
        )[0]
      }
      if (pausedRun === undefined) {
        throw new Error(
          `task "${task.name}" is not paused (status: ${task.lastRunStatus ?? 'idle'})`,
        )
      }
      const run = await service.resumeRun(pausedRun.runId, args.action)
      return ok({
        continued: true,
        runId: pausedRun.runId,
        status: run.status,
        run,
      })
    },
  )

  server.registerTool(
    'task_pause',
    {
      title: 'Pause a DataMarten task',
      description:
        'Request pause at the next node boundary for a running task. Idempotent when already paused.',
      inputSchema: z.object({ task: z.string() }),
    },
    async (args: TaskToolInput) => {
      const task = await resolveTask(service, args.task)
      const runs = await service.listRuns({ taskId: task.id })
      if (task.lastRunStatus === 'paused') {
        return ok({
          paused: true,
          alreadyPaused: true,
          pauseRequested: true,
          status: 'paused',
          runId: task.lastRunId ?? null,
        })
      }
      const running =
        runs.find(
          (run) =>
            run.runId === task.lastRunId && run.status === 'running',
        ) ??
        sortActiveRuns(
          runs.filter(
            (run) => run.status === 'running' && run.parentRunId == null,
          ),
        )[0]
      if (running === undefined) {
        return ok({
          paused: false,
          pauseRequested: false,
          status: task.lastRunStatus ?? null,
          runId: task.lastRunId ?? null,
          message: 'task is not running',
        })
      }
      const accepted = await service.pauseRun(running.runId)
      let finalRun = await service.getRun(running.runId).catch(() => running)
      if (accepted && finalRun.status === 'running') {
        finalRun = await waitForRunSettled(service, running.runId, 3000)
      }
      return ok({
        paused: finalRun.status === 'paused',
        pauseRequested: accepted,
        status: finalRun.status,
        runId: running.runId,
      })
    },
  )

  server.registerTool(
    'task_result',
    {
      title: 'Get DataMarten task result',
      description:
        'Return the task output parameter result from the latest run. Does not include data table details.',
      inputSchema: z.object({ task: z.string() }),
    },
    async (args: TaskToolInput) => {
      const task = await resolveTask(service, args.task)
      return ok(await service.getTaskOutput(task.id))
    },
  )

  server.registerTool(
    'partition_list',
    {
      title: 'List DataMarten partitions',
      description: 'List task partitions with task counts.',
      inputSchema: z.object({}),
    },
    async () => {
      const partitions = await service.listPartitions()
      const tasks = await service.listTasks()
      const counts = new Map<string, number>()
      for (const task of tasks) {
        const id = task.partitionId ?? 'default'
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
      return ok({
        partitions: partitions.map((partition) => ({
          ...partition,
          taskCount: counts.get(partition.id) ?? 0,
        })),
      })
    },
  )
}
