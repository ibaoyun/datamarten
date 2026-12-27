import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FilePartitionStore,
  FilePartitionedRunRecordStore,
  FilePartitionedTaskRunStateStore,
  FileTaskDocumentStore,
  deleteTaskScopedFiles,
  migrateTasksToPartitions,
  moveTaskScopedFiles,
  validatePartitionStorageName,
} from '../src/index.ts'

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'datamarten-partition-storage-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

function taskDoc(id: string, partitionId?: string): string {
  return JSON.stringify({
    kind: 'task-document',
    formatVersion: 1,
    payload: {
      id,
      name: id,
      schemaVersion: 2,
      workflows: [],
      ...(partitionId !== undefined ? { partitionId } : {}),
    },
    workflowRevisions: {},
  })
}

async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isFile() === true
}

describe('partition-aware file storage', () => {
  it('validates safe partition directory names', () => {
    expect(() => validatePartitionStorageName('招标公告')).not.toThrow()
    expect(() => validatePartitionStorageName('Project A')).not.toThrow()
    expect(() => validatePartitionStorageName('')).toThrow()
    expect(() => validatePartitionStorageName('a/b')).toThrow()
    expect(() => validatePartitionStorageName('a:b')).toThrow()
    expect(() => validatePartitionStorageName('runs')).toThrow()
    expect(() => validatePartitionStorageName('.runtime')).toThrow()
    expect(() => validatePartitionStorageName('CON')).toThrow()
    expect(() => validatePartitionStorageName('bad ')).toThrow()
  })

  it('stores task documents in their partition directory and moves them', async () => {
    const dataDir = await tempDir()
    await new FilePartitionStore(join(dataDir, 'partitions.json')).write([
      { id: 'p1', name: '招标公告' },
    ])
    const store = new FileTaskDocumentStore(dataDir)

    await store.write('task-default', taskDoc('task-default'))
    expect(await exists(join(dataDir, 'task-default.json'))).toBe(true)

    await store.write('task-p', taskDoc('task-p', 'p1'))
    expect(
      await exists(join(dataDir, '招标公告', 'task-p.json')),
    ).toBe(true)
    expect(await store.list()).toEqual(['task-default', 'task-p'])
    expect(await store.read('task-p')).toContain('"partitionId":"p1"')

    await store.write('task-p', taskDoc('task-p'))
    expect(await exists(join(dataDir, 'task-p.json'))).toBe(true)
    expect(
      await exists(join(dataDir, '招标公告', 'task-p.json')),
    ).toBe(false)
    expect(await store.list()).toEqual(['task-default', 'task-p'])
  })

  it('moves tables, run state and runs with task scoped moves', async () => {
    const dataDir = await tempDir()
    const source = join(dataDir, '分区A')
    const target = join(dataDir, '分区B')
    await mkdir(join(source, 'runs'), { recursive: true })
    await mkdir(join(source, 'task-run-states'), { recursive: true })
    await writeFile(join(source, 'task-1.db'), 'db')
    await writeFile(join(source, 'task-1.db-wal'), 'wal')
    await writeFile(join(source, 'task-run-states', 'task-1.json'), '{}')
    await writeFile(
      join(source, 'runs', 'run-1.json'),
      JSON.stringify({ taskId: 'task-1' }),
    )
    await writeFile(
      join(source, 'runs', 'run-2.json'),
      JSON.stringify({ taskId: 'task-2' }),
    )

    const moved = await moveTaskScopedFiles('task-1', source, target)
    expect(moved).toEqual({ movedFiles: 3, movedRuns: 1 })
    expect(await exists(join(target, 'task-1.db'))).toBe(true)
    expect(await exists(join(target, 'task-1.db-wal'))).toBe(true)
    expect(
      await exists(join(target, 'task-run-states', 'task-1.json')),
    ).toBe(true)
    expect(await exists(join(target, 'runs', 'run-1.json'))).toBe(true)
    expect(await exists(join(source, 'runs', 'run-2.json'))).toBe(true)
  })

  it('deletes task-scoped files and runs for one task only', async () => {
    const dataDir = await tempDir()
    const taskDir = join(dataDir, '分区A')
    await mkdir(join(taskDir, 'runs'), { recursive: true })
    await mkdir(join(taskDir, 'task-run-states'), { recursive: true })
    await writeFile(join(taskDir, 'task-1.db'), 'db')
    await writeFile(join(taskDir, 'task-1.db-wal'), 'wal')
    await writeFile(join(taskDir, 'task-1.db-shm'), 'shm')
    await writeFile(join(taskDir, 'task-1.memories.json'), '{}')
    await writeFile(join(taskDir, 'task-2.db'), 'other-db')
    await writeFile(
      join(taskDir, 'task-run-states', 'task-1.json'),
      '{}',
    )
    await writeFile(
      join(taskDir, 'runs', 'run-1.json'),
      JSON.stringify({ taskId: 'task-1' }),
    )
    await writeFile(
      join(taskDir, 'runs', 'run-2.json'),
      JSON.stringify({ taskId: 'task-2' }),
    )

    const deleted = await deleteTaskScopedFiles('task-1', taskDir)
    expect(deleted).toEqual({ deletedFiles: 5, deletedRuns: 1 })
    expect(await exists(join(taskDir, 'task-1.db'))).toBe(false)
    expect(await exists(join(taskDir, 'task-1.db-wal'))).toBe(false)
    expect(await exists(join(taskDir, 'task-1.db-shm'))).toBe(false)
    expect(await exists(join(taskDir, 'task-1.memories.json'))).toBe(false)
    expect(
      await exists(join(taskDir, 'task-run-states', 'task-1.json')),
    ).toBe(false)
    expect(await exists(join(taskDir, 'runs', 'run-1.json'))).toBe(false)
    expect(await exists(join(taskDir, 'task-2.db'))).toBe(true)
    expect(await exists(join(taskDir, 'runs', 'run-2.json'))).toBe(true)
  })

  it('routes run records and run states into the task partition', async () => {
    const dataDir = await tempDir()
    await new FilePartitionStore(join(dataDir, 'partitions.json')).write([
      { id: 'p1', name: '招标公告' },
    ])
    const docs = new FileTaskDocumentStore(dataDir)
    await docs.write('task-p', taskDoc('task-p', 'p1'))
    const runs = new FilePartitionedRunRecordStore(dataDir)
    const run = {
      runId: 'run-p',
      taskId: 'task-p',
      workflowId: 'wf',
      status: 'completed' as const,
      startedAt: '2026-01-01T00:00:00.000Z',
      nodeStates: {},
      variables: {},
    }
    await runs.write('run-p', run)
    expect(
      await exists(join(dataDir, '招标公告', 'runs', 'run-p.json')),
    ).toBe(true)
    expect(await runs.list()).toEqual(['run-p'])
    expect(await runs.read('run-p')).toMatchObject({ taskId: 'task-p' })

    const states = new FilePartitionedTaskRunStateStore(dataDir)
    await states.write('task-p', {
      taskId: 'task-p',
      revision: 1,
      status: 'completed',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(
      await exists(
        join(dataDir, '招标公告', 'task-run-states', 'task-p.json'),
      ),
    ).toBe(true)
    expect(await states.read('task-p')).toMatchObject({ taskId: 'task-p' })
  })

  it('migrates flat partition tasks into named directories', async () => {
    const dataDir = await tempDir()
    await new FilePartitionStore(join(dataDir, 'partitions.json')).write([
      { id: 'p1', name: '招标公告' },
    ])
    await writeFile(join(dataDir, 'task-p.json'), taskDoc('task-p', 'p1'))
    await writeFile(join(dataDir, 'task-d.json'), taskDoc('task-d'))
    await writeFile(join(dataDir, 'task-p.db'), 'db')
    await mkdir(join(dataDir, 'task-run-states'), { recursive: true })
    await writeFile(
      join(dataDir, 'task-run-states', 'task-p.json'),
      '{}',
    )
    await mkdir(join(dataDir, 'runs'), { recursive: true })
    await writeFile(
      join(dataDir, 'runs', 'run-p.json'),
      JSON.stringify({ taskId: 'task-p' }),
    )
    await writeFile(
      join(dataDir, 'runs', 'run-d.json'),
      JSON.stringify({ taskId: 'task-d' }),
    )

    const report = await migrateTasksToPartitions(dataDir)
    expect(report.movedTasks).toEqual([
      { taskId: 'task-p', partitionId: 'p1', directory: join(dataDir, '招标公告') },
    ])
    expect(report.movedRuns).toBe(1)
    expect(await exists(join(dataDir, 'task-p.json'))).toBe(false)
    expect(
      await exists(join(dataDir, '招标公告', 'task-p.json')),
    ).toBe(true)
    expect(await exists(join(dataDir, '招标公告', 'task-p.db'))).toBe(true)
    expect(
      await exists(join(dataDir, '招标公告', 'runs', 'run-p.json')),
    ).toBe(true)
    expect(await exists(join(dataDir, 'runs', 'run-d.json'))).toBe(true)
    expect(
      await readFile(join(dataDir, 'task-d.json'), 'utf8'),
    ).toContain('task-d')

    const again = await migrateTasksToPartitions(dataDir)
    expect(again.movedTasks).toEqual([])
  })
})
