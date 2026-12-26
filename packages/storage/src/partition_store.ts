/** Atomic JSON store for user-created task partitions. */

import { FileStore } from './file_store.ts'

export interface StoredPartition {
  id: string
  name: string
  description?: string
}

export class FilePartitionStore {
  private readonly files = new FileStore()

  constructor(private readonly path: string) {}

  async list(): Promise<StoredPartition[]> {
    const text = await this.files.read(this.path)
    if (text === undefined || text.trim() === '') return []
    const parsed = JSON.parse(text) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is StoredPartition =>
        item != null &&
        typeof item === 'object' &&
        typeof (item as StoredPartition).id === 'string' &&
        typeof (item as StoredPartition).name === 'string',
    )
  }

  async write(partitions: readonly StoredPartition[]): Promise<void> {
    await this.files.write(
      this.path,
      `${JSON.stringify(partitions, null, 2)}\n`,
    )
  }
}
