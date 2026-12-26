#!/usr/bin/env node
/**
 * DataMarten standalone CLI.
 *
 * Runs against the same file-backed kernel as the HTTP server. Commands that
 * execute (run) do not need a running server; they open the data directory
 * directly.
 */

import { parseArgs } from 'node:util'
import {
  DATAMARTEN_VERSION,
  type NodeResumeAction,
  type RunRecord,
  type WorkflowReadModel,
} from '@datamarten/core'
import {
  WorkflowService,
  type TaskView,
  type WorkflowSummary,
} from '@datamarten/service'
import { createRuntime } from './runtime.ts'
import { startRuntimeServer } from './server.ts'
import { startStandaloneShell } from './shell.ts'

export interface CliIo {
  out(line: string): void
  err(line: string): void
}

const defaultIo: CliIo = {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
}

class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
  ) {
    super(message)
    this.name = 'CliError'
  }
}

const RESUME_ACTIONS = new Set<NodeResumeAction>([
  'rerunCurrent',
  'runNext',
  'jumpToNode',
])

/** Execute one CLI invocation. Returns the process exit code. */
export async function runCli(
  argv: readonly string[],
  io: CliIo = defaultIo,
): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        'root-dir': { type: 'string' },
        'data-dir': { type: 'string' },
        json: { type: 'boolean', short: 'j' },
        resume: { type: 'string' },
        port: { type: 'string' },
        'web-port': { type: 'string' },
        'web-root': { type: 'string' },
        'no-open': { type: 'boolean' },
        token: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error))
    io.err('Run "datamarten help" for usage.')
    return 1
  }

  const values = parsed.values
  const positionals = parsed.positionals
  if (values.help === true || positionals[0] === 'help') {
    io.out(HELP)
    return 0
  }

  const pathOptions = {
    ...(values['root-dir'] !== undefined
      ? { rootDir: values['root-dir'] }
      : {}),
    ...(values['data-dir'] !== undefined
      ? { dataDir: values['data-dir'] }
      : process.env.DATAMARTEN_DATA_DIR !== undefined &&
          process.env.DATAMARTEN_DATA_DIR.trim().length > 0
        ? { dataDir: process.env.DATAMARTEN_DATA_DIR }
        : {}),
  }
  const json = values.json === true

  try {
    const command = positionals[0] ?? 'serve'
    if (command === 'serve') {
      const port = parsePort(values.port)
      await serve(
        {
          ...pathOptions,
          ...(port !== undefined ? { port } : {}),
          ...(values.token !== undefined ? { token: values.token } : {}),
        },
        io,
      )
      return 0
    }

    if (command === 'shell') {
      const port = parsePort(values.port)
      const webPort = parsePort(values['web-port'])
      const shell = await startStandaloneShell({
        ...pathOptions,
        ...(port !== undefined ? { port } : {}),
        ...(webPort !== undefined ? { webPort } : {}),
        ...(values['web-root'] !== undefined
          ? { webRoot: values['web-root'] }
          : {}),
        ...(values.token !== undefined ? { token: values.token } : {}),
        open: values['no-open'] !== true,
      })
      io.out('DataMarten standalone shell')
      io.out(`Editor: ${shell.editorUrl}`)
      io.out(`API:    ${shell.runtime.server.url}`)
      io.out(`Data:   ${shell.runtime.runtime.dataDir}`)
      io.out('Press Ctrl+C to stop.')
      return 0
    }

    if (command === 'doctor') {
      const runtime = await createRuntime(pathOptions)
      const tasks = await runtime.workflowService.listTasks()
      const runs = await runtime.workflowService.listRuns()
      const report = {
        version: DATAMARTEN_VERSION,
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        rootDir: runtime.rootDir,
        dataDir: runtime.dataDir,
        componentsDir: runtime.componentsDir,
        pwProfilesDir: runtime.pwProfilesDir,
        tasks: tasks.length,
        workflows: tasks.reduce(
          (total, task) => total + task.workflows.length,
          0,
        ),
        runs: runs.length,
        capabilities: runtime.workflowService.listCapabilities().length,
      }
      if (json) {
        io.out(JSON.stringify({ ok: true, diagnostics: report }, null, 2))
      } else {
        io.out('DataMarten diagnostics')
        io.out(`Version:      ${report.version}`)
        io.out(`Node:         ${report.node} (${report.platform}/${report.arch})`)
        io.out(`Root:         ${report.rootDir}`)
        io.out(`Data:         ${report.dataDir}`)
        io.out(`Components:   ${report.componentsDir}`)
        io.out(`Profiles:     ${report.pwProfilesDir}`)
        io.out(`Tasks:        ${report.tasks}`)
        io.out(`Workflows:    ${report.workflows}`)
        io.out(`Runs:         ${report.runs}`)
        io.out(`Capabilities: ${report.capabilities}`)
      }
      return 0
    }

    if (command === 'task' && positionals[1] === 'list') {
      const runtime = await createRuntime(pathOptions)
      const tasks = await runtime.workflowService.listTasks()
      if (json) io.out(JSON.stringify({ tasks }, null, 2))
      else printTasks(tasks, io)
      return 0
    }

    if (command === 'task' && positionals[1] === 'show') {
      const ref = positionals[2]
      if (ref == null) throw new CliError('task show requires a task id or name')
      const runtime = await createRuntime(pathOptions)
      const task = await resolveTask(runtime.workflowService, ref)
      if (json) io.out(JSON.stringify({ task }, null, 2))
      else printTask(task, io)
      return 0
    }

    if (command === 'run') {
      const ref = positionals[1]
      if (ref == null) throw new CliError('run requires a task id or name')
      const runtime = await createRuntime(pathOptions)
      const resumeAction = parseResumeAction(values.resume)
      return await runWorkflowCommand(
        runtime.workflowService,
        ref,
        positionals[2],
        resumeAction,
        json,
        io,
      )
    }

    if (command === 'runs') {
      const runtime = await createRuntime(pathOptions)
      const ref = positionals[1]
      const runs = await runtime.workflowService.listRuns(
        ref != null
          ? { taskId: (await resolveTask(runtime.workflowService, ref)).id }
          : {},
      )
      if (json) io.out(JSON.stringify({ runs }, null, 2))
      else printRuns(runs, io)
      return 0
    }

    if (command === 'catalog') {
      const runtime = await createRuntime(pathOptions)
      const capabilities = runtime.workflowService.listCapabilities()
      if (json) io.out(JSON.stringify({ capabilities }, null, 2))
      else printCapabilities(capabilities, io)
      return 0
    }

    throw new CliError(`unknown command "${positionals.join(' ')}"`)
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error))
    return error instanceof CliError ? error.exitCode : 1
  }
}

async function serve(
  options: { rootDir?: string; dataDir?: string; port?: number; token?: string },
  io: CliIo,
): Promise<void> {
  const { runtime, server } = await startRuntimeServer({
    ...options,
    seed: true,
  })
  io.out('DataMarten Runtime (standalone)')
  io.out(`URL:   ${server.url}`)
  io.out(`Token: ${server.token}`)
  io.out(`Root:  ${runtime.rootDir}`)
  io.out(`Data:  ${runtime.dataDir}`)
  if (runtime.seeded != null) {
    io.out(`Seeded: ${runtime.seeded.name} (${runtime.seeded.id})`)
  }
  io.out('Press Ctrl+C to stop.')

  let closing = false
  const shutdown = async (): Promise<void> => {
    if (closing) return
    closing = true
    await server.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

async function runWorkflowCommand(
  service: WorkflowService,
  taskRef: string,
  workflowRef: string | undefined,
  resumeAction: NodeResumeAction | undefined,
  json: boolean,
  io: CliIo,
): Promise<number> {
  const task = await resolveTask(service, taskRef)
  const workflow = resolveWorkflow(task, workflowRef)
  const started = await service.startRun(task.id, workflow.id)
  let run = started
  let resumed = false

  while (run.status === 'running') {
    await delay(200)
    run = await service.getRun(run.runId)
  }

  if (run.status === 'paused' && resumeAction != null && !resumed) {
    resumed = true
    run = await service.resumeRun(run.runId, resumeAction)
    while (run.status === 'running') {
      await delay(200)
      run = await service.getRun(run.runId)
    }
  }

  if (json) {
    io.out(JSON.stringify({ run }, null, 2))
  } else {
    const workflowView = await service.getWorkflow(task.id, workflow.id)
    printRun(run, workflowView, io)
  }

  if (run.status === 'completed') return 0
  if (run.status === 'paused') return 2
  return 1
}

async function resolveTask(
  service: WorkflowService,
  ref: string,
): Promise<TaskView> {
  const tasks = await service.listTasks()
  const matches = tasks.filter((task) => task.id === ref || task.name === ref)
  if (matches.length === 0) throw new CliError(`task "${ref}" not found`)
  if (matches.length > 1) {
    throw new CliError(
      `task name "${ref}" is ambiguous: ${matches
        .map((task) => task.id)
        .join(', ')}`,
    )
  }
  return matches[0]!
}

function resolveWorkflow(
  task: TaskView,
  ref: string | undefined,
): WorkflowSummary {
  if (ref == null) {
    const active = task.workflows.find(
      (workflow) => workflow.id === task.activeWorkflowId,
    )
    const fallback = active ?? task.workflows[0]
    if (fallback == null) throw new CliError(`task "${task.name}" has no workflows`)
    return fallback
  }
  const matches = task.workflows.filter(
    (workflow) => workflow.id === ref || workflow.name === ref,
  )
  if (matches.length === 0) {
    throw new CliError(`workflow "${ref}" not found in task "${task.name}"`)
  }
  if (matches.length > 1) {
    throw new CliError(
      `workflow name "${ref}" is ambiguous: ${matches
        .map((workflow) => workflow.id)
        .join(', ')}`,
    )
  }
  return matches[0]!
}

function parseResumeAction(value: string | undefined): NodeResumeAction | undefined {
  if (value === undefined) return undefined
  if (!RESUME_ACTIONS.has(value as NodeResumeAction)) {
    throw new CliError(
      `--resume must be one of ${[...RESUME_ACTIONS].join(', ')}`,
    )
  }
  return value as NodeResumeAction
}

function parsePort(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const port = Number(value)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CliError('--port must be an integer between 0 and 65535')
  }
  return port
}

function printTasks(tasks: readonly TaskView[], io: CliIo): void {
  if (tasks.length === 0) {
    io.out('No tasks.')
    return
  }
  for (const task of tasks) {
    const workflow =
      task.workflows.find((item) => item.id === task.activeWorkflowId) ??
      task.workflows[0]
    io.out(
      `${task.id}  ${task.name}  workflows=${task.workflows.length}  ` +
        `active=${workflow?.name ?? '-'}  revision=${workflow?.revision ?? '-'}`,
    )
  }
}

function printTask(task: TaskView, io: CliIo): void {
  io.out(`Task: ${task.name} (${task.id})`)
  if (task.description != null) io.out(`Description: ${task.description}`)
  for (const workflow of task.workflows) {
    const marker = workflow.id === task.activeWorkflowId ? '*' : ' '
    io.out(
      `${marker} ${workflow.id}  ${workflow.name}  revision=${workflow.revision}`,
    )
  }
}

function printRuns(runs: readonly RunRecord[], io: CliIo): void {
  if (runs.length === 0) {
    io.out('No runs.')
    return
  }
  for (const run of runs) {
    io.out(
      `${run.runId}  ${run.status}  ${run.startedAt}` +
        (run.error != null ? `  ${run.error}` : ''),
    )
  }
}

type CapabilityItem = ReturnType<WorkflowService['listCapabilities']>[number]

function printCapabilities(
  capabilities: readonly CapabilityItem[],
  io: CliIo,
): void {
  for (const capability of capabilities) {
    io.out(
      `${capability.typeKey}  ${capability.title}` +
        (capability.tags.length > 0
          ? `  [${capability.tags.join(', ')}]`
          : ''),
    )
  }
}

function printRun(
  run: RunRecord,
  workflow: WorkflowReadModel,
  io: CliIo,
): void {
  const titles = new Map(
    workflow.nodes.map((node) => [
      node.id,
      node.title.length > 0 ? node.title : node.typeKey,
    ]),
  )
  io.out(`Run ${run.runId}  ${run.status}`)
  for (const state of Object.values(run.nodeStates)) {
    const title = titles.get(state.nodeId) ?? state.nodeId
    io.out(`  ${state.status.padEnd(9)} ${title}`)
    if (state.error != null) io.out(`    error: ${state.error}`)
    if (state.output !== undefined) {
      const output = formatInline(state.output)
      if (output.length > 0) io.out(`    output: ${output}`)
    }
  }
  if (run.error != null) io.out(`Error: ${run.error}`)
  if (run.status === 'paused') {
    io.out('Run is paused. Resume it from the editor or HTTP API.')
  }
}

function formatInline(value: unknown): string {
  let text: string
  try {
    const encoded = JSON.stringify(value)
    text = encoded === undefined ? String(value) : encoded
  } catch {
    text = String(value)
  }
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const HELP = `DataMarten standalone CLI

Usage:
  datamarten [serve] [--port <n>] [--token <token>] [--root-dir <dir>] [--data-dir <dir>]
  datamarten shell [--web-root <dir>] [--web-port <n>] [--no-open]
  datamarten task list [--json]
  datamarten task show <task> [--json]
  datamarten run <task> [workflow] [--resume <action>] [--json]
  datamarten runs [task] [--json]
  datamarten catalog [--json]
  datamarten doctor [--json]

Options:
  --root-dir <dir>   DataMarten root (default: ~/.datamarten)
  --data-dir <dir>   Task data directory (default: <root>/tasks)
  --json, -j         Machine-readable output
  --resume <action>  On pause: rerunCurrent | runNext | jumpToNode
  --port <n>         API port (default: ephemeral)
  --web-port <n>     Editor static port (default: ephemeral)
  --web-root <dir>   Flutter Web build directory (default: flutter/build/web)
  --no-open          Do not open the default browser (shell command)
  --token <token>    Fixed bearer token (default: generated)
  --help, -h         Show this help

Environment:
  DATAMARTEN_ROOT, DATAMARTEN_DATA_DIR, DATAMARTEN_PORT, DATAMARTEN_TOKEN
`

const isEntryPoint =
  process.argv[1] != null &&
  (process.argv[1].endsWith('cli.ts') || process.argv[1].endsWith('cli.js'))

if (isEntryPoint) {
  void runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code
  })
}
