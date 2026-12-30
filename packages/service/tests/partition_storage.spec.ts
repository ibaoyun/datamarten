import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CapabilityRegistry,
  type NodeType,
  type RunRecord,
} from '@datamarten/core'
import {
  FilePartitionStore,
  FilePartitionedRunRecordStore,
  FilePartitionedTaskRunStateStore,
  FileTaskDocumentStore,
} from '@datamarten/storage'
import { WorkflowService } from '../src/index.ts'

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

const okType: NodeType = {
  typeKey: 'test.ok',
  title: 'OK',
  description: 'OK',
  version: 1,
  input: { fields: [] },
  output: { fields: [{ name: 'value', valueType: 'string' }] },
  properties: { fields: [] },
}

async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isFile() === true
}

async function waitCompleted(
  service: WorkflowService,
  runId: string,
): Promise<RunRecord> {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const run = await service.getRun(runId)
    if (run.status === 'completed' || run.status === 'failed') return run
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`run ${runId} did not settle`)
}

async function setup() {
  const dataDir = await mkdtemp(join(tmpdir(), 'datamarten-partition-'))
  dirs.push(dataDir)
  const capabilities = new CapabilityRegistry()
  capabilities.register(okType)
  const service = new WorkflowService({
    store: new FileTaskDocumentStore(dataDir),
    capabilities,
    runs: new FilePartitionedRunRecordStore(dataDir),
    taskRunStates: new FilePartitionedTaskRunStateStore(dataDir),
    partitions: new FilePartitionStore(join(dataDir, 'partitions.json')),
    dataDir,
    executors: () => ({
      async execute() {
        return { value: 'ok' }
      },
    }),
  })
  return { dataDir, service }
}

describe('WorkflowService partition storage', () => {
  it('creates partition directories and moves task files on move, rename, delete', async () => {
    const { dataDir, service } = await setup()
    const partition = await service.createPartition({ name: '招标公告' })
    const partitionDir = join(dataDir, '招标公告')
    expect((await stat(partitionDir)).isDirectory()).toBe(true)

    const task = await service.createTask({
      id: 'task-p',
      name: 'p',
      partitionId: partition.id,
    })
    const workflowId = task.activeWorkflowId!
    const defaultTask = await service.createTask({
      id: 'task-d',
      name: 'd',
    })
    expect(await exists(join(dataDir, 'task-d.json'))).toBe(true)
    expect(await exists(join(partitionDir, 'task-p.json'))).toBe(true)
    expect(await exists(join(dataDir, 'task-p.json'))).toBe(false)

    const node = service.createNode('test.ok')
    await service.applyWorkflow('task-p', workflowId, 0, [
      { op: 'add_node', node },
    ])
    await service.startRun('task-p', workflowId, { runId: 'run-p' })
    const run = await waitCompleted(service, 'run-p')
    expect(run.status).toBe('completed')
    expect(await exists(join(partitionDir, 'runs', 'run-p.json'))).toBe(true)
    expect(
      await exists(join(partitionDir, 'task-run-states', 'task-p.json')),
    ).toBe(true)

    const movedToDefault = await service.moveTask('task-p')
    expect(movedToDefault.partitionId).toBeUndefined()
    expect(await exists(join(dataDir, 'task-p.json'))).toBe(true)
    expect(await exists(join(dataDir, 'runs', 'run-p.json'))).toBe(true)
    expect(
      await exists(join(dataDir, 'task-run-states', 'task-p.json')),
    ).toBe(true)
    expect(await exists(join(partitionDir, 'task-p.json'))).toBe(false)

    await service.moveTask('task-p', partition.id)
    expect(await exists(join(partitionDir, 'task-p.json'))).toBe(true)
    const renamed = await service.updatePartition(partition.id, {
      name: '新分区',
    })
    expect(renamed.name).toBe('新分区')
    expect(await exists(join(dataDir, '新分区', 'task-p.json'))).toBe(true)
    expect(await exists(join(dataDir, '新分区', 'runs', 'run-p.json'))).toBe(
      true,
    )
    expect(await exists(join(partitionDir, 'task-p.json'))).toBe(false)

    const tasks = await service.listTasks()
    expect(tasks.map((item) => item.id).sort()).toEqual([
      'task-d',
      'task-p',
    ])
    expect(await service.getTask('task-p')).toMatchObject({
      partitionId: partition.id,
    })

    expect(await service.deletePartition(partition.id)).toBe(true)
    expect(await exists(join(dataDir, 'task-p.json'))).toBe(true)
    expect(await exists(join(dataDir, 'runs', 'run-p.json'))).toBe(true)
    expect((await stat(join(dataDir, '新分区')).catch(() => undefined))).toBe(
      undefined,
    )
    expect(
      (await service.getTask('task-p')).partitionId,
    ).toBeUndefined()
    expect(await service.getTask(defaultTask.id)).toMatchObject({
      id: 'task-d',
    })
  })

  it('rejects invalid and reserved partition names', async () => {
    const { service } = await setup()
    await expect(service.createPartition({ name: 'runs' })).rejects.toMatchObject({
      code: 'invalid-partition',
    })
    await expect(service.createPartition({ name: 'a/b' })).rejects.toMatchObject({
      code: 'invalid-partition',
    })
  })
})
