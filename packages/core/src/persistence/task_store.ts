/**
 * Storage abstraction for task documents. The runtime adapters provide the
 * concrete implementation (the Node-only one lives in `@datamarten/storage`).
 */
export interface TaskDocumentStore {
  read(taskId: string): Promise<string | undefined>
  write(taskId: string, content: string): Promise<void>
  delete(taskId: string): Promise<boolean>
  list(): Promise<string[]>
}

/** Whether a task id is safe to use as a file name. */
export function isValidTaskId(taskId: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(taskId)
}

/** Throw when a task id is unsafe or empty. */
export function assertTaskId(taskId: string): void {
  if (!isValidTaskId(taskId)) {
    throw new Error(
      `invalid task id "${taskId}": expected letters, digits, "_" or "-"`,
    )
  }
}
