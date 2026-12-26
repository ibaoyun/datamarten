import type { RunRecord } from '../domain/run.ts'

/** Storage abstraction for run records. */
export interface RunRecordStore {
  read(runId: string): Promise<RunRecord | undefined>
  write(runId: string, record: RunRecord): Promise<void>
  list(): Promise<string[]>
  delete(runId: string): Promise<boolean>
  /**
   * Optional cross-process mutual exclusion for short run coordination
   * transitions (claim resume, reset scope, start new context). Stores without
   * this capability still work with an in-process fallback.
   */
  withRunLock?<T>(key: string, fn: () => Promise<T>): Promise<T>
}
