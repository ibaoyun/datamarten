import { randomUUID } from 'node:crypto'
import {
  mkdir,
  open,
  readFile,
  readdir,
  stat,
  unlink,
} from 'node:fs/promises'
import { join } from 'node:path'
import {
  runRecordSchema,
  type RunRecord,
  type RunRecordStore,
} from '@datamarten/core'
import { FileStore } from './file_store.ts'

/** Reject recordings large enough to block the event loop on parse. */
const MAX_RUN_RECORD_BYTES = 64 * 1024 * 1024

/** Stores one `<runId>.json` run record per file under a root directory. */
export class FileRunRecordStore implements RunRecordStore {
  private readonly files = new FileStore()

  constructor(private readonly rootDir: string) {}

  async read(runId: string): Promise<RunRecord | undefined> {
    const path = this.pathFor(runId)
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

  write(runId: string, record: RunRecord): Promise<void> {
    return this.files.write(
      this.pathFor(runId),
      `${JSON.stringify(record, null, 2)}\n`,
    )
  }

  delete(runId: string): Promise<boolean> {
    return this.files.delete(this.pathFor(runId))
  }

  async list(): Promise<string[]> {
    await mkdir(this.rootDir, { recursive: true })
    const entries = await readdir(this.rootDir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name.slice(0, -'.json'.length))
      .sort()
  }


  /**
   * Cross-process lock based on exclusive creation of a lock file.
   *
   * Critical sections are short state transitions rather than whole
   * executions, so a fixed stale timeout is safe; lock files are removed in
   * finally and stale locks from crashed processes expire automatically.
   */
  async withRunLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const lockDir = join(this.rootDir, '.locks')
    await mkdir(lockDir, { recursive: true })
    const safeKey = key.replace(/[^A-Za-z0-9_-]/g, '_')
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
            `timed out acquiring run lock "${key}" after ${timeoutMs}ms`,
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

  private pathFor(runId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(runId)) {
      throw new Error(`invalid run id "${runId}"`)
    }
    return join(this.rootDir, `${runId}.json`)
  }
}
