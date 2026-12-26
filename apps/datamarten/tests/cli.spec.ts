import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RunRecord } from '@datamarten/core'
import type { TaskView } from '@datamarten/service'
import { runCli, type CliIo } from '../src/cli.ts'
import { createRuntime } from '../src/runtime.ts'

interface Harness {
  dataDir: string
  task: TaskView
  workflowId: string
}

const cleanups: string[] = []

afterEach(() => {
  for (const dir of cleanups.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function setup(script?: string): Promise<Harness> {
  const dataDir = mkdtempSync(join(tmpdir(), 'datamarten-cli-'))
  cleanups.push(dataDir)
  const runtime = await createRuntime({ dataDir })
  const service = runtime.workflowService
  const task = await service.createTask({ name: 'cli-task' })
  const workflowId = task.activeWorkflowId!
  const node = service.createNode('script.run')
  if (script !== undefined) {
    node.input.children.find((child) => child.name === 'script')!.value = script
  }
  await service.applyWorkflow(task.id, workflowId, 0, [
    { op: 'add_node', node },
  ])
  return { dataDir, task, workflowId }
}

function capture(): { io: CliIo; lines: string[]; errors: string[] } {
  const lines: string[] = []
  const errors: string[] = []
  return {
    lines,
    errors,
    io: {
      out: (line) => lines.push(line),
      err: (line) => errors.push(line),
    },
  }
}

describe('DataMarten standalone CLI', () => {
  it('lists tasks as JSON', async () => {
    const { dataDir, task } = await setup()
    const { io, lines } = capture()
    const code = await runCli(
      ['task', 'list', '--json', '--data-dir', dataDir],
      io,
    )
    expect(code).toBe(0)
    const body = JSON.parse(lines.join('\n'))
    expect(body.tasks.map((item: TaskView) => item.id)).toContain(task.id)
  })

  it('runs a workflow by task name', async () => {
    const { dataDir } = await setup(
      'console.log(JSON.stringify({ok:true,from:"cli"}))',
    )
    const { io, lines } = capture()
    const code = await runCli(
      ['run', 'cli-task', '--json', '--data-dir', dataDir],
      io,
    )
    expect(code).toBe(0)
    const body = JSON.parse(lines.join('\n'))
    const run = body.run as RunRecord
    expect(run.status).toBe('completed')
    const states = Object.values(run.nodeStates)
    expect(states[0]?.status).toBe('completed')
    expect((states[0]?.output as { stdout: string }).stdout).toContain(
      '"from":"cli"',
    )
  })

  it('returns 2 when a run pauses', async () => {
    const { dataDir } = await setup()
    const { io, lines } = capture()
    const code = await runCli(
      ['run', 'cli-task', '--json', '--data-dir', dataDir],
      io,
    )
    expect(code).toBe(2)
    const body = JSON.parse(lines.join('\n'))
    expect(body.run.status).toBe('paused')
    expect(body.run.failedNodeId).toBeTypeOf('string')
  })

  it('lists capabilities', async () => {
    const { dataDir } = await setup()
    const { io, lines } = capture()
    const code = await runCli(['catalog', '--json', '--data-dir', dataDir], io)
    expect(code).toBe(0)
    const body = JSON.parse(lines.join('\n'))
    expect(
      body.capabilities.map((item: { typeKey: string }) => item.typeKey),
    ).toContain('script.run')
  })

  it('prints diagnostics', async () => {
    const { dataDir } = await setup()
    const { io, lines } = capture()
    const code = await runCli(['doctor', '--json', '--data-dir', dataDir], io)
    expect(code).toBe(0)
    const body = JSON.parse(lines.join('\n'))
    expect(body.ok).toBe(true)
    expect(body.diagnostics.dataDir).toBe(dataDir)
    expect(body.diagnostics.capabilities).toBeGreaterThan(0)
  })

  it('rejects unknown commands', async () => {
    const { dataDir } = await setup()
    const { io, errors } = capture()
    const code = await runCli(['bogus', '--data-dir', dataDir], io)
    expect(code).toBe(1)
    expect(errors.join('\n')).toContain('unknown command')
  })
})
