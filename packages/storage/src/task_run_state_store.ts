import { randomUUID } from 'node:crypto'
import {
  mkdir,
  open,
  readFile,
  stat,
  unlink,
} from 'node:fs/promises'
import { join } from 'node:path'
import {
  taskRunStateSchema,
  type TaskRunState,
  type TaskRunStateStore,
} from '@datamarten/core'
import { FileStore } from './file_store.ts'

/** Stores one global task run state document per task. */
export class FileTaskRunStateStore implements TaskRunStateStore {
  private readonly files = new FileStore()

  constructor(private readonly rootDir: string) {}

  async read(taskId: string): Promise<TaskRunState | undefined> {
    const text = await this.files.read(this.pathFor(taskId))
    if (text === undefined) return undefined
    return taskRunStateSchema.parse(JSON.parse(text))
  }

  write(taskId: string, state: TaskRunState): Promise<void> {
    return this.files.write(
      this.pathFor(taskId),
      `${JSON.stringify(state, null, 2)}\n`,
    )
  }

  delete(taskId: string): Promise<boolean> {
    return this.files.delete(this.pathFor(taskId))
  }

  async withTaskLock<T>(taskId: string, fn: () => Promise<T>): Promise<T> {
    this.pathFor(taskId)
    const lockDir = join(this.rootDir, '.locks')
    await mkdir(lockDir, { recursive: true })
    const safeKey = taskId.replace(/[^A-Za-z0-9_-]/g, '_')
    const lockPath = join(lockDir, `${safeKey}.lock`)
    const token = `${process.pid}-${randomUUID()}`
    const timeoutMs = 15_000
    const staleMs = 30_000
    const deadline = Date.now() + timeoutMs
    let acquired = false
    while (!acquired) {
      try {
        const handle = await open(lockPath, 'wx')
        try {
          await handle.writeFile(
            JSON.stringify({ token, pid: process.pid, at: Date.now() }),
            'utf8',
          )
        } finally {
          await handle.close()
        }
        acquired = true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        const info = await stat(lockPath).catch(() => undefined)
        if (info !== undefined && Date.now() - info.mtimeMs > staleMs) {
          await unlink(lockPath).catch(() => undefined)
          continue
        }
        if (Date.now() > deadline) {
          throw new Error(
            `timed out acquiring task run lock "${taskId}" after ${timeoutMs}ms`,
          )
        }
        await new Promise((resolve) =>
          setTimeout(resolve, 15 + Math.floor(Math.random() * 20)),
        )
      }
    }
    try {
      return await fn()
    } finally {
      const raw = await readFile(lockPath, 'utf8').catch(() => undefined)
      let ownsLock = true
      if (raw !== undefined) {
        try {
          ownsLock = (JSON.parse(raw) as { token?: string }).token === token
        } catch {
          ownsLock = true
        }
      }
      if (ownsLock) await unlink(lockPath).catch(() => undefined)
    }
  }

  private pathFor(taskId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(taskId)) {
      throw new Error(`invalid task id "${taskId}"`)
    }
    return join(this.rootDir, `${taskId}.json`)
  }
}
