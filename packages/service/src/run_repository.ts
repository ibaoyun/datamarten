import type {
  RunContext,
  RunRecord,
  RunRecordStore,
} from '@datamarten/core'

/**
 * Persistence facade for run records.
 *
 * Owns the per-run write queue so incremental node snapshots and final
 * lifecycle records cannot overtake each other, keeping that concern out of
 * WorkflowService.
 */
export class RunRepository implements RunRecordStore {
  private readonly queues = new Map<string, Promise<void>>()
  private readonly localLocks = new Map<string, Promise<void>>()

  constructor(private readonly store: RunRecordStore) {}

  read(runId: string): Promise<RunRecord | undefined> {
    return this.store.read(runId)
  }

  write(runId: string, record: RunRecord): Promise<void> {
    return this.store.write(runId, record)
  }

  delete(runId: string): Promise<boolean> {
    return this.store.delete(runId)
  }

  list(): Promise<string[]> {
    return this.store.list()
  }


  /**
   * Acquire a run coordination lock. Delegates to the backing store when it
   * supports cross-process locks (file store); otherwise serializes within the
   * current process so single-process behavior stays identical.
   */
  async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (this.store.withRunLock !== undefined) {
      return this.store.withRunLock(key, fn)
    }
    const previous = this.localLocks.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => gate)
    this.localLocks.set(key, tail)
    await previous
    try {
      return await fn()
    } finally {
      release()
      if (this.localLocks.get(key) === tail) this.localLocks.delete(key)
    }
  }

  /** Serialize writes for one run in call order. */
  enqueueWrite(runId: string, write: () => Promise<void>): Promise<void> {
    const previous = this.queues.get(runId) ?? Promise.resolve()
    const writePromise = previous.then(write, write)
    const tail = writePromise.catch(() => undefined)
    this.queues.set(runId, tail)
    void tail.finally(() => {
      if (this.queues.get(runId) === tail) {
        this.queues.delete(runId)
      }
    })
    return writePromise
  }

  writeQueued(runId: string, record: RunRecord): Promise<void> {
    return this.enqueueWrite(runId, () => this.store.write(runId, record))
  }

  /** Queue an immutable snapshot for an in-flight context. */
  queueSnapshot(context: RunContext | RunRecord): Promise<void> {
    const snapshot = structuredClone(context) as RunRecord
    return this.writeQueued(snapshot.runId, snapshot).catch(() => undefined)
  }

  async flush(runId: string): Promise<void> {
    await this.queues.get(runId)
  }
}
