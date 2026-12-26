import { mkdir, readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  runRecordSchema,
  taskRunStateSchema,
  type RunRecord,
  type RunRecordStore,
  type TaskRunState,
  type TaskRunStateStore,
} from '@datamarten/core'
import { FileStore } from './file_store.ts'
import {
  listPartitionRoots,
  resolveTaskDirectory,
  withPartitionLock,
} from './partition_storage.ts'

/** Reject recordings large enough to block the event loop on parse. */
const MAX_RUN_RECORD_BYTES = 64 * 1024 * 1024

function assertRunId(runId: string): void {
  if (!/^[A-Za-z0-9_-]+$/.test(runId)) {
    throw new Error(`invalid run id "${runId}"`)
  }
}

function assertTaskIdValue(taskId: string): void {
  if (!/^[A-Za-z0-9_-]+$/.test(taskId)) {
    throw new Error(`invalid task id "${taskId}"`)
  }
}

/**
 * Partition-aware run record store.
 *
 * Default partition run files live in `<dataDir>/runs/`; named partition run
 * files live in `<dataDir>/<partitionName>/runs/`.
 */
export class FilePartitionedRunRecordStore implements RunRecordStore {
  private readonly files = new FileStore()

  constructor(private readonly dataDir: string) {}

  async read(runId: string): Promise<RunRecord | undefined> {
    const path = await this.findRunPath(runId)
    if (path === undefined) return undefined
    const info = await stat(path).catch(() => undefined)
    if (info === undefined) return undefined
    if (info.size > MAX_RUN_RECORD_BYTES) {
      throw new Error(
        `run record "${runId}" exceeds ${MAX_RUN_RECORD_BYTES} bytes`,
      )
    }
    const text = await this.files.read(path)
    if (text === undefined) return undefined
    return runRecordSchema.parse(JSON.parse(text))
  }

  async write(runId: string, record: RunRecord): Promise<void> {
    assertRunId(runId)
    const taskDir = await resolveTaskDirectory(this.dataDir, record.taskId)
    const target = join(taskDir, 'runs', `${runId}.json`)
    const existing = await this.findRunPath(runId)
    await this.files.write(target, `${JSON.stringify(record, null, 2)}\n`)
    if (existing !== undefined && resolve(existing) !== resolve(target)) {
      await this.files.delete(existing)
    }
  }

  async delete(runId: string): Promise<boolean> {
    const path = await this.findRunPath(runId)
    if (path === undefined) return false
    return this.files.delete(path)
  }

  async list(): Promise<string[]> {
    const ids = new Set<string>()
    for (const root of await listPartitionRoots(this.dataDir)) {
      const runsDir = join(root, 'runs')
      const entries = await readdir(runsDir, { withFileTypes: true }).catch(
        () => [],
      )
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue
        ids.add(entry.name.slice(0, -'.json'.length))
      }
    }
    return [...ids].sort()
  }

  withRunLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    return withPartitionLock(
      join(this.dataDir, '.locks', 'runs'),
      key,
      'run lock',
      fn,
    )
  }

  private async findRunPath(runId: string): Promise<string | undefined> {
    assertRunId(runId)
    for (const root of await listPartitionRoots(this.dataDir)) {
      const candidate = join(root, 'runs', `${runId}.json`)
      const info = await stat(candidate).catch(() => undefined)
      if (info?.isFile() === true) return candidate
    }
    return undefined
  }
}

/**
 * Partition-aware task run state store.
 *
 * State files follow the task's partition directory under
 * `task-run-states/<taskId>.json`.
 */
export class FilePartitionedTaskRunStateStore implements TaskRunStateStore {
  private readonly files = new FileStore()

  constructor(private readonly dataDir: string) {}

  async read(taskId: string): Promise<TaskRunState | undefined> {
    const path = await this.findStatePath(taskId)
    if (path === undefined) return undefined
    const text = await this.files.read(path)
    if (text === undefined) return undefined
    return taskRunStateSchema.parse(JSON.parse(text))
  }

  async write(taskId: string, state: TaskRunState): Promise<void> {
    assertTaskIdValue(taskId)
    const taskDir = await resolveTaskDirectory(this.dataDir, taskId)
    const target = join(taskDir, 'task-run-states', `${taskId}.json`)
    const existing = await this.findStatePath(taskId)
    await this.files.write(target, `${JSON.stringify(state, null, 2)}\n`)
    if (existing !== undefined && resolve(existing) !== resolve(target)) {
      await this.files.delete(existing)
    }
  }

  async delete(taskId: string): Promise<boolean> {
    const path = await this.findStatePath(taskId)
    if (path === undefined) return false
    return this.files.delete(path)
  }

  withTaskLock<T>(taskId: string, fn: () => Promise<T>): Promise<T> {
    assertTaskIdValue(taskId)
    return withPartitionLock(
      join(this.dataDir, '.locks', 'task-run-states'),
      taskId,
      'task run lock',
      fn,
    )
  }

  private async findStatePath(taskId: string): Promise<string | undefined> {
    assertTaskIdValue(taskId)
    for (const root of await listPartitionRoots(this.dataDir)) {
      const candidate = join(root, 'task-run-states', `${taskId}.json`)
      const info = await stat(candidate).catch(() => undefined)
      if (info?.isFile() === true) return candidate
    }
    return undefined
  }
}

// Helper used by migration tooling that needs to ensure the default runs dir.
export async function ensureRunDirectories(dataDir: string): Promise<void> {
  await mkdir(join(dataDir, 'runs'), { recursive: true })
}
