import type { TaskRunState } from '../domain/run.ts'

/** Persistence and cross-process locking for global task run state. */
export interface TaskRunStateStore {
  read(taskId: string): Promise<TaskRunState | undefined>
  write(taskId: string, state: TaskRunState): Promise<void>
  delete(taskId: string): Promise<boolean>
  withTaskLock<T>(taskId: string, fn: () => Promise<T>): Promise<T>
}

/** Process-memory implementation used by tests and single-process hosts. */
export class MemoryTaskRunStateStore implements TaskRunStateStore {
  private readonly states = new Map<string, TaskRunState>()
  private readonly locks = new Map<string, Promise<void>>()

  async read(taskId: string): Promise<TaskRunState | undefined> {
    const state = this.states.get(taskId)
    return state === undefined ? undefined : structuredClone(state)
  }

  async write(taskId: string, state: TaskRunState): Promise<void> {
    this.states.set(taskId, structuredClone(state))
  }

  async delete(taskId: string): Promise<boolean> {
    return this.states.delete(taskId)
  }

  async withTaskLock<T>(taskId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(taskId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => gate)
    this.locks.set(taskId, tail)
    await previous
    try {
      return await fn()
    } finally {
      release()
      if (this.locks.get(taskId) === tail) this.locks.delete(taskId)
    }
  }
}
